import * as THREE from 'three';
import { clamp } from './utils.js';

const shellGeometry = new THREE.IcosahedronGeometry(1, 2);
const shellMaterial = new THREE.MeshBasicMaterial({ color: 0x55dfff, transparent: true, opacity: 0.16, depthWrite: false });
const ringGeometry = new THREE.TorusGeometry(1, 0.019, 6, 36);
const ringMaterial = new THREE.MeshBasicMaterial({ color: 0x87eaff, transparent: true, opacity: 0.82, depthWrite: false });
const bounceGeometry = new THREE.BoxGeometry(0.085, 0.085, 0.82);
const bounceMaterial = new THREE.MeshBasicMaterial({ color: 0x80eaff });
const forward = new THREE.Vector3(0, 0, 1);

export function makeShield() {
  const shield = new THREE.Group();
  shield.position.y = 0.78;
  const shell = new THREE.Mesh(shellGeometry, shellMaterial);
  shell.scale.set(1.18, 1.06, 1.18);
  shield.add(shell);
  for (const y of [-0.36, 0.4]) {
    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    ring.position.y = y;
    ring.rotation.x = Math.PI / 2;
    shield.add(ring);
  }
  shield.visible = false;
  return shield;
}

export class ReflectedShots {
  constructor(scene, effects) {
    this.scene = scene;
    this.effects = effects;
    this.active = [];
  }

  add(msg, now = performance.now()) {
    const origin = new THREE.Vector3().fromArray(msg.origin);
    const end = new THREE.Vector3().fromArray(msg.end);
    const mesh = new THREE.Mesh(bounceGeometry, bounceMaterial);
    mesh.position.copy(origin);
    mesh.quaternion.setFromUnitVectors(forward, end.clone().sub(origin).normalize());
    this.scene.add(mesh);
    mesh.visible = false;
    this.active.push({ mesh, origin, end, start: now + (msg.delayMs ?? 0), travelMs: msg.travelMs, blocked: msg.blocked });
  }

  update(now) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const hit = this.active[i];
      if (now < hit.start) continue;
      hit.mesh.visible = true;
      const t = clamp((now - hit.start) / hit.travelMs, 0, 1);
      hit.mesh.position.lerpVectors(hit.origin, hit.end, t);
      if (t < 1) continue;
      if (hit.blocked) this.effects.burst(hit.end, 0x80eaff, 8, 3, 0.075);
      this.scene.remove(hit.mesh);
      this.active.splice(i, 1);
    }
  }

  clear() {
    for (const hit of this.active) this.scene.remove(hit.mesh);
    this.active.length = 0;
  }
}
