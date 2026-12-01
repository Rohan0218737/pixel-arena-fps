// Geometria deterministica dell'arena condivisa con client/js/world.js.
// Permette al server di validare punti di spawn, collisioni (anti-noclip)
// e linea di tiro contro muri e ostacoli (anti-wallbang e anti-ESP).

export const ARENA_HALF = 32;
const WALL_HEIGHT = 5;
const WALL_THICKNESS = 1.5;

const QUARTER = {
  blocks: [
    [13, 6, 1, 1.2, 7],
    [20, 18, 4, 3, 4],
    [24, 8, 6, 2.6, 1],
    [26.5, 10.5, 1, 2.6, 4],
  ],
  crates: [
    [23.05, 18, 2],
    [24.6, 18, 1],
    [8, 16, 1.6],
    [9.35, 16.2, 1],
    [8.1, 17.35, 1],
    [6, 25, 1.4],
    [7.3, 25.3, 1],
  ],
  barrels: [
    [15.5, 12],
    [16.6, 12.5],
    [15.9, 13.4],
  ],
  spawns: [
    [27, 0],
    [26, 26],
    [12, 22],
  ],
};

const TREES_PER_QUARTER = 7;

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function turn(x, z, k) {
  for (let i = 0; i < k; i++) [x, z] = [-z, x];
  return [x, z];
}

export function buildArenaMap() {
  const rand = mulberry32(7331);
  const colliders = [];
  const spawnPoints = [];

  function addBlock(x, z, w, h, d, baseY = 0) {
    colliders.push({
      type: 'box',
      minX: x - w / 2,
      maxX: x + w / 2,
      minY: baseY,
      maxY: baseY + h,
      minZ: z - d / 2,
      maxZ: z + d / 2,
      solid: true,
    });
  }

  // Mura di cinta e torri d'angolo
  const wallSpan = (ARENA_HALF + WALL_THICKNESS) * 2;
  const wallOffset = ARENA_HALF + WALL_THICKNESS / 2;
  addBlock(0, -wallOffset, wallSpan, WALL_HEIGHT, WALL_THICKNESS);
  addBlock(0, wallOffset, wallSpan, WALL_HEIGHT, WALL_THICKNESS);
  addBlock(-wallOffset, 0, WALL_THICKNESS, WALL_HEIGHT, ARENA_HALF * 2);
  addBlock(wallOffset, 0, WALL_THICKNESS, WALL_HEIGHT, ARENA_HALF * 2);

  const towerHeight = WALL_HEIGHT + 2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addBlock(sx * (ARENA_HALF + 0.5), sz * (ARENA_HALF + 0.5), 4, towerHeight, 4);
    }
  }

  // Struttura centrale: pedana, blocco rialzato, quattro colonne
  addBlock(0, 0, 10, 1, 10);
  addBlock(0, 0, 4, 1, 4, 1);
  for (const [x, z] of [[4.2, 4.2], [-4.2, 4.2], [-4.2, -4.2], [4.2, -4.2]]) {
    colliders.push({ type: 'cyl', x, z, r: 0.45, minY: 1, maxY: 4.4, solid: true });
  }

  // Ostacoli simmetrici nei quattro quarti
  for (let k = 0; k < 4; k++) {
    for (const [bx, bz, w, h, d] of QUARTER.blocks) {
      const [x, z] = turn(bx, bz, k);
      addBlock(x, z, k % 2 ? d : w, h, k % 2 ? w : d);
    }
    for (const [cx, cz, size] of QUARTER.crates) {
      const [x, z] = turn(cx, cz, k);
      const half = size / 2;
      colliders.push({
        type: 'box',
        minX: x - half,
        maxX: x + half,
        minY: 0,
        maxY: size,
        minZ: z - half,
        maxZ: z + half,
        solid: true,
      });
    }
    for (const [bx, bz] of QUARTER.barrels) {
      const [x, z] = turn(bx, bz, k);
      colliders.push({ type: 'cyl', x, z, r: 0.5, minY: 0, maxY: 1.25, solid: true });
    }
    for (const [sx, sz] of QUARTER.spawns) {
      const [x, z] = turn(sx, sz, k);
      spawnPoints.push({ x, z, yaw: Math.atan2(x, z) });
    }
  }

  // Alberi interni (solo tronchi solidi per collisioni/wallbang)
  const planted = [];
  const treeBlocked = (x, z) => {
    if (Math.abs(x) < 3.2 || Math.abs(z) < 3.2) return true;
    if (Math.hypot(x, z) < 12.5) return true;
    if (Math.abs(x) > ARENA_HALF - 3 || Math.abs(z) > ARENA_HALF - 3) return true;
    if (spawnPoints.some((s) => Math.hypot(x - s.x, z - s.z) < 4)) return true;
    if (planted.some((t) => Math.hypot(x - t.x, z - t.z) < 5)) return true;
    return colliders.some((c) =>
      c.type === 'box'
        ? x > c.minX - 1.9 && x < c.maxX + 1.9 && z > c.minZ - 1.9 && z < c.maxZ + 1.9
        : Math.hypot(x - c.x, z - c.z) < c.r + 1.9,
    );
  };

  for (let attempt = 0, placed = 0; attempt < 600 && placed < TREES_PER_QUARTER; attempt++) {
    const x = 3 + rand() * 26;
    const z = 3 + rand() * 26;
    const scale = 0.9 + rand() * 0.3;
    const copies = [0, 1, 2, 3].map((k) => turn(x, z, k));
    if (copies.some(([cx, cz]) => treeBlocked(cx, cz))) continue;
    for (const [cx, cz] of copies) {
      planted.push({ x: cx, z: cz });
      if (placed % 2 === 1) {
        const trunkHeight = 3.1 * scale;
        colliders.push({ type: 'cyl', x: cx, z: cz, r: 0.3, minY: 0, maxY: trunkHeight, solid: true });
      } else {
        const trunkHeight = 3.2 * scale;
        colliders.push({ type: 'cyl', x: cx, z: cz, r: 0.34, minY: 0, maxY: trunkHeight, solid: true });
      }
    }
    placed++;
  }

  return { half: ARENA_HALF, colliders, spawnPoints };
}

