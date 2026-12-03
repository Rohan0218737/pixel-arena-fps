// Il giocatore locale: movimento WASD con salto e corsa, collisioni con la mappa e
// telecamera in prima persona. Supporta anche i modificatori Admin (Volo, Super Velocità, Super Salto).

import * as THREE from 'three';
import { pushOutOfWalls, supportHeight } from './collision.js';
import { CONFIG } from './config.js';
import { clamp, damp, lerp, wrapAngle } from './utils.js';

export const PLAYER_RADIUS = 0.4;
export const PLAYER_HEIGHT = 1.85;
export const EYE_HEIGHT = 1.62;

const MAX_STEP = 1 / 60;
const MAX_PITCH = Math.PI / 2 - 0.02;
const MAX_FALL_SPEED = 45;

export class LocalPlayer {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.onGround = true;
    this.alive = false;
    this.speed = 0;
    this.bobPhase = 0;
    this.jumpBuffer = 0;
    this.coyoteLeft = 0;
    this.landDip = 0;
    this.deathBlend = 0;
    this.adminMods = {
      fly: false,
      speedMult: 1,
      superJump: false,
    };
    camera.rotation.order = 'YXZ';
  }

  setAdminMods(mods) {
    this.adminMods = {
      fly: Boolean(mods?.fly),
      speedMult: clamp(Number(mods?.speedMult) || 1, 1, 10),
      superJump: Boolean(mods?.superJump),
    };
  }

  teleport(x, y, z, yaw) {
    this.correctPosition(x, y, z);
    this.yaw = yaw;
    this.pitch = 0;
    this.onGround = true;
  }

  correctPosition(x, y, z) {
    this.jumpBuffer = this.coyoteLeft = 0;
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
    this.onGround = false; // la fisica ricalcola l'appoggio alla prossima iterazione
    this.landDip = 0;
  }

  revive() {
    this.alive = true;
    this.deathBlend = 0;
  }

  /** Ruota la visuale degli angoli indicati (radianti). */
  look(yawDelta, pitchDelta) {
    this.yaw = wrapAngle(this.yaw - yawDelta);
    this.pitch = clamp(this.pitch - pitchDelta, -MAX_PITCH, MAX_PITCH);
  }

  /** move.x = destra/sinistra, move.z = avanti/indietro, entrambi tra -1 e 1. */
  update(dt, move, jump, sprint, descend = false, speedBuff = 1, pressed = false) {
    if (pressed && this.alive && !this.adminMods.fly) this.jumpBuffer = .115;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    let wishX = -sin * move.z + cos * move.x;
    let wishZ = -cos * move.z - sin * move.x;
    const length = Math.hypot(wishX, wishZ);
    if (length > 1) {
      wishX /= length;
      wishZ /= length;
    }

    const mult = this.adminMods.speedMult || 1;
    const baseTop = sprint && move.z > 0 ? CONFIG.SPRINT_SPEED : CONFIG.WALK_SPEED;
    const top = baseTop * mult * speedBuff;

    let targetY = null;
    if (this.adminMods.fly) {
      const climbSpeed = Math.max(13, top * 0.85);
      if (jump) targetY = climbSpeed;
      else if (descend) targetY = -climbSpeed;
      else if (Math.abs(move.z) > 0.05) targetY = Math.sin(this.pitch) * move.z * climbSpeed;
      else targetY = 0;
    }

    let remaining = dt;
    while (remaining > 1e-6) {
      const step = Math.min(remaining, MAX_STEP);
      this.step(step, wishX * top, wishZ * top, targetY);
      remaining -= step;
    }
    this.speed = Math.hypot(this.velocity.x, this.velocity.z);
  }

  step(dt, targetX, targetZ, flyTargetY) {
    const p = this.position;
    const v = this.velocity;
    const colliders = this.world.colliders;
    const limit = this.world.half - PLAYER_RADIUS;

    if (this.adminMods.fly && flyTargetY !== null) {
      v.x = damp(v.x, targetX, 14, dt);
      v.z = damp(v.z, targetZ, 14, dt);
      v.y = damp(v.y, flyTargetY, 14, dt);
      p.x = clamp(p.x + v.x * dt, -limit, limit);
      p.z = clamp(p.z + v.z * dt, -limit, limit);
      p.y = clamp(p.y + v.y * dt, 0, 28);
      this.onGround = p.y <= 0.01;
      return;
    }

    const grip = this.onGround ? 14 : 3.5;
    v.x = damp(v.x, targetX, grip, dt);
    v.z = damp(v.z, targetZ, grip, dt);
    this.coyoteLeft = this.onGround ? .075 : Math.max(0, this.coyoteLeft - dt);
    if (this.jumpBuffer > 0 && this.coyoteLeft > 0) {
      this.coyoteLeft = this.jumpBuffer = 0;
      const jumpMult = this.adminMods.superJump ? 2.25 : 1;
      v.y = CONFIG.JUMP_SPEED * jumpMult;
      this.onGround = false;
    }
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    v.y = Math.max(v.y - CONFIG.GRAVITY * dt, -MAX_FALL_SPEED);

    p.x += v.x * dt;
    p.z += v.z * dt;
    pushOutOfWalls(colliders, p, PLAYER_RADIUS, p.y, PLAYER_HEIGHT);
    p.x = clamp(p.x, -limit, limit);
    p.z = clamp(p.z, -limit, limit);

    const feetBefore = p.y;
    p.y += v.y * dt;
    const floor = supportHeight(colliders, p.x, p.z, PLAYER_RADIUS, feetBefore);
    if (p.y <= floor) {
      if (v.y < -9) this.landDip = Math.min(0.25, -v.y * 0.012);
      p.y = floor;
      v.y = 0;
      this.onGround = true;
    } else {
      this.onGround = false;
    }
  }

  updateCamera(dt) {
    const stride = !this.reduceMotion && this.alive && this.onGround ? Math.min(1, this.speed / CONFIG.WALK_SPEED) : 0;
    this.bobPhase += dt * this.speed * 1.6;
    this.landDip = damp(this.landDip, 0, 9, dt);
    this.deathBlend = damp(this.deathBlend, this.alive ? 0 : 1, 6, dt);

    const standing = EYE_HEIGHT + Math.sin(this.bobPhase) * 0.035 * stride - (this.reduceMotion ? 0 : this.landDip);
    const eye = lerp(standing, 0.35, this.deathBlend);
    this.camera.position.set(this.position.x, this.position.y + eye, this.position.z);
    this.camera.rotation.set(this.pitch * (1 - this.deathBlend * 0.6), this.yaw, this.deathBlend * 1.1);
  }

  eyePosition(target) {
    return target.set(this.position.x, this.position.y + EYE_HEIGHT, this.position.z);
  }

  aimDirection(target) {
    const flat = Math.cos(this.pitch);
    return target.set(-Math.sin(this.yaw) * flat, Math.sin(this.pitch), -Math.cos(this.yaw) * flat);
  }
}
