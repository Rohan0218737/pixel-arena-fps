# Pixel Arena

Sparatutto 3D multiplayer in prima persona, privato e leggero, con le facce dei compagni
sulla testa dei personaggi.

- **Client** (`client/`): sito statico in HTML, CSS e JavaScript con Three.js. Nessuna
  compilazione: si pubblica su **Netlify** così com'è.
- **Server** (`server/`): Node.js con Socket.io (WebSocket). Si pubblica su **Render**.

## Cosa c'è dentro

- Visuale in prima persona: movimento **WASD**, mouse con **Pointer Lock**, **click sinistro**
  per sparare proiettili visibili. In più: salto, corsa, ricarica, classifica.
- Mappa unica generata via codice: terreno, mura di cinta con torri, ostacoli e alberi fatti
  di cubi e cilindri, texture in pixel art disegnate dal codice.
- Selettore 3D a rotella con sei skin. Si parte con Moneta e si sbloccano gli altri
  personaggi a 5, 15, 30, 40 e 100 eliminazioni. Kill, morti e personaggio scelto
  restano nella sessione della scheda. Le eliminazioni dei manichini offline contano nel totale.
- Multiplayer in tempo reale: posizioni (X, Y, Z), rotazioni, spari, danni, salute,
  eliminazioni e rientro in campo. Salute e punteggi li decide il server.
- Prova offline con manichini (uno per faccia) per controllare le foto senza server.
- Comandi a schermo per provare il gioco dal telefono.
- Arena privata: codice di accesso facoltativo e limite ai siti che possono collegarsi.

## Struttura

```
pixel-arena-fps/
├── README.md
├── netlify.toml            pubblica client/ su Netlify
├── render.yaml             crea il servizio su Render da server/
├── client/                 FRONT-END (Netlify)
│   ├── index.html
│   ├── css/style.css       menu, interfaccia di gioco, comandi touch
│   ├── js/
│   │   ├── config.js       <- indirizzo del server, facce, sensibilità, velocità
│   │   ├── main.js         avvio e ciclo di gioco
│   │   ├── net.js          collegamento Socket.io
│   │   ├── world.js        la mappa (terreno, mura, ostacoli, alberi, cielo)
│   │   ├── textures.js     texture pixel art disegnate via codice
│   │   ├── collision.js    collisioni con la mappa
│   │   ├── player.js       giocatore locale: movimento e telecamera
│   │   ├── input.js        tastiera, mouse, Pointer Lock
│   │   ├── touch.js        levetta e pulsanti per il telefono
│   │   ├── weapon.js       arma in prima persona, caricatore, ricarica
│   │   ├── projectiles.js  proiettili
│   │   ├── avatar.js       il modello standard del personaggio
│   │   ├── faces.js        le facce: dal PNG alla testa
│   │   ├── remotes.js      gli altri giocatori, movimento reso fluido
│   │   ├── effects.js      particelle
│   │   ├── audio.js        suoni sintetizzati (nessun file audio)
│   │   ├── hud.js          salute, munizioni, eliminazioni, classifica
│   │   ├── menu.js         menu iniziale
│   │   └── offline.js      prova offline con i manichini
│   ├── assets/faces/       <- le foto PNG dei compagni
│   └── vendor/             Three.js e client Socket.io (già inclusi)
└── server/                 BACK-END (Render)
    ├── package.json
    ├── server.js           avvio: HTTP + Socket.io
    └── src/
        ├── config.js       <- regole di gioco (danni, cadenza, tempi) e variabili
        ├── game.js         logica: ingresso, posizioni, spari, danni, punteggi
        └── validate.js     controlli sui dati ricevuti
```

## Prova in locale

