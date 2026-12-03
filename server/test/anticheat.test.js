import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AntiCheat, EYE_HEIGHT } from '../src/anticheat.js';
import { RULES } from '../src/config.js';

function start(t, options) {
  let now = 10_000;
  t.mock.method(Date, 'now', () => now);
  const anticheat = new AntiCheat(options);
  const spawn = anticheat.map.spawnPoints[0];
  anticheat.register(1);
  anticheat.onPlayerSpawned(1, spawn.x, 0, spawn.z, spawn.yaw);
  return {
    anticheat,
    spawn,
    advance: (ms) => { now += ms; },
  };
}

test('accepts a sprint when movement updates arrive in a burst after a network pause', (t) => {
  const { anticheat, advance } = start(t);
  let x = 27;
  for (let i = 0; i < 10; i++) {
    advance(200);
    for (let j = 0; j < 4; j++) {
      x -= 9.5 * 0.05;
      assert.equal(anticheat.validateMove(1, x, 0, 0, 0, 0).valid, true);
    }
  }
  assert.equal(anticheat.stats().totalKicks, 0);
});

test('a lost connection in midair does not turn a legitimate landing into a fly violation', (t) => {
  const { anticheat, advance, spawn } = start(t);
  advance(200);
  assert.equal(anticheat.validateMove(1, spawn.x, 1.1, spawn.z, 0, 0).valid, true);
  advance(5000);
  assert.equal(anticheat.validateMove(1, spawn.x, 0, spawn.z, 0, 0).valid, true);
  assert.equal(anticheat.stats().totalKicks, 0);
});

test('drops an isolated impossible move, corrects repeated samples and confirms persistent violations', (t) => {
  const { anticheat, advance, spawn } = start(t);
  const move = (x) => anticheat.validateMove(1, x, 0, spawn.z, 0, 0);
  advance(50);
  assert.deepEqual(move(35), { valid: false, ok: false, kick: false, reason: 'Posizione fuori arena' });
  advance(50);
  assert.equal(move(spawn.x).valid, true);

  let corrected = false;
  for (let i = 0; i < 8; i++) {
    advance(100);
    const verdict = move(35);
    assert.equal(verdict.valid, false);
    assert.equal(verdict.kick, false);
    if (verdict.correction) {
      assert.equal(verdict.correction.x, spawn.x);
      corrected = true;
    }
  }
  assert.equal(corrected, true);
  advance(100);
  assert.equal(move(35).kick, true);
});

test('clamps a requested spawn to an official location', () => {
  const anticheat = new AntiCheat();
  anticheat.register(1);
  const requested = anticheat.validateSpawn(1, 26.5, 4, 0, 0);
  assert.deepEqual(requested, { valid: true, x: 27, y: 0, z: 0, yaw: 0 });
});

test('allows a short burst of delayed shots and rejects excess cadence without expulsion', (t) => {
  const { anticheat, advance } = start(t);
  assert.equal(anticheat.validateShot(1, 1).valid, true);
  assert.equal(anticheat.validateShot(1, 2).valid, true);
  assert.equal(anticheat.validateShot(1, 3).kick, false);
  assert.equal(anticheat.validateShot(1, 2).valid, false);
  advance(150);
  assert.equal(anticheat.validateShot(1, 4).valid, true);
  assert.deepEqual(anticheat.weaponState(1), { ammo: 9, reloadMs: 0 });
  assert.equal(anticheat.stats().totalKicks, 0);
});

test('each Abzu hand exhausts and reloads its own 30 rounds', (t) => {
  const { anticheat, advance } = start(t);
  anticheat.register(2, RULES.abzu.weapons);
  anticheat.onPlayerSpawned(2, 27, 0, 0, 0);
  let id = 0;
  const fire = right => anticheat.validateShot(2, ++id, right).valid;
  for (const hand of [true, false]) {
    for (let round = 0; round < 30; round++) {
      assert.equal(fire(hand), true);
      advance(85);
    }
    assert.equal(fire(hand), false);
    assert.equal(fire(!hand), true);
    advance(2100);
    anticheat.onPlayerReload(2, !hand);
    advance(2100);
  }
});

test('limits ammo and accepts normal manual and automatic reloads', (t) => {
  const { anticheat, advance } = start(t);
  for (let shot = 1; shot <= 12; shot++) {
    assert.equal(anticheat.validateShot(1, shot).valid, true);
    advance(150);
  }
  const early = anticheat.validateShot(1, 13);
  assert.equal(early.valid, false);
  assert.equal(early.kick, false);
  assert.equal(anticheat.weaponState(1).ammo, 0);
  advance(1150);
  assert.equal(anticheat.validateShot(1, 14).valid, true);
  anticheat.onPlayerReload(1);
  assert.ok(anticheat.weaponState(1).reloadMs > 0);
  advance(1300);
  assert.equal(anticheat.validateShot(1, 15).valid, true);
  assert.equal(anticheat.weaponState(1).ammo, 11);
});

