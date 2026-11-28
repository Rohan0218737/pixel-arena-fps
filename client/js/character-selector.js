import * as THREE from 'three';
import { Avatar } from './avatar.js';
import { CONFIG } from './config.js';
import { $ } from './utils.js';

export class CharacterSelector {
  constructor(progress, onChange) {
    this.progress = progress;
    this.onChange = onChange;
    this.index = CONFIG.FACES.findIndex((face) => face.id === progress.selected);
    this.canvas = $('character-preview');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.setClearColor(0, 0);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
    this.camera.position.set(0.65, 1.55, -4.8);
    this.camera.lookAt(0, 0.94, 0);
    this.scene.add(new THREE.HemisphereLight(0xfff4df, 0xacb8cf, 2));
    const key = new THREE.DirectionalLight(0xffe3af, 2.4);
    key.position.set(3, 5, -4);
    this.scene.add(key);
    const platform = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.76, 0.10, 12),
      new THREE.MeshStandardMaterial({ color: 0x405064, roughness: 0.8 }));
    platform.position.y = -0.06;
    this.scene.add(platform);
    this.lockedMaterial = new THREE.MeshBasicMaterial({color: 0x566276});
    this.ray = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.taps = 0;
    this.lastTap = 0;
    this.strip = $('roster-strip');
    this.buttons = CONFIG.FACES.map((face, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      const image = document.createElement('img');
      image.alt = '';
      image.src = CONFIG.FACES_PATH + face.file;
      const threshold = document.createElement('span');
      threshold.textContent = String(face.kills ?? 0);
      button.append(image, threshold);
      button.onclick = () => this.select(index);
      this.strip.append(button);
      return button;
    });
    $('roster-prev').onclick = () => this.select(this.index - 1);
    $('roster-next').onclick = () => this.select(this.index + 1);
    this.canvas.addEventListener('click', (event) => this.modelClick(event));
    this.refresh();
  }

  select(index) {
    this.index = (index + CONFIG.FACES.length) % CONFIG.FACES.length;
    this.taps = 0;
    this.refresh();
    this.onChange();
  }

  get character() { return CONFIG.FACES[this.index]; }

  refresh() {
    const face = this.character;
    const available = this.progress.available(face);
    if (available && this.progress.selected !== face.id) {
      this.progress.selected = face.id;
      this.progress.save();
    }
    this.buttons.forEach((button, i) => {
      const item = CONFIG.FACES[i];
      const unlocked = this.progress.available(item);
      button.classList.toggle('locked', !unlocked);
      button.setAttribute('aria-pressed', String(i === this.index));
      button.setAttribute('aria-label', unlocked ? item.name : `${item.name}, ${item.kills} kill richieste`);
      button.title = button.getAttribute('aria-label');
    });
    $('character-name').textContent = face.name;
    $('character-role').textContent = face.role || '';
    $('character-state').textContent = available ? 'Selezionato' : `Bloccato · ${this.progress.kills} / ${face.kills} kill`;
    $('session-stats').textContent = `Sessione · ${this.progress.kills} kill · ${this.progress.deaths} morti`;
    this.canvas.setAttribute('aria-label', `Modello 3D di ${face.name}`);
    if (this.modelKey === face.id + available) return;
    this.modelKey = face.id + available;
    this.avatar?.dispose();
    this.avatar = new Avatar(face.name, face.id);
    this.avatar.tag.visible = false;
    if (!available) this.avatar.body.traverse((object) => {
      if (object.isMesh) object.material = this.lockedMaterial;
    });
    this.scene.add(this.avatar.root);
    this.render(performance.now());
  }

  modelClick(event) {
    if (this.progress.fullRoster) return;
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    this.ray.setFromCamera(this.pointer, this.camera);
    if (!this.ray.intersectObject(this.avatar.body).some((hit) => hit.object.visible)) {
      this.taps = 0;
      return;
    }
    this.taps = event.timeStamp - this.lastTap <= 850 ? this.taps + 1 : 1;
    this.lastTap = event.timeStamp;
    if (this.taps !== 11) return;
    this.progress.fullRoster = true;
    this.progress.save();
    this.refresh();
    this.onChange();
  }

  render(now) {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    if (this.width !== w || this.height !== h) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.width = w;
      this.height = h;
    }
    this.avatar.root.rotation.y = 0.09 + Math.sin(now / 2400) * 0.17;
    this.renderer.render(this.scene, this.camera);
  }
}
