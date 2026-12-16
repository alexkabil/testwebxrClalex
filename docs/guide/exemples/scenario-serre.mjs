// Scénario de bout en bout du guide (chapitre 7f) avec des participants SIMULÉS : la procédure imposée « Arroser » du domaine « serre-complete », jouée par
//   • Alice, qui déclare un ORDINATEUR et commet deux erreurs (la procédure est imposée : le serveur les refuse) ;
//   • Bruno, qui joue « en tant que casque XR » : le MetaAdmin lui fabrique un billet de session de test (appareil FORCÉ : casque XR / vr) ;
//   • le jardinier, un agent du domaine qui simule un ordinateur.
// Ce ne sont PAS des personnes : le script sert à vérifier un domaine et une analyse avant de faire venir de vraies personnes.
//
// Prérequis : un serveur lancé sur le domaine « serre-complete », sur la machine locale (l’administration y est ouverte sans jeton) :
//   $env:DOMAIN = "docs/guide/exemples/serre-complete.xrm.json"; npm start
// Usage :
//   node docs/guide/exemples/scenario-serre.mjs --serveur http://localhost:8080
// Ce programme n’est pas utilisé par l’application : il n’appartient qu’au guide.
import { WebSocket } from 'ws';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : def; };
const BASE = arg('serveur', 'http://localhost:8080').replace(/\/$/, '');
const WS_URL = `${BASE.replace(/^http/, 'ws')}/ws`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = JSON.stringify;
const HDR = { 'x-requested-with': 'xr-monitor', 'content-type': 'application/json' };
const api = async (method, p, body) => { const r = await fetch(`${BASE}${p}`, { method, headers: HDR, body: body ? J(body) : undefined }); const text = await r.text(); try { return JSON.parse(text); } catch { return { text }; } };
const state = () => fetch(`${BASE}/api/state`).then((r) => r.json());
const waitFor = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); } return null; };

const POSTE = { kind: 'computer', caps: ['pointer:mouse', 'locomotion:keyboard', 'text-input', 'display:2d', 'audio'] };

class Joueur {
  constructor(name, { system, ticket } = {}) {
    this.name = name; this.msgs = [];
    this.ws = new WebSocket(WS_URL);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => this.send({ t: 'hello', name, device: 'desktop', token: `scenario-${name}`, ua: 'scenario-du-guide', ...(system ? { system } : {}), ...(ticket ? { ticket } : {}) }));
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.welcome = m; resolve(); } });
      this.ws.on('error', reject);
    });
  }
  send(o) { if (this.ws.readyState === 1) this.ws.send(J(o)); }
  /** Envoie une action puis attend la réponse du serveur : { accepted: true } ou { denied: <message deny> }. */
  async act(o, accepted) {
    const i = this.msgs.length;
    this.send(o);
    const end = Date.now() + 3000;
    while (Date.now() < end) {
      const fresh = this.msgs.slice(i);
      const d = fresh.find((m) => m.t === 'deny');
      if (d) return { denied: d };
      if (fresh.some(accepted)) return { accepted: true };
      await sleep(25);
    }
    return { timeout: true };
  }
  async waitStep(pred, ms) { const m = await waitFor(() => this.msgs.find((x) => x.t === 'step' && pred(x)), ms); return m ?? null; }
  close() { try { this.ws.close(); } catch { /* déjà fermé */ } }
}
const sel = (j, id) => (m) => m.t === 'sel' && m.id === id && m.by === j.welcome.id;
const unsel = (j, id) => (m) => m.t === 'sel' && m.id === id && (m.by === null || m.by === undefined);
const upd = (id) => (m) => m.t === 'objUpdate' && m.obj?.id === id;   // le réglage accepté est diffusé à tous
const verdict = (r) => (r.accepted ? 'accepté' : r.denied ? `REFUSÉ (${r.denied.reason}, cause « ${r.denied.cause ?? '–'} »)\n      ${r.denied.message ?? ''}` : 'pas de réponse');

const s0 = await state();
if (s0.domain?.id !== 'serre-complete') { console.error(`le serveur ne joue pas « serre-complete » (domaine en service : ${s0.domain?.id ?? 'aucun'}) : lancez-le avec DOMAIN=docs/guide/exemples/serre-complete.xrm.json`); process.exit(2); }

// le MetaAdmin (administration ouverte au niveau « modèle », en local) fabrique un billet : « jouer en tant que casque XR », rôle Participant
const admin = new WebSocket(`${WS_URL}?role=admin&level=meta`);
const adminMsgs = [];
await new Promise((resolve, reject) => { admin.on('open', resolve); admin.on('error', reject); admin.on('message', (d) => adminMsgs.push(JSON.parse(d))); });
await sleep(300);
admin.send(J({ t: 'a:testsession', op: 'create', roles: ['Participant'], device: { kind: 'xr-headset', mode: 'vr' } }));
const created = await waitFor(() => adminMsgs.find((m) => m.t === 'admin:testsession' && (m.op === 'created' || m.op === 'refused')), 4000);
if (created?.op !== 'created') { console.error(`billet refusé : ${J(created)}`); process.exit(2); }
console.log(`billet de test créé : rôles ${J(created.roles)}, appareil forcé ${created.device.kind} / ${created.device.mode}, valable ${created.ttlSec} s (adresse ${created.url.replace(/ticket=.*/, 'ticket=…')})`);

