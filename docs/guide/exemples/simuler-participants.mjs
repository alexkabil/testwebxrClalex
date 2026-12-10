// Participants SIMULÉS pour les exemples du guide (chapitres 7a, 7b, 7d). Ce ne sont PAS des personnes : ce sont des programmes qui se
// connectent au serveur par le même WebSocket qu’un navigateur, déclarent un appareil (ordinateur, smartphone, casque), marchent un peu,
// puis exécutent la procédure « TrouverLesCibles » (Chercher → Evaluer → Etiqueter) avec des durées différentes selon l’appareil.
// Ils servent à produire de vraies sorties (enregistrement, analyse, CSV) sans avoir besoin de plusieurs personnes ni de casque.
//
// Usage :
//   node docs/guide/exemples/simuler-participants.mjs --serveur http://localhost:8080 --participants "Alice:computer,Bruno:xr-headset,Chloe:smartphone"
// Options :
//   --serveur <url>        adresse HTTP du serveur (défaut http://localhost:8080)
//   --participants <liste> « Nom:appareil » séparés par des virgules ; appareil = computer, smartphone, tablet, xr-headset (défaut : 4 participants)
//   --rythme <x>           multiplie toutes les durées (0.5 = deux fois plus vite ; défaut 1)
//   --decalage <n>         décale le premier objet visé (obj-0, obj-3, obj-6… deviennent obj-<n>, obj-<n+3>…) ; sert à éviter l’objet d’un agent
//   --attente <s>          attend au plus ce temps le démarrage de la procédure (défaut 120)
//   --demarrer             démarre lui-même la procédure (équivalent du bouton « ▶ Démarrer » du monitoring)
// Ce script n’est pas utilisé par l’application : il n’appartient qu’au guide.
import { WebSocket } from 'ws';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : def; };
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = arg('serveur', 'http://localhost:8080').replace(/\/$/, '');
const WS_URL = `${BASE.replace(/^http/, 'ws')}/ws`;
const RYTHME = Number(arg('rythme', '1')) || 1;
const DECALAGE = Number(arg('decalage', '0')) || 0;
const ATTENTE_S = Number(arg('attente', '120'));
const LISTE = arg('participants', 'Alice:computer,Bruno:xr-headset,Chloe:smartphone,Dan:xr-headset').split(',').map((s) => { const [name, kind = 'computer'] = s.split(':'); return { name: name.trim(), kind: kind.trim() }; });

const SYS = {
  'computer': { kind: 'computer', caps: ['pointer:mouse', 'locomotion:keyboard', 'display:2d', 'text-input', 'audio'] },
  'smartphone': { kind: 'smartphone', caps: ['pointer:touch', 'locomotion:touch-joystick', 'display:2d', 'text-input', 'audio'] },
  'tablet': { kind: 'tablet', caps: ['pointer:touch', 'locomotion:touch-joystick', 'display:2d', 'text-input', 'audio'] },
  'xr-headset': { kind: 'xr-headset', caps: ['pointer:ray6dof', 'locomotion:teleport', 'locomotion:joystick', 'hands:controllers', 'display:stereo', 'haptics', 'audio'] },
};
// Durées (secondes) de Chercher, Evaluer, Etiqueter : un casque met plus de temps à viser, un smartphone à régler les valeurs.
const DUREES = { 'computer': [3, 1.5, 1.5], 'smartphone': [4.5, 2.5, 3], 'tablet': [4, 2, 2.5], 'xr-headset': [6, 2, 2] };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);

