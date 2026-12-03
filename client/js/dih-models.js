import * as THREE from 'three';

const dark = new THREE.MeshLambertMaterial({ color: 0x26352b });
const steel = new THREE.MeshLambertMaterial({ color: 0x52626c });
const wood = new THREE.MeshLambertMaterial({ color: 0x845132 });
const glass = new THREE.MeshBasicMaterial({ color: 0x65e8af, transparent: true, opacity: 0.13, depthWrite: false });
const red = new THREE.MeshBasicMaterial({ color: 0xff543c });
const bottleGreen = new THREE.MeshLambertMaterial({ color: 0x285a30 });
const label = new THREE.MeshLambertMaterial({ color: 0xddbf72 });

const shapes = new Map();

function block(group, material, w, h, d, x, y, z) {
  const key = [w, h, d].join(':');
  if (!shapes.has(key)) shapes.set(key, new THREE.BoxGeometry(w, h, d));
  const mesh = new THREE.Mesh(shapes.get(key), material);
  mesh.position.set(x, y, z);
  group.add(mesh);
  return mesh;
}

export function makeDihWeapon(id) {
  const gun = new THREE.Group();
  if (id === 'dih-ar') {
    block(gun, dark, .13, .14, .46, 0, 0, -.05);
    block(gun, steel, .116, .12, .30, 0, .002, -.39);
    block(gun, dark, .052, .052, .25, 0, .015, -.60);
    block(gun, steel, .068, .069, .09, 0, .015, -.73);
    block(gun, dark, .10, .105, .25, 0, -.006, .28);
    block(gun, dark, .09, .17, .105, 0, -.12, .11).rotation.x = -.23;
    const mag = block(gun, steel, .079,.22,.105,0,-.16,-.14);
    mag.name = 'reload-mag';
    mag.rotation.x = .22;
    for (const x of [-.063, .063]) {
      for (const z of [-.31, -.39, -.47]) block(gun, dark, .01, .033, .048, x, .012, z);
    }
    const sight = new THREE.Group();
    sight.position.set(0, .148, -.09);
    block(sight, dark, .133, .043, .15, 0, -.056, 0);
    block(sight, dark, .133, .020, .075, 0, .056, 0);
    for (const x of [-.058, .058]) block(sight, dark, .018, .12, .075, x, 0, 0);
    block(sight, glass, .096, .092, .005, 0, 0, 0);
    gun.add(sight);
    const reticle = new THREE.Group();
    for (const side of [-1, 1]) {
      block(reticle, red, .0024, .017, .002, side * .0035, 0, .009).rotation.z = side * .40;
    }
    block(reticle, red, .009, .002, .002, 0, -.001, .009);
    reticle.visible = false;
    sight.add(reticle);
    gun.userData.holo = reticle;
  } else {
    block(gun, steel, .105, .10, .82, 0, .039, -.29);
    block(gun, dark, .052, .057, .64, 0, -.03, -.34);
    const pump = new THREE.Group();
    pump.name = 'pump-slide';
    gun.add(pump);
    block(pump, wood, .105,.115,.23,0,-.031,-.37);
    for (const z of [-.45,-.40,-.35,-.30]) block(pump,dark,.11,.075,.011,0,-.038,z);
    block(gun, wood, .12, .15, .32, 0, -.046, .25).rotation.x = -.14;
    block(gun, dark, .118, .15, .052, 0, -.071, .41);
  }
  return gun;
}

export function makeBottle() {
  const bottle = new THREE.Group();
  block(bottle, bottleGreen, .085, .15, .085, 0, 0, 0);
  block(bottle, label, .087, .066, .087, 0, -.014, 0);
  block(bottle, bottleGreen, .058, .04, .058, 0, .081, 0);
  block(bottle, bottleGreen, .038, .076, .038, 0, .124, 0);
  block(bottle, steel, .048, .021, .048, 0, .168, 0);
  return bottle;
}