// --- Helper geometrici identici a client/js/collision.js ---

const range = { min: 0, max: 1 };

function clipSlab(p, d, lo, hi) {
  if (Math.abs(d) < 1e-9) return p >= lo && p <= hi;
  let t1 = (lo - p) / d;
  let t2 = (hi - p) / d;
  if (t1 > t2) {
    const swap = t1;
    t1 = t2;
    t2 = swap;
  }
  if (t1 > range.min) range.min = t1;
  if (t2 < range.max) range.max = t2;
  return range.min <= range.max;
}

export function segmentVsBox(px, py, pz, dx, dy, dz, box) {
  range.min = 0;
  range.max = 1;
  if (!clipSlab(px, dx, box.minX, box.maxX)) return Infinity;
  if (!clipSlab(py, dy, box.minY, box.maxY)) return Infinity;
  if (!clipSlab(pz, dz, box.minZ, box.maxZ)) return Infinity;
  return range.min;
}

export function segmentVsCylinder(px, py, pz, dx, dy, dz, cx, cz, r, minY, maxY) {
  range.min = 0;
  range.max = 1;
  if (!clipSlab(py, dy, minY, maxY)) return Infinity;

  const fx = px - cx;
  const fz = pz - cz;
  const a = dx * dx + dz * dz;
  const c = fx * fx + fz * fz - r * r;
  if (a < 1e-12) return c <= 0 ? range.min : Infinity;

  const b = fx * dx + fz * dz;
  const disc = b * b - a * c;
  if (disc < 0) return Infinity;
  const root = Math.sqrt(disc);
  const t1 = (-b - root) / a;
  const t2 = (-b + root) / a;
  if (t1 > range.min) range.min = t1;
  if (t2 < range.max) range.max = t2;
  return range.min <= range.max ? range.min : Infinity;
}

/** Frazione del segmento alla prima collisione con una copertura solida. */
export function firstSolidHit(colliders, ax, ay, az, bx, by, bz) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  let nearest = Infinity;
  for (const c of colliders) {
    if (!c.solid) continue;
    const t = c.type === 'box'
      ? segmentVsBox(ax, ay, az, dx, dy, dz, c)
      : segmentVsCylinder(ax, ay, az, dx, dy, dz, c.x, c.z, c.r, c.minY, c.maxY);
    nearest = Math.min(nearest, t);
  }
  return nearest;
}

export function isLineOfSightBlocked(colliders, ax, ay, az, bx, by, bz) {
  return firstSolidHit(colliders, ax, ay, az, bx, by, bz) < 1 - 1e-7;
}

/** Verifica se il cilindro del giocatore compenetra un ostacolo solido (anti-noclip). */
export function isInsideSolidCollider(colliders, x, y, z, radius = 0.24, height = 1.75) {
  const stepEps = 0.22;
  for (const c of colliders) {
    if (!c.solid) continue;
    if (c.maxY <= y + stepEps || c.minY >= y + height - 0.05) continue;

    if (c.type === 'cyl') {
      const dist = Math.hypot(x - c.x, z - c.z);
      if (dist < radius + c.r) return true;
    } else {
      const nearX = Math.min(c.maxX, Math.max(c.minX, x));
      const nearZ = Math.min(c.maxZ, Math.max(c.minZ, z));
      const dx = x - nearX;
      const dz = z - nearZ;
      if (dx * dx + dz * dz < radius * radius) return true;
    }
  }
  return false;
}

