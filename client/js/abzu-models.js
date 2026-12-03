import * as THREE from 'three';

const colors = new Map();
const geometry = new Map();
function cube(group, color, size, position) {
  if (!colors.has(color)) colors.set(color, new THREE.MeshLambertMaterial({ color }));
  const key = size.join(',');
  if (!geometry.has(key)) geometry.set(key, new THREE.BoxGeometry(...size));
  const mesh = new THREE.Mesh(geometry.get(key), colors.get(color));
  mesh.position.set(...position);
  group.add(mesh);
  return mesh;
}

export function makeSmg() {
  const gun = new THREE.Group();
  cube(gun, 0x314b52, [.105, .105, .34], [0, .02, -.05]);
  cube(gun, 0x222834, [.054, .055, .26], [0, .024, -.275]);
  cube(gun, 0x151d26, [.067, .115, .081], [0, -.07, .07]);
  const mag = cube(gun, 0x465867, [.065,.174,.08], [0,-.104,-.07]);
  mag.name = 'reload-mag';
  mag.rotation.x = .25;
  cube(gun, 0x80fff0, [.11, .016, .17], [0, .047, -.055]);
  return gun;
}

// Oggetti scenici a blocchi, montati sulle due mani dell'avatar.
export function makeFlameProp(left) {
  const model = new THREE.Group();
  if (left) {
    cube(model, 0xc15743, [.062, .103, .044], [0, 0, 0]);
    cube(model, 0xc1c2c7, [.061, .03, .044], [0, .065, 0]);
    cube(model, 0xffc961, [.023, .043, .023], [0, .103, 0]);
  } else {
    cube(model, 0x386d73, [.105, .215, .105], [0, 0, 0]);
    cube(model, 0xb8fff5, [.107, .077, .107], [0, .013, 0]);
    cube(model, 0xc1c2c7, [.089, .03, .089], [0, .12, 0]);
    cube(model, 0x262e39, [.05, .034, .056], [0, .15, -.008]);
  }
  return model;
}

export function makeAbzuWeapon(id) {
  const models = id === 'twin-smg' ? [makeSmg(), makeSmg()] : [makeFlameProp(true), makeFlameProp(false)];
  const group = new THREE.Group();
  models.forEach((model, i) => {
    model.position.x = (i * 2 - 1) * (id === 'flame' ? .13 : .25);
    const gripY = id === 'flame' ? -.05 : -.12;
    cube(model, 0xf0c8a0, [.112, .106, .129], [0, gripY, .075]);
    cube(model, 0x32999c, [.12, .12, .24], [0, gripY - .04, .22]);
    group.add(model);
  });
  return group;
}

export function makePhone() {
  const phone = new THREE.Group();
  cube(phone, 0x172332, [.21, .354, .045], [0, 0, 0]);
  cube(phone, 0x35475b, [.193, .329, .007], [0, 0, .024]);
  for (const [color, title, detail] of [
    ['#cc2d46', 'ATTIVAZIONE', 'BLE SPAM'],
    ['#95e7ff', 'Apple TV', 'vicino'],
  ]) {
    const canvas = Object.assign(document.createElement('canvas'), { width: 192, height: 320 });
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 192, 320);
    ctx.strokeStyle = color === '#cc2d46' ? '#fff' : '#15304a';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(96, 51); ctx.lineTo(96, 151);
    ctx.lineTo(124, 124); ctx.lineTo(72, 77);
    ctx.moveTo(72, 124); ctx.lineTo(124, 77); ctx.lineTo(96, 51);
    ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle;
    ctx.textAlign = 'center';
    ctx.font = 'bold 23px monospace';
    ctx.fillText(title, 96, 204);
    ctx.fillText(detail, 96, 236);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(.183, .306), new THREE.MeshBasicMaterial({ map }));
    screen.position.z = .03;
    phone.add(screen);
  }
  phone.userData.progress = cube(phone, 0xffffff, [.15, .012, .006], [0, -.113, .034]);
  cube(phone, 0xdba986, [.043, .12, .065], [-.111, -.065, -.005]);
  cube(phone, 0xe7b892, [.142, .06, .073], [-.04, -.178, -.006]);
  phone.visible = false;
  return phone;
}