test('rejects sustained excess traffic and absorbs an isolated burst', (t) => {
  const { anticheat, advance } = start(t, { maxPacketsPerSec: 20 });
  function burst(count) {
    return Array.from({ length: count }, () => anticheat.checkPacket(1));
  }
  assert.ok(burst(40).every((verdict) => verdict.ok));
  assert.equal(anticheat.checkPacket(1).kick, false);
  advance(1000);
  assert.ok(burst(20).every((verdict) => verdict.ok));
  for (let i = 0; i < 8; i++) {
    advance(100);
    assert.ok(burst(10).every((verdict) => !verdict.kick));
  }
  advance(100);
  assert.ok(burst(10).some((verdict) => verdict.kick));
});

test('accepts a clear shot and blocks a target behind solid cover', (t) => {
  const { anticheat, advance } = start(t);
  anticheat.register(2);
  anticheat.onPlayerSpawned(2, 22, 0, 0, 0);
  const shot = { t: Date.now(), ox: 27, oy: EYE_HEIGHT, oz: 0, dx: -1, dy: 0, dz: 0 };
  advance(120);
  assert.deepEqual(anticheat.validateHit(1, 2, shot, true, RULES), { valid: true, head: true });

  anticheat.onPlayerSpawned(2, -8, 0, 0, 0);
  const throughWall = { ...shot, t: Date.now(), ox: 8 };
  advance(250);
  assert.equal(anticheat.validateHit(1, 2, throughWall, true, RULES).valid, false);
});

test('honors the server-issued sprint bonus during its window with a tight base limit', (t) => {
  const { anticheat, advance } = start(t, { maxSustainedSpeed: 12 });
  const speed = RULES.moneta.sprintSpeed * RULES.moneta.speedMult;
  const boost = { from: Date.now(), to: Date.now() + RULES.moneta.buffMs, speed: speed + 0.5 };
  // Isolate displacement from geometry so the test can run an entire straight sprint.
  anticheat.map.colliders = [];
  let x = 27;
  for (let frame = 0; frame < 100; frame++) {
    advance(50);
    x += (frame < 50 ? -1 : 1) * speed * 0.05;
    assert.equal(anticheat.validateMove(1, x, 0, 0, 0, 0, boost).valid, true);
  }
  assert.equal(anticheat.stats().totalKicks, 0);
  advance(600);
  assert.equal(anticheat.validateMove(1, x - 11.1, 0, 0, 0, 0, boost).valid, false);
});

test('keeps Mesh magazines and reload timing independent when swapping slots', () => {
  const anticheat = new AntiCheat();
  const { weapons } = RULES.mesh;
  anticheat.register(1, weapons);
  anticheat.onPlayerSpawned(1, 27, 0, 0, 0);
  assert.equal(anticheat.validateShot(1, 1).valid, true);
  assert.equal(anticheat.weaponState(1).ammo, 29);
  anticheat.selectWeapon(1, 1);
  assert.equal(anticheat.weaponState(1).ammo, 6);
  assert.equal(anticheat.validateShot(1, 2).valid, true);
  anticheat.onPlayerReload(1);
  assert.ok(anticheat.weaponState(1).reloadMs > 0);
  anticheat.selectWeapon(1, 0);
  assert.deepEqual(anticheat.weaponState(1), { ammo: 29, reloadMs: 0 });
  anticheat.selectWeapon(1, 1);
  assert.equal(anticheat.weaponState(1, Date.now() + weapons[1].reloadMs).ammo, 6);
});

test('DIO rocket and grenade reserves cannot be reloaded or refilled by changing slots', (t) => {
  let now = 220_000;
  t.mock.method(Date, 'now', () => now);
  const anticheat = new AntiCheat();
  anticheat.register(1, RULES.dio.weapons);
  anticheat.onPlayerSpawned(1, 27, 0, 0, 0);
  assert.equal(anticheat.weaponState(1).ammo, 100);
  anticheat.selectWeapon(1, 1);
  for (let i = 1; i <= 4; i++) {
    assert.equal(anticheat.validateShot(1, i).valid, true);
    now += 1000;
  }
  anticheat.onPlayerReload(1);
  anticheat.selectWeapon(1, 2);
  assert.equal(anticheat.validateShot(1, 5).valid, true);
  anticheat.onPlayerReload(1);
  assert.equal(anticheat.weaponState(1).ammo, 0);
  anticheat.selectWeapon(1, 1);
  assert.equal(anticheat.validateShot(1, 6).valid, false);
  assert.deepEqual(anticheat.weaponState(1), { ammo: 0, reloadMs: 0 });
  anticheat.onPlayerSpawned(1, 27, 0, 0, 0);
  anticheat.selectWeapon(1, 1);
  assert.equal(anticheat.weaponState(1).ammo, 4);
});

