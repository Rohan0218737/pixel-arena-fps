# Pixel Arena FPS 3D

Multiplayer 3D First-Person Shooter realizzato con **Three.js** (frontend statico su Netlify) e **Node.js + Socket.io** (server realtime su Render).

## Struttura completa del repository
```text
pixel-arena-fps/
├── client/
│   ├── index.html
│   ├── css/
│   │   └── style.css
│   └── js/
│       ├── config.js
│       └── game.js
├── server/
│   ├── package.json
│   └── server.js
├── netlify.toml
├── render.yaml
├── package.json
└── README.md
```

## Deploy
- **Frontend (Netlify)**: cartella di pubblicazione `client` (già configurata in `netlify.toml`).
- **Backend (Render)**: comando di avvio `node server/server.js` (già configurato in `render.yaml`).
