import { knockbackAnchor, sniperContacts } from './barattolo.js';
import { crossesSmoke, isSmoke } from './smoke.js';
import { shotBloom, shotRays } from './shot-rays.js';
// Logica di gioco autorevole con Anti-ESP, Anti-Cheat continuo e Admin System protetto.
// L'autenticazione admin usa una password configurata sul server e token per sessione.

import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { AntiCheat, EYE_HEIGHT } from './anticheat.js';
import { firstSolidHit, isInsideSolidCollider, isLineOfSightBlocked } from './map.js';
import { launchOrdnance, rocketDamage, stepOrdnance, visibleBlast } from './dio.js';
import { meleeTarget, reflectedHit, reflectedPath } from './mesh.js';
import { ADMIN_PASSWORD, ANTICHEAT } from './config.js';
import { clamp, cleanFace, cleanName, isVector, wrapAngle } from './validate.js';

const ROOM = 'arena';
const LATENCY_SAMPLE_INTERVAL_MS = 2000;
const isPlayerView = view => isVector(view, 5) || (isVector(view, 6) && Number.isSafeInteger(view[5]));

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
  let nextBounceId = -1;
  const bounces = [];
  const drinkTimers = new Set();
  const ordnance = [];
  const smokeClouds = [];
  const sniperShots = [];
  let nextOrdnanceId = 1;
  const colliders = anticheat.map.colliders;

  const characterKit = (face) => [rules.moneta, rules.mesh, rules.dio, rules.dih, rules.barattolo, rules.abzu].find((kit) => kit?.face === face);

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
      armor: target.armor,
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

  function chooseSpawn(player) {
    const points = anticheat.map.spawnPoints;
    const first = Math.floor(Math.random()*points.length);
    let choice = points[first], best = -1;
    for (let i=0; i<points.length; i++) {
      const point = points[(first+i)%points.length];
      let nearest = Infinity;
      for (const other of players.values()) {
        if (other === player || !other.alive) continue;
        const dx = point.x-other.x, dz = point.z-other.z;
        nearest = Math.min(nearest, dx*dx+dz*dz);
      }
      if (nearest > best) { best = nearest; choice = point; }
    }
    return {x:choice.x,y:0,z:choice.z,yaw:choice.yaw};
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
    player.armor = characterKit(player.face)?.armor ?? 0;
    player.alive = true;
    if (player.loadout) player.loadout.injection = true;
    player.slot = 0;
    player.meleeUntil = 0;
    player.meleeReadyAt = 0;
    player.shots.clear();
    player.lastSpreadShot = null;
    player.lastRightShot = null;
    player.dodgeSerial = 0;
    player.ragdollUntil = 0;
    player.bleChargeAt = 0;
    player.bleNotice = null;
    player.dodgePoseUntil = 0;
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
          armor: player.armor,
          visible: true,
          ...(observer === player && player.loadout ? { loadout: loadoutState(player, now) } : {}),
        });
      } else {
        sock.emit('spawned', {
          id: player.id,
          hp: player.hp,
          armor: player.armor,
          visible: false,
        });
      }
    }
  }

  function loadoutState(player, now) {
    const { injection, landAt, buffUntil, readyAt } = player.loadout;
    return {
      injection,
      flightLeft: Math.max(0, landAt - now),
      buffLeft: now >= landAt ? Math.max(0, buffUntil - now) : 0,
      cooldownLeft: Math.max(0, readyAt - now),
      shieldLeft: Math.max(0, (player.loadout.shieldUntil || 0) - now),
    };
  }

  const drinking = (player, now) => player.face === rules.dih?.face && now < player.loadout.landAt;
  const dodging = (player, now) => player.face === rules.dih?.face &&
    now >= player.loadout.landAt && now < player.loadout.buffUntil;
  const shielded = (player, now) => player.loadout?.shieldUntil > now;

  function publishMeshEffect(player, event, payload, now, visibleTarget = null) {
    for (const observer of players.values()) {
      if (observer === player || (observer.isAdmin && observer.adminMods?.adminEsp) ||
          (anticheat.isTargetVisibleToObserver(observer, player, now) &&
           (!visibleTarget || observer === visibleTarget || anticheat.isTargetVisibleToObserver(observer, visibleTarget, now)))) {
        io.sockets.sockets.get(observer.socketId)?.emit(event, payload);
      }
    }
  }

  function dodgeProjectile(target, dx, dz, duck, now) {
    if (!dodging(target, now)) return false;
    if (now < target.dodgePoseUntil) return true;
    target.dodgePoseUntil = now + 140;
    const magnitude = Math.hypot(dx, dz);
    let side = 1;
    let anchor;
    const limit = anticheat.map.half - .4;
    if (magnitude > 1e-6) {
      const lateralX = -dz / magnitude;
      const lateralZ = dx / magnitude;
      const heading = target.dodgeSerial % 2 === 0 ? 1 : -1;
      for (const distance of [heading * .62, -heading * .62, heading * .32, -heading * .32]) {
        const x = target.x + lateralX * distance;
        const z = target.z + lateralZ * distance;
        if (Math.abs(x) > limit || Math.abs(z) > limit ||
            isInsideSolidCollider(colliders, x, target.y, z, .4, 1.85) ||
            isInsideSolidCollider(colliders, (target.x + x) / 2, target.y, (target.z + z) / 2, .4, 1.85)) continue;
        target.x = x;
        target.z = z;
        anchor = [x, target.y, z];
        target.dodgeSerial++;
        side = Math.sign(distance * (Math.cos(target.yaw) * lateralX - Math.sin(target.yaw) * lateralZ)) || 1;
        anticheat.onPlayerDodged(target.id, ...anchor, now);
        break;
      }
    }
    publishMeshEffect(target, 'dih:dodge', { id: target.id, side, duck: duck || !anchor, anchor, serial: target.dodgeSerial }, now);
    return true;
  }

  function releaseShield(player, now) {
    const loadout = player.loadout;
    loadout.shieldUntil = 0;
    anticheat.onPlayerTeleported(player.id, player.x, player.y, player.z, player.yaw);
    let index = 0;
    for (const { targetId, amount } of loadout.reflections) {
      const target = byId.get(targetId);
      if (!target?.alive) continue;
      const path = reflectedPath(player, target, colliders);
      const shot = nextBounceId--;
      const delayMs = Math.min(640, index++ * 55);
      publishMeshEffect(player, 'mesh:bounce', { ...path, id: player.id, shot, delayMs }, now, path.blocked ? null : target);
      if (!path.blocked) bounces.push({ player, target, amount, path, shot, due: now + delayMs + path.travelMs });
    }
    loadout.reflections.length = 0;
  }

  function advanceShields(now) {
    for (const player of players.values()) {
      const until = player.loadout?.shieldUntil;
      if (player.alive && until && now >= until) releaseShield(player, now);
    }
    for (let i = bounces.length - 1; i >= 0; i--) {
      const { player, target, amount, path, shot, due } = bounces[i];
      if (now < due) continue;
      bounces.splice(i, 1);
      if (!target.alive || !byId.has(player.id) || !byId.has(target.id)) continue;
      if (reflectedHit(path, target, colliders) &&
          !dodgeProjectile(target, path.end[0] - path.origin[0], path.end[2] - path.origin[2], false, now)) {
        damage(target, player, shielded(target, now) ? amount * rules.mesh.damageTaken : amount, false, shot);
      }
    }
  }

  function damage(target, attacker, amount, head, shotId, forceAdminKill = false, pellet = 0) {
    if (!forceAdminKill && target.isAdmin && target.adminMods?.godMode) {
      return;
    }

    if (!forceAdminKill) {
      const absorbed = Math.min(target.armor, amount);
      target.armor -= absorbed;
      amount -= absorbed;
    } else target.armor = 0;
    target.hp = Math.max(0, target.hp - amount);
    const fromAngle = round3(Math.atan2(attacker.x - target.x, -(attacker.z - target.z)));

    for (const observer of players.values()) {
      const sock = io.sockets.sockets.get(observer.socketId);
      if (!sock) continue;
      const payload = {
        id: target.id,
        by: attacker.id,
        shot: shotId,
        pellet,
        hp: target.hp,
        armor: target.armor,
        head,
      };
      if (observer.id === target.id) {
        payload.fromAngle = fromAngle;
      }
      sock.emit('damaged', payload);
    }

    if (target.hp > 0) return;

    target.alive = false;
    target.bleChargeAt = 0;
    target.bleNotice = null;
    io.sockets.sockets.get(target.socketId)?.emit('ble:state', {});
    if (target.loadout) {
      target.loadout.landAt = 0;
      target.loadout.buffUntil = 0;
      target.loadout.shieldUntil = 0;
      if (target.loadout.reflections) target.loadout.reflections.length = 0;
    }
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

  const usingPhone = player => Boolean(player.bleChargeAt || player.bleNotice?.disarmAt);

  function applyPlayerState(socket, player, state, sampleAim = true) {
    // Ignore movement already in flight when the server displaced Dih.
    if (Date.now() < player.ragdollUntil || usingPhone(player)) return false;
    if ((state[5] ?? 0) !== player.dodgeSerial) return false;
    const x = state[0];
    const y = state[1];
    const z = state[2];
    const yaw = wrapAngle(state[3]);
    const pitch = clamp(state[4], -1.6, 1.6);

    const now = Date.now();
    if (shielded(player, now)) {
      player.yaw = yaw;
      player.pitch = pitch;
      return true;
    }
    if (player.loadout?.shieldUntil) releaseShield(player, now);
    const kit = characterKit(player.face);
    const boost = kit?.speedMult && player.loadout?.buffUntil
      ? { from: player.loadout.landAt, to: player.loadout.buffUntil,
          speed: kit.sprintSpeed * kit.speedMult + 0.5 }
      : undefined;
    const moveCheck = anticheat.validateMove(player.id, x, y, z, yaw, pitch, boost);
    if (!moveCheck.valid) {
      if (moveCheck.correction) socket.emit('state:corrected', moveCheck.correction);
      kickPlayer(socket, player, moveCheck);
      return false;
    }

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
    if (!sampleAim) return true;
    const aimVerdict = anticheat.recordAimSample(player.id, yaw, pitch, false, now);
    if (aimVerdict.kick) {
      kickPlayer(socket, player, aimVerdict, { sharedCooldown: true });
      return false;
    }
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
        return reply({ ok: true, x: offsetX, y: target.y, z: offsetZ, yaw: target.yaw });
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
        armor: 0,
        alive: false,
        kills: 0,
        deaths: 0,
        respawnAt: 0,
        spawnTimer: null,
        shots: new Map(),
        loadout: null,
        slot: 0,
        meleeUntil: 0,
        meleeReadyAt: 0,
      };
      if (characterKit(player.face)) {
        player.loadout = { injection: false, landAt: 0, buffUntil: 0, readyAt: 0 };
      }
      if (rules.mesh && player.face === rules.mesh.face) {
        player.loadout = { injection: false, landAt: 0, buffUntil: 0, readyAt: 0, shieldUntil: 0, reflections: [] };
      }
      players.set(socket.id, player);
      byId.set(player.id, player);
      anticheat.register(player.id, characterKit(player.face)?.weapons ?? null);
      if (isAdmin) {
        anticheat.setAdminBypass(player.id, true);
      }
      socket.join(ROOM);

      ack({
        ok: true,
        id: player.id,
        rules,
        smoke: smokeClouds.map((cloud) => ({ ...cloud, age: now - cloud.started })).filter((cloud) => cloud.age < 9000),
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
      const automatic = position == null;
      if (!player || player.alive || (!automatic && !isVector(position,4))) return;
      const perform = () => {
        if (players.get(socket.id) !== player || player.alive) return;
        const p = automatic ? chooseSpawn(player) : anticheat.validateSpawn(
          player.id, position[0], position[1], position[2], wrapAngle(position[3]));
        spawn(player,p.x,p.y,p.z,p.yaw);
      };
      clearTimeout(player.spawnTimer);
      const wait = player.respawnAt-Date.now();
      if (wait > 0 && !player.isAdmin) player.spawnTimer = setTimeout(perform, wait);
      else perform();
    });

    handle(socket, 'state', (state) => {
      const player = players.get(socket.id);
      if (player?.alive && isPlayerView(state)) applyPlayerState(socket, player, state);
    });

    handle(socket, 'loadout:coin', () => {
      const player = players.get(socket.id);
      if (!player?.alive || player.face !== rules.moneta?.face) return;
      const now = Date.now();
      const loadout = player.loadout;
      if (now < loadout.readyAt) return;
      loadout.landAt = now + rules.moneta.flightMs;
      loadout.buffUntil = loadout.landAt + rules.moneta.buffMs;
      loadout.readyAt = now + rules.moneta.cooldownMs;
      socket.emit('loadout:sync', loadoutState(player, now));
    });

    handle(socket, 'loadout:drink', () => {
      const player = players.get(socket.id);
      const now = Date.now();
      if (!player?.alive || player.face !== rules.dih?.face || now < player.loadout.readyAt) return;
      player.loadout.landAt = now + rules.dih.drinkMs;
      player.loadout.buffUntil = player.loadout.landAt + rules.dih.buffMs;
      player.loadout.readyAt = now + rules.dih.cooldownMs;
      socket.emit('loadout:sync', loadoutState(player, now));
      publishMeshEffect(player, 'dih:drink', { id: player.id, duration: rules.dih.drinkMs }, now);
      const finishAt = player.loadout.landAt;
      const impact = setTimeout(() => {
        drinkTimers.delete(impact);
        if (players.get(socket.id) === player && player.alive && player.loadout.landAt === finishAt) {
          const tossedAt = Date.now();
          for (const observer of players.values()) {
            const visible = observer === player || (observer.isAdmin && observer.adminMods?.adminEsp) ||
              anticheat.isTargetVisibleToObserver(observer, player, tossedAt);
            const launch = visible ? { id: player.id, origin: [player.x, player.y, player.z], yaw: player.yaw } : {};
            io.sockets.sockets.get(observer.socketId)?.emit('dih:impact', launch);
          }
        }
      }, rules.dih.drinkMs);
      drinkTimers.add(impact);
    });

    handle(socket, 'ble:hold', (msg) => {
      const player = players.get(socket.id);
      if (!player?.alive || typeof msg?.down !== 'boolean' || !rules.abzu) return;
      const now = Date.now();
      updatePhone(player, now);
      if (!player.alive) return;
      const config = rules.abzu.ble;
      if (msg.action === 'charge') {
        if (!msg.down && player.bleChargeAt) player.bleChargeAt = 0;
        else if (msg.down && player.face === rules.abzu.face && !usingPhone(player) &&
            now >= player.loadout.readyAt && now >= player.ragdollUntil) player.bleChargeAt = now + config.chargeMs;
      } else if (msg.action === 'disarm' && player.bleNotice) {
        const notice = player.bleNotice;
        if (!msg.down && notice.disarmAt) {
          notice.deadline = now + notice.remaining;
          notice.disarmAt = 0;
        } else if (msg.down && !usingPhone(player) && now >= player.ragdollUntil) {
          notice.remaining = notice.deadline - now;
          notice.disarmAt = now + config.disarmMs;
        }
      }
      sendPhone(player, now);
    });

    handle(socket, 'loadout:puff', () => {
      const player = players.get(socket.id);
      const now = Date.now();
      if (!player?.alive || player.face !== rules.barattolo?.face || now < player.loadout.readyAt || now < player.ragdollUntil) return;
      player.loadout.landAt = now;
      player.loadout.buffUntil = now + rules.barattolo.buffMs;
      player.loadout.readyAt = now + rules.barattolo.cooldownMs;
      socket.emit('loadout:sync', loadoutState(player, now));
    });

    handle(socket, 'loadout:sandevistan', () => {
      const player = players.get(socket.id);
      const now = Date.now();
      if (!player?.alive || player.face !== rules.dio?.face || now < player.loadout.readyAt) return;
      player.loadout.landAt = now;
      player.loadout.buffUntil = now + rules.dio.buffMs;
      player.loadout.readyAt = now + rules.dio.cooldownMs;
      socket.emit('loadout:sync', loadoutState(player, now));
    });

    handle(socket, 'loadout:shield', (view) => {
      const player = players.get(socket.id);
      const now = Date.now();
      if (!player?.alive || player.face !== rules.mesh?.face || now < player.loadout.readyAt || now < player.meleeUntil) return;
      if (isVector(view, 5) && !applyPlayerState(socket, player, view)) return;
      const loadout = player.loadout;
      loadout.shieldUntil = now + rules.mesh.shieldMs;
      loadout.readyAt = now + rules.mesh.cooldownMs;
      player.vx = 0;
      player.vz = 0;
      socket.emit('loadout:sync', { ...loadoutState(player, now), anchor: [player.x, player.y, player.z] });
    });

    handle(socket, 'weapon:select', (slot) => {
      const player = players.get(socket.id);
      if (!player?.alive || Date.now() < player.ragdollUntil || usingPhone(player) || drinking(player, Date.now()) || !Number.isInteger(slot) || !characterKit(player.face)?.weapons?.[slot]) return;
      player.slot = slot;
      anticheat.selectWeapon(player.id, slot);
    });

    handle(socket, 'mesh:melee', (view) => {
      const player = players.get(socket.id);
      const now = Date.now();
      if (!player?.alive || player.face !== rules.mesh?.face || player.slot !== 0 ||
          now < player.meleeReadyAt || shielded(player, now)) return;
      if (isVector(view, 5) && !applyPlayerState(socket, player, view)) return;
      const spec = rules.mesh.melee;
      player.meleeUntil = now + spec.lockMs;
      player.meleeReadyAt = now + spec.cooldownMs;
      publishMeshEffect(player, 'mesh:melee', { id: player.id }, now);
      const target = meleeTarget(player, players.values(), colliders, spec.range);
      if (target) {
        damage(target, player, shielded(target, now) ? spec.damage * rules.mesh.damageTaken : spec.damage, false, 0);
      }
    });

    handle(socket, 'loadout:injection', () => {
      const player = players.get(socket.id);
      if (!player?.alive || !player.loadout?.injection || Date.now() < player.ragdollUntil || usingPhone(player) || drinking(player, Date.now()) || shielded(player, Date.now())) return;
      const kit = characterKit(player.face);
      const restoresArmor = kit === rules.dio || kit.armorHeal;
      if (player.hp >= rules.maxHealth && (!restoresArmor || player.armor >= kit.armor)) return;
      player.loadout.injection = false;
      player.hp = Math.min(rules.maxHealth, player.hp + kit.heal);
      if (restoresArmor) player.armor = Math.min(kit.armor, player.armor + (kit.armorHeal ?? kit.armor));
      socket.emit('loadout:sync', loadoutState(player, Date.now()));
      io.to(ROOM).emit('healed', { id: player.id, hp: player.hp, armor: player.armor });
    });

    handle(socket, 'reload', (right) => {
      const player = players.get(socket.id);
      if (!player?.alive || usingPhone(player) || Date.now() < player.ragdollUntil || drinking(player, Date.now()) || shielded(player, Date.now()) || Date.now() < player.meleeUntil) return;
      anticheat.onPlayerReload(player.id, right === true);
    });

    handle(socket, 'shoot', (msg) => {
      const player = players.get(socket.id);
      if (!player?.alive || !msg || typeof msg !== 'object') return;
      const { s: shotId, o: origin, d: direction, view } = msg;
      if (!Number.isSafeInteger(shotId) || shotId < 1) return;
      if (view !== undefined && !isPlayerView(view)) return;
      if (!view && (!isVector(origin, 3) || !isVector(direction, 3))) return;

      const spec = characterKit(player.face)?.weapons?.[player.slot] ?? null;
      if (msg.right === true && !spec?.dual) return;
      const right = msg.right === true;
      const rejectShot = () => {
        if (socket.connected) {
          socket.emit('weapon:sync', { shot: shotId, slot: player.slot, right, ...anticheat.weaponState(player.id, Date.now(), right) });
        }
      };
      if (drinking(player, Date.now()) || shielded(player, Date.now()) || Date.now() < player.meleeUntil || (msg.slot !== undefined && msg.slot !== player.slot)) {
        return rejectShot();
      }
      if (Date.now() < player.ragdollUntil || usingPhone(player)) return rejectShot();
      if ((!view && player.dodgeSerial) || (view && !applyPlayerState(socket, player, view, false))) return rejectShot();
      const shotCheck = anticheat.validateShot(player.id, shotId, right);
      if (!shotCheck.valid) return rejectShot();

      const now = Date.now();
      const shotAimVerdict = anticheat.recordAimSample(player.id, player.yaw, player.pitch, true, now);
      if (shotAimVerdict.kick) {
        kickPlayer(socket, player, shotAimVerdict, { sharedCooldown: true });
        return;
      }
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
      shot.weapon = spec;
      if (shot.weapon?.ordnance) {
        const item = launchOrdnance(player, shot.weapon.ordnance, shot, now);
        item.id = nextOrdnanceId++;
        ordnance.push(item);
        return;
      }
      if (shot.weapon?.spread) {
        const last = right ? player.lastRightShot : player.lastSpreadShot;
        const bloom = last?.slot === player.slot ? shotBloom(shot.weapon.fireInterval, now - last.time) : 0;
        player[right ? 'lastRightShot' : 'lastSpreadShot'] = { time: now, slot: player.slot };
        shot.rays = shotRays(player.yaw, player.pitch, shotId, shot.weapon, dodging(player, now), bloom);
        shot.used = new Set();
      }
      if (shot.weapon?.id === 'barrett') {
        sniperShots.push({ ...shot, id: shotId, owner: player, traveled: 0, grazed: new Set() });
      } else if (spec?.id === 'flame') applyFlame(player, shot, shotId);
      else player.shots.set(shotId, shot);

      for (const observer of players.values()) {
        if (observer.id === player.id) continue;
        const obsSock = io.sockets.sockets.get(observer.socketId);
        if (!obsSock) continue;
        const adminEsp = Boolean(observer.isAdmin && observer.adminMods?.adminEsp);
        if (adminEsp || anticheat.isTargetVisibleToObserver(observer, player, now)) {
          obsSock.emit('shot', {
            id: player.id,
            s: shotId,
            weapon: shot.weapon?.id,
            rays: shot.rays,
            range: shot.weapon?.range,
            speed: shot.weapon?.speed,
            right,
            o: [round2(shot.ox), round2(shot.oy), round2(shot.oz)],
            d: [round3(shot.dx), round3(shot.dy), round3(shot.dz)],
          });
        } else {
          obsSock.emit('shot', { id: player.id, weapon: shot.weapon?.id, occluded: true });
        }
      }
    });

    handle(socket, 'hit', (msg) => {
      const shooter = players.get(socket.id);
      if (!shooter || !msg || typeof msg !== 'object') return;
      const volley = shooter.shots.get(msg.shot);
      if (!volley) return;
      const pellet = msg.pellet ?? 0;
      let shot = volley;
      if (volley.rays) {
        if (!Number.isInteger(pellet) || !volley.rays[pellet] || volley.used.has(pellet)) return;
        volley.used.add(pellet);
        if (volley.used.size === volley.rays.length) shooter.shots.delete(msg.shot);
        const [dx, dy, dz] = volley.rays[pellet];
        shot = { ...volley, dx, dy, dz };
      } else shooter.shots.delete(msg.shot);

      const target = byId.get(msg.target);
      if (!target || target === shooter || !target.alive) return;
      if (shot.weapon?.range && Math.hypot(target.x - shot.ox, target.z - shot.oz) > shot.weapon.range + 1) return;

      const now = Date.now();
      const meshShield = shielded(target, now);
      const hitCheck = anticheat.validateHit(shooter.id, target.id, shot, msg.head === true, rules, meshShield);
      if (!hitCheck.valid) {
        if (hitCheck.kick) {
          kickPlayer(socket, shooter, hitCheck, { sharedCooldown: true });
        } else {
          const floodVerdict = anticheat.recordInvalidHit(shooter.id, now);
          if (floodVerdict.kick) kickPlayer(socket, shooter, floodVerdict, { sharedCooldown: true });
        }
        return;
      }

      if (dodgeProjectile(target, shot.dx, shot.dz, hitCheck.head, now)) return;
      const head = hitCheck.head;
      const dmgAmount =
        shooter.isAdmin && shooter.adminMods?.oneShot
          ? rules.maxHealth
          : head
            ? shot.weapon?.damageHead ?? rules.damageHead
            : shot.weapon?.damageBody ?? rules.damageBody;

      const resistant = target.face === rules.moneta?.face && now >= target.loadout.landAt && now < target.loadout.buffUntil;
      if (meshShield) {
        target.loadout.reflections.push({ targetId: shooter.id, amount: dmgAmount * rules.mesh.reflectedDamage });
      }
      const finalDamage = meshShield ? dmgAmount * rules.mesh.damageTaken
        : resistant ? Math.round(dmgAmount * (1 - rules.moneta.bulletResistance)) : dmgAmount;
      damage(target, shooter, finalDamage, head, msg.shot, false, pellet);
    });

    handle(socket, 'latency', (ack) => {
      if (typeof ack === 'function') ack();
    });

    handle(socket, 'client:integrity', (report) => {
      const player = players.get(socket.id);
      if (!player || !report || typeof report !== 'object') return;
      const code = String(report.code || 'tamper').slice(0, 48);
      const verdict = anticheat.recordIntegrityViolation(player.id, code);
      if (verdict.kick) kickPlayer(socket, player, verdict, { sharedCooldown: true });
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

  function applyFlame(player, shot, shotId) {
    for (const target of players.values()) {
      if (target === player || !target.alive) continue;
      const dx = target.x - shot.ox, dy = target.y + 1.16 - shot.oy, dz = target.z - shot.oz;
      const along = dx * shot.dx + dy * shot.dy + dz * shot.dz;
      const radius = shot.weapon.flameBaseRadius + along * shot.weapon.flameSpread;
      if (along <= 0 || along > shot.weapon.range || Math.hypot(dx - along * shot.dx, dy - along * shot.dy, dz - along * shot.dz) > radius ||
          isLineOfSightBlocked(colliders, shot.ox, shot.oy, shot.oz, target.x, target.y + 1.16, target.z)) continue;
      damage(target, player, shot.weapon.damageBody, false, shotId);
    }
  }

  function sendPhone(player, now) {
    const notice = player.bleNotice;
    io.sockets.sockets.get(player.socketId)?.emit('ble:state', {
      charge: player.bleChargeAt ? Math.max(0, player.bleChargeAt - now) : 0,
      notice: notice ? (notice.disarmAt ? notice.remaining : Math.max(0, notice.deadline - now)) : 0,
      disarm: notice?.disarmAt ? Math.max(0, notice.disarmAt - now) : 0,
    });
  }

  function updatePhone(player, now) {
    if (!player.alive || !rules.abzu) return;
    const ble = rules.abzu.ble;
    if (player.bleChargeAt && now >= player.bleChargeAt) {
      player.bleChargeAt = 0;
      player.loadout.readyAt = now + rules.abzu.cooldownMs;
      io.sockets.sockets.get(player.socketId)?.emit('loadout:sync', loadoutState(player, now));
      sendPhone(player, now);
      for (const target of players.values()) {
        if (!target.alive || target === player || target.bleNotice) continue;
        target.bleNotice = { source: player, deadline: now + ble.deadlineMs, disarmAt: 0 };
        sendPhone(target, now);
      }
    }

    const notice = player.bleNotice;
    if (!notice) return;
    if (now < (notice.disarmAt || notice.deadline)) return;
    player.bleNotice = null;
    sendPhone(player, now);
    if (!notice.disarmAt) explodePhone(player, notice.source, ble, now);
  }

  function explodePhone(target, source, ble, now) {
    if (!target.alive || (target.isAdmin && target.adminMods?.godMode)) return;
    const from = [target.x, target.y, target.z];
    const start = Math.random() * Math.PI * 2;
    const directions = Array.from({ length: 24 }, (_, i) => {
      const angle = start + i * Math.PI / 12;
      const x = Math.cos(angle), z = Math.sin(angle);
      const wall = firstSolidHit(colliders, target.x, target.y + 1, target.z,
        target.x + x * 95, target.y + 1, target.z + z * 95);
      return { x, z, wall };
    }).sort((a, b) => a.wall - b.wall);
    const near = directions.filter(dir => dir.wall <= directions[0].wall + .025);
    const dir = near[Math.floor(Math.random() * near.length)];
    const anchor = knockbackAnchor(target, dir.x, dir.z, colliders, Math.min(95, dir.wall * 95));
    const full = target.hp + target.armor <= ble.damage;
    const flight = 350;
    const duration = flight + ble.knockdownMs;
    if (!full) {
      [target.x, target.y, target.z] = anchor;
      target.ragdollUntil = now + duration;
      target.dodgeSerial++;
      anticheat.onPlayerDodged(target.id, ...anchor, now);
    }
    publishMeshEffect(target, 'abzu:blast', {
      id: target.id, from, anchor, duration, flight, full, serial: target.dodgeSerial,
      direction: [dir.x, dir.z],
    }, now);
    damage(target, source, ble.damage, false, 0);
  }

  function advanceSniperShots(now) {
    for (let i = sniperShots.length - 1; i >= 0; i--) {
      const shot = sniperShots[i];
      const to = Math.min(shot.weapon.range, Math.max(shot.traveled, (now - shot.t) * shot.weapon.speed / 1000));
      const { contacts, finished } = sniperContacts(shot, players.values(), colliders, shot.traveled, to, now);
      let stopped = finished;
      for (const { target, full, head, shield, at } of contacts) {
        shot.grazed.add(target.id);
        if (shield) {
          target.loadout.reflections.length = 0;
          releaseShield(target, now);
          io.sockets.sockets.get(target.socketId)?.emit('loadout:sync', loadoutState(target, now));
          publishMeshEffect(target, 'mesh:shield-break', {
            id: target.id, by: shot.owner.id, shot: shot.id,
            at: [shot.ox + shot.dx * at, shot.oy + shot.dy * at, shot.oz + shot.dz * at],
          }, now);
          stopped = true;
          break;
        }
        if (dodgeProjectile(target, shot.dx, shot.dz, head, now)) continue;
        if (target.isAdmin && target.adminMods?.godMode) {
          if (full) { stopped = true; break; }
          continue;
        }
        const from = [target.x, target.y, target.z];
        const anchor = knockbackAnchor(target, shot.dx, shot.dz, colliders, full ? 5.8 : 3.8);
        const duration = full ? 850 : 610;
        if (!full) {
          [target.x, target.y, target.z] = anchor;
          target.dodgeSerial++;
          target.ragdollUntil = now + duration;
          anticheat.onPlayerDodged(target.id, ...anchor, now);
        }
        publishMeshEffect(target, 'barattolo:ragdoll', {
          id: target.id, shot: shot.id, by: shot.owner.id, from, anchor, duration, full,
          direction: [shot.dx, shot.dz], serial: target.dodgeSerial,
        }, now);
        if (full) {
          damage(target, shot.owner, target.hp + target.armor, head, shot.id);
          stopped = true;
          break;
        }
      }
      shot.traveled = to;
      if (stopped) sniperShots.splice(i, 1);
    }
  }

  function seesThroughSmoke(observer, target, now) {
    if (observer.face !== rules.barattolo?.face || !observer.alive || now >= observer.loadout.buffUntil) return false;
    const eye = [observer.x, observer.y + EYE_HEIGHT, observer.z];
    return [1.16, 1.73].some(height => {
      const point = [target.x, target.y + height, target.z];
      return smokeClouds.some(cloud => crossesSmoke(eye, point, cloud.pos, now - cloud.started, cloud.kind)) &&
        !isLineOfSightBlocked(colliders, ...eye, ...point);
    });
  }

  function updateOrdnance(now) {
    while (smokeClouds.length && now - smokeClouds[0].started >= 9000) smokeClouds.shift();
    for (let i = ordnance.length - 1; i >= 0; i--) {
      const item = ordnance[i];
      if (!byId.has(item.owner.id)) {
        ordnance.splice(i, 1);
        continue;
      }
      const impact = stepOrdnance(item, now, colliders, players,
        (target) => dodgeProjectile(target, item.vel[0], item.vel[2], true, now));
      if (!impact) continue;
      ordnance.splice(i, 1);
      const effect = { id: item.id, kind: item.kind, pos: item.pos };
      io.to(ROOM).emit('dio:impact', effect);
      if (isSmoke(item.kind)) {
        smokeClouds.push({ ...effect, started: now });
        continue;
      }
      for (const target of players.values()) {
        if (!target.alive) continue;
        const distance = Math.hypot(target.x - item.pos[0], target.y + 1.0 - item.pos[1], target.z - item.pos[2]);
        if (item.kind === 'flash') {
          if (distance > 10 || !visibleBlast(item.pos, target, colliders)) continue;
          const strength = clamp(1 - distance / 13, 0.24, 1);
          io.sockets.sockets.get(target.socketId)?.emit('dio:blind', { duration: 2000 * strength, strength });
        } else if (target !== item.owner) {
          const direct = target === impact.direct;
          const blast = rocketDamage(distance, direct);
          if (!blast || (!direct && !visibleBlast(item.pos, target, colliders))) continue;
          const mesh = shielded(target, now);
          if (mesh && direct) {
            target.loadout.reflections.push({ targetId: item.owner.id, amount: blast * rules.mesh.reflectedDamage });
          }
          damage(target, item.owner, mesh ? blast * rules.mesh.damageTaken : blast, false, 0);
        }
      }
    }
  }

  // Snapshot personalizzato per ogni giocatore: Anti-ESP per tutti, vista completa solo per Admin con ESP attivo
  const snapshotTimer = setInterval(() => {
    if (players.size === 0) return;
    const now = Date.now();
    for (const player of players.values()) updatePhone(player, now);
    advanceShields(now);
    advanceSniperShots(now);
    updateOrdnance(now);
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
          const coin = target.loadout ? loadoutState(target, now) : null;
          visibleList.push([
            target.id,
            round2(target.x),
            round2(target.y),
            round2(target.z),
            round3(target.yaw),
            round3(target.pitch),
            target.face === rules.moneta?.face && coin ? coin.flightLeft || -coin.buffLeft : 0,
            coin?.shieldLeft || 0,
            target.slot,
            target.face === rules.dio?.face ? coin?.buffLeft || 0 : 0,
            target.face === rules.dih?.face ? coin?.flightLeft || 0 : 0,
            seesThroughSmoke(observer, target, now),
          ]);
        } else {
          hiddenIds.push(target.id);
        }
      }

      const flying = [];
      for (const item of ordnance) {
        if (observer !== item.owner &&
            isLineOfSightBlocked(colliders, observer.x, observer.y + EYE_HEIGHT, observer.z, ...item.pos)) continue;
        flying.push([item.id, item.kind, item.pos, item.vel]);
      }
      sock.volatile.emit('snap', { t: perfNow, p: visibleList, h: hiddenIds, g: flying });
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
      for (const timer of drinkTimers) clearTimeout(timer);
    },
  };
}
