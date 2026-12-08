// Connexion WebSocket (reconnexion auto, ping/RTT, file de logs hors-ligne).
import { log, setSink } from './logger.js';

export class Net {
  constructor() {
    this.ws = null;
    this.handlers = new Map();
    this.connected = false;
    this.rtt = null;
    this.fps = null;
    this.clockOffset = 0;    // ms : heure du SERVEUR − heure locale (animations synchronisées entre tous les clients)
    this.clockRtt = Infinity;
    this.epoch = 0;          // ms : démarrage du serveur. Les animations comptent à partir de là (nombres petits = précision GPU en float32)
    this.retry = 0;
    this.pending = [];       // logs en attente pendant une coupure
    this.hello = null;
    this.timers = [];
    setSink((level, cat, msg, data) => {
      const m = { t: 'log', level, cat, msg, data: data == null ? undefined : String(data).slice(0, 700) };
      if (this.connected) this.send(m);
      else if (level !== 'debug') { this.pending.push(m); if (this.pending.length > 40) this.pending.shift(); }
    });
  }

  on(type, fn) { this.handlers.set(type, fn); return this; }

  connect(hello) {
    this.hello = hello;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${location.host}/ws`;
    let ws;
    try { ws = new WebSocket(url); } catch (err) {
      log('error', 'net', `WebSocket impossible: ${err.message}`, { send: false });
      return this.scheduleRetry();
    }
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.retry = 0;
      this.send({ ...this.hello, t: 'hello' });
      log('info', 'net', 'Connecté au serveur', { send: false });
      this.handlers.get('open')?.();
      for (const m of this.pending.splice(0)) this.send(m);
      this.startPing();
    };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.t === 'pong') {
        this.rtt = Math.round(performance.now() - msg.ts);
        // Synchronisation d'horloge (méthode de Cristian) : le serveur a lu son heure à mi-chemin de l'aller-retour.
        // On garde l'échantillon au RTT le plus court (le moins perturbé), avec un lissage doux.
        if (msg.st && this.rtt <= this.clockRtt * 1.5 + 5) {
          const off = msg.st + this.rtt / 2 - Date.now();
          this.clockOffset = this.clockRtt === Infinity ? off : this.clockOffset * 0.7 + off * 0.3;
          this.clockRtt = Math.min(this.clockRtt * 1.1, this.rtt) || this.rtt;
        }
        this.send({ t: 'stats', rtt: this.rtt, fps: this.fps });
        return;
      }
      try { this.handlers.get(msg.t)?.(msg); }
      catch (err) { log('error', 'net', `Handler "${msg.t}": ${err.message}`, { data: err.stack }); }
    };
    ws.onerror = () => { /* le détail arrive via onclose */ };
    ws.onclose = (ev) => {
      const was = this.connected;
      this.connected = false;
      this.rtt = null;
      this.stopPing();
      if (was) log('warn', 'net', `Connexion perdue (code ${ev.code})`, { send: false });
      this.handlers.get('close')?.();
      this.scheduleRetry();
    };
  }

  /** Heure du serveur (ms). */
  serverNow() { return Date.now() + this.clockOffset; }

  /** Première estimation, dès le `welcome` (avant le premier ping). */
  syncFromWelcome(serverTime, epoch) {
    if (Number.isFinite(epoch)) this.epoch = epoch;
    if (Number.isFinite(serverTime) && this.clockRtt === Infinity) this.clockOffset = serverTime - Date.now();
  }

  /** Secondes écoulées depuis le démarrage du serveur : LE temps des animations (identique chez tous les clients). */
  animTime() { return (this.serverNow() - this.epoch) / 1000; }

  scheduleRetry() {
    const delay = Math.min(5000, 500 * 2 ** this.retry++);
    setTimeout(() => this.connect(this.hello), delay);
  }

  startPing() {
    this.stopPing();
    const ping = () => this.send({ t: 'ping', ts: performance.now() });
    ping();
    this.timers.push(setInterval(ping, 2000));
  }
  stopPing() { this.timers.splice(0).forEach(clearInterval); }

  send(obj) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(obj));
  }
}
