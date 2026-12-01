import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchOrdnance, rocketDamage, stepOrdnance, visibleBlast } from '../src/dio.js';

const owner = { id: 1, x: 0, y: 0, z: 0, alive: true };
const target = { id: 2, x: 6, y: 0, z: 0, alive: true };
const world = new Map([[1, owner], [2, target]]);
const view = { ox: 0, oy: 1.62, oz: 0, dx: 1, dy: 0, dz: 0 };
const wall = { type: 'box', solid: true, minX: 4, maxX: 4.35, minY: 0, maxY: 4, minZ: -2, maxZ: 2 };

test('rocket distinguishes direct impacts and the three splash tiers', () => {
  const rocket = launchOrdnance(owner, 'rocket', view, 0);
  const result = stepOrdnance(rocket, 250, [], world);
  assert.equal(result.direct, target);
  assert.equal(rocketDamage(0, true), 100);
  assert.deepEqual([1.5, 2.5, 4.5, 5.6].map(d => rocketDamage(d)), [90, 40, 10, 0]);
});

test('rocket stops at cover and splash stays on the exposed side', () => {
  const rocket = launchOrdnance(owner, 'rocket', view, 0);
  const result = stepOrdnance(rocket, 250, [wall], world);
  assert.equal(result.direct, null);
  assert.ok(rocket.pos[0] < wall.minX && rocket.pos[0] > 3.95);
  assert.equal(visibleBlast(rocket.pos, target, [wall]), false);
  assert.equal(visibleBlast(rocket.pos, owner, [wall]), true);
});

test('smoke and flash follow a thrown arc, stop at cover and use separate fuses', () => {
  for (const [kind, ms] of [['flash', 1050], ['smoke', 1200]]) {
    const item = launchOrdnance(owner, kind, view, 0);
    assert.equal(stepOrdnance(item, 100, [wall], world), null);
    assert.ok(item.pos[1] > view.oy);
    assert.equal(stepOrdnance(item, ms - 1, [wall], world), null);
    assert.ok(item.rest);
    assert.deepEqual(stepOrdnance(item, ms, [wall], world), { direct: null });
  }
});
