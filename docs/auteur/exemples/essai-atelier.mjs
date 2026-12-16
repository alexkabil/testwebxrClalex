// Séance d’essai du guide de l’auteur, avec des participants SIMULÉS : Alex (stagiaire) et Camille (formateur, à qui l’administrateur donne le droit d’éditeur)
// jouent l’atelier « atelier-securite » : porte, voyant, distributeur, extincteur, droits par rôle, procédure « Controle », puis lecture des résultats.
// Ce ne sont PAS des personnes : le script sert à vérifier un environnement et ses mesures AVANT de faire venir de vraies personnes.
//
// Prérequis : un serveur lancé sur le domaine, sur la machine locale (l’administration y est ouverte sans jeton) :
//   $env:DOMAIN = "docs/auteur/exemples/atelier-securite.xrm.json"; npm start
// Usage :
//   node docs/auteur/exemples/essai-atelier.mjs --serveur http://localhost:8080
// Ce programme n’est pas utilisé par l’application : il n’appartient qu’au guide de l’auteur.
import { WebSocket } from 'ws';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : def; };
const BASE = arg('serveur', 'http://localhost:8080').replace(/\/$/, '');
const WS_URL = `${BASE.replace(/^http/, 'ws')}/ws`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = JSON.stringify;
const HDR = { 'x-requested-with': 'xr-monitor', 'content-type': 'application/json' };
const api = async (method, p, body) => { const r = await fetch(`${BASE}${p}`, { method, headers: HDR, body: body ? J(body) : undefined }); const t = await r.text(); try { return JSON.parse(t); } catch { return { text: t }; } };
const state = () => fetch(`${BASE}/api/state`).then((r) => r.json());
const POSTE = { kind: 'computer', caps: ['pointer:mouse', 'locomotion:keyboard', 'text-input', 'display:2d', 'audio'] };

class Joueur {
  constructor(name) {
    this.name = name; this.msgs = [];
    this.ws = new WebSocket(WS_URL);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `atelier-${name}`, ua: 'essai-atelier', system: POSTE })));
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.welcome = m; resolve(); } });
      this.ws.on('error', reject);
    });
  }
  /** Envoie une action, attend 400 ms, rend ce que le serveur a répondu (refus, messages, changements). */
  async agir(o) {
    const i = this.msgs.length;
    this.ws.send(J(o));
    await sleep(400);
    const r = this.msgs.slice(i);
    return { deny: r.find((m) => m.t === 'deny'), notify: r.filter((m) => m.t === 'notify').map((m) => m.text), maj: r.filter((m) => m.t === 'objUpdate').map((m) => m.obj), refuse: r.find((m) => m.t === 'event' && m.e.level === 'warn')?.e.msg };
  }
  close() { try { this.ws.close(); } catch { /* déjà fermé */ } }
}
const ligne = (txt, ok) => console.log(`  ${txt.padEnd(52)} : ${ok}`);
const pos = (r, id) => { const o = r.maj.find((x) => x.id === id); return o ? `[${o.p.join(', ')}]` : '(inchangé)'; };

const s0 = await state();
if (s0.domain?.id !== 'atelier-securite') { console.error(`le serveur ne joue pas « atelier-securite » (domaine en service : ${s0.domain?.id ?? 'aucun'}) : lancez-le avec DOMAIN=docs/auteur/exemples/atelier-securite.xrm.json`); process.exit(2); }

const admin = new WebSocket(`${WS_URL}?role=admin`);
await new Promise((resolve, reject) => { admin.on('open', resolve); admin.on('error', reject); });
const rec = await api('POST', '/api/rec/start', { name: 'Atelier de sécurité (simulé)' });
const alex = new Joueur('Alex'), camille = new Joueur('Camille');
await Promise.all([alex.ready, camille.ready]);
admin.send(J({ t: 'a:grant', uid: camille.welcome.id, canEdit: true }));   // l’administrateur désigne le formateur (« Joueurs connectés » → éditeur)
await sleep(500);
console.log(`Alex    : rôles ${J(alex.welcome.roles)}, ${alex.welcome.actions.length} actions permises`);
const camilleRoles = (await state()).users.find((u) => u.id === camille.welcome.id);
console.log(`Camille : droit d’éditeur donné par l’administrateur (monitoring : ${camilleRoles ? 'connectée' : 'absente'})`);
await api('POST', '/api/proc/start', { procedure: 'Controle' });
console.log('procédure « Controle » démarrée\n');
await sleep(400);