/** Quota d'appoggio valida sotto i piedi del giocatore (inclusi bordi di blocchi e casse). */
export function getSupportHeight(colliders, x, z, radius = 0.55, feetY = 0) {
  let height = 0;
  for (const c of colliders) {
    if (!c.solid || c.maxY <= height || c.maxY > feetY + 0.35) continue;
    if (c.type === 'box') {
      const ex = x - Math.min(c.maxX, Math.max(c.minX, x));
      const ez = z - Math.min(c.maxZ, Math.max(c.minZ, z));
      if (ex * ex + ez * ez < radius * radius) height = c.maxY;
    } else {
      const dist = Math.hypot(x - c.x, z - c.z);
      if (dist < radius + c.r) height = c.maxY;
    }
  }
  return height;
}

/** Controllo rigido di occlusione visiva contro ostacoli solidi (Anti-ESP). */
export function isSightRayBlocked(colliders, ax, ay, az, bx, by, bz) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  for (const c of colliders) {
    if (!c.solid) continue;
    const t =
      c.type === 'box'
        ? segmentVsBox(ax, ay, az, dx, dy, dz, c)
        : segmentVsCylinder(ax, ay, az, dx, dy, dz, c.x, c.z, c.r, c.minY, c.maxY);
    if (t < 0.996) return true;
  }
  return false;
}

/**
 * Determina se `observer` può realmente vedere `target` senza attraversare muri/ostacoli solidi.
 * Zero bypass ravvicinato: anche a 1m dietro un muro, se tutte le linee di vista sono bloccate,
 * il bersaglio resta completamente occultato lato server (Anti-Wallhack / Anti-ESP).
 */
export function canObserverSeeTarget(colliders, observer, target) {
  if (!observer || !target || !observer.alive || !target.alive) return false;

  const dx = target.x - observer.x;
  const dz = target.z - observer.z;
  const horizLen = Math.hypot(dx, dz) || 1;
  const perpX = -dz / horizLen;
  const perpZ = dx / horizLen;

  const obsVx = observer.vx || 0;
  const obsVz = observer.vz || 0;
  const tgtVx = target.vx || 0;
  const tgtVz = target.vz || 0;

  const obsEyeY = observer.y + 1.62;
  const origins = [[observer.x, obsEyeY, observer.z]];

  // Campioni di peek laterale (±0.30m) e predizione (0.12s) solo se non entrano nei muri
  const obsCandidates = [
    [observer.x + perpX * 0.30, observer.y, observer.z + perpZ * 0.30],
    [observer.x - perpX * 0.30, observer.y, observer.z - perpZ * 0.30],
    [observer.x + obsVx * 0.12, observer.y, observer.z + obsVz * 0.12],
  ];
  for (const [cx, cy, cz] of obsCandidates) {
    if (!isInsideSolidCollider(colliders, cx, cy, cz, 0.2, 1.75)) {
      origins.push([cx, cy + 1.62, cz]);
    }
  }

  const targets = [
    [target.x, target.y + 1.82, target.z],
    [target.x, target.y + 1.15, target.z],
    [target.x, target.y + 0.22, target.z],
  ];

  const tgtSideA = [target.x + perpX * 0.32, target.y, target.z + perpZ * 0.32];
  const tgtSideB = [target.x - perpX * 0.32, target.y, target.z - perpZ * 0.32];
  const tgtPred = [target.x + tgtVx * 0.12, target.y, target.z + tgtVz * 0.12];

  if (!isInsideSolidCollider(colliders, tgtSideA[0], tgtSideA[1], tgtSideA[2], 0.2, 1.75)) {
    targets.push([tgtSideA[0], target.y + 1.45, tgtSideA[2]]);
  }
  if (!isInsideSolidCollider(colliders, tgtSideB[0], tgtSideB[1], tgtSideB[2], 0.2, 1.75)) {
    targets.push([tgtSideB[0], target.y + 1.45, tgtSideB[2]]);
  }
  if (!isInsideSolidCollider(colliders, tgtPred[0], tgtPred[1], tgtPred[2], 0.2, 1.75)) {
    targets.push([tgtPred[0], target.y + 1.62, tgtPred[2]]);
  }

  for (let i = 0; i < origins.length; i++) {
    const [ox, oy, oz] = origins[i];
    for (let j = 0; j < targets.length; j++) {
      const [tx, ty, tz] = targets[j];
      if (!isSightRayBlocked(colliders, ox, oy, oz, tx, ty, tz)) {
        return true;
      }
    }
  }

  return false;
}
