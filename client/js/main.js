import { sniperContacts } from './barattolo-ballistics.js';
import { crossesSmoke, isSmoke } from './smoke.js';
import { shotBloom, shotRays } from './shot-rays.js';
import { makeBottle } from './dih-models.js';
// Punto di ingresso: crea i sottosistemi del gioco e li fa lavorare insieme.
//   menu -> ingresso in arena (online) oppure prova offline -> ciclo di gioco

import * as THREE from 'three';
import { Bindings } from './bindings.js';
import { ControlSettings } from './control-settings.js';
import { GameFullscreen } from './fullscreen.js';
import { AdminPanel } from './admin.js';
import { DioEffects } from './dio-effects.js';
import { Avatar } from './avatar.js';
import { raycastWorld } from './collision.js';
import { ReflectedShots } from './mesh-effects.js';
import { CoinEffects } from './coin-effects.js';
import { CharacterLoadout } from './loadout.js';
import { Sfx } from './audio.js';
import { CONFIG, OFFLINE_RULES } from './config.js';
import { Effects } from './effects.js';
import { FlameSpray } from './flame-spray.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { Menu } from './menu.js';
import { Network } from './net.js';
import { OfflineArena } from './offline.js';
import { LocalPlayer } from './player.js';
import { Projectiles } from './projectiles.js';
import { RemotePlayers } from './remotes.js';
import { TouchControls } from './touch.js';
import { $, clamp, damp, storage, wrapAngle } from './utils.js';
import { Weapon } from './weapon.js';
import { buildWorld } from './world.js';

const IDLE = { x: 0, z: 0 };
const HEARING_RANGE = 70; // metri oltre i quali gli spari altrui non si sentono
const JOIN_ERRORS = {
  'bad-code': 'Codice arena errato.',
  full: "L'arena è piena: riprova tra poco.",
  'already-joined': 'Risulti già in partita: ricarica la pagina.',
  'kick-cooldown': 'Attendi prima di rientrare in arena.',
};

const eye = new THREE.Vector3();
const aim = new THREE.Vector3();

class Game {
  constructor() {
    this.bottles = [];
    this.phone = {};
    this.phoneHold = null;
    this.puffMaterial = new THREE.MeshBasicMaterial({ color: 0x63eaff, transparent: true, opacity: .95 });
    this.canvas = $('game');
    this.bindings = new Bindings();
    this.input = new Input(this.canvas, this.bindings);
    document.body.classList.toggle('touch', this.input.touch);

    // Sui dispositivi touch si alleggerisce la grafica: niente ombre né antialiasing.
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: !this.input.touch,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.13;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.setQuality(storage.get('quality', 'auto'), false);
    this.renderer.autoClear = false; // l'arma viene disegnata sopra la scena del mondo
    const shadows = CONFIG.SHADOWS && !this.input.touch;
    this.renderer.shadowMap.enabled = shadows;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(CONFIG.FOV, 1, 0.1, 900);
    this.world = buildWorld(this.scene, { shadows });
    this.effects = new Effects(this.scene);
    this.flames = new FlameSpray(this.scene, this.world.colliders);
    this.coinEffects = new CoinEffects(this.scene);
    this.reflectedShots = new ReflectedShots(this.scene, this.effects);
    this.shieldCamera = new THREE.Vector3();
    this.loadout = new CharacterLoadout();
    this.projectiles = new Projectiles(this.scene, this.world, this.effects);
    this.remotes = new RemotePlayers(this.scene);
    this.player = new LocalPlayer(this.camera, this.world);
    this.weapon = new Weapon();
    this.sfx = new Sfx();
    this.dioEffects = new DioEffects(this.scene, this.world, this.effects, this.sfx);
    this.flashUntil = 0;
    this.flashFade = 0;
    this.flashStrength = 0;
    this.flashVeil = $('flash-veil');
    this.offlineImpact = this.offlineImpact.bind(this);
    this.hud = new Hud();
    this.net = new Network();
    this.offline = new OfflineArena(this);
    this.admin = new AdminPanel(this);
    this.menu = new Menu({
      onPlay: (profile) => this.play(profile),
      onOffline: (profile) => this.playOffline(profile),
    });

    this.hud.previewRenderer = this.menu.selector.renderer;
    this.mode = 'menu'; // 'menu' | 'online' | 'offline'
    this.rules = OFFLINE_RULES;
    this.me = { id: 0, name: '', face: '', hp: 0, alive: false, kills: 0, deaths: 0 };
    this.profile = null;
    this.joining = false;
    this.reconnecting = false;
    this.paused = false; // solo touch: su PC la pausa coincide con il mouse sbloccato
    this.shotCounter = 0;
    this.nextSendAt = 0;
    this.respawnAt = 0;
    this.menuAngle = 0.6;
    this.hudClock = 0;
    this.lastFrame = performance.now();
    this.onLocalHit = this.onLocalHit.bind(this);

    this.bindInput();
    this.bindNetwork();
    this.hud.setMuted(this.sfx.muted);
    window.addEventListener('resize', () => this.resize());
    window.visualViewport?.addEventListener('resize', () => this.resize());
    this.resize();
    this.tick = this.frame.bind(this);
    this.net.connect();
    requestAnimationFrame(this.tick);
  }

  // ---------------------------------------------------------------- comandi e pulsanti

