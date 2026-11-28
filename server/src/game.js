// Logica di gioco autorevole con Anti-ESP, Anti-Cheat continuo e Admin System protetto.
// L'autenticazione admin usa una password configurata sul server e token per sessione.

import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { AntiCheat, EYE_HEIGHT } from './anticheat.js';
import { isLineOfSightBlocked } from './map.js';
import { ADMIN_PASSWORD, ANTICHEAT } from './config.js';
import { clamp, cleanFace, cleanName, isVector, wrapAngle } from './validate.js';

const ROOM = 'arena';
const LATENCY_SAMPLE_INTERVAL_MS = 2000;

const round2 = (value) => Math.round(value * 100) / 100;
const round3 = (value) => Math.round(value * 1000) / 1000;

const ADMIN_PASS_HASH = ADMIN_PASSWORD ? crypto.createHash('sha256').update(ADMIN_PASSWORD, 'utf8').digest() : null;

function verifyAdminPassword(candidate) {
  if (!ADMIN_PASS_HASH || typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 128) return false;
  const candHash = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(ADMIN_PASS_HASH, candHash);
}

function verifyToken(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string') return false;
  if (expected.length !== 64 || !/^[0-9a-f]{64}$/.test(provided)) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(provided, 'hex'));
}

export function createGame(io, { rules, limits, accessCode, anticheatOptions = ANTICHEAT }) {
  const players = new Map(); // socket.id -> giocatore
  const byId = new Map(); // id breve -> giocatore
  const anticheat = new AntiCheat({ ...anticheatOptions, fireIntervalMs: rules.fireInterval });
  const adminAttempts = new Map(); // ip -> { count, resetAt }
  let nextId = 1;

  const lobbyInfo = () => ({
    players: players.size,
    max: rules.maxPlayers,
    needCode: accessCode !== '',
  });

  // Serializza un giocatore mascherando le coordinate se non è visibile all'osservatore
  // (a meno che l'osservatore non sia Admin con Admin-ESP attivo)
  const publicPlayerFor = (observer, target, now = Date.now()) => {
    const adminEsp = Boolean(observer?.isAdmin && observer?.adminMods?.adminEsp);
    const visible =
      !observer ||
      observer.id === target.id ||
      adminEsp ||
      anticheat.isTargetVisibleToObserver(observer, target, now);

    return {
      id: target.id,
      name: target.name,
      face: target.face,
      x: visible ? round2(target.x) : 0,
      y: visible ? round2(target.y) : -999,
      z: visible ? round2(target.z) : 0,
      yaw: visible ? round3(target.yaw) : 0,
      pitch: visible ? round3(target.pitch) : 0,
      hp: target.hp,
      alive: target.alive,
      visible,
      kills: target.kills,
      deaths: target.deaths,
    };
  };

  function getSocketIp(socket) {
    const forwarded = socket.handshake?.headers?.['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
    return socket.handshake?.address || '';
  }

  function kickPlayer(socket, player, verdict, { sharedCooldown = false } = {}) {
    if (!verdict || !verdict.kick) return false;
    const label = player ? `${player.name} (#${player.id})` : socket.id;
    const ip = player?.ip || getSocketIp(socket);
    const cooldownMs = verdict.cooldownMs ?? 5000;
    if (sharedCooldown && cooldownMs > 0) {
      anticheat.recordKickCooldown(ip, cooldownMs);
    }
    console.warn(`[KICK] ${label} -> ${verdict.reason}`);
    socket.emit('kicked', {
      message: verdict.message || 'Sei stato espulso dall’arena.',
      reason: verdict.reason,
      cooldownMs,
    });
    socket.disconnect(true);
    return true;
  }

  function handle(socket, event, handler) {
    socket.on(event, (...args) => {
      try {
        const player = players.get(socket.id);
        if (player) {
          const rate = anticheat.checkPacket(player.id);
          if (!rate.ok) {
            kickPlayer(socket, player, rate);
            return;
          }
        }
        handler(...args);
      } catch (error) {
        console.error(`Errore nell'evento "${event}":`, error);
      }
    });
  }

  function removePlayer(socket, reason) {
    const player = players.get(socket.id);
    if (!player) return;
    clearTimeout(player.spawnTimer);
    players.delete(socket.id);
    byId.delete(player.id);
    anticheat.unregister(player.id);
    socket.leave(ROOM);
    io.to(ROOM).emit('playerLeft', { id: player.id });
    io.emit('lobby', lobbyInfo());
    console.log(`[-] ${player.name} (#${player.id}) è uscito: ${reason}. In arena: ${players.size}`);
  }

  function spawn(player, x, y, z, yaw) {
    if (!players.has(player.socketId) || player.alive) return;
    const now = Date.now();
    player.x = x;
    player.y = y;
    player.z = z;
    player.vx = 0;
    player.vz = 0;
    player.lastStateAt = now;
    player.yaw = yaw;
    player.pitch = 0;
    player.hp = rules.maxHealth;
    player.alive = true;
    player.shots.clear();
    anticheat.onPlayerSpawned(player.id, x, y, z, yaw);

    for (const observer of players.values()) {
      const sock = io.sockets.sockets.get(observer.socketId);
      if (!sock) continue;
      const adminEsp = Boolean(observer.isAdmin && observer.adminMods?.adminEsp);
      const visible =
        observer.id === player.id ||
        adminEsp ||
        anticheat.isTargetVisibleToObserver(observer, player, now);
      if (visible) {
        sock.emit('spawned', {
          id: player.id,
          x: round2(x),
          y: round2(y),
          z: round2(z),
          yaw: round3(yaw),
          hp: player.hp,
          visible: true,
        });
      } else {
        sock.emit('spawned', {
          id: player.id,
          hp: player.hp,
          visible: false,
        });
      }
    }
  }

  function damage(target, attacker, amount, head, shotId, forceAdminKill = false) {
    if (!forceAdminKill && target.isAdmin && target.adminMods?.godMode) {
      return;
    }

    target.hp = Math.max(0, target.hp - amount);
    const fromAngle = round3(Math.atan2(attacker.x - target.x, -(attacker.z - target.z)));

    for (const observer of players.values()) {
      const sock = io.sockets.sockets.get(observer.socketId);
      if (!sock) continue;
      const payload = {
        id: target.id,
        by: attacker.id,
        shot: shotId,
        hp: target.hp,
        head,
      };
      if (observer.id === target.id) {
        payload.fromAngle = fromAngle;
      }
      sock.emit('damaged', payload);
    }

    if (target.hp > 0) return;

    target.alive = false;
    target.vx = 0;
    target.vz = 0;
    target.deaths += 1;
    if (attacker.id !== target.id) {
      attacker.kills += 1;
    }
    target.respawnAt = Date.now() + rules.respawnDelay;
    anticheat.onPlayerDied(target.id);
    io.to(ROOM).emit('died', {
      id: target.id,
      by: attacker.id,
      head,
      kills: attacker.kills,
      deaths: target.deaths,
      respawnIn: rules.respawnDelay,
    });
  }

  function applyPlayerState(socket, player, state) {
    const x = state[0];
    const y = state[1];
    const z = state[2];
    const yaw = wrapAngle(state[3]);
    const pitch = clamp(state[4], -1.6, 1.6);

    const moveCheck = anticheat.validateMove(player.id, x, y, z, yaw, pitch);
    if (!moveCheck.valid) {
      if (moveCheck.correction) socket.emit('state:corrected', moveCheck.correction);
      kickPlayer(socket, player, moveCheck);
      return false;
    }

    const now = Date.now();
    const dt = (now - player.lastStateAt) / 1000;
    if (dt >= 0.02 && dt <= 0.35) {
      player.vx = (moveCheck.x - player.x) / dt;
      player.vz = (moveCheck.z - player.z) / dt;
    } else {
      player.vx = 0;
      player.vz = 0;
    }
    player.lastStateAt = now;

    player.x = moveCheck.x;
    player.y = moveCheck.y;
    player.z = moveCheck.z;
    player.yaw = moveCheck.yaw;
    player.pitch = moveCheck.pitch;
    return true;
  }

  function forgetOldShots(player, now) {
    const maxAge = (rules.projectileLife + 1) * 1000;
    for (const [id, shot] of player.shots) {
      if (now - shot.t > maxAge) player.shots.delete(id);
    }
  }

  io.on('connection', (socket) => {
    socket.data.isAdmin = false;
    socket.data.adminToken = '';
    socket.emit('hello', lobbyInfo());

    // -----------------------------------------------------------------------
    // AUTENTICAZIONE ADMIN STEALTH + ANTI-BRUTEFORCE / ANTI-SPOOF
    // -----------------------------------------------------------------------
    handle(socket, 'admin:auth', (data, ack) => {
      if (typeof ack !== 'function') return;
      const ip = getSocketIp(socket);
      if (!ADMIN_PASS_HASH) return ack({ ok: false, error: 'disabled' });
      const now = Date.now();

      const attempt = adminAttempts.get(ip) || { count: 0, resetAt: now + 600_000 };
      if (now > attempt.resetAt) {
        attempt.count = 0;
        attempt.resetAt = now + 600_000;
      }

      if (attempt.count >= 4) {
        return ack({ ok: false, error: 'locked' });
      }

      const password = data && typeof data === 'object' ? data.password : '';
      if (!verifyAdminPassword(password)) {
        attempt.count += 1;
        adminAttempts.set(ip, attempt);
        if (attempt.count >= 4) return ack({ ok: false, error: 'locked' });
        return ack({ ok: false, error: 'invalid', remaining: 4 - attempt.count });
      }

      // Password valida: genera token crittografico univoco per questa sessione
      adminAttempts.delete(ip);
      const token = crypto.randomBytes(32).toString('hex');
      socket.data.isAdmin = true;
      socket.data.adminToken = token;

      const player = players.get(socket.id);
      if (player) {
        player.isAdmin = true;
        player.adminToken = token;
        anticheat.setAdminBypass(player.id, true);
      }

      console.log(`[ADMIN AUTH] Sessione admin attivata per ${player ? player.name : socket.id}`);
      ack({ ok: true, token });
    });

    // -----------------------------------------------------------------------
    // COMANDI ADMIN (Verificati con Token Crittografico lato server)
    // -----------------------------------------------------------------------
    handle(socket, 'admin:action', (msg, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const player = players.get(socket.id);

      // Qualsiasi tentativo di spoofare admin:action senza autenticazione viene kikkato subito
      if (
        !socket.data.isAdmin ||
        !msg ||
        typeof msg !== 'object' ||
        !verifyToken(socket.data.adminToken, msg.token)
      ) {
        return reply({ ok: false, error: 'unauthorized' });
      }

      if (!player) {
        return reply({ ok: false, error: 'not-in-arena' });
      }

      const type = String(msg.type || '');

      if (type === 'setMods') {
        const mods = msg.mods && typeof msg.mods === 'object' ? msg.mods : {};
        player.adminMods = {
          fly: Boolean(mods.fly),
          speedMult: clamp(Number(mods.speedMult) || 1, 1, 10),
          superJump: Boolean(mods.superJump),
          godMode: Boolean(mods.godMode),
          infiniteAmmo: Boolean(mods.infiniteAmmo),
          rapidFire: Boolean(mods.rapidFire),
          oneShot: Boolean(mods.oneShot),
          adminEsp: Boolean(mods.adminEsp),
        };
        return reply({ ok: true, mods: player.adminMods });
      }

      if (type === 'kick') {
        const targetId = Number(msg.targetId);
        const target = byId.get(targetId);
        if (!target || target.id === player.id) {
          return reply({ ok: false, error: 'invalid-target' });
        }
        const customPhrase =
          typeof msg.reason === 'string' && msg.reason.trim()
            ? msg.reason.trim().slice(0, 140)
            : "Espulso dall'Admin";
        const cooldownSec = clamp(Number(msg.cooldownSeconds) || 0, 0, 3600);
        const targetSock = io.sockets.sockets.get(target.socketId);
        if (targetSock) {
          kickPlayer(targetSock, target, {
            kick: true,
            message: customPhrase,
            reason: `Admin Kick da ${player.name}: ${customPhrase}`,
            cooldownMs: cooldownSec * 1000,
          }, { sharedCooldown: true });
        }
        return reply({ ok: true });
      }

      if (type === 'kill') {
        const targetId = Number(msg.targetId);
        const target = byId.get(targetId);
        if (!target || !target.alive) {
          return reply({ ok: false, error: 'invalid-target' });
        }
        damage(target, player, rules.maxHealth * 10, true, 0, true);
        return reply({ ok: true });
      }

      if (type === 'killAll') {
        for (const target of players.values()) {
          if (target.id !== player.id && target.alive) {
            damage(target, player, rules.maxHealth * 10, true, 0, true);
          }
        }
        return reply({ ok: true });
      }

      if (type === 'tpTo') {
        const targetId = Number(msg.targetId);
        const target = byId.get(targetId);
        if (!target) return reply({ ok: false, error: 'invalid-target' });
        const offsetX = clamp(target.x + 1.4, -limits.world + 1, limits.world - 1);
        const offsetZ = clamp(target.z + 1.4, -limits.world + 1, limits.world - 1);
        const ty = Math.max(0, target.y);
        player.x = offsetX;
        player.y = ty;
        player.z = offsetZ;
        player.yaw = target.yaw;
        player.vx = 0;
        player.vz = 0;
        player.lastStateAt = Date.now();
        anticheat.onPlayerTeleported(player.id, offsetX, ty, offsetZ, target.yaw);
        return reply({ ok: true, x: offsetX, y: ty, z: offsetZ, yaw: target.yaw });
      }

      if (type === 'bring') {
        const targetId = Number(msg.targetId);
        const target = byId.get(targetId);
        if (!target || !target.alive || target.id === player.id) {
          return reply({ ok: false, error: 'invalid-target' });
        }
        const bx = clamp(player.x - Math.sin(player.yaw) * 2.2, -limits.world + 1, limits.world - 1);
        const bz = clamp(player.z - Math.cos(player.yaw) * 2.2, -limits.world + 1, limits.world - 1);
        const by = Math.max(0, player.y);
        target.x = bx;
        target.y = by;
        target.z = bz;
        target.vx = 0;
        target.vz = 0;
        target.pitch = 0;
        target.lastStateAt = Date.now();
        anticheat.onPlayerTeleported(target.id, bx, by, bz, target.yaw);
        const targetSock = io.sockets.sockets.get(target.socketId);
        if (targetSock) {
          targetSock.emit('admin:teleport', { x: bx, y: by, z: bz, yaw: target.yaw });
        }
        return reply({ ok: true });
      }

      if (type === 'heal') {
        player.hp = rules.maxHealth;
        socket.emit('admin:healed', { hp: player.hp });
        return reply({ ok: true });
      }

      if (type === 'announce') {
        const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, 120) : '';
        if (!text) return reply({ ok: false, error: 'empty' });
        io.to(ROOM).emit('admin:announce', { text });
        return reply({ ok: true });
      }

      return reply({ ok: false, error: 'unknown-action' });
    });

    handle(socket, 'join', (data, ack) => {
      if (typeof ack !== 'function') return;
      const ip = getSocketIp(socket);
      const cooldownLeft = anticheat.getKickCooldownRemaining(ip);
      if (cooldownLeft > 0 && !socket.data.isAdmin) {
        return ack({ ok: false, error: 'kick-cooldown', retryAfterMs: cooldownLeft });
      }
      if (players.has(socket.id)) return ack({ ok: false, error: 'already-joined' });
      const profile = data && typeof data === 'object' ? data : {};
      if (accessCode !== '' && profile.code !== accessCode && !socket.data.isAdmin) {
        return ack({ ok: false, error: 'bad-code' });
      }
      if (players.size >= rules.maxPlayers) return ack({ ok: false, error: 'full' });

      const now = Date.now();
      const isAdmin = Boolean(socket.data.isAdmin);
      const adminToken = isAdmin ? socket.data.adminToken : '';

      const player = {
        id: nextId++,
        socketId: socket.id,
        ip,
        isAdmin,
        adminToken,
        adminMods: {
          fly: false,
          speedMult: 1,
          superJump: false,
          godMode: false,
          infiniteAmmo: false,
          rapidFire: false,
          oneShot: false,
          adminEsp: false,
        },
        name: cleanName(profile.name, limits.nameLength),
        face: cleanFace(profile.face),
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vz: 0,
        lastStateAt: now,
        yaw: 0,
        pitch: 0,
        hp: 0,
        alive: false,
        kills: 0,
        deaths: 0,
        respawnAt: 0,
        spawnTimer: null,
        shots: new Map(),
      };
      players.set(socket.id, player);
      byId.set(player.id, player);
      anticheat.register(player.id);
      if (isAdmin) {
        anticheat.setAdminBypass(player.id, true);
      }
      socket.join(ROOM);

      ack({
        ok: true,
        id: player.id,
        rules,
        adminToken: isAdmin ? adminToken : undefined,
        players: Array.from(players.values(), (target) => publicPlayerFor(player, target, now)),
      });

      for (const observer of players.values()) {
        if (observer.id === player.id) continue;
        const obsSock = io.sockets.sockets.get(observer.socketId);
        if (obsSock) {
          obsSock.emit('playerJoined', publicPlayerFor(observer, player, now));
        }
      }

      io.emit('lobby', lobbyInfo());
      console.log(`[+] ${player.name} (#${player.id}) è entrato. In arena: ${players.size}`);
    });

    handle(socket, 'spawn', (position) => {
      const player = players.get(socket.id);
      if (!player || player.alive || !isVector(position, 4)) return;
      const rawX = position[0];
      const rawY = position[1];
      const rawZ = position[2];
      const rawYaw = wrapAngle(position[3]);

      const check = anticheat.validateSpawn(player.id, rawX, rawY, rawZ, rawYaw);
      clearTimeout(player.spawnTimer);
      const wait = player.respawnAt - Date.now();
      if (wait > 0 && !player.isAdmin) {
        player.spawnTimer = setTimeout(() => spawn(player, check.x, check.y, check.z, check.yaw), wait);
      } else {
        spawn(player, check.x, check.y, check.z, check.yaw);
      }
    });

    handle(socket, 'state', (state) => {
      const player = players.get(socket.id);
      if (player?.alive && isVector(state, 5)) applyPlayerState(socket, player, state);
    });

    handle(socket, 'reload', () => {
      const player = players.get(socket.id);
      if (!player || !player.alive) return;
      anticheat.onPlayerReload(player.id);
    });

    handle(socket, 'shoot', (msg) => {
      const player = players.get(socket.id);
      if (!player || !player.alive || !msg || typeof msg !== 'object') return;
      const { s: shotId, o: origin, d: direction, view } = msg;
      if (!Number.isSafeInteger(shotId) || shotId < 1) return;
      if (view !== undefined && !isVector(view, 5)) return;
      if (!view && (!isVector(origin, 3) || !isVector(direction, 3))) return;

      const rejectShot = () => {
        if (socket.connected) {
          socket.emit('weapon:sync', { shot: shotId, ...anticheat.weaponState(player.id) });
        }
      };
      if (view && !applyPlayerState(socket, player, view)) return rejectShot();
      const shotCheck = anticheat.validateShot(player.id, shotId);
      if (!shotCheck.valid) return rejectShot();

      const now = Date.now();
      const ox = player.x;
      const oy = player.y + EYE_HEIGHT;
      const oz = player.z;
      let shot;
      if (view) {
        // Posizione appena validata e mira dello stesso frame del client.
        const flat = Math.cos(player.pitch);
        shot = {
          t: now, ox, oy, oz,
          dx: -Math.sin(player.yaw) * flat,
          dy: Math.sin(player.pitch),
          dz: -Math.cos(player.yaw) * flat,
        };
      } else {
        // Client della versione precedente: l'origine dichiarata è utilizzabile
        // solo nelle vicinanze e dallo stesso lato degli ostacoli dell'ultimo stato.
        const length = Math.hypot(...direction);
        if (!Number.isFinite(length) || length < 1e-6) return;
        const nearby = Math.hypot(origin[0] - ox, origin[1] - oy, origin[2] - oz) <= anticheat.thresholds.maxOriginDrift;
        const useOrigin = nearby && !isLineOfSightBlocked(anticheat.map.colliders, ox, oy, oz, ...origin);
        const [legacyX, legacyY, legacyZ] = useOrigin ? origin : [ox, oy, oz];
        shot = {
          t: now, ox: legacyX, oy: legacyY, oz: legacyZ,
          dx: direction[0] / length,
          dy: direction[1] / length,
          dz: direction[2] / length,
        };
      }
      forgetOldShots(player, now);
      player.shots.set(shotId, shot);

      for (const observer of players.values()) {
        if (observer.id === player.id) continue;
        const obsSock = io.sockets.sockets.get(observer.socketId);
        if (!obsSock) continue;
        const adminEsp = Boolean(observer.isAdmin && observer.adminMods?.adminEsp);
        if (adminEsp || anticheat.isTargetVisibleToObserver(observer, player, now)) {
          obsSock.emit('shot', {
            id: player.id,
            s: shotId,
            o: [round2(shot.ox), round2(shot.oy), round2(shot.oz)],
            d: [round3(shot.dx), round3(shot.dy), round3(shot.dz)],
          });
        } else {
          obsSock.emit('shot', { id: player.id, occluded: true });
        }
      }
    });

    handle(socket, 'hit', (msg) => {
      const shooter = players.get(socket.id);
      if (!shooter || !msg || typeof msg !== 'object') return;
      const shot = shooter.shots.get(msg.shot);
      if (!shot) return;
      shooter.shots.delete(msg.shot);

      const target = byId.get(msg.target);
      if (!target || target === shooter || !target.alive) return;

      const hitCheck = anticheat.validateHit(shooter.id, target.id, shot, msg.head === true, rules);
      if (!hitCheck.valid) {
        kickPlayer(socket, shooter, hitCheck);
        return;
      }

      const head = hitCheck.head;
      const dmgAmount =
        shooter.isAdmin && shooter.adminMods?.oneShot
          ? rules.maxHealth
          : head
            ? rules.damageHead
            : rules.damageBody;

      damage(target, shooter, dmgAmount, head, msg.shot);
    });

    handle(socket, 'latency', (ack) => {
      if (typeof ack === 'function') ack();
    });

    handle(socket, 'leave', () => removePlayer(socket, 'ritorno al menu'));
    socket.on('disconnect', (reason) => removePlayer(socket, reason));
  });

  // Misura RTT dal server con un vero round trip e pulisce le limitazioni scadute.
  const latencyTimer = setInterval(() => {
    const now = Date.now();
    anticheat.pruneExpiredCooldowns(now);
    for (const [ip, attempt] of adminAttempts) {
      if (now >= attempt.resetAt) adminAttempts.delete(ip);
    }
    for (const player of players.values()) {
      const socket = io.sockets.sockets.get(player.socketId);
      if (!socket) continue;
      const sentAt = performance.now();
      socket.timeout(1000).emit('latency:probe', (error) => {
        if (!error) anticheat.setPlayerRtt(player.id, performance.now() - sentAt);
      });
    }
  }, LATENCY_SAMPLE_INTERVAL_MS);

  // Snapshot personalizzato per ogni giocatore: Anti-ESP per tutti, vista completa solo per Admin con ESP attivo
  const snapshotTimer = setInterval(() => {
    if (players.size === 0) return;
    const now = Date.now();
    const perfNow = Math.round(performance.now());
    const aliveList = [];
    for (const p of players.values()) {
      if (p.alive) aliveList.push(p);
    }

    for (const observer of players.values()) {
      const sock = io.sockets.sockets.get(observer.socketId);
      if (!sock) continue;

      const adminEsp = Boolean(observer.isAdmin && observer.adminMods?.adminEsp);
      const visibleList = [];
      const hiddenIds = [];

      for (let i = 0; i < aliveList.length; i++) {
        const target = aliveList[i];
        if (target.id === observer.id) continue;

        if (adminEsp || anticheat.isTargetVisibleToObserver(observer, target, now)) {
          visibleList.push([
            target.id,
            round2(target.x),
            round2(target.y),
            round2(target.z),
            round3(target.yaw),
            round3(target.pitch),
          ]);
        } else {
          hiddenIds.push(target.id);
        }
      }

      sock.volatile.emit('snap', { t: perfNow, p: visibleList, h: hiddenIds });
    }
  }, 1000 / rules.snapshotRate);

  return {
    stats: () => ({
      players: players.size,
      maxPlayers: rules.maxPlayers,
      anticheat: anticheat.stats(),
    }),
    close: () => {
      clearInterval(latencyTimer);
      clearInterval(snapshotTimer);
    },
  };
}