console.log('Comportements (Alex) :');
let r = await alex.agir({ t: 'select', id: 'obj-4' });
ligne('sélectionne la porte', `la porte passe en ${pos(r, 'obj-4')}`);
r = await alex.agir({ t: 'select', id: 'obj-4' });
ligne('la sélectionne encore', `la porte revient en ${pos(r, 'obj-4')}`);
for (let i = 1; i <= 4; i++) {
  r = await alex.agir({ t: 'select', id: 'obj-2' });
  ligne(`appuie sur le distributeur (${i})`, r.notify[0] ?? `un objet apparaît : ${r.maj.length ? 'oui' : 'non'}`);
}
const gants = (await state()).objects.filter((o) => o.classId === 'Gants');
console.log(`  objets « Gants » dans la scène : ${gants.length}`);

console.log('\nRôles et droits :');
r = await alex.agir({ t: 'select', id: 'obj-0' });
ligne('Alex prend l’extincteur A', r.notify[0] ? `accepté, message : « ${r.notify[0]} »` : 'accepté');
r = await alex.agir({ t: 'setParam', id: 'obj-0', key: 'valide', value: true });
ligne('Alex déclare « Validé » (réservé au formateur)', r.deny ? `REFUSÉ (${r.deny.reason}) — ${r.refuse}` : 'accepté');
r = await alex.agir({ t: 'setParam', id: 'obj-0', key: 'verifie', value: true });
ligne('Alex déclare « Vérifié »', r.deny ? `REFUSÉ (${r.deny.reason})` : 'accepté');
r = await alex.agir({ t: 'select', id: 'obj-3' });
ligne('Alex sélectionne le voyant', `allumé : ${r.maj.find((x) => x.id === 'obj-3')?.values?.allumee}`);
const voyant = (j) => [...j.msgs].reverse().find((m) => m.t === 'objUpdate' && m.obj.id === 'obj-3')?.obj.values?.allumee;
await camille.agir({ t: 'select', id: 'obj-1' });
await camille.agir({ t: 'setParam', id: 'obj-1', key: 'verifie', value: true });
r = await camille.agir({ t: 'setParam', id: 'obj-1', key: 'valide', value: true });
ligne('Camille prend l’extincteur B, le vérifie, le déclare « Validé »', r.deny ? `REFUSÉ (${r.deny.reason})` : 'accepté');
await sleep(11000);
ligne('11 secondes plus tard, le voyant est', `allumé : ${voyant(alex)}`);
r = await camille.agir({ t: 'select', id: 'obj-3' });
ligne('Camille le sélectionne à son tour', `allumé : ${voyant(camille)}`);
await alex.agir({ t: 'deselect', id: 'obj-0' }); await camille.agir({ t: 'deselect', id: 'obj-1' });
await sleep(500);
await api('POST', '/api/rec/stop');
alex.close(); camille.close(); admin.close();

console.log('\nMesure (participants SIMULÉS, pas des personnes) :');
const a = await api('GET', `/api/rec/${rec.id}/analysis`);
const p = a.procedures.procedures.find((x) => x.id === 'Controle');
for (const run of p.runList ?? []) console.log(`  ${run.runId} ${run.actors?.map((x) => x.name).join(', ')} : ${run.status}, ${run.durationSec} s, étapes ${run.order?.join(' > ')}`);
console.log(`  « Controle » : ${p.runs} exécution(s), ${p.success} réussie(s), durée moyenne ${p.durationSec?.mean ?? '–'} s`);
console.log(`\nenregistrement conservé : ${rec.id}`);
process.exit(0);
