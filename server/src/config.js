// Configurazione del server: variabili d'ambiente e regole di gioco.
// Le regole vengono inviate a ogni client quando entra nell'arena, quindi per
// bilanciare il gioco basta modificare questo file e ripubblicare il server.

function listFromEnv(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function intFromEnv(value, fallback, min, max) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

export const PORT = intFromEnv(process.env.PORT, 3000, 1, 65535);
export const CLIENT_ORIGINS = listFromEnv(process.env.CLIENT_ORIGIN);
export const ACCESS_CODE = String(process.env.ACCESS_CODE || '').trim();
export const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || '').trim();

export const RULES = Object.freeze({
  maxPlayers: intFromEnv(process.env.MAX_PLAYERS, 12, 1, 32),
  maxHealth: 100,
  damageBody: 20, // 5 colpi al corpo per eliminare
  damageHead: 40, // 3 colpi alla testa
  fireInterval: 150, // millisecondi tra due spari
  projectileSpeed: 75, // metri al secondo
  projectileLife: 1.6, // secondi di volo prima di svanire
  respawnDelay: 3000, // millisecondi tra eliminazione e rientro
  snapshotRate: 20, // aggiornamenti di posizione al secondo
});

export const LIMITS = Object.freeze({
  nameLength: 16,
  world: 32.5, // allineato ad ARENA_HALF (32m) in client/js/world.js
  minY: -1,
  maxY: 11,
});

export const ANTICHEAT = Object.freeze({
  enabled: process.env.ANTICHEAT_ENABLED !== 'false',
  maxPacketsPerSec: intFromEnv(process.env.ANTICHEAT_MAX_PPS, 120, 40, 400),
  maxSustainedSpeed: intFromEnv(process.env.ANTICHEAT_MAX_SPEED, 16, 12, 100),
  maxAirTimeMs: intFromEnv(process.env.ANTICHEAT_MAX_AIR_MS, 3500, 1500, 8000),
  kickCooldownMs: intFromEnv(process.env.ANTICHEAT_KICK_COOLDOWN_MS, 5000, 1000, 60000),
  kickMessage: 'Espulsione per attività anomala persistente.',
});
