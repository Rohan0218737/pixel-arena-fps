# Anti-cheat di Pixel Arena

Il server convalida movimento, munizioni, traiettoria e danni. Un aggiornamento anomalo
viene scartato o corretto. Le espulsioni automatiche richiedono violazioni ripetute di
movimento o traffico, così un singolo ritardo di rete non interrompe la partita.

| Controllo | Comportamento |
| --- | --- |
| Movimento | Verifica spostamento, velocità su più aggiornamenti, limiti dell’arena, collisioni e tempo in aria. Corregge il client se gli aggiornamenti scartati si ripetono. |
| Rete irregolare | Assorbe brevi arrivi di pacchetti in blocco. Dopo una pausa senza aggiornamenti il tempo in aria riparte dai nuovi campioni. |
| Spari | Il server ricava origine e direzione da posizione e mira raccolte nello stesso fotogramma. Blocca duplicati, cadenza eccessiva e spari durante la ricarica. |
| Danni | Verifica che la traiettoria raggiunga la hitbox senza attraversare ostacoli solidi. Usa la cronologia delle posizioni e il tempo di andata e ritorno misurato dal server. |
| Visibilità | Ogni giocatore riceve le coordinate dei bersagli visibili, con una breve tolleranza vicino agli angoli. Uno sparo da un giocatore occultato invia solo l’evento audio. |
| Spawn | Il server seleziona un punto ufficiale della mappa e invia la posizione di partenza al client. |

Il client e il server vanno pubblicati insieme per usare il nuovo formato degli spari.
Il pannello admin richiede `ADMIN_PASSWORD` sul server. I test automatici si avviano
con `npm test` dalla cartella `server`.
