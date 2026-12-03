import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { Server } from 'socket.io';
import { io as connect } from '../../client/vendor/socket.io.esm.min.js';
import { RULES, LIMITS } from '../src/config.js';
import { createGame } from '../src/game.js';
import { buildArenaMap } from '../src/map.js';

function receive(socket, event, predicate = () => true, timeout = 1500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`Timeout waiting for ${event}`));
    }, timeout);
    function listener(message) {
      if (!predicate(message)) return;
      clearTimeout(timer);
      socket.off(event, listener);
      resolve(message);
    }
    socket.on(event, listener);
  });
}

async function startArena(t) {
  const http = createServer();
  const io = new Server(http);
  const game = createGame(io, { rules: RULES, limits: LIMITS, accessCode: '' });
  const listening = once(http, 'listening');
  http.listen(0, '127.0.0.1');
  await listening;
  const url = `http://127.0.0.1:${http.address().port}`;
  const sockets = [];
  const { spawnPoints } = buildArenaMap();

  async function enter(name, spawn, yaw, face) {
    const socket = connect(url, { autoConnect: false, reconnection: false, transports: ['websocket'] });
    sockets.push(socket);
    const connected = receive(socket, 'connect');
    socket.connect();
    await connected;
    const join = await socket.timeout(1500).emitWithAck('join', { name, face });
    assert.equal(join.ok, true);
    const spawned = receive(socket, 'spawned', (message) => message.id === join.id);
    socket.emit('spawn', [spawn.x, 0, spawn.z, yaw]);
    return { socket, id: join.id, spawn: await spawned };
  }

  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    game.close();
    await io.close();
  });
  return { game, enter, spawnPoints };
}

test('multiplayer accepts a turn and shot in the same update, then applies damage', async (t) => {
  const { game, enter, spawnPoints } = await startArena(t);
  const start = spawnPoints[0];
  const end = spawnPoints[11];
  const yaw = Math.atan2(start.x - end.x, start.z - end.z);
  const shooter = await enter('Corridore', start, yaw - Math.PI);
  const target = await enter('Bersaglio', end, end.yaw);

  const sampled = receive(target.socket, 'shot', (message) => message.id === shooter.id);
  shooter.socket.emit('shoot', {
    s: 1,
    o: [start.x, 1.62, start.z],
    d: [-Math.sin(yaw), 0, -Math.cos(yaw)],
    view: [start.x, 0, start.z, yaw, 0],
  });
  const shot = await sampled;
  assert.deepEqual(shot.o, [start.x, 1.62, start.z]);
  assert.ok(Math.abs(shot.d[0] + Math.sin(yaw)) < 0.001);

  const damaged = receive(target.socket, 'damaged', (message) => message.id === target.id);
  shooter.socket.emit('hit', { shot: 1, target: target.id, head: true });
  assert.equal((await damaged).hp, RULES.maxHealth - RULES.damageHead);
  assert.equal(game.stats().anticheat.totalKicks, 0);
});

test('Moneta gets one injection and bullet resistance only after landing and within the buff', async (t) => {
  let now = 100_000;
  t.mock.method(Date, 'now', () => now);
  const { game, enter, spawnPoints } = await startArena(t);
  const start = spawnPoints[0];
  const end = spawnPoints[11];
  const yaw = Math.atan2(start.x - end.x, start.z - end.z);
  const shooter = await enter('Ospite', start, yaw, 'training');
  const target = await enter('Moneta', end, end.yaw, 'compagno6');
  const { socket } = target;
  const drain = (peer) => peer.timeout(1500).emitWithAck('latency');

  assert.equal(shooter.spawn.loadout, undefined);
  assert.equal(target.spawn.loadout.injection, true);

  const shot = async (s, head = false) => {
    const projectile = receive(socket, 'shot', (msg) => msg.id === shooter.id);
    const damaged = receive(socket, 'damaged', (msg) => msg.id === target.id);
    shooter.socket.emit('shoot', {
      s, view: [start.x, 0, start.z, yaw, 0],
    });
    await projectile;
    shooter.socket.emit('hit', { shot: s, target: target.id, head });
    return (await damaged).hp;
  };

  socket.emit('loadout:injection');
  await drain(socket);
  const launched = receive(socket, 'loadout:sync');
  const flying = receive(shooter.socket, 'snap', (msg) => msg.p.some(([id, , , , , , phase]) => id === target.id && phase > 0));
  socket.emit('loadout:coin');
  assert.equal((await launched).flightLeft, RULES.moneta.flightMs);
  await flying;
  assert.equal(await shot(1, true), 60);

  const healed = receive(socket, 'healed');
  socket.emit('loadout:injection');
  assert.equal((await healed).hp, 80);
  socket.emit('loadout:injection');
  socket.emit('loadout:coin');
  await drain(socket);

  now += RULES.moneta.flightMs;
  const glowing = receive(shooter.socket, 'snap', (msg) => msg.p.some(([id, , , , , , phase]) => id === target.id && phase === -5000));
  await glowing;
  assert.equal(await shot(2), 62);

  now += RULES.moneta.buffMs;
  assert.equal(await shot(3), 42);
  now += RULES.moneta.cooldownMs - RULES.moneta.flightMs - RULES.moneta.buffMs;
  const ready = receive(socket, 'loadout:sync');
  socket.emit('loadout:coin');
  const recast = await ready;
  assert.equal(recast.cooldownLeft, RULES.moneta.cooldownMs);
  assert.equal(recast.injection, false);
  assert.equal(game.stats().anticheat.totalKicks, 0);
});

