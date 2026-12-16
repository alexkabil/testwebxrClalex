// Test de BOUT EN BOUT du LOT E, partie 2 (représentation par appareil) : un vrai serveur éphémère (ports aléatoires, dossier de données temporaire, bibliothèque de domaines
// temporaire), des clients simulés par WebSocket qui DÉCLARENT chacun un appareil (ordinateur, smartphone, tablette, casque, ancien client).
//   1. domaine « repr-a » : `representation.byDevice` est SERVI dans le welcome (jamais pour un appareil sans entrée), borné, jamais de droit ni de changement d'état ;
//   2. un ordinateur qui entre en VR reçoit de nouveaux réglages (perm), et les perd en revenant ;
//   3. un client qui MENT (réglages, rôles, administration dans sa déclaration) ne gagne ni réglage ni droit ;
//   4. enregistrement : aucune trace de la représentation ; état partagé identique pour tous les appareils ;
//   5. domainChanged (rechargement à chaud) porte les réglages ; ils disparaissent avec le domaine ;
//   6. sans domaine, avec monde-initial, avec un domaine d'appareils sans `representation` : rien ne change (aucun champ en plus, aucun perm) ;
//   7. l'exemple versionné docs/guide/exemples/labo-interaction ;
//   8. le banc d'essai (partie dynamique) vérifie ce que sert le serveur.
// Usage : node test/representation-e2e.test.mjs  (ou npm run test:representation)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { declarationFields } from '../public/js/system.js';
import { runBench } from '../server/bench.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 39500 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3300;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-repr-e2e-'));
const DOMS = path.join(TMP, 'domains');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const C = (v) => JSON.stringify(canon(v));

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

/* ------------------------------------------------------------------ jeu d'essai */
mkdirSync(DOMS, { recursive: true });
for (const ext of ['xrm', 'xrs']) copyFileSync(path.join(ROOT, 'domains', `monde-initial.${ext}.json`), path.join(DOMS, `monde-initial.${ext}.json`));
for (const ext of ['xrm', 'xrs']) copyFileSync(path.join(ROOT, 'docs', 'guide', 'exemples', `labo-interaction.${ext}.json`), path.join(DOMS, `labo-interaction.${ext}.json`));
const rd = (f) => JSON.parse(readFileSync(path.join(ROOT, 'domains', f), 'utf8'));
function writeDomain(id, mutate) {
  const m = rd('monde-initial.xrm.json'), s = rd('monde-initial.xrs.json');
  m.id = id; m.name = id; s.domain = id;
  mutate(m, s);
  writeFileSync(path.join(DOMS, `${id}.xrm.json`), JSON.stringify(m, null, 2));
  writeFileSync(path.join(DOMS, `${id}.xrs.json`), JSON.stringify(s, null, 2));
  return { model: m, scene: s };
}
const DEVICES = [
  { id: 'poste', kind: 'computer', capabilities: ['pointer:mouse', 'locomotion:keyboard', 'text-input', 'display:2d'] },
  { id: 'casque', kind: 'xr-headset', capabilities: ['pointer:ray6dof', 'hands:controllers'] },
  { id: 'casque-vr', extends: 'casque', capabilities: ['locomotion:teleport'] },   // ne correspond qu'en VR (la page 2D d'un casque n'a pas la téléportation)
  { id: 'mobile', kind: 'smartphone', capabilities: ['pointer:touch', 'text-input', 'display:2d'] },
  { id: 'tablette', kind: 'tablet', capabilities: ['pointer:touch', 'display:2d'] },
];
const REPR = { byDevice: {
  smartphone: { maxPixelRatio: 1, materials: 'light', animations: 'reduced' },
  'xr-headset': { xrScale: 0.8 },
  'casque-vr': { animations: 'off', xrScale: 0.6 },
} };
const reprA = writeDomain('repr-a', (m) => { m.devices = DEVICES; m.representation = REPR; });
writeDomain('appareils-seuls', (m) => { m.devices = DEVICES; });   // des appareils déclarés, aucun bloc representation

