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
export const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || '');

export const RULES = Object.freeze({
  maxPlayers: intFromEnv(process.env.MAX_PLAYERS, 12, 1, 32),
  maxHealth: 100,
  abzu: {
    face: 'compagno3',
    heal: 100,
    armor: 50,
    armorHeal: 50,
    ble: { chargeMs: 1500, deadlineMs: 5000, disarmMs: 2500, knockdownMs: 1300, damage: 100 },
    cooldownMs: 30000,
    weapons: [
      { id: 'twin-smg', name: 'Doppie mitragliette', magazineSize: 30, fireInterval: 85, reloadMs: 2050, dual: true, spread: .021, bloom: .041 },
      { id: 'flame', name: 'Lanciafiamme', magazineSize: 150, fireInterval: 200, damageBody: 6, limited: true, range: 10, flameBaseRadius: 1.3, flameSpread: .38 },
      { id: 'flash', name: 'Flashbang', magazineSize: 1, fireInterval: 600, limited: true, ordnance: 'flash' },
      { id: 'smoke', name: 'Fumogena', magazineSize: 1, fireInterval: 600, limited: true, ordnance: 'smoke' },
    ],
  },
  barattolo: {
    face: 'compagno2',
    heal: 80,
    armor: 100,
    smokeSight: true,
    buffMs: 10000,
    cooldownMs: 20000,
    weapons: [
      { id: 'barrett', name: 'Barrett', rarity: 'Leggendaria', magazineSize: 2, fireInterval: 1100, reloadMs: 4000, speed: 360, range: 110, kick: 3.6 },
      { id: 'deagle', name: 'Desert Eagle', rarity: 'Non comune', magazineSize: 7, fireInterval: 320, reloadMs: 1900, damageBody: 50, damageHead: 50, kick: 2.2 },
      { id: 'puff-smoke', name: 'Fumogena Puff', rarity: 'Granata', magazineSize: 3, fireInterval: 600, limited: true, ordnance: 'puff-smoke' },
    ],
  },
  dih: {
    face: 'compagno5',
    heal: 40,
    armor: 50,
    drinkMs: 2000,
    buffMs: 7000,
    cooldownMs: 40000,
    weapons: [
      { id: 'dih-ar', name: 'AR', rarity: 'Non comune', magazineSize: 35, fireInterval: 180 / 1.05, reloadMs: 1800, damageBody: 24, damageHead: 44, spread: 0.008, bloom: 0.018 },
      { id: 'dih-pump', name: 'Pompa', rarity: 'Non comune', magazineSize: 5, fireInterval: 850, reloadMs: 3400, damageBody: 5, damageHead: 5, pellets: 7, range: 12, spread: 0.095, bloom: 0.025 },
      { id: 'flash', name: 'Flashbang', rarity: 'Granata', magazineSize: 1, fireInterval: 600, limited: true, ordnance: 'flash' },
    ],
  },
  dio: {
    face: 'compagno1',
    heal: 100,
    armor: 100,
    buffMs: 5000,
    cooldownMs: 30000,
    speedMult: 1.85,
    sprintSpeed: 9.5,
    weapons: [
      { id: 'minigun', name: 'Minigun', rarity: 'Leggendaria', magazineSize: 100, fireInterval: 55, reloadMs: 3000, damageBody: 5, damageHead: 5 },
      { id: 'launcher', name: 'Lanciarazzi', rarity: 'Leggendaria', magazineSize: 4, fireInterval: 950, limited: true, ordnance: 'rocket' },
      { id: 'smoke', name: 'Fumogena', rarity: 'Granata', magazineSize: 1, fireInterval: 600, limited: true, ordnance: 'smoke' },
      { id: 'flash', name: 'Flashbang', rarity: 'Granata', magazineSize: 1, fireInterval: 600, limited: true, ordnance: 'flash' },
    ],
  },
  mesh: {
    face: 'compagno4',
    heal: 30,
    shieldMs: 3000,
    cooldownMs: 20000,
    damageTaken: 0.05,
    reflectedDamage: 0.30,
    melee: { damage: 28, range: 2.5, lockMs: 420, cooldownMs: 750 },
    weapons: [
      { id: 'ak47', name: 'AK-47', rarity: 'Non comune', magazineSize: 30, fireInterval: 180, reloadMs: 1750, damageBody: 24, damageHead: 44 },
      { id: 'revolver', name: 'Revolver', rarity: 'Normale', magazineSize: 6, fireInterval: 320, reloadMs: 1550, damageBody: 32, damageHead: 56 },
    ],
  },
  moneta: Object.freeze({
    face: 'compagno6',
    heal: 20,
    flightMs: 1100,
    buffMs: 5000,
    cooldownMs: 20000,
    speedMult: 1.4,
    bulletResistance: 0.10,
    sprintSpeed: 9.5,
  }),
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
  aimbotDetection: process.env.ANTICHEAT_AIMBOT !== 'false',
  maxPacketsPerSec: intFromEnv(process.env.ANTICHEAT_MAX_PPS, 120, 40, 400),
  maxSustainedSpeed: intFromEnv(process.env.ANTICHEAT_MAX_SPEED, 13, 10, 100),
  maxAirTimeMs: intFromEnv(process.env.ANTICHEAT_MAX_AIR_MS, 3200, 1500, 8000),
  kickCooldownMs: intFromEnv(process.env.ANTICHEAT_KICK_COOLDOWN_MS, 10000, 1000, 60000),
  kickMessage: 'Espulsione per attività anomala persistente.',
});
