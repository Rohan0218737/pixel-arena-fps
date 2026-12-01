import * as THREE from 'three';

const metal = new THREE.MeshStandardMaterial({ color: 0x292f36, metalness: 0.65, roughness: 0.44 });
const steel = new THREE.MeshStandardMaterial({ color: 0x858d95, metalness: 0.72, roughness: 0.36 });
const walnut = new THREE.MeshStandardMaterial({ color: 0x8c4c27, roughness: 0.76 });
const woodEdge = new THREE.MeshStandardMaterial({ color: 0x492b1e, roughness: 0.85 });
const geometry = new Map();

function part(group, key, create, material, x, y, z) {
  if (!geometry.has(key)) geometry.set(key, create());
  const mesh = new THREE.Mesh(geometry.get(key), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  group.add(mesh);
  return mesh;
}

export function makeMeshWeapon(id) {
  const model = new THREE.Group();
  const box = (w, h, d, material, x, y, z) =>
    part(model, `box:${w}:${h}:${d}`, () => new THREE.BoxGeometry(w, h, d), material, x, y, z);
  const tube = (radius, length, material, x, y, z) => {
    const piece = part(model, `tube:${radius}:${length}`,
      () => new THREE.CylinderGeometry(radius, radius, length, 12), material, x, y, z);
    piece.rotation.x = Math.PI / 2;
    return piece;
  };

  if (id === 'ak47') {
    box(0.12, 0.15, 0.46, metal, 0, 0.025, -0.09);
    box(0.115, 0.045, 0.44, steel, 0, 0.105, -0.085);
    box(0.15, 0.16, 0.38, walnut, 0, 0.015, -0.46);
    for (const x of [-0.077, 0.077]) box(0.007, 0.026, 0.29, woodEdge, x, 0.038, -0.46);
    tube(0.035, 0.42, metal, 0, 0.05, -0.79);
    tube(0.052, 0.085, steel, 0, 0.05, -1.02);
    box(0.034, 0.085, 0.055, metal, 0, 0.1, -0.93);
    box(0.11, 0.17, 0.29, walnut, 0, -0.012, 0.28).rotation.x = 0.13;
    box(0.12, 0.19, 0.055, woodEdge, 0, -0.026, 0.44);
    box(0.09, 0.22, 0.12, walnut, 0, -0.14, 0.045).rotation.x = 0.28;
    box(0.086, 0.20, 0.126, steel, 0, -0.14, -0.25).rotation.x = -0.1;
    box(0.086, 0.16, 0.116, steel, 0, -0.29, -0.295).rotation.x = -0.34;
  } else {
    box(0.104, 0.13, 0.29, steel, 0, 0.01, -0.06);
    tube(0.075, 0.15, metal, 0, 0.025, -0.128);
    for (let i = 0; i < 6; i++) {
      const edge = i * Math.PI / 3;
      tube(0.014, 0.145, steel, Math.sin(edge) * 0.063, 0.025 + Math.cos(edge) * 0.063, -0.128);
    }
    tube(0.038, 0.28, steel, 0, 0.052, -0.344);
    box(0.067, 0.047, 0.23, metal, 0, -0.008, -0.32);
    box(0.046, 0.03, 0.037, metal, 0, 0.097, -0.452);
    box(0.094, 0.24, 0.13, walnut, 0, -0.14, 0.054).rotation.x = 0.3;
    box(0.046, 0.065, 0.05, metal, 0, 0.071, 0.105).rotation.x = 0.3;
  }

  return model;
}
