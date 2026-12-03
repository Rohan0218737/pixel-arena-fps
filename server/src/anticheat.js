// Validazione server autorevole (stile Vanguard):
// - Movimento continuo, velocità, swept anti-noclip, fisica salto/volo
// - Munizioni, ricarica, cadenza, anti-wallbang e hitbox 3D con lag compensation
// - Rilevamento comportamentale Aimbot, Silent-Aim (snap-back) e Triggerbot
// - Filtraggio Anti-ESP Line-of-Sight senza leak ravvicinati
// I pacchetti dubbiosi si scartano o si correggono. L'espulsione richiede evidenza persistente.

import {
  buildArenaMap,
  getSupportHeight,
  isInsideSolidCollider,
  canObserverSeeTarget,
  isLineOfSightBlocked,
  segmentVsCylinder,
} from './map.js';

export const EYE_HEIGHT = 1.62;
const MOVEMENT_BURST_METERS = 2.2;
const SAMPLE_GAP_MS = 400;
const MIN_VIOLATION_MS = 800;
const CORRECTION_INTERVAL_MS = 250;
const INTERPOLATION_DELAY_MS = 100;
const BODY_TOP = 1.36;
const HEAD_TOP = 1.9;
const BODY_RADIUS = 0.42;
const HEAD_RADIUS = 0.33;

function angularDistance(yawA, pitchA, yawB, pitchB) {
  let dYaw = yawB - yawA;
  while (dYaw > Math.PI) dYaw -= Math.PI * 2;
  while (dYaw < -Math.PI) dYaw += Math.PI * 2;
  const dPitch = pitchB - pitchA;
  const cosP = Math.cos((pitchA + pitchB) * 0.5);
  return Math.hypot(dYaw * cosP, dPitch);
}

export class AntiCheat {
  constructor(options = {}) {
    this.enabled = options.enabled !== false;
    this.aimbotDetection = options.aimbotDetection !== false;
    this.kickMessage = options.kickMessage || 'Espulsione per attività anomala persistente.';
    this.kickCooldownMs = options.kickCooldownMs ?? 10000;
    this.map = buildArenaMap();

    this.thresholds = {
      maxPacketsPerSec: options.maxPacketsPerSec ?? 120,
      maxSustainedSpeed: options.maxSustainedSpeed ?? 13,
      maxAirTimeMs: options.maxAirTimeMs ?? 3200,
      maxJumpRiseAboveSupport: options.maxJumpRiseAboveSupport ?? 2.35,
      maxAltitude: options.maxAltitude ?? 10.5,
      minAltitude: -0.6,
      worldLimit: this.map.half + 0.4,
      magazineSize: options.magazineSize ?? 12,
      minReloadMs: options.minReloadMs ?? 1050,
      fireIntervalMs: options.fireIntervalMs ?? 150,
      fireBurstToleranceMs: options.fireBurstToleranceMs ?? 230,
      maxOriginDrift: options.maxOriginDrift ?? 0.65,

      // Anti-ESP & Hitbox / Balistica
      visibilityLingerMs: options.visibilityLingerMs ?? 180,
      bodyHitMargin: options.bodyHitMargin ?? 0.26,
      headHitMargin: options.headHitMargin ?? 0.20,
      maxLagRewindMs: options.maxLagRewindMs ?? 420,
      historyWindowMs: options.historyWindowMs ?? 1400,

      // Anti-Aimbot / Silent-Aim / Triggerbot
      aimSuspicionKickThreshold: options.aimSuspicionKickThreshold ?? 10.0,
      silentAimMinSnapRad: options.silentAimMinSnapRad ?? 0.55,
      silentAimRevertMaxRad: options.silentAimRevertMaxRad ?? 0.14,
      silentAimRevertWindowMs: options.silentAimRevertWindowMs ?? 220,
      inhumanFlickRateRadPerSec: options.inhumanFlickRateRadPerSec ?? 19.0,
      triggerbotMinReactionMs: options.triggerbotMinReactionMs ?? 55,
    };

    this.players = new Map();
    this.adminBypassIds = new Set();
    this.kickedIps = new Map(); // ip -> expiresAt timestamp
    this.visibilityCache = new Map(); // 'observerId:targetId' -> { lastSeenAt, becameVisibleAt }
    this.metrics = {
      kicks: 0,
      kicksByReason: {},
      rejectedByReason: {},
      culledPositions: 0,
      aimFlags: 0,
    };
  }