Serve [Node.js](https://nodejs.org) dalla versione 20 alla 24.

```bash
# terminale 1: server di gioco su http://localhost:3000
cd server
npm ci
npm start

# terminale 2: sito del gioco su http://localhost:8080
npx serve client -l 8080
```

Apri `http://localhost:8080` in due schede. Da un altro dispositivo della stessa rete
apri `http://IP-DEL-PC:8080`. In locale il client si collega allo stesso indirizzo
sulla porta 3000. Su un sito pubblico usa invece `SERVER_URL` in `client/js/config.js`.

Per eseguire i test automatici del server, usa `npm test` dalla cartella `server`.

**Dal telefono con Acode:** apri `client/index.html` con l'anteprima integrata. Senza server
puoi usare **Prova offline**. Per collegarti al server Render dal telefono, apri il
sito pubblico dopo aver impostato il suo `SERVER_URL`. Aprire il file direttamente
(`file://`) non funziona: i moduli JavaScript richiedono un indirizzo `http://`.

## Pubblicazione

Sia Render sia Netlify pubblicano da un repository Git: carica l'intero progetto
(con `client/` e `server/`) su un repository GitHub.

### 1. Server su Render

1. Su [render.com](https://render.com): **New → Web Service** e scegli il repository.
2. Imposta:

   | Campo | Valore |
   |---|---|
   | Root Directory | `server` |
   | Build Command | `npm install` |
   | Start Command | `npm start` |
   | Instance Type | Free |

3. A pubblicazione finita Render mostra l'indirizzo, ad esempio
   `https://pixel-arena-server.onrender.com`. Aprendolo nel browser deve comparire
   `"status": "online"`.

In alternativa **New → Blueprint**: il file `render.yaml` compila da solo i campi qui sopra.

### 2. Collega il client al server

In `client/js/config.js` scrivi l'indirizzo di Render, senza barra finale:

```js
SERVER_URL: 'https://pixel-arena-server.onrender.com',
```

Salva e carica la modifica sul repository.

### 3. Client su Netlify

1. Su [netlify.com](https://www.netlify.com): **Add new site → Import an existing project**
   e scegli lo stesso repository.
2. Non serve impostare nulla: `netlify.toml` indica già la cartella da pubblicare
   (`client`) e non c'è alcun comando di build.
3. Il gioco è online all'indirizzo `https://NOME-SITO.netlify.app`: è il link da dare ai compagni.

Se preferisci il caricamento manuale ([Netlify Drop](https://app.netlify.com/drop)),
trascina la cartella `client` (una cartella, non lo ZIP).

### 4. Rendi l'arena privata (facoltativo)

Su Render, nella pagina del servizio → **Environment**, puoi aggiungere:

| Variabile | A cosa serve | Esempio |
|---|---|---|
| `CLIENT_ORIGIN` | Solo questi siti possono collegarsi (più indirizzi separati da virgola). Vuota = tutti. | `https://NOME-SITO.netlify.app` |
| `ACCESS_CODE` | Codice da digitare nel menu per entrare. Vuota = ingresso libero. | `quinta-b-2026` |
| `MAX_PLAYERS` | Numero massimo di giocatori (predefinito 12). | `8` |
| `ADMIN_PASSWORD` | Password nuova e privata, lunga al massimo 128 caratteri. Vuota = accesso admin disattivato. | Impostala solo sul server |

Se imposti `CLIENT_ORIGIN` anche sul server locale, aggiungi alla lista l’indirizzo
del client (ad esempio `http://localhost:8080`).

## Le facce dei compagni

1. Prepara una foto per compagno: **PNG con sfondo trasparente**, meglio se quadrata
   (256×256 o 512×512) con il viso che riempie l'immagine.
2. Copia i file in `client/assets/faces/` (ad esempio `marco.png`).
3. Elencali in `client/js/config.js`:

   ```js
   FACES: [
     { id: 'marco', name: 'Marco', file: 'marco.png' },
     { id: 'giulia', name: 'Giulia', file: 'giulia.png' },
   ],
   ```

   `id` è un nome breve senza spazi (lettere, numeri, `-`, `_`), `name` è ciò che si legge nel menu.

La foto finisce sul lato frontale della testa. Dalla foto il gioco ricava anche il colore
dei capelli e della pelle, con cui riempie le zone trasparenti e colora gli altri lati della
testa. Se un file manca compare una faccina di riserva. I sei PNG inclusi sono associati ai personaggi del selettore.

Usa **Prova offline** per vedere subito il risultato: ogni faccia diventa un manichino.

## Loadout di Moneta

Moneta usa la pistola normale condivisa con gli altri personaggi. Con **E** usa
l'unica injection della vita in corso e recupera fino a 20 HP. A vita piena
l'injection resta disponibile. Con **Q** lancia la moneta dorata, che sale e poi
torna verso il personaggio. All'impatto ottiene +40% di velocità e riceve il 10%
di danni in meno dai proiettili per 5 secondi. La ricarica di 20 secondi parte
dal lancio. Su telefono sono disponibili i pulsanti **Abilità** e **Cura**.

## Loadout di Mesh

Mesh parte con l'**AK-47 verde** (30 colpi, 24 danni al corpo, uno sparo ogni
180 ms) e un **revolver** (6 colpi, 32 danni al corpo, uno sparo ogni 320 ms).
Usa la rotella, **1 / 2** o i pulsanti a schermo per cambiare slot. Con l'AK
equipaggiato, **F** colpisce corpo a corpo con il calcio dell'arma.

Con **Q** Mesh si immobilizza e medita per 3 secondi. Lo scudo lascia passare il
5% del danno e al termine restituisce il 30% dei danni originali con proiettili
riflessi. La copertura ferma il rimbalzo. La ricarica è di 20 secondi dal lancio.
Con **E** usa una sola injection celeste da 30 HP per vita.

## Loadout di DIO

- **1** Minigun. Caricatore da 100, 5 danni a colpo e alta cadenza.
- **2** Lanciarazzi. Quattro razzi per vita. L'impatto diretto vale 100 danni.
  L'esplosione infligge 90 danni fino a 1,5 m, 40 fino a 3,5 m e 10 fino a 5,5 m.
  Gli ostacoli interrompono il razzo e schermano l'area dietro di loro.
- **3 / 4** Una fumogena e una flashbang per vita. La rotella e i pulsanti touch
  scorrono tutti e quattro gli slot. Si lancia con il tasto di fuoco.
- **E** Injection rossa. Ripristina salute e i 100 punti dello scudo balistico.
- **Q** Sandevistan. +85% alla velocità per 5 secondi e scia viola/celeste.
  Ricarica di 30 secondi dall'attivazione.

## Schermo intero e personalizzazione

Su mobile il gioco chiede lo schermo intero quando entri in partita. Puoi
attivarlo anche dal menu iniziale e dalla pausa. Se il browser iPhone
mantiene le sue barre, apri il sito in Safari e usa **Condividi → Aggiungi
alla schermata Home → Apri come app web**. Apri il gioco dall'icona nella
Home. Su Android puoi usare anche **Installa app** dal browser se disponibile.
Per installare da un altro dispositivo usa un indirizzo HTTPS.

Apri **Personalizza tasti** dal menu iniziale o dalla pausa. Nell'editor Touch
trascina le levette e i pulsanti sull'anteprima. La posizione si salva
automaticamente, separatamente per verticale e orizzontale. Nella scheda
**Tastiera e mouse** seleziona un'azione e premi il nuovo tasto. Per assegnare
un pulsante del mouse, clicca di nuovo sul comando con quel pulsante.
Puoi ripristinare le impostazioni predefinite da ciascuna scheda.

## Comandi predefiniti

| Azione | PC | Telefono |
|---|---|---|
| Muoversi | `W` `A` `S` `D` o frecce | levetta di movimento |
| Guardarsi attorno | mouse | trascina sul pad di mira o sullo sfondo |
| Sparare | click sinistro (tenuto = raffica) | pulsante rosso |
| Saltare | `Spazio` | pulsante ▲ |
| Correre | `Shift` | levetta fino in fondo |
| Ricaricare | `R` | pulsante R |
| Classifica | `Tab` (tenuto) | pulsante # |
| Audio sì/no | `M` | nel menu di pausa |
| Pausa | `P` o `Esc` | pulsante II |

Nel menu di pausa ogni giocatore regola la propria sensibilità della visuale.

## Personalizzare il gioco

| Cosa | Dove |
|---|---|
| Danni, salute, cadenza di tiro, velocità dei proiettili, tempo di rientro, massimo giocatori | `server/src/config.js` (`RULES`) |
| Velocità di movimento, salto, gravità, caricatore, campo visivo, ombre, volume | `client/js/config.js` |
| Disposizione di ostacoli, casse, barili e punti di ingresso | `client/js/world.js` (`QUARTER`: un quarto di mappa, ripetuto quattro volte) |
| Colori e proporzioni del personaggio | `client/js/avatar.js` |
| Aspetto dell'arma | `client/js/weapon.js` |
| Colori dell'interfaccia | `client/css/style.css` (variabili in `:root`) |

Le regole di `server/src/config.js` arrivano ai client quando entrano in arena: basta
ripubblicare il server. Le regole della prova offline sono in fondo a `client/js/config.js`.

## Come funziona il multiplayer

- Il client aggiorna posizione e sguardo a circa 20 Hz. Il server valida lo stato e
  invia fotografie (`snap`) personalizzate per ciò che ogni giocatore può vedere. Il client
  interpola la posizione degli altri giocatori con un ritardo di 100 ms.
- Client e server generano la geometria dell’arena. Per ogni sparo il server calcola la
  traiettoria dalla posizione e dalla mira dello stesso fotogramma. Il client mostra il
  proiettile subito e segnala eventuali impatti. Il server verifica portata, hitbox e
  ostacoli prima di applicare il danno. Vedi [ANTICHEAT.md](ANTICHEAT.md).
- A salute zero il server annuncia l'eliminazione (`died`), aggiorna i punteggi e dopo
  3 secondi accetta il rientro (`spawn` → `spawned`) nel punto più lontano dagli avversari.

| Evento | Direzione | Contenuto |
|---|---|---|
| `join` | client → server | nome, faccia, codice; risposta con regole ed elenco giocatori |
| `spawn` / `spawned` | client → server / server → tutti | punto di ingresso in campo |
| `state` | client → server | `[x, y, z, imbardata, inclinazione]` |
| `snap` | server → tutti | posizioni di tutti i giocatori vivi |
| `shoot` / `shot` | client → server / server → altri | ID e orientamento al momento dello sparo, traiettoria verificata |
| `state:corrected` / `weapon:sync` | server → client | Correzione della posizione o del caricatore |
| `hit` | client → server | proiettile, bersaglio, colpo alla testa |
| `damaged`, `died` | server → tutti | salute rimasta, autore, punteggi |
| `playerJoined`, `playerLeft`, `lobby` | server → tutti | ingressi, uscite, giocatori presenti |

## Piano gratuito di Render: cosa aspettarsi

- Dopo 15 minuti senza traffico il servizio si addormenta; il primo collegamento successivo
  lo risveglia in circa un minuto. Nel menu compare «Server non raggiungibile, nuovo
  tentativo…» finché non è pronto, poi il pulsante di ingresso si attiva da solo.
- Finché almeno un giocatore è collegato il servizio resta sveglio.
- Render può riavviare il servizio in qualsiasi momento: i giocatori vengono ricollegati
  automaticamente, i punteggi ripartono da zero.

## Problemi comuni

| Sintomo | Soluzione |
|---|---|
| «Server non configurato» nel menu | Scrivi l'indirizzo di Render in `SERVER_URL` (`client/js/config.js`) e ripubblica. |
| «Server non raggiungibile» che non passa | In locale prova `http://localhost:3000/healthz`. Sul sito pubblico apri l’indirizzo Render e controlla `SERVER_URL` e `CLIENT_ORIGIN`. |
| Pagina bianca aprendo `index.html` | Il file è stato aperto come `file://`: usa l'anteprima di Acode o un server locale. |
| Una faccia non compare | Controlla che il nome del file in `FACES` sia identico a quello in `assets/faces/` (maiuscole comprese). |
| Dopo un aggiornamento qualcuno vede la versione vecchia | Ricaricare la pagina; client diversi con mappe diverse vedono muri in posti diversi. |
| Il mouse non si blocca | Clicca su «Riprendi»; dopo `Esc` il browser impone circa un secondo di attesa. |

## Librerie incluse

- [three.js](https://threejs.org) r187, licenza MIT. `client/vendor/three.module.min.js` è la
  build ufficiale (`three.module.js` + `three.core.js`) unita e minimizzata con esbuild. Per
  aggiornarla: `npm install three esbuild` e poi
  `npx esbuild node_modules/three/build/three.module.js --bundle --minify --format=esm --outfile=client/vendor/three.module.min.js`.
- [Socket.IO](https://socket.io) 4.8.4, licenza MIT: `client/vendor/socket.io.esm.min.js`
  (dal pacchetto `socket.io-client`) nel client, pacchetto `socket.io` nel server.

I testi delle licenze sono in `client/vendor/`.

## Aggiornamento grafico e di giocabilità

- In pausa, **Risoluzione di gioco** permette di scegliere Automatica, Nitida o Leggera.
  La modalità automatica cambia la risoluzione interna, non la frequenza degli aggiornamenti di rete.
- I segni sul terreno indicano ingressi e corsie. Le ombre di contatto rimangono visibili anche su touch.
- Il salto si attiva alla pressione. Una pressione appena prima dell'atterraggio resta valida per
  115 ms; dopo il bordo di una piattaforma la tolleranza è di 75 ms. La velocità di salto non cambia.
- Parti mobili, posa di corsa e rinculo delle armi sono effetti visivi: le traiettorie online
  continuano a essere calcolate dal server.
- Il client aggiornato richiede uno spawn automatico. Pubblicare **prima il server**, poi il client.
  Il server continua ad accettare le richieste di spawn dei client precedenti.
