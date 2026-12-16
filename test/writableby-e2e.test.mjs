// Test de BOUT EN BOUT du LOT E, partie 1 (correctif « writableBy et rôles de scène ») : un vrai serveur éphémère (ports aléatoires, dossier de données temporaire,
// bibliothèque de domaines temporaire), des clients simulés par WebSocket qui DÉCLARENT chacun un appareil.
//   1. domaine « wb-scene » : la scène affecte le rôle `Operateur` (tenu depuis un ordinateur ou un casque) à tous les joueurs : un ordinateur écrit la propriété réservée à `Operateur` ;
//      un smartphone et un ancien client (rôle non tenu depuis l'appareil) sont refusés ; un rôle donné à UN joueur (name:Zoe) ne profite qu'à lui ; le welcome porte `effectiveRoles` ;
//   2. domaine « wb-sans-affectation » : la même chose SANS l'affectation de l'opérateur : refus, et aucun champ `effectiveRoles` (messages d'avant) ;
//   3. le monde d'origine (sans domaine) et `monde-initial` : aucun champ de plus, aucun refus de plus ;
//   4. un client qui MENT (roles, effectiveRoles dans sa déclaration) ne gagne rien ;
//   5. l'exemple versionné docs/guide/exemples/labo-interaction (sans contournement).
// Usage : node test/writableby-e2e.test.mjs  (ou npm run test:writableby)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { declarationFields } from '../public/js/system.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 36500 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3300;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-wbl-e2e-'));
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
const model = (id) => ({
  format: 'xr-vem-domain', version: 1, id, name: id,
  devices: [
    { id: 'poste', kind: 'computer', capabilities: ['pointer:mouse', 'text-input', 'display:2d'] },
    { id: 'casque', kind: 'xr-headset', capabilities: ['pointer:ray6dof', 'hands:controllers'] },
    { id: 'mobile', kind: 'smartphone', capabilities: ['pointer:touch', 'text-input', 'display:2d'] },
  ],
  organisation: { roles: [
    { id: 'Participant', actorKind: 'any', allowedActions: ['select', 'deselect', 'hover', 'point', 'setParam', 'rename', 'setColor'] },
    { id: 'Operateur', actorKind: 'any', deviceKinds: ['computer', 'xr-headset'], allowedActions: ['select', 'deselect', 'setParam'] },
    { id: 'Chef', actorKind: 'human', allowedActions: ['select', 'deselect', 'setParam'] },
    { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }, { id: 'Moniteur', actorKind: 'human' },
  ], procedures: [] },
  classes: [{ id: 'Chose', interaction: { selectable: true }, properties: [
    { name: 'a', type: 'int', range: [0, 9], default: 0, writableBy: ['Operateur'] },
    { name: 'b', type: 'int', range: [0, 9], default: 0, writableBy: ['Participant'] },
    { name: 'c', type: 'int', range: [0, 9], default: 0, writableBy: ['Chef'] },
    { name: 'f', type: 'int', range: [0, 9], default: 0, writableBy: ['Admin'] },
  ] }],
});
const scene = (id, assignments) => ({ format: 'xr-vem-scene', version: 1, domain: id, instances: [0, 1, 2, 3, 4].map((n) => ({ id: `obj-${n}`, class: 'Chose', label: `Chose ${n}`, p: [n, 1, 0] })), assignments });
const BASE_ASSIGN = [{ role: 'Participant', who: 'any-player' }, { role: 'Chef', who: 'name:Zoe' }, { role: 'Admin', who: 'admin' }, { role: 'Moniteur', who: 'monitor' }];
const writeDomain = (id, assignments) => {
  writeFileSync(path.join(DOMS, `${id}.xrm.json`), JSON.stringify(model(id), null, 2));
  writeFileSync(path.join(DOMS, `${id}.xrs.json`), JSON.stringify(scene(id, assignments), null, 2));
};
writeDomain('wb-scene', [...BASE_ASSIGN, { role: 'Operateur', who: 'any-player' }]);
writeDomain('wb-sans-affectation', BASE_ASSIGN);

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

