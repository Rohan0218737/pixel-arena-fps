import { $, clamp } from './utils.js';

// Il pointer capture consente di continuare a usare il controllo oltre il suo bordo.
function trackPointer(element, { start, move, end }) {
  let activeId = null, lastX = 0, lastY = 0;
  element.addEventListener('pointerdown', (event) => {
    if (activeId !== null || event.button !== 0) return;
    activeId = event.pointerId;
    lastX = event.clientX;
    lastY = event.clientY;
    try { element.setPointerCapture(activeId); } catch { /* dito già sollevato */ }
    event.preventDefault();
    start?.(event);
  });
  element.addEventListener('pointermove', (event) => {
    if (event.pointerId !== activeId) return;
    move?.(event, event.clientX - lastX, event.clientY - lastY);
    lastX = event.clientX;
    lastY = event.clientY;
  });
  const finish = (event) => {
    if (event && event.pointerId !== activeId) return;
    if (activeId === null) return;
    const id = activeId;
    activeId = null;
    if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
    end?.();
  };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) element.addEventListener(event, finish);
  return () => finish();
}

export class TouchControls {
  constructor(input, { onPause, onReload, onScore, onCoin, onInjection, onDisarm }) {
    this.cancel = [];
    const bind = (id, callbacks) => this.cancel.push(trackPointer($(id), callbacks));
    const pad = $('touch-move');
    const knob = $('stick-knob');
    const aim = $('touch-aim');
    const look = (event, dx, dy) => input.addLook(dx, dy);

    const moveStick = (event) => {
      const rect = pad.getBoundingClientRect();
      const range = rect.width * 0.34;
      const dx = event.clientX - rect.left - rect.width / 2;
      const dy = event.clientY - rect.top - rect.height / 2;
      const magnitude = Math.max(range, Math.hypot(dx, dy));
      if (!magnitude) return;
      input.stick.x = clamp(dx / magnitude, -1, 1);
      input.stick.y = clamp(dy / magnitude, -1, 1);
      knob.style.transform = `translate(${input.stick.x * range}px, ${input.stick.y * range}px)`;
    };
    bind('touch-move', {
      start: moveStick,
      move: moveStick,
      end: () => {
        input.stick.x = 0;
        input.stick.y = 0;
        knob.style.transform = '';
      },
    });

    bind('touch-look', { move: look });
    bind('touch-aim', {
      start: () => aim.classList.add('active'),
      move: look,
      end: () => aim.classList.remove('active'),
    });

    const hold = (id, action, move) => bind(id, {
      start: () => {
        if (action === 'touchJump') input.jumpPressed = true;
        input[action] = true;
        $(id).classList.add('active');
      },
      move,
      end: () => { input[action] = false; $(id).classList.remove('active'); },
    });
    hold('btn-fire', 'firing', look);
    hold('btn-jump', 'touchJump');
    hold('btn-ads', 'touchAim');

    bind('btn-reload', { start: onReload });
    // Apri la pausa a tocco concluso: l'overlay non deve ricevere quello stesso click.
    $('btn-pause').addEventListener('click', onPause);
    bind('btn-score', { start: onScore });
    bind('btn-coin', { start: () => onCoin(true), end: () => onCoin(false) });
    bind('ble-disarm', { start: () => onDisarm(true), end: () => onDisarm(false) });
    bind('btn-injection', { start: onInjection });
  }

  release() {
    for (const cancel of this.cancel) cancel();
  }
}
