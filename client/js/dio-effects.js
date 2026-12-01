import { isSmoke, smokeScale } from './smoke.js';
import * as THREE from 'three';
import { makeDioWeapon } from './dio-models.js';
import { raycastWorld } from './collision.js';
import { clamp } from './utils.js';

const forward = new THREE.Vector3(0, 0, -1);
const to = new THREE.Vector3();
const delta = new THREE.Vector3();
const ringGeometry = new THREE.TorusGeometry(1, 0.038, 8, 42);
const globe = new THREE.IcosahedronGeometry(1, 2);
const PUFFS = 17;

function cloudTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  for (const [x, y, radius, opacity] of [[64, 64, 64, 0.8], [47, 49, 40, 0.38], [85, 67, 42, 0.35], [61, 86, 37, 0.38]]) {
    const glow = ctx.createRadialGradient(x, y, 4, x, y, radius);
    glow.addColorStop(0, `rgba(255,255,255,${opacity})`);
    glow.addColorStop(0.46, `rgba(255,255,255,${opacity * 0.65})`);
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(canvas);
}

export class DioEffects {
  constructor(scene, world, effects, sfx) {
    this.scene = scene;
    this.world = world;
    this.effects = effects;
    this.sfx = sfx;
    this.cloudMap = cloudTexture();
    this.flights = new Map();
    this.scenes = [];
    this.ghosts = [];
    this.trails = new Map();
    this.nextLocal = -1;
  }

  flight(id, kind, pos, vel, now) {
    let item = this.flights.get(id);
    if (!item) {
      const model = makeDioWeapon(kind);
      const flame = new THREE.Mesh(globe, new THREE.MeshBasicMaterial({ color: 0xffac46 }));
      flame.position.z = 0.34;
      flame.scale.set(0.10, 0.10, 0.32);
      if (kind === 'rocket') model.add(flame);
      this.scene.add(model);
      item = { id, kind, model, flame, at: new THREE.Vector3().fromArray(pos), velocity: new THREE.Vector3().fromArray(vel), trace: now };
      model.position.copy(item.at);
      this.flights.set(id, item);
    }
    item.at.fromArray(pos);
    item.velocity.fromArray(vel);
    item.received = now;
    return item;
  }

  sync(snap, now) {
    const visible = new Set();
    for (const [id, kind, pos, vel] of snap.g ?? []) {
      this.flight(id, kind, pos, vel, now);
      visible.add(id);
    }
    for (const id of this.flights.keys()) {
      if (id > 0 && !visible.has(id)) this.removeFlight(id);
    }
  }

  fireOffline(kind, origin, direction, now) {
    const rocket = kind === 'rocket';
    const velocity = direction.clone().multiplyScalar(rocket ? 32 : 10);
    if (!rocket) velocity.y += 4.5;
    const item = this.flight(this.nextLocal--, kind, origin.toArray(), velocity.toArray(), now);
    item.expires = now + (rocket ? 2200 : kind === 'flash' ? 1050 : 1200);
  }

  removeFlight(id) {
    const item = this.flights.get(id);
    if (!item) return;
    item.flame.material.dispose();
    this.scene.remove(item.model);
    this.flights.delete(id);
  }