const rec = await api('POST', '/api/rec/start', { name: 'Serre : poste contre casque (simulé)' });
console.log(`enregistrement « ${rec.id} » démarré`);

const alice = new Joueur('Alice', { system: POSTE });
const bruno = new Joueur('Bruno', { ticket: created.ticket, system: POSTE });   // il « déclare » un ordinateur : le billet FORCE le casque XR, la déclaration est ignorée
await Promise.all([alice.ready, bruno.ready]);
console.log(`Alice : rôles ${J(alice.welcome.roles)} ; Bruno : rôles ${J(bruno.welcome.roles)}, session de test = ${bruno.welcome.test ? `oui (appareil forcé ${bruno.welcome.test.kind})` : 'non'}`);
bruno.send({ t: 'mode', mode: 'vr', system: POSTE });   // comme un navigateur qui entre en VR : le billet garde l’appareil et le mode FORCÉS (casque XR / vr)
await sleep(300);

await api('POST', '/api/proc/start', { procedure: 'Arroser' });
console.log('procédure « Arroser » (imposée) démarrée par l’expérimentateur\n');
await alice.waitStep((m) => m.status === 'start', 5000);
await bruno.waitStep((m) => m.status === 'start', 5000);

console.log('Alice (ordinateur) :');
console.log(`  sélectionne Thym (obj-2)            : ${verdict(await alice.act({ t: 'select', id: 'obj-2' }, sel(alice, 'obj-2')))}`);
console.log(`  la repose tout de suite             : ${verdict(await alice.act({ t: 'deselect', id: 'obj-2' }, unsel(alice, 'obj-2')))}`);
console.log(`  sélectionne Basilic (obj-0)         : ${verdict(await alice.act({ t: 'select', id: 'obj-0' }, sel(alice, 'obj-0')))}`);
await sleep(1500);
console.log('Bruno (casque XR forcé) :');
console.log(`  sélectionne Menthe (obj-1)          : ${verdict(await bruno.act({ t: 'select', id: 'obj-1' }, sel(bruno, 'obj-1')))}`);
await sleep(800);
console.log(`  la déclare arrosée                  : ${verdict(await bruno.act({ t: 'setParam', id: 'obj-1', key: 'arrosee', value: true }, upd('obj-1')))}`);
await sleep(800);
console.log('Alice :');
console.log(`  la déclare arrosée                  : ${verdict(await alice.act({ t: 'setParam', id: 'obj-2', key: 'arrosee', value: true }, upd('obj-2')))}`);
await waitFor(async () => { const s = await state(); return !(s.activity?.runs ?? []).length; }, 30_000);
console.log(`  la repose, la procédure est finie   : ${verdict(await alice.act({ t: 'deselect', id: 'obj-2' }, unsel(alice, 'obj-2')))}`);
await sleep(500);
await api('POST', '/api/rec/stop');
alice.close(); bruno.close(); admin.close();

const a = await api('GET', `/api/rec/${rec.id}/analysis`);
const f1 = (x) => (x == null ? '–' : x.toFixed(1));
console.log('\nProcédures par appareil (participants SIMULÉS, pas des personnes) :');
console.log('procédure  appareil            exécutions  réussies  durée d’une réussite (s)');
for (const p of a.procedures.procedures) for (const k of p.byDevice?.byKind ?? []) {
  console.log(`${p.id.padEnd(10)} ${(k.simulated ? `${k.kind} (simulé)` : k.forcedRuns ? `${k.kind} (forcé)` : k.kind).padEnd(19)} ${String(k.runs).padStart(9)}  ${String(k.success).padStart(8)}  ${f1(k.durationSec.mean).padStart(24)}`);
}
const rs = a.procedures.procedures.find((p) => p.id === 'Arroser')?.refusalStats ?? { total: 0 };
console.log(`\nRefus enregistrés (cause « procedure ») : ${rs.total} — par étape ${J(rs.byStep)}, par appareil ${J(rs.byDevice)}, par action ${J(rs.byAction)}`);
const b = await api('GET', `/api/rec/${rec.id}/analysis?excludeTest=1`);
console.log(`Analyse sans les sessions de test (?excludeTest=1) : ${b.procedures.procedures.flatMap((p) => p.byDevice?.byKind ?? []).map((k) => `${k.kind}${k.simulated ? ' (simulé)' : ''} : ${k.runs} exécution(s)`).join(' ; ')}`);
console.log(`\nenregistrement conservé : ${rec.id}`);
process.exit(0);
