// Test de BOUT EN BOUT du LOT C (l'interaction s'adapte à l'appareil) : un vrai serveur éphémère (ports aléatoires, dossier de données temporaire, bibliothèque
// de domaines temporaire), des clients simulés par WebSocket qui DÉCLARENT chacun un appareil (ordinateur, smartphone, tablette, casque, ancien client).
//   1. domaine « interaction-a » : `interaction.byDevice` est SERVI dans le welcome (jamais pour un appareil sans entrée), borné, jamais de droit ;
//   2. `Property.editableOn` : le serveur refuse setParam « forbidden / capability » depuis un appareil qui n'a pas la capacité (casque en VR, client ancien),
//      journalise, enregistre, explique ; il l'accepte sinon ; une propriété sans editableOn reste permise comme avant ;
//   3. un ordinateur / casque qui change de mode reçoit de nouveaux réglages (perm) et peut / ne peut plus écrire ; seulement si le domaine le demande ;
//   4. un client qui MENT (réglages, rôles, administration dans sa déclaration) ne gagne ni réglage ni droit ;
//   5. domainChanged (rechargement à chaud) porte les réglages ; ils disparaissent avec le domaine ;
//   6. sans domaine, avec monde-initial, avec un domaine d'appareils sans byDevice : rien ne change (aucun champ en plus, aucun perm) ;
//   7. l'exemple versionné docs/guide/exemples/labo-interaction ;
//   8. le banc d'essai (partie dynamique) vérifie ce que sert le serveur et les refus par capacité.
// Usage : node test/interaction-device-e2e.test.mjs  (ou npm run test:interaction)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { declarationFields } from '../public/js/system.js';
import { runBench } from '../server/bench.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 33500 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3300;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-inter-e2e-'));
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
// « interaction-a » : réglages par classe d'appareil, et deux propriétés de Entite qui exigent des capacités
const interA = writeDomain('interaction-a', (m) => {
  m.devices = DEVICES;
  m.interaction = { byDevice: {
    smartphone: { tooltipScale: 1.6, morph: false, hoverFeedback: false, panelScale: 1.4, lookSpeed: 1.5 },
    'xr-headset': { tooltipScale: 1.3, panelHeight: 1, speedScale: 0.8 },
    'casque-vr': { help: false, pointing: 'cursor' },
  } };
  const ent = m.classes.find((c) => c.id === 'Entite');
  ent.properties.push(
    { name: 'note', type: 'string', label: 'Note', default: '', writableBy: ['Participant', 'Admin'], editableOn: ['text-input'] },
    { name: 'fin', type: 'int', label: 'Réglage fin', range: [0, 9], default: 0, writableBy: ['Participant', 'Admin'], editableOn: ['pointer:mouse', 'display:2d'] },
    { name: 'secret', type: 'string', default: '', writableBy: ['Admin'], editableOn: ['text-input'] },
  );
});
// « appareils-seuls » : des appareils déclarés, aucun byDevice, aucune propriété à capacité
writeDomain('appareils-seuls', (m) => { m.devices = DEVICES; });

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

