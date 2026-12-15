// Compare un POSTE et un CASQUE XR sur la même tâche, avec des participants SIMULÉS (guide, chapitre 6 § 8) : des agents qui SIMULENT un ordinateur et un casque XR
// (AgentClass.simulates) exécutent la procédure « Calibrer » plusieurs fois, puis « InspectionVR » (qui EXIGE un casque XR) ; le script lit l’analyse par appareil du serveur.
// Ce ne sont PAS des personnes : ils servent à vérifier un domaine et une analyse avant de faire venir de vraies personnes.
//
// Prérequis : un serveur lancé sur le domaine « labo-casque », sur la machine locale (l’administration est ouverte en local sans jeton) :
//   $env:DOMAIN = "docs/guide/exemples/labo-casque.xrm.json"; npm start
// Usage :
//   node docs/guide/exemples/comparer-appareils.mjs --serveur http://localhost:8080 --repetitions 3
// Ce programme n’est pas utilisé par l’application : il n’appartient qu’au guide.
import { WebSocket } from 'ws';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : def; };
const BASE = arg('serveur', 'http://localhost:8080').replace(/\/$/, '');
const N = Math.max(1, Math.min(10, Number(arg('repetitions', '3')) || 3));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HDR = { 'x-requested-with': 'xr-monitor', 'content-type': 'application/json' };
const api = async (method, p, body) => { const r = await fetch(`${BASE}${p}`, { method, headers: HDR, body: body ? JSON.stringify(body) : undefined }); const text = await r.text(); try { return JSON.parse(text); } catch { return { text }; } };
const state = () => fetch(`${BASE}/api/state`).then((r) => r.json());
const waitFor = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(300); } return null; };

const admin = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws?role=admin`);
await new Promise((resolve, reject) => { admin.on('open', resolve); admin.on('error', reject); });
const send = (o) => admin.send(JSON.stringify(o));
const errors = [];
admin.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'admin:error') errors.push(m.msg); });

const s0 = await state();
if (s0.domain?.id !== 'labo-casque') { console.error(`le serveur ne joue pas « labo-casque » (domaine en service : ${s0.domain?.id ?? 'aucun'}) : lancez-le avec DOMAIN=docs/guide/exemples/labo-casque.xrm.json`); process.exit(2); }
const rec = await api('POST', '/api/rec/start', { name: 'Poste contre casque (simulé)' });
console.log(`Enregistrement « ${rec.id} » ; ${N} répétition(s) de « Calibrer » par appareil simulé.`);

for (let i = 1; i <= N; i++) {
  send({ t: 'a:agent', op: 'add', class: 'OperateurPoste', name: `Poste ${i}`, seed: 100 + i, role: 'Operateur' });
  send({ t: 'a:agent', op: 'add', class: 'OperateurCasque', name: `Casque ${i}`, seed: 200 + i, role: 'Operateur' });
  await sleep(300);
  send({ t: 'a:procedure', op: 'start', id: 'Calibrer' });
  const done = await waitFor(async () => { const s = await state(); return (s.activity?.recent ?? []).filter((r) => r.procedure === 'Calibrer').length >= 2 * i && !(s.activity?.runs ?? []).length; }, 60_000);
  if (!done) console.log(`  répétition ${i} : pas terminée dans le délai`);
  for (const a of (await state()).agents?.agents ?? []) send({ t: 'a:agent', op: 'remove', id: a.id });
  send({ t: 'a:reset' });
  await sleep(400);
}
// une procédure qui EXIGE un casque : l’agent « ordinateur » ne la tente pas
send({ t: 'a:agent', op: 'add', class: 'OperateurPoste', name: 'Poste VR', seed: 301, role: 'Operateur' });
send({ t: 'a:agent', op: 'add', class: 'OperateurCasque', name: 'Casque VR', seed: 302, role: 'Operateur' });
await sleep(300);
send({ t: 'a:procedure', op: 'start', id: 'InspectionVR' });
await waitFor(async () => (await state()).activity?.recent?.some((r) => r.procedure === 'InspectionVR'), 30_000);
await sleep(2500);
const blocked = (await state()).agents.agents.find((a) => a.name === 'Poste VR');
console.log(`« InspectionVR » : ${blocked.name} (simule : ${blocked.simulates}) est « ${blocked.state} » (${blocked.step ?? '–'}).`);
send({ t: 'a:procedure', op: 'stop', id: 'InspectionVR' });
await sleep(400);
await api('POST', '/api/rec/stop');
const a = await api('GET', `/api/rec/${rec.id}/analysis`);
const f1 = (x) => (x == null ? '–' : x.toFixed(1));
console.log('\nPar appareil (participants SIMULÉS, pas des personnes) :');
console.log('procédure      appareil simulé       exécutions  réussies  durée d’une réussite (s)  hors appareil');
for (const p of a.procedures.procedures) for (const k of p.byDevice?.byKind ?? []) {
  console.log(`${p.id.padEnd(14)} ${(k.simulated ? `${k.kind} (simulé)` : k.kind).padEnd(20)} ${String(k.runs).padStart(10)}  ${String(k.success).padStart(8)}  ${f1(k.durationSec.mean).padStart(24)}  ${String(k.offDevice ?? '–').padStart(13)}`);
}
if (errors.length) console.log(`\navertissements de l’administration : ${errors.slice(0, 3).join(' | ')}`);
admin.close();
