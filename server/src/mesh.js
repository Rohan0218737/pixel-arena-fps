import { firstSolidHit, isLineOfSightBlocked, segmentVsCylinder } from './map.js';

const CHEST = 1.25;
const RETURN_SPEED = 54;

export function meleeTarget(player, players, colliders, range) {
  const forwardX = -Math.sin(player.yaw);
  const forwardZ = -Math.cos(player.yaw);
  let nearest = null;
  let bestDistance = range;
  for (const target of players) {
    if (!target.alive || target === player || Math.abs(player.y - target.y) > 1.35) continue;
    const dx = target.x - player.x;
    const dz = target.z - player.z;
    const distance = Math.hypot(dx, dz);
    if (distance > bestDistance || dx * forwardX + dz * forwardZ < distance * 0.42) continue;
    if (isLineOfSightBlocked(colliders, player.x, player.y + CHEST, player.z, target.x, target.y + CHEST, target.z)) continue;
    nearest = target;
    bestDistance = distance;
  }
  return nearest;
}

export function reflectedPath(mesh, target, colliders) {
  const origin = [mesh.x, mesh.y + CHEST, mesh.z];
  const targetPoint = [target.x, target.y + CHEST, target.z];
  const stop = Math.min(1, firstSolidHit(colliders, ...origin, ...targetPoint));
  const end = origin.map((value, i) => value + (targetPoint[i] - value) * stop);
  return { origin, end, blocked: stop < 1, travelMs: Math.max(80, Math.hypot(...end.map((value, i) => value - origin[i])) / RETURN_SPEED * 1000) };
}

export function reflectedHit(path, target, colliders) {
  const [x, y, z] = path.origin;
  const [dx, dy, dz] = path.end.map((value, i) => value - path.origin[i]);
  const impact = segmentVsCylinder(x, y, z, dx, dy, dz, target.x, target.z, 0.5, target.y, target.y + 1.88);
  if (impact === Infinity) return false;
  return !isLineOfSightBlocked(colliders, x, y, z, x + dx * impact, y + dy * impact, z + dz * impact);
}