class Participant {
  constructor(name, kind, index) {
    this.name = name; this.kind = kind; this.index = index; this.msgs = []; this.pos = { x: -5 + index * 2, z: 6 };
    this.ws = new WebSocket(WS_URL);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => this.send({ t: 'hello', name, device: kind === 'xr-headset' ? 'xr' : 'desktop', token: `sim-${name}`, ua: 'simulateur-du-guide', system: SYS[kind] }));
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.id = m.id; resolve(); } });
      this.ws.on('error', reject);
    });
  }
  send(o) { if (this.ws.readyState === 1) this.ws.send(J(o)); }
  pose() { this.send({ t: 'pose', h: [this.pos.x, 1.6, this.pos.z, 0, 0, 0, 1], c: [] }); }
  /** Marche en ligne droite vers (x, z) à ~1,4 m/s, position envoyée 5 fois par seconde (comme le client). */
  async walkTo(x, z) {
    const dist = Math.hypot(x - this.pos.x, z - this.pos.z), steps = Math.max(1, Math.round((dist / 1.4) * 5 * RYTHME));
    const dx = (x - this.pos.x) / steps, dz = (z - this.pos.z) / steps;
    for (let i = 0; i < steps; i++) { this.pos.x += dx; this.pos.z += dz; this.pose(); await sleep(200); }
  }
  teleportTo(x, z) { this.pos = { x, z }; this.send({ t: 'log', level: 'info', cat: 'locomotion', msg: 'téléportation', data: J({ x, z, via: 'right' }) }); this.pose(); }
  stepMsgs() { return this.msgs.filter((m) => m.t === 'step'); }
  async waitStep(pred, ms) { const end = Date.now() + ms; while (Date.now() < end) { const m = this.stepMsgs().find(pred); if (m) return m; await sleep(50); } return null; }
  async run() {
    await this.ready;
    this.pose();
    if (this.kind === 'xr-headset') this.send({ t: 'mode', mode: 'vr', system: SYS['xr-headset'] });   // le casque passe en VR (page 2D → session immersive)
    log(this, `connecté (${this.kind}, ${this.id})`);
    const start = await this.waitStep((m) => m.status === 'start' && m.step === 'Chercher', ATTENTE_S * 1000);
    if (!start) { log(this, 'la procédure n’a pas démarré : abandon'); return this.close(); }
    const facteur = [1, 1.1, 0.9, 1.25][this.index % 4];                                       // chacun a son propre rythme
    const [dChercher, dEvaluer, dEtiqueter] = (DUREES[this.kind] || DUREES.computer).map((d) => d * 1000 * RYTHME * facteur);
    const obj = `obj-${(DECALAGE + this.index * 3) % 24}`, ox = -6 + this.index * 3, oz = -4;                       // chacun son objet : pas de prise de contrôle
    log(this, `procédure démarrée, cherche ${obj}`);
    if (this.kind === 'xr-headset') { await this.walkTo(this.pos.x, this.pos.z - 2); this.teleportTo(ox, oz + 2); }   // le casque se téléporte
    else await this.walkTo(ox, oz + 2);
    await sleep(dChercher / 2);
    this.send({ t: 'select', id: obj }); log(this, `sélectionne ${obj}`);
    await sleep(dChercher / 2);
    this.send({ t: 'setParam', id: obj, key: 'found', value: true }); log(this, 'règle « Trouvé »');
    await sleep(dEvaluer);
    if (this.index % 4 === 3) {                                                                  // le 4e participant hésite : il prend un autre objet puis le repose (deux détours mesurés)
      const autre = `obj-${(DECALAGE + this.index * 3 + 1) % 24}`;
      this.send({ t: 'select', id: autre }); log(this, `hésite : prend ${autre}`);
      await sleep(800 * RYTHME);
      this.send({ t: 'deselect', id: autre });
    }
    await sleep(dEtiqueter / 2);
    this.send({ t: 'setParam', id: obj, key: 'tag', value: this.index % 2 ? 'decoy' : 'target' }); log(this, 'donne une étiquette');
    const end = await this.waitStep((m) => m.status === 'end', 5000);
    log(this, end ? `procédure terminée : ${end.result}, ${(end.durationMs / 1000).toFixed(1)} s` : 'fin de procédure non reçue');
    await sleep(1500);
    this.send({ t: 'deselect', id: obj });
    await sleep(400);
    this.close();
  }
  close() { try { this.ws.close(); } catch { /* déjà fermé */ } }
}

const t0 = Date.now();
function log(p, text) { console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s] ${p.name.padEnd(7)} ${text}`); }

const players = LISTE.map((p, i) => new Participant(p.name, p.kind, i));
console.log(`${players.length} participants simulés (ce ne sont pas des personnes) → ${WS_URL}`);
if (flag('demarrer')) {
  await Promise.all(players.map((p) => p.ready));
  await sleep(500);
  const r = await fetch(`${BASE}/api/proc/start`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'xr-monitor' }, body: J({ procedure: 'TrouverLesCibles' }) });
  console.log(`procédure démarrée par le script : HTTP ${r.status}`);
}
await Promise.all(players.map((p) => p.run().catch((e) => log(p, `erreur : ${e.message}`))));
console.log('terminé');
process.exit(0);
