const express = require('express');
const http = require('http');
const cors = require('cors');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
app.use(cors({ origin: '*' }));
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  },
  pingInterval: 10000,
  pingTimeout: 20000
});

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 12;

// Hash SHA-256 salvato solo lato server (nessuna password in chiaro nel codice)
const ACCESS_DIGEST = 'b18c3fd72e0377813ba41d3959c337b9519896302cd31f67178311522979026d';

function checkAccessKey(candidate) {
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 128) {
    return false;
  }
  if (process.env.ADMIN_PASSWORD && candidate === process.env.ADMIN_PASSWORD) {
    return true;
  }
  const digest = crypto.createHash('sha256').update(candidate, 'utf8').digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(digest, 'hex'), Buffer.from(ACCESS_DIGEST, 'hex'));
  } catch {
    return false;
  }
}

// Limitatore tentativi per IP (anti brute-force)
const failedLogins = new Map();

function getClientIp(socket) {
  const fwd = socket.handshake.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return socket.handshake.address || socket.id;
}

const players = new Map();

const SPAWN_POINTS = [
  { x: 0, y: 1.7, z: 0 },
  { x: 18, y: 1.7, z: 18 },
  { x: -18, y: 1.7, z: 18 },
  { x: 18, y: 1.7, z: -18 },
  { x: -18, y: 1.7, z: -18 },
  { x: 0, y: 1.7, z: 24 },
  { x: 0, y: 1.7, z: -24 },
  { x: 24, y: 1.7, z: 0 },
  { x: -24, y: 1.7, z: 0 }
];

function getRandomSpawn() {
  return { ...SPAWN_POINTS[Math.floor(Math.random() * SPAWN_POINTS.length)] };
}

// Dati pubblici inviati ai giocatori: nessun flag privilegiato viene mai esposto.
// Se overheadTag è null, l'utente privilegiato è 100% indistinguibile dagli altri.
function toPublicPlayer(p) {
  return {
    id: p.id,
    name: p.name,
    color: p.color,
    x: p.x,
    y: p.y,
    z: p.z,
    ry: p.ry,
    rx: p.rx,
    hp: p.hp,
    kills: p.kills,
    deaths: p.deaths,
    alive: p.alive,
    overheadTag: p.overheadTag || null
  };
}

app.get('/', (req, res) => {
  res.json({
    status: 'online',
    players: players.size,
    maxPlayers: MAX_PLAYERS
  });
});

app.get('/health', (req, res) => {
  res.json({
    status: 'online',
    players: players.size,
    maxPlayers: MAX_PLAYERS
  });
});

// Soglie Anti-Cheat (tarate per 0 falsi kick su mobile/lag, ma severe con cheat non autorizzati)
const AC = {
  MAX_SPEED: 23.0,
  MAX_Y: 16.5,
  MIN_SHOT_MS: 55,
  STRIKE_LIMIT: 8
};