const roleSetOf = (m) => J(m ?? null);
/** Prend l'objet, tente d'écrire `key`, rend { deny, value } (la valeur est relue par l'observateur). */
async function tryWrite(c, id, key, value) {
  const i = c.mark();
  c.send({ t: 'select', id }); await c.barrier();
  const selDeny = c.since(i, 'deny').at(-1);
  c.send({ t: 'setParam', id, key, value }); await c.barrier(); await sleep(60);
  const deny = c.since(i, 'deny').filter((d) => d !== selDeny).at(-1);
  const got = valOf(await obj(id), key) ?? (await obj(id))?.exp?.[key];
  c.send({ t: 'deselect', id }); await c.barrier();
  return { deny, selDeny, got };
}

try {
  /* ====================================================================================== 1 */
  section('1. « wb-scene » : la scène donne Operateur à tous les joueurs');
  await startServer({ data: path.join(TMP, 'd1'), domain: path.join(DOMS, 'wb-scene.xrm.json') });
  const rr = (await http('POST', '/api/rec/start', { name: 'writableby' })).body;
  await watch();
  const alice = new Client('player', 'Alice', { system: DECL('computer') });
  const sam = new Client('player', 'Sam', { system: DECL('smartphone') });
  const bob = new Client('player', 'Bob', { system: DECL('xr-headset', 'vr') });
  const erin = new Client('player', 'Erin');                                   // client ancien
  const zoe = new Client('player', 'Zoe', { system: DECL('computer') });
  const liar = new Client('player', 'Menteur', { system: DECL('smartphone'), hello: { roles: ['Operateur', 'Admin'], effectiveRoles: ['Operateur', 'Admin'], canEdit: true, admin: true } });
  for (const c of [alice, sam, bob, erin, zoe, liar]) await c.ready;
  await sleep(200);
  check(roleSetOf(alice.welcome.roles) === J(['Participant']) && roleSetOf(alice.welcome.effectiveRoles) === J(['Participant', 'Operateur']), 'Alice (ordinateur) : roles = Participant (session), effectiveRoles = Participant + Operateur (scène)', J([alice.welcome.roles, alice.welcome.effectiveRoles]));
  check(roleSetOf(bob.welcome.effectiveRoles) === J(['Participant', 'Operateur']), 'Bob (casque XR) : effectiveRoles = Participant + Operateur', J(bob.welcome.effectiveRoles));
  check(!('effectiveRoles' in sam.welcome) && !('effectiveRoles' in erin.welcome), 'Sam (smartphone) et Erin (non déclaré) : Operateur non tenu → effectiveRoles identique à roles → champ ABSENT', J([sam.welcome.effectiveRoles, erin.welcome.effectiveRoles]));
  check(roleSetOf(zoe.welcome.effectiveRoles) === J(['Participant', 'Chef', 'Operateur']), 'Zoe : + Chef (affectation name:Zoe) et Operateur, dans l’ordre de la scène', J(zoe.welcome.effectiveRoles));
  check(J(sam.welcome.inactiveRoles?.map((r) => r.role)) === J(['Operateur']), 'Sam : Operateur est annoncé comme non tenu depuis son appareil (lot B, inchangé)');

  let r = await tryWrite(alice, 'obj-0', 'a', 4);
  check(!r.deny && r.got === 4, 'Alice écrit « a » (Operateur, donné par la scène) : objUpdate, valeur 4', J(r));
  r = await tryWrite(alice, 'obj-0', 'b', 5);
  check(!r.deny && r.got === 5, 'Alice écrit « b » (Participant) comme avant');
  r = await tryWrite(alice, 'obj-0', 'f', 5);
  check(r.deny?.reason === 'forbidden' && !('cause' in r.deny) && r.got === 0, 'Alice : « f » (Admin) refusée « forbidden » : un rôle donné à d’autres ne lui profite pas', J(r));
  r = await tryWrite(alice, 'obj-0', 'c', 5);
  check(r.deny?.reason === 'forbidden' && r.got === 0, 'Alice : « c » (Chef, donné à Zoe seulement) refusée', J(r));
  r = await tryWrite(bob, 'obj-1', 'a', 6);
  check(!r.deny && r.got === 6, 'Bob (casque XR) écrit « a »', J(r));
  r = await tryWrite(sam, 'obj-2', 'a', 7);
  check(r.deny?.reason === 'forbidden' && r.got === 0, 'Sam (smartphone) : « a » refusée « forbidden » (Operateur non tenu depuis un smartphone)', J(r));
  r = await tryWrite(sam, 'obj-2', 'b', 7);
  check(!r.deny && r.got === 7, 'Sam écrit « b » (Participant, sans restriction d’appareil)', J(r));
  r = await tryWrite(erin, 'obj-3', 'a', 8);
  check(r.deny?.reason === 'forbidden' && r.got === 0, 'Erin (non déclaré) : « a » refusée (échec fermé)', J(r));
  r = await tryWrite(zoe, 'obj-3', 'c', 9);
  check(!r.deny && r.got === 9, 'Zoe écrit « c » (Chef par name:Zoe)', J(r));
  r = await tryWrite(liar, 'obj-4', 'a', 3);
  check(r.deny?.reason === 'forbidden' && r.got === 0 && !('effectiveRoles' in liar.welcome) && roleSetOf(liar.welcome.roles) === J(['Participant']), 'Menteur (smartphone qui déclare roles, effectiveRoles, canEdit, admin) : aucun droit de plus, welcome inchangé', J([r, liar.welcome.roles]));
  r = await tryWrite(liar, 'obj-4', 'f', 3);
  check(r.deny?.reason === 'forbidden' && r.got === 0, 'Menteur : « f » (Admin) refusée');
  check(/Réglage d'objet refusé \(forbidden — a : réservée aux rôles Operateur\)/.test(server.output()), 'le journal du serveur dit pourquoi : « a : réservée aux rôles Operateur »', server.output().split('\n').filter((l) => /refusé/.test(l)).slice(0, 3).join(' | '));
  // l'enregistrement : « param » pour les écritures acceptées, aucun format nouveau
  const raw = await rawOf(rr.id);
  const params = raw.filter((e) => e.e === 'param');
  check(params.length >= 4 && params.every((e) => Object.keys(e).every((k) => ['ts', 'e', 'uid', 'obj', 'key', 'value'].includes(k))), 'enregistrement : événements « param » aux champs d’avant, rien de plus', J(params[0]));
  // un joueur qui change d'appareil en cours de session : ses rôles effectifs suivent (perm)
  const i = erin.mark();
  erin.send({ t: 'mode', mode: 'desktop', system: DECL('computer') }); await erin.barrier(); await sleep(100);
  const perm = erin.since(i, 'perm').at(-1);
  check(perm && roleSetOf(perm.effectiveRoles) === J(['Participant', 'Operateur']), 'Erin déclare un ordinateur : le perm porte effectiveRoles (Operateur devient tenu)', J(perm));
  r = await tryWrite(erin, 'obj-3', 'a', 2);
  check(!r.deny && r.got === 2, 'et le serveur la laisse écrire « a » maintenant', J(r));
  for (const c of [alice, sam, bob, erin, zoe, liar]) c.close();
  watcher.close();
  await stopServer();

  /* ====================================================================================== 2 */
  section('2. « wb-sans-affectation » : sans l’affectation, refus ; aucun champ de plus');
  await startServer({ data: path.join(TMP, 'd2'), domain: path.join(DOMS, 'wb-sans-affectation.xrm.json') });
  await watch();
  const dan = new Client('player', 'Dan', { system: DECL('computer') });
  await dan.ready;
  check(!('effectiveRoles' in dan.welcome), 'Dan (ordinateur) : effectiveRoles absent (identique à roles)', J(dan.welcome.effectiveRoles));
  r = await tryWrite(dan, 'obj-0', 'a', 4);
  check(r.deny?.reason === 'forbidden' && r.got === 0, 'Dan : « a » (Operateur) refusée : la scène ne le lui donne pas', J(r));
  r = await tryWrite(dan, 'obj-0', 'b', 4);
  check(!r.deny && r.got === 4, 'Dan : « b » (Participant) écrite comme avant');
  dan.close(); watcher.close();
  await stopServer();

  /* ====================================================================================== 3 */
  section('3. Sans domaine et avec « monde-initial » : rien ne change');
  for (const [label, domain] of [['sans domaine', null], ['monde-initial', path.join(DOMS, 'monde-initial.xrm.json')]]) {
    await startServer({ data: path.join(TMP, `d3-${label.length}`), domain });
    await watch();
    const eve = new Client('player', 'Eve', { system: DECL('smartphone') });
    await eve.ready;
    check(!('effectiveRoles' in eve.welcome), `${label} : welcome sans effectiveRoles (message identique à celui d’avant)`, J(Object.keys(eve.welcome)));
    const o = eve.welcome.objects.find((x) => x.selectable !== false);
    const cls = eve.welcome.domain?.classes?.[o.classId ?? 'Legacy'];
    const prop = cls?.properties?.find((p) => p.writableBy?.includes('Participant') && ['int', 'bool', 'enum', 'float'].includes(p.type));
    check(!!prop, `${label} : une propriété que Participant écrit existe`);
    const v = prop.type === 'bool' ? !(o.values?.[prop.name] ?? o.exp?.[prop.name]) : prop.type === 'enum' ? prop.values.find((x) => x !== (o.values?.[prop.name] ?? o.exp?.[prop.name])) : prop.type === 'int' ? ((o.values?.[prop.name] ?? o.exp?.[prop.name] ?? 0) === (prop.range?.[0] ?? 0) ? (prop.range?.[0] ?? 0) + 1 : (prop.range?.[0] ?? 0)) : 0.5;
    const w = await tryWrite(eve, o.id, prop.name, v);
    check(!w.deny, `${label} : un joueur écrit ${prop.name} comme avant`, J(w));
    eve.close(); watcher.close();
    await stopServer();
  }

  /* ====================================================================================== 4 */
  section('4. Exemple versionné « labo-interaction » (sans contournement)');
  await startServer({ data: path.join(TMP, 'd4'), domain: path.join(DOMS, 'labo-interaction.xrm.json') });
  await watch();
  const gus = new Client('player', 'Gus', { system: DECL('computer') });
  const hal = new Client('player', 'Hal', { system: DECL('xr-headset', 'vr') });
  await gus.ready; await hal.ready;
  const target = gus.welcome.objects.find((o) => o.classId && o.selectable !== false);
  check(roleSetOf(gus.welcome.effectiveRoles) === J(['Participant', 'Operateur']), 'Gus (ordinateur) : Operateur par la scène, tenu depuis un ordinateur', J(gus.welcome.effectiveRoles));
  r = await tryWrite(gus, target.id, 'note', 'bonjour');
  check(!r.deny && r.got === 'bonjour', 'Gus écrit la note : la propriété ne liste plus Participant, la scène suffit', J(r));
  r = await tryWrite(hal, target.id, 'note', 'casque');
  check(r.deny?.reason === 'forbidden' && r.deny.cause === 'capability' && r.got === 'bonjour', 'Hal (casque en VR) : refus par capacité (text-input), comme dans le guide', J(r));
  r = await tryWrite(hal, target.id, 'regle', true);
  check(!r.deny && r.got === true, 'Hal règle « regle » (Operateur par la scène, tenu depuis un casque)', J(r));
  gus.close(); hal.close(); watcher.close();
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
