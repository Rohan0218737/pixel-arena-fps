// Gli altri giocatori: avatar, punteggi e movimento reso fluido.
// Anti-ESP: le coordinate dei giocatori remoti sono incapsulate in una WeakMap privata
// e gli avatar non visibili vengono rimossi fisicamente dalla scena Three.js.

import { Avatar, BODY_TOP, HEAD_TOP } from './avatar.js';
import { segmentVsCylinder } from './collision.js';
import { CONFIG } from './config.js';
import { damp, lerp, lerpAngle, wrapAngle } from './utils.js';

const BODY_RADIUS = 0.42;
const HEAD_RADIUS = 0.33;
const BUFFER_LIMIT = 40;

export class RemotePlayers {
  #secrets = new WeakMap();

  constructor(scene) {
    this.scene = scene;
    this.players = new Map(); // id -> giocatore remoto
    this.timeOffset = null; // differenza tra orologio locale e orologio del server
    this.adminEsp = false;
  }

  setAdminEsp(enabled) {
    this.adminEsp = Boolean(enabled);
  }

  getEspTargets() {
    if (!this.adminEsp) return [];
    const list = [];
    for (const player of this.players.values()) {
      const st = this.#secrets.get(player);
      if (!player.alive || !st || !st.visible) continue;
      list.push({
        id: player.id,
        name: player.name,
        hp: player.hp,
        x: st.x,
        y: st.y,
        z: st.z,
      });
    }
    return list;
  }

  get size() {
    return this.players.size;
  }

  get(id) {
    return this.players.get(id);
  }

  values() {
    return this.players.values();
  }

