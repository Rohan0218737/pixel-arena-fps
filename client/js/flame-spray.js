import * as THREE from 'three';
import { raycastWorld } from './collision.js';

const MAX_PARTICLES = 1536;
const EMISSION_RATE = 180;
const UP = new THREE.Vector3(0, 1, 0);

export class FlameSpray {
  constructor(scene, colliders) {
    this.colliders = colliders;
    this.emitters = new Map();
    this.particles = [];
    this.offset = new THREE.Vector3();
    this.side = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.travel = new THREE.Vector3();

    const plane = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.attributes.position);
    geometry.setAttribute('uv', plane.attributes.uv);
    for (const [name, size] of [['center', 3], ['flame', 4]]) {
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * size), size)
        .setUsage(THREE.DynamicDrawUsage));
    }
    geometry.instanceCount = 0;
    this.mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec3 center;
        attribute vec4 flame;
        varying vec2 vUv;
        varying vec3 vFlame;
        void main() {
          vUv = uv * 2.0 - 1.0;
          vFlame = flame.yzw;
          vec4 view = modelViewMatrix * vec4(center, 1.0);
          view.xy += position.xy * flame.x;
          gl_Position = projectionMatrix * view;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        varying vec3 vFlame;
        void main() {
          float age = vFlame.x;
          float a = atan(vUv.y, vUv.x);
          float edge = length(vUv) + 0.12 * sin(a * 4.0 + vFlame.z + age * 6.0);
          float glow = 1.0 - smoothstep(0.14, 1.0, edge);
          vec3 color = mix(vec3(1.0, 0.82, 0.37), vec3(1.0, 0.19, 0.035), smoothstep(0.05, 1.0, age));
          gl_FragColor = vec4(color, glow * vFlame.y);
        }
      `,
    }));
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  refresh(id, origin, direction, spec, until) {
    let emitter = this.emitters.get(id);
    if (!emitter) {
      emitter = { origin: new THREE.Vector3(), direction: new THREE.Vector3(), carry: 1 };
      this.emitters.set(id, emitter);
    }
    emitter.origin.copy(origin);
    emitter.direction.copy(direction).normalize();
    emitter.spec = spec;
    emitter.until = until;
  }

  stop(id) {
    this.emitters.delete(id);
  }

  clear() {
    this.emitters.clear();
    this.particles.length = 0;
    this.mesh.geometry.instanceCount = 0;
  }

  emit({ origin, direction, spec }) {
    const side = this.side.crossVectors(direction, UP).normalize();
    const up = this.up.crossVectors(side, direction).normalize();
    const muzzleOffset = this.offset.copy(direction).multiplyScalar(.32)
      .addScaledVector(side, .10).addScaledVector(up, -.27);
    const muzzleClear = raycastWorld(this.colliders, origin.x, origin.y, origin.z,
      muzzleOffset.x, muzzleOffset.y, muzzleOffset.z) >= 1;
    const start = muzzleClear ? muzzleOffset.add(origin) : origin;
    const reach = spec.range * (.38 + Math.random() * .62);
    const radius = (spec.flameBaseRadius + reach * spec.flameSpread) * Math.pow(Math.random(), 1.45);
    const angle = Math.random() * Math.PI * 2;
    const travel = this.travel.copy(direction).multiplyScalar(reach - .32)
      .addScaledVector(side, Math.cos(angle) * radius).addScaledVector(up, Math.sin(angle) * radius);
    const ground = travel.y < 0 ? start.y / -travel.y : Infinity;
    const stop = Math.min(1, ground, raycastWorld(this.colliders, start.x, start.y, start.z, travel.x, travel.y, travel.z));
    const life = reach / 33;
    this.particles.push({
      start: start.clone(),
      travel: travel.clone(),
      stop,
      life,
      age: 0,
      seed: angle,
    });
  }

  update(dt, now) {
    for (const [id, emitter] of this.emitters) {
      if (emitter.until <= now) {
        this.stop(id);
        continue;
      }
      emitter.carry += dt * EMISSION_RATE;
      const count = Math.min(Math.floor(emitter.carry), MAX_PARTICLES - this.particles.length);
      emitter.carry %= 1;
      for (let i = 0; i < count; i++) this.emit(emitter);
    }

    const { geometry } = this.mesh;
    const { center, flame } = geometry.attributes;
    let alive = 0;
    for (const particle of this.particles) {
      const phase = particle.age / particle.life;
      particle.age += dt;
      if (phase >= particle.stop) continue;
      const { start, travel, seed, stop } = particle;
      center.setXYZ(alive, start.x + travel.x * phase, start.y + travel.y * phase, start.z + travel.z * phase);
      const opacity = .78 * Math.min(1, (stop - phase) * 5) * (1 - phase * .54);
      flame.setXYZW(alive, .20 + phase * (1.28 + Math.sin(seed) * .30), phase, opacity, seed);
      this.particles[alive++] = particle;
    }
    this.particles.length = alive;
    geometry.instanceCount = alive;
    center.needsUpdate = flame.needsUpdate = true;
  }
}
