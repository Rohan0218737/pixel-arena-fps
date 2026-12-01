// Mirrored in client/js and server/src so the predicted rays match the server.
export function shotBloom(interval, elapsed) {
  return Math.max(0, 1 - elapsed / Math.max(600, interval * 1.6));
}

export function shotRays(yaw, pitch, shot, weapon, drunk, bloom = 0) {
  const count = weapon?.pellets ?? 1;
  const scale = drunk ? 1.5 : 1;
  const spread = (weapon?.spread ?? 0) * scale;
  const recoil = (weapon?.bloom ?? 0) * bloom * scale;
  const phase = ((Math.imul(shot, 0x9e3779b1) >>> 0) / 4294967296) * Math.PI * 2;
  return Array.from({ length: count }, (_, i) => {
    const angle = phase + i * Math.PI / 3;
    const radius = count === 1 ? spread : i === 0 ? 0 : spread;
    const y = yaw + Math.cos(angle) * radius + Math.cos(phase * 2) * recoil;
    const p = pitch + Math.sin(angle) * radius + Math.sin(phase * 2) * recoil;
    return [-Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
  });
}
