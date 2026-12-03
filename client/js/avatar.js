import { makeFlameProp, makeSmg } from './abzu-models.js';
import { makeBarattoloWeapon } from './barattolo-models.js';
// Il personaggio standard: stesso identico modello a blocchi per tutti i giocatori.
// Cambiano solo la faccia sulla testa (la foto del compagno) e il nome sopra la testa.

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { makeBottle, makeDihWeapon } from './dih-models.js';
import { makeDioVest, makeDioWeapon } from './dio-models.js';
import { makeMeshWeapon } from './mesh-models.js';
import { makeShield } from './mesh-effects.js';
import { getFace } from './faces.js';
import { clamp } from './utils.js';

export const BODY_TOP = 1.36; // quota del collo: sotto il corpo, sopra la testa
export const HEAD_TOP = 1.9;

const COLORS = {
  shirt: 0x2f7fd1,
  pants: 0x39425c,
  shoes: 0x22252e,
  skin: 0xf0c8a0,
  gun: 0x2b2f38,
  muzzle: 0xffb02e,
};

// Geometrie condivise tra tutti gli avatar.
const GEOMETRY = {
  leg: new THREE.BoxGeometry(0.24, 0.7, 0.24),
  shoe: new THREE.BoxGeometry(0.26, 0.12, 0.34),
  torso: new THREE.BoxGeometry(0.56, 0.66, 0.3),
  sleeve: new THREE.BoxGeometry(0.2, 0.4, 0.2),
  hand: new THREE.BoxGeometry(0.17, 0.26, 0.17),
  head: new THREE.BoxGeometry(0.54, 0.54, 0.54),
  gun: new THREE.BoxGeometry(0.09, 0.5, 0.13),
  gunTip: new THREE.BoxGeometry(0.05, 0.12, 0.05),
  flash: new THREE.BoxGeometry(0.22, 0.05, 0.22),
};

const flashMaterial = new THREE.MeshBasicMaterial({ color: 0xfff2a0 });

