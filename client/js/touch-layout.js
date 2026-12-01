import { $, clamp, storage } from './utils.js';

const controls = {
  move: { title: 'Movimento', short: 'Mov.', id: 'touch-move', size: 98, p: [0.18, 0.76], l: [0.13, 0.72] },
  aim: { title: 'Mira', short: '◎', id: 'touch-aim', size: 56, p: [0.72, 0.43], l: [0.63, 0.39] },
  ads: { title: 'Mira', short: '◎', id: 'btn-ads', size: 43, p: [0.90, 0.44], l: [0.83, 0.23] },
  fire: { title: 'Spara', short: 'Fuoco', id: 'btn-fire', size: 78, p: [0.86, 0.69], l: [0.90, 0.64] },
  ability: { title: 'Abilità', short: 'Abilità', id: 'btn-coin', size: 52, p: [0.66, 0.65], l: [0.76, 0.48] },
  injection: { title: 'Injection', short: 'Cura', id: 'btn-injection', size: 48, p: [0.87, 0.54], l: [0.89, 0.35] },
  jump: { title: 'Salta', short: 'Salto', id: 'btn-jump', size: 48, p: [0.66, 0.79], l: [0.75, 0.75] },
  reload: { title: 'Ricarica', short: '↻', id: 'btn-reload', size: 47, p: [0.86, 0.84], l: [0.90, 0.89] },
  melee: { title: 'Corpo a corpo', short: 'Melee', id: 'btn-melee', size: 43, p: [0.49, 0.74], l: [0.61, 0.66] },
  pause: { title: 'Pausa', short: 'Ⅱ', id: 'btn-pause', size: 40, p: [0.93, 0.075], l: [0.95, 0.12] },
  scoreboard: { title: 'Classifica', short: '#', id: 'btn-score', size: 39, p: [0.76, 0.075], l: [0.84, 0.12] },
};

const orientation = () => matchMedia('(orientation: landscape)').matches ? 'l' : 'p';
const live = Object.fromEntries(Object.entries(controls).map(([key, info]) => [key, $(info.id)]));

function place(element, info, [x, y]) {
  element.style.setProperty('--control-size', `${info.size}px`);
  element.style.setProperty('--control-x', `${x * 100}%`);
  element.style.setProperty('--control-y', `${y * 100}%`);
}

export class TouchLayout {
  constructor() {
    try { this.custom = JSON.parse(storage.get('touchLayout', '{}')) ?? {}; }
    catch { this.custom = {}; }
    if (typeof this.custom !== 'object' || Array.isArray(this.custom)) this.custom = {};
    this.preview = $('touch-layout-preview');
    this.positionMode = orientation();
    this.items = Object.fromEntries(Object.entries(controls).map(([key, info]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = info.short;
      button.className = `layout-node preview-node control-${key}`;
      button.setAttribute('aria-label', info.title);
      button.title = info.title;
      this.preview.append(button);
      this.drag(button, key);
      return [key, button];
    }));
    this.applyLive();
    window.addEventListener('resize', () => {
      this.applyLive();
      this.resizePreview();
    });
  }

  resizePreview() {
    const portrait = this.positionMode === 'p';
    const w = portrait ? Math.min(innerWidth, innerHeight) : Math.max(innerWidth, innerHeight);
    const h = portrait ? Math.max(innerWidth, innerHeight) : Math.min(innerWidth, innerHeight);
    const scale = Math.min(this.preview.clientWidth / w, this.preview.clientHeight / h);
    this.preview.style.setProperty('--preview-scale', String(Math.max(0.42, Math.min(1, scale))));
  }

  position(mode, key) {
    const saved = this.custom[mode]?.[key];
    return Array.isArray(saved) && saved.length === 2 && saved.every(Number.isFinite)
      ? saved.map((item) => clamp(item, 0, 1)) : controls[key][mode];
  }

  applyLive() {
    const mode = orientation();
    for (const [key, element] of Object.entries(live)) {
      place(element, controls[key], this.position(mode, key));
    }
  }

  showPreview(mode = orientation()) {
    this.positionMode = mode;
    this.preview.dataset.orientation = mode;
    for (const [key, element] of Object.entries(this.items)) {
      place(element, controls[key], this.position(mode, key));
    }
    this.resizePreview();
    $('layout-portrait').setAttribute('aria-pressed', String(mode === 'p'));
    $('layout-landscape').setAttribute('aria-pressed', String(mode === 'l'));
  }

  store(key, x, y) {
    const mode = this.positionMode;
    if (!this.custom[mode] || typeof this.custom[mode] !== 'object' || Array.isArray(this.custom[mode])) this.custom[mode] = {};
    this.custom[mode][key] = [clamp(x, 0, 1), clamp(y, 0, 1)];
    this.save();
    place(this.items[key], controls[key], this.custom[mode][key]);
  }

  save() {
    storage.set('touchLayout', JSON.stringify(this.custom));
    this.applyLive();
  }

  reset() {
    delete this.custom[this.positionMode];
    this.save();
    this.showPreview(this.positionMode);
  }

  drag(element, key) {
    let pointer = null, shiftX = 0, shiftY = 0;
    element.addEventListener('pointerdown', (event) => {
      if (pointer !== null || event.button !== 0) return;
      pointer = event.pointerId;
      element.setPointerCapture(pointer);
      const rect = element.getBoundingClientRect();
      shiftX = event.clientX - rect.left - rect.width / 2;
      shiftY = event.clientY - rect.top - rect.height / 2;
      element.classList.add('dragging');
    });
    element.addEventListener('pointermove', (event) => {
      if (pointer !== event.pointerId) return;
      const rect = this.preview.getBoundingClientRect();
      this.store(key, (event.clientX - shiftX - rect.left) / rect.width,
        (event.clientY - shiftY - rect.top) / rect.height);
    });
    const finish = (event) => {
      if (pointer !== event.pointerId) return;
      pointer = null;
      element.classList.remove('dragging');
    };
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) element.addEventListener(event, finish);
    element.addEventListener('keydown', (event) => {
      const movement = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.code];
      if (!movement) return;
      event.preventDefault();
      const [x, y] = this.position(this.positionMode, key);
      this.store(key, x + movement[0] * 0.022, y + movement[1] * 0.022);
    });
  }
}

export { orientation };
