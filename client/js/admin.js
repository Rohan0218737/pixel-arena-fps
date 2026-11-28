// Pannello Admin Stealth: completamente invisibile ai giocatori normali e protetto
// da autenticazione crittografica lato server + token univoco di sessione.
// Attivazione segreta (nessun tasto F7/F8):
//   - 5 click / tap rapidi sulla barra stato (o sul logo) nel menu oppure sul riquadro ping in partita

import * as THREE from 'three';
import { $, clamp } from './utils.js';

const KICK_PRESETS = [
  'cazzo cheatti madarchut',
  "Espulso dall'Admin",
  'Troppo scarso bro',
  'Fuori dai coglioni',
];

const projVec = new THREE.Vector3();

export class AdminPanel {
  constructor(game) {
    this.game = game;
    this.token = null;
    this.authenticated = false;
    this.panelOpen = false;
    this.promptOpen = false;
    this.activeTab = 'powers';
    this.selectedTargetId = null;
    this.stylesInjected = false;

    this.mods = {
      fly: false,
      speedMult: 1,
      superJump: false,
      godMode: false,
      infiniteAmmo: false,
      rapidFire: false,
      oneShot: false,
      adminEsp: false,
    };

    this.tapTimes = [];
    this.espCanvas = null;
    this.espCtx = null;
    this.toggleBtn = null;
    this.panelEl = null;
    this.promptEl = null;

    this.bindSecretTriggers();
  }

  get isOpen() {
    return this.panelOpen || this.promptOpen;
  }

  // Trigger completamente nascosto: SOLO 5 click/tap rapidi (nessun tasto F7/F8)
  bindSecretTriggers() {
    window.addEventListener('keydown', (event) => {
      if (event.code === 'Escape' && this.isOpen) {
        event.preventDefault();
        this.closeAll();
      }
    });

    const registerTap = () => {
      const now = performance.now();
      this.tapTimes.push(now);
      while (this.tapTimes.length > 0 && now - this.tapTimes[0] > 2500) {
        this.tapTimes.shift();
      }
      if (this.tapTimes.length >= 5) {
        this.tapTimes.length = 0;
        this.triggerAccess();
      }
    };

    const attachSecretZone = (el) => {
      if (!el) return;
      el.style.pointerEvents = 'auto';
      el.style.userSelect = 'none';
      el.style.webkitUserSelect = 'none';
      el.addEventListener('click', registerTap);
    };

    attachSecretZone($('server-status'));
    attachSecretZone(document.querySelector('#menu .logo'));
    attachSecretZone($('net-info'));
  }

  triggerAccess() {
    if (this.authenticated) {
      this.togglePanel();
    } else {
      this.openPasswordPrompt();
    }
  }

  onSessionStarted(adminToken) {
    if (adminToken && typeof adminToken === 'string') {
      this.token = adminToken;
      this.authenticated = true;
    } else {
      this.token = null;
      this.authenticated = false;
      this.panelOpen = false;
      if (this.panelEl) this.panelEl.classList.add('hidden');
      if (this.toggleBtn) this.toggleBtn.classList.add('hidden');
    }
    if (this.authenticated) {
      this.ensureAdminUI();
      this.toggleBtn.classList.remove('hidden');
      this.applyLocalMods();
      this.syncModsToServer();
    }
  }

  onSessionEnded() {
    this.panelOpen = false;
    if (this.panelEl) this.panelEl.classList.add('hidden');
    if (this.toggleBtn) this.toggleBtn.classList.add('hidden');
    if (this.espCanvas) this.espCanvas.classList.add('hidden');
  }