  add(info) {
    this.remove(info.id);
    const visible = info.alive && info.visible !== false;
    const player = {
      id: info.id,
      name: info.name,
      face: info.face,
      kills: info.kills || 0,
      deaths: info.deaths || 0,
      hp: info.hp,
      armor: info.armor ?? 0,
      sandyUntil: 0,
      alive: info.alive,
      shieldUntil: 0,
      meleeUntil: 0,
      avatar: new Avatar(info.name, info.face),
    };
    this.#secrets.set(player, {
      x: visible ? info.x : 0,
      y: visible ? info.y : -999,
      z: visible ? info.z : 0,
      yaw: visible ? info.yaw : 0,
      pitch: visible ? info.pitch : 0,
      speed: 0,
      visible,
      buffer: [],
    });

    if (visible) {
      player.avatar.setPose(info.x, info.y, info.z, info.yaw, info.pitch);
      this.scene.add(player.avatar.root);
    } else {
      player.avatar.setOccluded(true, this.scene);
    }

    this.players.set(info.id, player);
    return player;
  }

  remove(id) {
    const player = this.players.get(id);
    if (!player) return;
    this.#secrets.delete(player);
    player.avatar.dispose();
    this.players.delete(id);
  }

  clear() {
    for (const id of Array.from(this.players.keys())) this.remove(id);
    this.timeOffset = null;
  }

  /** Il giocatore (ri)entra in campo: solo se in linea di vista riceve le coordinate reali. */
  spawn(msg, maxHealth) {
    const player = this.players.get(msg.id);
    const st = player && this.#secrets.get(player);
    if (!player || !st) return;

    const visible = msg.visible !== false && typeof msg.x === 'number';
    player.alive = true;
    player.hp = msg.hp;
    player.armor = msg.armor ?? 0;
    player.sandyUntil = 0;
    st.x = visible ? msg.x : 0;
    st.y = visible ? msg.y : -999;
    st.z = visible ? msg.z : 0;
    st.yaw = visible ? msg.yaw : 0;
    st.pitch = 0;
    st.speed = 0;
    st.visible = visible;
    st.buffer.length = 0;

    player.avatar.revive(visible, this.scene);
    player.avatar.setHealth(msg.hp / maxHealth);
    if (visible) {
      player.avatar.setPose(msg.x, msg.y, msg.z, msg.yaw, 0);
    }
  }

  kill(id) {
    const player = this.players.get(id);
    const st = player && this.#secrets.get(player);
    if (!player || !st) return;
    player.alive = false;
    player.hp = 0;
    st.x = 0;
    st.y = -999;
    st.z = 0;
    st.visible = false;
    st.buffer.length = 0;
    player.avatar.die();
  }

  dodge(id, anchor, side, duck) {
    const player = this.players.get(id);
    const st = player && this.#secrets.get(player);
    if (!player?.alive || !st?.visible) return;
    Object.assign(player.avatar, { dodgeUntil: performance.now() + 230, dodgeSide: side, dodgeDuck: duck });
    if (!anchor) return;
    [st.x, st.y, st.z] = anchor;
    st.buffer.length = 0;
    player.avatar.setPose(st.x, st.y, st.z, st.yaw, st.pitch);
  }

  ragdoll({ id, from, anchor, full, duration, direction, flight }) {
    const player = this.players.get(id);
    const st = player && this.#secrets.get(player);
    if (!player?.alive || !st?.visible) return;
    const avatar = player.avatar;
    avatar.ragdoll = {
      from: avatar.root.position.clone().fromArray(from),
      to: avatar.root.position.clone().fromArray(anchor),
      start: performance.now(), duration, flight, full, side: Math.sign(direction[0]) || 1,
    };
    if (full) return;
    [st.x, st.y, st.z] = anchor;
    st.buffer.length = 0;
  }

  onSnapshot(snapshot) {
    const sample = performance.now() - snapshot.t;
    if (this.timeOffset === null || Math.abs(sample - this.timeOffset) > 1000) this.timeOffset = sample;
    else this.timeOffset += (sample - this.timeOffset) * 0.1;

    const visibleIds = new Set();

    for (const [id, x, y, z, yaw, pitch, , shieldLeft = 0, slot = 0, sandyLeft = 0, drinkLeft = 0, puffVisible = false] of snapshot.p || []) {
      const player = this.players.get(id);
      const st = player && this.#secrets.get(player);
      if (!player || !st || !player.alive) continue;

      visibleIds.add(id);
      player.puffUntil = puffVisible ? performance.now() + 180 : 0;
      player.shieldUntil = performance.now() + shieldLeft;
      player.sandyUntil = performance.now() + sandyLeft;
      if (drinkLeft > 0) {
        player.avatar.drinkDuration = 2000;
        player.avatar.drinkUntil = performance.now() + drinkLeft;
      }
      if (player.avatar.weaponSlot !== slot) player.avatar.setWeaponSlot(slot);
      if (!st.visible) {
        st.visible = true;
        st.x = x;
        st.y = y;
        st.z = z;
        st.yaw = yaw;
        st.pitch = pitch;
        st.buffer.length = 0;
        player.avatar.setOccluded(false, this.scene);
        player.avatar.setPose(x, y, z, yaw, pitch);
      }
      st.buffer.push({ t: snapshot.t, x, y, z, yaw, pitch });
      if (st.buffer.length > BUFFER_LIMIT) st.buffer.shift();
    }

    // Nasconde e rimuove dalla scena 3D tutti i giocatori non più in linea di vista
    const hiddenList = Array.isArray(snapshot.h) ? snapshot.h : null;
    if (hiddenList) {
      for (const id of hiddenList) {
        this.#hidePlayer(id);
      }
    } else {
      for (const [id, player] of this.players.entries()) {
        if (player.alive && !visibleIds.has(id)) {
          this.#hidePlayer(id);
        }
      }
    }
  }

  #hidePlayer(id) {
    const player = this.players.get(id);
    const st = player && this.#secrets.get(player);
    if (!player || !st || !st.visible) return;
    st.visible = false;
    st.x = 0;
    st.y = -999;
    st.z = 0;
    st.speed = 0;
    st.buffer.length = 0;
    player.avatar.setOccluded(true, this.scene);
  }

  update(dt, now, meleeMs = 420) {
    const renderTime =
      this.timeOffset === null ? 0 : performance.now() - this.timeOffset - CONFIG.INTERPOLATION_DELAY;

    for (const player of this.players.values()) {
      const st = this.#secrets.get(player);
      if (!st) continue;
      if (player.alive && st.visible && st.buffer.length > 0) {
        const lastX = st.x;
        const lastZ = st.z;
        this.sample(st, renderTime);
        if (dt > 0) {
          const speed = Math.hypot(st.x - lastX, st.z - lastZ) / dt;
          st.speed += (speed - st.speed) * Math.min(1, dt * 12);
        }
        player.avatar.setPose(st.x, st.y, st.z, st.yaw, st.pitch);
      }
      player.avatar.update(dt, player.alive && st.visible ? st.speed : 0);
      const shielding = player.alive && st.visible && player.shieldUntil > now;
      player.avatar.setMeditation(shielding, now);
      if (!shielding && !player.avatar.ragdoll) player.avatar.swingWeapon(player.meleeUntil - now, meleeMs);
    }
  }

  /** Ruota i manichini nella prova offline verso il giocatore locale. */
  faceTarget(tx, tz, dt) {
    for (const player of this.players.values()) {
      const st = this.#secrets.get(player);
      if (!player.alive || !st || !st.visible) continue;
      const wanted = Math.atan2(st.x - tx, st.z - tz);
      st.yaw = wrapAngle(st.yaw + wrapAngle(wanted - st.yaw) * damp(0, 1, 5, dt));
      player.avatar.setPose(st.x, st.y, st.z, st.yaw, 0);
    }
  }

  sample(st, time) {
    const buffer = st.buffer;
    while (buffer.length > 2 && buffer[1].t <= time) buffer.shift();

    const a = buffer[0];
    const b = buffer[1];
    if (!b || time <= a.t) {
      this.copy(st, a);
    } else if (time >= b.t) {
      this.copy(st, b);
    } else {
      const k = (time - a.t) / (b.t - a.t);
      st.x = lerp(a.x, b.x, k);
      st.y = lerp(a.y, b.y, k);
      st.z = lerp(a.z, b.z, k);
      st.yaw = lerpAngle(a.yaw, b.yaw, k);
      st.pitch = lerp(a.pitch, b.pitch, k);
    }
  }

  copy(st, state) {
    st.x = state.x;
    st.y = state.y;
    st.z = state.z;
    st.yaw = state.yaw;
    st.pitch = state.pitch;
  }

  /**
   * Primo giocatore vivo e visibile colpito dal segmento p -> p+d.
   */
  hitTest(px, py, pz, dx, dy, dz) {
    let best = null;
    const now = performance.now();
    for (const player of this.players.values()) {
      const st = this.#secrets.get(player);
      if (!player.alive || !st || !st.visible) continue;
      const body = segmentVsCylinder(px, py, pz, dx, dy, dz, st.x, st.z, BODY_RADIUS, st.y, st.y + BODY_TOP);
      const head = segmentVsCylinder(px, py, pz, dx, dy, dz, st.x, st.z, HEAD_RADIUS, st.y + BODY_TOP, st.y + HEAD_TOP);
      const shield = player.shieldUntil > now
        ? segmentVsCylinder(px, py, pz, dx, dy, dz, st.x, st.z, 1.12, st.y - 0.05, st.y + 1.83)
        : Infinity;
      const t = Math.min(body, head, shield);
      if (t === Infinity || (best && t >= best.t)) continue;
      best = { t, player, head: head < body };
    }
    return best;
  }
}
