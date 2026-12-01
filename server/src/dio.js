import { firstSolidHit, isLineOfSightBlocked, segmentVsCylinder } from './map.js';

export const rocketDamage = (distance, direct = false) => {
  if (direct) return 100;
  if (distance <= 1.5) return 90;
  if (distance <= 3.5) return 40;
  return distance <= 5.5 ? 10 : 0;
};

export function launchOrdnance(owner, kind, shot, now) {
  const rocket = kind === 'rocket';
  const speed = rocket ? 32 : 10;
  return {
    owner, kind, pos: [shot.ox, shot.oy, shot.oz],
    vel: [shot.dx * speed, shot.dy * speed + (rocket ? 0 : 4.5), shot.dz * speed],
    last: now, expires: now + (rocket ? 2200 : kind === 'flash' ? 1050 : 1200),
  };
}

export function stepOrdnance(item, now, colliders, players, dodge = () => false) {
  const rocket = item.kind === 'rocket';
  const stopAt = Math.min(now, item.expires);
  while (!item.rest && item.last < stopAt) {
    const dtMs = Math.min(35, stopAt - item.last);
    const dt = dtMs / 1000;
    const start = item.pos;
    const end = start.map((value, i) => value + item.vel[i] * dt);
    let fraction = firstSolidHit(colliders, ...start, ...end);
    if (end[1] < 0) fraction = Math.min(fraction, start[1] / (start[1] - end[1]));
    let direct = null;
    if (rocket) {
      const [dx, dy, dz] = end.map((value, i) => value - start[i]);
      for (const player of players.values()) {
        if (!player.alive || player === item.owner) continue;
        const shield = player.loadout?.shieldUntil > now;
        const t = segmentVsCylinder(...start, dx, dy, dz, player.x, player.z,
          shield ? 1.12 : 0.52, player.y - 0.04, player.y + 1.88);
        if (t < fraction && !dodge(player)) { fraction = t; direct = player; }
      }
    }
    const step = fraction <= 1 ? Math.max(0, fraction - 0.012 / Math.max(0.01, Math.hypot(...item.vel) * dt)) : 1;
    item.pos = start.map((value, i) => value + (end[i] - value) * step);
    item.last += dtMs;
    if (fraction <= 1) {
      if (rocket) return { direct };
      item.rest = true;
      item.vel = [0, 0, 0];
    } else if (!rocket) item.vel[1] -= 16 * dt;
  }
  return now >= item.expires ? { direct: null } : null;
}

export function visibleBlast(pos, target, colliders) {
  const start = [pos[0], Math.max(0.035, pos[1]), pos[2]];
  return !isLineOfSightBlocked(colliders, ...start, target.x, target.y + 1.0, target.z);
}