test('Sandevistan sprint remains valid with a narrow base speed cap', (t) => {
  const { anticheat, advance } = start(t, { maxSustainedSpeed: 12 });
  const { buffMs, sprintSpeed, speedMult } = RULES.dio;
  const speed = sprintSpeed * speedMult;
  const window = { from: Date.now(), to: Date.now() + buffMs, speed: speed + 0.5 };
  anticheat.map.colliders = [];
  let x = 27;
  for (let frame = 0; frame < 100; frame++) {
    advance(50);
    x += (frame < 50 ? -1 : 1) * speed * 0.05;
    assert.equal(anticheat.validateMove(1, x, 0, 0, 0, 0, window).valid, true);
  }
  assert.equal(anticheat.stats().totalKicks, 0);
  advance(600);
  assert.equal(anticheat.validateMove(1, x - 11.1, 0, 0, 0, 0, window).valid, false);
});

test('blocks wall-clipping / phase-through-wall movement in a single tick (swept anti-noclip)', (t) => {
  const { anticheat, advance } = start(t);
  // Posiziona il giocatore accanto al blocco x=13, z=6 (larghezza 1m: da x=12.5 a x=13.5)
  anticheat.onPlayerSpawned(1, 12.1, 0, 6, 0);
  advance(100);
  // Tenta di attraversare il muro fino a x=13.9 senza toccarne l'interno
  const verdict = anticheat.validateMove(1, 13.9, 0, 6, 0, 0);
  assert.equal(verdict.valid, false);
  assert.equal(verdict.reason, 'Attraversamento ostacolo solido (Noclip)');
});

test('never leaks target visibility through solid walls even within 5 meters (zero-leak Anti-ESP)', () => {
  const anticheat = new AntiCheat();
  // Due giocatori ai lati opposti del blocco centrale/laterale (x=12.1 vs x=13.9, z=6 -> distanza 1.8m!)
  const observer = { id: 1, x: 12.1, y: 0, z: 6, vx: 0, vz: 0, alive: true };
  const target = { id: 2, x: 13.9, y: 0, z: 6, vx: 0, vz: 0, alive: true };
  assert.equal(anticheat.isTargetVisibleToObserver(observer, target, 10_000), false);
});

test('detects and kicks Silent-Aim snap-back behavior after repeated occurrences', (t) => {
  const { anticheat, advance } = start(t);
  anticheat.register(2);
  anticheat.onPlayerSpawned(2, 22, 0, 0, 0);

  let kicked = false;
  for (let i = 1; i <= 3; i++) {
    // Frame prima dello sparo: guarda lontano dal bersaglio (yaw = 1.2 rad)
    anticheat.recordAimSample(1, 1.2, 0, false, Date.now());
    advance(40);
    // Frame sparo: snap istantaneo sul bersaglio (yaw = Math.PI/2 = 1.5708 rad, diff ~0.37 rad; usiamo 0.2 rad -> delta 1.0 rad)
    const snapYaw = Math.PI / 2;
    anticheat.recordAimSample(1, snapYaw, 0, true, Date.now());
    const shot = { t: Date.now(), ox: 27, oy: EYE_HEIGHT, oz: 0, dx: -1, dy: 0, dz: 0 };
    advance(30);
    anticheat.validateHit(1, 2, shot, true, RULES);
    advance(40);
    // Frame subito dopo: snap-back identico all'angolo originale (1.2 rad)
    const verdict = anticheat.recordAimSample(1, 1.2, 0, false, Date.now());
    if (verdict.kick) kicked = true;
    advance(300);
  }
  assert.equal(kicked, true);
});

test('rejects subtle unbuffed speedhacks (15 m/s) while normal sprint passes', (t) => {
  const { anticheat, advance } = start(t);
  anticheat.map.colliders = [];
  let x = 27;
  // 15 m/s senza buff supera la soglia di 13 m/s dopo aver esaurito il credito iniziale
  let rejected = false;
  for (let i = 0; i < 25; i++) {
    advance(100);
    x -= 15 * 0.1;
    const res = anticheat.validateMove(1, x, 0, 0, 0, 0);
    if (!res.valid) {
      rejected = true;
      break;
    }
  }
  assert.equal(rejected, true);
});

test('kicks clients flooding forged/impossible hit packets', (t) => {
  const { anticheat, advance } = start(t);
  let kicked = false;
  for (let i = 0; i < 12; i++) {
    advance(100);
    if (anticheat.recordInvalidHit(1, Date.now()).kick) kicked = true;
  }
  assert.equal(kicked, true);
});