try {
  /* ====================================================================================== 1 */
  section('1. Domaine « interaction-a » : les réglages par appareil sont servis dans le welcome');
  const data = path.join(TMP, 'data');
  await startServer({ data, domain: path.join(DOMS, 'interaction-a.xrm.json') });
  const log = () => server.output();
  check(/Interaction par appareil \(interaction\.byDevice\) : smartphone, xr-headset, casque-vr ; réglages d'interface servis à l'appareil DÉCLARÉ, aucun droit/.test(log()), 'le journal de démarrage annonce interaction.byDevice (sans droit)', log().split('\n').filter((l) => /Interaction/.test(l)).join(' | '));
  check(/Propriétés qui exigent une capacité d'appareil \(editableOn\) : .*note \(text-input\).*fin \(pointer:mouse \+ display:2d\).*secret/.test(log()), 'le journal annonce les propriétés à capacité', log().split('\n').filter((l) => /editableOn/.test(l)).join(' | '));
  const rr = (await http('POST', '/api/rec/start', { name: 'interaction' })).body;
  check(rr?.ok, 'enregistrement démarré');
  const RID = rr.id;
  const admin = new Client('admin', 'Admin'); await admin.ready;
  await watch();
  const alice = new Client('player', 'Alice', { system: DECL('computer') });
  const sam = new Client('player', 'Sam', { system: DECL('smartphone') });
  const tia = new Client('player', 'Tia', { system: { kind: 'tablet', caps: ['pointer:touch', 'display:2d', 'audio'] } });   // une tablette qui NE déclare PAS text-input (clavier absent)
  const bob = new Client('player', 'Bob', { system: DECL('xr-headset') });          // casque, page 2D
  const erin = new Client('player', 'Erin');                                           // client ancien : aucune déclaration
  for (const c of [alice, sam, tia, bob, erin]) await c.ready;
  await sleep(200);
  check(!('interaction' in alice.welcome), 'Alice (ordinateur, aucune entrée) : pas de champ « interaction » (message identique à celui d’avant)', J(alice.welcome.interaction));
  check(C(sam.welcome.interaction) === C({ tooltipScale: 1.6, morph: false, hoverFeedback: false, panelScale: 1.4, lookSpeed: 1.5 }), 'Sam (smartphone) : tooltipScale, morph, hoverFeedback, panelScale, lookSpeed', J(sam.welcome.interaction));
  check(!('interaction' in tia.welcome) && !('interaction' in erin.welcome), 'Tia (tablette, aucune entrée) et Erin (non déclaré) : rien');
  check(C(bob.welcome.interaction) === C({ tooltipScale: 1.3, panelHeight: 1, speedScale: 0.8 }), 'Bob (casque en page 2D) : l’entrée de sa classe ; « casque-vr » ne correspond pas encore (téléportation absente en 2D)', J(bob.welcome.interaction));
  check(Object.keys(sam.welcome.interaction).every((k) => ['tooltipScale', 'hoverFeedback', 'morph', 'pointing', 'panelScale', 'panelHeight', 'help', 'lookSpeed', 'speedScale'].includes(k)) && Object.values(sam.welcome.interaction).every((v) => ['number', 'boolean', 'string'].includes(typeof v)), 'seulement des réglages de la liste blanche, jamais de texte libre');
  check(!JSON.stringify(sam.welcome).includes('byDevice') && !JSON.stringify(alice.welcome).includes('byDevice'), 'le tableau byDevice complet n’est jamais envoyé : chacun ne reçoit que SES réglages');
  check(alice.welcome.domain.classes.Cube.properties.find((p) => p.name === 'note').editableOn?.join() === 'text-input' && !('editableOn' in alice.welcome.domain.classes.Cube.properties.find((p) => p.name === 'found')), 'welcome.domain porte editableOn, seulement pour les propriétés qui en ont');
  check(JSON.stringify(sam.welcome.actions) === JSON.stringify(alice.welcome.actions) && JSON.stringify(sam.welcome.roles) === JSON.stringify(alice.welcome.roles) && sam.welcome.canEdit === alice.welcome.canEdit && !('inactiveRoles' in sam.welcome), 'les réglages ne changent AUCUN droit : mêmes rôles, mêmes actions, même canEdit');

  /* ====================================================================================== 2 */
  section('2. Property.editableOn : le serveur refuse l’écriture sans la capacité');
  const A = (c) => c.welcome.id;
  let i = alice.mark();
  alice.send({ t: 'select', id: 'obj-0' }); await alice.barrier();
  alice.send({ t: 'setParam', id: 'obj-0', key: 'note', value: 'bonjour' }); await alice.barrier(); await sleep(80);
  check(denies(alice, i).length === 0 && valOf(await obj('obj-0'), 'note') === 'bonjour', 'Alice (ordinateur, text-input) écrit la note', J([denies(alice, i), (await obj('obj-0'))?.values]));
  alice.send({ t: 'setParam', id: 'obj-0', key: 'fin', value: 5 }); await alice.barrier(); await sleep(80);
  check(valOf(await obj('obj-0'), 'fin') === 5 && denies(alice, i).length === 0, 'Alice écrit « fin » (pointer:mouse + display:2d)');
  alice.send({ t: 'deselect', id: 'obj-0' }); await alice.barrier();

  i = sam.mark();
  sam.send({ t: 'select', id: 'obj-1' }); await sam.barrier();
  sam.send({ t: 'setParam', id: 'obj-1', key: 'note', value: 'du téléphone' }); await sam.barrier(); await sleep(80);
  check(denies(sam, i).length === 0 && valOf(await obj('obj-1'), 'note') === 'du téléphone', 'Sam (smartphone en page 2D, text-input) écrit la note');
  sam.send({ t: 'setParam', id: 'obj-1', key: 'fin', value: 3 }); await sam.barrier(); await sleep(80);
  const dFin = lastDeny(sam, i);
  check(dFin?.reason === 'forbidden' && dFin.cause === 'capability' && dFin.action === 'setParam' && dFin.property === 'fin' && dFin.needs.join() === 'pointer:mouse,display:2d' && valOf(await obj('obj-1'), 'fin') === 0, 'Sam : « fin » exige pointer:mouse (que le toucher n’a pas) : refus « forbidden », cause « capability », propriété et capacités exigées dites ; rien n’est écrit', J(dFin));
  check(/Réglage d'objet refusé \(forbidden — fin : exige la capacité pointer:mouse \+ display:2d, que cet appareil n'a pas ; appareil : smartphone, capacités déclarées : [^)]*pointer:touch/.test(log()), 'le journal du serveur dit pourquoi (propriété, capacités exigées, appareil, capacités déclarées)', log().split('\n').filter((l) => /Réglage d'objet refusé/.test(l)).join(' | '));
  sam.send({ t: 'setParam', id: 'obj-1', key: 'level', value: 3 }); await sam.barrier(); await sleep(80);
  check((await obj('obj-1'))?.exp?.level === 3, 'une propriété SANS editableOn reste permise depuis le smartphone (comportement d’avant)', J(await obj('obj-1')));
  sam.send({ t: 'deselect', id: 'obj-1' }); await sam.barrier();

  i = tia.mark();
  tia.send({ t: 'select', id: 'obj-2' }); await tia.barrier();
  tia.send({ t: 'setParam', id: 'obj-2', key: 'note', value: 'tablette' }); await tia.barrier(); await sleep(80);
  check(lastDeny(tia, i)?.cause === 'capability' && lastDeny(tia, i).property === 'note' && valOf(await obj('obj-2'), 'note') === '', 'Tia (tablette déclarée sans text-input) : note refusée par capacité', J(lastDeny(tia, i)));
  tia.send({ t: 'deselect', id: 'obj-2' }); await tia.barrier();

  i = erin.mark();
  erin.send({ t: 'select', id: 'obj-3' }); await erin.barrier();
  erin.send({ t: 'setParam', id: 'obj-3', key: 'note', value: 'ancien' }); erin.send({ t: 'setParam', id: 'obj-3', key: 'found', value: true }); await erin.barrier(); await sleep(80);
  const o3 = await obj('obj-3');
  check(lastDeny(erin, i)?.cause === 'capability' && valOf(o3, 'note') === '' && (o3?.exp?.found === true), 'Erin (appareil non déclaré) : la propriété à capacité est refusée (échec fermé), « found » (sans capacité) passe comme avant', J([lastDeny(erin, i), o3?.exp]));
  erin.send({ t: 'deselect', id: 'obj-3' }); await erin.barrier();

  // le rôle d'abord : propriété réservée à Admin, depuis un ordinateur qui a la capacité : refus de rôle, sans cause d'appareil
  i = alice.mark();
  alice.send({ t: 'select', id: 'obj-0' }); await alice.barrier();
  alice.send({ t: 'setParam', id: 'obj-0', key: 'secret', value: 'x' }); await alice.barrier(); await sleep(80);
  check(lastDeny(alice, i)?.reason === 'forbidden' && !('cause' in lastDeny(alice, i)), 'propriété réservée à Admin : refus de RÔLE, sans cause « capability » (l’appareil n’explique que ce qu’il retire)', J(lastDeny(alice, i)));
  alice.send({ t: 'deselect', id: 'obj-0' }); await alice.barrier();
  // le propriétaire d'abord
  i = alice.mark();
  alice.send({ t: 'setParam', id: 'obj-4', key: 'note', value: 'pas à moi' }); await alice.barrier();
  check(lastDeny(alice, i)?.reason === 'not-owner' && !('cause' in lastDeny(alice, i)), 'objet non tenu : « not-owner », sans cause d’appareil');
  // valeur invalide : refus de valeur comme avant
  i = alice.mark();
  alice.send({ t: 'select', id: 'obj-0' }); await alice.barrier();
  alice.send({ t: 'setParam', id: 'obj-0', key: 'note', value: '<script>' }); await alice.barrier(); await sleep(60);
  check(lastDeny(alice, i)?.reason === 'invalid' && !('cause' in lastDeny(alice, i)), 'valeur invalide (« < > ») : « invalid » comme avant');
  alice.send({ t: 'deselect', id: 'obj-0' }); await alice.barrier();

  /* ====================================================================================== 3 */
  section('3. Un casque qui entre en VR : nouveaux réglages (perm), plus de saisie de texte');
  i = bob.mark();
  bob.send({ t: 'select', id: 'obj-5' }); await bob.barrier();
  bob.send({ t: 'setParam', id: 'obj-5', key: 'note', value: 'casque 2D' }); await bob.barrier(); await sleep(80);
  check(denies(bob, i).length === 0 && valOf(await obj('obj-5'), 'note') === 'casque 2D', 'Bob (casque, page 2D, text-input estimé) écrit la note');
  i = bob.mark();
  bob.send({ t: 'mode', mode: 'vr', system: DECL('xr-headset', 'vr') }); await bob.barrier(); await sleep(100);
  const perm = bob.since(i, 'perm').at(-1);
  check(perm && C(perm.interaction) === C({ tooltipScale: 1.3, panelHeight: 1, speedScale: 0.8, help: false, pointing: 'cursor' }) && J(perm.actions) === J(bob.welcome.actions) && J(perm.roles) === J(bob.welcome.roles) && perm.canEdit === bob.welcome.canEdit && !('inactiveRoles' in perm), 'perm : « casque-vr » (qui étend « casque ») correspond maintenant (téléportation) : ses réglages s’ajoutent ; mêmes rôles, mêmes actions, même canEdit : aucun droit ne change', J(perm));
  check(/réglages d'interaction tenus par appareil changent \(casque XR, mode vr\)/.test(log()), 'le journal du serveur le dit');
  i = bob.mark();
  bob.send({ t: 'setParam', id: 'obj-5', key: 'note', value: 'casque VR' }); bob.send({ t: 'setParam', id: 'obj-5', key: 'level', value: 4 }); await bob.barrier(); await sleep(80);
  const dv = lastDeny(bob, i);
  check(dv?.cause === 'capability' && dv.property === 'note' && valOf(await obj('obj-5'), 'note') === 'casque 2D', 'Bob en VR : la note est refusée par capacité (pas de text-input en VR) ; la valeur n’a pas changé', J(dv));
  check(denies(bob, i).length === 1 && (await obj('obj-5'))?.exp?.level === 4, 'et « level » (sans capacité) passe depuis le casque en VR');
  i = bob.mark();
  bob.send({ t: 'mode', mode: 'desktop', system: DECL('xr-headset', 'desktop') }); await bob.barrier(); await sleep(100);
  const perm2 = bob.since(i, 'perm').at(-1);
  check(perm2 && C(perm2.interaction) === C({ tooltipScale: 1.3, panelHeight: 1, speedScale: 0.8 }), 'retour à la page 2D : perm avec les réglages de la classe seulement', J(perm2));
  i = bob.mark();
  bob.send({ t: 'setParam', id: 'obj-5', key: 'note', value: 'retour 2D' }); await bob.barrier(); await sleep(80);
  check(denies(bob, i).length === 0 && valOf(await obj('obj-5'), 'note') === 'retour 2D', 'la note est de nouveau modifiable');
  bob.send({ t: 'deselect', id: 'obj-5' }); await bob.barrier();
  // pas de perm quand les réglages ne changent pas
  i = sam.mark();
  sam.send({ t: 'mode', mode: 'ar', system: DECL('smartphone', 'ar') }); await sam.barrier(); await sleep(80);
  check(sam.since(i, 'perm').length === 0, 'Sam (smartphone) passe en AR : mêmes réglages (entrée de sa classe) → aucun perm');
  sam.send({ t: 'mode', mode: 'desktop', system: DECL('smartphone', 'desktop') }); await sam.barrier();

  /* ====================================================================================== 4 */
  section('4. Un client qui ment ne gagne ni réglage ni droit');
  const liar = new Client('player', 'Menteur', { system: { ...DECL('computer'), interaction: { tooltipScale: 3, morph: false }, roles: ['Admin'], isAdmin: true, canEdit: true, caps: DECL('computer').caps }, hello: { interaction: { tooltipScale: 3 }, roles: ['Admin'], isAdmin: true, canEdit: true } });
  await liar.ready; await sleep(100);
  check(!('interaction' in liar.welcome), 'un ordinateur qui joint des « interaction » à son hello ou à sa déclaration n’en reçoit aucun (seul le domaine décide)', J(liar.welcome.interaction));
  check(J(liar.welcome.roles) === J(['Participant']) && liar.welcome.canEdit === false, 'ni rôle d’administrateur ni droit d’éditeur');
  i = liar.mark();
  liar.send({ t: 'select', id: 'obj-6' }); await liar.barrier();
  liar.send({ t: 'setParam', id: 'obj-6', key: 'secret', value: 'je suis admin' }); await liar.barrier(); await sleep(80);
  check(lastDeny(liar, i)?.reason === 'forbidden' && !('cause' in lastDeny(liar, i)) && valOf(await obj('obj-6'), 'secret') === '', 'la propriété réservée à Admin reste refusée (refus de rôle)');
  // un casque qui prétend avoir text-input en VR : sa déclaration est crue (déclarée), mais ne lui donne que ce que son rôle permet déjà
  const fake = new Client('player', 'Faux', { system: { kind: 'xr-headset', caps: [...DECL('xr-headset', 'vr').caps, 'text-input'] } });
  await fake.ready; i = fake.mark();
  fake.send({ t: 'select', id: 'obj-7' }); await fake.barrier();
  fake.send({ t: 'setParam', id: 'obj-7', key: 'note', value: 'faux clavier' }); fake.send({ t: 'setParam', id: 'obj-7', key: 'secret', value: 'x' }); await fake.barrier(); await sleep(80);
  const o7 = await obj('obj-7');
  check(valOf(o7, 'note') === 'faux clavier' && valOf(o7, 'secret') === '' && lastDeny(fake, i)?.reason === 'forbidden' && !('cause' in lastDeny(fake, i)), 'un casque qui DÉCLARE text-input écrit la note (c’est ce qu’il déclare : adaptation) mais jamais la propriété d’Admin : la déclaration ne donne aucun droit', J([o7?.values, denies(fake, i)]));
  fake.close(); liar.close();

  /* ====================================================================================== 5 */
  section('5. Enregistrement : le refus par capacité est consigné');
  await sleep(300);
  const raw = await rawOf(RID);
  const denyCap = raw.filter((e) => e.e === 'deny' && e.cause === 'capability');
  check(denyCap.length >= 3 && denyCap.every((e) => e.reason === 'forbidden' && e.action === 'setParam' && typeof e.property === 'string' && e.uid), `${denyCap.length} événements deny / capability enregistrés (propriété, acteur, action)`, J(denyCap.slice(0, 2)));
  check(!raw.some((e) => JSON.stringify(e).includes('"tooltipScale"')), 'aucun réglage d’interaction n’est écrit dans l’enregistrement (c’est de l’interface, pas un événement de jeu)');
  await http('POST', '/api/rec/stop', {});   // un changement de domaine à chaud est refusé pendant un enregistrement
  check(!/\[error\]/.test(log()), 'aucune erreur serveur');

  /* ====================================================================================== 6 */
  section('6. Rechargement à chaud : domainChanged porte les réglages, et ils disparaissent avec le domaine');
  const dom = async (msg) => { const k = admin.mark(); admin.send({ t: 'a:domain', ...msg }); return waitFor(() => admin.since(k, 'admin:domain').find((m) => m.op === msg.op), 8000); };
  const ldm = await dom({ op: 'load', id: 'domains/monde-initial', state: 'scene' });
  check(ldm?.ok, 'monde-initial chargé à chaud', J(ldm));
  const dm1 = await waitFor(() => sam.of('domainChanged').at(-1));
  check(dm1 && !('interaction' in dm1) && !JSON.stringify(dm1.domain).includes('editableOn'), 'domainChanged (monde-initial) : ni interaction ni editableOn', J(dm1?.interaction));
  const k0 = sam.mark();
  const ld2 = await dom({ op: 'load', id: 'domains/interaction-a', state: 'scene' });
  check(ld2?.ok, 'interaction-a rechargé à chaud', J(ld2));
  const dm2 = await waitFor(() => sam.since(k0, 'domainChanged').at(-1));
  check(dm2 && C(dm2.interaction) === C(sam.welcome.interaction), 'domainChanged : Sam reçoit ses réglages', J(dm2?.interaction));
  const dm3 = await waitFor(() => alice.since(0, 'domainChanged').at(-1));
  check(dm3 && !('interaction' in dm3), 'domainChanged : Alice (aucune entrée) : rien');
  const dm4 = await waitFor(() => bob.since(0, 'domainChanged').at(-1));
  check(dm4 && C(dm4.interaction) === C({ tooltipScale: 1.3, panelHeight: 1, speedScale: 0.8 }), 'domainChanged : Bob (casque, page 2D) : les réglages de sa classe', J(dm4?.interaction));
  for (const c of [alice, sam, tia, bob, erin, admin, watcher]) c.close();
  await sleep(200);

  /* ====================================================================================== 7 */
  section('7. L’exemple versionné docs/guide/exemples/labo-interaction');
  await stopServer();
  await startServer({ data: path.join(TMP, 'data2'), domain: path.join(DOMS, 'labo-interaction.xrm.json') });
  const lp = new Client('player', 'LabPhone', { system: DECL('smartphone') }), lc = new Client('player', 'LabPC', { system: DECL('computer') }), lh = new Client('player', 'LabVR', { system: DECL('xr-headset', 'vr') });
  for (const c of [lp, lc, lh]) await c.ready;
  await watch();
  check(lp.welcome.interaction?.tooltipScale === 1.4 && lp.welcome.interaction.morph === false && lp.welcome.interaction.hoverFeedback === false, 'smartphone : info-bulle 1,4 fois plus grande, sans morph, sans survol', J(lp.welcome.interaction));
  check(!('interaction' in lc.welcome), 'ordinateur : rien ne change');
  check(lh.welcome.interaction?.tooltipScale === 1.3 && lh.welcome.interaction.panelHeight === 1 && lh.welcome.interaction.speedScale === 0.8, 'casque en VR : info-bulle 1,3, pupitre à 1 m, marche à 80 %', J(lh.welcome.interaction));
  check(lp.welcome.roles.join() === 'Participant' && (lp.welcome.actions ?? []).includes('select') && (lp.welcome.actions ?? []).includes('setParam'), 'le smartphone tient le rôle Operateur (select, setParam) dans cet exemple');
  let il = lp.mark();
  lp.send({ t: 'select', id: 'obj-0' }); await lp.barrier();
  lp.send({ t: 'setParam', id: 'obj-0', key: 'note', value: 'sur smartphone' }); await lp.barrier(); await sleep(80);
  check(denies(lp, il).length === 0 && valOf(await obj('obj-0'), 'note') === 'sur smartphone', 'la Note de la lentille se modifie depuis un smartphone (text-input)');
  il = lh.mark();
  lh.send({ t: 'select', id: 'obj-1' }); await lh.barrier();
  lh.send({ t: 'setParam', id: 'obj-1', key: 'note', value: 'depuis la VR' }); await lh.barrier(); await sleep(80);
  check(lastDeny(lh, il)?.cause === 'capability' && valOf(await obj('obj-1'), 'note') === '', 'et pas depuis un casque en VR : refus par capacité', J(lastDeny(lh, il)));
  for (const c of [lp, lc, lh, watcher]) c.close();
  await sleep(150);

  /* ====================================================================================== 8 */
  section('8. Rien ne change sans domaine, avec monde-initial, ou avec des appareils sans réglages');
  await stopServer();
  await startServer({ data: path.join(TMP, 'data3') });
  const z = new Client('player', 'Zoe', { system: DECL('smartphone') }); await z.ready;
  await watch();
  check(!('interaction' in z.welcome) && !('actions' in z.welcome) && z.welcome.domain.active === false, 'sans domaine : aucun « interaction » dans le welcome, même pour un smartphone');
  let iz = z.mark();
  z.send({ t: 'select', id: 'obj-0' }); z.send({ t: 'mode', mode: 'vr', system: DECL('xr-headset', 'vr') }); await z.barrier(); await sleep(100);
  z.send({ t: 'setParam', id: 'obj-0', key: 'found', value: true }); await z.barrier(); await sleep(60);
  check(z.since(iz, 'perm').length === 0 && denies(z, iz).length === 0 && (await obj('obj-0'))?.exp?.found === true, 'sans domaine : aucun perm au changement de mode, le casque règle « found » comme avant');
  z.close(); watcher.close();
  await stopServer();
  await startServer({ data: path.join(TMP, 'data4'), domain: path.join(DOMS, 'appareils-seuls.xrm.json') });
  const y = new Client('player', 'Yan', { system: DECL('smartphone') }); await y.ready;
  check(!('interaction' in y.welcome), 'domaine qui déclare des appareils mais aucun byDevice : aucun champ « interaction »');
  const iy = y.mark();
  y.send({ t: 'mode', mode: 'vr', system: DECL('xr-headset', 'vr') }); await y.barrier(); await sleep(100);
  check(y.since(iy, 'perm').length === 0, 'et aucun perm au changement de mode');
  check(!/Interaction par appareil|editableOn/.test(server.output()), 'le journal de démarrage ne mentionne ni interaction ni editableOn');
  y.close();

  /* ====================================================================================== 9 */
  section('9. Banc d’essai (partie dynamique) : ce que sert le serveur et les refus par capacité');
  await stopServer();
  const rep = await runBench({ model: interA.model, scene: interA.scene, source: { model: 'interaction-a.xrm.json', scene: 'interaction-a.xrs.json' } }, { layers: ['structure', 'instanciation', 'roles', 'appareils'], limits: { totalMs: 90000 } });
  const lay = (rep.layers ?? rep.report?.layers ?? []).find((l) => l.id === 'appareils');
  check(lay, 'le banc rend la couche appareils', J(Object.keys(rep)));
  const codes = (lay?.findings ?? []).map((f) => `${f.level}:${f.code}`);
  check(!codes.some((c) => /^error:/.test(c)), 'aucune erreur de la couche appareils', codes.join(' '));
  check(codes.includes('info:device-capability-checked'), 'le banc a joué l’écriture des propriétés à capacité depuis chaque appareil et mode (refus exactement quand la capacité manque)', codes.join(' '));
  const combos = lay?.data?.dynamic?.combos ?? [];
  check(combos.length === 6 && combos.every((c) => c.capChecks.length >= 1 && c.capChecks.every((k) => k.expectDenied === k.denied && !k.deniedOther)), 'six combinaisons, chacune avec ses refus attendus (« fin » : refusé depuis tout appareil sans pointer:mouse)', J(combos.map((c) => [c.kind, c.mode, c.capChecks.map((k) => [k.property, k.expectDenied, k.denied])])));
  const sm = combos.find((c) => c.kind === 'smartphone' && c.mode === 'desktop');
  check(C(sm?.served) === C({ tooltipScale: 1.6, morph: false, hoverFeedback: false, panelScale: 1.4, lookSpeed: 1.5 }), 'les réglages servis au smartphone sont ceux que calcule le modèle', J(sm?.served));
  const vr = combos.find((c) => c.kind === 'xr-headset' && c.mode === 'vr');
  check(vr?.served?.help === false && vr.served.tooltipScale === 1.3, 'et ceux du casque en VR (mise à jour par perm prise en compte)', J(vr?.served));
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