for (const scenario of [
  { title: 'clear return', startIndex: 1, endIndex: 2, blocked: false },
  { title: 'return stops at cover', startIndex: 0, endIndex: 11, blocked: true },
]) {
  test(`Mesh freezes and returns absorbed shots at expiry (${scenario.title})`, async (t) => {
    let now = 200_000;
    t.mock.method(Date, 'now', () => now);
    const { game, enter, spawnPoints } = await startArena(t);
    const start = spawnPoints[scenario.startIndex];
    const end = spawnPoints[scenario.endIndex];
    const yaw = Math.atan2(start.x - end.x, start.z - end.z);
    const shooter = await enter('Ospite', start, yaw, 'training');
    const mesh = await enter('Mesh', end, end.yaw, 'compagno4');
    assert.equal(mesh.spawn.loadout.injection, true);
    const sync = receive(mesh.socket, 'loadout:sync');
    mesh.socket.emit('loadout:shield', [end.x, 0, end.z, end.yaw, 0]);
    assert.equal((await sync).shieldLeft, 3000);
    mesh.socket.emit('state', [end.x + 2.2, 0, end.z + 0.6, end.yaw, 0]);
    await mesh.socket.timeout(1500).emitWithAck('latency');
    const frozen = await receive(shooter.socket, 'snap', (msg) => msg.p.some(([id, , , , , , , shield]) => id === mesh.id && shield > 0));
    assert.deepEqual(frozen.p.find(([id]) => id === mesh.id).slice(1, 4), [end.x, 0, end.z]);

    const sent = receive(mesh.socket, 'shot', (msg) => msg.id === shooter.id);
    shooter.socket.emit('shoot', { s: 1, view: [start.x, 0, start.z, yaw, 0] });
    await sent;
    const absorbed = receive(mesh.socket, 'damaged', (msg) => msg.id === mesh.id);
    shooter.socket.emit('hit', { shot: 1, target: mesh.id, head: true });
    assert.equal((await absorbed).hp, 98);

    let released = false;
    mesh.socket.once('mesh:bounce', () => { released = true; });
    now += 2999;
    await receive(mesh.socket, 'snap');
    assert.equal(released, false);

    const bounce = receive(mesh.socket, 'mesh:bounce');
    now += 1;
    const returned = await bounce;
    assert.equal(returned.blocked, scenario.blocked);
    if (scenario.blocked) {
      assert.notDeepEqual(returned.end, [start.x, 1.25, start.z]);
      let hitBehindCover = false;
      shooter.socket.on('damaged', (msg) => { if (msg.id === shooter.id) hitBehindCover = true; });
      now += returned.travelMs + 100;
      await receive(shooter.socket, 'snap');
      assert.equal(hitBehindCover, false);
      assert.equal(game.stats().anticheat.totalKicks, 0);
    } else {
      assert.deepEqual(returned.end, [start.x, 1.25, start.z]);
      const reflected = receive(shooter.socket, 'damaged', (msg) => msg.id === shooter.id);
      now += returned.travelMs + 100;
      assert.equal((await reflected).hp, 88);
    }
    const healed = receive(mesh.socket, 'healed', (msg) => msg.id === mesh.id);
    mesh.socket.emit('loadout:injection');
    assert.equal((await healed).hp, 100);
  });
}

