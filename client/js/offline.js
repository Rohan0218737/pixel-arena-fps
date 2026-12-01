// Prova offline: un poligono di tiro senza server. Ogni faccia configurata diventa un
// manichino, utile per controllare come appaiono le foto dei compagni sul modello.
// Produce gli stessi eventi del server, così il gioco usa un solo percorso di codice.

import { CONFIG, OFFLINE_RULES } from './config.js';
import { raycastWorld } from './collision.js';
import { damp, wrapAngle } from './utils.js';

const RING_RADIUS = 9.5; // i manichini stanno in cerchio attorno alla pedana centrale
const FIRST_BOT_ID = 100;
const armorFor = face => [OFFLINE_RULES.dio, OFFLINE_RULES.dih, OFFLINE_RULES.barattolo, OFFLINE_RULES.abzu].find(kit => kit.face === face)?.armor ?? 0;

export class OfflineArena {
  constructor(game) {
    this.game = game;
    this.homes = new Map(); // id manichino -> posizione di partenza
    this.timers = new Set();
    this.kills = 0;
  }

  /** Stessa forma della risposta del server alla richiesta di ingresso. */
  start(profile) {
    this.stop();
    this.kills = 0;
    const blank = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, kills: 0, deaths: 0 };
    const players = [{ ...blank, id: 1, name: profile.name, face: profile.face, hp: 0, alive: false }];

    CONFIG.FACES.forEach((face, index) => {
      const angle = (index / CONFIG.FACES.length) * Math.PI * 2 + 0.4;
      const home = { x: Math.cos(angle) * RING_RADIUS, z: Math.sin(angle) * RING_RADIUS };
      home.yaw = Math.atan2(-home.x, -home.z); // di spalle al centro
      const id = FIRST_BOT_ID + index;
      this.homes.set(id, home);
      players.push({ ...blank, ...home, id, name: face.name, face: face.id, hp: OFFLINE_RULES.maxHealth, armor: armorFor(face.id), alive: true });
    });

    return { ok: true, id: 1, rules: OFFLINE_RULES, players };
  }

  stop() {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.homes.clear();
  }

  later(milliseconds, action) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      action();
    }, milliseconds);
    this.timers.add(timer);
  }

  spawnLocal(spot) {
    this.game.onSpawned({ id: this.game.me.id, x: spot.x, y: 0, z: spot.z, yaw: spot.yaw, hp: OFFLINE_RULES.maxHealth, armor: this.game.loadout.config?.armor ?? 0 });
  }

  broadcastBle(ble) {
    const game = this.game;
    const targets = [...game.remotes.values()].filter(bot => bot.alive)
      .map(bot => ({ bot, deaths: bot.deaths }));
    this.later(ble.deadlineMs, () => {
      const walls = game.world.colliders.filter(c => c.solid);
      for (const { bot, deaths } of targets) {
        if (!bot.alive || bot.deaths !== deaths) continue;
        const { x, y, z } = bot.avatar.root.position;
        const offset = Math.random() * Math.PI * 2;
        let nearest = Infinity, dx = 0, dz = 0;
        for (let i = 0; i < 24; i++) {
          const angle = offset + i * Math.PI / 12;
          const vx = Math.cos(angle), vz = Math.sin(angle);
          const distance = raycastWorld(walls, x, y + 1, z, vx * 95, 0, vz * 95) * 95;
          if (distance >= nearest) continue;
          nearest = distance;
          dx = vx;
          dz = vz;
        }
        const step = Number.isFinite(nearest) ? Math.max(0, nearest - .5) : 0;
        const flight = 350;
        game.onBleBlast({ id: bot.id, from: [x, y, z], anchor: [x + dx * step, y, z + dz * step],
          full: bot.hp + bot.armor <= ble.damage, direction: [dx, dz], duration: flight + ble.knockdownMs, flight });
        this.hit(bot, false, 0, { damageBody: ble.damage });
      }
    });
  }

  /** Il proiettile del giocatore ha colpito un manichino. */
  hit(bot, head, shot, weapon, pellet) {
    if (!bot.alive) return;
    const game = this.game;
    const damage = head ? weapon?.damageHead ?? OFFLINE_RULES.damageHead : weapon?.damageBody ?? OFFLINE_RULES.damageBody;
    const absorbed = Math.min(bot.armor ?? 0, damage);
    const hp = Math.max(0, bot.hp - (damage - absorbed));
    game.onDamaged({ id: bot.id, by: game.me.id, shot, pellet, hp, armor: (bot.armor ?? 0) - absorbed, head });
    if (hp > 0) return;

    this.kills += 1;
    game.onDied({
      id: bot.id,
      by: game.me.id,
      head,
      kills: this.kills,
      deaths: bot.deaths + 1,
      respawnIn: OFFLINE_RULES.respawnDelay,
    });
    const home = this.homes.get(bot.id);
    this.later(OFFLINE_RULES.respawnDelay, () => {
      game.onSpawned({ id: bot.id, x: home.x, y: 0, z: home.z, yaw: home.yaw, hp: OFFLINE_RULES.maxHealth, armor: armorFor(bot.face) });
    });
  }

  /** I manichini si girano verso il giocatore: si vede sempre la loro faccia. */
  update(dt) {
    const target = this.game.player.position;
    this.game.remotes.faceTarget(target.x, target.z, dt);
  }
}
