import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { Server } from 'socket.io';
import { io as connect } from '../../client/vendor/socket.io.esm.min.js';
import { RULES, LIMITS } from '../src/config.js';
import { createGame } from '../src/game.js';
import { buildArenaMap } from '../src/map.js';

function receive(socket, event, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`Timeout waiting for ${event}`));
    }, 1500);
    function listener(message) {
      if (!predicate(message)) return;
      clearTimeout(timer);
      socket.off(event, listener);
      resolve(message);
    }
    socket.on(event, listener);
  });
}

test('multiplayer accepts a turn and shot in the same update, then applies damage', async () => {
  const http = createServer();
  const io = new Server(http);
  const game = createGame(io, { rules: RULES, limits: LIMITS, accessCode: '' });
  const listening = once(http, 'listening');
  http.listen(0, '127.0.0.1');
  await listening;
  const url = `http://127.0.0.1:${http.address().port}`;
  const sockets = [];
  const { spawnPoints } = buildArenaMap();

  async function enter(name, spawn, yaw) {
    const socket = connect(url, { autoConnect: false, reconnection: false, transports: ['websocket'] });
    sockets.push(socket);
    const connected = receive(socket, 'connect');
    socket.connect();
    await connected;
    const join = await socket.timeout(1500).emitWithAck('join', { name });
    assert.equal(join.ok, true);
    const spawned = receive(socket, 'spawned', (message) => message.id === join.id);
    socket.emit('spawn', [spawn.x, 0, spawn.z, yaw]);
    await spawned;
    return { socket, id: join.id };
  }

  try {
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
  } finally {
    for (const socket of sockets) socket.disconnect();
    game.close();
    await io.close();
  }
});