test('Mesh uses slot-specific bullet damage and only swings the AK', async (t) => {
  let now = 300_000;
  t.mock.method(Date, 'now', () => now);
  const { enter, spawnPoints } = await startArena(t);
  const start = spawnPoints[1];
  const end = spawnPoints[2];
  const yaw = Math.atan2(start.x - end.x, start.z - end.z);
  const mesh = await enter('Mesh', start, yaw, 'compagno4');
  const target = await enter('Ospite', end, end.yaw, 'training');
  const view = [end.x + (start.x - end.x) * 0.13, 0, end.z + (start.z - end.z) * 0.13, yaw, 0];
  now += 2000;

  async function shoot(id, slot, weapon) {
    mesh.socket.emit('weapon:select', slot);
    const fired = receive(target.socket, 'shot', (msg) => msg.id === mesh.id && !msg.occluded);
    mesh.socket.emit('shoot', { s: id, view, slot });
    assert.equal((await fired).weapon, weapon);
    const damaged = receive(target.socket, 'damaged', (msg) => msg.id === target.id);
    mesh.socket.emit('hit', { shot: id, target: target.id, head: false });
    return (await damaged).hp;
  }

  assert.equal(await shoot(1, 1, 'revolver'), 68);
  mesh.socket.emit('mesh:melee', view);
  await mesh.socket.timeout(1500).emitWithAck('latency');
  assert.equal(await shoot(2, 0, 'ak47'), 44);
  const melee = receive(target.socket, 'mesh:melee', (msg) => msg.id === mesh.id);
  const damaged = receive(target.socket, 'damaged', (msg) => msg.id === target.id);
  mesh.socket.emit('mesh:melee', view);
  await melee;
  assert.equal((await damaged).hp, 16);
});

test('DIO gets armor and full injection, and a direct rocket applies 100 damage', async (t) => {
  let now = 390_000;
  t.mock.method(Date, 'now', () => now);
  const { enter, spawnPoints } = await startArena(t);
  const a = spawnPoints[1];
  const b = spawnPoints[2];
  const toward = Math.atan2(a.x - b.x, a.z - b.z);
  const dio = await enter('DIO', a, toward, 'compagno1');
  const other = await enter('Moneta', b, toward + Math.PI, 'compagno6');
  const { socket } = dio;
  assert.equal(dio.spawn.armor, 100);
  const skill = receive(socket, 'loadout:sync');
  socket.emit('loadout:sandevistan');
  const ability = await skill;
  assert.equal(ability.buffLeft, 5000);
  assert.equal(ability.cooldownLeft, 30000);
  const shotAck = receive(socket, 'shot');
  other.socket.emit('shoot', {s: 1, view: [b.x, 0, b.z, toward + Math.PI, 0]});
  await shotAck;
  const damage = receive(socket, 'damaged', (message) => message.id === dio.id);
  other.socket.emit('hit', {shot: 1, target: dio.id, head: true});
  const absorbed = await damage;
  assert.equal(absorbed.hp, 100);
  assert.equal(absorbed.armor, 60);
  const healed = receive(socket, 'healed');
  socket.emit('loadout:injection');
  assert.equal((await healed).armor, 100);

  const minigun = receive(other.socket, 'shot', (message) => message.weapon === 'minigun');
  socket.emit('shoot', {s: 1, slot: 0, view: [a.x, 0, a.z, toward, 0]});
  await minigun;
  const chip = receive(other.socket, 'damaged', (message) => message.id === other.id);
  socket.emit('hit', {shot: 1, target: other.id, head: true});
  assert.equal((await chip).hp, 95);

  socket.emit('weapon:select', 1);
  socket.emit('shoot', {s: 2, slot: 1, view: [a.x, 0, a.z, toward, 0]});
  await socket.timeout(1500).emitWithAck('latency');
  const impact = receive(other.socket, 'dio:impact');
  const died = receive(other.socket, 'died', (message) => message.id === other.id);
  now += 1000;
  assert.equal((await impact).kind, 'rocket');
  assert.equal((await died).by, dio.id);
});

