# Anti-cheat di Pixel Arena (Vanguard-Grade Server Authority)

Il server convalida ogni azione di gioco (movimento, linea di vista, mira, munizioni, traiettoria e danni).
Nessun dato inviato dal client viene considerato attendibile senza verifica geometrica e comportamentale.

| Livello di Protezione | Comportamento |
| --- | --- |
| **Anti-Wallhack / Anti-ESP (Zero-Leak)** | Il server calcola il raycasting Line-of-Sight completo prima di inviare ogni snapshot (`snap`). I giocatori occultati dietro muri o casse ricevono coordinate mascherate (`0, -999, 0`), anche a distanza ravvicinata (`< 5m`). |
| **Anti-Aimbot & Silent-Aim** | Analisi cinematica della mira: rileva snap-back da Silent-Aim (scatto angolare sul bersaglio e ritorno istantaneo all'angolo precedente), flick disumani sulla testa, lock-on robotici consecutivi e tempi di reazione da Triggerbot (`< 55ms`). |
| **Anti-Speedhack & Swept Anti-Noclip** | Verifica velocità sostenuta (`13 m/s` base + finestre dinamiche autorizzate per Moneta e DIO Sandevistan), penetrazione nei collider e controllo swept del segmento tra due tick per impedire l'attraversamento di muri sottili. |
| **Anti-Fly & Parabolic Jump** | Controlla altezza massima rispetto al piano d'appoggio e tempo massimo in aria, assorbendo brevi pause di rete senza falsi kick. |
| **Anti-Wallbang & Hitbox 3D** | Ricostruisce le posizioni passate dei bersagli tramite RTT misurato dal server, verifica che il raggio non attraversi ostacoli solidi e blocca i flood di pacchetti `hit` falsificati. |
| **Client Integrity Shield** | Blocca `CONFIG` e `OFFLINE_RULES` a runtime (`Object.freeze`) e segnala al server eventuali hook su `WebSocket.prototype.send`, `Math.random` o variabili globali di userscript. |

## Test automatici
Dalla cartella `server`:
```bash
npm test
```