  register(playerId, weapons = null) {
    const now = Date.now();
    this.players.set(playerId, {
      packetBudget: this.thresholds.maxPacketsPerSec * 2,
      lastPacketAt: now,
      movementViolation: null,
      floodViolation: null,
      nextCorrectionAt: 0,
      rttMs: 60,
      // Movimento & Volo
      alive: false,
      lastPos: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 },
      lastMoveAt: now,
      lastSampleAt: now,
      grounded: true,
      lastGroundY: 0,
      airborneSince: 0,
      movementCredit: MOVEMENT_BURST_METERS,
      history: [],
      // Mira & Comportamento Aimbot
      aimHistory: [], // { t, yaw, pitch, isShot }
      pendingSnapShot: null, // { t, preYaw, prePitch, shotYaw, shotPitch, hitConfirmed }
      aimSuspicion: 0,
      lastSuspicionDecayAt: now,
      roboticHeadStreak: 0,
      invalidHits: [], // timestamps di hit impossibili/manomessi
      integrityFlags: 0,
      // Arma & Munizioni
      weapons: (weapons || [{
        magazineSize: this.thresholds.magazineSize,
        fireInterval: this.thresholds.fireIntervalMs,
        reloadMs: this.thresholds.minReloadMs,
      }]).map((spec) => ({
        spec,
        ammo: spec.magazineSize,
        reloadingUntil: 0,
        nextShotAt: 0,
        right: spec.dual ? { spec, ammo: spec.magazineSize, reloadingUntil: 0, nextShotAt: 0 } : null,
      })),
      slot: 0,
      lastShotId: 0,
    });
  }

  setAdminBypass(playerId, enabled) {
    if (enabled) this.adminBypassIds.add(playerId);
    else this.adminBypassIds.delete(playerId);
  }

  isAdminBypass(playerId) {
    return this.adminBypassIds.has(playerId);
  }

  unregister(playerId) {
    this.players.delete(playerId);
    this.adminBypassIds.delete(playerId);
    const prefix = `${playerId}:`;
    const suffix = `:${playerId}`;
    for (const key of this.visibilityCache.keys()) {
      if (key.startsWith(prefix) || key.endsWith(suffix)) {
        this.visibilityCache.delete(key);
      }
    }
  }

  recordKickCooldown(ip, customCooldownMs = this.kickCooldownMs) {
    if (!ip || customCooldownMs <= 0) return;
    const expiresAt = Date.now() + customCooldownMs;
    this.kickedIps.set(ip, Math.max(this.kickedIps.get(ip) || 0, expiresAt));
  }

  getKickCooldownRemaining(ip) {
    if (!ip) return 0;
    const expiresAt = this.kickedIps.get(ip);
    if (!expiresAt) return 0;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) {
      this.kickedIps.delete(ip);
      return 0;
    }
    return remaining;
  }

  setPlayerRtt(playerId, rttMs) {
    const st = this.players.get(playerId);
    if (!st || !Number.isFinite(rttMs)) return;
    const clamped = Math.min(500, Math.max(0, rttMs));
    st.rttMs = st.rttMs * 0.7 + clamped * 0.3;
  }

  onPlayerDied(playerId) {
    const st = this.players.get(playerId);
    if (!st) return;
    st.alive = false;
    st.airborneSince = 0;
    st.movementViolation = null;
    st.pendingSnapShot = null;
    const prefix = `${playerId}:`;
    const suffix = `:${playerId}`;
    for (const key of this.visibilityCache.keys()) {
      if (key.startsWith(prefix) || key.endsWith(suffix)) {
        this.visibilityCache.delete(key);
      }
    }
  }

  // =========================================================================
  // 0. ANTI-ESP: FILTRO VISIBILITÀ LINE-OF-SIGHT LATO SERVER (ZERO LEAK)
  // =========================================================================
  isTargetVisibleToObserver(observer, target, now = Date.now()) {
    if (!observer || !target || !observer.alive || !target.alive) return false;
    if (observer.id === target.id) return true;

    const key = `${observer.id}:${target.id}`;
    const entry = this.visibilityCache.get(key);
    const visibleNow = canObserverSeeTarget(this.map.colliders, observer, target);

    if (visibleNow) {
      const wasRecentlyVisible = entry && now - entry.lastSeenAt <= 450;
      this.visibilityCache.set(key, {
        lastSeenAt: now,
        becameVisibleAt: wasRecentlyVisible ? entry.becameVisibleAt : now,
      });
      return true;
    }

    if (entry && entry.lastSeenAt > 0 && now - entry.lastSeenAt <= this.thresholds.visibilityLingerMs) {
      return true;
    }

    this.metrics.culledPositions++;
    return false;
  }

  getTargetExposureMs(observerId, targetId, now = Date.now()) {
    const entry = this.visibilityCache.get(`${observerId}:${targetId}`);
    if (!entry || !entry.becameVisibleAt) return Infinity;
    return Math.max(0, now - entry.becameVisibleAt);
  }

  stats() {
    return {
      enabled: this.enabled,
      mode: 'vanguard-authoritative',
      trackedPlayers: this.players.size,
      totalKicks: this.metrics.kicks,
      culledPositions: this.metrics.culledPositions,
      aimFlags: this.metrics.aimFlags,
      kicksByReason: this.metrics.kicksByReason,
      rejectedByReason: this.metrics.rejectedByReason,
    };
  }

  _kick(reason) {
    if (!this.enabled) return { valid: true, kick: false };
    this.metrics.kicks++;
    this.metrics.kicksByReason[reason] = (this.metrics.kicksByReason[reason] || 0) + 1;
    return {
      valid: false,
      ok: false,
      kick: true,
      message: this.kickMessage,
      reason,
      cooldownMs: this.kickCooldownMs,
    };
  }

  _reject(reason) {
    this.metrics.rejectedByReason[reason] = (this.metrics.rejectedByReason[reason] || 0) + 1;
    return { valid: false, ok: false, kick: false, reason };
  }

  _confirmViolation(st, field, reason, now) {
    let violation = st[field];
    if (!violation || violation.reason !== reason || now - violation.lastAt > SAMPLE_GAP_MS) {
      violation = { reason, startAt: now, lastAt: now, samples: 0 };
      st[field] = violation;
    }
    violation.lastAt = now;
    violation.samples++;
    const grace = Math.max(MIN_VIOLATION_MS, CORRECTION_INTERVAL_MS + 2 * st.rttMs);
    if (violation.samples >= 6 && now - violation.startAt >= grace) {
      return this._kick(reason);
    }
    return this._reject(reason);
  }

  _rejectMove(st, reason, now) {
    const verdict = this._confirmViolation(st, 'movementViolation', reason, now);
    if (!verdict.kick && st.movementViolation.samples >= 3 && now >= st.nextCorrectionAt) {
      st.nextCorrectionAt = now + CORRECTION_INTERVAL_MS;
      verdict.correction = st.lastPos;
    }
    return verdict;
  }

  _addAimSuspicion(st, points, reason, now) {
    if (!this.enabled || !this.aimbotDetection) return { kick: false };
    const elapsedSec = Math.max(0, now - st.lastSuspicionDecayAt) / 1000;
    st.aimSuspicion = Math.max(0, st.aimSuspicion - elapsedSec * 0.35);
    st.lastSuspicionDecayAt = now;
    st.aimSuspicion += points;
    this.metrics.aimFlags++;
    if (st.aimSuspicion >= this.thresholds.aimSuspicionKickThreshold) {
      return this._kick(reason);
    }
    return { kick: false };
  }

  pruneExpiredCooldowns(now = Date.now()) {
    for (const [ip, expiresAt] of this.kickedIps) {
      if (now >= expiresAt) this.kickedIps.delete(ip);
    }
  }

  checkPacket(playerId) {
    if (!this.enabled || this.adminBypassIds.has(playerId)) return { ok: true };
    const st = this.players.get(playerId);
    if (!st) return { ok: true };

    const now = Date.now();
    const rate = this.thresholds.maxPacketsPerSec;
    const seconds = Math.max(0, now - st.lastPacketAt) / 1000;
    st.lastPacketAt = now;
    st.packetBudget = Math.min(rate * 2, st.packetBudget + rate * seconds);
    if (st.packetBudget < 1) {
      return this._confirmViolation(st, 'floodViolation', 'Flood pacchetti persistente', now);
    }
    st.packetBudget--;
    return { ok: true };
  }

  // =========================================================================
  // 1. CINEMATICA MIRA: RILEVAMENTO SILENT-AIM (SNAP-BACK) E AIMBOT
  // =========================================================================
  recordAimSample(playerId, yaw, pitch, isShot = false, now = Date.now()) {
    const st = this.players.get(playerId);
    if (!st || !st.alive || !this.enabled || !this.aimbotDetection || this.adminBypassIds.has(playerId)) {
      return { kick: false };
    }

    const hist = st.aimHistory;
    const prev = hist.length > 0 ? hist[hist.length - 1] : null;
    hist.push({ t: now, yaw, pitch, isShot });
    while (hist.length > 0 && now - hist[0].t > 1200) {
      hist.shift();
    }

    // Controllo Silent-Aim Snap-Back: il giocatore ha sparato con un flick improvviso
    // e nel pacchetto successivo è tornato esattamente all'angolo precedente allo sparo.
    if (!isShot && st.pendingSnapShot) {
      const snap = st.pendingSnapShot;
      const sinceShot = now - snap.t;
      if (sinceShot > this.thresholds.silentAimRevertWindowMs) {
        st.pendingSnapShot = null;
      } else if (snap.hitConfirmed) {
        const revertDist = angularDistance(snap.preYaw, snap.prePitch, yaw, pitch);
        const awayFromShot = angularDistance(snap.shotYaw, snap.shotPitch, yaw, pitch);
        if (
          revertDist <= this.thresholds.silentAimRevertMaxRad &&
          awayFromShot >= this.thresholds.silentAimMinSnapRad * 0.75
        ) {
          st.pendingSnapShot = null;
          return this._addAimSuspicion(st, 5.2, 'Silent-Aim / Snap-back rilevato', now);
        }
      }
    }

    if (isShot && prev) {
      const dtSec = Math.max(0.012, (now - prev.t) / 1000);
      const deltaRad = angularDistance(prev.yaw, prev.pitch, yaw, pitch);
      const rateRad = deltaRad / dtSec;
      if (deltaRad >= this.thresholds.silentAimMinSnapRad && now - prev.t <= 160) {
        st.pendingSnapShot = {
          t: now,
          preYaw: prev.yaw,
          prePitch: prev.pitch,
          shotYaw: yaw,
          shotPitch: pitch,
          hitConfirmed: false,
          deltaRad,
          rateRad,
        };
      } else {
        st.pendingSnapShot = {
          t: now,
          preYaw: prev.yaw,
          prePitch: prev.pitch,
          shotYaw: yaw,
          shotPitch: pitch,
          hitConfirmed: false,
          deltaRad,
          rateRad,
        };
      }
    }

    return { kick: false };
  }

  recordInvalidHit(playerId, now = Date.now()) {
    const st = this.players.get(playerId);
    if (!st || !this.enabled || this.adminBypassIds.has(playerId)) return { kick: false };
    st.invalidHits.push(now);
    while (st.invalidHits.length > 0 && now - st.invalidHits[0] > 4000) {
      st.invalidHits.shift();
    }
    if (st.invalidHits.length >= 10) {
      return this._kick('Manomissione pacchetti colpo');
    }
    return { kick: false };
  }

  recordIntegrityViolation(playerId, code) {
    const st = this.players.get(playerId);
    if (!st || !this.enabled || this.adminBypassIds.has(playerId)) return { kick: false };
    st.integrityFlags++;
    this.metrics.rejectedByReason[`Client integrity: ${code}`] =
      (this.metrics.rejectedByReason[`Client integrity: ${code}`] || 0) + 1;
    if (st.integrityFlags >= 3) {
      return this._kick('Client modificato o script non autorizzato');
    }
    return { kick: false };
  }

  // =========================================================================
  // 2. SOGLIA SPAWN (Solo punti di ingresso ufficiali)
  // =========================================================================
  validateSpawn(playerId, x, y, z, yaw) {
    if (!this.enabled || this.adminBypassIds.has(playerId)) return { valid: true, x, y: Math.max(0, y), z, yaw };
    const st = this.players.get(playerId);
    if (!st) return { valid: true, x, y, z, yaw };

    let nearest = this.map.spawnPoints[0];
    let distance = Math.hypot(nearest.x - x, nearest.z - z);
    for (const spot of this.map.spawnPoints) {
      const next = Math.hypot(spot.x - x, spot.z - z);
      if (next >= distance) continue;
      nearest = spot;
      distance = next;
    }
    return { valid: true, x: nearest.x, y: 0, z: nearest.z, yaw: distance <= 2.8 ? yaw : nearest.yaw };
  }

  onPlayerSpawned(playerId, x, y, z, yaw) {
    const st = this.players.get(playerId);
    if (!st) return;
    const now = Date.now();
    st.alive = true;
    st.aimHistory = [];
    st.pendingSnapShot = null;
    st.roboticHeadStreak = 0;
    this.resetMovement(st, x, y, z, yaw, now);
    st.slot = 0;
    for (const weapon of st.weapons) {
      weapon.ammo = weapon.spec.magazineSize;
      weapon.reloadingUntil = 0;
      weapon.nextShotAt = 0;
      if (weapon.right) Object.assign(weapon.right, { ammo: weapon.spec.magazineSize, reloadingUntil: 0, nextShotAt: 0 });
    }
  }

  onPlayerTeleported(playerId, x, y, z, yaw) {
    const st = this.players.get(playerId);
    if (st) this.resetMovement(st, x, y, z, yaw, Date.now());
  }

  onPlayerDodged(playerId, x, y, z, now) {
    const st = this.players.get(playerId);
    if (!st) return;
    Object.assign(st.lastPos, { x, y, z });
    st.history.push({ t: now, x, y, z });
    while (st.history.length > 0 && now - st.history[0].t > this.thresholds.historyWindowMs) {
      st.history.shift();
    }
  }

  resetMovement(st, x, y, z, yaw, now) {
    st.lastPos = { x, y, z, yaw, pitch: 0 };
    st.lastMoveAt = now;
    st.lastSampleAt = now;
    st.grounded = true;
    st.lastGroundY = y;
    st.airborneSince = 0;
    st.movementViolation = null;
    st.nextCorrectionAt = 0;
    st.movementCredit = MOVEMENT_BURST_METERS;
    st.history = [{ t: now, x, y, z }];
  }

  // =========================================================================
  // 3. SOGLIE MOVIMENTO, VELOCITÀ, SWEPT ANTI-NOCLIP E VOLO
  // =========================================================================
  validateMove(playerId, x, y, z, yaw, pitch, boost) {
    const st = this.players.get(playerId);
    if (!this.enabled || !st || !st.alive) {
      return { valid: true, x, y, z, yaw, pitch };
    }
    if (this.adminBypassIds.has(playerId)) {
      const now = Date.now();
      st.lastPos = { x, y, z, yaw, pitch };
      st.lastMoveAt = now;
      st.history.push({ t: now, x, y, z });
      while (st.history.length > 0 && now - st.history[0].t > this.thresholds.historyWindowMs) {
        st.history.shift();
      }
      return { valid: true, x, y, z, yaw, pitch };
    }

    const now = Date.now();
    const sampleGap = now - st.lastSampleAt;
    st.lastSampleAt = now;

    if (
      Math.abs(x) > this.thresholds.worldLimit ||
      Math.abs(z) > this.thresholds.worldLimit ||
      y < this.thresholds.minAltitude ||
      y > this.thresholds.maxAltitude
    ) {
      return this._rejectMove(st, 'Posizione fuori arena', now);
    }

    const elapsed = Math.max(0, now - st.lastMoveAt) / 1000;
    const horizontal = Math.hypot(x - st.lastPos.x, z - st.lastPos.z);
    const vertical = Math.abs(y - st.lastPos.y);
    const baseSpeed = this.thresholds.maxSustainedSpeed;
    const boostedMs = boost ? Math.max(0, Math.min(now, boost.to) - Math.max(st.lastMoveAt, boost.from)) : 0;
    const extraTravel = boost ? (boostedMs / 1000) * Math.max(0, boost.speed - baseSpeed) : 0;
    const availableTravel = st.movementCredit + elapsed * baseSpeed + extraTravel;

    if (horizontal > availableTravel || vertical > 2 + elapsed * 45) {
      return this._rejectMove(st, 'Spostamento incompatibile con il tempo trascorso', now);
    }

    // Controllo endpoint dentro ostacoli solidi
    if (isInsideSolidCollider(this.map.colliders, x, y, z)) {
      return this._rejectMove(st, 'Compenetrazione persistente in un ostacolo', now);
    }

    // Swept Anti-Noclip: blocca teletrasporto/attraversamento attraverso muri sottili in un solo tick
    if (
      horizontal > 0.35 &&
      isLineOfSightBlocked(
        this.map.colliders,
        st.lastPos.x,
        Math.max(st.lastPos.y, y) + 0.9,
        st.lastPos.z,
        x,
        Math.max(st.lastPos.y, y) + 0.9,
        z,
      )
    ) {
      return this._rejectMove(st, 'Attraversamento ostacolo solido (Noclip)', now);
    }

    const supportY = getSupportHeight(this.map.colliders, x, z, 0.55, y);
    if (y <= supportY + 0.45) {
      st.grounded = true;
      st.lastGroundY = supportY;
      st.airborneSince = 0;
    } else {
      if (st.grounded || sampleGap > SAMPLE_GAP_MS) {
        st.grounded = false;
        st.airborneSince = now;
      }
      if (y - st.lastGroundY > this.thresholds.maxJumpRiseAboveSupport && sampleGap <= SAMPLE_GAP_MS) {
        return this._rejectMove(st, 'Salita oltre la quota del salto', now);
      }
      if (now - st.airborneSince > this.thresholds.maxAirTimeMs) {
        return this._rejectMove(st, 'Tempo in aria oltre il limite', now);
      }
    }

    st.movementViolation = null;
    st.movementCredit = Math.min(MOVEMENT_BURST_METERS, availableTravel - horizontal);
    st.lastPos = { x, y, z, yaw, pitch };
    st.lastMoveAt = now;
    st.history.push({ t: now, x, y, z });
    while (st.history.length > 0 && now - st.history[0].t > this.thresholds.historyWindowMs) {
      st.history.shift();
    }

    return { valid: true, x, y, z, yaw, pitch };
  }

  // =========================================================================
  // 4. SOGLIE MUNIZIONI, RICARICA, CADENZA DI TIRO
  // =========================================================================
  selectWeapon(playerId, slot) {
    const st = this.players.get(playerId);
    if (st?.weapons[slot]) st.slot = slot;
  }

  weaponState(playerId, now = Date.now(), right = false) {
    const st = this.players.get(playerId);
    const weapon = right ? st.weapons[st.slot].right : st.weapons[st.slot];
    if (!weapon) return { ammo: 0, reloadMs: 0 };
    if (weapon.reloadingUntil && now >= weapon.reloadingUntil) {
      weapon.reloadingUntil = 0;
      weapon.ammo = weapon.spec.magazineSize;
    }
    return { ammo: weapon.ammo, reloadMs: Math.max(0, weapon.reloadingUntil - now) };
  }

  onPlayerReload(playerId, right = false) {
    const st = this.players.get(playerId);
    if (!st || !st.alive) return;
    const now = Date.now();
    const weapon = right ? st.weapons[st.slot].right : st.weapons[st.slot];
    if (!weapon) return;
    const { ammo, reloadMs } = this.weaponState(playerId, now, right);
    if (weapon.spec.limited || reloadMs || ammo === weapon.spec.magazineSize) return;
    weapon.reloadingUntil = now + weapon.spec.reloadMs;
    weapon.ammo = 0;
  }

  validateShot(playerId, shotId, right = false) {
    const st = this.players.get(playerId);
    if (!st) return { valid: true };
    const weapon = right ? st.weapons[st.slot].right : st.weapons[st.slot];
    if (!weapon) return { valid: false };
    if ((!this.enabled || this.adminBypassIds.has(playerId)) && !weapon.spec.limited) return { valid: true };

    const now = Date.now();
    if (shotId <= st.lastShotId) return this._reject('Sparo duplicato o fuori ordine');
    st.lastShotId = shotId;

    const { ammo, reloadMs } = this.weaponState(playerId, now, right);
    if (reloadMs || ammo <= 0) return this._reject('Ricarica in corso');

    if (weapon.nextShotAt - now > this.thresholds.fireBurstToleranceMs) {
      return this._reject('Cadenza di tiro oltre il limite');
    }
    weapon.nextShotAt = Math.max(now, weapon.nextShotAt) + weapon.spec.fireInterval;
    weapon.ammo--;
    if (weapon.ammo === 0 && !weapon.spec.limited) weapon.reloadingUntil = now + weapon.spec.reloadMs;
    return { valid: true };
  }

  // =========================================================================
  // 5. VALIDAZIONE HITBOX 3D, ANTI-WALLBANG, ANTI-FAKE HEADSHOT & AIMBOT
  // =========================================================================
  validateHit(shooterId, targetId, shot, claimedHead, rules, shield = false) {
    if (!this.enabled) return { valid: true, head: claimedHead };

    const shooterSt = this.players.get(shooterId);
    const targetSt = this.players.get(targetId);
    if (!shooterSt || !targetSt) return { valid: false };

    const now = Date.now();
    const ageSec = (now - shot.t) / 1000;
    if (ageSec < -0.05 || ageSec > rules.projectileLife + 0.4) {
      return { valid: false };
    }

    const rewindMs = Math.min(this.thresholds.maxLagRewindMs, shooterSt.rttMs + INTERPOLATION_DELAY_MS);
    const targetPos = this._getRewoundPos(targetSt, now - rewindMs);

    const maxRange = Math.min(
      shot.weapon?.range ?? Infinity,
      Math.min(rules.projectileLife, ageSec + 0.4) * rules.projectileSpeed + 2.5,
    );
    const rayDx = shot.dx * maxRange;
    const rayDy = shot.dy * maxRange;
    const rayDz = shot.dz * maxRange;

    const bodyT = segmentVsCylinder(
      shot.ox,
      shot.oy,
      shot.oz,
      rayDx,
      rayDy,
      rayDz,
      targetPos.x,
      targetPos.z,
      BODY_RADIUS + this.thresholds.bodyHitMargin,
      targetPos.y - 0.15,
      targetPos.y + BODY_TOP + 0.15,
    );

    const headT = segmentVsCylinder(
      shot.ox,
      shot.oy,
      shot.oz,
      rayDx,
      rayDy,
      rayDz,
      targetPos.x,
      targetPos.z,
      HEAD_RADIUS + this.thresholds.headHitMargin,
      targetPos.y + BODY_TOP - 0.15,
      targetPos.y + HEAD_TOP + 0.2,
    );

    const shieldT = shield
      ? segmentVsCylinder(
          shot.ox,
          shot.oy,
          shot.oz,
          rayDx,
          rayDy,
          rayDz,
          targetPos.x,
          targetPos.z,
          1.12,
          targetPos.y - 0.05,
          targetPos.y + 1.83,
        )
      : Infinity;

    const bestT = Math.min(bodyT, headT, shieldT);
    if (bestT === Infinity || bestT > 1) {
      return { valid: false };
    }

    const hitX = shot.ox + rayDx * bestT;
    const hitY = shot.oy + rayDy * bestT;
    const hitZ = shot.oz + rayDz * bestT;
    if (isLineOfSightBlocked(this.map.colliders, shot.ox, shot.oy, shot.oz, hitX, hitY, hitZ)) {
      return { valid: false };
    }

    const head = claimedHead && headT !== Infinity;

    // Analisi comportamentale Aimbot / Silent-Aim / Triggerbot su colpo confermato
    if (this.aimbotDetection && !this.adminBypassIds.has(shooterId)) {
      const dist = Math.hypot(targetPos.x - shot.ox, targetPos.z - shot.oz);
      if (shooterSt.pendingSnapShot && Math.abs(shooterSt.pendingSnapShot.t - shot.t) <= 80) {
        shooterSt.pendingSnapShot.hitConfirmed = true;
        if (
          head &&
          dist > 8 &&
          shooterSt.pendingSnapShot.deltaRad >= this.thresholds.silentAimMinSnapRad &&
          shooterSt.pendingSnapShot.rateRad >= this.thresholds.inhumanFlickRateRadPerSec
        ) {
          const verdict = this._addAimSuspicion(shooterSt, 2.4, 'Flick disumano sulla testa rilevato', now);
          if (verdict.kick) return verdict;
        }
      }

      // Controllo Triggerbot: sparo a segno in < 55ms dalla prima comparsa dietro un muro
      const exposureMs = this.getTargetExposureMs(shooterId, targetId, shot.t);
      if (exposureMs < this.thresholds.triggerbotMinReactionMs && dist > 6) {
        const verdict = this._addAimSuspicion(shooterSt, 2.5, 'Triggerbot / Reazione disumana rilevata', now);
        if (verdict.kick) return verdict;
      }

      // Controllo precisione robotica consecutiva al centro esatto della testa
      if (head && dist > 6) {
        const headCenterY = targetPos.y + (BODY_TOP + HEAD_TOP) * 0.5;
        const toHeadX = targetPos.x - shot.ox;
        const toHeadY = headCenterY - shot.oy;
        const toHeadZ = targetPos.z - shot.oz;
        const len = Math.hypot(toHeadX, toHeadY, toHeadZ) || 1;
        const dot = Math.min(1, Math.max(-1, (shot.dx * toHeadX + shot.dy * toHeadY + shot.dz * toHeadZ) / len));
        const aimErrorRad = Math.acos(dot);
        if (aimErrorRad < 0.011) {
          shooterSt.roboticHeadStreak++;
          if (shooterSt.roboticHeadStreak >= 5) {
            const verdict = this._addAimSuspicion(shooterSt, 1.8, 'Aimbot lock-on rilevato', now);
            if (verdict.kick) return verdict;
          }
        } else {
          shooterSt.roboticHeadStreak = 0;
        }
      } else {
        shooterSt.roboticHeadStreak = 0;
      }
    }

    return { valid: true, head };
  }

  _getRewoundPos(targetState, timestamp) {
    const hist = targetState.history;
    if (!hist || hist.length === 0) return targetState.lastPos;
    if (timestamp <= hist[0].t) return hist[0];
    for (let i = hist.length - 1; i >= 0; i--) {
      const before = hist[i];
      if (before.t > timestamp) continue;
      const after = hist[i + 1];
      if (!after || before.t === timestamp || after.t - before.t > SAMPLE_GAP_MS) return before;
      const fraction = (timestamp - before.t) / (after.t - before.t);
      return {
        x: before.x + (after.x - before.x) * fraction,
        y: before.y + (after.y - before.y) * fraction,
        z: before.z + (after.z - before.z) * fraction,
      };
    }
    return hist[0];
  }
}
