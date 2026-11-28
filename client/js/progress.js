import { CONFIG } from './config.js';

const KEY = 'pixelArena.sessionRoster';
const count = (n) => Number.isSafeInteger(n) && n >= 0 ? n : 0;

export class SessionProgress {
  constructor() {
    let saved;
    try { saved = JSON.parse(sessionStorage.getItem(KEY)); } catch { /* memoria temporanea */ }
    this.kills = count(saved?.kills);
    this.deaths = count(saved?.deaths);
    this.fullRoster = saved?.fullRoster === true;
    const selected = CONFIG.FACES.find((item) => item.id === saved?.selected);
    this.selected = selected && this.available(selected) ? selected.id : CONFIG.FACES[0].id;
  }

  available(character) {
    return this.fullRoster || this.kills >= (character.kills ?? 0);
  }

  save() {
    try { sessionStorage.setItem(KEY, JSON.stringify(this)); } catch { /* resta disponibile in memoria */ }
  }

  record(kills, deaths) {
    if (!kills && !deaths) return;
    this.kills += kills;
    this.deaths += deaths;
    this.save();
  }
}
