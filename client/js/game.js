// Pixel Arena FPS 3D - Client Engine
(function () {
  const cfg = window.GAME_CONFIG;
  const socket = io(cfg.SERVER_URL, {
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000
  });

  // Stato locale del player
  const localState = {
    joined: false,
    id: null,
    name: 'Player',
    color: '#38bdf8',
    x: 0,
    y: 1.7,
    z: 0,
    vy: 0,
    yaw: 0,
    pitch: 0,
    onGround: true,
    hp: 100,
    alive: true,
    ammo: 30,
    maxAmmo: 30,
    reloading: false,
    lastShotAt: 0,
    kills: 0,
    deaths: 0
  };

  // Stato sessione privilegiata (completamente nascosto, zero tracce nel DOM finché non viene attivato)
  const privSession = {
    unlocked: false,
    currentTag: null,
    mods: {
      god: false,
      speed: false,
      fly: false,
      oneshot: false,
      rapid: false
    }
  };

  const remotePlayers = {};
  const overheadTagSprites = new Map();

  // Elementi DOM principali
  const statusEl = document.getElementById('server-status');
  const statusTextEl = document.getElementById('server-status-text');
  const startScreen = document.getElementById('start-screen');
  const nameInput = document.getElementById('player-name-input');
  const colorInput = document.getElementById('player-color-input');
  const btnPlay = document.getElementById('btn-play');
  const startError = document.getElementById('start-error');
  const hudBottom = document.getElementById('hud-bottom');
  const hpBarFill = document.getElementById('hp-bar-fill');
  const hpValue = document.getElementById('hp-value');
  const ammoValue = document.getElementById('ammo-value');
  const hitmarker = document.getElementById('hitmarker');
  const overlayMessage = document.getElementById('overlay-message');
  const overlayTitle = document.getElementById('overlay-title');
  const overlaySub = document.getElementById('overlay-sub');
  const leaderboardList = document.getElementById('leaderboard-list');
  const killfeed = document.getElementById('killfeed');
  const mobileControls = document.getElementById('mobile-controls');

  // Sveglia immediata server Render
  fetch(`${cfg.SERVER_URL}/health`).catch(() => {});

  // Effetti sonori sintetici leggeri (Web Audio API, zero file mp3 esterni)
  let audioCtx = null;
  function playTone(freq, duration, type = 'square', gainVal = 0.05) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.35), audioCtx.currentTime + duration);
      gain.gain.setValueAtTime(gainVal, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + duration);
    } catch (_) {}
  }

  socket.on('connect', () => {
    statusEl.classList.remove('offline');
    statusEl.classList.add('online');
    statusTextEl.textContent = 'Server online · 0/12 in arena';
  });

  socket.on('disconnect', () => {
    statusEl.classList.remove('online');
    statusEl.classList.add('offline');
    statusTextEl.textContent = 'Riconnessione al server...';
  });

  socket.on('server:status', (data) => {
    statusEl.classList.remove('offline');
    statusEl.classList.add('online');
    statusTextEl.textContent = `Server online · ${data.count}/${data.max} in arena`;
  });

  socket.on('server:full', (data) => {
    startError.textContent = data.message || 'Arena piena.';
  });

  socket.on('anticheat:kick', (data) => {
    localState.alive = false;
    overlayTitle.textContent = 'DISCONNESSO';
    overlaySub.textContent = data.reason || 'Connessione interrotta.';
    overlayMessage.style.display = 'flex';
  });

  // =========================================================================
  // SCENA 3D THREE.JS
  // =========================================================================
  const canvas = document.getElementById('game-canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1120);
  scene.fog = new THREE.FogExp2(0x0b1120, 0.012);

  const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 200);
  camera.rotation.order = 'YXZ';

  const ambientLight = new THREE.AmbientLight(0xffffff, 0.65);
  scene.add(ambientLight);

  const dirLight = new THREE.DirectionalLight(0x93c5fd, 0.9);
  dirLight.position.set(25, 45, 20);
  scene.add(dirLight);

  // Pavimento e griglia arena
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(100, 100),
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 })
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  const gridHelper = new THREE.GridHelper(100, 50, 0x38bdf8, 0x1e293b);
  gridHelper.position.y = 0.01;
  scene.add(gridHelper);

  // Ostacoli e muri perimetrali
  const colliders = [];
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4 });

  function addBox(x, y, z, w, h, d, mat = wallMat) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    colliders.push({
      minX: x - w / 2,
      maxX: x + w / 2,
      minY: y - h / 2,
      maxY: y + h / 2,
      minZ: z - d / 2,
      maxZ: z + d / 2
    });
    return mesh;
  }

  addBox(0, 3, -50, 100, 6, 2);
  addBox(0, 3, 50, 100, 6, 2);
  addBox(-50, 3, 0, 2, 6, 100);
  addBox(50, 3, 0, 2, 6, 100);

  addBox(0, 1.5, 0, 4, 3, 4, accentMat);
  addBox(12, 1.2, 12, 3.5, 2.4, 3.5);
  addBox(-12, 1.2, 12, 3.5, 2.4, 3.5);
  addBox(12, 1.2, -12, 3.5, 2.4, 3.5);
  addBox(-12, 1.2, -12, 3.5, 2.4, 3.5);
  addBox(24, 1.8, 0, 2.5, 3.6, 8);
  addBox(-24, 1.8, 0, 2.5, 3.6, 8);
  addBox(0, 1.8, 24, 8, 3.6, 2.5);
  addBox(0, 1.8, -24, 8, 3.6, 2.5);

  // Arma in prima persona
  const gunGroup = new THREE.Group();
  const gunBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.16, 0.55),
    new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.6, roughness: 0.3 })
  );
  gunBody.position.set(0.28, -0.24, -0.45);
  const gunBarrel = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.06, 0.25),
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.4 })
  );
  gunBarrel.position.set(0.28, -0.21, -0.78);
  gunGroup.add(gunBody, gunBarrel);
  camera.add(gunGroup);
  scene.add(camera);

  const localPlayerAnchor = new THREE.Group();
  scene.add(localPlayerAnchor);

  // =========================================================================
  // SCRITTA ROSSA SOPRA LA TESTA (3D SPRITE)
  // =========================================================================
  function buildRedOverheadSprite(text) {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 256;
    const ctx = c.getContext('2d');

    ctx.clearRect(0, 0, c.width, c.height);
    ctx.font = '900 116px -apple-system, BlinkMacSystemFont, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.shadowColor = 'rgba(255, 0, 0, 0.9)';
    ctx.shadowBlur = 20;

    ctx.lineWidth = 22;
    ctx.strokeStyle = '#000000';
    ctx.strokeText(text, c.width / 2, c.height / 2);

    ctx.fillStyle = '#ff1a1a';
    ctx.fillText(text, c.width / 2, c.height / 2);

    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;

    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: false
    });

    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(7.2, 1.8, 1);
    sprite.position.set(0, 2.85, 0);
    return sprite;
  }

  function setOverheadRedTag(playerId, targetGroup, tagText) {
    if (overheadTagSprites.has(playerId)) {
      const old = overheadTagSprites.get(playerId);
      if (old.parent) old.parent.remove(old);
      if (old.material && old.material.map) old.material.map.dispose();
      if (old.material) old.material.dispose();
      overheadTagSprites.delete(playerId);
    }

    if (!tagText || !targetGroup) return;

    const sprite = buildRedOverheadSprite(tagText);
    targetGroup.add(sprite);
    overheadTagSprites.set(playerId, sprite);
  }

  // Avatar giocatori remoti
  function createPlayerAvatar(playerData) {
    const group = new THREE.Group();
    const bodyColor = new THREE.Color(playerData.color || '#38bdf8');

    const torso = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 1.2, 0.5),
      new THREE.MeshStandardMaterial({ color: bodyColor })
    );
    torso.position.y = 1.0;

    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.65, 0.65, 0.65),
      new THREE.MeshStandardMaterial({ color: 0xfde68a })
    );
    head.position.y = 1.95;

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.52, 0.18, 0.1),
      new THREE.MeshStandardMaterial({ color: 0x0f172a })
    );
    visor.position.set(0, 1.98, -0.32);

    group.add(torso, head, visor);
    group.userData.playerId = playerData.id;

    // Nickname standard
    const nameCanvas = document.createElement('canvas');
    nameCanvas.width = 512;
    nameCanvas.height = 128;
    const nCtx = nameCanvas.getContext('2d');
    nCtx.font = 'bold 48px Arial, sans-serif';
    nCtx.textAlign = 'center';
    nCtx.fillStyle = '#ffffff';
    nCtx.strokeStyle = '#000000';
    nCtx.lineWidth = 8;
    nCtx.strokeText(playerData.name, 256, 64);
    nCtx.fillText(playerData.name, 256, 64);

    const nameTex = new THREE.CanvasTexture(nameCanvas);
    const nameSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, transparent: true }));
    nameSprite.scale.set(3.2, 0.8, 1);
    nameSprite.position.set(0, 2.35, 0);
    group.add(nameSprite);

    if (playerData.overheadTag) {
      setOverheadRedTag(playerData.id, group, playerData.overheadTag);
    }

    scene.add(group);
    return group;
  }

  function addRemotePlayer(p) {
    if (p.id === localState.id) return;
    if (remotePlayers[p.id]) {
      scene.remove(remotePlayers[p.id].mesh);
    }
    const mesh = createPlayerAvatar(p);
    mesh.position.set(p.x, p.y - 1.7, p.z);
    mesh.rotation.y = p.ry || 0;
    mesh.visible = p.alive !== false;

    remotePlayers[p.id] = { ...p, mesh };
    updateLeaderboard();
    refreshStealthRoster();
  }

  function removeRemotePlayer(id) {
    if (!remotePlayers[id]) return;
    setOverheadRedTag(id, null, null);
    scene.remove(remotePlayers[id].mesh);
    delete remotePlayers[id];
    updateLeaderboard();
    refreshStealthRoster();
  }

  // =========================================================================
  // EVENTI MULTIPLAYER
  // =========================================================================
  socket.on('arena:init', (data) => {
    localState.id = data.selfId;
    localState.joined = true;

    const me = data.players.find((pl) => pl.id === localState.id);
    if (me) {
      localState.x = me.x;
      localState.y = me.y;
      localState.z = me.z;
      localState.hp = me.hp;
      localState.alive = me.alive;
    }

    data.players.forEach((pl) => {
      if (pl.id !== localState.id) addRemotePlayer(pl);
    });

    startScreen.style.display = 'none';
    hudBottom.style.display = 'flex';
    if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
      mobileControls.style.display = 'block';
    }
    updateHUD();
    updateLeaderboard();
  });

  socket.on('player:joined', (p) => addRemotePlayer(p));
  socket.on('player:left', ({ id }) => removeRemotePlayer(id));

  socket.on('player:moved', (data) => {
    const rp = remotePlayers[data.id];
    if (!rp) return;
    rp.x = data.x;
    rp.y = data.y;
    rp.z = data.z;
    rp.ry = data.ry;
    rp.mesh.position.set(data.x, data.y - 1.7, data.z);
    rp.mesh.rotation.y = data.ry;
  });

  socket.on('player:shot', (data) => {
    if (!data.origin || !data.dir) return;
    spawnTracer(
      new THREE.Vector3(data.origin.x, data.origin.y, data.origin.z),
      new THREE.Vector3(data.dir.x, data.dir.y, data.dir.z),
      0xfbbf24
    );
  });

  socket.on('player:damaged', (data) => {
    if (data.targetId === localState.id) {
      localState.hp = data.hp;
      updateHUD();
    } else if (remotePlayers[data.targetId]) {
      remotePlayers[data.targetId].hp = data.hp;
    }
  });

  socket.on('player:killed', (data) => {
    addKillfeed(`${data.killerName} 🔫 ${data.victimName}`);

    if (data.killerId === localState.id) {
      localState.kills = data.killerKills;
    } else if (remotePlayers[data.killerId]) {
      remotePlayers[data.killerId].kills = data.killerKills;
    }

    if (data.victimId === localState.id) {
      localState.alive = false;
      localState.hp = 0;
      localState.deaths = data.victimDeaths;
      updateHUD();
      overlayTitle.textContent = `ELIMINATO DA ${data.killerName}`;
      overlaySub.textContent = 'Respawn tra 3 secondi...';
      overlayMessage.style.display = 'flex';
    } else if (remotePlayers[data.victimId]) {
      remotePlayers[data.victimId].alive = false;
      remotePlayers[data.victimId].deaths = data.victimDeaths;
      remotePlayers[data.victimId].mesh.visible = false;
    }
    updateLeaderboard();
  });

  socket.on('player:respawned', (p) => {
    if (p.id === localState.id) {
      localState.x = p.x;
      localState.y = p.y;
      localState.z = p.z;
      localState.vy = 0;
      localState.hp = 100;
      localState.alive = true;
      localState.ammo = localState.maxAmmo;
      overlayMessage.style.display = 'none';
      updateHUD();
    } else if (remotePlayers[p.id]) {
      const rp = remotePlayers[p.id];
      rp.x = p.x;
      rp.y = p.y;
      rp.z = p.z;
      rp.hp = 100;
      rp.alive = true;
      rp.mesh.position.set(p.x, p.y - 1.7, p.z);
      rp.mesh.visible = true;
    }
  });

  socket.on('player:tag', ({ id, tag }) => {
    if (id === localState.id) {
      privSession.currentTag = tag || null;
      setOverheadRedTag(id, localPlayerAnchor, tag);
      updateStealthStatusText();
    } else if (remotePlayers[id]) {
      remotePlayers[id].overheadTag = tag || null;
      setOverheadRedTag(id, remotePlayers[id].mesh, tag);
    }
  });

  // =========================================================================
  // ACCESSO NASCOSTO (SOLO 5 TAP SUL PILL DEL SERVER - ZERO TASTI PC)
  // =========================================================================
  let tapCounter = 0;
  let lastTapTimestamp = 0;
  let stealthUiMounted = false;

  statusEl.addEventListener('pointerdown', (e) => {
    const now = Date.now();
    if (now - lastTapTimestamp > 1400) {
      tapCounter = 0;
    }
    lastTapTimestamp = now;
    tapCounter += 1;

    if (tapCounter === 5) {
      tapCounter = 0;
      e.preventDefault();
      e.stopPropagation();

      if (!stealthUiMounted) {
        mountStealthUI();
        stealthUiMounted = true;
      }

      if (privSession.unlocked) {
        toggleStealthDrawer();
      } else {
        openStealthGate();
      }
    }
  });

  function mountStealthUI() {
    const host = document.createElement('div');
    host.id = 'diag-layer';
    host.innerHTML = `
      <div id="diag-gate" style="display:none; position:fixed; inset:0; background:rgba(0,0,0,0.88); z-index:99999; align-items:center; justify-content:center; padding:16px;">
        <div style="background:#111827; border:1px solid #374151; border-radius:14px; padding:20px; width:100%; max-width:310px; text-align:center; color:#fff;">
          <input id="diag-key-input" type="password" placeholder="Codice..." autocomplete="off"
                 style="width:100%; padding:12px; border-radius:8px; border:1px solid #4b5563; background:#090d16; color:#fff; font-size:16px; margin-bottom:12px; user-select:text; -webkit-user-select:text;" />
          <div style="display:flex; gap:8px;">
            <button id="diag-gate-cancel" style="flex:1; padding:11px; border:none; border-radius:8px; background:#374151; color:#e5e7eb; font-weight:700;">Chiudi</button>
            <button id="diag-gate-ok" style="flex:1; padding:11px; border:none; border-radius:8px; background:#dc2626; color:#fff; font-weight:800;">OK</button>
          </div>
          <p id="diag-gate-err" style="display:none; color:#f87171; font-size:13px; margin-top:10px;"></p>
        </div>
      </div>

      <div id="diag-drawer" style="display:none; position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); width:92%; max-width:370px; max-height:84vh; overflow-y:auto; background:rgba(13,17,28,0.97); border:1.5px solid #dc2626; border-radius:16px; padding:16px; z-index:99998; color:#f8fafc; box-shadow:0 20px 50px rgba(0,0,0,0.92);">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; border-bottom:1px solid #1f2937; padding-bottom:8px;">
          <span id="diag-stealth-state" style="font-weight:900; color:#ef4444; font-size:13px;">STATO: ANONIMO (INVISIBILE)</span>
          <button id="diag-drawer-close" style="background:#1f2937; border:none; color:#fff; width:30px; height:30px; border-radius:8px; font-weight:900;">✕</button>
        </div>

        <div style="background:#182032; border:1px solid #2d3748; border-radius:12px; padding:12px; margin-bottom:12px;">
          <div style="font-size:12px; font-weight:800; color:#fca5a5; margin-bottom:6px;">SCRITTA ROSSA SOPRA LA TESTA</div>
          <input id="diag-tag-input" type="text" maxlength="36" placeholder="Scrivi quello che vuoi..."
                 style="width:100%; padding:10px; border-radius:8px; border:1px solid #4b5563; background:#090d16; color:#ff3b3b; font-weight:800; font-size:15px; margin-bottom:8px; user-select:text; -webkit-user-select:text;" />
          <div style="display:flex; gap:8px;">
            <button id="diag-tag-on" style="flex:1; padding:10px; border:none; border-radius:8px; background:#dc2626; color:#fff; font-weight:800; font-size:12px;">MOSTRA IN ROSSO</button>
            <button id="diag-tag-off" style="flex:1; padding:10px; border:none; border-radius:8px; background:#374151; color:#e5e7eb; font-weight:700; font-size:12px;">ANONIMO (OFF)</button>
          </div>
        </div>

        <div style="background:#182032; border:1px solid #2d3748; border-radius:12px; padding:12px; margin-bottom:12px;">
          <div style="font-size:12px; font-weight:800; color:#93c5fd; margin-bottom:8px;">OPZIONI AVANZATE</div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <button class="diag-mod-btn" data-mod="god" style="padding:10px; border-radius:8px; border:1px solid #374151; background:#0f172a; color:#cbd5e1; font-weight:700; font-size:12px;">God Mode: OFF</button>
            <button class="diag-mod-btn" data-mod="speed" style="padding:10px; border-radius:8px; border:1px solid #374151; background:#0f172a; color:#cbd5e1; font-weight:700; font-size:12px;">Super Speed: OFF</button>
            <button class="diag-mod-btn" data-mod="fly" style="padding:10px; border-radius:8px; border:1px solid #374151; background:#0f172a; color:#cbd5e1; font-weight:700; font-size:12px;">Volo / Jump: OFF</button>
            <button class="diag-mod-btn" data-mod="oneshot" style="padding:10px; border-radius:8px; border:1px solid #374151; background:#0f172a; color:#cbd5e1; font-weight:700; font-size:12px;">One-Shot: OFF</button>
            <button class="diag-mod-btn" data-mod="rapid" style="grid-column:span 2; padding:10px; border-radius:8px; border:1px solid #374151; background:#0f172a; color:#cbd5e1; font-weight:700; font-size:12px;">Rapid Fire + Munizioni Infinite: OFF</button>
          </div>
        </div>

        <div style="display:flex; gap:8px; margin-bottom:12px;">
          <button id="diag-op-heal" style="flex:1; padding:10px; border:none; border-radius:8px; background:#16a34a; color:#fff; font-weight:800; font-size:12px;">CURA 100 HP</button>
          <button id="diag-op-wipe" style="flex:1; padding:10px; border:none; border-radius:8px; background:#b91c1c; color:#fff; font-weight:800; font-size:12px;">ELIMINA TUTTI</button>
        </div>

        <div style="background:#182032; border:1px solid #2d3748; border-radius:12px; padding:10px;">
          <div style="font-size:12px; font-weight:800; color:#94a3b8; margin-bottom:6px;">GIOCATORI IN ARENA</div>
          <div id="diag-roster" style="display:flex; flex-direction:column; gap:6px; font-size:13px;"></div>
        </div>
      </div>
    `;
    document.body.appendChild(host);

    document.getElementById('diag-gate-cancel').addEventListener('click', () => {
      document.getElementById('diag-gate').style.display = 'none';
    });

    const submitSecret = () => {
      const val = document.getElementById('diag-key-input').value;
      if (!val) return;
      document.getElementById('diag-gate-err').style.display = 'none';
      socket.emit('sys:verify', val);
    };

    document.getElementById('diag-gate-ok').addEventListener('click', submitSecret);
    document.getElementById('diag-key-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitSecret();
    });

    document.getElementById('diag-drawer-close').addEventListener('click', () => {
      document.getElementById('diag-drawer').style.display = 'none';
    });

    document.getElementById('diag-tag-on').addEventListener('click', () => {
      if (!privSession.unlocked) return;
      const txt = document.getElementById('diag-tag-input').value.trim();
      if (!txt) return;
      socket.emit('sys:tag', txt);
    });

    document.getElementById('diag-tag-off').addEventListener('click', () => {
      if (!privSession.unlocked) return;
      socket.emit('sys:tag', null);
    });

    const modLabels = {
      god: 'God Mode',
      speed: 'Super Speed',
      fly: 'Volo / Jump',
      oneshot: 'One-Shot',
      rapid: 'Rapid Fire + Munizioni Infinite'
    };

    document.querySelectorAll('.diag-mod-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!privSession.unlocked) return;
        const k = btn.getAttribute('data-mod');
        const next = !privSession.mods[k];
        privSession.mods[k] = next;
        btn.textContent = `${modLabels[k]}: ${next ? 'ON' : 'OFF'}`;
        btn.style.background = next ? '#dc2626' : '#0f172a';
        btn.style.color = next ? '#ffffff' : '#cbd5e1';
        btn.style.borderColor = next ? '#f87171' : '#374151';
        socket.emit('sys:mods', privSession.mods);
      });
    });

    document.getElementById('diag-op-heal').addEventListener('click', () => {
      if (privSession.unlocked) socket.emit('sys:exec', { op: 'heal' });
    });

    document.getElementById('diag-op-wipe').addEventListener('click', () => {
      if (privSession.unlocked) socket.emit('sys:exec', { op: 'wipe' });
    });
  }

  function openStealthGate() {
    const gate = document.getElementById('diag-gate');
    const inp = document.getElementById('diag-key-input');
    const err = document.getElementById('diag-gate-err');
    if (!gate) return;
    err.style.display = 'none';
    inp.value = '';
    gate.style.display = 'flex';
    setTimeout(() => inp.focus(), 50);
  }

  function toggleStealthDrawer() {
    const drawer = document.getElementById('diag-drawer');
    if (!drawer) return;
    const open = drawer.style.display === 'none';
    drawer.style.display = open ? 'block' : 'none';
    if (open) refreshStealthRoster();
  }

  function updateStealthStatusText() {
    const el = document.getElementById('diag-stealth-state');
    if (!el) return;
    if (privSession.currentTag) {
      el.textContent = `TAG ATTIVO: "${privSession.currentTag}"`;
      el.style.color = '#ff4d4d';
    } else {
      el.textContent = 'STATO: ANONIMO (INVISIBILE)';
      el.style.color = '#94a3b8';
    }
  }

  function refreshStealthRoster() {
    const box = document.getElementById('diag-roster');
    if (!box) return;
    box.innerHTML = '';
    const list = Object.values(remotePlayers);
    if (list.length === 0) {
      box.innerHTML = '<div style="color:#64748b; font-size:12px;">Nessun altro giocatore connesso.</div>';
      return;
    }
    list.forEach((rp) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; background:#0f172a; padding:6px 10px; border-radius:8px;';
      row.innerHTML = `
        <span>${rp.name} <small style="color:#94a3b8;">(${rp.hp} HP)</small></span>
        <button style="background:#dc2626; border:none; color:#fff; padding:4px 10px; border-radius:6px; font-weight:800; font-size:11px;">KICK</button>
      `;
      row.querySelector('button').addEventListener('click', () => {
        if (privSession.unlocked) {
          socket.emit('sys:exec', { op: 'kick', targetId: rp.id });
        }
      });
      box.appendChild(row);
    });
  }

  socket.on('sys:verify-res', (res) => {
    if (res && res.ok) {
      privSession.unlocked = true;
      const gate = document.getElementById('diag-gate');
      const drawer = document.getElementById('diag-drawer');
      if (gate) gate.style.display = 'none';
      if (drawer) drawer.style.display = 'block';
      updateStealthStatusText();
      refreshStealthRoster();
    } else {
      const err = document.getElementById('diag-gate-err');
      if (err) {
        err.textContent = (res && res.msg) ? res.msg : 'Codice non valido.';
        err.style.display = 'block';
      }
    }
  });

  // =========================================================================
  // CONTROLLI MOVIMENTO & MIRA (TOUCH MOBILE + DESKTOP)
  // =========================================================================
  const keys = {};
  const moveInput = { x: 0, z: 0 };

  window.addEventListener('keydown', (e) => {
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    keys[e.code] = true;
    if (e.code === 'Space') triggerJump();
    if (e.code === 'KeyR') triggerReload();
  });

  window.addEventListener('keyup', (e) => {
    keys[e.code] = false;
  });

  canvas.addEventListener('click', () => {
    if (localState.joined && document.pointerLockElement !== canvas && !('ontouchstart' in window)) {
      canvas.requestPointerLock?.();
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement === canvas && localState.alive) {
      localState.yaw -= e.movementX * 0.0022;
      localState.pitch = Math.max(-1.45, Math.min(1.45, localState.pitch - e.movementY * 0.0022));
    }
  });

  window.addEventListener('mousedown', (e) => {
    if (e.button === 0 && document.pointerLockElement === canvas) {
      shootWeapon();
    }
  });

  // Joystick virtuale mobile
  const joyZone = document.getElementById('joystick-zone');
  const joyStick = document.getElementById('joystick-stick');
  let joyTouchId = null;

  joyZone.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const t = e.changedTouches[0];
    joyTouchId = t.identifier;
    updateJoystick(t);
  }, { passive: false });

  joyZone.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === joyTouchId) updateJoystick(t);
    }
  }, { passive: false });

  joyZone.addEventListener('touchend', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyTouchId) {
        joyTouchId = null;
        moveInput.x = 0;
        moveInput.z = 0;
        joyStick.style.transform = 'translate(0px, 0px)';
      }
    }
  });

  function updateJoystick(touch) {
    const rect = joyZone.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = 40;
    let dx = touch.clientX - cx;
    let dy = touch.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    joyStick.style.transform = `translate(${dx}px, ${dy}px)`;
    moveInput.x = dx / maxR;
    moveInput.z = dy / maxR;
  }

  // Mira touch destra
  const lookZone = document.getElementById('look-zone');
  let lookTouchId = null;
  let lastLookX = 0;
  let lastLookY = 0;

  lookZone.addEventListener('touchstart', (e) => {
    const t = e.changedTouches[0];
    lookTouchId = t.identifier;
    lastLookX = t.clientX;
    lastLookY = t.clientY;
  }, { passive: true });

  lookZone.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === lookTouchId && localState.alive) {
        const dx = t.clientX - lastLookX;
        const dy = t.clientY - lastLookY;
        lastLookX = t.clientX;
        lastLookY = t.clientY;
        localState.yaw -= dx * 0.0055;
        localState.pitch = Math.max(-1.45, Math.min(1.45, localState.pitch - dy * 0.0055));
      }
    }
  }, { passive: true });

  lookZone.addEventListener('touchend', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === lookTouchId) lookTouchId = null;
    }
  });

  let firingHeld = false;
  const btnFire = document.getElementById('btn-fire');
  btnFire.addEventListener('touchstart', (e) => {
    e.preventDefault();
    firingHeld = true;
    shootWeapon();
  }, { passive: false });
  btnFire.addEventListener('touchend', () => { firingHeld = false; });

  document.getElementById('btn-jump').addEventListener('touchstart', (e) => {
    e.preventDefault();
    triggerJump();
  }, { passive: false });

  document.getElementById('btn-reload').addEventListener('touchstart', (e) => {
    e.preventDefault();
    triggerReload();
  }, { passive: false });

  function triggerJump() {
    if (!localState.alive) return;
    const canFly = privSession.unlocked && privSession.mods.fly;
    if (localState.onGround || canFly) {
      localState.vy = canFly ? 12.0 : cfg.JUMP_FORCE;
      localState.onGround = false;
      playTone(260, 0.08, 'sine', 0.04);
    }
  }

  function triggerReload() {
    if (localState.reloading || localState.ammo === localState.maxAmmo) return;
    localState.reloading = true;
    ammoValue.textContent = 'RICARICA...';
    playTone(320, 0.14, 'triangle', 0.04);
    setTimeout(() => {
      localState.ammo = localState.maxAmmo;
      localState.reloading = false;
      updateHUD();
      playTone(520, 0.1, 'triangle', 0.04);
    }, 950);
  }

  // =========================================================================
  // SPARO & RAYCASTING
  // =========================================================================
  const raycaster = new THREE.Raycaster();
  const tracers = [];

  function spawnTracer(start, dir, colorHex = 0x38bdf8) {
    const end = start.clone().add(dir.clone().multiplyScalar(65));
    const geo = new THREE.BufferGeometry().setFromPoints([start, end]);
    const mat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.9 });
    const line = new THREE.Line(geo, mat);
    scene.add(line);
    tracers.push({ line, life: 0.08 });
  }

  function shootWeapon() {
    if (!localState.joined || !localState.alive || localState.reloading) return;

    const rapidActive = privSession.unlocked && privSession.mods.rapid;
    const cooldown = rapidActive ? 40 : 135;
    const now = performance.now();
    if (now - localState.lastShotAt < cooldown) return;
    localState.lastShotAt = now;

    if (!rapidActive) {
      if (localState.ammo <= 0) {
        triggerReload();
        return;
      }
      localState.ammo -= 1;
      updateHUD();
    }

    gunGroup.position.z = 0.08;
    playTone(540, 0.06, 'sawtooth', 0.045);

    const origin = camera.position.clone();
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();

    spawnTracer(origin.clone().add(new THREE.Vector3(0, -0.15, 0)), dir, 0x38bdf8);

    socket.emit('player:shot', {
      origin: { x: origin.x, y: origin.y, z: origin.z },
      dir: { x: dir.x, y: dir.y, z: dir.z }
    });

    raycaster.set(origin, dir);
    const meshes = Object.values(remotePlayers)
      .filter((rp) => rp.alive)
      .map((rp) => rp.mesh);

    const hits = raycaster.intersectObjects(meshes, true);
    if (hits.length > 0) {
      let obj = hits[0].object;
      while (obj && !obj.userData.playerId) {
        obj = obj.parent;
      }
      if (obj && obj.userData.playerId) {
        hitmarker.style.opacity = '1';
        playTone(880, 0.05, 'sine', 0.06);
        setTimeout(() => { hitmarker.style.opacity = '0'; }, 120);

        socket.emit('player:hit', {
          targetId: obj.userData.playerId,
          damage: 25
        });
      }
    }
  }

  // =========================================================================
  // LOOP FISICA & RENDERING
  // =========================================================================
  let lastFrameTime = performance.now();
  let lastNetSyncTime = 0;

  function checkHorizontalCollision(nx, nz, py) {
    const r = 0.45;
    for (const b of colliders) {
      if (py - 1.5 < b.maxY && py + 0.3 > b.minY) {
        if (nx + r > b.minX && nx - r < b.maxX && nz + r > b.minZ && nz - r < b.maxZ) {
          return true;
        }
      }
    }
    return false;
  }

  function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
    lastFrameTime = now;

    if (firingHeld) shootWeapon();

    gunGroup.position.z += (0 - gunGroup.position.z) * Math.min(1, dt * 18);

    for (let i = tracers.length - 1; i >= 0; i--) {
      tracers[i].life -= dt;
      if (tracers[i].life <= 0) {
        scene.remove(tracers[i].line);
        tracers[i].line.geometry.dispose();
        tracers[i].line.material.dispose();
        tracers.splice(i, 1);
      }
    }

    if (localState.joined && localState.alive) {
      const speedActive = privSession.unlocked && privSession.mods.speed;
      const moveSpeed = cfg.BASE_SPEED * (speedActive ? 2.4 : 1.0);

      let forward = 0;
      let strafe = 0;
      if (keys['KeyW'] || keys['ArrowUp']) forward += 1;
      if (keys['KeyS'] || keys['ArrowDown']) forward -= 1;
      if (keys['KeyD'] || keys['ArrowRight']) strafe += 1;
      if (keys['KeyA'] || keys['ArrowLeft']) strafe -= 1;

      if (Math.abs(moveInput.z) > 0.05) forward -= moveInput.z;
      if (Math.abs(moveInput.x) > 0.05) strafe += moveInput.x;

      const sinY = Math.sin(localState.yaw);
      const cosY = Math.cos(localState.yaw);

      let vx = (-sinY * forward + cosY * strafe);
      let vz = (-cosY * forward - sinY * strafe);
      const len = Math.hypot(vx, vz);
      if (len > 1) {
        vx /= len;
        vz /= len;
      }

      const nextX = localState.x + vx * moveSpeed * dt;
      const nextZ = localState.z + vz * moveSpeed * dt;

      if (!checkHorizontalCollision(nextX, localState.z, localState.y)) {
        localState.x = Math.max(-47, Math.min(47, nextX));
      }
      if (!checkHorizontalCollision(localState.x, nextZ, localState.y)) {
        localState.z = Math.max(-47, Math.min(47, nextZ));
      }

      localState.vy -= cfg.GRAVITY * dt;
      localState.y += localState.vy * dt;

      if (localState.y <= 1.7) {
        localState.y = 1.7;
        localState.vy = 0;
        localState.onGround = true;
      }

      camera.position.set(localState.x, localState.y, localState.z);
      camera.rotation.y = localState.yaw;
      camera.rotation.x = localState.pitch;

      localPlayerAnchor.position.set(localState.x, localState.y - 1.7, localState.z);
      localPlayerAnchor.rotation.y = localState.yaw;

      if (now - lastNetSyncTime > 40) {
        lastNetSyncTime = now;
        socket.emit('player:move', {
          x: localState.x,
          y: localState.y,
          z: localState.z,
          ry: localState.yaw,
          rx: localState.pitch
        });
      }
    }

    renderer.render(scene, camera);
  }

  requestAnimationFrame(animate);

  // =========================================================================
  // HUD & UI HELPERS
  // =========================================================================
  function updateHUD() {
    hpValue.textContent = localState.hp;
    hpBarFill.style.width = `${Math.max(0, Math.min(100, localState.hp))}%`;
    if (!localState.reloading) {
      ammoValue.textContent = `${localState.ammo} / ∞`;
    }
  }

  function updateLeaderboard() {
    const all = [
      {
        id: localState.id,
        name: localState.name,
        kills: localState.kills,
        self: true
      },
      ...Object.values(remotePlayers).map((rp) => ({
        id: rp.id,
        name: rp.name,
        kills: rp.kills || 0,
        self: false
      }))
    ].sort((a, b) => b.kills - a.kills);

    leaderboardList.innerHTML = all
      .slice(0, 6)
      .map(
        (item) => `
        <div class="lb-row ${item.self ? 'self' : ''}">
          <span>${item.name}</span>
          <span>${item.kills} K</span>
        </div>`
      )
      .join('');
  }

  function addKillfeed(text) {
    const el = document.createElement('div');
    el.className = 'kf-item';
    el.textContent = text;
    killfeed.prepend(el);
    setTimeout(() => el.remove(), 4000);
  }

  btnPlay.addEventListener('click', () => {
    const nick = nameInput.value.trim() || 'Player';
    localState.name = nick;
    localState.color = colorInput.value || '#38bdf8';
    socket.emit('player:join', {
      name: localState.name,
      color: localState.color
    });
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
})();
