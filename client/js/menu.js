// Menu iniziale: nome, scelta della faccia, stato del server e ingresso in arena.

import { CONFIG } from './config.js';
import { CharacterSelector } from './character-selector.js';
import { SessionProgress } from './progress.js';
import { $, storage } from './utils.js';

const KICK_COOLDOWN_KEY = 'kickCooldownUntil';

export class Menu {
  constructor({ onPlay, onOffline }) {
    this.root = $('menu');
    this.nameInput = $('player-name');
    this.codeRow = $('code-row');
    this.codeInput = $('access-code');
    this.status = $('server-status');
    this.error = $('menu-error');
    this.playButton = $('btn-play');
    this.offlineButton = $('btn-offline');
    this.online = false;
    this.busy = false;
    this.cooldownUntil = Number(storage.get(KICK_COOLDOWN_KEY)) || 0;
    this.cooldownMessage = 'Attendi prima di rientrare in arena.';
    this.cooldownTimer = null;

    this.progress = new SessionProgress();
    this.selector = new CharacterSelector(this.progress, () => this.refreshButton());
    this.nameInput.value = storage.get('name');

    this.playButton.addEventListener('click', () => {
      if (this.playButton.disabled) return;
      onPlay(this.profile());
    });
    this.offlineButton.addEventListener('click', () => {
      if (this.offlineButton.disabled) return;
      onOffline(this.profile());
    });
    for (const input of [this.nameInput, this.codeInput]) {
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !this.playButton.disabled) this.playButton.click();
      });
    }

    if (this.cooldownRemaining() > 0) {
      this.startKickCooldown(this.cooldownRemaining(), this.cooldownMessage);
    }
  }

  cooldownRemaining() {
    return Math.max(0, this.cooldownUntil - Date.now());
  }

  startKickCooldown(durationMs = 5000, message = 'Attendi prima di rientrare in arena.') {
    this.cooldownMessage = message || 'Attendi prima di rientrare in arena.';
    this.cooldownUntil = Date.now() + Math.max(1000, durationMs);
    storage.set(KICK_COOLDOWN_KEY, String(this.cooldownUntil));
    clearInterval(this.cooldownTimer);

    const tick = () => {
      const leftMs = this.cooldownRemaining();
      if (leftMs <= 0) {
        clearInterval(this.cooldownTimer);
        this.cooldownTimer = null;
        this.cooldownUntil = 0;
        storage.set(KICK_COOLDOWN_KEY, '');
        this.refreshButton();
        this.showError(this.cooldownMessage);
        return;
      }
      const secs = Math.ceil(leftMs / 1000);
      this.refreshButton();
      this.showError(`${this.cooldownMessage} (attendi ${secs}s)`);
    };

    tick();
    this.cooldownTimer = setInterval(tick, 200);
  }

  /** Dati con cui entrare in arena; senza nome si usa quello della faccia scelta. */
  profile() {
    const typed = this.nameInput.value.trim();
    const face = CONFIG.FACES.find((item) => item.id === this.progress.selected);
    storage.set('name', typed);
    return { name: typed || face?.name || 'Giocatore', face: this.progress.selected, code: this.codeInput.value };
  }

  show() {
    this.root.classList.remove('hidden');
    this.selector.refresh();
    this.refreshButton();
  }

  hide() {
    this.root.classList.add('hidden');
    if (this.cooldownRemaining() <= 0) this.clearError();
  }

  /** kind: 'connecting' | 'online' | 'offline' */
  setStatus(kind, text) {
    this.status.className = `status ${kind}`;
    this.status.lastElementChild.textContent = text;
  }

  setLobby(info) {
    this.codeRow.classList.toggle('hidden', !info.needCode);
    this.setStatus('online', `Server online · ${info.players}/${info.max} in arena`);
    this.setOnline(true);
  }

  setOnline(online) {
    this.online = online;
    this.refreshButton();
  }

  setBusy(busy) {
    this.busy = busy;
    this.refreshButton();
  }

  refreshButton() {
    const leftMs = this.cooldownRemaining();
    if (leftMs > 0) {
      const secs = Math.ceil(leftMs / 1000);
      this.playButton.disabled = true;
      this.offlineButton.disabled = true;
      this.playButton.textContent = `Bloccato (${secs}s)`;
      return;
    }
    const locked = !this.progress.available(this.selector.character);
    this.offlineButton.disabled = this.busy || locked;
    this.playButton.disabled = !this.online || this.busy || locked;
    this.playButton.textContent = this.busy ? 'Ingresso…' : "Entra nell'arena";
  }

  showError(text) {
    this.error.textContent = text;
    this.error.classList.remove('hidden');
  }

  clearError() {
    this.error.classList.add('hidden');
  }
}
