import * as THREE from 'three';
import { makeDioWeapon } from './dio-models.js';

const steel = new THREE.MeshLambertMaterial({ color: 0x5c6170 });
const dark = new THREE.MeshLambertMaterial({ color: 0x29272c });
const violet = new THREE.MeshLambertMaterial({ color: 0x9b57e4 });
const shapes = new Map();

function block(group, paint, w, h, d, x, y, z) {
  const key = [w, h, d].join(':');
  if (!shapes.has(key)) shapes.set(key, new THREE.BoxGeometry(w, h, d));
  const mesh = new THREE.Mesh(shapes.get(key), paint);
  mesh.position.set(x, y, z);
  group.add(mesh);
  return mesh;
}

export function makeBarattoloWeapon(id) {
  if (id === 'puff-smoke') return makeDioWeapon(id);
  const gun = new THREE.Group();
  if (id === 'barrett') {
    block(gun, steel, .15, .14, .54, 0, 0, -.08);
    block(gun, dark, .11, .12, .34, 0, -.04, .32);
    block(gun, dark, .15, .2, .05, 0, -.03, .51);
    block(gun, dark, .09, .18, .12, 0, -.14, .03).rotation.x = -.28;
    block(gun, steel, .1, .21, .15, 0, -.14, -.18).name = 'reload-mag';
    block(gun, steel, .063, .067, .65, 0, .02, -.59);
    block(gun, dark, .14, .10, .13, 0, .02, -.96);
    for (const x of [-.07, .07]) {
      for (const z of [-.93, -.98]) block(gun, violet, .008, .025, .018, x, .02, z);
      block(gun, dark, .043, .21, .041, x, -.122, -.45).rotation.z = x * 5;
    }
    block(gun, dark, .077, .09, .30, 0, .158, -.13);
    block(gun, steel, .12, .115, .089, 0, .158, -.32);
    block(gun, violet, .078, .077, .01, 0, .158, -.367);
    block(gun, steel, .10, .09, .064, 0, .158, .045);
  } else {
    block(gun, steel, .117, .13, .44, 0, .025, -.10).name = 'bolt-slide';
    block(gun, dark, .11, .085, .15, 0, -.095, .043);
    block(gun, dark, .085, .215, .11, 0, -.147, .059).rotation.x = -.24;
    block(gun, dark, .06, .055, .09, 0, .017, -.33);
    block(gun, violet, .12, .018, .13, 0, .078, -.08);
    block(gun, dark, .03, .032, .035, 0, .103, -.25);
  }
  return gun;
}