  impact({ id, kind, pos, age = 0 }, now, listener) {
    this.removeFlight(id);
    const position = new THREE.Vector3().fromArray(pos);
    const ref = { kind, position, start: now - age, lifetime: isSmoke(kind) ? 9000 : kind === 'rocket' ? 1020 : 440 };
    ref.root = new THREE.Group();
    ref.root.position.copy(position);
    this.scene.add(ref.root);
    ref.rings = [];
    ref.puffs = [];
    if (kind === 'rocket' || kind === 'flash') {
      const flash = kind === 'flash';
      ref.shell = new THREE.Mesh(globe, new THREE.MeshBasicMaterial({
        color: flash ? 0xeefaff : 0xffaf53, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      ref.root.add(ref.shell);
      ref.light = new THREE.PointLight(flash ? 0xc1eaff : 0xff761f, 70, 19, 2);
      ref.root.add(ref.light);
      for (let i = 0; i < 2; i++) {
        const ring = new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({
          color: i === 0 ? 0xffd9a0 : 0xff8044, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        }));
        ring.rotation.set(Math.PI / 2 + i * 0.45, 0, i * 0.7);
        ref.rings.push(ring);
        ref.root.add(ring);
      }
      this.effects.burst(position, flash ? 0xd7f3ff : 0xffe2a3, flash ? 15 : 54, 9, 0.12);
      if (!flash) this.effects.burst(position, 0xff6434, 34, 6, 0.19);
      this.sfx.impact(kind, Math.max(0.08, 1 - position.distanceTo(listener) / 72));
    }
    if (kind !== 'flash') {
      const smoke = isSmoke(kind);
      for (let i = 0; i < (smoke ? Math.ceil(PUFFS * Math.sqrt(smokeScale(kind))) : 9); i++) {
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
          map: this.cloudMap, color: smoke ? (i % 3 ? 0xa9b1be : 0x777e90) : (i % 3 ? 0x8a6354 : 0xff9441),
          transparent: true, depthWrite: false,
        }));
        const angle = i * 2.399963;
        ref.puffs.push({ sprite, angle, radius: (i % 5 + 1) / 5, rise: 0.52 + (i % 4) * 0.35 });
        ref.root.add(sprite);
      }
      if (smoke && age === 0) this.sfx.impact('smoke', Math.max(0.07, 1 - position.distanceTo(listener) / 60));
    }
    this.scenes.push(ref);
  }

  trail(id, avatar, active, now) {
    if (!active) {
      this.trails.delete(id);
      return;
    }
    const position = avatar.root.position;
    const trail = this.trails.get(id) ?? { last: 0, pos: position.clone(), alternating: false };
    this.trails.set(id, trail);
    if (now - trail.last < 54 || trail.pos.distanceToSquared(position) < 0.075) return;
    trail.last = now;
    trail.pos.copy(position);
    trail.alternating = !trail.alternating;
    const material = new THREE.MeshBasicMaterial({
      color: trail.alternating ? 0x92edff : 0x8b46ff,
      transparent: true, opacity: 0.48, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const root = new THREE.Group();
    root.position.copy(position);
    avatar.root.updateMatrixWorld(true);
    const inverse = avatar.root.matrixWorld.clone().invert();
    avatar.body.traverseVisible((source) => {
      if (!source.isMesh) return;
      const clone = new THREE.Mesh(source.geometry, material);
      clone.matrix.multiplyMatrices(inverse, source.matrixWorld);
      clone.matrixAutoUpdate = false;
      root.add(clone);
    });
    root.quaternion.copy(avatar.root.quaternion);
    this.scene.add(root);
    this.ghosts.push({ id, root, material, start: now });
    if (this.ghosts.length > 34) this.removeGhost(0);
  }

  hideTrail(id) {
    this.trails.delete(id);
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      if (this.ghosts[i].id === id) this.removeGhost(i);
    }
  }

  removeGhost(index) {
    const ghost = this.ghosts[index];
    this.scene.remove(ghost.root);
    ghost.material.dispose();
    this.ghosts.splice(index, 1);
  }

  updateOfflineFlight(item, now, dt, remotes, onImpact) {
    delta.copy(item.velocity).multiplyScalar(dt);
    const start = item.at;
    let fraction = raycastWorld(this.world.colliders, start.x, start.y, start.z, delta.x, delta.y, delta.z);
    if (start.y + delta.y < 0) fraction = Math.min(fraction, start.y / -delta.y);
    const rocket = item.kind === 'rocket';
    const hit = rocket ? remotes.hitTest(start.x, start.y, start.z, delta.x, delta.y, delta.z) : null;
    const direct = hit && hit.t < fraction ? hit.player : null;
    if (direct) fraction = hit.t;
    start.addScaledVector(delta, fraction <= 1 ? Math.max(0, fraction - 0.012 / Math.max(0.01, delta.length())) : 1);
    if (!rocket) {
      if (fraction <= 1) item.velocity.set(0, 0, 0);
      else if (item.velocity.lengthSq()) item.velocity.y -= dt * 16;
    }
    if ((rocket && fraction <= 1) || now >= item.expires) {
      onImpact({ id: item.id, kind: item.kind, pos: start.toArray() }, direct);
    }
  }

  update(dt, now, remotes, onImpact) {
    for (const item of this.flights.values()) {
      if (item.id < 0) this.updateOfflineFlight(item, now, dt, remotes, onImpact);
      if (!this.flights.has(item.id)) continue;
      to.copy(item.at);
      if (item.id > 0) to.addScaledVector(item.velocity, Math.min(0.08, (now - item.received) / 1000));
      item.model.position.lerp(to, Math.min(1, dt * 30));
      if (item.kind === 'rocket') {
        if (item.velocity.lengthSq() > 0) item.model.quaternion.setFromUnitVectors(forward, to.copy(item.velocity).normalize());
        item.flame.scale.z = 0.30 + Math.sin(now / 38) * 0.11;
        if (now >= item.trace) {
          this.effects.burst(item.model.position, 0xff9c61, 2, 0.85, 0.1);
          item.trace = now + 38;
        }
      } else if (item.velocity.lengthSq() > 0) {
        item.model.rotation.x += dt * 8.2;
        item.model.rotation.z += dt * 4.1;
      }
    }
    for (let i = this.scenes.length - 1; i >= 0; i--) {
      const fx = this.scenes[i];
      const age = now - fx.start;
      const phase = age / fx.lifetime;
      if (phase >= 1) {
        this.removeScene(i);
        continue;
      }
      if (fx.shell) {
        fx.shell.scale.setScalar(0.25 + Math.sqrt(phase) * (fx.kind === 'rocket' ? 3.8 : 1.9));
        fx.shell.material.opacity = Math.pow(1 - phase, 5) * 0.91;
        fx.light.intensity = Math.pow(1 - phase, 8) * 77;
        fx.rings.forEach((ring, n) => {
          ring.scale.setScalar(0.45 + Math.sqrt(phase) * (n ? 5.7 : 4.2));
          ring.material.opacity = (1 - phase) ** 2 * 0.93;
        });
      }
      const smoke = isSmoke(fx.kind);
      const expansion = smoke ? Math.min(1, age / 1280) : Math.sqrt(phase);
      const cloudSize = smokeScale(fx.kind);
      for (const { sprite, angle, radius, rise } of fx.puffs) {
        const swirl = angle + age * 0.00034;
        const offset = cloudSize * radius * expansion * (smoke ? 3.7 : 2.3);
        sprite.position.set(Math.cos(swirl) * offset, 0.26 + rise * expansion * cloudSize, Math.sin(swirl) * offset);
        sprite.scale.setScalar(cloudSize * (0.55 + expansion * (smoke ? 4.5 : 3.4)));
        sprite.material.rotation = angle + age / 2600;
        sprite.material.opacity = smoke ? Math.min(phase * 17, 1, (1 - phase) * 6) * 0.84 : (1 - phase) ** 1.8 * 0.59;
      }
    }
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      const ghost = this.ghosts[i];
      const age = (now - ghost.start) / 345;
      if (age >= 1) this.removeGhost(i);
      else {
        ghost.material.opacity = (1 - age) * 0.52;
        ghost.root.scale.setScalar(1 + age * 0.075);
      }
    }
  }

  removeScene(index) {
    const fx = this.scenes[index];
    this.scene.remove(fx.root);
    fx.root.traverse((child) => child.material?.dispose());
    this.scenes.splice(index, 1);
  }

  clear() {
    for (const id of this.flights.keys()) this.removeFlight(id);
    while (this.scenes.length) this.removeScene(this.scenes.length - 1);
    while (this.ghosts.length) this.removeGhost(this.ghosts.length - 1);
    this.trails.clear();
  }
}
