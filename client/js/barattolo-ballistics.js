import { raycastWorld, segmentVsCylinder } from './collision.js';

const grazeRadius = .19;

export function sniperContacts(shot, targets, colliders, from, to) {
  const { ox, oy, oz, dx, dy, dz, weapon } = shot;
  const length = weapon.range;
  const delta = [dx * length, dy * length, dz * length];
  let stop = Math.min(1, raycastWorld(colliders, ox, oy, oz, ...delta));
  if (dy < 0) stop = Math.min(stop, oy / -delta[1]);
  const contacts = [];
  for (const target of targets) {
    if (!target.alive || target === shot.owner || shot.grazed.has(target.id)) continue;
    const cylinder = (radius, bottom, top) =>
      segmentVsCylinder(ox, oy, oz, ...delta, target.x, target.z, radius, target.y + bottom, target.y + top);
    const body = cylinder(.48, -.06, 1.39);
    const head = cylinder(.39, 1.31, 1.94);
    const direct = Math.min(body, head);
    const graze = cylinder(.48 + grazeRadius, -.12, 2.04);
    const full = direct < stop;
    const fraction = full ? direct : graze;
    const at = fraction * length;
    if (fraction < stop && at <= to && at >= from - (full ? .35 : 0)) {
      contacts.push({ target, at, full, head: head < body });
    }
  }
  contacts.sort((a, b) => a.at - b.at);
  return { contacts, finished: to >= stop * length };
}

