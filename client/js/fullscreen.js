import { $ } from './utils.js';

export class GameFullscreen {
  constructor(touch) {
    this.touch = touch;
    this.status = $('fullscreen-tip');
    this.buttons = [$('menu-fullscreen'), $('pause-fullscreen')];
    for (const button of this.buttons) {
      button.hidden = !touch;
      button.addEventListener('click', () => this.toggle());
    }
    for (const event of ['fullscreenchange', 'webkitfullscreenchange']) {
      document.addEventListener(event, () => this.refresh());
    }
    for (const event of ['fullscreenerror', 'webkitfullscreenerror']) {
      document.addEventListener(event, () => { if (this.touch) this.showFallback(); });
    }
    this.refresh();
  }

  get current() { return document.fullscreenElement ?? document.webkitFullscreenElement; }
  get standalone() {
    return navigator.standalone === true ||
      matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
  }

  refresh() {
    const full = Boolean(this.current || this.standalone);
    for (const button of this.buttons) {
      button.textContent = this.current ? 'Esci da schermo intero' : full ? 'Schermo intero attivo' : 'Schermo intero';
      button.disabled = !this.current && full;
    }
    if (full) this.status.hidden = true;
  }

  enter() {
    if (!this.touch || this.current || this.standalone) return;
    const root = document.documentElement;
    const request = root.requestFullscreen ?? root.webkitRequestFullscreen ?? root.webkitRequestFullScreen;
    if (!request || (root.requestFullscreen && document.fullscreenEnabled === false)) {
      this.showFallback();
      return;
    }
    try {
      const pending = root.requestFullscreen ? request.call(root, { navigationUI: 'hide' }) : request.call(root);
      if (pending?.catch) pending.catch(() => this.showFallback());
    } catch {
      this.showFallback();
    }
  }

  toggle() {
    if (!this.current) return this.enter();
    const exit = document.exitFullscreen ?? document.webkitExitFullscreen ?? document.webkitCancelFullScreen;
    try { exit?.call(document)?.catch(() => {}); } catch { /* il browser sta già uscendo */ }
  }

  showFallback() {
    if (this.standalone || this.current) return;
    this.status.textContent = /iPhone|iPad|iPod/.test(navigator.userAgent)
      ? 'Per giocare senza le barre di Safari, apri Condividi, scegli Aggiungi alla schermata Home e attiva Apri come app web. Poi apri Pixel Arena dalla Home.'
      : 'Per giocare senza le barre del browser, usa Installa app o Aggiungi alla schermata Home dal menu del browser, se disponibile.';
    this.status.hidden = false;
  }
}