/* ------------------------------------------------------------------ serveur et clients */
let server = null;
async function startServer({ data, domain = null }) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: data, DOMAINS_DIR: DOMS };
  delete env.DOMAIN; delete env.DOMAIN_SCENE; delete env.DOMAIN_RESET;
  if (domain) env.DOMAIN = domain;
  let out = '';
  server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => { out += d; }); server.stderr.on('data', (d) => { out += d; });
  server.output = () => out;
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${BASE}/api/state`)).ok) return; } catch { /* pas encore prêt */ }
    if (server.exitCode !== null) throw new Error(`le serveur s’est arrêté : ${out}`);
    await sleep(250);
  }
  throw new Error('le serveur ne démarre pas');
}
async function stopServer() {
  if (!server) return;
  server.kill();
  await new Promise((r) => { server.once('exit', r); setTimeout(r, 2000); });
  server = null;
}

let pingSeq = 0;
class Client {
  constructor(role, name, { system, hello = {} } = {}) {
    this.name = name; this.msgs = []; this.role = role;
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}-${Math.random().toString(36).slice(2, 7)}`, ua: 'test', ...(system ? { system } : {}), ...hello })); else resolve(); });
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.welcome = m; resolve(); } });
      this.ws.on('error', reject);
    });
  }
  send(o) { this.ws.send(J(o)); }
  async barrier() {
    const ts = ++pingSeq;
    this.send({ t: 'ping', ts });
    const end = Date.now() + 3000;
    while (Date.now() < end) { if (this.msgs.some((m) => m.t === 'pong' && m.ts === ts)) return; await sleep(5); }
    throw new Error(`${this.name} : pas de pong`);
  }
  of(t) { return this.msgs.filter((m) => m.t === t); }
  mark() { return this.msgs.length; }
  since(i, t) { return this.msgs.slice(i).filter((m) => m.t === t); }
  close() { this.ws.close(); }
}
const waitFor = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(25); } return null; };
const stateOf = async () => (await fetch(`${BASE}/api/state`)).json();
// /api/state ne porte que la vue légère (pas les valeurs) : on lit l'objet COMPLET tel qu'un second joueur (l'observateur) le reçoit
let watcher = null;
const watch = async () => { watcher = new Client('player', `Obs${Math.random().toString(36).slice(2, 5)}`, { system: DECL('computer') }); await watcher.ready; return watcher; };
const obj = async (id) => {
  await watcher.barrier();
  const ups = watcher.of('objUpdate').filter((m) => m.obj.id === id);
  return ups.length ? ups.at(-1).obj : watcher.welcome.objects.find((o) => o.id === id);
};
const MON_H = { 'x-requested-with': 'xr-monitor', 'content-type': 'application/json' };
const http = async (method, p, body, headers = MON_H) => { const r = await fetch(`${BASE}${p}`, { method, headers, ...(body ? { body: J(body) } : {}) }); let j = null; try { j = await r.json(); } catch { /* corps vide */ } return { status: r.status, body: j }; };
const rawOf = async (id) => (await (await fetch(`${BASE}/api/rec/${id}/raw`)).text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const denies = (c, i = 0) => c.since(i, 'deny');
const lastDeny = (c, i = 0) => denies(c, i).at(-1);
const DECL = (kind, mode = 'desktop') => declarationFields(kind, mode).system;
const valOf = (o, k) => o?.values?.[k];

const SMART = { maxPixelRatio: 1, materials: 'light', animations: 'reduced' };

try {
  /* ====================================================================================== 1 */
  section('1. Domaine « repr-a » : la qualité du rendu par appareil est servie dans le welcome');
  const data = path.join(TMP, 'data');
  await startServer({ data, domain: path.join(DOMS, 'repr-a.xrm.json') });
  const log = () => server.output();
  check(/Représentation par appareil \(representation\.byDevice\) : smartphone, xr-headset, casque-vr ; qualité du rendu servie à l'appareil DÉCLARÉ/.test(log()), 'le journal de démarrage annonce representation.byDevice', log().split('\n').filter((l) => /eprésentation|Interaction/.test(l)).join(' | '));
  const rr = (await http('POST', '/api/rec/start', { name: 'rendu-par-appareil' })).body;
  check(rr?.ok, 'enregistrement démarré');
  const RID = rr.id;
  const admin = new Client('admin', 'Admin'); await admin.ready;
  await watch();
  const alice = new Client('player', 'Alice', { system: DECL('computer') });
  const sam = new Client('player', 'Sam', { system: DECL('smartphone') });
  const tia = new Client('player', 'Tia', { system: DECL('tablet') });
  const bob = new Client('player', 'Bob', { system: DECL('xr-headset') });          // casque, page 2D
  const erin = new Client('player', 'Erin');                                           // client ancien : aucune déclaration
  for (const c of [alice, sam, tia, bob, erin]) await c.ready;
  await sleep(200);
  check(!('representation' in alice.welcome), 'Alice (ordinateur, aucune entrée) : pas de champ « representation » (message identique à celui d’avant)', J(alice.welcome.representation));
  check(C(sam.welcome.representation) === C(SMART), 'Sam (smartphone) : maxPixelRatio, materials, animations', J(sam.welcome.representation));
  check(!('representation' in tia.welcome) && !('representation' in erin.welcome), 'Tia (tablette, aucune entrée) et Erin (non déclaré) : rien');
  check(C(bob.welcome.representation) === C({ xrScale: 0.8 }), 'Bob (casque en page 2D) : l’entrée de sa classe ; « casque-vr » ne correspond pas encore (téléportation absente en 2D)', J(bob.welcome.representation));
  check(!('interaction' in sam.welcome), 'Sam : aucun réglage d’interaction (le domaine n’en déclare pas) : les deux champs sont indépendants');
  check(Object.keys(sam.welcome.representation).every((k) => ['maxPixelRatio', 'xrScale', 'materials', 'animations'].includes(k)), 'seules les clés de la liste blanche sont servies');
  check(!JSON.stringify(sam.welcome).includes('byDevice') && !JSON.stringify(alice.welcome).includes('byDevice'), 'le tableau byDevice complet n’est jamais envoyé : chacun ne reçoit que SES réglages');
  check(J(sam.welcome.actions) === J(alice.welcome.actions) && J(sam.welcome.roles) === J(alice.welcome.roles) && sam.welcome.canEdit === alice.welcome.canEdit && !('inactiveRoles' in sam.welcome) && !('effectiveRoles' in sam.welcome), 'les droits de Sam sont ceux d’Alice : la représentation n’en change aucun');
  check(J(sam.welcome.objects) === J(alice.welcome.objects) && J(sam.welcome.settings) === J(alice.welcome.settings), 'les objets et réglages de la scène reçus sont les mêmes pour tous les appareils (état partagé identique)');

  /* ====================================================================================== 2 */
  section('2. Un ordinateur qui entre en VR reçoit de nouveaux réglages (perm), et les perd en revenant');
  let i = alice.mark();
  alice.send({ t: 'mode', mode: 'vr', system: DECL('xr-headset', 'vr') }); await alice.barrier(); await sleep(100);
  const pv = alice.since(i, 'perm').at(-1);
  check(pv && C(pv.representation) === C({ animations: 'off', xrScale: 0.6 }), 'Alice entre en VR : perm avec la qualité du casque en VR (classe « casque-vr » : téléportation déclarée)', J(pv));
  check(J(pv.roles) === J(['Participant']) && pv.canEdit === false, 'son perm ne change ni ses rôles ni son droit d’édition');
  i = alice.mark();
  alice.send({ t: 'mode', mode: 'desktop', system: DECL('computer', 'desktop') }); await alice.barrier(); await sleep(100);
  const pd = alice.since(i, 'perm').at(-1);
  check(pd && !('representation' in pd), 'retour au bureau : perm SANS « representation » (le client revient au rendu d’avant)', J(pd));
  i = tia.mark();
  tia.send({ t: 'mode', mode: 'desktop', system: DECL('tablet') }); await tia.barrier(); await sleep(100);
  check(tia.since(i, 'perm').length === 0, 'une tablette qui redéclare la même chose : aucun perm (rien n’a changé)');
  i = sam.mark();
  sam.send({ t: 'mode', mode: 'vr', system: DECL('xr-headset', 'vr') }); await sam.barrier(); await sleep(100);
  check(C(sam.since(i, 'perm').at(-1)?.representation) === C({ animations: 'off', xrScale: 0.6 }), 'Sam (smartphone) qui se déclare casque en VR : ce que le modèle donne à un casque (la déclaration est crue : adaptation de rendu, jamais un droit)');
  sam.send({ t: 'mode', mode: 'desktop', system: DECL('smartphone', 'desktop') }); await sam.barrier(); await sleep(100);
  check(C(sam.since(i, 'perm').at(-1)?.representation) === C(SMART), 'et revient à ses réglages de smartphone');

  /* ====================================================================================== 3 */
  section('3. Un client qui ment ne gagne ni réglage ni droit');
  const liar = new Client('player', 'Menteur', { system: { ...DECL('computer'), representation: { materials: 'light', animations: 'off' }, roles: ['Admin'], isAdmin: true, canEdit: true }, hello: { representation: { materials: 'light' }, roles: ['Admin'], isAdmin: true, canEdit: true } });
  await liar.ready; await sleep(100);
  check(!('representation' in liar.welcome), 'un ordinateur qui joint « representation » à son hello ou à sa déclaration n’en reçoit aucun (seul le domaine décide)', J(liar.welcome.representation));
  check(J(liar.welcome.roles) === J(['Participant']) && liar.welcome.canEdit === false, 'ni rôle d’administrateur ni droit d’éditeur');
  const liar2 = new Client('player', 'Menteur2', { system: { ...DECL('smartphone'), representation: { maxPixelRatio: 99, materials: 'ultra' } }, hello: {} });
  await liar2.ready;
  check(C(liar2.welcome.representation) === C(SMART), 'un smartphone qui prétend d’autres réglages reçoit ceux du MODÈLE', J(liar2.welcome.representation));
  liar.close(); liar2.close();

  /* ====================================================================================== 4 */
  section('4. Enregistrement et état partagé : aucune trace de la représentation');
  i = sam.mark();
  const j = alice.mark();
  for (const c of [sam, alice]) { c.send({ t: 'select', id: 'obj-0' }); await c.barrier(); c.send({ t: 'deselect', id: 'obj-0' }); await c.barrier(); }
  await sleep(300);
  const raw = await rawOf(RID);
  check(raw.length > 5 && !raw.some((e) => /representation|maxPixelRatio|xrScale/.test(JSON.stringify(e))), `aucun réglage de représentation dans les ${raw.length} événements de l’enregistrement`, J(raw.find((e) => /representation|maxPixelRatio|xrScale/.test(JSON.stringify(e)))));
  check(raw.filter((e) => e.e === 'mode').length >= 3 && raw.filter((e) => e.e === 'mode').every((e) => Object.keys(e).every((k) => ['ts', 'e', 'uid', 'mode', 'kind', 'caps'].includes(k))), 'les événements « mode » gardent leurs champs d’avant');
  const sa = JSON.stringify(sam.since(i, 'sel').map((m) => ({ id: m.id, by: m.by === sam.id ? 'moi' : 'autre' })));
  const aa = JSON.stringify(alice.since(j, 'sel').map((m) => ({ id: m.id, by: m.by === alice.id ? 'moi' : 'autre' })));
  check(sa.length > 2 && sa.replace(/moi|autre/g, '') === aa.replace(/moi|autre/g, ''), 'un smartphone et un ordinateur reçoivent la même séquence de sélections : l’état partagé ne dépend pas de la représentation', J([sa, aa]));
  await http('POST', '/api/rec/stop', {});
  check(!/\[error\]/.test(log()), 'aucune erreur serveur');

  /* ====================================================================================== 5 */
  section('5. Rechargement à chaud : domainChanged porte les réglages, et ils disparaissent avec le domaine');
  const dom = async (msg) => { const k = admin.mark(); admin.send({ t: 'a:domain', ...msg }); return waitFor(() => admin.since(k, 'admin:domain').find((m) => m.op === msg.op), 8000); };
  const ldm = await dom({ op: 'load', id: 'domains/monde-initial', state: 'scene' });
  check(ldm?.ok, 'monde-initial chargé à chaud', J(ldm));
  const dm1 = await waitFor(() => sam.of('domainChanged').at(-1));
  check(dm1 && !('representation' in dm1), 'domainChanged (monde-initial) : pas de representation', J(dm1?.representation));
  const k0 = sam.mark();
  const ld2 = await dom({ op: 'load', id: 'domains/repr-a', state: 'scene' });
  check(ld2?.ok, 'repr-a rechargé à chaud', J(ld2));
  const dm2 = await waitFor(() => sam.since(k0, 'domainChanged').at(-1));
  check(dm2 && C(dm2.representation) === C(SMART), 'domainChanged : Sam reçoit sa qualité de rendu', J(dm2?.representation));
  const dm3 = await waitFor(() => alice.since(0, 'domainChanged').at(-1));
  check(dm3 && !('representation' in dm3), 'domainChanged : Alice (aucune entrée) : rien');
  const dm4 = await waitFor(() => bob.since(0, 'domainChanged').at(-1));
  check(dm4 && C(dm4.representation) === C({ xrScale: 0.8 }), 'domainChanged : Bob (casque, page 2D) : les réglages de sa classe', J(dm4?.representation));
  for (const c of [alice, sam, tia, bob, erin, admin, watcher]) c.close();
  await sleep(200);

  /* ====================================================================================== 6 */
  section('6. L’exemple versionné docs/guide/exemples/labo-interaction');
  await stopServer();
  await startServer({ data: path.join(TMP, 'data2'), domain: path.join(DOMS, 'labo-interaction.xrm.json') });
  const lp = new Client('player', 'LabPhone', { system: DECL('smartphone') }), lc = new Client('player', 'LabPC', { system: DECL('computer') }), lh = new Client('player', 'LabVR', { system: DECL('xr-headset', 'vr') }), lt = new Client('player', 'LabTab', { system: DECL('tablet') });
  for (const c of [lp, lc, lh, lt]) await c.ready;
  check(C(lp.welcome.representation) === C(SMART), 'smartphone : résolution 1, matériaux légers, mouvements calculés seulement', J(lp.welcome.representation));
  check(C(lt.welcome.representation) === C({ maxPixelRatio: 1.5, materials: 'light' }), 'tablette : 1,5 et matériaux légers', J(lt.welcome.representation));
  check(!('representation' in lc.welcome), 'ordinateur : rien ne change');
  check(lh.welcome.representation?.xrScale === 0.8 && C(lh.welcome.interaction) === C({ tooltipScale: 1.3, panelHeight: 1, speedScale: 0.8 }), 'casque en VR : résolution VR à 80 % ; et ses réglages d’interaction (lot C) sont toujours là', J([lh.welcome.representation, lh.welcome.interaction]));
  check(lp.welcome.interaction?.tooltipScale === 1.4, 'smartphone : les réglages d’interaction du lot C restent servis, indépendants');
  const mirror = lp.welcome.objects.find((o) => o.label === 'Miroir');
  check(mirror?.category === 'animated' && mirror.anim?.spin?.on === true && mirror.material?.metalness === 0.9, 'le Miroir est animé et métallique pour TOUS les appareils (la description serveur ne change pas)', J(mirror));
  check(J(lp.welcome.objects) === J(lc.welcome.objects), 'le smartphone et l’ordinateur reçoivent exactement les mêmes objets');
  for (const c of [lp, lc, lh, lt]) c.close();
  await sleep(150);

  /* ====================================================================================== 7 */
  section('7. Rien ne change sans domaine, avec monde-initial, ou avec des appareils sans réglages');
  for (const [label, dm] of [['sans domaine', null], ['monde-initial', path.join(DOMS, 'monde-initial.xrm.json')], ['appareils sans representation', path.join(DOMS, 'appareils-seuls.xrm.json')]]) {
    await stopServer();
    await startServer({ data: path.join(TMP, `d7-${label.length}`), domain: dm });
    const z = new Client('player', 'Zoe', { system: DECL('smartphone') }); await z.ready;
    check(!('representation' in z.welcome), `${label} : aucun « representation » dans le welcome, même pour un smartphone`, J(Object.keys(z.welcome)));
    const iz = z.mark();
    z.send({ t: 'mode', mode: 'vr', system: DECL('xr-headset', 'vr') }); await z.barrier(); await sleep(100);
    check(z.since(iz, 'perm').every((p) => !('representation' in p)), `${label} : un changement de mode ne produit aucun « representation »`);
    z.close();
    await sleep(100);
  }

  /* ====================================================================================== 8 */
  section('8. Banc d’essai (partie dynamique) : ce que sert le serveur');
  await stopServer();
  const rep = await runBench({ model: reprA.model, scene: reprA.scene, source: { model: 'repr-a.xrm.json', scene: 'repr-a.xrs.json' } }, { layers: ['structure', 'instanciation', 'roles', 'appareils'] });
  const lay = (rep.layers ?? rep.report?.layers ?? []).find((l) => l.id === 'appareils');
  check(lay, 'le banc rend la couche appareils', J(Object.keys(rep)));
  const codes = (lay?.findings ?? []).map((f) => `${f.level}:${f.code}`);
  check(!codes.some((c) => /^error:/.test(c)), 'aucune erreur de la couche appareils (le serveur sert exactement ce que calcule le modèle)', codes.join(' '));
  check(codes.filter((c) => c === 'info:representation-by-device').length === 3, 'les trois entrées sont décrites', codes.join(' '));
  const combos = lay?.data?.dynamic?.combos ?? [];
  check(combos.length === 6 && combos.every((c) => c.servedRepresentation !== undefined), 'six combinaisons, chacune avec la qualité servie relevée', J(combos.map((c) => [c.kind, c.mode, c.servedRepresentation])));
  const sm = combos.find((c) => c.kind === 'smartphone' && c.mode === 'desktop');
  check(C(sm?.servedRepresentation) === C(SMART), 'la qualité servie au smartphone est celle que calcule le modèle', J(sm?.servedRepresentation));
  const vr = combos.find((c) => c.kind === 'xr-headset' && c.mode === 'vr');
  check(C(vr?.servedRepresentation) === C({ animations: 'off', xrScale: 0.6 }), 'et celle du casque en VR (mise à jour par perm prise en compte)', J(vr?.servedRepresentation));
  const co = combos.find((c) => c.kind === 'computer');
  check(J(co?.servedRepresentation) === '{}', 'et rien pour l’ordinateur');
} catch (e) {
  failures++; total++;
  console.log(` FAIL  exception : ${e.stack || e}`);
  if (server) console.log(server.output?.().slice(-2500));
} finally {
  await stopServer();
  rmSync(TMP, { recursive: true, force: true });
}

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
