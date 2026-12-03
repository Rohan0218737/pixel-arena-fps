import { makeAbzuWeapon, makePhone } from './abzu-models.js';
import { makeBarattoloWeapon } from './barattolo-models.js';
// Arma in prima persona: modello a blocchi disegnato sopra la scena (così non entra mai
// nei muri), caricatore, ricarica e animazioni di rinculo, oscillazione e passo.

import * as THREE from 'three';
import { makeBottle, makeDihWeapon } from './dih-models.js';
import { makeDioWeapon } from './dio-models.js';
import { makeMeshWeapon } from './mesh-models.js';
import { makeCoin } from './coin-effects.js';
import { CONFIG } from './config.js';
import { clamp, damp } from './utils.js';

const REST_Y = -0.2;
const REST_Z = -0.6;
const MODEL_SCALE = 0.7;
const PISTOL = { id: 'pistol', name: 'Pistola', rarity: 'Normale', magazineSize: CONFIG.MAGAZINE_SIZE, reloadMs: CONFIG.RELOAD_TIME * 1000 };

export class Weapon {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.01, 10);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.9));
    const key = new THREE.DirectionalLight(0xfff1d0, 1.6);
    key.position.set(1, 2, 1.5);
    this.scene.add(key);

    this.rig = new THREE.Group();
    this.rig.scale.setScalar(MODEL_SCALE);
    this.motionRig = new THREE.Group();
    this.scene.add(this.motionRig);
    this.motionRig.add(this.rig);
    this.pistol = new THREE.Group();
    this.rig.add(this.pistol);
    const box = (w, h, d, color, x, y, z) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
      mesh.position.set(x, y, z);
      this.pistol.add(mesh);
      return mesh;
    };
    box(0.1, 0.13, 0.42, 0x4b5567, 0, 0, 0); // corpo
    box(0.06, 0.03, 0.3, 0x7a8699, 0, 0.08, -0.02); // slitta superiore
    box(0.055, 0.055, 0.22, 0x2b303a, 0, 0.015, -0.31); // canna
    box(0.078, 0.078, 0.04, 0xffb02e, 0, 0.015, -0.41); // bocca
    box(0.104, 0.03, 0.2, 0xffb02e, 0, -0.02, 0.02); // fascia colorata
    box(0.03, 0.035, 0.03, 0x2b303a, 0, 0.11, 0.14); // tacca di mira
    box(0.075, 0.17, 0.09, 0x6b4a2b, 0, -0.14, 0.12).rotation.x = -0.25; // impugnatura
    const hand = box(0.11, 0.1, 0.13, 0xf0c8a0, 0, -0.17, 0.13);
    this.sleeve = box(0.13, 0.13, 0.42, 0x2f7fd1, 0.03, -0.26, 0.36);
    this.sleeve.rotation.x = 0.4;
    this.rig.add(this.sleeve, hand);
    this.pistolHand = hand;
    const pistolSlide = new THREE.Group();
    pistolSlide.name = 'bolt-slide';
    pistolSlide.add(this.pistol.children[0], this.pistol.children[1]);
    this.pistol.add(pistolSlide);
    this.models = { pistol: this.pistol, ak47: makeMeshWeapon('ak47'), revolver: makeMeshWeapon('revolver') };
    this.models.ak47.scale.setScalar(0.82);
    for (const id of ['minigun', 'launcher', 'smoke', 'flash']) {
      this.models[id] = makeDioWeapon(id);
      this.models[id].scale.setScalar(id === 'minigun' ? 0.8 : 0.92);
    }
    for (const id of ['twin-smg', 'flame']) this.models[id] = makeAbzuWeapon(id);
    this.phone = makePhone();
    this.scene.add(this.phone);
    for (const id of ['barrett', 'deagle', 'puff-smoke']) this.models[id] = makeBarattoloWeapon(id);
    for (const id of ['dih-ar', 'dih-pump']) this.models[id] = makeDihWeapon(id);
    this.bottleHand = new THREE.Group();
    this.bottle = makeBottle();
    const handBox = new THREE.Mesh(new THREE.BoxGeometry(.09, .11, .09), new THREE.MeshLambertMaterial({ color: 0xd6ac89 }));
    handBox.position.set(.055, -.027, .035);
    this.bottleHand.add(handBox, this.bottle);
    this.scene.add(this.bottleHand);
    this.bottleHand.visible = false;
    for (const model of Object.values(this.models)) this.rig.add(model);

    this.throwHand = new THREE.Group();
    const glove = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.23), new THREE.MeshLambertMaterial({ color: 0xf0c8a0 }));
    this.throwCoin = makeCoin();
    this.throwCoin.position.set(0, 0.075, -0.065);
    this.throwCoin.scale.setScalar(0.48);
    this.throwHand.add(glove, this.throwCoin);
    this.throwHand.visible = false;
    this.scene.add(this.throwHand);

    this.injector = new THREE.Group();
    this.injectorBody = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.20, 10),
      new THREE.MeshBasicMaterial({ color: 0x80e6ff }));
    const plunger = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.14, 0.048),
      new THREE.MeshLambertMaterial({ color: 0xc2dded }));
    plunger.position.y = 0.14;
    this.injector.add(this.injectorBody, plunger);
    this.injector.rotation.z = -0.47;
    this.injector.visible = false;
    this.scene.add(this.injector);

    // Vampata: due lamine incrociate davanti alla canna, visibili per un istante.
    this.flash = new THREE.Group();
    const flashMaterial = new THREE.MeshBasicMaterial({ color: 0xfff2a0 });
    for (const angle of [0, Math.PI / 4]) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.01), flashMaterial);
      plate.rotation.z = angle;
      this.flash.add(plate);
    }
    this.flash.position.set(0, 0.015, -0.46);
    this.flash.visible = false;
    this.rig.add(this.flash);
    const hotCore = new THREE.Mesh(new THREE.OctahedronGeometry(.135,0),
      new THREE.MeshBasicMaterial({color:0xffcc72, toneMapped:false, depthWrite:false}));
    hotCore.position.z = -.08;
    hotCore.scale.set(.54,.54,1.45);
    this.flash.add(hotCore);
    this.dualFlashes = this.models['twin-smg'].children.map(gun => {
      const flash = this.flash.clone();
      flash.position.set(0, .024, -.418);
      gun.add(flash);
      return flash;
    });

    this.movingParts = new Map();
    for (const [id, model] of Object.entries(this.models)) {
      const parts = [];
      const hands = id === 'twin-smg' ? model.children : [model];
      hands.forEach((group, index) => group.traverse(node => {
        if (!['reload-mag','pump-slide','bolt-slide'].includes(node.name)) return;
        parts.push({node, right:index === 1, y:node.position.y, z:node.position.z,
                    roll:node.rotation.z});
      }));
      this.movingParts.set(id, parts);
    }
    this.specs = [PISTOL];
    this.reset();
    this.restX = 0.22;
    this.kick = 0;
    this.flashLeft = 0;
    this.raise = 1; // 1 = arma abbassata fuori dallo schermo, 0 = in posizione
    this.bobPhase = 0;
    this.bobAmount = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.onReloadStart = () => {};
    this.onReloadEnd = () => {};
  }

  get reloading() {
    return this.active.reloadUntil > performance.now();
  }

  setSkin(faceId) {
    const skin = CONFIG.FACES.find((face) => face.id === faceId);
    this.sleeve.material.color.setHex(skin?.shirt ?? 0x2f7fd1);
  }

  animateCoin(progress, glowing) {
    const throwing = progress >= 0 && progress < 0.38;
    this.throwHand.visible = throwing;
    if (throwing) {
      const lift = Math.sin(Math.PI * progress / 0.38);
      this.throwHand.position.set(-0.29 + lift * 0.15, -0.36 + lift * 0.53, -0.66);
      this.throwHand.rotation.x = -0.55 + lift * 1.4;
      this.throwCoin.visible = progress < 0.12;
    }
    this.sleeve.material.emissive.setHex(glowing ? 0x7d4806 : 0);
  }

  setAspect(aspect) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.restX = Math.min(0.22, 0.14 * aspect); // su schermi stretti l'arma resta visibile
  }

  get active() { return this.magazines[this.slot]; }
  get spec() { return this.specs[this.slot]; }
  get ammo() { return this.active.ammo; }

  configure(mesh = null) {
    this.specs = mesh?.weapons ?? [PISTOL];
    this.melee = mesh?.melee;
    this.reset();
  }

  reset(slot = 0) {
    const magazine = spec => ({ ammo: spec.magazineSize, reloadUntil: 0, nextFireAt: 0, shot: 0 });
    this.magazines = this.specs.map(spec => ({ ...magazine(spec), right: spec.dual ? magazine(spec) : null }));
    this.springX = this.springV = this.runPose = 0;
    this.lastFxShot = -Infinity;
    this.handKick = [0, 0];
    this.handFlashUntil = [0, 0];
    this.infiniteAmmo = false;
    this.ads = 0;
    this.kick = 0;
    this.meleeUntil = 0;
    this.meleeReadyAt = 0;
    this.injectUntil = 0;
    this.ordnanceKick = 0;
    this.select(slot);
  }

  select(slot) {
    this.slot = slot;
    this.sleeve.visible = this.pistolHand.visible = !this.spec.dual && this.spec.id !== 'flame';
    this.raise = 0.8;
    this.flashLeft = 0;
    for (const [id, model] of Object.entries(this.models)) model.visible = id === this.spec.id;
    const muzzle = { ak47: -0.89, revolver: -0.51, minigun: -0.81, launcher: -0.72, 'dih-ar': -0.79, 'dih-pump': -0.72, barrett: -1.04, deagle: -.38 };
    this.flash.position.x = 0;
    this.flash.position.z = muzzle[this.spec.id] ?? -0.46;
  }

  syncAmmo(ammo, reloadMs, slot = this.slot, right = false) {
    const magazine = right ? this.magazines[slot].right : this.magazines[slot];
    magazine.ammo = ammo;
    magazine.reloadUntil = reloadMs > 0 ? performance.now() + reloadMs : 0;
  }

  updateMagazine(now) {
    for (const magazine of [this.active, this.active.right]) {
      if (!magazine?.reloadUntil || now < magazine.reloadUntil) continue;
      magazine.reloadUntil = 0;
      magazine.ammo = this.spec.magazineSize;
      this.onReloadEnd();
    }
  }

  reload(manual = true, right = false) {
    const now = performance.now();
    this.updateMagazine(now);
    const magazine = right ? this.active.right : this.active;
    if (!magazine || this.spec.limited || magazine.reloadUntil ||
        magazine.ammo >= this.spec.magazineSize || now < this.meleeUntil) return;
    magazine.reloadUntil = now + this.spec.reloadMs;
    this.onReloadStart(manual, right);
  }

  updatePhone(state, dt, progress = 0) {
    const phone = this.phone;
    if (!state) {
      phone.visible = false;
      return;
    }
    if (!phone.visible) phone.position.set(-.32, -.59, -.64);
    phone.visible = true;
    const centered = state !== 'notice';
    const left = -Math.max(0, Math.min(.48, .31 * this.camera.aspect - .11));
    phone.position.x = damp(phone.position.x, centered ? 0 : left, 13, dt);
    phone.position.y = damp(phone.position.y, centered ? -.055 : -.18, 13, dt);
    phone.rotation.z = centered ? 0 : .15;
    phone.children[2].visible = state === 'charge';
    phone.children[3].visible = state !== 'charge';
    phone.userData.progress.visible = centered;
    phone.userData.progress.scale.x = Math.max(.001, progress);
    phone.userData.progress.position.x = -.075 * (1 - progress);
  }

  inject(color = 0x80e6ff) {
    this.injectorBody.material.color.setHex(color);
    this.injectUntil = performance.now() + 440;
  }

  swing(now) {
    if (!this.melee || this.slot !== 0 || now < this.meleeReadyAt) return false;
    this.meleeUntil = now + this.melee.lockMs;
    this.meleeReadyAt = now + this.melee.cooldownMs;
    return true;
  }

  tryFire(now, interval, right = false) {
    this.updateMagazine(now);
    const magazine = right ? this.active.right : this.active;
    if (!magazine) return false;
    const unlimited = this.infiniteAmmo && !this.spec.limited;
    if (!unlimited && magazine.reloadUntil > now) return false;
    if (now < magazine.nextFireAt || now < this.meleeUntil) return false;
    if (!unlimited && magazine.ammo <= 0) {
      this.reload(false, right);
      return false;
    }
    if (!unlimited) {
      magazine.ammo -= 1;
    } else {
      magazine.ammo = this.spec.magazineSize;
      magazine.reloadUntil = 0;
    }
    // Conserva la cadenza anche quando il frame arriva poco dopo il prossimo colpo.
    const lateness = now - magazine.nextFireAt;
    const continuous = (this.spec.dual || this.spec.id === 'flame') && lateness < interval / 2;
    magazine.nextFireAt = (continuous ? magazine.nextFireAt : now) + interval;
    this.lastFxShot = now;
    this.springV = Math.min(10, this.springV + (SHOT_IMPULSE[this.spec.id] ?? 2.5));
    const ordnance = this.spec.ordnance;
    if (this.spec.dual) {
      this.handKick[Number(right)] = .12;
      this.handFlashUntil[Number(right)] = now + 48;
    }
    this.kick = this.spec.kick ?? (ordnance === 'rocket' ? 1.8 : this.spec.id === 'minigun' ? 0.42 : 1);
    this.ordnanceKick = ordnance ? 1 : 0;
    this.flashLeft = this.spec.dual || this.spec.id === 'flame' || (ordnance && ordnance !== 'rocket') ? 0 : 0.05;
    this.flash.rotation.z = Math.random() * Math.PI;
    this.flash.scale.setScalar(0.7 + Math.random() * 0.6);
    if (!unlimited && !this.spec.limited && magazine.ammo === 0) this.reload(false, right);
    return true;
  }

  /** lookX/lookY: rotazione della visuale in questo frame (radianti). */
  update(dt, { speed, onGround, lookX, lookY, now, shield, aiming, drunk, drink, toss }) {
    this.kick = damp(this.kick, 0, this.spec.id === 'barrett' ? 10 : 16, dt);
    for (const [i, hand] of this.models['twin-smg'].children.entries()) {
      this.handKick[i] = damp(this.handKick[i], 0, 20, dt);
      hand.rotation.x = this.handKick[i] * 3.2;
      hand.position.z = this.handKick[i];
      this.dualFlashes[i].visible = now < this.handFlashUntil[i];
    }
    this.ordnanceKick = damp(this.ordnanceKick, 0, 5.8, dt);
    if (this.spec.id === 'minigun') this.models.minigun.userData.rotor.rotation.z += dt * (2 + this.kick * 80);
    if (this.spec.id === 'launcher') this.models.launcher.userData.loadedRocket.visible = this.ammo > 0 && this.ordnanceKick < 0.14;
    if (this.spec.ordnance && this.spec.ordnance !== 'rocket') {
      this.models[this.spec.id].visible = this.ammo > 0 || this.ordnanceKick > 0.62;
    }
    this.raise = damp(this.raise, 0, 9, dt);
    this.flashLeft -= dt;
    this.flash.visible = this.flashLeft > 0;

    // Ricarica: l'arma si abbassa e risale.
    this.updateMagazine(now);
    const reload = Math.max(0, this.active.reloadUntil - now);
    const lowered = reload && !this.spec.dual ? Math.sin(clamp(1 - reload / this.spec.reloadMs, 0, 1) * Math.PI) : 0;
    const swing = this.meleeUntil > now
      ? Math.sin(Math.PI * (1 - (this.meleeUntil - now) / this.melee.lockMs)) : 0;
    this.rig.visible = !shield && drink < 0;
    this.bottleHand.visible = drink >= 0 || toss > 0;
    this.bottle.visible = drink >= 0;
    if (drink >= 0) {
      const raise = Math.min(1, drink * 8);
      const sip = Math.sin(drink * 28) * .028;
      const stride = Math.sin(this.bobPhase) * this.bobAmount;
      this.bottleHand.position.set(.29 - .12 * raise, -.46 + .26 * raise + sip * .3 + stride * .025, -.62 + .15 * raise);
      this.bottleHand.rotation.set(-1.6 * raise + sip, .17 * raise, -.22 * raise);
    }
    if (toss > 0 && drink < 0) {
      const follow = Math.sqrt(toss);
      this.bottleHand.position.set(.24 * follow, -.48 + .52 * follow, -.57 - .55 * follow);
      this.bottleHand.rotation.set(-2.45 * follow, 0, -.8 * follow);
    }
    const injection = !shield && now < this.injectUntil;
    this.injector.visible = injection;
    if (injection) {
      const lift = Math.sin(Math.PI * (this.injectUntil - now) / 440);
      this.injector.position.set(-0.28, -0.47 + lift * 0.28, -0.57);
    }

    // L'arma segue la visuale con un attimo di ritardo e oscilla con il passo.
    this.swayX = damp(this.swayX, clamp(-lookX * 1.5, -0.06, 0.06), 10, dt);
    this.swayY = damp(this.swayY, clamp(lookY * 1.5, -0.05, 0.05), 10, dt);
    this.bobAmount = damp(this.bobAmount, onGround ? Math.min(1, speed / 6) : 0, 10, dt);
    this.bobPhase += dt * speed * 1.5;
    const bobX = (this.reduceMotion ? 0 : 1) * Math.sin(this.bobPhase) * 0.012 * this.bobAmount;
    const bobY = (this.reduceMotion ? 0 : 1) * Math.abs(Math.cos(this.bobPhase)) * 0.012 * this.bobAmount;

    this.ads = damp(this.ads, aiming && !reload && drink < 0 ? 1 : 0, 17, dt);
    const ads = this.ads;
    const aimSway = drunk ? 3.1 : 0.22;
    const holo = this.models['dih-ar'].userData.holo;
    holo.visible = this.spec.id === 'dih-ar' && ads > .72;
    const split = this.spec.dual || this.spec.id === 'flame';
    this.rig.position.set(
      (split ? 0 : this.restX) * (1 - ads) + (this.swayX + bobX) * (1 - ads + ads * aimSway) - swing * 0.33,
      REST_Y * (1 - ads) - .148 * MODEL_SCALE * ads + (this.swayY - bobY) * (1 - ads + ads * aimSway) - lowered * 0.22 - this.raise * 0.4,
      REST_Z + (split ? 0 : this.kick * 0.045) - swing * 0.18 - (this.spec.limited ? this.ordnanceKick * 0.12 : 0),
    );
    this.rig.rotation.set(
      (split ? 0 : this.kick * 0.085) - lowered * 0.9 - this.raise * 0.8 - this.ordnanceKick * 0.48,
      0.06 * (1 - ads) + this.swayX * (1 - ads + ads * aimSway) * 1.2 + swing * 1.55,
      lowered * 0.25 - swing * 0.70,
    );
    this.present(dt, now, speed, onGround, ads, lowered);
  }

  present(dt, now, speed, onGround, ads, lowered) {
    // Soluzione analitica di una molla a smorzamento critico:
    // il rinculo torna a riposo nello stesso tempo a 30, 60 o 144 Hz.
    const w = this.spec.id === 'barrett' ? 13 : 19;
    const h = (this.springV + w*this.springX)*dt;
    const decay = Math.exp(-w*dt);
    this.springV = (this.springV-w*h)*decay;
    this.springX = (this.springX+h)*decay;

    const run = onGround && !this.reloading && !ads
      ? clamp((speed-CONFIG.WALK_SPEED)/3,0,1) : 0;
    this.runPose = damp(this.runPose, run, 8, dt);
    const visual = this.reduceMotion ? .18 : 1;
    const free = (1-ads*.98)*visual;
    const idle = Math.sin(now*.0019)*.005*(1-this.bobAmount);
    this.motionRig.position.set(0,(idle-this.runPose*.026)*free,this.springX*.17*free);
    this.motionRig.rotation.set((this.springX*.57-this.runPose*.13)*free,
      (this.runPose*.11-lowered*.14)*free,
      (-this.runPose*.15 + this.springX*.19 + lowered*.16)*free);

    const age = now-this.lastFxShot;
    for (const part of this.movingParts.get(this.spec.id) ?? []) {
      const n = part.node;
      if (n.name === 'reload-mag') {
        const mag = part.right ? this.active.right : this.active;
        const left = Math.max(0,mag.reloadUntil-now);
        const t = left && this.spec.reloadMs ? clamp(1-left/this.spec.reloadMs,0,1) : 0;
        const out = Math.sin(Math.PI*t)**2;
        n.position.y = part.y-.19*out;
        n.rotation.z = part.roll+(part.right ? -1 : 1)*out*.17;
      } else if (n.name === 'pump-slide') {
        n.position.z = part.z + .145*Math.sin(Math.PI*clamp((age-85)/310,0,1));
      } else {
        n.position.z = part.z + .058*Math.sin(Math.PI*clamp(age/110,0,1));
      }
    }
  }
}

const SHOT_IMPULSE = Object.freeze({
  pistol:3.0, ak47:2.2, revolver:4.4, minigun:.75, launcher:5.8,
  'dih-ar':2.0, 'dih-pump':5.1, barrett:6.8, deagle:4.0,
  'twin-smg':.85, flame:.23, flash:.9, smoke:.9, 'puff-smoke':.9
});