test('Dih starts with armor, fires seven pellets per shell and dodges only during the buff', async (t) => {
  let now = 200_000;
  t.mock.method(Date, 'now', () => now);
  const { enter, spawnPoints } = await startArena(t);
  const start = spawnPoints[0];
  const end = spawnPoints[11];
  const yaw = Math.atan2(start.x - end.x, start.z - end.z);
  const peer = await enter('Ospite', start, yaw, 'training');
  const dih = await enter('Dih', end, end.yaw, 'compagno5');
  const drain = (socket) => socket.timeout(1500).emitWithAck('latency');
  assert.equal(dih.spawn.armor, 50);

  async function sendShot(s, heading = yaw) {
    const fired = receive(dih.socket, 'shot');
    peer.socket.emit('shoot', { s, view: [start.x, 0, start.z, heading, 0] });
    await fired;
  }

  const drinking = receive(dih.socket, 'loadout:sync');
  const remoteDrink = receive(peer.socket, 'dih:drink');
  const remoteLaunch = receive(peer.socket, 'dih:impact', () => true, 3000);
  dih.socket.emit('loadout:drink');
  assert.equal((await drinking).flightLeft, 2000);
  assert.equal((await remoteDrink).id, dih.id);
  now += 2000;
  await sendShot(1);
  const dodged = receive(dih.socket, 'dih:dodge');
  peer.socket.emit('hit', { shot: 1, target: dih.id, head: true });
  const dodge = await dodged;
  assert.equal(dodge.id, dih.id);
  assert.equal(dodge.serial, 1);
  const [dx, dy, dz] = dodge.anchor;
  assert.ok(Math.hypot(dx - end.x, dz - end.z) >= .3);
  dih.socket.emit('state', [end.x, 0, end.z, end.yaw, 0]);
  await drain(dih.socket);

  now += 7000;
  await sendShot(2, Math.atan2(start.x - dx, start.z - dz));
  const damaged = receive(dih.socket, 'damaged');
  peer.socket.emit('hit', { shot: 2, target: dih.id });
  assert.equal((await damaged).armor, 30);

  dih.socket.emit('weapon:select', 1);
  await drain(dih.socket);
  const pumpland = receive(peer.socket, 'shot');
  const back = Math.atan2(dx - start.x, dz - start.z);
  const firePump = (s) => dih.socket.emit('shoot', { s, slot: 1, view: [dx, dy, dz, back, 0, dodge.serial] });
  firePump(1);
  const volley = await pumpland;
  assert.equal(volley.rays.length, 7);
  assert.equal(volley.range, 12);
  assert.equal(new Set(volley.rays.map(ray => ray.join(','))).size, 7);
  const ammo = receive(dih.socket, 'weapon:sync');
  firePump(2);
  assert.equal((await ammo).ammo, 4);
  assert.equal((await remoteLaunch).id, dih.id);
});

test('Barattolo grazes without damage, then kills a fully armored target with one direct hit', async (t) => {
  const { enter, spawnPoints } = await startArena(t);
  const start = spawnPoints[0];
  const end = spawnPoints[11];
  const bearing = (x, z) => Math.atan2(start.x - x, start.z - z);
  const yaw = bearing(end.x, end.z);
  const shooter = await enter('Barattolo', start, yaw, 'compagno2');
  const target = await enter('DIO', end, end.yaw, 'compagno1');
  assert.equal(shooter.spawn.armor, 100);

  const shot = (s, heading) => shooter.socket.emit('shoot', { s, slot: 0, view: [start.x, 0, start.z, heading, 0] });
  const grazed = receive(target.socket, 'barattolo:ragdoll', msg => !msg.full);
  const tracer = receive(target.socket, 'shot');
  shot(1, yaw + .045);
  const graze = await grazed;
  assert.equal((await tracer).speed, RULES.barattolo.weapons[0].speed);
  assert.ok(Math.hypot(graze.anchor[0] - end.x, graze.anchor[2] - end.z) > 1);
  assert.equal(graze.serial, 1);

  await new Promise(resolve => setTimeout(resolve, 1150));
  const hit = receive(target.socket, 'barattolo:ragdoll', msg => msg.full);
  const killed = receive(target.socket, 'died');
  shot(2, bearing(graze.anchor[0], graze.anchor[2]));
  assert.equal((await hit).id, target.id);
  assert.equal((await killed).id, target.id);

  const sync = receive(shooter.socket, 'weapon:sync');
  shot(3, yaw);
  const reload = await sync;
  assert.equal(reload.ammo, 0);
  assert.ok(reload.reloadMs >= 3900);
});

