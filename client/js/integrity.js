// Protezione integrità client: blocca modifiche a runtime su CONFIG e rileva
// injection di userscript / proxy su WebSocket o funzioni critiche di gioco.

import { CONFIG, OFFLINE_RULES } from './config.js';

export class ClientIntegrity {
  constructor() {
    this.violations = new Set();
    this.nativeSend = typeof WebSocket !== 'undefined' ? WebSocket.prototype.send : null;
    this.nativeRandom = Math.random;
    this.hardenGlobals();
  }

  hardenGlobals() {
    try {
      if (CONFIG && typeof CONFIG === 'object') {
        Object.freeze(CONFIG.FACES);
        Object.freeze(CONFIG);
      }
      if (OFFLINE_RULES && typeof OFFLINE_RULES === 'object') {
        Object.freeze(OFFLINE_RULES);
      }
    } catch {
      // Ignora su browser che limitano Object.freeze su moduli
    }
  }

  scan(net) {
    const found = [];
    try {
      if (typeof WebSocket !== 'undefined' && this.nativeSend && WebSocket.prototype.send !== this.nativeSend) {
        found.push('ws-send-hook');
      }
      if (Math.random !== this.nativeRandom) {
        found.push('math-random-hook');
      }
      if (typeof window !== 'undefined') {
        const suspectKeys = ['__PIXEL_CHEAT__', '__AIMBOT__', '__ESP__', 'cheatMenu', 'aimbotEnabled'];
        for (const key of suspectKeys) {
          if (key in window) found.push(`global:${key}`);
        }
      }
    } catch {
      found.push('scan-tamper');
    }

    for (const code of found) {
      if (!this.violations.has(code)) {
        this.violations.add(code);
        if (net?.connected) {
          net.send('client:integrity', { code });
        }
      }
    }
    return Array.from(this.violations);
  }
}
