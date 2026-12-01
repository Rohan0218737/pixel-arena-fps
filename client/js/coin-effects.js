import * as THREE from 'three';
import { clamp } from './utils.js';

const UP = new THREE.Vector3(0, 1, 0);
const gold = 0xffbd37;
const coinGeometry = new THREE.CylinderGeometry(0.115, 0.115, 0.032, 16);
const coinMaterial = new THREE.MeshStandardMaterial({color: gold, metalness: 0.55, roughness: 0.38, emissive: 0xb76a02, emissiveIntensity: 0.85});
const stampGeometry = new THREE.TorusGeometry(0.080, 0.009, 5, 12);
const stampMaterial = new THREE.MeshBasicMaterial({color: 0xffed9d});
const ringGeometry = new THREE.TorusGeometry(0.54, 0.016, 6, 30);
const ringMaterial = new THREE.MeshBasicMaterial({color: gold, transparent: true, opacity: 0.78, depthWrite: false});
const moteGeometry = new THREE.OctahedronGeometry(0.045);
const moteMaterial = new THREE.MeshBasicMaterial({color: 0xffdd83});

export function makeCoin() {
  const coin = new THREE.Mesh(coinGeometry, coinMaterial);
  for (const side of [-1, 1]) {
    const stamp = new THREE.Mesh(stampGeometry, stampMaterial);
    stamp.rotation.x = Math.PI / 2;
    stamp.position.y = side * 0.017;
    coin.add(stamp);
  }
  return coin;
}

export class CoinEffects {
  constructor(scene) {
    this.scene = scene;
    this.items = new Map();
    this.remoteEnd = new Map();
    this.seen = new Set();
    this.target = new THREE.Vector3();
  }

  readSnapshot(snapshot, now) {
    this.remoteEnd.clear();
    for (const [id, , , , , , coin] of snapshot.p) {
      if (coin) this.remoteEnd.set(id, { end: now + Math.abs(coin), sign: Math.sign(coin) });
    }
  }

  remotePhase(id, now) {
    const timing = this.remoteEnd.get(id);
    return timing ? Math.max(0, timing.end - now) * timing.sign : 0;
  }

  createItem() {
    const coin = makeCoin();
    const aura = new THREE.Group();
    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    ring.rotation.x = Math.PI / 2;
    aura.add(ring);
    const motes = Array.from({length: 7}, () => new THREE.Mesh(moteGeometry, moteMaterial));
    aura.add(...motes);
    this.scene.add(coin, aura);
    return { coin, aura, motes, launch: new THREE.Vector3(), forward: new THREE.Vector3() };
  }

  updateActor(id, phase, position, yaw, now, flightMs, avatar = null) {
    if (!phase) return;
    this.seen.add(id);
    let item = this.items.get(id);
    if (!item) {
      item = this.createItem();
      this.items.set(id, item);
    }
    const flying = phase > 0;
    item.coin.visible = flying;
    item.aura.visible = !flying;
    if (flying) {
      const progress = clamp(1 - phase / flightMs, 0, 1);
      if (!item.flying) {
        item.launch.set(-0.39, 1.32, -0.50).applyAxisAngle(UP, yaw).add(position);
        item.forward.set(0, 0, -1).applyAxisAngle(UP, yaw);
      }
      this.target.set(0, 1.28, -0.13).applyAxisAngle(UP, yaw).add(position);
      const seek = clamp((progress - 0.35) / 0.65, 0, 1);
      const arc = Math.sin(Math.PI * progress);
      item.coin.position.copy(item.launch).lerp(this.target, seek * (2 - seek));
      item.coin.position.addScaledVector(item.forward, arc * 2.6);
      item.coin.position.y += arc * 1.95;
      item.coin.rotation.set(progress * 12, now * 0.007, progress * 6);
      avatar?.throwCoin(progress);
    } else {
      item.aura.position.copy(position);
      item.aura.position.y += 0.13;
      item.aura.scale.setScalar(1 + Math.sin(now / 150) * 0.08);
      item.motes.forEach((mote, index) => {
        const angle = index / item.motes.length * 2 * Math.PI + now * 0.003;
        const height = (now / 850 + index / item.motes.length) % 1;
        mote.position.set(Math.cos(angle) * 0.52, height * 1.8, Math.sin(angle) * 0.52);
        mote.rotation.set(angle, angle * 2, height);
        mote.scale.setScalar(Math.sin(height * Math.PI));
      });
    }
    item.flying = flying;
  }

  finishFrame() {
    for (const [id, item] of this.items) {
      if (this.seen.has(id)) continue;
      this.scene.remove(item.coin, item.aura);
      this.items.delete(id);
    }
    this.seen.clear();
  }

  clear() {
    this.remoteEnd.clear();
    this.seen.clear();
    this.finishFrame();
  }
}
