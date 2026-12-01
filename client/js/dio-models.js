import * as THREE from 'three';

const paint = (color, metallic = 0, roughness = 0.68) =>
  new THREE.MeshStandardMaterial({ color, metalness: metallic, roughness });
const metal = paint(0x38404e, 0.64, 0.46);
const satin = paint(0x777e8e, 0.58, 0.42);
const rubber = paint(0x171b24);
const gold = paint(0xc89845, 0.48);
const red = paint(0xdf4937, 0.15);
const cyan = paint(0x54ddec, 0.33);
const violet = paint(0x8064d8, 0.30);
const armor = paint(0x283145, 0.17, 0.84);
const plate = paint(0x4a5267, 0.37);
const buckle = paint(0x88929e, 0.43);
const geometries = new Map();

function piece(parent, key, geometry, material, x, y, z) {
  if (!geometries.has(key)) geometries.set(key, geometry());
  const mesh = new THREE.Mesh(geometries.get(key), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function box(parent, w, h, d, material, x, y, z) {
  return piece(parent, `b:${w}:${h}:${d}`, () => new THREE.BoxGeometry(w, h, d), material, x, y, z);
}

function cylinder(parent, top, bottom, depth, material, x, y, z, axisZ = false) {
  const mesh = piece(parent, `c:${top}:${bottom}:${depth}`, () => new THREE.CylinderGeometry(top, bottom, depth, 12),
    material, x, y, z);
  if (axisZ) mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

export function makeDioWeapon(id) {
  const group = new THREE.Group();
  if (id === 'minigun') {
    box(group, 0.30, 0.22, 0.39, metal, 0, 0, 0.04);
    box(group, 0.22, 0.21, 0.20, rubber, 0, -0.20, 0.11);
    box(group, 0.32, 0.048, 0.22, satin, 0, 0.13, 0.02);
    box(group, 0.048, 0.15, 0.16, violet, 0.17, 0.02, 0.01);
    box(group, 0.18, 0.16, 0.36, rubber, -0.24, -0.04, 0.07);
    for (let i = 0; i < 6; i++) box(group, 0.032, 0.07, 0.042, gold, -0.321, 0.04, 0.22 - i * 0.053);
    const rotor = new THREE.Group();
    rotor.position.z = -0.24;
    cylinder(rotor, 0.177, 0.177, 0.10, satin, 0, 0, 0, true);
    cylinder(rotor, 0.155, 0.155, 0.06, metal, 0, 0, -0.62, true);
    for (let i = 0; i < 6; i++) {
      const angle = 2 * Math.PI * i / 6;
      const x = Math.cos(angle) * 0.11, y = Math.sin(angle) * 0.11;
      cylinder(rotor, 0.038, 0.041, 0.68, metal, x, y, -0.37, true);
      cylinder(rotor, 0.040, 0.04, 0.065, satin, x, y, -0.722, true);
      cylinder(rotor, 0.021, 0.021, 0.008, rubber, x, y, -0.76, true);
    }
    group.add(rotor);
    group.userData.rotor = rotor;
  } else if (id === 'launcher') {
    cylinder(group, 0.147, 0.147, 0.96, metal, 0, 0.03, -0.23, true);
    for (const z of [-0.64, -0.48, 0.18]) cylinder(group, 0.169, 0.169, 0.062, satin, 0, 0.03, z, true);
    cylinder(group, 0.132, 0.132, 0.021, rubber, 0, 0.03, -0.715, true);
    group.userData.loadedRocket = cylinder(group, 0.065, 0.13, 0.22, red, 0, 0.03, -0.79, true);
    box(group, 0.13, 0.20, 0.17, rubber, 0, -0.20, 0.09).rotation.x = -0.19;
    box(group, 0.085, 0.06, 0.18, violet, 0, 0.2, -0.21);
    box(group, 0.048, 0.03, 0.035, cyan, 0, 0.216, -0.306);
    box(group, 0.05, 0.10, 0.14, gold, 0.148, 0.03, -0.07);
  } else if (id === 'rocket') {
    cylinder(group, 0.07, 0.07, 0.44, satin, 0, 0, 0.04, true);
    cylinder(group, 0.003, 0.071, 0.18, red, 0, 0, -0.27, true);
    cylinder(group, 0.078, 0.078, 0.08, metal, 0, 0, 0.23, true);
    for (let i = 0; i < 4; i++) {
      const fin = box(group, 0.025, 0.17, 0.15, red, 0, 0.065, 0.165);
      const angle = i * Math.PI / 2;
      fin.rotation.z = angle;
      fin.position.set(-Math.sin(angle)*0.092, Math.cos(angle)*0.092, 0.165);
    }
  } else {
    const smoke = id === 'smoke' || id === 'puff-smoke';
    const color = smoke ? violet : cyan;
    const radius = smoke ? 0.083 : 0.062;
    cylinder(group, radius, radius, smoke ? 0.24 : 0.26, color, 0, 0, 0);
    for (const y of [-0.10, 0.095]) cylinder(group, radius + 0.004, radius + 0.004, 0.036, metal, 0, y, 0);
    cylinder(group, radius * 0.7, radius * 0.76, 0.055, satin, 0, 0.145, 0);
    box(group, 0.04, 0.19, 0.026, metal, radius, 0.058, 0).rotation.z = 0.22;
    if (!smoke) for (const x of [-0.037, 0.037]) for (const y of [-0.056, 0, 0.056]) {
      cylinder(group, 0.013, 0.013, 0.018, rubber, x, y, -0.052, true);
    }
    piece(group, 'pin', () => new THREE.TorusGeometry(0.036, 0.008, 6, 14), gold, -0.048, 0.145, 0.005);
  }
  return group;
}

const greenArmor = paint(0x243c25, 0.17, 0.84);
const greenPlate = paint(0x527447, 0.37);

export function makeDioVest(green = false) {
  const shell = green ? greenArmor : armor;
  const panelPaint = green ? greenPlate : plate;
  const stripe = green ? greenPlate : violet;
  const vest = new THREE.Group();
  box(vest, 0.62, 0.48, 0.395, shell, 0, 1.018, 0);
  for (const z of [-0.207, 0.207]) {
    const panel = box(vest, 0.48, 0.35, 0.075, panelPaint, 0, 1.07, z);
    for (const x of [-0.185, 0.185]) {
      box(vest, 0.103, 0.171, 0.08, rubber, x, 1.267, z * 0.72).rotation.z = x * 0.66;
      box(vest, 0.078, 0.06, 0.081, buckle, x, 1.234, z * 0.81);
    }
    box(vest, 0.43, 0.037, 0.078, stripe, 0, 1.12, z * 1.08);
    panel.receiveShadow = true;
  }
  for (const x of [-0.315, 0.315]) {
    box(vest, 0.046, 0.27, 0.205, panelPaint, x, 0.987, 0.012);
    box(vest, 0.046, 0.055, 0.18, rubber, x, 0.919, 0.012);
  }
  for (const x of [-0.16, 0, 0.16]) {
    box(vest, 0.124, 0.158, 0.087, shell, x, 0.888, -0.247);
    box(vest, 0.126, 0.032, 0.093, panelPaint, x, 0.958, -0.251);
    box(vest, 0.038, 0.02, 0.101, gold, x, 0.925, -0.254);
  }
  box(vest, 0.19, 0.035, 0.04, green ? greenPlate : cyan, 0, 1.193, -0.25);
  return vest;
}
