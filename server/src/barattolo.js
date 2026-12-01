import { ARENA_HALF, firstSolidHit, isInsideSolidCollider, segmentVsCylinder } from './map.js';

const grazeRadius = .19;

export function sniperContacts(shot, targets, colliders, from, to, now) {
  const { ox, oy, oz, dx, dy, dz, weapon } = shot;
  const length = weapon.range;
  const delta = [dx * length, dy * length, dz * length];
  let stop = Math.min(1, firstSolidHit(colliders, ox, oy, oz, ox + delta[0], oy + delta[1], oz + delta[2]));
  if (dy < 0) stop = Math.min(stop, oy / -delta[1]);
  const contacts = [];
  for (const target of targets) {
    if (!target.alive || target === shot.owner || shot.grazed.has(target.id)) continue;
    const cylinder = (radius, bottom, top) =>
      segmentVsCylinder(ox, oy, oz, ...delta, target.x, target.z, radius, target.y + bottom, target.y + top);
    const body = cylinder(.48, -.06, 1.39);
    const head = cylinder(.39, 1.31, 1.94);
    const shield = target.loadout?.shieldUntil > now ? cylinder(1.12, -.05, 1.83) : Infinity;
    const direct = Math.min(body, head, shield);
    const graze = cylinder(.48 + grazeRadius, -.12, 2.04);
    const full = direct < stop;
    const fraction = full ? direct : graze;
    const at = fraction * length;
    if (fraction < stop && at <= to && at >= from - (full ? .35 : 0)) {
      contacts.push({ target, at, full, head: head < body, shield: full && shield === direct });
    }
  }
  contacts.sort((a, b) => a.at - b.at);
  return { contacts, finished: to >= stop * length };
}

export function knockbackAnchor(target, dx, dz, colliders, force) {
  const length = Math.hypot(dx, dz);
  const anchor = [target.x, target.y, target.z];
  if (length < .001) return anchor;
  for (let step = .2; step <= force; step += .2) {
    const x = target.x + dx / length * step;
    const z = target.z + dz / length * step;
    if (Math.max(Math.abs(x), Math.abs(z)) > ARENA_HALF - .4 ||
        isInsideSolidCollider(colliders, x, target.y, z, .4, 1.85)) break;
    anchor[0] = x;
    anchor[2] = z;
  }
  return anchor;
}
