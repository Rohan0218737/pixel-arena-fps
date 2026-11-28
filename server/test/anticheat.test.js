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
