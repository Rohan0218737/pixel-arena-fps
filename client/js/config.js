// Impostazioni del client. È il file da modificare per pubblicare il gioco
// e per aggiungere le facce dei compagni.

export const CONFIG = {
  // Indirizzo del server pubblicato su Render, senza barra finale.
  // Esempio: 'https://pixel-arena-fps.onrender.com'
  // Su localhost e sulla rete locale viene usata la porta LOCAL_SERVER_PORT.
  SERVER_URL: 'https://pixel-arena-server-kngv.onrender.com',
  LOCAL_SERVER_PORT: 3000,

  // Facce dei compagni: una foto PNG con sfondo trasparente per ciascuno, in assets/faces/.
  //   id   = nome breve che viaggia in rete (solo lettere, numeri, "-" e "_")
  //   name = nome mostrato nel menu
  //   file = nome del file dentro assets/faces/
  FACES_PATH: 'assets/faces/',
  FACES: [
    { id: 'compagno6', name: 'Moneta', role: '', kills: 0, shirt: 0x327ab7, file: 'compagno6.png' },
    { id: 'compagno4', name: 'Mesh', role: 'Soldato avanzato', kills: 5, shirt: 0x5b7055, file: 'compagno4.png' },
    { id: 'compagno5', name: 'Dih', role: 'Soldato fuori dal comune', kills: 15, shirt: 0x8958ae, file: 'compagno5.png' },
    { id: 'compagno2', name: 'Barattolo', role: 'Venditore elettronico', kills: 30, shirt: 0xbd6c40, file: 'compagno2.png' },
    { id: 'compagno3', name: 'Abzù', role: 'Semi dio incompleto', kills: 40, shirt: 0x32999c, file: 'compagno3.png' },
    { id: 'compagno1', name: 'DIO', role: '', kills: 100, shirt: 0xcaa74e, file: 'compagno1.png' },
  ],

  // Comandi. La sensibilità è il valore di partenza: ogni giocatore può cambiarla
  // dal menu di pausa (1 = normale, 2 = rotazione due volte più rapida).
  MOUSE_SENSITIVITY: 1,
  TOUCH_SENSITIVITY: 1,
  FOV: 75, // ampiezza verticale della visuale, in gradi

  // Movimento (metri e secondi)
  WALK_SPEED: 6.5,
  SPRINT_SPEED: 9.5,
  JUMP_SPEED: 7.6, // con questa gravità si salta circa 1,25 m: abbastanza per le casse da 1 m
  GRAVITY: 22,

  // Arma (solo lato client: la cadenza di tiro la decide il server)
  MAGAZINE_SIZE: 12,
  RELOAD_TIME: 1.3,

  // Grafica
  SHADOWS: true, // sui dispositivi touch le ombre sono sempre spente
  MAX_PIXEL_RATIO: 2,

  // Audio (0 = muto, 1 = massimo)
  VOLUME: 0.6,

  // Rete
  SEND_RATE: 20, // invii al secondo della propria posizione
  INTERPOLATION_DELAY: 100, // ms di ritardo con cui si disegnano gli altri: movimento fluido
};

// Regole usate nella prova offline. In partita arrivano dal server (server/src/config.js).
export const OFFLINE_RULES = {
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
  }),
  maxPlayers: 12,
  maxHealth: 100,
  damageBody: 20,
  damageHead: 40,
  fireInterval: 150,
  projectileSpeed: 75,
  projectileLife: 1.6,
  respawnDelay: 3000,
  snapshotRate: 20,
};