io.on('connection', (socket) => {
  const ip = getClientIp(socket);
  socket.data.elevated = false;

  socket.emit('server:status', {
    online: true,
    count: players.size,
    max: MAX_PLAYERS
  });

  socket.on('player:join', (data) => {
    if (players.size >= MAX_PLAYERS && !players.has(socket.id)) {
      socket.emit('server:full', { message: 'Arena piena (12/12). Riprova tra poco.' });
      return;
    }

    const rawName = (data && typeof data.name === 'string') ? data.name.trim() : '';
    const safeName = rawName.replace(/[<>]/g, '').slice(0, 16) || `Player_${socket.id.slice(0, 4)}`;
    const color = (data && typeof data.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(data.color))
      ? data.color
      : '#38bdf8';

    const spawn = getRandomSpawn();
    const player = {
      id: socket.id,
      name: safeName,
      color,
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      ry: 0,
      rx: 0,
      hp: 100,
      kills: 0,
      deaths: 0,
      alive: true,
      // Stato privato server-side
      elevated: socket.data.elevated === true,
      overheadTag: null,
      mods: {
        god: false,
        speed: false,
        fly: false,
        oneshot: false,
        rapid: false
      },
      lastMoveAt: Date.now(),
      lastX: spawn.x,
      lastY: spawn.y,
      lastZ: spawn.z,
      lastShotAt: 0,
      strikes: 0
    };

    players.set(socket.id, player);

    socket.emit('arena:init', {
      selfId: socket.id,
      players: Array.from(players.values()).map(toPublicPlayer),
      maxPlayers: MAX_PLAYERS
    });

    socket.broadcast.emit('player:joined', toPublicPlayer(player));
    io.emit('server:status', { online: true, count: players.size, max: MAX_PLAYERS });
  });

  socket.on('player:move', (pos) => {
    const p = players.get(socket.id);
    if (!p || !p.alive || !pos) return;

    const x = Number(pos.x);
    const y = Number(pos.y);
    const z = Number(pos.z);
    const ry = Number(pos.ry) || 0;
    const rx = Number(pos.rx) || 0;

    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;

    const cx = Math.max(-48, Math.min(48, x));
    const cz = Math.max(-48, Math.min(48, z));
    const cy = Math.max(0.5, Math.min(65, y));

    const now = Date.now();
    const dt = Math.max(0.016, (now - p.lastMoveAt) / 1000);

    // Anti-Cheat attivo per tutti tranne chi ha effettuato l'accesso riservato
    if (!p.elevated) {
      const dist = Math.hypot(cx - p.lastX, cz - p.lastZ);
      const speed = dist / dt;

      if (dt < 1.5 && speed > AC.MAX_SPEED) {
        p.strikes += 2;
      } else if (cy > AC.MAX_Y) {
        p.strikes += 2;
      } else {
        p.strikes = Math.max(0, p.strikes - 0.25);
      }

      if (p.strikes >= AC.STRIKE_LIMIT) {
        socket.emit('anticheat:kick', {
          reason: 'Anti-Cheat: Movimento non valido rilevato.'
        });
        socket.disconnect(true);
        return;
      }
    }

    p.x = cx;
    p.y = cy;
    p.z = cz;
    p.ry = ry;
    p.rx = rx;
    p.lastX = cx;
    p.lastY = cy;
    p.lastZ = cz;
    p.lastMoveAt = now;

    socket.broadcast.emit('player:moved', {
      id: p.id,
      x: p.x,
      y: p.y,
      z: p.z,
      ry: p.ry,
      rx: p.rx
    });
  });

  socket.on('player:shoot', (shotData) => {
    const p = players.get(socket.id);
    if (!p || !p.alive) return;

    const now = Date.now();
    if (!p.elevated) {
      if (now - p.lastShotAt < AC.MIN_SHOT_MS) {
        p.strikes += 1.5;
        if (p.strikes >= AC.STRIKE_LIMIT) {
          socket.emit('anticheat:kick', {
            reason: 'Anti-Cheat: Frequenza di fuoco anomala.'
          });
          socket.disconnect(true);
        }
        return;
      }
    }
    p.lastShotAt = now;

    socket.broadcast.emit('player:shot', {
      id: p.id,
      origin: shotData?.origin,
      dir: shotData?.dir
    });
  });

  socket.on('player:hit', (payload) => {
    const attacker = players.get(socket.id);
    if (!attacker || !attacker.alive || !payload || !payload.targetId) return;

    const target = players.get(payload.targetId);
    if (!target || !target.alive || target.id === attacker.id) return;

    if (target.elevated && target.mods.god) {
      return;
    }

    let damage = Math.max(1, Math.min(100, Number(payload.damage) || 25));
    if (attacker.elevated && attacker.mods.oneshot) {
      damage = 999;
    }

    target.hp = Math.max(0, target.hp - damage);

    io.emit('player:damaged', {
      targetId: target.id,
      attackerId: attacker.id,
      hp: target.hp
    });

    if (target.hp <= 0) {
      target.alive = false;
      target.deaths += 1;
      attacker.kills += 1;

      io.emit('player:killed', {
        victimId: target.id,
        victimName: target.name,
        killerId: attacker.id,
        killerName: attacker.name,
        killerKills: attacker.kills,
        victimDeaths: target.deaths
      });

      setTimeout(() => {
        const current = players.get(target.id);
        if (!current) return;
        const spawn = getRandomSpawn();
        current.x = spawn.x;
        current.y = spawn.y;
        current.z = spawn.z;
        current.lastX = spawn.x;
        current.lastY = spawn.y;
        current.lastZ = spawn.z;
        current.lastMoveAt = Date.now();
        current.hp = 100;
        current.alive = true;

        io.emit('player:respawned', toPublicPlayer(current));
      }, 3000);
    }
  });

  // =========================================================================
  // CANALE RISERVATO LATO SERVER (ZERO TRACCE NEI DEVTOOLS CLIENT)
  // =========================================================================
  socket.on('sys:verify', (secret) => {
    const now = Date.now();
    const entry = failedLogins.get(ip) || { count: 0, lockedUntil: 0 };

    if (entry.lockedUntil > now) {
      socket.emit('sys:verify-res', {
        ok: false,
        msg: 'Troppi tentativi. Riprova tra qualche minuto.'
      });
      return;
    }

    if (checkAccessKey(secret)) {
      failedLogins.delete(ip);
      socket.data.elevated = true;
      const p = players.get(socket.id);
      if (p) {
        p.elevated = true;
        p.strikes = 0;
      }
      socket.emit('sys:verify-res', { ok: true });
    } else {
      entry.count += 1;
      if (entry.count >= 6) {
        entry.lockedUntil = now + 5 * 60 * 1000;
      }
      failedLogins.set(ip, entry);
      socket.emit('sys:verify-res', {
        ok: false,
        msg: 'Codice non valido.'
      });
    }
  });

  // Scritta rossa sopra la testa (oppure null per restare anonimo)
  socket.on('sys:tag', (rawText) => {
    if (!socket.data.elevated) return;
    const p = players.get(socket.id);
    if (!p) return;

    if (typeof rawText === 'string' && rawText.trim().length > 0) {
      p.overheadTag = rawText.trim().slice(0, 36);
    } else {
      p.overheadTag = null;
    }

    io.emit('player:tag', {
      id: p.id,
      tag: p.overheadTag
    });
  });

  // Toggle funzioni privilegiate
  socket.on('sys:mods', (mods) => {
    if (!socket.data.elevated || !mods || typeof mods !== 'object') return;
    const p = players.get(socket.id);
    if (!p) return;

    p.mods.god = Boolean(mods.god);
    p.mods.speed = Boolean(mods.speed);
    p.mods.fly = Boolean(mods.fly);
    p.mods.oneshot = Boolean(mods.oneshot);
    p.mods.rapid = Boolean(mods.rapid);

    if (p.mods.god && p.hp < 100) {
      p.hp = 100;
      io.emit('player:damaged', { targetId: p.id, attackerId: p.id, hp: 100 });
    }
  });

  // Comandi rapidi
  socket.on('sys:exec', (cmd) => {
    if (!socket.data.elevated || !cmd || typeof cmd !== 'object') return;
    const selfPlayer = players.get(socket.id);

    if (cmd.op === 'heal' && selfPlayer) {
      selfPlayer.hp = 100;
      selfPlayer.alive = true;
      io.emit('player:respawned', toPublicPlayer(selfPlayer));
    } else if (cmd.op === 'wipe' && selfPlayer) {
      for (const [id, target] of players.entries()) {
        if (id !== socket.id && !target.elevated && target.alive) {
          target.hp = 0;
          target.alive = false;
          target.deaths += 1;
          selfPlayer.kills += 1;

          io.emit('player:killed', {
            victimId: target.id,
            victimName: target.name,
            killerId: selfPlayer.id,
            killerName: selfPlayer.name,
            killerKills: selfPlayer.kills,
            victimDeaths: target.deaths
          });

          setTimeout(() => {
            const t = players.get(target.id);
            if (!t) return;
            const spawn = getRandomSpawn();
            t.x = spawn.x;
            t.y = spawn.y;
            t.z = spawn.z;
            t.lastX = spawn.x;
            t.lastY = spawn.y;
            t.lastZ = spawn.z;
            t.lastMoveAt = Date.now();
            t.hp = 100;
            t.alive = true;
            io.emit('player:respawned', toPublicPlayer(t));
          }, 3000);
        }
      }
    } else if (cmd.op === 'kick' && typeof cmd.targetId === 'string') {
      if (cmd.targetId === socket.id) return;
      const targetSocket = io.sockets.sockets.get(cmd.targetId);
      if (targetSocket) {
        targetSocket.emit('anticheat:kick', {
          reason: 'Sei stato espulso dalla partita.'
        });
        targetSocket.disconnect(true);
      }
    }
  });

  socket.on('disconnect', () => {
    if (players.has(socket.id)) {
      players.delete(socket.id);
      io.emit('player:left', { id: socket.id });
      io.emit('server:status', { online: true, count: players.size, max: MAX_PLAYERS });
    }
  });
});

server.listen(PORT, () => {
  console.log(`Server online sulla porta ${PORT}`);
});
