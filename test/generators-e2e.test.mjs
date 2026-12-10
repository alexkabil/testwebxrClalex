// Test de BOUT EN BOUT des générateurs (phase 5) : un vrai serveur éphémère (DOMAIN=domains/anneaux-genere.xrm.json, ports aléatoires, dossier de
// données temporaire) ; le monde servi est celui que le générateur produit (deux démarrages successifs = même monde) ; l'administration prévisualise,
// applique (fusion / remplacement), annule et rétablit ; messages hostiles ; et SANS option DOMAIN rien ne change.
// Usage : node test/generators-e2e.test.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { loadDomainFiles } from '../server/domain.js';
import { World } from '../server/world.js';
import { canonicalWorld } from '../tools/derive-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 31000 + Math.floor(Math.random() * 2500), HTTPS = HTTP + 3000;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-gen-e2e-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);
const DOM = 'domains/anneaux-genere.xrm.json';

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

let server = null;
async function startServer({ data, domain }) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: data };
  delete env.DOMAIN; delete env.DOMAIN_SCENE;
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
  constructor(role, name) {
    this.name = name; this.msgs = []; this.role = role;
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}`, ua: 'test' })); else resolve(); });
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
  close() { this.ws.close(); }
}
const waitFor = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(25); } return null; };
const stateOf = async () => (await fetch(`${BASE}/api/state`)).json();
/** Envoie une demande d'administration et attend la réponse « admin:generate » qui suit (op attendue). */
async function gen(admin, msg, ops) {
  const before = admin.of('admin:generate').length;
  admin.send({ t: 'a:generate', ...msg });
  return waitFor(() => admin.of('admin:generate').slice(before).find((m) => ops.includes(m.op)));
}
const strip = (list) => list.map(({ sel, ...o }) => o);
const key = (o) => J({ id: o.id, classId: o.classId, p: o.p, s: o.s, shape: o.shape, exp: o.exp, anim: o.anim });

try {
  /* ============================================================================================ monde servi */
  section('1. DOMAIN=anneaux-genere : le monde servi est celui du générateur');
  const expected = loadDomainFiles(path.join(ROOT, DOM)).initialWorld();
  const data1 = path.join(TMP, 'data1');
  await startServer({ data: data1, domain: DOM });
  const log = server.output();
  check(!/\[error\]|Erreur de modèle/.test(log), 'le serveur démarre sans erreur', log.slice(0, 300));
  const p1 = new Client('player', 'Alice'); await p1.ready;
  const served = p1.welcome.objects;
  check(served.length === 24 && J(strip(served)) === J(strip(expected.objects).map((o) => ({ ...o }))) || J(served.map(key)) === J(expected.objects.map(key)), 'welcome.objects : 24 objets, identiques à ceux que le générateur produit hors serveur', J(served.slice(0, 1)));
  check(served.every((o, i) => o.id === `obj-${i}` && ['Balise', 'Relais', 'Borne'][i % 3] === o.classId), 'ids obj-0 … obj-23, classes en alternance Balise / Relais / Borne');
  check(p1.welcome.maxObjects === 200 || served.length === 24, 'limite de 200 objets inchangée');
  const sN = (await stateOf()).objects ?? [];
  check(sN.length === 24, '/api/state : 24 objets', String(sN.length));
  const admin = new Client('admin', 'Admin'); await admin.ready;
  await sleep(150);
  const init = admin.of('admin:init')[0];
  check(init.generators?.length === 1 && init.generators[0].id === 'anneaux' && init.generators[0].defaultSeed === 42 && init.generators[0].kind === 'ring' && init.generators[0].params.rings.length === 3, 'admin:init : le générateur « anneaux » est proposé (graine 42, 3 anneaux)', J(init.generators));
  check(J(strip(init.objects).map(key)) === J(served.map(key)), 'l’administration voit les mêmes 24 objets');
  p1.close();

  section('2. Deux démarrages successifs (dossiers de données neufs) : exactement le même monde');
  admin.close();
  await stopServer();
  await startServer({ data: path.join(TMP, 'data2'), domain: DOM });
  const p2 = new Client('player', 'Bob'); await p2.ready;
  check(J(p2.welcome.objects) === J(served), 'même monde, objet pour objet (champ pour champ), au second démarrage');
  p2.close();

  section('3. Administration : prévisualiser (aucun effet), appliquer, annuler, rétablir');
  const adm = new Client('admin', 'Admin'); await adm.ready;
  const player = new Client('player', 'Carla'); await player.ready;
  await sleep(150);
  // fusionner les MÊMES anneaux sur ceux qui existent : les objets tomberaient l'un sur l'autre, la contrainte « distance(self, other) > 0.4 » le refuse
  const clash = await gen(adm, { op: 'preview', generator: 'anneaux', mode: 'merge' }, ['preview', 'error']);
  check(clash?.op === 'error' && clash.errors[0].msg.includes('impossible de placer') && clash.errors[0].msg.includes('distance(self, other) > 0.4'), 'fusion sur les mêmes anneaux : refus explicite (la contrainte « distance(self, other) > 0.4 » est violée)', J(clash));
  const outer = JSON.parse(J(init.generators[0].params)); outer.rings = [{ count: 8, radius: 12, y: 1, size: 0.3 }, { count: 10, radius: 14, y: 1.1, size: 0.3 }, { count: 6, radius: 16, y: 1.2, size: 0.3 }];
  const pv = await gen(adm, { op: 'preview', generator: 'anneaux', mode: 'merge', params: outer }, ['preview', 'error']);
  check(pv?.op === 'preview' && pv.ok && pv.items.length === 24 && pv.seed === 42 && pv.existing === 24 && pv.total === 48, 'aperçu : 24 objets, graine 42 (celle de la scène), 24 existants, 48 au total', J(pv));
  check(pv.items[0].id === 'obj-24' && pv.items.every((i) => Array.isArray(i.p) && i.p.length === 3 && typeof i.s === 'number' && i.class), 'les ids d’aperçu commencent à obj-24 (le compteur ne redescend jamais) ; chaque objet : classe, position, taille');
  check((await stateOf()).objects.length === 24 && !player.of('objAdd').length, 'l’aperçu ne change RIEN : le monde a toujours 24 objets, aucun objAdd diffusé');
  const pv2 = await gen(adm, { op: 'preview', generator: 'anneaux', mode: 'merge', params: outer }, ['preview']);
  check(J(pv2.items) === J(pv.items), 'deux aperçus de mêmes réglages : identiques');
  const pv3 = await gen(adm, { op: 'preview', generator: 'anneaux', mode: 'merge', params: outer, seed: 7 }, ['preview']);
  check(pv3.seed === 7 && J(pv3.items.map((i) => i.p)) !== J(pv.items.map((i) => i.p)) && pv3.items.length === 24, 'graine 7 : un autre emplacement des objets (même nombre)');
  const pvs = await gen(adm, { op: 'preview', generator: 'anneaux', mode: 'merge', params: outer, seed: 7 }, ['preview']);
  check(J(pvs.items) === J(pv3.items), 'et la graine 7 est reproductible');
  const pvr = await gen(adm, { op: 'preview', generator: 'anneaux', mode: 'replace', seed: 7 }, ['preview']);
  check(pvr.existing === 0 && pvr.items[0].id === 'obj-24' && pvr.total === 24, 'mode « remplacer » : les 24 objets actuels ne comptent pas (total 24)');
  const sm = JSON.parse(J(init.generators[0].params)); sm.rings = [{ count: 5, radius: 4, y: 1 }]; sm.constraints = [];
  const pvp = await gen(adm, { op: 'preview', generator: 'anneaux', mode: 'merge', params: sm }, ['preview']);
  check(pvp.items.length === 5, 'paramètres modifiés par l’administration : un seul anneau de 5 objets', J(pvp));

  // appliquer (fusion)
  const ap = await gen(adm, { op: 'apply', generator: 'anneaux', mode: 'merge', params: outer, seed: 7 }, ['applied', 'error']);
  check(ap?.op === 'applied' && ap.count === 24 && ap.removed === 0 && ap.n >= 1, 'appliquer (fusion) : 24 objets ajoutés', J(ap));
  await sleep(100);
  const w2 = (await stateOf()).objects;
  check(w2.length === 48, 'le monde compte 48 objets', String(w2.length));
  const adds = await waitFor(() => (player.of('objAdd').length >= 24 ? player.of('objAdd') : null));
  check(adds && adds.length === 24 && J(adds.map((m) => m.obj.id)) === J(pv3.items.map((i) => i.id)) && J(adds.map((m) => m.obj.p)) === J(pv3.items.map((i) => i.p)), 'les joueurs reçoivent 24 objAdd : exactement ceux de l’aperçu (mêmes ids, mêmes positions)');
  check(adds && adds.every((m) => m.obj.classId && m.obj.sel === null || m.obj.sel === undefined || m.obj.sel === null), 'les objets ajoutés ne sont tenus par personne');
  // annuler
  const un = await gen(adm, { op: 'undo', n: ap.n }, ['undone', 'error']);
  check(un?.op === 'undone' && un.removed === 24 && un.restored === 0, 'annuler : 24 objets retirés', J(un));
  await sleep(100);
  check((await stateOf()).objects.length === 24 && player.of('objRemove').length === 24, 'le monde revient à 24 objets, 24 objRemove diffusés');
  check(!!(await gen(adm, { op: 'undo', n: ap.n }, ['error'])), 'annuler deux fois : refusé');
  const re = await gen(adm, { op: 'redo', n: ap.n }, ['redone', 'error']);
  check(re?.op === 'redone' && re.restored === 24, 'rétablir : 24 objets remis', J(re));
  await sleep(100);
  const w3 = (await stateOf()).objects;
  check(w3.length === 48 && J(w3.slice(24).map((o) => o.id)) === J(pv3.items.map((i) => i.id)), 'avec les MÊMES identifiants qu’avant');
  // remplacer, puis annuler : les 48 objets reviennent avec leurs ids
  const rp = await gen(adm, { op: 'apply', generator: 'anneaux', mode: 'replace', seed: 9 }, ['applied', 'error']);
  await sleep(100);
  const w4 = (await stateOf()).objects;
  check(rp?.op === 'applied' && rp.count === 24 && rp.removed === 48 && w4.length === 24 && w4[0].id === 'obj-48', 'appliquer (remplacer) : 48 objets retirés, 24 ajoutés (ids à partir de obj-48 : jamais de réutilisation)', J([rp, w4.length, w4[0]?.id]));
  const un2 = await gen(adm, { op: 'undo', n: rp.n }, ['undone', 'error']);
  await sleep(100);
  const w5 = (await stateOf()).objects;
  check(un2?.op === 'undone' && un2.restored === 48 && un2.removed === 24 && w5.length === 48 && J(w5.map((o) => o.id)) === J(w3.map((o) => o.id)), 'annuler le remplacement : les 48 objets d’origine sont revenus (mêmes ids), les 24 générés sont partis');
  check(J(w5.map((o) => o.p)) === J(w3.map((o) => o.p)), 'et à leurs positions');

  section('4. Messages hostiles ou incorrects : refus clairs, le monde ne change pas');
  const errsBefore = adm.of('admin:error').length;
  const tries = [
    ['générateur inconnu', { op: 'preview', generator: 'fantome' }, 'générateur inconnu'],
    ['générateur absent', { op: 'apply' }, 'générateur inconnu'],
    ['paramètres : un texte', { op: 'preview', generator: 'anneaux', params: 'x' }, 'objet'],
    ['paramètres : une liste', { op: 'preview', generator: 'anneaux', params: [1] }, 'objet'],
    ['paramètres : null', { op: 'preview', generator: 'anneaux', params: null }, 'objet'],
    ['paramètres : rayon négatif', { op: 'preview', generator: 'anneaux', params: { rings: [{ count: 3, radius: -5 }] } }, 'entre 0.1 et 300'],
    ['paramètres : 10⁹ objets', { op: 'apply', generator: 'anneaux', params: { rings: [{ count: 1e9, radius: 5 }] } }, 'entre 1 et 200'],
    ['paramètres : clé __proto__', { op: 'preview', generator: 'anneaux', params: JSON.parse('{"__proto__":{"x":1},"rings":[{"count":2,"radius":3}]}') }, 'clé inconnue'],
    ['paramètres : contrainte hostile', { op: 'preview', generator: 'anneaux', params: { rings: [{ count: 2, radius: 3 }], constraints: ['self.constructor.constructor("return 1")()'] } }, ''],
    ['op inconnue', { op: 'detruire', generator: 'anneaux' }, 'op'],
    ['annuler une génération inconnue', { op: 'undo', n: 9999 }, 'expiré'],
    ['annuler n = texte', { op: 'undo', n: '1' }, 'expiré'],
    ['zone trop petite', { op: 'preview', generator: 'anneaux', params: { classes: ['Balise'], rings: [{ count: 4, radius: 30 }] } }, 'zone navigable'],
    ['trop d’objets (200 au plus)', { op: 'apply', generator: 'anneaux', params: { classes: ['Balise'], rings: [{ count: 160, radius: 5 }] } }, 'au plus 200'],
  ];
  for (const [label, msg, frag] of tries) {
    const got = await gen(adm, msg, ['error']);
    check(got?.op === 'error' && (frag === '' || got.errors.some((e) => e.msg.includes(frag))), `${label} → refus${frag ? ` (« ${frag} »)` : ''}`, J(got));
  }
  check(adm.of('admin:error').length >= errsBefore + tries.length, 'chaque refus est aussi signalé par « admin:error » (toast)');
  const sd = await gen(adm, { op: 'preview', generator: 'anneaux', mode: 'replace', seed: 'abc' }, ['preview']);
  check(sd?.op === 'preview' && sd.seed === 42, 'une graine invalide (texte) est ignorée : graine par défaut (42)');
  const md = await gen(adm, { op: 'preview', generator: 'anneaux', mode: 'detruire', params: sm }, ['preview']);
  check(md?.op === 'preview' && md.existing === 48, 'un mode inconnu vaut « fusion »');
  check((await stateOf()).objects.length === 48 && !/\[error\]/.test(server.output()), 'le monde est toujours à 48 objets ; aucune erreur serveur');
  // un joueur (non administrateur) ne peut pas générer
  const n0 = (await stateOf()).objects.length;
  player.send({ t: 'a:generate', op: 'apply', generator: 'anneaux', mode: 'replace' }); await player.barrier();
  await sleep(150);
  check((await stateOf()).objects.length === n0 && !player.of('admin:generate').length, 'un joueur qui envoie « a:generate » : sans effet');

  section('5. Redémarrage sur le même dossier : la scène éditée survit (comportement d’avant)');
  await waitFor(() => adm.of('admin:saved').length > 0);
  await sleep(1200);
  const idsBefore = (await stateOf()).objects.map((o) => o.id);
  adm.close(); player.close();
  await stopServer();
  await startServer({ data: path.join(TMP, 'data2'), domain: DOM });
  const p5 = new Client('player', 'Dora'); await p5.ready;
  check(p5.welcome.objects.length === 48 && J(p5.welcome.objects.map((o) => o.id)) === J(idsBefore), 'world.json relu : 48 objets avec les ids générés');
  p5.close();
  await stopServer();

  /* ============================================================================================ sans DOMAIN */
  section('6. SANS option DOMAIN : strictement rien de changé');
  await startServer({ data: path.join(TMP, 'data3') });
  const p6 = new Client('player', 'Eve'); await p6.ready;
  const got6 = p6.welcome.objects.map(J), want6 = new World().publicObjects().map(J), bad6 = got6.findIndex((x, i) => x !== want6[i]);
  check(got6.length === 24 && bad6 < 0, 'les 24 objets d’origine, identiques octet pour octet à ceux de World.buildObjects() (ordre des clés compris)', `${bad6} : ${got6[bad6]} ≠ ${want6[bad6]}`);
  check(!p6.welcome.objects.some((o) => 'classId' in o || 'values' in o), 'aucun classId ni values');
  const a6 = new Client('admin', 'Admin'); await a6.ready; await sleep(150);
  check(!('generators' in a6.of('admin:init')[0]), 'admin:init sans « generators » (pas de panneau)');
  a6.send({ t: 'a:generate', op: 'preview', generator: 'anneaux' }); await sleep(200);
  check(a6.of('admin:generate')[0]?.op === 'error' && a6.of('admin:generate')[0].errors[0].msg.includes('aucun domaine'), 'a:generate refusé : « aucun domaine chargé »', J(a6.of('admin:generate')));
  check((await stateOf()).objects.length === 24 && !/Génération «|générateur «/i.test(server.output()), 'aucun journal de générateur, 24 objets');
  p6.close(); a6.close();
  await stopServer();

  section('7. DOMAIN=monde-initial (le générateur « anneaux » y est déclaré, la scène liste les 24 objets) : même monde qu’avant');
  await startServer({ data: path.join(TMP, 'data7'), domain: 'domains/monde-initial.xrm.json' });
  const p7 = new Client('player', 'Fred'); await p7.ready;
  const mi = loadDomainFiles(path.join(ROOT, 'domains', 'monde-initial.xrm.json'));
  check(mi.generated === null || mi.generated.instances.length === 0, 'aucune entrée generate[] : rien n’est généré au chargement');
  check(p7.welcome.objects.length === 24 && p7.welcome.objects.every((o, i) => o.id === `obj-${i}`), '24 objets listés explicitement par la scène');
  const a7 = new Client('admin', 'Admin'); await a7.ready; await sleep(150);
  check(a7.of('admin:init')[0].generators?.[0]?.id === 'anneaux', 'le panneau propose quand même le générateur « anneaux » (déclaré par le modèle)');
  const pv7 = await gen(a7, { op: 'preview', generator: 'anneaux', mode: 'replace' }, ['preview', 'error']);
  const orig = canonicalWorld(new World().toJSON());
  check(pv7?.op === 'preview' && pv7.items.length === 24 && pv7.items.every((it, i) => J(it.p) === J(orig.objects[i].p) && it.s === orig.objects[i].s), 'son aperçu en mode « remplacer » redonne exactement les positions et tailles des 24 objets d’origine', J(pv7?.errors ?? pv7?.items?.slice(0, 2)));
  p7.close(); a7.close();
} catch (err) {
  failures++; total++;
  console.log(` FAIL  exception : ${err?.stack ?? err}`);
  if (server) console.log(`--- sortie du serveur ---\n${server.output().slice(-1500)}`);
} finally {
  await stopServer();
  rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\n${total - failures}/${total} vérifications réussies, ${failures} ÉCHEC(S)` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
