export const isSmoke = kind => kind === 'smoke' || kind === 'puff-smoke';
export const smokeScale = kind => kind === 'puff-smoke' ? 3.3 : 1;

export function crossesSmoke(origin, target, center, age, kind) {
  if (!isSmoke(kind) || age < 80 || age >= 9000) return false;
  const expansion = Math.min(1, age / 1280);
  const radius = (0.55 + expansion * 5.4) * smokeScale(kind);
  const dx = target[0] - origin[0];
  const dy = target[1] - origin[1];
  const dz = target[2] - origin[2];
  const x = center[0] - origin[0];
  const y = center[1] + radius * .22 - origin[1];
  const z = center[2] - origin[2];
  const t = Math.max(0, Math.min(1, (x * dx + y * dy + z * dz) / (dx * dx + dy * dy + dz * dz || 1)));
  return Math.hypot(x - dx * t, y - dy * t, z - dz * t) < radius;
}