  bindInput() {
    const input = this.input;
    input.onLockChange = (locked) => {
      if (!locked) this.showScoreboard(false);
      this.syncPause();
    };
    input.onLockError = () =>
      this.hud.setPauseHint('Il browser non ha bloccato il mouse: attendi un secondo e riprova.');
    const reload = () => {
      if (!this.canAct() || this.isDrinking() || this.isShielding()) return;
      this.weapon.reload();
      if (this.weapon.spec.dual) this.weapon.reload(true, true);
    };
    const actions = {
      reload,
      ability: () => this.useAbility(),
      injection: () => this.useInjection(),
      melee: () => this.useMelee(),
      mute: () => this.toggleMute(),
      pause: () => {
        if (this.input.touch) this.setPaused(!this.paused);
        else if (document.pointerLockElement) document.exitPointerLock();
      },
      slot1: () => this.selectWeapon(0),
      slot2: () => this.selectWeapon(1),
      slot3: () => this.selectWeapon(2),
      slot4: () => this.selectWeapon(3),
    };
    input.onDisarmKey = (down, repeat) => {
      if (!(this.phoneNoticeLeft(performance.now()) > 0) && this.phoneHold !== 'disarm') return false;
      if (!repeat) this.holdPhone('disarm', down);
      return true;
    };
    input.onAction = (action, down) => {
      if (action === 'ability' && this.loadout.config?.ble) return this.handleAbility(down);
      if (action === 'scoreboard') this.showScoreboard(down);
      if (down) actions[action]?.();
    };

    this.canvas.addEventListener('wheel', (event) => {
      const count = this.weapon.specs.length;
      if (!this.canAct() || count < 2 || !event.deltaY) return;
      event.preventDefault();
      this.selectWeapon((this.weapon.slot + Math.sign(event.deltaY) + count) % count);
    }, { passive: false });
    ['btn-ak', 'btn-revolver', 'btn-smoke', 'btn-flash'].forEach((id, slot) => {
      const button = $(id);
      button.addEventListener('pointerdown', (event) => {
        // Un secondo dito può non produrre un click mentre il primo tiene la levetta.
        if (!input.touch || event.button !== 0 || button.disabled) return;
        event.preventDefault();
        this.selectWeapon(slot);
      });
      button.addEventListener('click', (event) => {
        if (!input.touch || event.detail === 0) this.selectWeapon(slot);
      });
    });
    $('btn-melee').addEventListener('click', () => this.useMelee());

    this.weapon.onReloadStart = (manual, right) => {
      this.sfx.reloadStart();
      if (manual && this.mode === 'online') this.net.reload(right);
    };
    this.weapon.onReloadEnd = () => this.sfx.reloadEnd();

    this.touchControls = new TouchControls(input, {
      onPause: () => this.setPaused(true),
      onReload: actions.reload,
      onScore: () => this.showScoreboard(!this.hud.scoreboardVisible),
      onCoin: down => this.handleAbility(down),
      onDisarm: down => this.holdPhone('disarm', down),
      onInjection: () => this.useInjection(),
    });

    window.addEventListener('blur', () => this.cancelPhoneHold());
    this.fullscreen = new GameFullscreen(input.touch);
    this.controls = new ControlSettings(input, this.bindings, () => {
      this.updateWeaponSlots();
      this.showScoreboard(false);
      this.syncPause();
    });

    $('pause').addEventListener('click', (event) => {
      if (!event.target.closest('button, label')) this.resume();
    });
    $('btn-resume').addEventListener('click', () => this.resume());
    $('btn-mute').addEventListener('click', () => this.toggleMute());
    $('btn-leave').addEventListener('click', () => this.leaveToMenu());
    $('btn-netlost-leave').addEventListener('click', () => this.leaveToMenu());

    const quality = $('quality-mode');
    quality.value = this.quality;
    quality.addEventListener('change', () => this.setQuality(quality.value));
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const syncMotion = () => {
      this.weapon.reduceMotion = this.player.reduceMotion = motion.matches;
    };
    syncMotion();
    motion.addEventListener?.('change', syncMotion);

    const slider = $('sensitivity');
    const showSensitivity = () => ($('sensitivity-value').textContent = input.sensitivity.toFixed(1));
    slider.value = String(input.sensitivity);
    showSensitivity();
    slider.addEventListener('input', () => {
      input.setSensitivity(Number(slider.value));
      showSensitivity();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        input.release();
        this.touchControls.release();
        this.showScoreboard(false);
      }
    });
  }

  isShielding(now = performance.now()) {
    return this.me.alive && this.loadout.shieldUntil > now;
  }

  handleAbility(down) {
    if (this.loadout.config?.ble) this.holdPhone('charge', down);
    else if (down) this.useAbility();
  }

  phoneNoticeLeft(now) {
    return this.phone.disarmUntil ? this.phone.noticeRemaining : Math.max(0, (this.phone.noticeUntil || 0) - now);
  }

  holdPhone(action, down) {
    const now = performance.now();
    if (down) {
      if (this.phoneHold || !this.canAct()) return;
      if (action === 'charge' && (!this.loadout.config?.ble || now < this.loadout.readyAt)) return;
      if (action === 'disarm' && !this.phoneNoticeLeft(now)) return;
      this.phoneHold = action;
    } else {
      if (this.phoneHold !== action) return;
      this.phoneHold = null;
    }
    const ble = this.rules.abzu?.ble;
    if (action === 'charge') this.phone.chargeUntil = down ? now + ble.chargeMs : 0;
    else {
      const remaining = this.phoneNoticeLeft(now);
      this.phone.noticeRemaining = down ? remaining : 0;
      this.phone.noticeUntil = !down && remaining ? now + remaining : 0;
      this.phone.disarmUntil = down ? now + ble.disarmMs : 0;
    }
    if (this.mode === 'online') this.net.send('ble:hold', { action, down });
  }

  cancelPhoneHold() {
    if (this.phoneHold) this.holdPhone(this.phoneHold, false);
  }

  onPhoneState(state) {
    const now = performance.now();
    if (state.notice && !this.phoneNoticeLeft(now)) this.sfx.phoneBuzz();
    this.phone = {
      chargeUntil: state.charge ? now + state.charge : 0,
      noticeUntil: state.notice && !state.disarm ? now + state.notice : 0,
      noticeRemaining: state.disarm ? state.notice : 0,
      disarmUntil: state.disarm ? now + state.disarm : 0,
    };
    if ((this.phoneHold === 'charge' && !state.charge) || (this.phoneHold === 'disarm' && !state.disarm)) this.phoneHold = null;
  }

  updatePhone(now, dt) {
    const phone = this.phone;
    if (this.phoneHold && (this.paused || this.reconnecting || (!this.input.touch && !this.input.locked))) this.cancelPhoneHold();
    if (this.mode === 'offline' && phone.chargeUntil && now >= phone.chargeUntil) {
      this.loadout.readyAt = now + this.loadout.config.cooldownMs;
      this.offline.broadcastBle(this.loadout.config.ble);
      phone.chargeUntil = 0;
      this.phoneHold = null;
    }
    const remaining = this.phoneNoticeLeft(now);
    const mode = phone.disarmUntil ? 'disarm' : phone.chargeUntil ? 'charge' : remaining > 0 ? 'notice' : null;
    const until = mode === 'charge' ? phone.chargeUntil : phone.disarmUntil;
    const duration = mode === 'charge' ? this.rules.abzu?.ble.chargeMs : this.rules.abzu?.ble.disarmMs;
    const progress = until && duration ? Math.max(0, Math.min(1, 1 - (until - now) / duration)) : 0;
    this.weapon.updatePhone(mode, dt, progress);
    $('hud').classList.toggle('ble-notice', mode === 'notice');
    const panel = $('ble-disarm');
    if (remaining > 0) panel.querySelector('time').textContent = Math.ceil(remaining / 1000) + ' s';
    panel.classList.toggle('hidden', !this.me.alive || remaining <= 0);
    panel.querySelector('progress').value = mode === 'disarm' ? progress : 0;
  }

  useAbility() {
    const now = performance.now();
    if (!this.canAct() || !this.loadout.config || now < this.loadout.readyAt || now < this.weapon.meleeUntil) return;
    if (this.mode === 'online') {
      if (this.loadout.config.smokeSight) this.net.send('loadout:puff');
      else if (this.loadout.config.drinkMs) this.net.send('loadout:drink');
      else if (this.loadout.config.armor) this.net.send('loadout:sandevistan');
      else if (this.weapon.melee) this.net.send('loadout:shield', this.net.view(this.player));
      else this.net.send('loadout:coin');
    } else {
      this.loadout.castOffline(now);
      if (this.isShielding(now)) this.player.velocity.set(0, 0, 0);
    }
  }

  selectWeapon(slot) {
    if (!this.canAct() || this.isDrinking() || this.isShielding() || performance.now() < this.weapon.meleeUntil ||
        !this.weapon.specs[slot] || slot === this.weapon.slot) return;
    this.weapon.select(slot);
    if (this.mode === 'online') this.net.send('weapon:select', slot);
    this.updateWeaponSlots();
  }

  updateWeaponSlots() {
    this.weapon.updateMagazine(performance.now());
    this.hud.setEquipment(this.weapon);
    $('btn-melee').classList.toggle('hidden', !this.weapon.melee);
    $('btn-melee').disabled = this.weapon.slot !== 0;
    $('btn-fire').setAttribute('aria-label', this.weapon.spec.dual ? 'Spara con entrambe le mitragliette' : 'Spara');
    $('btn-ads').classList.toggle('hidden', !['dih-ar', 'barrett'].includes(this.weapon.spec.id));
  }

  useMelee() {
    if (!this.canAct() || this.isShielding() || !this.weapon.swing(performance.now())) return;
    if (this.mode === 'online') {
      this.net.send('mesh:melee', this.net.view(this.player));
      return;
    }
    this.player.eyePosition(eye);
    this.player.aimDirection(aim);
    aim.y = 0;
    aim.normalize().multiplyScalar(this.weapon.melee.range);
    eye.y -= 0.37;
    const hit = this.remotes.hitTest(eye.x, eye.y, eye.z, aim.x, aim.y, aim.z);
    const cover = raycastWorld(this.world.colliders, eye.x, eye.y, eye.z, aim.x, aim.y, aim.z);
    if (hit && hit.t < cover) this.offline.hit(hit.player, false, 0, { damageBody: this.weapon.melee.damage });
  }

  useInjection() {
    const kit = this.loadout.config;
    const armor = kit?.armorHeal ? Math.min(kit.armor, this.me.armor + kit.armorHeal) : (kit?.drinkMs || kit?.smokeSight) ? this.me.armor : kit?.armor ?? 0;
    if (!this.canAct() || this.isDrinking() || this.isShielding() || !kit || !this.loadout.injection ||
        (this.me.hp >= this.rules.maxHealth && this.me.armor >= armor)) return;
    if (this.mode === 'online') {
      this.net.send('loadout:injection');
    } else {
      this.loadout.injection = false;
      if (kit.smokeSight || kit.drinkMs || armor || this.weapon.melee) this.weapon.inject(kit.smokeSight ? 0x913eca : kit.drinkMs ? 0x23613b : armor ? 0xff354f : undefined);
      this.onHealed({ id: this.me.id, hp: Math.min(this.rules.maxHealth, this.me.hp + this.loadout.config.heal), armor });
    }
  }

  /** Il giocatore può muoversi e sparare: vivo, connesso e non in pausa. */
  canAct() {
    if (this.mode === 'menu' || this.reconnecting || !this.me.alive || this.admin?.isOpen || this.input.blocked || this.localRagdoll || this.phone.chargeUntil || this.phone.disarmUntil) return false;
    return this.input.touch ? !this.paused : this.input.locked;
  }

  isDrinking(now = performance.now()) {
    return Boolean(this.loadout.config?.drinkMs && this.loadout.landAt > now);
  }

  setPaused(paused) {
    this.paused = paused;
    if (paused) {
      this.input.release();
      this.showScoreboard(false);
    }
    this.syncPause();
  }

  resume() {
    if (this.input.touch) {
      this.fullscreen.enter();
      this.setPaused(false);
    }
    else this.input.requestLock();
  }

  // Allinea la schermata di pausa allo stato reale del gioco.
  syncPause() {
    const inSession = this.mode !== 'menu' && !this.reconnecting;
    const adminOpen = Boolean(this.admin?.isOpen);
    const settingsOpen = this.input.blocked;
    const paused = inSession && !adminOpen && (this.input.touch ? this.paused : !this.input.locked);
    this.hud.showPause(paused);
    document.body.classList.toggle('paused-view', paused);
    const touchVisible = inSession && this.input.touch && !paused && !adminOpen && !settingsOpen;
    $('touch-ui').classList.toggle('hidden', !touchVisible);
    if (!touchVisible) this.touchControls?.release();
  }

  toggleMute() {
    this.sfx.setMuted(!this.sfx.muted);
    this.hud.setMuted(this.sfx.muted);
  }

  showScoreboard(visible) {
    const show = visible && this.mode !== 'menu';
    if (show) this.hud.setScoreboard(this.scoreRows());
    this.hud.showScoreboard(show);
  }

  resize() {
    const width = this.canvas.clientWidth || innerWidth;
    const height = this.canvas.clientHeight || innerHeight;
    if (width === this.viewWidth && height === this.viewHeight) return;
    this.viewWidth = width;
    this.viewHeight = height;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.weapon.setAspect(width / height);
  }

  // ---------------------------------------------------------------- rete

  bindNetwork() {
    const net = this.net;
    if (net.misconfigured) {
      this.menu.setStatus('offline', "Server non configurato: scrivi l'indirizzo di Render in js/config.js (SERVER_URL).");
    }

    const onLobby = (info) => this.menu.setLobby(info);
    net.on('hello', onLobby);
    net.on('lobby', onLobby);
    net.on('connect', () => {
      if (this.reconnecting) this.rejoin();
    });
    net.on('disconnect', () => {
      this.menu.setOnline(false);
      this.menu.setStatus('connecting', 'Connessione al server…');
      if (this.mode === 'online') this.suspend();
    });
    net.on('error', () => {
      if (net.connected) return;
      this.menu.setStatus(
        'offline',
        'Server non raggiungibile, nuovo tentativo in corso… Su Render il primo avvio può richiedere circa un minuto.',
      );
    });

    // Gli eventi di gioco contano solo mentre si è in arena.
    const inArena = (handler) => (msg) => {
      if (this.mode === 'online' && !this.reconnecting) handler.call(this, msg);
    };
    net.on('playerJoined', inArena(this.onPlayerJoined));
    net.on('playerLeft', inArena(this.onPlayerLeft));
    net.on('snap', inArena((snapshot) => {
      this.remotes.onSnapshot(snapshot);
      const now = performance.now();
      this.coinEffects.readSnapshot(snapshot, now);
      this.dioEffects.sync(snapshot, now);
    }));
    net.on('loadout:sync', inArena((state) => {
      if (!this.me.alive || !this.loadout.config) return;
      if ((this.weapon.melee || this.loadout.config.armor) && this.loadout.injection && !state.injection) {
        this.weapon.inject(this.loadout.config.smokeSight ? 0x913eca : this.loadout.config.drinkMs ? 0x23613b : this.loadout.config.armor ? 0xff354f : undefined);
      }
      this.loadout.sync(state);
      if (state.anchor) this.player.correctPosition(...state.anchor);
    }));
    net.on('dih:drink', inArena(({ id, duration }) => {
      const avatar = this.remotes.get(id)?.avatar;
      if (!avatar) return;
      avatar.drinkDuration = duration;
      avatar.drinkUntil = performance.now() + duration;
    }));
    net.on('dih:impact', inArena(({ id, origin, yaw }) => {
      this.dihImpact();
      if (origin) this.throwBottle(new THREE.Vector3().fromArray(origin), yaw);
      if (id === this.me.id) this.bottleThrowUntil = performance.now() + 240;
      const avatar = this.remotes.get(id)?.avatar;
      if (avatar) {
        avatar.drinkUntil = 0;
        avatar.throwUntil = performance.now() + 240;
      }
    }));
    net.on('dih:dodge', inArena(({ id, side, duck, anchor, serial }) => {
      if (id !== this.me.id) {
        this.remotes.dodge(id, anchor, side, duck);
        return;
      }
      if (anchor && this.me.alive) {
        this.player.position.fromArray(anchor);
        this.player.dodgeSerial = serial;
        this.nextSendAt = 0;
      }
      this.dodgeUntil = performance.now() + 230;
      this.dodgeSide = side;
      this.dodgeDuck = duck;
    }));
    net.on('ble:state', inArena(this.onPhoneState));
    net.on('abzu:blast', inArena(this.onBleBlast));
    net.on('barattolo:ragdoll', inArena(this.onRagdoll));
    net.on('mesh:shield-break', inArena(({ id, by, shot, at }) => {
      this.projectiles.removeShot(by, shot);
      const target = this.remotes.get(id);
      if (target) target.shieldUntil = 0;
      const point = new THREE.Vector3().fromArray(at);
      this.effects.burst(point, 0x63deff, 28, 6, .145);
      this.effects.burst(point, 0xe5faff, 12, 4, .09);
      this.sfx.noise({ frequency: 2100, duration: .23, volume: .23 });
    }));
    net.on('mesh:bounce', inArena((msg) => this.reflectedShots.add(msg)));
    net.on('mesh:melee', inArena((msg) => {
      const target = this.remotes.get(msg.id);
      if (target) target.meleeUntil = performance.now() + this.rules.mesh.melee.lockMs;
    }));
    net.on('dio:impact', inArena((msg) => this.dioEffects.impact(msg, performance.now(), this.player.position)));
    net.on('dio:blind', inArena((msg) => this.blind(msg)));
    net.on('healed', inArena(this.onHealed));
    net.on('shot', inArena(this.onShot));
    net.on('damaged', inArena(this.onDamaged));
    net.on('died', inArena(this.onDied));
    net.on('spawned', inArena(this.onSpawned));
    net.on('kicked', (msg) => {
      const text = msg?.message || 'Sei stato espulso dall’arena.';
      const cooldownMs = msg?.cooldownMs ?? 5000;
      this.leaveToMenu(text);
      if (cooldownMs > 0) this.menu.startKickCooldown(cooldownMs, text);
    });
    net.on('state:corrected', inArena((pos) => {
      if (this.me.alive) this.player.correctPosition(pos.x, pos.y, pos.z);
    }));
    net.on('weapon:sync', inArena((msg) => {
      this.projectiles.removeShot(this.me.id, msg.shot);
      const slot = msg.slot ?? this.weapon.slot;
      const magazine = this.weapon.magazines[slot];
      if (this.me.alive && (msg.right ? magazine?.right : magazine)?.shot === msg.shot) {
        this.weapon.syncAmmo(msg.ammo, msg.reloadMs, slot, msg.right);
        if (this.weapon.specs[slot].limited) this.updateWeaponSlots();
      }
    }));
    net.on('admin:teleport', inArena((pos) => {
      if (typeof pos?.x === 'number' && typeof pos?.z === 'number') {
        this.player.teleport(pos.x, pos.y || 0, pos.z, pos.yaw ?? this.player.yaw);
      }
    }));
    net.on('admin:healed', inArena((msg) => {
      this.me.hp = msg?.hp || this.rules.maxHealth;
      this.hud.setHealth(this.me.hp, this.rules.maxHealth);
    }));
    net.on('admin:announce', inArena((msg) => {
      if (msg?.text) this.hud.centerMessage(msg.text);
    }));
  }

  async play(profile) {
    if (this.mode !== 'menu' || this.joining) return;
    this.joining = true;
    this.menu.clearError();
    this.menu.setBusy(true);
    // Audio e blocco del mouse vanno chiesti subito, dentro il click dell'utente.
    this.sfx.unlock();
    this.input.requestLock();
    this.fullscreen.enter();
    try {
      const response = await this.net.join(profile);
      if (response.ok) {
        this.profile = profile;
        this.beginSession('online', response);
      } else if (response.error === 'kick-cooldown') {
        this.abortJoin(JOIN_ERRORS['kick-cooldown']);
        this.menu.startKickCooldown(response.retryAfterMs ?? 5000, JOIN_ERRORS['kick-cooldown']);
      } else {
        this.abortJoin(JOIN_ERRORS[response.error] || 'Ingresso in arena non riuscito.');
      }
    } catch {
      this.abortJoin('Il server non risponde. Riprova tra qualche secondo.');
    } finally {
      this.joining = false;
      this.menu.setBusy(false);
    }
  }

  abortJoin(message) {
    if (document.pointerLockElement) document.exitPointerLock();
    this.menu.showError(message);
  }

  playOffline(profile) {
    if (this.mode !== 'menu' || this.joining) return;
    this.sfx.unlock();
    this.input.requestLock();
    this.fullscreen.enter();
    this.profile = profile;
    this.beginSession('offline', this.offline.start(profile));
    this.hud.addNotice('Prova offline: colpisci i manichini!');
  }

  /** response ha la forma della risposta del server: { id, rules, players }. */
  beginSession(mode, response) {
    const mine = response.players.find((player) => player.id === response.id);
    this.weapon.setSkin(mine.face);
    this.resetDihEffects();
    this.mode = mode;
    this.rules = response.rules;
    const mesh = this.rules.mesh?.face === mine.face ? this.rules.mesh : null;
    const dio = this.rules.dio?.face === mine.face ? this.rules.dio : null;
    const dih = this.rules.dih?.face === mine.face ? this.rules.dih : null;
    const barattolo = this.rules.barattolo?.face === mine.face ? this.rules.barattolo : null;
    const abzu = this.rules.abzu?.face === mine.face ? this.rules.abzu : null;
    this.weapon.configure(abzu ?? barattolo ?? dih ?? dio ?? mesh);
    this.updateWeaponSlots();
    this.loadout.reset(abzu ?? barattolo ?? dih ?? dio ?? mesh ?? (this.rules.moneta?.face === mine.face ? this.rules.moneta : null));
    this.trailAvatar?.dispose();
    this.trailAvatar = dio ? new Avatar(mine.name, mine.face) : null;
    this.sandySound = false;
    this.shieldAvatar?.dispose();
    this.shieldAvatar = mesh ? new Avatar(mine.name, mine.face) : null;
    if (this.shieldAvatar) this.shieldAvatar.tag.visible = false;
    this.coinEffects.clear();
    this.reflectedShots.clear();
    this.dioEffects.clear();
    this.flashUntil = 0;
    this.flashVeil.style.opacity = 0;
    for (const cloud of response.smoke ?? []) this.dioEffects.impact(cloud, performance.now(), this.player.position);
    this.reconnecting = false;
    this.paused = false;
    this.me = { id: response.id, name: mine.name, face: mine.face, hp: 0, armor: 0, alive: false, kills: 0, deaths: 0 };
    this.shotCounter = 0;
    this.respawnAt = 0;
    this.player.alive = false;

    this.remotes.clear();
    this.projectiles.clear();
    for (const info of response.players) {
      if (info.id === response.id) continue;
      this.remotes.add(info).avatar.setHealth(info.hp / this.rules.maxHealth);
    }

    this.input.capture = true;
    document.body.classList.add('playing');
    this.menu.hide();
    this.hud.showNetLost(false);
    this.hud.show(true);
    this.hud.setHealth(0, this.rules.maxHealth);
    this.hud.setArmor(0, (abzu ?? barattolo ?? dih ?? dio)?.armor ?? 0);
    this.refreshScores();
    this.updateNetInfo();
    this.syncPause();
    this.admin.onSessionStarted(response.adminToken);
    this.requestSpawn();
  }

  leaveToMenu(message) {
    if (this.mode === 'online') this.net.leave();
    if (this.mode === 'offline') this.offline.stop();
    this.loadout.reset();
    this.resetDihEffects();
    this.shieldAvatar?.dispose();
    this.shieldAvatar = null;
    this.trailAvatar?.dispose();
    this.trailAvatar = null;
    this.coinEffects.clear();
    this.reflectedShots.clear();
    this.dioEffects.clear();
    this.flashUntil = 0;
    this.flashVeil.style.opacity = 0;
    this.mode = 'menu';
    this.reconnecting = false;
    this.paused = false;
    this.me.alive = false;
    this.remotes.clear();
    this.projectiles.clear();
    this.input.capture = false;
    this.input.release();
    if (document.pointerLockElement) document.exitPointerLock();

    document.body.classList.remove('playing');
    this.hud.show(false);
    this.hud.showNetLost(false);
    this.admin.onSessionEnded();
    this.syncPause();
    this.menu.show();
    if (message) this.menu.showError(message);
  }

  // Connessione caduta in partita: si aspetta il ritorno del server e si rientra da soli.
  suspend() {
    this.reconnecting = true;
    this.loadout.onDeath();
    this.coinEffects.clear();
    this.reflectedShots.clear();
    this.dioEffects.clear();
    this.flashUntil = 0;
    this.flashVeil.style.opacity = 0;
    this.remotes.clear();
    this.projectiles.clear();
    this.input.release();
    this.hud.showNetLost(true);
    this.syncPause();
  }

  async rejoin() {
    try {
      const response = await this.net.join(this.profile);
      if (this.mode !== 'online') return; // nel frattempo l'utente è tornato al menu
      if (response.ok) this.beginSession('online', response);
      else this.leaveToMenu(JOIN_ERRORS[response.error] || 'Rientro in arena non riuscito.');
    } catch {
      if (this.mode === 'online' && this.net.connected) this.leaveToMenu('Il server non risponde.');
    }
  }

  // ---------------------------------------------------------------- ingresso in campo

  requestSpawn() {
    if (this.mode === 'online') {
      this.net.send('spawn', null);
      return;
    }
    this.offline.spawnLocal(this.pickSpawn());
  }

  // Il punto più lontano dagli avversari vivi (con un pizzico di casualità);
  // a campo vuoto, uno qualsiasi.
  pickSpawn() {
    const points = this.world.spawnPoints;
    let best = points[Math.floor(Math.random() * points.length)];
    let bestScore = -1;
    for (const point of points) {
      let nearest = Infinity;
      for (const other of this.remotes.values()) {
        if (!other.alive || !other.avatar.root.visible) continue;
        const p = other.avatar.root.position;
        nearest = Math.min(nearest, Math.hypot(point.x-p.x, point.z-p.z));
      }
      if (nearest === Infinity) continue;
      const score = nearest * (0.85 + Math.random() * 0.3);
      if (score > bestScore) {
        bestScore = score;
        best = point;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- eventi di gioco
  // Arrivano dal server oppure, nella prova offline, da offline.js: stessa forma.

  playerById(id) {
    return id === this.me.id ? this.me : this.remotes.get(id);
  }

  onPlayerJoined(info) {
    this.remotes.add(info);
    this.hud.addNotice(`${info.name} è entrato nell'arena`);
    this.refreshScores();
    this.updateNetInfo();
  }

  onPlayerLeft(msg) {
    const player = this.remotes.get(msg.id);
    if (!player) return;
    this.hud.addNotice(`${player.name} ha lasciato l'arena`);
    this.remotes.remove(msg.id);
    this.refreshScores();
    this.updateNetInfo();
  }

  onSpawned(msg) {
    if (msg.id !== this.me.id) {
      this.remotes.spawn(msg, this.rules.maxHealth);
      return;
    }
    this.me.alive = true;
    this.me.hp = msg.hp;
    this.me.armor = msg.armor ?? 0;
    this.hud.setArmor(this.me.armor, this.loadout.config?.armor ?? 0);
    this.respawnAt = 0;
    this.localRagdoll = null;
    this.player.dodgeSerial = 0;
    this.player.teleport(msg.x, msg.y, msg.z, msg.yaw);
    this.player.revive();
    this.stepDistance = 0;
    this.groundLastFrame = true;
    this.lastSpreadShot = null;
    this.lastRightShot = null;
    this.weapon.reset();
    this.updateWeaponSlots();
    if (this.loadout.config) {
      if (msg.loadout) this.loadout.sync(msg.loadout);
      else if (this.mode === 'offline') this.loadout.injection = true;
    }
    this.hud.hideDeath();
    this.hud.setHealth(msg.hp, this.rules.maxHealth);
    this.sfx.spawn();
  }

  onBleBlast(msg) {
    this.onRagdoll(msg);
    const pos = new THREE.Vector3().fromArray(msg.from);
    this.effects.burst(pos, 0xff632c, 52, 10, .20);
    this.effects.burst(pos, 0xffee8e, 31, 7, .16);
    this.sfx.impact('rocket', Math.max(.12, 1 - pos.distanceTo(this.camera.position) / 75));
    if (msg.id === this.me.id) this.blind({ duration: 420, strength: .72 });
  }

  onRagdoll(msg) {
    if (msg.full && msg.shot) this.projectiles.removeShot(msg.by, msg.shot);
    if (msg.id !== this.me.id) {
      this.remotes.ragdoll(msg);
      return;
    }
    if (!msg.full) this.player.dodgeSerial = msg.serial;
    this.player.position.fromArray(msg.anchor);
    this.player.velocity.set(0, 0, 0);
    this.localRagdoll = { ...msg, start: performance.now() };
  }

  onShot(msg) {
    if (msg.weapon === 'flame') {
      const spec = this.rules.abzu?.weapons[1];
      if (msg.o && msg.d && spec) {
        this.flames.refresh(msg.id, eye.fromArray(msg.o), aim.fromArray(msg.d), spec, performance.now() + spec.fireInterval + 80);
        this.sfx.flame();
      } else this.flames.stop(msg.id);
      return;
    }
    const sniper = msg.weapon === 'barrett';
    const heavy = sniper || msg.weapon === 'deagle';
    if (msg.occluded || !Array.isArray(msg.o) || !Array.isArray(msg.d)) {
      if (heavy) this.sfx.heavyShot(sniper, .36);
      else this.sfx.shoot(0.18);
      return;
    }
    eye.fromArray(msg.o);
    aim.fromArray(msg.d);
    const speed = msg.speed ?? this.rules.projectileSpeed;
    for (const [pellet, dir] of (msg.rays ?? [msg.d]).entries()) {
      this.projectiles.spawn(eye, aim.fromArray(dir), {
        owner: msg.id, shot: msg.s, pellet, local: false, sniper, hand: msg.weapon === 'twin-smg' ? msg.right : undefined,
        speed,
        life: msg.range ? msg.range / speed : this.rules.projectileLife,
      });
    }
    this.remotes.get(msg.id)?.avatar.showMuzzleFlash(msg.weapon, msg.right);
    const distance = eye.distanceTo(this.camera.position);
    const loudness = Math.max(0, 1 - distance / (sniper ? 105 : HEARING_RANGE));
    if (heavy) this.sfx.heavyShot(sniper, loudness);
    else this.sfx.fireWeapon(msg.weapon,loudness*.8);
  }

  onHealed({ id, hp, armor }) {
    const player = this.playerById(id);
    if (!player?.alive) return;
    player.hp = hp;
    if (armor !== undefined) player.armor = armor;
    if (id === this.me.id) {
      this.hud.setHealth(hp, this.rules.maxHealth);
      this.hud.setArmor(player.armor ?? 0, this.loadout.config?.armor ?? 0);
    } else player.avatar.setHealth(hp / this.rules.maxHealth);
  }

  onDamaged(msg) {
    // Il proiettile che ha colpito sparisce per tutti nello stesso momento.
    const impact = this.projectiles.removeShot(msg.by, msg.shot, msg.pellet);

    if (msg.id === this.me.id) {
      this.me.hp = msg.hp;
      if (msg.armor !== undefined) this.me.armor = msg.armor;
      this.hud.setArmor(this.me.armor ?? 0, this.loadout.config?.armor ?? 0);
      this.hud.setHealth(msg.hp, this.rules.maxHealth);
      this.hud.flashDamage();
      this.sfx.hurt();
      if (typeof msg.fromAngle === 'number') {
        this.hud.damageFrom(wrapAngle(msg.fromAngle + this.player.yaw));
      } else {
        const attacker = this.remotes.get(msg.by);
        if (attacker && attacker.avatar.root.parent) {
          const p = this.player.position;
          const ap = attacker.avatar.root.position;
          const bearing = Math.atan2(ap.x - p.x, -(ap.z - p.z));
          this.hud.damageFrom(wrapAngle(bearing + this.player.yaw));
        }
      }
    } else {
      const victim = this.remotes.get(msg.id);
      if (victim) {
        victim.hp = msg.hp;
        if (msg.armor !== undefined) victim.armor = msg.armor;
        victim.avatar.setHealth(msg.hp / this.rules.maxHealth);
        victim.avatar.flash();
        if (victim.avatar.root.parent) {
          const vp = victim.avatar.root.position;
          const at = impact || eye.set(vp.x, vp.y + (msg.head ? 1.65 : 1.1), vp.z);
          this.effects.burst(at, 0xff4d4d, 10, 4);
        }
      }
    }

    if (msg.by === this.me.id) {
      this.hud.hitMarker(msg.head);
      this.sfx.hit(msg.head);
      if (msg.head) this.hud.centerMessage('Colpo in testa!', true);
    }
  }

  onDied(msg) {
    const victim = this.playerById(msg.id);
    const killer = this.playerById(msg.by);
    const sessionKills = msg.by === this.me.id && msg.id !== this.me.id ? Math.max(0, msg.kills - this.me.kills) : 0;
    const sessionDeaths = msg.id === this.me.id ? Math.max(0, msg.deaths - this.me.deaths) : 0;
    this.menu.progress.record(sessionKills, sessionDeaths);
    if (victim) victim.deaths = msg.deaths;
    if (killer) killer.kills = msg.kills;
    const killerName = killer ? killer.name : 'qualcuno';
    const iKilled = msg.by === this.me.id;
    const iDied = msg.id === this.me.id;
    this.hud.addKill(killerName, victim ? victim.name : '?', msg.head, iKilled, iDied);

    if (iDied) {
      this.loadout.onDeath();
      this.me.alive = false;
      this.me.hp = 0;
      this.me.armor = 0;
      this.hud.setArmor(0, this.loadout.config?.armor ?? 0);
      this.player.alive = false;
      this.input.firing = false;
      this.respawnAt = performance.now() + msg.respawnIn;
      this.hud.setHealth(0, this.rules.maxHealth);
      this.hud.showDeath(killerName);
      this.sfx.death();
    } else {
      this.remotes.kill(msg.id);
      if (iKilled && victim) {
        this.hud.centerMessage(`Hai eliminato ${victim.name}`);
        this.sfx.kill();
      }
    }
    this.refreshScores();
  }

  // Un proprio proiettile ha raggiunto un avversario: lo si segnala a chi tiene i conti.
  onLocalHit(target, head, shot, position, weapon, pellet) {
    this.effects.burst(position, 0xfff0a0, 4, 2, 0.05);
    if (this.mode === 'online') this.net.hit(shot, target.id, head, pellet);
    else this.offline.hit(target, head, shot, weapon, pellet);
  }

  scoreRows() {
    const rows = [{ ...this.me, me: true }];
    for (const player of this.remotes.values()) rows.push({ ...player, me: false });
    return rows.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.id - b.id);
  }

  refreshScores() {
    this.hud.setScore(this.me.kills, this.me.deaths);
    if (this.hud.scoreboardVisible) this.hud.setScoreboard(this.scoreRows());
  }

  updateNetInfo() {
    this.hud.setNet(this.mode === 'online' ? this.net.ping : null, this.remotes.size + 1);
  }

  // ---------------------------------------------------------------- ciclo di gioco

  setQuality(value, save = true) {
    this.quality = ['auto','sharp','eco'].includes(value) ? value : 'auto';
    this.maxDpr = Math.max(.7, Math.min(window.devicePixelRatio || 1,
      this.input.touch ? 1.5 : CONFIG.MAX_PIXEL_RATIO));
    this.dpr = this.quality === 'eco' ? Math.min(.88,this.maxDpr) : this.maxDpr;
    this.renderer.setPixelRatio(this.dpr);
    this.frameSum = this.frameCount = 0;
    this.nextTune = 0;
    if (save) storage.set('quality', this.quality);
  }

  tuneResolution(ms, now) {
    if (this.quality !== 'auto' || this.mode === 'menu' ||
        document.hidden || ms <= 0 || ms > 200) {
      this.frameSum = this.frameCount = 0;
      return;
    }
    this.frameSum += ms;
    this.frameCount++;
    if (this.frameSum < 1400) return;
    const average = this.frameSum / this.frameCount;
    this.frameSum = this.frameCount = 0;
    if (now < this.nextTune) return;
    const step = average > 22 ? -.15 : average < 17.4 ? .10 : 0;
    const next = clamp(this.dpr + step, Math.min(.78,this.maxDpr), this.maxDpr);
    if (Math.abs(next-this.dpr) < .025) return;
    this.renderer.setPixelRatio(this.dpr = next);
    this.nextTune = now + (step > 0 ? 6000 : 2500);
  }

  frame(now) {
    requestAnimationFrame(this.tick);
    const ms = Math.max(0, now-this.lastFrame);
    this.lastFrame = now;
    this.tuneResolution(ms,now);
    this.update(Math.min(.1,ms/1000), now);
    this.render();
  }

  update(dt, now) {
    const look = this.input.consumeLook();
    const jumpPressed = this.input.jumpPressed;
    this.input.jumpPressed = false;

    if (this.mode === 'menu') {
      // Dietro al menu la telecamera gira lentamente attorno all'arena.
      this.menuAngle += dt * 0.07;
      this.camera.position.set(Math.cos(this.menuAngle) * 44, 17, Math.sin(this.menuAngle) * 44);
      this.camera.lookAt(0, 2, 0);
    } else {
      this.updatePhone(now, dt);
      const active = this.canAct();
      const shield = this.isShielding(now);
      if (active) this.player.look(look.x, look.y);
      const coinPhase = this.me.alive && !this.reconnecting ? this.loadout.phase(now) : 0;
      const dih = Boolean(this.loadout.config?.drinkMs);
      const drunk = dih && coinPhase < 0;
      const drink = dih && coinPhase > 0 ? 1 - coinPhase / this.loadout.config.drinkMs : -1;
      if (this.mode === 'offline' && this.wasDrinking && drunk) {
        this.throwBottle(this.player.position, this.player.yaw);
        this.bottleThrowUntil = now + 240;
        this.dihImpact();
      }
      this.wasDrinking = drink >= 0;
      const speedBuff = coinPhase < 0 ? this.loadout.config.speedMult ?? 1 : 1;
      if (!shield && !this.localRagdoll && !this.phone.chargeUntil && !this.phone.disarmUntil) {
        this.player.update(dt, active ? this.input.move : IDLE, active && this.input.jump,
          active && this.input.sprint, active && this.input.descend, speedBuff, active && jumpPressed);
      }
      if (active && !shield && !this.player.adminMods.fly) {
        const p = this.player;
        const hard = p.position.y > .45 || Math.abs(p.position.x) < 2 ||
          Math.abs(p.position.z) < 2 || Math.max(Math.abs(p.position.x),Math.abs(p.position.z)) < 9;
        if (p.onGround && this.groundLastFrame === false) {
          this.sfx.footstep(hard,true);
          this.stepDistance = 0;
        } else if (p.onGround && p.speed > 1) {
          this.stepDistance = (this.stepDistance || 0) + p.speed*dt;
          const stride = p.speed > 8 ? 2.65 : 2.25;
          if (this.stepDistance >= stride) {
            this.stepDistance %= stride;
            this.sfx.footstep(hard);
          }
        } else this.stepDistance = 0;
      }
      this.groundLastFrame = this.player.onGround;
      const spraying = active && !shield && drink < 0 && this.input.firing &&
        this.weapon.spec.id === 'flame' && this.weapon.ammo > 0;
      if (spraying) {
        this.player.eyePosition(eye);
        this.player.aimDirection(aim);
        this.flames.refresh(this.me.id, eye, aim, this.weapon.spec, now + 70);
      } else this.flames.stop(this.me.id);
      if (active && !shield && drink < 0) {
        if (this.input.firing) this.fire(now);
        const rightTrigger = this.input.touch ? this.input.firing : this.input.held('aim');
        if (this.weapon.spec.dual && rightTrigger) this.fire(now, true);
      }

      if (this.mode === 'offline') this.offline.update(dt);
      this.remotes.update(dt, now, this.rules.mesh?.melee.lockMs);
      const sandy = coinPhase < 0 && Boolean(this.trailAvatar);
      if (sandy && !this.sandySound) this.sfx.sandevistan();
      this.sandySound = sandy;
      this.updateCoinEffects(sandy || dih || this.loadout.config?.smokeSight ? 0 : coinPhase, now);
      this.updateTrails(sandy, dt, now);
      this.dioEffects.update(dt, now, this.remotes, this.offlineImpact);
      this.flashVeil.style.opacity = this.flashUntil > now
        ? Math.min(0.97, this.flashStrength * Math.pow((this.flashUntil - now) / this.flashFade, 0.52)) : 0;
      this.projectiles.update(dt, this.remotes, this.onLocalHit);
      this.player.updateCamera(dt);
      this.updateRagdollView(now);
      this.updateShieldView(shield, now);
      this.updateAimView(drunk, active, now, dt);
      this.updateBottles(now);
      this.reflectedShots.update(now);
      this.weapon.update(dt, {
        speed: shield ? 0 : this.player.speed,
        now, shield, aiming: this.isAiming(active), drunk, drink, toss: Math.max(0, (this.bottleThrowUntil - now) / 240),
        onGround: this.player.onGround,
        lookX: active ? look.x : 0,
        lookY: active ? look.y : 0,
      });

      this.sendState(now);
      this.updateRespawn(now);
      this.hud.updateCounts(this.weapon);
      this.hudClock += dt;
      if (this.hudClock > 0.5) {
        this.hudClock = 0;
        this.updateNetInfo();
      }
    }

    this.effects.update(dt);
    this.flames.update(dt, now);
    this.world.update(dt, this.camera.position);
  }

  blind({ duration, strength }) {
    this.flashFade = duration;
    this.flashUntil = performance.now() + duration;
    this.flashStrength = strength;
  }

  offlineImpact(msg, direct) {
    this.dioEffects.impact(msg, performance.now(), this.player.position);
    if (isSmoke(msg.kind)) return;
    const [x, y, z] = msg.pos;
    const clear = (p, height) => raycastWorld(this.world.colliders, x, Math.max(0.035, y), z,
      p.x - x, p.y + height - Math.max(0.035, y), p.z - z) >= 1 - 1e-7;
    if (msg.kind === 'flash') {
      eye.copy(this.player.position);
      eye.y += 1;
      const distance = eye.distanceTo(aim.fromArray(msg.pos));
      if (distance <= 10 && clear(this.player.position, 1)) {
        const strength = Math.max(0.24, 1 - distance / 13);
        this.blind({ duration: 2000 * strength, strength });
      }
      return;
    }
    for (const target of this.remotes.values()) {
      if (!target.alive || !target.avatar.root.parent) continue;
      const p = target.avatar.root.position;
      const distance = Math.hypot(p.x - x, p.y + 1 - y, p.z - z);
      const damage = direct === target ? 100 : distance <= 1.5 ? 90 : distance <= 3.5 ? 40 : distance <= 5.5 ? 10 : 0;
      if (damage && (target === direct || clear(p, 1))) this.offline.hit(target, false, 0, { damageBody: damage });
    }
  }

  updateTrails(active, dt, now) {
    const local = this.trailAvatar;
    if (local) {
      const { x, y, z } = this.player.position;
      local.setPose(x, y, z, this.player.yaw, this.player.pitch);
      local.setWeaponSlot(this.weapon.slot);
      local.update(dt, this.player.speed);
      this.dioEffects.trail(this.me.id, local, active, now);
    }
    for (const player of this.remotes.values()) {
      if (player.face !== 'compagno1') continue;
      if (!player.alive || !player.avatar.root.parent) this.dioEffects.hideTrail(player.id);
      else this.dioEffects.trail(player.id, player.avatar, player.sandyUntil > now, now);
    }
  }

  updateShieldView(shield, now) {
    const avatar = this.shieldAvatar;
    if (!avatar) return;
    if (!shield) {
      avatar.root.removeFromParent();
      return;
    }
    const { x, y, z } = this.player.position;
    avatar.setPose(x, y, z, this.player.yaw, 0);
    avatar.setMeditation(true, now);
    if (!avatar.root.parent) this.scene.add(avatar.root);
    const distance = 3.9;
    const dx = Math.sin(this.player.yaw) * distance;
    const dz = Math.cos(this.player.yaw) * distance;
    const dy = 1.16;
    this.shieldCamera.set(x, y + 1.4, z);
    const hit = raycastWorld(this.world.colliders, x, y + 1.4, z, dx, dy, dz);
    const offset = Math.min(1, hit - 0.06);
    avatar.root.visible = offset >= 0.29;
    if (!avatar.root.visible) return;
    this.camera.position.set(x + dx * offset, this.shieldCamera.y + dy * offset, z + dz * offset);
    this.shieldCamera.y = y + 0.73;
    this.camera.lookAt(this.shieldCamera);
  }

  updateCoinEffects(phase, now) {
    this.loadout.render(now, this.me.alive && !this.reconnecting);
    const flightMs = this.rules.moneta?.flightMs ?? OFFLINE_RULES.moneta.flightMs;
    this.weapon.animateCoin(phase > 0 ? 1 - phase / flightMs : -1, phase < 0);
    this.coinEffects.updateActor(this.me.id, phase, this.player.position, this.player.yaw, now, flightMs);

    for (const player of this.remotes.values()) {
      const { avatar } = player;
      const visible = player.alive && avatar.root.visible && avatar.root.parent;
      const remotePhase = visible ? this.coinEffects.remotePhase(player.id, now) : 0;
      avatar.setCoinGlow(remotePhase < 0);
      this.coinEffects.updateActor(player.id, remotePhase, avatar.root.position, avatar.root.rotation.y, now, flightMs, avatar);
    }
    this.coinEffects.finishFrame();
  }

  fire(now, right = false) {
    const interval = this.admin.getFireInterval(this.weapon.spec.fireInterval ?? this.rules.fireInterval);
    if (!this.weapon.tryFire(now, interval, right)) return;
    this.player.eyePosition(eye);
    this.player.aimDirection(aim);
    const shot = ++this.shotCounter;
    const magazine = right ? this.weapon.active.right : this.weapon.active;
    magazine.shot = shot;
    const ordnance = this.weapon.spec.ordnance;
    if (ordnance) {
      this.sfx.launch(ordnance);
      if (this.mode === 'online') this.net.shoot(shot, eye, aim, this.player, this.weapon.slot, right);
      else this.dioEffects.fireOffline(ordnance, eye, aim, now);
      this.updateWeaponSlots();
      return;
    }
    const spec = this.weapon.spec;
    if (spec.id === 'flame') {
      this.sfx.flame();
      if (this.mode === 'online') this.net.shoot(shot, eye, aim, this.player, this.weapon.slot);
      else this.offlineFlame(eye.clone(), aim, spec, shot);
      return;
    }
    if (spec.id === 'barrett') {
      this.sfx.heavyShot(true);
      this.projectiles.spawn(eye, aim, {
        owner: this.me.id, shot, local: false, sniper: true,
        speed: spec.speed, life: spec.range / spec.speed, aimed: this.isAiming(true),
      });
      if (this.mode === 'online') this.net.shoot(shot, eye, aim, this.player, this.weapon.slot);
      else this.offlineSniper(shot, spec);
      return;
    }
    const last = right ? this.lastRightShot : this.lastSpreadShot;
    const bloom = last?.slot === this.weapon.slot ? shotBloom(spec.fireInterval, now - last.time) : 0;
    if (spec.spread) this[right ? 'lastRightShot' : 'lastSpreadShot'] = { slot: this.weapon.slot, time: now };
    const drunk = this.loadout.config?.drinkMs && this.loadout.phase(now) < 0;
    const view = this.net.view(this.player);
    const rays = spec.spread ? shotRays(view[3], view[4], shot, spec, drunk, bloom) : [aim.toArray()];
    for (const [pellet, ray] of rays.entries()) {
      this.projectiles.spawn(eye, aim.fromArray(ray), {
        owner: this.me.id, shot, pellet, local: true, weapon: spec, aimed: this.isAiming(true), hand: spec.dual ? right : undefined,
        speed: this.rules.projectileSpeed,
        life: spec.range ? spec.range / this.rules.projectileSpeed : this.rules.projectileLife,
      });
    }
    if (this.mode === 'online') {
      this.net.shoot(shot, eye, aim, this.player, this.weapon.slot, right);
      this.nextSendAt = now + 1000 / CONFIG.SEND_RATE;
    }
    if (spec.id === 'deagle') this.sfx.heavyShot(false);
    else this.sfx.fireWeapon(spec.id);
  }

  offlineFlame(origin, direction, spec, shot) {
    for (const target of this.remotes.values()) {
      if (!target.alive) continue;
      const p = target.avatar.root.position;
      const delta = p.clone().sub(origin);
      delta.y += 1.16;
      const along = delta.dot(direction);
      if (along <= 0 || along > spec.range ||
          raycastWorld(this.world.colliders, origin.x, origin.y, origin.z, delta.x, delta.y, delta.z) < 1 ||
          delta.addScaledVector(direction, -along).length() > spec.flameBaseRadius + along * spec.flameSpread) continue;
      this.offline.hit(target, false, shot, spec);
    }
  }

  isAiming(active) {
    return active && !this.isDrinking() && ['dih-ar', 'barrett'].includes(this.weapon.spec.id) && (this.input.touchAim || this.input.held('aim'));
  }

  resetDihEffects() {
    this.flames.clear();
    this.wasDrinking = false;
    this.bottleThrowUntil = 0;
    this.localRagdoll = null;
    this.phone = {};
    this.phoneHold = null;
    this.weapon.updatePhone(null, 0);
    $('ble-disarm').classList.add('hidden');
    $('hud').classList.remove('ble-notice');
    this.weapon.ads = 0;
    this.lastSpreadShot = null;
    this.lastRightShot = null;
    this.dodgeUntil = 0;
    for (const { mesh } of this.bottles) mesh.removeFromParent();
    this.bottles.length = 0;
    this.updateAimView(false, false, performance.now());
    $('dih-impact').classList.remove('show');
  }

  dihImpact() {
    this.hud.pulse($('dih-impact'), 'show', 420);
    this.sfx.noise({ frequency: 950, duration: .18, volume: .2 });
  }

  throwBottle(position, yaw) {
    const mesh = makeBottle();
    const forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const origin = position.clone().addScaledVector(forward, .45);
    origin.y += 1.55;
    mesh.position.copy(origin);
    this.scene.add(mesh);
    this.bottles.push({ mesh, origin, forward, start: performance.now() });
  }

  updateBottles(now) {
    for (let i = this.bottles.length - 1; i >= 0; i--) {
      const { mesh, origin, forward, start } = this.bottles[i];
      const t = (now - start) / 1000;
      const x = origin.x + forward.x * 13 * t;
      const y = origin.y + 8.8 * t - 7.5 * t * t;
      const z = origin.z + forward.z * 13 * t;
      const p = mesh.position;
      const hit = raycastWorld(this.world.colliders, p.x, p.y, p.z, x - p.x, y - p.y, z - p.z);
      const step = Math.min(1, hit);
      p.set(p.x + (x - p.x) * step, p.y + (y - p.y) * step, p.z + (z - p.z) * step);
      mesh.rotation.set(21 * t, 6 * t, 11 * t);
      if (hit > 1 && p.y > 0 && t < 1.6) continue;
      this.effects.burst(mesh.position, 0x73ad63, 8, 2.8, .045);
      mesh.removeFromParent();
      this.bottles.splice(i, 1);
    }
  }

  updateAimView(drunk, active, now, dt = 1/60) {
    const aiming = this.isAiming(active) && this.weapon.ads > .72 && !this.weapon.reloading;
    $('hud').classList.toggle('dih-ads', aiming);
    $('dih-nausea').classList.toggle('show', drunk);
    const t = now / 1000;
    const motion = drunk ? Math.min(1, this.player.speed / 5) : 0;
    $('crosshair').style.transform = motion
      ? `translate(${Math.sin(t * 9) * 24 * motion}px, ${Math.cos(t * 12) * 17 * motion}px)` : '';
    if (drunk) {
      const dodge = Math.sin(Math.PI * Math.max(0, (this.dodgeUntil - now) / 230));
      this.camera.rotation.z += Math.sin(t * 3.4) * .21 + Math.sin(t * 5.8) * .045 + dodge * (this.dodgeSide ?? 0) * .14;
      this.camera.rotation.x += Math.sin(t * 2.1) * .09;
      this.camera.rotation.y += Math.cos(t * 2.7) * .06;
      this.camera.position.y -= dodge * (this.dodgeDuck ? .38 : .12);
    }
    const sniper = this.weapon.spec.id === 'barrett';
    const scope = sniper && this.isAiming(active) && this.weapon.ads > .48 && !this.weapon.reloading;
    $('hud').classList.toggle('scoped', scope);
    this.sniperScoped = scope;
    if (sniper && this.me.alive) this.camera.rotation.x += this.weapon.kick * .057;
    else if (this.weapon.spec.id === 'deagle' && this.me.alive) this.camera.rotation.x += this.weapon.kick * .035;
    const zoom = sniper ? (CONFIG.FOV - 22) * this.weapon.ads : 0;
    const fov = CONFIG.FOV - zoom - (this.weapon.spec.id === 'dih-ar' ? this.weapon.ads * 10 : 0) + (drunk ? Math.sin(t * 4.1) * 9 : 0);
    const sprint = active && !this.player.reduceMotion && !drunk && !this.weapon.ads
      ? clamp((this.player.speed-CONFIG.WALK_SPEED)/3,0,1)*3.4 : 0;
    const goal = fov+sprint;
    const next = active ? damp(this.camera.fov,goal,15,dt) : goal;
    const gap = active && !aiming ? Math.round(clamp(
      this.player.speed*.30 + Math.min(6,this.weapon.kick*2.3) + (this.player.onGround ? 0 : 2),0,10)) : 0;
    if (this.lastGap !== gap) {
      this.hud.root.style.setProperty('--aim-gap',gap+'px');
      this.lastGap = gap;
    }
    if (Math.abs(this.camera.fov-next) > .003 || (!active && this.camera.fov !== goal)) {
      this.camera.fov = next;
      this.camera.updateProjectionMatrix();
    }
  }

  sendState(now) {
    if (this.mode !== 'online' || this.reconnecting || !this.me.alive || this.localRagdoll || this.phone.chargeUntil || this.phone.disarmUntil || now < this.nextSendAt) return;
    this.nextSendAt = now + 1000 / CONFIG.SEND_RATE;
    this.net.state(this.player);
  }

  // Da eliminati: conto alla rovescia, poi richiesta di rientro in campo.
  updateRespawn(now) {
    if (this.me.alive || this.respawnAt === 0 || this.reconnecting) return;
    this.hud.setDeathTimer(Math.max(0, Math.ceil((this.respawnAt - now) / 1000)));
    if (now < this.respawnAt) return;
    this.respawnAt = 0;
    this.requestSpawn();
  }

  updateRagdollView(now) {
    const doll = this.localRagdoll;
    if (!doll) return;
    const t = Math.min(1, (now - doll.start) / doll.duration);
    if (t >= 1) {
      this.localRagdoll = null;
      return;
    }
    const travel = doll.flight ? Math.min(1, (now - doll.start) / doll.flight) : t;
    const slide = (1 - travel) ** 2;
    this.camera.position.x += (doll.from[0] - doll.anchor[0]) * slide;
    this.camera.position.z += (doll.from[2] - doll.anchor[2]) * slide;
    this.camera.position.y += Math.sin(travel * Math.PI) * .65 - (doll.flight && !doll.full ? .85 * travel : 0);
    this.camera.rotation.z += (doll.flight ? travel : Math.sin(t * Math.PI)) * .85;
  }

  offlineSniper(shotId, weapon) {
    const shot = { ox: eye.x, oy: eye.y, oz: eye.z, dx: aim.x, dy: aim.y, dz: aim.z,
      weapon, grazed: new Set() };
    const targets = [...this.remotes.values()].map(player => ({
      id: player.id, player, alive: player.alive, x: player.avatar.root.position.x, y: player.avatar.root.position.y, z: player.avatar.root.position.z,
    }));
    const { contacts } = sniperContacts(shot, targets, this.world.colliders, 0, weapon.range);
    for (const { target, at, full, head } of contacts) {
      this.offline.later(at / weapon.speed * 1000, () => {
        if (!target.player.alive) return;
        const from = [target.x, target.y, target.z];
        const distance = full ? 5.8 : 3.8;
        const wall = raycastWorld(this.world.colliders, target.x, target.y + 1, target.z, shot.dx * distance, 0, shot.dz * distance);
        const step = distance * Math.min(1, Math.max(0, wall - .15));
        const anchor = [target.x + shot.dx * step, target.y, target.z + shot.dz * step];
        this.onRagdoll({ id: target.id, from, anchor, duration: full ? 850 : 610, full, direction: [shot.dx, shot.dz], by: this.me.id, shot: shotId });
        if (full) this.offline.hit(target.player, head, shotId, { damageBody: 200, damageHead: 200 });
      });
      if (full) break;
    }
  }

  puffMeshes() {
    if (!this.me.alive || !this.loadout.config?.smokeSight || this.loadout.phase(performance.now()) >= 0) return [];
    this.player.eyePosition(eye);
    const meshes = [];
    for (const target of this.remotes.values()) {
      const { avatar } = target;
      if (!target.alive || !avatar.root.parent || !avatar.root.visible) continue;
      const p = avatar.root.position;
      const now = performance.now();
      const hasSight = this.mode === 'online' ? target.puffUntil > now : [1.16, 1.73].some(height => {
        const point = [p.x, p.y + height, p.z];
        return this.dioEffects.scenes.some(cloud => crossesSmoke(eye.toArray(), point, cloud.position.toArray(),
          now - cloud.start, cloud.kind)) &&
          raycastWorld(this.world.colliders, eye.x, eye.y, eye.z, p.x - eye.x, point[1] - eye.y, p.z - eye.z) >= 1;
      });
      if (!hasSight) continue;
      avatar.body.traverse(mesh => {
        if (!mesh.isMesh || !mesh.visible) return;
        meshes.push([mesh, mesh.material, mesh.renderOrder]);
        mesh.material = this.puffMaterial;
        mesh.renderOrder = 20;
      });
    }
    return meshes;
  }

  render() {
    this.renderer.clear();
    const puff = this.mode === 'menu' ? [] : this.puffMeshes();
    this.renderer.render(this.scene, this.camera);
    for (const [mesh, material, order] of puff) {
      mesh.material = material;
      mesh.renderOrder = order;
    }
    if (this.mode !== 'menu' && this.me.alive && !this.sniperScoped && !this.localRagdoll) {
      this.renderer.clearDepth();
      if (this.phone.chargeUntil || this.phone.disarmUntil) this.weapon.rig.visible = false;
      this.renderer.render(this.weapon.scene, this.weapon.camera);
    }
    if (this.mode === 'menu') this.menu.selector.render(performance.now());
    this.admin.renderEsp();
  }
}

try {
  new Game();
} catch (error) {
  console.error(error);
  $('fatal-text').textContent =
    'Questo browser non riesce ad avviare la grafica 3D (WebGL 2). Aggiornalo oppure prova con un altro dispositivo.';
  $('fatal').classList.remove('hidden');
  $('menu').classList.add('hidden');
}