test('Vista Puff flags a target only after a Puff grenade covers a clear sightline', async (t) => {
  const { enter, spawnPoints } = await startArena(t);
  const start = spawnPoints[1];
  const end = spawnPoints[2];
  const yaw = Math.atan2(start.x - end.x, start.z - end.z);
  const shooter = await enter('Barattolo', start, yaw, 'compagno2');
  const target = await enter('Ospite', end, end.yaw, 'training');
  const cast = receive(shooter.socket, 'loadout:sync');
  shooter.socket.emit('loadout:puff');
  assert.equal((await cast).buffLeft, 10000);
  const marked = snapshot => snapshot.p.some(entry => entry[0] === target.id && entry[11] === true);
  const clear = await receive(shooter.socket, 'snap', snap => snap.p.some(entry => entry[0] === target.id));
  assert.equal(marked(clear), false);

  const impact = receive(shooter.socket, 'dio:impact', msg => msg.kind === 'puff-smoke', 2500);
  shooter.socket.emit('weapon:select', 2);
  shooter.socket.emit('shoot', { s: 1, slot: 2, view: [start.x, 0, start.z, yaw, 0] });
  await impact;
  await receive(shooter.socket, 'snap', marked, 2500);
});

test('the Barrett shatters the edge of Mesh’s shield and kills with a later unshielded hit', async (t) => {
  let now = 350_000;
  t.mock.method(Date, 'now', () => now);
  const { enter, spawnPoints } = await startArena(t);
  const start = spawnPoints[1];
  const end = spawnPoints[2];
  const yaw = Math.atan2(start.x - end.x, start.z - end.z);
  const shooter = await enter('Barattolo', start, yaw, 'compagno2');
  const mesh = await enter('Mesh', end, end.yaw, 'compagno4');
  const activated = receive(mesh.socket, 'loadout:sync', msg => msg.shieldLeft > 0);
  mesh.socket.emit('loadout:shield', [end.x, 0, end.z, end.yaw, 0]);
  await activated;

  const fire = (s, heading) => shooter.socket.emit('shoot', { s, slot: 0, view: [start.x, 0, start.z, heading, 0] });
  const breaking = receive(shooter.socket, 'mesh:shield-break', msg => msg.id === mesh.id);
  const sync = receive(mesh.socket, 'loadout:sync', msg => msg.shieldLeft === 0);
  const damage = [];
  mesh.socket.on('damaged', msg => damage.push(msg));
  const first = receive(mesh.socket, 'shot', msg => msg.s === 1);
  fire(1, yaw + .06);
  await first;
  now += 100;
  assert.equal((await breaking).shot, 1);
  assert.equal((await sync).cooldownLeft, RULES.mesh.cooldownMs - 100);
  assert.deepEqual(damage, []);

  now += 1100;
  const second = receive(mesh.socket, 'shot', msg => msg.s === 2);
  const died = receive(mesh.socket, 'died', msg => msg.id === mesh.id);
  fire(2, yaw);
  await second;
  now += 100;
  assert.equal((await died).by, shooter.id);
});

test('the wider flame consumes five fuel and deals thirty damage during Dih dodge', async (t) => {
  let now = 400_000;
  t.mock.method(Date, 'now', () => now);
  const { enter, spawnPoints } = await startArena(t);
  const p = spawnPoints[0];
  const shooter = await enter('Abzu', p, 0, 'compagno3');
  const target = await enter('Dih', p, 0, 'compagno5');
  target.socket.emit('loadout:drink');
  await target.socket.timeout(1500).emitWithAck('latency');
  shooter.socket.emit('weapon:select', 1);
  await shooter.socket.timeout(1500).emitWithAck('latency');
  now += RULES.dih.drinkMs + 1;
  for (let i = 1; i <= 5; i++) {
    const damaged = receive(target.socket, 'damaged', m => m.id === target.id);
    shooter.socket.emit('shoot', { s: i, slot: 1, view: [p.x - 2, 0, p.z + 2, 0, 0] });
    assert.equal((await damaged).armor, RULES.dih.armor - i * 6);
    now += 200;
  }
  const ammo = receive(shooter.socket, 'weapon:sync', m => m.shot === 5);
  shooter.socket.emit('shoot', { s: 5, slot: 1, view: [p.x - 2, 0, p.z + 2, 0, 0] });
  assert.equal((await ammo).ammo, 145);
});

