import { storage } from './utils.js';

export const ACTIONS = Object.freeze({
  forward: ['Avanti', 'KeyW', 'ArrowUp'],
  back: ['Indietro', 'KeyS', 'ArrowDown'],
  left: ['Sinistra', 'KeyA', 'ArrowLeft'],
  right: ['Destra', 'KeyD', 'ArrowRight'],
  sprint: ['Corri', 'ShiftLeft', 'ShiftRight'],
  jump: ['Salta', 'Space'],
  descend: ['Scendi in volo', 'KeyC', 'ControlLeft'],
  fire: ['Spara', 'Mouse0'],
  aim: ['Mira', 'Mouse2'],
  reload: ['Ricarica', 'KeyR'],
  ability: ['Abilità', 'KeyQ'],
  injection: ['Injection', 'KeyE'],
  melee: ['Corpo a corpo', 'KeyF'],
  slot1: ['Primo slot', 'Digit1'],
  slot2: ['Secondo slot', 'Digit2'],
  slot3: ['Terzo slot', 'Digit3'],
  slot4: ['Quarto slot', 'Digit4'],
  scoreboard: ['Classifica', 'Tab'],
  mute: ['Audio', 'KeyM'],
  pause: ['Pausa', 'KeyP'],
});

const RESERVED = new Set(['Escape', 'F8', 'Backquote', 'MetaLeft', 'MetaRight', 'ContextMenu', 'PrintScreen']);
const supported = (key) => typeof key === 'string' && /^[A-Za-z][A-Za-z0-9]+$/.test(key) && !RESERVED.has(key);

export function keyLabel(code) {
  const known = {
    Mouse0: 'Click sx', Mouse1: 'Click rotella', Mouse2: 'Click dx', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5',
    Space: 'Spazio', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  };
  return known[code] ?? code.replace(/^(Key|Digit)/, '').replace(/Left$/, ' sx').replace(/Right$/, ' dx');
}

export class Bindings {
  constructor() {
    try { this.custom = JSON.parse(storage.get('bindings', '{}')) ?? {}; }
    catch { this.custom = {}; }
    if (typeof this.custom !== 'object' || Array.isArray(this.custom)) this.custom = {};
    this.refresh();
  }

  refresh() {
    this.byKey = new Map();
    for (const [action, [, primary]] of Object.entries(ACTIONS)) {
      const code = this.primary(action) || primary;
      if (!this.byKey.has(code)) this.byKey.set(code, action);
    }
    for (const [action, [, , ...alternates]] of Object.entries(ACTIONS)) {
      if (this.hasCustom(action)) continue;
      for (const code of alternates) if (!this.byKey.has(code)) this.byKey.set(code, action);
    }
  }

  hasCustom(action) { return supported(this.custom[action]); }
  primary(action) { return this.hasCustom(action) ? this.custom[action] : ACTIONS[action][1]; }
  action(code) { return this.byKey.get(code); }
  label(action) { return keyLabel(this.primary(action)); }

  assign(action, code) {
    if (!supported(code) || !Object.hasOwn(ACTIONS, action)) return false;
    const other = this.action(code);
    if (other && other !== action && this.primary(other) === code) this.custom[other] = this.primary(action);
    this.custom[action] = code;
    this.save();
    return true;
  }

  reset() {
    this.custom = {};
    this.save();
  }

  save() {
    this.refresh();
    storage.set('bindings', JSON.stringify(this.custom));
  }
}
