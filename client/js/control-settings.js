import { ACTIONS } from './bindings.js';
import { TouchLayout } from './touch-layout.js';
import { $ } from './utils.js';

export class ControlSettings {
  constructor(input, bindings, onUpdate) {
    this.input = input;
    this.bindings = bindings;
    this.onUpdate = onUpdate;
    this.dialog = $('control-settings');
    this.status = $('binding-status');
    this.layout = new TouchLayout();
    this.waiting = null;
    this.buttons = {};
    for (const [action, [title]] of Object.entries(ACTIONS)) {
      const row = document.createElement('div');
      const label = document.createElement('span');
      label.textContent = title;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.action = action;
      button.addEventListener('click', () => {
        if (this.ignoreClick === button) { this.ignoreClick = null; return; }
        this.waitFor(action);
      });
      button.addEventListener('contextmenu', (event) => event.preventDefault());
      this.buttons[action] = button;
      row.append(label, button);
      $('bindings-list').append(row);
    }
    for (const id of ['menu-controls-settings', 'pause-controls-settings']) $(id).addEventListener('click', () => this.open());
    $('controls-close').addEventListener('click', () => this.dialog.close());
    $('controls-touch-tab').addEventListener('click', () => this.setTab('touch'));
    $('controls-keyboard-tab').addEventListener('click', () => this.setTab('keyboard'));
    $('layout-portrait').addEventListener('click', () => this.layout.showPreview('p'));
    $('layout-landscape').addEventListener('click', () => this.layout.showPreview('l'));
    $('layout-reset').addEventListener('click', () => this.layout.reset());
    $('bindings-reset').addEventListener('click', () => {
      this.bindings.reset();
      this.waitFor(null);
      this.onUpdate();
    });
    this.dialog.addEventListener('close', () => {
      this.input.blocked = false;
      this.input.release();
      this.waitFor(null);
      this.onUpdate();
    });
    window.addEventListener('keydown', (event) => this.capture(event, event.code), true);
    window.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && this.waiting && event.target === this.buttons[this.waiting]) {
        this.capture(event, `Mouse${event.button}`);
      }
    }, true);
    this.refresh();
  }

  open() {
    if (this.dialog.open) return;
    this.input.blocked = true;
    this.input.release();
    this.dialog.showModal();
    this.setTab(this.input.touch ? 'touch' : 'keyboard');
    this.onUpdate();
  }

  setTab(tab) {
    this.waitFor(null);
    const touch = tab === 'touch';
    $('controls-touch-tab').setAttribute('aria-pressed', String(touch));
    $('controls-keyboard-tab').setAttribute('aria-pressed', String(!touch));
    $('touch-settings').hidden = !touch;
    $('keyboard-settings').hidden = touch;
    if (touch) this.layout.showPreview();
  }

  waitFor(action) {
    this.waiting = action;
    this.status.textContent = action ? 'Premi un tasto o fai clic sul comando con il pulsante del mouse da associare. Esc annulla.' : '';
    this.refresh();
  }

  refresh() {
    for (const [action, button] of Object.entries(this.buttons)) {
      const waiting = this.waiting === action;
      button.textContent = waiting ? 'In attesa…' : this.bindings.label(action);
      button.classList.toggle('listening', waiting);
      button.setAttribute('aria-label', `${ACTIONS[action][0]} · ${button.textContent}`);
    }
    for (const element of document.querySelectorAll('[data-bind-label]')) {
      element.textContent = this.bindings.label(element.dataset.bindLabel);
    }
  }

  capture(event, code) {
    if (!this.dialog.open || !this.waiting || event.repeat) return;
    if (event.metaKey || event.altKey || (event.ctrlKey && !code.startsWith('Control'))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (code === 'Escape') {
      this.waitFor(null);
    } else if (this.bindings.assign(this.waiting, code)) {
      this.waitFor(null);
      this.onUpdate();
      if (code.startsWith('Mouse') && event.button === 0) {
        this.ignoreClick = event.target;
        setTimeout(() => { this.ignoreClick = null; }, 400);
      }
    } else {
      this.status.textContent = 'Tasto riservato. Scegline un altro oppure premi Esc.';
    }
  }
}