  injectStyles() {
    if (this.stylesInjected) return;
    this.stylesInjected = true;
    const style = document.createElement('style');
    style.textContent = `
      .adm-overlay {
        position: fixed; inset: 0; z-index: 95;
        display: flex; align-items: center; justify-content: center;
        padding: 12px;
        background: rgba(5, 8, 15, 0.78);
        backdrop-filter: blur(4px);
        font-family: var(--mono);
      }
      .adm-overlay.hidden, .adm-pill.hidden, #adm-esp.hidden { display: none !important; }
      .adm-card {
        width: min(520px, 100%);
        max-height: 90vh;
        overflow-y: auto;
        padding: 16px;
        background: #0d1320;
        border: 2px solid #ffd23f;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.85), inset 0 0 0 1px rgba(255, 210, 63, 0.2);
        color: #f3f6fb;
      }
      .adm-head {
        display: flex; align-items: center; justify-content: space-between;
        margin-bottom: 12px; padding-bottom: 8px;
        border-bottom: 1px solid rgba(255, 210, 63, 0.25);
      }
      .adm-head h3 {
        margin: 0; font-size: 16px; letter-spacing: 2px;
        text-transform: uppercase; color: #ffd23f;
      }
      .adm-close {
        padding: 5px 10px; font: 900 13px var(--mono);
        color: #fff; background: #263147; border: 1px solid #05080d; cursor: pointer;
      }
      .adm-tabs {
        display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 12px;
      }
      .adm-tab {
        padding: 8px 6px; font: 900 11px var(--mono); text-transform: uppercase;
        color: #a9b4c7; background: #151e30; border: 1px solid #263147; cursor: pointer;
      }
      .adm-tab.active {
        color: #1a1300; background: #ffd23f; border-color: #ffd23f;
      }
      .adm-grid {
        display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px;
      }
      @media (max-width: 460px) {
        .adm-grid { grid-template-columns: 1fr; }
      }
      .adm-toggle {
        display: flex; align-items: center; justify-content: space-between;
        padding: 10px 12px; font: 700 12px var(--mono);
        color: #f3f6fb; background: #151e30; border: 1px solid #263147; cursor: pointer;
        text-align: left;
      }
      .adm-toggle.on {
        border-color: #62e36b; background: rgba(98, 227, 107, 0.14);
      }
      .adm-badge {
        padding: 2px 6px; font-size: 10px; font-weight: 900;
        background: #263147; color: #a9b4c7;
      }
      .adm-toggle.on .adm-badge {
        background: #62e36b; color: #081409;
      }
      .adm-box {
        margin-top: 10px; padding: 10px; background: #111827; border: 1px solid #263147;
      }
      .adm-label {
        display: flex; justify-content: space-between; margin-bottom: 6px;
        font-size: 11px; text-transform: uppercase; color: #a9b4c7;
      }
      .adm-input {
        width: 100%; padding: 9px 10px; font: 700 14px var(--mono);
        color: #fff; background: #080c14; border: 1px solid #35435e;
        outline: none; user-select: text; -webkit-user-select: text;
      }
      .adm-input:focus { border-color: #ffd23f; }
      .adm-presets {
        display: flex; flex-wrap: wrap; gap: 5px; margin-top: 7px;
      }
      .adm-chip {
        padding: 4px 8px; font: 700 11px var(--mono);
        color: #ffd23f; background: #1a2336; border: 1px solid #35435e; cursor: pointer;
      }
      .adm-btn {
        width: 100%; padding: 10px 12px; margin-top: 8px;
        font: 900 12px var(--mono); letter-spacing: 1px; text-transform: uppercase;
        color: #fff; background: #263147; border: 1px solid #05080d; cursor: pointer;
      }
      .adm-btn.gold { color: #1a1300; background: #ffd23f; }
      .adm-btn.red { background: #b82921; }
      .adm-player-row {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        padding: 7px 8px; margin-bottom: 6px;
        background: #151e30; border: 1px solid #263147; font-size: 12px;
      }
      .adm-player-row.selected { border-color: #ff5a4d; background: rgba(255, 90, 77, 0.14); }
      .adm-mini-btns { display: flex; gap: 4px; flex-wrap: wrap; }
      .adm-mini {
        padding: 4px 7px; font: 700 10px var(--mono);
        color: #fff; background: #263147; border: 1px solid #05080d; cursor: pointer;
      }
      .adm-mini.kick { background: #9e231c; }
      .adm-pill {
        position: fixed; left: 12px; top: 52px; z-index: 35;
        padding: 5px 10px; font: 900 11px var(--mono); letter-spacing: 1px;
        color: #1a1300; background: #ffd23f; border: 2px solid #05080d;
        box-shadow: 0 3px 0 #05080d; cursor: pointer; pointer-events: auto;
      }
      body.touch .adm-pill { left: auto; right: 118px; top: 56px; padding: 11px 10px; font-size: 12px; }
      #adm-esp {
        position: fixed; inset: 0; z-index: 9; pointer-events: none;
      }
    `;
    document.head.appendChild(style);
  }