export class Avatar {
  constructor(name, faceId) {
    this.root = new THREE.Group();
    this.body = new THREE.Group(); // ruota all'indietro quando il giocatore viene eliminato
    this.root.add(this.body);

    this.materials = [];
    const colored = (color) => this.track(new THREE.MeshLambertMaterial({ color }));
    const shirt = colored(CONFIG.FACES.find((face) => face.id === faceId)?.shirt ?? COLORS.shirt);
    const pants = colored(COLORS.pants);
    const shoes = colored(COLORS.shoes);
    const skin = colored(COLORS.skin);
    const gun = colored(COLORS.gun);
    const muzzle = colored(COLORS.muzzle);

    // Il modello guarda verso -Z, come la telecamera: basta copiare l'angolo di imbardata.
    this.legL = this.pivot(-0.14, 0.7);
    this.legR = this.pivot(0.14, 0.7);
    for (const leg of [this.legL, this.legR]) {
      this.part(GEOMETRY.leg, pants, 0, -0.35, 0, leg);
      this.part(GEOMETRY.shoe, shoes, 0, -0.64, -0.04, leg);
    }

    this.part(GEOMETRY.torso, shirt, 0, 1.03, 0, this.body);

    this.armL = this.pivot(-0.39, 1.3);
    this.armR = this.pivot(0.39, 1.3);
    for (const arm of [this.armL, this.armR]) {
      this.part(GEOMETRY.sleeve, shirt, 0, -0.14, 0, arm);
      this.part(GEOMETRY.hand, skin, 0, -0.47, 0, arm);
    }

    // Arma nella mano destra: il braccio teso in avanti la punta dove guarda il giocatore.
    this.pistolParts = [
      this.part(GEOMETRY.gun, gun, 0, -0.74, -0.11, this.armR),
      this.part(GEOMETRY.gunTip, muzzle, 0, -1.03, -0.11, this.armR),
    ];
    if (faceId === 'compagno1') {
      this.body.add(makeDioVest());
      this.dioWeapons = ['minigun', 'launcher', 'smoke', 'flash'].map((id) => {
        const model = makeDioWeapon(id);
        model.position.set(0, -0.56, -0.075);
        model.rotation.x = -Math.PI / 2;
        model.scale.setScalar(0.72);
        this.armR.add(model);
        return model;
      });
      this.setWeaponSlot(0);
    }
    if (faceId === 'compagno3') {
      const mount = (model, arm) => {
        model.position.set(0, -.55, -.075);
        model.rotation.x = -Math.PI / 2;
        arm.add(model);
        return model;
      };
      this.abzuWeapons = [
        [mount(makeSmg(), this.armL), mount(makeSmg(), this.armR)],
        [mount(makeFlameProp(true), this.armL), mount(makeFlameProp(false), this.armR)],
        [mount(makeDioWeapon('flash'), this.armR)],
        [mount(makeDioWeapon('smoke'), this.armR)],
      ];
      this.setWeaponSlot(0);
    }
    if (faceId === 'compagno2') {
      this.body.add(makeDioVest());
      this.barattoloWeapons = ['barrett', 'deagle', 'puff-smoke'].map(id => {
        const model = makeBarattoloWeapon(id);
        model.position.set(0, -.56, -.085);
        model.rotation.x = -Math.PI / 2;
        model.scale.setScalar(.75);
        this.armR.add(model);
        return model;
      });
      this.setWeaponSlot(0);
    }
    if (faceId === 'compagno5') {
      this.body.add(makeDioVest(true));
      this.dihWeapons = ['dih-ar', 'dih-pump', 'flash'].map((id) => {
        const model = id === 'flash' ? makeDioWeapon(id) : makeDihWeapon(id);
        model.position.set(0, -.55, -.075);
        model.rotation.x = -Math.PI / 2;
        model.scale.setScalar(.73);
        this.armR.add(model);
        return model;
      });
      this.drinkBottle = makeBottle();
      this.drinkBottle.position.set(0, -.51, -.10);
      this.drinkBottle.visible = false;
      this.armL.add(this.drinkBottle);
      this.setWeaponSlot(0);
    }
    if (faceId === 'compagno4') {
      this.shield = makeShield();
      this.root.add(this.shield);
      this.meshWeapons = ['ak47', 'revolver'].map((id) => {
        const model = makeMeshWeapon(id);
        model.position.set(0, -0.51, -0.11);
        model.rotation.x = -Math.PI / 2;
        model.scale.setScalar(0.74);
        this.armR.add(model);
        return model;
      });
      this.setWeaponSlot(0);
    }
    this.muzzle = this.part(GEOMETRY.flash, flashMaterial, 0, -1.12, -0.11, this.armR);
    this.muzzle.castShadow = false;
    this.muzzle.visible = false;
    if (this.abzuWeapons) {
      this.smgFlashUntil = [0, 0];
      this.smgFlashes = this.abzuWeapons[0].map(gun => {
        const flash = this.muzzle.clone();
        flash.position.set(0, .024, -.418);
        gun.add(flash);
        return flash;
      });
    }

    // Testa: la foto sta sulla faccia anteriore del cubo (-Z).
    const face = getFace(faceId).textures;
    const textured = (map) => this.track(new THREE.MeshLambertMaterial({ map }));
    this.head = this.pivot(0, BODY_TOP);
    this.part(
      GEOMETRY.head,
      [
        textured(face.side),
        textured(face.side),
        textured(face.top),
        textured(face.bottom),
        textured(face.back),
        textured(face.front),
      ],
      0,
      0.27,
      0,
      this.head,
    );

    // Targhetta con nome e barra della salute.
    this.name = name;
    this.health = 1;
    this.tagCanvas = document.createElement('canvas');
    this.tagCanvas.width = 256;
    this.tagCanvas.height = 64;
    this.tagTexture = new THREE.CanvasTexture(this.tagCanvas);
    this.tagTexture.colorSpace = THREE.SRGBColorSpace;
    this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tagTexture, depthWrite: false }));
    this.tag.scale.set(1.7, 0.425, 1);
    this.tag.position.set(0, 2.28, 0);
    this.root.add(this.tag);
    this.drawTag();

    this.walkPhase = 0;
    this.gait = 0;
    this.lastVisualShot = -Infinity;
    this.pumpPart = this.dihWeapons?.[1]?.getObjectByName('pump-slide');
    this.flashTime = 0;
    this.coinGlow = false;
    this.muzzleTime = 0;
    this.dead = false;
    this.deadTime = 0;
    this.setPose(0, 0, 0, 0, 0);
  }

  track(material) {
    this.materials.push(material);
    return material;
  }

  pivot(x, y) {
    const group = new THREE.Group();
    group.position.set(x, y, 0);
    this.body.add(group);
    return group;
  }

  part(geometry, material, x, y, z, parent) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  }

  drawTag() {
    const ctx = this.tagCanvas.getContext('2d');
    const width = this.tagCanvas.width;
    ctx.clearRect(0, 0, width, this.tagCanvas.height);
    ctx.font = 'bold 30px "Trebuchet MS", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const textWidth = Math.min(232, ctx.measureText(this.name).width);
    ctx.fillStyle = 'rgba(8, 12, 20, 0.62)';
    ctx.fillRect((width - textWidth) / 2 - 10, 3, textWidth + 20, 38);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(this.name, width / 2, 23, 232);

    const barWidth = 128;
    const barX = (width - barWidth) / 2;
    ctx.fillStyle = 'rgba(8, 12, 20, 0.8)';
    ctx.fillRect(barX - 3, 46, barWidth + 6, 14);
    ctx.fillStyle = this.health > 0.5 ? '#62e36b' : this.health > 0.25 ? '#ffd23f' : '#ff5a4d';
    ctx.fillRect(barX, 49, barWidth * this.health, 8);
    this.tagTexture.needsUpdate = true;
  }

  setHealth(fraction) {
    const health = clamp(fraction, 0, 1);
    if (health === this.health) return;
    this.health = health;
    this.drawTag();
  }

  /** Posizione dei piedi, imbardata e inclinazione dello sguardo. */
  setPose(x, y, z, yaw, pitch) {
    this.root.position.set(x, y, z);
    this.root.rotation.y = yaw;
    this.head.rotation.x = clamp(pitch, -1.1, 1.1);
    this.armR.rotation.x = Math.PI / 2 + pitch;
    this.armR.rotation.y = 0;
    if (!this.shield?.visible) this.armR.rotation.z = 0;
  }

  setWeaponSlot(slot) {
    const models = this.meshWeapons ?? this.dioWeapons ?? this.dihWeapons ?? this.barattoloWeapons ?? this.abzuWeapons;
    if (!models) return;
    this.weaponSlot = slot;
    for (const piece of this.pistolParts) piece.visible = false;
    models.forEach((model, index) => {
      for (const hand of Array.isArray(model) ? model : [model]) hand.visible = slot === index && !this.shield?.visible;
    });
  }

  setMeditation(active, now) {
    if (!this.shield) return;
    const changed = this.shield.visible !== active;
    this.shield.visible = active;
    if (changed) {
      this.body.position.y = active ? -0.4 : 0;
      this.legL.rotation.z = active ? -0.9 : 0;
      this.legR.rotation.z = active ? 0.9 : 0;
      this.armL.rotation.z = active ? 0.40 : 0;
      this.armR.rotation.z = active ? -0.40 : 0;
      this.setWeaponSlot(this.weaponSlot);
    }
    if (!active) return;
    this.head.rotation.x = 0.20;
    this.legL.rotation.x = -1.2;
    this.legR.rotation.x = -1.2;
    this.armL.rotation.x = 0.82;
    this.armR.rotation.x = 0.82;
    this.shield.rotation.y = now / 900;
    this.shield.scale.setScalar(1 + Math.sin(now / 110) * 0.025);
  }

  swingWeapon(remaining, duration) {
    if (!this.meshWeapons || remaining <= 0) return;
    const swing = Math.sin(Math.PI * Math.min(1, remaining / duration));
    this.armR.rotation.y = 1.45 * swing;
    this.armR.rotation.x += 1.0 * swing;
    this.armR.rotation.z = -0.62 * swing;
  }

  throwCoin(progress) {
    const flick = Math.sin(Math.PI * Math.min(1, progress / 0.34));
    this.armL.rotation.x += flick * 2.35;
  }

  setCoinGlow(active) {
    if (this.coinGlow === active) return;
    this.coinGlow = active;
    if (this.flashTime <= 0) this.restoreEmissive();
  }

  restoreEmissive() {
    for (const material of this.materials) material.emissive.setHex(this.coinGlow ? 0x714109 : 0);
  }

  flash() {
    this.flashTime = 0.12;
    for (const material of this.materials) material.emissive.setHex(0xb01414);
  }

  showMuzzleFlash(weapon, right) {
    this.lastVisualShot = performance.now();
    if (weapon === 'twin-smg' && this.smgFlashes) {
      this.smgFlashUntil[Number(Boolean(right))] = performance.now() + 85;
      return;
    }
    this.recoil = weapon === 'barrett' ? .78 : weapon === 'dih-pump' ? .55
      : weapon === 'deagle' || weapon === 'revolver' ? .37 : weapon === 'minigun' ? .08 : .19;
    this.muzzleTime = 0.06;
    this.muzzle.visible = true;
    this.muzzle.rotation.y = Math.random() * Math.PI;
  }

  setOccluded(occluded, scene) {
    if (occluded) {
      this.root.visible = false;
      this.root.position.set(0, -999, 0);
      if (this.root.parent) this.root.removeFromParent();
    } else if (!this.dead) {
      if (scene && this.root.parent !== scene) scene.add(this.root);
      this.root.visible = true;
      this.tag.visible = true;
    }
  }

  die() {
    this.setMeditation(false, 0);
    this.drinkUntil = this.throwUntil = this.dodgeUntil = 0;
    if (this.drinkBottle) this.drinkBottle.visible = false;
    this.dead = true;
    this.deadTime = 0;
    this.tag.visible = false;
  }

  revive(visible = true, scene = null) {
    this.dead = false;
    this.ragdoll = null;
    this.body.position.z = 0;
    this.body.rotation.set(0, 0, 0);
    this.body.position.x = 0;
    this.body.position.y = 0;
    if (visible) {
      if (scene && this.root.parent !== scene) scene.add(this.root);
      this.root.visible = true;
      this.tag.visible = true;
    } else {
      this.setOccluded(true, scene);
    }
    this.setHealth(1);
  }

  update(dt, speed) {
    const doll = this.ragdoll;
    if (doll) {
      const phase = Math.min(1, (performance.now() - doll.start) / doll.duration);
      const travel = doll.flight ? Math.min(1, (performance.now() - doll.start) / doll.flight) : phase;
      const progress = 1 - (1 - travel) ** 2;
      this.root.position.lerpVectors(doll.from, doll.to, progress);
      const lift = Math.sin(travel * Math.PI);
      this.body.position.y = lift * (doll.full ? 1.15 : .65);
      const turn = doll.flight ? Math.min(1, travel * 1.45) : doll.full ? Math.min(1, phase * 2.1) : lift;
      this.body.rotation.set(turn * 1.55, lift * .5, lift * doll.side * .85);
      this.armL.rotation.x = Math.sin(phase * 13) * lift * 1.5;
      this.armR.rotation.x = -Math.cos(phase * 11) * lift * 1.3;
      this.legL.rotation.x = lift * .9;
      this.legR.rotation.x = -lift * .65;
      if (phase < 1) return;
      this.ragdoll = null;
      this.body.rotation.set(doll.full ? Math.PI / 2 : 0, 0, 0);
      if (doll.full) this.deadTime = .4;
    }
    if (this.dead) {
      this.deadTime += dt;
      const k = Math.min(1, this.deadTime / 0.4);
      const eased = 1 - (1 - k) * (1 - k);
      this.body.rotation.x = (eased * Math.PI) / 2; // cade sulla schiena
      this.body.position.y = eased * 0.16;
      if (this.deadTime > 2.4) this.root.visible = false;
    } else {
      this.gait += (clamp(speed/6,0,1)-this.gait)*(1-Math.exp(-12*dt));
      const amount = this.gait;
      this.walkPhase += dt*(2.1+Math.min(speed,15)*1.36)*amount;
      if (!this.shield?.visible && !this.dihWeapons) {
        this.body.position.y = Math.abs(Math.cos(this.walkPhase))*.037*amount;
        this.body.rotation.z = Math.sin(this.walkPhase)*.029*amount;
      }
      if (this.pumpPart) {
        const t = clamp((performance.now()-this.lastVisualShot-85)/310,0,1);
        this.pumpPart.position.z = .145*Math.sin(Math.PI*t);
      }
      const swing = Math.sin(this.walkPhase) * 0.8 * amount;
      this.legL.rotation.x = swing;
      this.legR.rotation.x = -swing;
      this.armL.rotation.x = -swing * 0.7;
      if (this.dihWeapons) {
        const now = performance.now();
        const drink = (this.drinkUntil ?? 0) - now;
        this.drinkBottle.visible = drink > 0;
        if (drink > 0) {
          const raise = Math.min(1, (this.drinkDuration - drink) / 190);
          this.armL.rotation.x = raise * (2.25 + .07 * Math.sin(drink / 80));
          this.armL.rotation.z = raise * .66;
        } else {
          const swing = Math.max(0, ((this.throwUntil ?? 0) - now) / 240);
          if (swing) this.armL.rotation.x = 3.5 * Math.sqrt(swing);
          this.armL.rotation.z = .9 * swing;
        }
        const dodge = Math.max(0, ((this.dodgeUntil ?? 0) - now) / 230);
        const lean = Math.sin(dodge * Math.PI) * (this.dodgeSide ?? 0);
        this.body.rotation.z = lean * .43;
        this.body.position.x = lean * .18;
        this.body.position.y = -Math.abs(lean) * (this.dodgeDuck ? .44 : .16);
      }
    }

    if (this.flashTime > 0) {
      this.flashTime -= dt;
      if (this.flashTime <= 0) this.restoreEmissive();
    }
    if (this.abzuWeapons && this.weaponSlot < 2) {
      const base = this.armR.rotation.x;
      for (const [i, arm] of [this.armL, this.armR].entries()) {
        const remaining = Math.max(0, this.smgFlashUntil[i] - performance.now());
        arm.rotation.x = base + remaining / 85 * .25;
        this.smgFlashes[i].visible = remaining > 37;
      }
    }
    if (this.recoil > .004) {
      this.armR.rotation.x += this.recoil;
      this.recoil *= Math.exp(-dt * 12);
    }
    if (this.muzzleTime > 0) {
      if (this.dioWeapons && this.weaponSlot === 0) this.dioWeapons[0].userData.rotor.rotation.z += dt * 33;
      this.muzzleTime -= dt;
      if (this.muzzleTime <= 0) this.muzzle.visible = false;
    }
  }

  dispose() {
    this.root.removeFromParent();
    for (const material of this.materials) material.dispose(); // le texture delle facce restano in cache
    this.tag.material.dispose();
    this.tagTexture.dispose();
  }
}
