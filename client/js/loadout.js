import { $ } from './utils.js';

export class CharacterLoadout {
  constructor() {
    this.gameHud = $('hud');
    this.hud = $('moneta-loadout');
    this.coinLabel = $('coin-status');
    this.injectionLabel = $('injection-status');
    this.reset();
  }

  reset(config = null) {
    this.config = config;
    this.hud.classList.toggle('dio-kit', Boolean(config?.armor && !config.drinkMs && !config.smokeSight && !config.ble));
    this.gameHud.classList.toggle('dio-kit', Boolean(config?.armor));
    $('btn-injection').classList.toggle('dio-kit', Boolean(config?.armor));
    this.hud.classList.toggle('mesh-kit', Boolean(config?.shieldMs));
    $('btn-injection').classList.toggle('mesh-kit', Boolean(config?.shieldMs));
    this.hud.classList.toggle('dih-kit', Boolean(config?.drinkMs));
    $('btn-injection').classList.toggle('dih-kit', Boolean(config?.drinkMs));
    this.hud.classList.toggle('puff-kit', Boolean(config?.smokeSight));
    $('btn-injection').classList.toggle('puff-kit', Boolean(config?.smokeSight));
    $('skill-name').textContent = config?.ble ? 'BLE SPAM' : config?.smokeSight ? 'Vista Puff' : config?.drinkMs ? 'Sbronza' : config?.armor ? 'Sandevistan' : config?.shieldMs ? 'Meditazione' : 'Moneta';
    this.readyAt = 0;
    this.onDeath();
    this.hud.classList.toggle('hidden', !config);
    $('btn-coin').classList.toggle('hidden', !config);
    $('btn-injection').classList.toggle('hidden', !config);
  }

  onDeath() {
    this.injection = false;
    this.shieldUntil = 0;
    this.landAt = 0;
    this.buffUntil = 0;
    this.displayKey = null;
    this.render(performance.now(), false);
  }

  sync(state, now = performance.now()) {
    this.injection = state.injection;
    this.shieldUntil = state.shieldLeft > 0 ? now + state.shieldLeft : 0;
    this.landAt = state.flightLeft > 0 ? now + state.flightLeft : 0;
    const buffDuration = state.flightLeft > 0 ? this.config.buffMs : state.buffLeft;
    this.buffUntil = buffDuration > 0 ? (this.landAt || now) + buffDuration : 0;
    this.readyAt = now + state.cooldownLeft;
  }

  castOffline(now) {
    if (this.config.shieldMs) {
      this.shieldUntil = now + this.config.shieldMs;
      this.readyAt = now + this.config.cooldownMs;
      return;
    }
    this.landAt = now + (this.config.drinkMs ?? this.config.flightMs ?? 0);
    this.buffUntil = this.landAt + this.config.buffMs;
    this.readyAt = now + this.config.cooldownMs;
  }

  phase(now) {
    if (this.landAt > now) return this.landAt - now;
    return this.buffUntil > now ? now - this.buffUntil : 0;
  }

  render(now, alive) {
    const phase = alive ? this.phase(now) : 0;
    const active = phase < 0;
    const shield = alive && this.shieldUntil > now;
    const seconds = Math.max(0, Math.ceil((this.readyAt - now) / 1000));
    const coin = shield ? `Scudo · ${Math.ceil((this.shieldUntil - now) / 1000)} s` : active ? `${this.config.drinkMs ? 'Schivata' : this.config.smokeSight ? 'Attiva' : 'Buff'} · ${Math.ceil(-phase / 1000)} s`
      : phase > 0 ? (this.config.drinkMs ? 'Beve…' : 'In volo') : seconds ? `${seconds} s` : 'Pronta';
    const key = `${this.injection}|${coin}`;
    if (key !== this.displayKey) {
      this.displayKey = key;
      this.coinLabel.textContent = coin;
      this.injectionLabel.textContent = this.injection ? '1' : '0';
    }
    this.hud.classList.toggle('buffed', active || shield);
    this.gameHud.classList.toggle('mesh-glow', shield);
    this.gameHud.classList.toggle('coin-glow', active && !this.config?.armor);
    this.gameHud.classList.toggle('sandevistan', active && Boolean(this.config?.armor && !this.config.drinkMs && !this.config.smokeSight && !this.config.ble));
  }
}