  openPasswordPrompt() {
    this.injectStyles();
    if (document.pointerLockElement) document.exitPointerLock();
    this.game.input.release();
    this.promptOpen = true;

    if (!this.promptEl) {
      const wrap = document.createElement('div');
      wrap.className = 'adm-overlay';
      wrap.innerHTML = `
        <div class="adm-card" style="width:min(360px,100%);text-align:center;">
          <div class="adm-head">
            <h3>Accesso Riservato</h3>
            <button type="button" class="adm-close" id="adm-prompt-close">X</button>
          </div>
          <p style="font-size:12px;color:#a9b4c7;margin:0 0 10px;">Inserisci la password Admin per sbloccare il menu.</p>
          <input id="adm-pass-input" class="adm-input" type="password" autocomplete="off" placeholder="Password Admin...">
          <p id="adm-pass-err" style="font-size:11px;color:#ff5a4d;margin:8px 0 0;min-height:16px;"></p>
          <button type="button" class="adm-btn gold" id="adm-pass-submit">Entra</button>
        </div>
      `;
      document.body.appendChild(wrap);
      this.promptEl = wrap;

      const input = wrap.querySelector('#adm-pass-input');
      const err = wrap.querySelector('#adm-pass-err');
      const submit = wrap.querySelector('#adm-pass-submit');
      const closeBtn = wrap.querySelector('#adm-prompt-close');

      const tryLogin = async () => {
        const pwd = input.value;
        if (!pwd) return;
        submit.disabled = true;
        err.textContent = 'Verifica sul server...';
        if (!this.game.net.connected) {
          err.textContent = 'Server non connesso: attendi il collegamento.';
          submit.disabled = false;
          return;
        }
        try {
          const res = await this.game.net.adminAuth(pwd);
          if (res && res.ok && res.token) {
            this.token = res.token;
            this.authenticated = true;
            input.value = '';
            err.textContent = '';
            this.closePasswordPrompt();
            this.ensureAdminUI();
            if (this.game.mode !== 'menu') {
              this.toggleBtn.classList.remove('hidden');
            }
            this.openPanel();
          } else {
            err.textContent =
              res?.error === 'disabled'
                ? 'Accesso admin disattivato sul server.'
                : res?.error === 'locked'
                  ? 'Troppi tentativi errati.'
                  : `Password errata${res?.remaining ? ` (${res.remaining} tentativi rimasti)` : ''}`;
          }
        } catch {
          err.textContent = 'Server non connesso: attendi il collegamento.';
        } finally {
          submit.disabled = false;
        }
      };

      submit.addEventListener('click', tryLogin);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') tryLogin();
      });
      closeBtn.addEventListener('click', () => this.closePasswordPrompt());
    }

    this.promptEl.classList.remove('hidden');
    setTimeout(() => this.promptEl.querySelector('#adm-pass-input')?.focus(), 40);
  }

  closePasswordPrompt() {
    this.promptOpen = false;
    if (this.promptEl) this.promptEl.classList.add('hidden');
    if (this.game.mode !== 'menu' && !this.game.input.touch && !this.panelOpen) {
      this.game.input.requestLock();
    }
  }

  ensureAdminUI() {
    this.injectStyles();

    if (!this.espCanvas) {
      this.espCanvas = document.createElement('canvas');
      this.espCanvas.id = 'adm-esp';
      this.espCanvas.className = 'hidden';
      document.body.appendChild(this.espCanvas);
      this.espCtx = this.espCanvas.getContext('2d');
    }

    if (!this.toggleBtn) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'adm-pill hidden';
      btn.textContent = 'ADMIN';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.togglePanel();
      });
      document.body.appendChild(btn);
      this.toggleBtn = btn;
    }

    if (!this.panelEl) {
      const overlay = document.createElement('div');
      overlay.className = 'adm-overlay hidden';
      overlay.innerHTML = `
        <div class="adm-card">
          <div class="adm-head">
            <h3>Admin Menu · Rohan</h3>
            <button type="button" class="adm-close" id="adm-panel-close">CHIUDI</button>
          </div>

          <div class="adm-tabs">
            <button type="button" class="adm-tab active" data-tab="powers">Poteri</button>
            <button type="button" class="adm-tab" data-tab="players">Giocatori & Kick</button>
            <button type="button" class="adm-tab" data-tab="arena">Arena</button>
          </div>

          <div id="adm-body-powers">
            <div class="adm-grid">
              <button type="button" class="adm-toggle" data-mod="fly"><span>Volo Libero</span><span class="adm-badge">OFF</span></button>
              <button type="button" class="adm-toggle" data-mod="superJump"><span>Super Salto</span><span class="adm-badge">OFF</span></button>
              <button type="button" class="adm-toggle" data-mod="godMode"><span>God Mode</span><span class="adm-badge">OFF</span></button>
              <button type="button" class="adm-toggle" data-mod="infiniteAmmo"><span>Munizioni Inf.</span><span class="adm-badge">OFF</span></button>
              <button type="button" class="adm-toggle" data-mod="rapidFire"><span>Fuoco Rapido</span><span class="adm-badge">OFF</span></button>
              <button type="button" class="adm-toggle" data-mod="oneShot"><span>One-Shot Kill</span><span class="adm-badge">OFF</span></button>
              <button type="button" class="adm-toggle" data-mod="adminEsp"><span>Admin ESP</span><span class="adm-badge">OFF</span></button>
            </div>

            <div class="adm-box">
              <div class="adm-label">
                <span>Velocità Corsa</span>
                <b id="adm-speed-val" style="color:#ffd23f;">1.0x</b>
              </div>
              <input id="adm-speed-slider" type="range" min="1" max="8" step="0.5" value="1" style="width:100%;accent-color:#ffd23f;">
              <div class="adm-presets">
                <button type="button" class="adm-chip" data-speed="1">1x Normale</button>
                <button type="button" class="adm-chip" data-speed="2">2x Veloce</button>
                <button type="button" class="adm-chip" data-speed="4">4x Flash</button>
                <button type="button" class="adm-chip" data-speed="8">8x Fulmine</button>
              </div>
            </div>
            <p style="font-size:11px;color:#a9b4c7;margin:8px 0 0;">
              Volo: usa <b>Salta (&#9650;)</b> per salire, guarda in alto/basso + muovi per volare in 3D (PC: <b>C</b> scendi).
            </p>
          </div>

          <div id="adm-body-players" class="hidden">
            <div id="adm-player-list" style="max-height:165px;overflow-y:auto;margin-bottom:8px;"></div>

            <div class="adm-box">
              <div class="adm-label">
                <span>Kick Personalizzato</span>
                <b id="adm-target-label" style="color:#ff5a4d;">Nessuno selezionato</b>
              </div>
              <input id="adm-kick-reason" class="adm-input" type="text" maxlength="140" value="Espulso dall'Admin" placeholder="Scrivi la frase di kick...">
              <div class="adm-presets" id="adm-kick-presets"></div>
              <div class="adm-label" style="margin-top:8px;">
                <span>Durata blocco rientro</span>
                <select id="adm-kick-cd" style="background:#080c14;color:#ffd23f;border:1px solid #35435e;font:700 12px var(--mono);padding:3px 6px;">
                  <option value="5">5 secondi</option>
                  <option value="30">30 secondi</option>
                  <option value="60">1 minuto</option>
                  <option value="300">5 minuti</option>
                  <option value="0">0 sec (subito)</option>
                </select>
              </div>
              <button type="button" class="adm-btn red" id="adm-btn-kick">Espelli Giocatore (Kick)</button>
            </div>
          </div>

          <div id="adm-body-arena" class="hidden">
            <button type="button" class="adm-btn gold" id="adm-btn-heal">Cura Totale (100 HP) + Ricarica</button>
            <button type="button" class="adm-btn red" id="adm-btn-killall">Elimina Tutti i Giocatori (Kill All)</button>

            <div class="adm-box">
              <div class="adm-label"><span>Annuncio a schermo a tutti</span></div>
              <input id="adm-announce-text" class="adm-input" type="text" maxlength="120" placeholder="Messaggio al centro dello schermo...">
              <button type="button" class="adm-btn gold" id="adm-btn-announce">Invia Annuncio Globale</button>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
      this.panelEl = overlay;

      overlay.querySelector('#adm-panel-close').addEventListener('click', () => this.closePanel());
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) this.closePanel();
      });

      // Tabs
      for (const tabBtn of overlay.querySelectorAll('.adm-tab')) {
        tabBtn.addEventListener('click', () => {
          this.activeTab = tabBtn.dataset.tab;
          for (const b of overlay.querySelectorAll('.adm-tab')) {
            b.classList.toggle('active', b === tabBtn);
          }
          overlay.querySelector('#adm-body-powers').classList.toggle('hidden', this.activeTab !== 'powers');
          overlay.querySelector('#adm-body-players').classList.toggle('hidden', this.activeTab !== 'players');
          overlay.querySelector('#adm-body-arena').classList.toggle('hidden', this.activeTab !== 'arena');
          if (this.activeTab === 'players') this.renderPlayersList();
        });
      }

      // Power toggles
      for (const btn of overlay.querySelectorAll('.adm-toggle')) {
        btn.addEventListener('click', () => {
          const key = btn.dataset.mod;
          this.mods[key] = !this.mods[key];
          this.applyLocalMods();
          this.syncModsToServer();
          this.refreshControlsUI();
        });
      }

      // Speed slider & presets
      const speedSlider = overlay.querySelector('#adm-speed-slider');
      speedSlider.addEventListener('input', () => {
        this.mods.speedMult = Number(speedSlider.value) || 1;
        this.applyLocalMods();
        this.syncModsToServer();
        this.refreshControlsUI();
      });
      for (const chip of overlay.querySelectorAll('[data-speed]')) {
        chip.addEventListener('click', () => {
          this.mods.speedMult = Number(chip.dataset.speed) || 1;
          this.applyLocalMods();
          this.syncModsToServer();
          this.refreshControlsUI();
        });
      }

      // Kick presets
      const kickInput = overlay.querySelector('#adm-kick-reason');
      const presetsWrap = overlay.querySelector('#adm-kick-presets');
      for (const phrase of KICK_PRESETS) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'adm-chip';
        chip.textContent = phrase;
        chip.addEventListener('click', () => {
          kickInput.value = phrase;
        });
        presetsWrap.appendChild(chip);
      }

      overlay.querySelector('#adm-btn-kick').addEventListener('click', async () => {
        if (!this.selectedTargetId) return;
        const reason = kickInput.value.trim() || "Espulso dall'Admin";
        const cooldownSeconds = Number(overlay.querySelector('#adm-kick-cd').value) || 0;
        await this.sendAction('kick', { targetId: this.selectedTargetId, reason, cooldownSeconds });
        this.game.hud.addNotice(`Hai espulso #${this.selectedTargetId}: "${reason}"`);
        this.selectedTargetId = null;
        this.renderPlayersList();
      });

      overlay.querySelector('#adm-btn-heal').addEventListener('click', async () => {
        this.game.weapon.reset();
        if (this.game.mode === 'online') {
          await this.sendAction('heal');
        } else {
          this.game.me.hp = this.game.rules.maxHealth;
          this.game.hud.setHealth(this.game.me.hp, this.game.rules.maxHealth);
        }
        this.game.hud.centerMessage('Cura totale attivata!');
      });

      overlay.querySelector('#adm-btn-killall').addEventListener('click', async () => {
        await this.sendAction('killAll');
      });

      overlay.querySelector('#adm-btn-announce').addEventListener('click', async () => {
        const input = overlay.querySelector('#adm-announce-text');
        const text = input.value.trim();
        if (!text) return;
        await this.sendAction('announce', { text });
        input.value = '';
      });
    }

    this.refreshControlsUI();
  }

  refreshControlsUI() {
    if (!this.panelEl) return;
    for (const btn of this.panelEl.querySelectorAll('.adm-toggle')) {
      const on = Boolean(this.mods[btn.dataset.mod]);
      btn.classList.toggle('on', on);
      btn.querySelector('.adm-badge').textContent = on ? 'ON' : 'OFF';
    }
    const val = this.mods.speedMult;
    this.panelEl.querySelector('#adm-speed-slider').value = String(val);
    this.panelEl.querySelector('#adm-speed-val').textContent = `${val.toFixed(1)}x`;
  }

  applyLocalMods() {
    this.game.player.setAdminMods(this.mods);
    this.game.weapon.infiniteAmmo = this.mods.infiniteAmmo;
    this.game.remotes.setAdminEsp(this.mods.adminEsp);
    if (this.espCanvas) {
      this.espCanvas.classList.toggle('hidden', !this.mods.adminEsp || this.game.mode === 'menu');
    }
  }

  async syncModsToServer() {
    if (!this.authenticated || !this.token || this.game.mode !== 'online') return;
    await this.sendAction('setMods', { mods: this.mods });
  }

  async sendAction(type, payload = {}) {
    if (!this.authenticated || !this.token || this.game.mode !== 'online') return null;
    try {
      return await this.game.net.adminAction(this.token, type, payload);
    } catch {
      return null;
    }
  }

  getFireInterval(defaultInterval) {
    return this.authenticated && this.mods.rapidFire ? 45 : defaultInterval;
  }

  renderPlayersList() {
    if (!this.panelEl) return;
    const listEl = this.panelEl.querySelector('#adm-player-list');
    const targetLabel = this.panelEl.querySelector('#adm-target-label');
    listEl.textContent = '';

    const remotes = Array.from(this.game.remotes.values());
    if (remotes.length === 0) {
      listEl.innerHTML = '<p style="font-size:12px;color:#a9b4c7;margin:6px 0;">Nessun altro giocatore connesso.</p>';
      targetLabel.textContent = 'Nessuno';
      return;
    }

    if (!remotes.some((p) => p.id === this.selectedTargetId)) {
      this.selectedTargetId = remotes[0].id;
    }

    for (const p of remotes) {
      const isSelected = p.id === this.selectedTargetId;
      if (isSelected) targetLabel.textContent = `#${p.id} ${p.name}`;

      const row = document.createElement('div');
      row.className = `adm-player-row${isSelected ? ' selected' : ''}`;

      const info = document.createElement('div');
      info.innerHTML = `<b>#${p.id} ${this.escape(p.name)}</b> <span style="color:#a9b4c7;">(${p.hp} HP · ${p.kills}K/${p.deaths}D)</span>`;
      info.style.cursor = 'pointer';
      info.addEventListener('click', () => {
        this.selectedTargetId = p.id;
        this.renderPlayersList();
      });

      const btns = document.createElement('div');
      btns.className = 'adm-mini-btns';

      const mkBtn = (label, cls, fn) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `adm-mini ${cls}`;
        b.textContent = label;
        b.addEventListener('click', async (e) => {
          e.stopPropagation();
          await fn();
        });
        return b;
      };

      btns.append(
        mkBtn('TP', '', async () => {
          const res = await this.sendAction('tpTo', { targetId: p.id });
          if (res && res.ok) {
            this.game.player.teleport(res.x, res.y, res.z, res.yaw);
            this.closePanel();
          }
        }),
        mkBtn('Porta', '', async () => {
          await this.sendAction('bring', { targetId: p.id });
        }),
        mkBtn('Kill', '', async () => {
          await this.sendAction('kill', { targetId: p.id });
        }),
        mkBtn('Selez.', 'kick', () => {
          this.selectedTargetId = p.id;
          this.renderPlayersList();
        }),
      );

      row.append(info, btns);
      listEl.appendChild(row);
    }
  }

  escape(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  openPanel() {
    if (!this.authenticated) return;
    this.ensureAdminUI();
    if (document.pointerLockElement) document.exitPointerLock();
    this.game.input.release();
    this.panelOpen = true;
    this.panelEl.classList.remove('hidden');
    if (this.activeTab === 'players') this.renderPlayersList();
  }

  closePanel() {
    this.panelOpen = false;
    if (this.panelEl) this.panelEl.classList.add('hidden');
    if (this.game.mode !== 'menu' && !this.game.input.touch && !this.game.reconnecting) {
      this.game.input.requestLock();
    }
  }

  closeAll() {
    this.closePasswordPrompt();
    this.closePanel();
  }

  togglePanel() {
    if (this.panelOpen) this.closePanel();
    else this.openPanel();
  }

  // Disegna i riquadri ESP 2D sullo schermo SOLO quando Admin ESP è attivo
  renderEsp() {
    if (!this.espCanvas || !this.espCtx) return;
    const active = this.authenticated && this.mods.adminEsp && this.game.mode !== 'menu';
    this.espCanvas.classList.toggle('hidden', !active);
    if (!active) return;

    const width = window.innerWidth;
    const height = window.innerHeight;
    if (this.espCanvas.width !== width || this.espCanvas.height !== height) {
      this.espCanvas.width = width;
      this.espCanvas.height = height;
    }

    const ctx = this.espCtx;
    ctx.clearRect(0, 0, width, height);

    const camera = this.game.camera;
    const camPos = camera.position;
    const targets = this.game.remotes.getEspTargets();

    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'center';

    for (const t of targets) {
      projVec.set(t.x, t.y + 1.92, t.z).project(camera);
      if (projVec.z > 1) continue;
      const headX = (projVec.x * 0.5 + 0.5) * width;
      const headY = (-projVec.y * 0.5 + 0.5) * height;

      projVec.set(t.x, t.y, t.z).project(camera);
      const footY = (-projVec.y * 0.5 + 0.5) * height;

      const boxH = Math.max(18, footY - headY);
      const boxW = boxH * 0.52;
      const left = headX - boxW / 2;

      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 2;
      ctx.strokeRect(left, headY, boxW, boxH);

      const dist = Math.round(Math.hypot(t.x - camPos.x, t.z - camPos.z));
      const label = `${t.name} [${t.hp}HP] ${dist}m`;
      ctx.fillStyle = 'rgba(8, 12, 20, 0.78)';
      const tw = ctx.measureText(label).width + 8;
      ctx.fillRect(headX - tw / 2, headY - 18, tw, 15);
      ctx.fillStyle = '#ffd23f';
      ctx.fillText(label, headX, headY - 6);
    }
  }
}