test('Abzu can fire both magazines independently and BLE resolves holds and missed notifications', async (t) => {
  let now = 500_000;
  t.mock.method(Date, 'now', () => now);
  const { enter, spawnPoints } = await startArena(t);
  const start = spawnPoints[1];
  const end = spawnPoints[2];
  const yaw = Math.atan2(start.x - end.x, start.z - end.z);
  const caster = await enter('Abzu', start, yaw, 'compagno3');
  const success = await enter('Ospite', end, end.yaw, 'training');
  const shield = await enter('DIO', spawnPoints[4], 0, 'compagno1');
  const drain = (socket) => socket.timeout(1500).emitWithAck('latency');
  const hold = (peer, action, down) => peer.socket.emit('ble:hold', { action, down });
  const fire = (s, right) => caster.socket.emit('shoot', { s, right, slot: 0, view: [start.x, 0, start.z, yaw, 0] });

  const left = receive(success.socket, 'shot', msg => msg.s === 1);
  const right = receive(success.socket, 'shot', msg => msg.s === 2);
  fire(1, false);
  fire(2, true);
  assert.equal((await left).right, false);
  assert.equal((await right).right, true);

  hold(caster, 'charge', true);
  await drain(caster.socket);
  now += 1499;
  hold(caster, 'charge', false);
  await drain(caster.socket);
  const charge = receive(caster.socket, 'ble:state', msg => msg.charge > 0);
  hold(caster, 'charge', true);
  assert.equal((await charge).charge, 1500);
  const denied = receive(caster.socket, 'weapon:sync', msg => msg.shot === 3);
  fire(3, false);
  assert.equal((await denied).ammo, 29);
  const notified = receive(success.socket, 'ble:state', msg => msg.notice > 0);
  const shieldNotified = receive(shield.socket, 'ble:state', msg => msg.notice > 0);
  now += 1500;
  assert.equal((await notified).notice, 5000);
  await shieldNotified;

  now += 4750;
  const disabling = receive(success.socket, 'ble:state', msg => msg.disarm > 0);
  const interrupted = receive(shield.socket, 'ble:state', msg => msg.disarm > 0);
  hold(success, 'disarm', true);
  hold(shield, 'disarm', true);
  assert.deepEqual(await disabling, { charge: 0, notice: 250, disarm: 2500 });
  assert.equal((await interrupted).notice, 250);
  now += 400;
  const resumed = receive(shield.socket, 'ble:state', msg => msg.disarm === 0);
  hold(shield, 'disarm', false);
  assert.equal((await resumed).notice, 250);
  now += 249;
  const stillPending = receive(shield.socket, 'ble:state', msg => msg.notice === 1);
  hold(shield, 'disarm', false);
  await stillPending;

  const launched = receive(shield.socket, 'abzu:blast', msg => msg.id === shield.id);
  const damaged = receive(shield.socket, 'damaged', msg => msg.id === shield.id);
  now += 1;
  const blast = await launched;
  assert.equal(blast.duration - blast.flight, 1300);
  assert.equal((await damaged).armor, 0);
  const cleared = receive(success.socket, 'ble:state', msg => msg.notice === 0);
  now += 1850;
  await cleared;
});

test('automatic respawn chooses a farthest official point without client coordinates', async t => {
  const { enter, spawnPoints } = await startArena(t);
  const start = spawnPoints[0];
  const a = await enter('A', start, 0, 'training');
  const b = await enter('B', start, 0, 'training');
  // Nuova sessione della stessa connessione: B non ha ancora uno spawn.
  b.socket.emit('leave');
  const join = await b.socket.timeout(1500).emitWithAck('join', {name:'B',face:'training'});
  assert.equal(join.ok,true);
  const result = receive(b.socket,'spawned',m => m.id === join.id);
  b.socket.emit('spawn',null);
  const pos = await result;
  const distance = p => (p.x-a.spawn.x)**2 + (p.z-a.spawn.z)**2;
  assert.ok(spawnPoints.some(p => p.x === pos.x && p.z === pos.z));
  assert.equal(distance(pos),Math.max(...spawnPoints.map(distance)));
});
