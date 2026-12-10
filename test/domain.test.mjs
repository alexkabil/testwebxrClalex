// Test de bout en bout du domaine (phase 1) : démarre des serveurs ÉPHÉMÈRES (ports aléatoires, dossiers de données temporaires),
// avec et sans l'option DOMAIN, simule joueurs et administrateurs et vérifie :
//   - le monde servi avec domaines/monde-initial est IDENTIQUE, champ à champ, à celui du mode sans option ;
//   - les propriétés sont validées contre la classe (hors intervalle, énuméré, type) et Property.writableBy est appliqué ;
//   - le pupitre et l’administration instancient des classes ; les anciens world.json restent lisibles dans les deux sens ;
//   - un modèle invalide arrête le serveur avec un message précis (chemin JSON + cause), avant toute écoute réseau.
// Usage : node test/domain.test.mjs  (ou npm test)
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 20000 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3500;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-domain-e2e-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

function sortKeys(v) { if (Array.isArray(v)) return v.map(sortKeys); if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])); return v; }
const noClass = (o) => { const { classId, ...rest } = o; return rest; };

/* ----------------------------------------------------------------- serveur */
let server = null;
async function startServer({ data, domain, scene }) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: data };
  delete env.DOMAIN; delete env.DOMAIN_SCENE;
  if (domain) env.DOMAIN = domain;
  if (scene) env.DOMAIN_SCENE = scene;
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
/** Démarre un serveur qui DOIT échouer : renvoie son code de sortie et ce qu’il a écrit. */
function startFailing(domainEnv, extra = {}) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: path.join(TMP, 'data-fail'), DOMAIN: domainEnv, ...extra };
  const r = spawnSync(process.execPath, ['server/index.js'], { cwd: ROOT, env, encoding: 'utf8', timeout: 20000 });
  return { status: r.status, text: `${r.stdout}${r.stderr}` };
}

/* ----------------------------------------------------------------- clients */
class Client {
  constructor(role, name = 'Joueur') {
    this.msgs = [];
    this.role = role;
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => {
        if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `t-${Math.random()}`, ua: 'test' }));
        else resolve();
      });
      this.ws.on('message', (d) => {
        const m = JSON.parse(d); this.msgs.push(m);
        if (role === 'player' && m.t === 'welcome') { this.welcome = m; resolve(); }
        if (role === 'admin' && m.t === 'admin:init') this.init = m;
      });
      this.ws.on('error', reject);
    });
  }
  send(o) { this.ws.send(J(o)); }
  last(t, pred = () => true) { return [...this.msgs].reverse().find((m) => m.t === t && pred(m)); }
  all(t) { return this.msgs.filter((m) => m.t === t); }
  clear() { this.msgs.length = 0; }
  async waitFor(t, pred = () => true, ms = 2500) {
    const end = Date.now() + ms;
    while (Date.now() < end) { const m = this.last(t, pred); if (m) return m; await sleep(25); }
    return null;
  }
  close() { this.ws.close(); }
}
const asAdmin = async () => { const a = new Client('admin'); await a.ready; await a.waitFor('admin:init'); return a; };
const asPlayer = async (n) => { const p = new Client('player', n); await p.ready; return p; };

/* ============================================================== les domaines */
const LABO = {
  format: 'xr-vem-domain', version: 1, id: 'labo', name: 'Laboratoire',
  organisation: { roles: [{ id: 'Participant', actorKind: 'any' }, { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }, { id: 'Moniteur', actorKind: 'human' }] },
  classes: [
    { id: 'Mesurable', abstract: true, interaction: { selectable: true, blocksRay: true, morph: false }, properties: [
      { name: 'note', type: 'int', label: 'Note', range: [0, 10], default: 2, writableBy: ['Participant', 'Admin'] },
      { name: 'temperature', type: 'float', label: 'Température', unit: '°C', range: [-10, 40], default: 20, writableBy: ['Participant', 'Admin'] },
      { name: 'etat', type: 'enum', label: 'État', values: ['repos', 'actif', 'alerte'], valueLabels: { repos: 'Repos', actif: 'Actif', alerte: 'Alerte' }, default: 'repos', writableBy: ['Participant', 'Admin'] },
      { name: 'valide', type: 'bool', label: 'Validé', default: false, writableBy: ['Editeur', 'Admin'] },
      { name: 'serie', type: 'string', label: 'N° de série', default: 'S-000', writableBy: [] },
    ] },
    { id: 'Lentille', extends: 'Mesurable', representation: { shape: 'sphere', s: 0.25, material: { color: '#9fd8ff' } } },
    { id: 'Prisme', extends: 'Mesurable', representation: { shape: 'cone', s: 0.3 }, properties: [{ name: 'note', type: 'int', range: [0, 3], default: 1, writableBy: ['Participant', 'Admin'] }] },
    { id: 'Table', interaction: { selectable: false, blocksRay: true }, representation: { shape: 'box', s: 1.2, category: 'static' } },
  ],
};
const LABO_SCENE = { format: 'xr-vem-scene', version: 1, domain: 'labo', meta: { nextObj: 3 }, instances: [
  { id: 'obj-0', class: 'Lentille', label: 'Lentille A', p: [1, 1.2, -2], values: { note: 5, temperature: 25.5 } },
  { id: 'obj-1', class: 'Prisme', label: 'Prisme B', p: [-1, 1.2, -2] },
  { id: 'obj-2', class: 'Table', label: 'Table', p: [0, 0.6, 0] },
] };
const laboFile = path.join(TMP, 'labo.xrm.json');
writeFileSync(laboFile, J(LABO)); writeFileSync(path.join(TMP, 'labo.xrs.json'), J(LABO_SCENE));
const MONDE = path.join('domains', 'monde-initial.xrm.json');

try {
  /* ---------------------------------------------------------------------------------------------- */
  section('1. Sans option DOMAIN : comportement d’avant');
  const dataA = path.join(TMP, 'data-a');
  await startServer({ data: dataA });
  let pA = await asPlayer('Alice'), aA = await asAdmin();
  const legacyObjects = pA.welcome.objects, legacySettings = pA.welcome.settings;
  check(legacyObjects.length === 24 && pA.welcome.domain.active === false && pA.welcome.domain.id === null && !('classId' in legacyObjects[0]) && J(pA.welcome.roles) === J(['Participant']), 'sans option : 24 objets d’origine, aucun classId, domaine inactif, rôle Participant');
  check(Object.keys(pA.welcome.domain.classes).join() === 'Legacy' && pA.welcome.domain.classes.Legacy.properties.length === 3 && pA.welcome.domain.instantiable.length === 0, 'seule classe : Legacy (trois propriétés d’expérimentation) ; pas de classe instanciable');
  check(aA.init.domain.active === false && aA.init.objects.length === 24, 'admin:init : domaine inactif');
  pA.close(); aA.close(); await stopServer();

  /* ---------------------------------------------------------------------------------------------- */
  section('2. DOMAIN=domains/monde-initial.xrm.json : le monde est IDENTIQUE');
  const dataB = path.join(TMP, 'data-b');
  await startServer({ data: dataB, domain: MONDE });
  let pB = await asPlayer('Alice'), aB = await asAdmin();
  const dObjects = pB.welcome.objects;
  check(dObjects.length === 24 && dObjects.every((o) => typeof o.classId === 'string'), 'même nombre d’objets, chacun avec sa classe (Cube, Sphere…)', J(dObjects[0]));
  check(J(sortKeys(dObjects.map(noClass))) === J(sortKeys(legacyObjects)), 'MONDE SERVI IDENTIQUE champ à champ (hors classId) à celui du mode sans option');
  check(J(sortKeys(pB.welcome.settings)) === J(sortKeys(legacySettings)), 'réglages identiques');
  check(J(sortKeys(aB.init.objects.map(noClass))) === J(sortKeys(legacyObjects)), 'même chose vue par l’administrateur (admin:init)');
  check(pB.welcome.domain.active && pB.welcome.domain.id === 'monde-initial' && pB.welcome.domain.instantiable.length === 7 && pB.welcome.domain.classes.Cube.properties.map((p) => p.name).join() === 'found,level,tag', 'welcome : le domaine (7 classes instanciables, propriétés de Cube)');
  check(!J(pB.welcome.domain).includes('shader') && !J(pB.welcome.domain).includes('colorA'), 'le domaine envoyé aux clients ne contient aucune représentation (ni GLSL)');
  // sélection et réglages : mêmes règles qu’avant sur le monde du domaine
  pB.send({ t: 'select', id: 'obj-5' }); await pB.waitFor('sel', (m) => m.id === 'obj-5' && m.by === pB.welcome.id);
  pB.clear(); pB.send({ t: 'setParam', id: 'obj-5', key: 'level', value: 3 });
  check((await pB.waitFor('objUpdate', (m) => m.obj.id === 'obj-5' && m.obj.exp.level === 3)) !== null, 'setParam valide : accepté');
  pB.clear(); pB.send({ t: 'setParam', id: 'obj-5', key: 'level', value: 99 });
  const dn = await pB.waitFor('deny', (m) => m.id === 'obj-5');
  check(dn?.reason === 'invalid' && !pB.all('objUpdate').length, 'PROPRIÉTÉ HORS INTERVALLE REFUSÉE (level = 99 : deny « invalid », aucune mise à jour) — avant : valeur bornée à 5', J(dn));
  pB.clear(); pB.send({ t: 'setParam', id: 'obj-5', key: 'tag', value: 'pirate' }); pB.send({ t: 'setParam', id: 'obj-5', key: 'label', value: 'x' }); await sleep(300);
  check(pB.all('deny').length === 2 && !pB.all('objUpdate').length, 'énuméré inconnu et champ étranger : refusés');
  pB.clear(); pB.send({ t: 'setParam', id: 'obj-6', key: 'found', value: true });
  check((await pB.waitFor('deny', (m) => m.reason === 'not-owner')) !== null, 'objet non tenu : refusé (règle conservée)');
  // admin : a:set sur une classe du domaine
  aB.clear(); aB.send({ t: 'a:set', id: 'obj-5', patch: { exp: { level: 12 } } });
  const e1 = await aB.waitFor('admin:error');
  check(/invalid/.test(e1?.msg ?? '') && /intervalle/.test(e1?.msg ?? '') && (await aB.waitFor('objUpdate', (m) => m.obj.id === 'obj-5' && m.obj.exp.level === 3)) !== null, 'administrateur : valeur hors intervalle refusée avec la cause, et l’objet exact lui est renvoyé (son écran se resynchronise)', J(e1));
  aB.clear(); aB.send({ t: 'a:set', id: 'obj-5', patch: { exp: { level: 1, found: true } } });
  check((await aB.waitFor('objUpdate', (m) => m.obj.exp.level === 1 && m.obj.exp.found === true)) !== null, 'administrateur : valeurs valides acceptées');
  // pupitre
  aB.send({ t: 'a:grant', uid: pB.welcome.id, canEdit: true });
  const perm = await pB.waitFor('perm', (m) => m.canEdit === true);
  check(J(perm?.roles) === J(['Participant', 'Editeur']), 'perm : rôles du joueur (Participant, Editeur)');
  pB.clear(); pB.send({ t: 'addObject', classId: 'Sphere', p: [1, 1.5, 1] });
  const add1 = await pB.waitFor('objAdd');
  check(add1?.obj.classId === 'Sphere' && add1.obj.shape === 'sphere' && add1.obj.category === 'animated' && add1.obj.anim.spin.on === true && add1.obj.s === 0.36, 'pupitre : « Ajouter » instancie la CLASSE (forme, animation et taille de Sphere)', J(add1?.obj));
  pB.clear(); pB.send({ t: 'addObject', classId: 'Interactable', p: [1, 1.5, 1] }); pB.send({ t: 'addObject', classId: 'Absente', p: [1, 1.5, 1] }); pB.send({ t: 'addObject', shape: 'box', p: [1, 1.5, 1] }); await sleep(400);
  check(pB.all('deny').map((m) => m.reason).join() === 'abstract-class,unknown-class,unknown-class' && !pB.all('objAdd').length, 'pupitre : classe abstraite, inconnue, ou simple forme (sans classe) : refusées', pB.all('deny').map((m) => m.reason).join());
  aB.clear(); aB.send({ t: 'a:add', obj: { classId: 'Cube', p: [2, 1.2, 2] } });
  const add2 = await aB.waitFor('objAdd');
  check(add2?.obj.classId === 'Cube' && add2.obj.shape === 'box' && add2.obj.s === 0.28, 'administrateur : a:add { classId } instancie la classe', J(add2?.obj));
  aB.send({ t: 'a:add', obj: { classId: 'Fantome' } });
  check(/unknown-class/.test((await aB.waitFor('admin:error', (m) => /unknown-class/.test(m.msg)))?.msg ?? ''), 'administrateur : classe inconnue refusée');
  aB.clear(); aB.send({ t: 'a:duplicate', id: add2.obj.id });
  check((await aB.waitFor('objAdd'))?.obj.classId === 'Cube', 'dupliquer garde la classe');
  aB.send({ t: 'a:reset' });
  const rst = await aB.waitFor('objectsReset');
  check(rst?.objects.length === 24 && J(sortKeys(rst.objects.map(noClass))) === J(sortKeys(legacyObjects)), 'réinitialiser : retour à la scène M0 du domaine (monde identique)');
  pB.close(); aB.close(); await stopServer();

  /* ---------------------------------------------------------------------------------------------- */
  section('3. Un domaine à propriétés propres (labo) : types, héritage, writableBy');
  const dataC = path.join(TMP, 'data-c');
  await startServer({ data: dataC, domain: laboFile });
  let pC = await asPlayer('Alice'), aC = await asAdmin();
  const wl = pC.welcome;
  check(wl.domain.id === 'labo' && wl.objects.length === 3 && wl.objects[0].classId === 'Lentille' && wl.objects[0].shape === 'sphere', 'le serveur sert le monde décrit par labo.xrm.json + labo.xrs.json');
  check(J(wl.objects[0].values) === J({ note: 5, temperature: 25.5, etat: 'repos', valide: false, serie: 'S-000' }) && wl.objects[1].values.note === 1, 'valeurs : celles de la scène, sinon les défauts de la classe (Prisme redéclare note)');
  check(wl.domain.instantiable.map((c) => c.id).join() === 'Lentille,Prisme,Table' && wl.domain.instantiable.find((c) => c.id === 'Table').selectable === false && wl.domain.classes.Prisme.properties.find((p) => p.name === 'note').range[1] === 3, 'welcome : classes instanciables (Table non sélectionnable), propriétés héritées et redéclarées');
  pC.send({ t: 'select', id: 'obj-0' }); pC.send({ t: 'select', id: 'obj-1' });
  await pC.waitFor('sel', (m) => m.id === 'obj-1');
  const setp = async (id, key, value) => {
    await sleep(270);   // le serveur limite le débit des réglages (rafale de 10, puis 4 par seconde)
    pC.clear(); pC.send({ t: 'setParam', id, key, value });
    const t0 = Date.now();
    while (Date.now() - t0 < 600) {
      const u = pC.last('objUpdate', (m) => m.obj.id === id), d = pC.last('deny');
      if (u) return { ok: true, obj: u.obj };
      if (d) return { ok: false, reason: d.reason };
      await sleep(20);
    }
    return { ok: false, reason: 'timeout' };
  };
  let r = await setp('obj-0', 'note', 7);
  check(r.ok && r.obj.values.note === 7, 'propriété entière sans champ historique : écrite dans « values »');
  r = await setp('obj-0', 'temperature', 30.5); check(r.ok && r.obj.values.temperature === 30.5, 'décimal');
  r = await setp('obj-0', 'etat', 'actif'); check(r.ok && r.obj.values.etat === 'actif', 'énuméré');
  check((await setp('obj-0', 'note', 11)).reason === 'invalid' && (await setp('obj-0', 'note', 4.5)).reason === 'invalid' && (await setp('obj-0', 'temperature', 41)).reason === 'invalid' && (await setp('obj-0', 'etat', 'inconnu')).reason === 'invalid', 'hors intervalle, entier non entier, énuméré inconnu : refusés');
  check((await setp('obj-1', 'note', 5)).reason === 'invalid' && (await setp('obj-1', 'note', 3)).ok, 'héritage : Prisme redéclare note [0, 3] → 5 refusé, 3 accepté');
  check((await setp('obj-0', 'valide', true)).reason === 'forbidden' && (await setp('obj-0', 'serie', 'X-1')).reason === 'forbidden', 'WRITABLEBY APPLIQUÉ : un Participant ne peut écrire ni « valide » (Editeur, Admin) ni « serie » (personne)');
  aC.send({ t: 'a:grant', uid: pC.welcome.id, canEdit: true });
  await pC.waitFor('perm', (m) => m.canEdit);
  r = await setp('obj-0', 'valide', true); check(r.ok && r.obj.values.valide === true, 'après a:grant (rôle Editeur) : « valide » accepté', J(r));
  aC.send({ t: 'a:grant', uid: pC.welcome.id, canEdit: false });
  await pC.waitFor('perm', (m) => m.canEdit === false);
  { const rr = await setp('obj-0', 'valide', false); check(rr.reason === 'forbidden', 'droit retiré : de nouveau refusé', J(rr)); }
  // pupitre
  aC.send({ t: 'a:grant', uid: pC.welcome.id, canEdit: true });
  await pC.waitFor('perm', (m) => m.canEdit);
  pC.clear(); pC.send({ t: 'addObject', classId: 'Lentille', p: [0, 1.5, 1] });
  const pa = await pC.waitFor('objAdd');
  check(pa?.obj.classId === 'Lentille' && pa.obj.values.note === 2 && pa.obj.shape === 'sphere', 'pupitre : instancie Lentille avec les valeurs par défaut de la classe', J(pa?.obj));
  pC.clear(); pC.send({ t: 'addObject', classId: 'Table', p: [0, 1.5, 1] }); pC.send({ t: 'addObject', classId: 'Mesurable', p: [0, 1.5, 1] }); await sleep(400);
  check(pC.all('deny').map((m) => m.reason).join() === 'unknown-class,abstract-class', 'pupitre : le décor (Table, non sélectionnable) et la classe abstraite sont refusés');
  // administration
  aC.clear(); aC.send({ t: 'a:set', id: 'obj-0', patch: { values: { note: 99 } } });
  const e2 = await aC.waitFor('admin:error');
  check(/invalid/.test(e2?.msg ?? '') && (await aC.waitFor('objUpdate', (m) => m.obj.id === 'obj-0' && m.obj.values.note === 7)) !== null, 'administrateur : values.note = 99 refusé, objet resynchronisé');
  aC.clear(); aC.send({ t: 'a:set', id: 'obj-0', patch: { values: { serie: 'Z' } } });
  check(/forbidden/.test((await aC.waitFor('admin:error'))?.msg ?? ''), 'administrateur : propriété sans rôle inscrit (serie) : refusée (writableBy [])');
  aC.clear(); aC.send({ t: 'a:set', id: 'obj-0', patch: { exp: { found: true } } });
  check(/unknown-property/.test((await aC.waitFor('admin:error'))?.msg ?? ''), 'administrateur : champ historique que la classe n’a pas : refusé');
  aC.clear(); aC.send({ t: 'a:set', id: 'obj-0', patch: { values: { note: 9, temperature: -5 } } });
  check((await aC.waitFor('objUpdate', (m) => m.obj.values.note === 9 && m.obj.values.temperature === -5)) !== null, 'administrateur : valeurs valides acceptées');
  aC.clear(); aC.send({ t: 'a:set', id: 'obj-0', patch: { classId: 'Prisme' } });
  const ch = await aC.waitFor('objUpdate', (m) => m.obj.classId === 'Prisme');
  check(ch && ch.obj.values.note === 3 && ch.obj.values.temperature === -5, 'changement de classe : les valeurs sont ramenées dans la nouvelle classe (note 9 → 3)', J(ch?.obj.values));
  aC.clear(); aC.send({ t: 'a:add', obj: { classId: 'Mesurable' } });
  check(/abstract-class/.test((await aC.waitFor('admin:error'))?.msg ?? ''), 'administrateur : classe abstraite refusée');
  // persistance
  await aC.waitFor('admin:saved', () => true, 3000); await sleep(1100);
  const saved = JSON.parse(readFileSync(path.join(dataC, 'world.json'), 'utf8'));
  check(saved.domain === 'labo' && saved.objects[0].classId === 'Prisme' && saved.objects[0].values.note === 3, 'world.json : écrit avec le domaine, la classe et les valeurs de chaque objet', J(saved.objects?.[0]));
  const countBefore = saved.objects.length;
  pC.close(); aC.close(); await stopServer();
  await startServer({ data: dataC, domain: laboFile });
  pC = await asPlayer('Bob');
  check(pC.welcome.objects.length === countBefore && pC.welcome.objects[0].classId === 'Prisme' && pC.welcome.objects[0].values.note === 3, 'redémarrage : la scène éditée est relue (classes et valeurs)');
  pC.close(); await stopServer();

  /* ---------------------------------------------------------------------------------------------- */
  section('4. world.json lisible dans les deux sens');
  // 4a. ancien world.json (sans classId) + domaine
  const dataD = path.join(TMP, 'data-d');
  const oldWorld = { version: 1, nextObj: 3, settings: { floorRadius: 25 }, editors: [], objects: [
    { id: 'obj-0', label: 'Ancien A', shape: 'cone', p: [1, 1, 1], exp: { found: true, level: 4, tag: 'decoy' } },
    { id: 'obj-1', label: 'Ancien B', shape: 'torus', p: [2, 1, 1] },
  ] };
  const { mkdirSync } = await import('node:fs');
  mkdirSync(dataD, { recursive: true }); writeFileSync(path.join(dataD, 'world.json'), J(oldWorld));
  await startServer({ data: dataD, domain: laboFile });
  let pD = await asPlayer('Carole'), aD = await asAdmin();
  check(pD.welcome.objects.length === 2 && pD.welcome.objects.every((o) => !('classId' in o)) && pD.welcome.objects[0].exp.level === 4 && pD.welcome.objects[0].exp.tag === 'decoy' && pD.welcome.settings.floorRadius === 25, 'ANCIEN world.json (sans classId) lu AVEC un domaine : objets de classe Legacy, valeurs et réglages conservés');
  pD.send({ t: 'select', id: 'obj-0' }); await pD.waitFor('sel', (m) => m.id === 'obj-0');
  pD.clear(); pD.send({ t: 'setParam', id: 'obj-0', key: 'level', value: 99 });
  check((await pD.waitFor('objUpdate', (m) => m.obj.exp.level === 5)) !== null, 'un objet Legacy garde le comportement d’avant (confiance bornée à 5, sans refus)');
  aD.clear(); aD.send({ t: 'a:set', id: 'obj-1', patch: { classId: 'Lentille' } });
  const toClass = await aD.waitFor('objUpdate', (m) => m.obj.classId === 'Lentille');
  check(toClass && toClass.obj.values.note === 2, 'l’administrateur peut rattacher un objet Legacy à une classe');
  pD.close(); aD.close(); await stopServer();
  // 4b. world.json écrit avec classId, relu SANS domaine
  const dataE = path.join(TMP, 'data-e');
  mkdirSync(dataE, { recursive: true }); writeFileSync(path.join(dataE, 'world.json'), readFileSync(path.join(dataC, 'world.json')));
  await startServer({ data: dataE });
  let pE = await asPlayer('Dan');
  check(pE.welcome.objects.length === countBefore && pE.welcome.objects.every((o) => !('classId' in o) && !('values' in o)) && pE.welcome.domain.active === false, 'world.json écrit avec un domaine, relu SANS option : classes ignorées (objets Legacy), aucun plantage');
  pE.send({ t: 'select', id: 'obj-0' }); await pE.waitFor('sel');
  pE.send({ t: 'setParam', id: 'obj-0', key: 'note', value: 1 }); await sleep(250);
  check(pE.all('deny').some((m) => m.reason === 'invalid'), 'sans domaine, une propriété de domaine n’existe plus (refus « invalid »)');
  pE.close(); await stopServer();

  /* ---------------------------------------------------------------------------------------------- */
  section('5. Un modèle invalide arrête le serveur, avec un message précis');
  const badDir = path.join(TMP, 'bad'); mkdirSync(badDir, { recursive: true });
  const put = (name, doc) => { const f = path.join(badDir, name); writeFileSync(f, typeof doc === 'string' ? doc : J(doc)); return f; };
  const badModel = JSON.parse(J(LABO)); badModel.classes[0].properties[0].range = [9, 1];
  put('r.xrm.json', badModel); put('r.xrs.json', LABO_SCENE);
  let f = startFailing(path.join(badDir, 'r.xrm.json'));
  check(f.status === 1 && /classes\[0\]\.properties\[0\]\.range : min supérieur à max/.test(f.text) && /r\.xrm\.json/.test(f.text) && /Serveur non démarré/.test(f.text), 'modèle (M1) invalide : code 1, fichier + chemin JSON + cause', f.text.slice(0, 300));
  check(!/Serveur XR multi-utilisateurs/.test(f.text), 'le serveur n’a PAS démarré (aucune écoute réseau)');
  const badScene = JSON.parse(J(LABO_SCENE)); badScene.instances[0].class = 'Fantome'; badScene.instances[1].values = { note: 50 };
  put('s.xrm.json', LABO); put('s.xrs.json', badScene);
  f = startFailing(path.join(badDir, 's.xrm.json'));
  check(f.status === 1 && /instances\[0\]\.class : classe inconnue/.test(f.text) && /instances\[1\]\.values\.note/.test(f.text), 'scène (M0) invalide : toutes les erreurs, avec leur chemin', f.text.slice(0, 300));
  f = startFailing(path.join(badDir, 'absent.xrm.json'));
  check(f.status === 1 && /introuvable/.test(f.text), 'fichier de modèle absent : arrêt');
  put('t.xrm.json', LABO);
  f = startFailing(path.join(badDir, 't.xrm.json'));
  check(f.status === 1 && /scène \(M0\) introuvable/.test(f.text), 'scène associée absente : arrêt');
  put('u.xrm.json', '{ ce n’est pas du JSON');
  f = startFailing(path.join(badDir, 'u.xrm.json'));
  check(f.status === 1 && /JSON invalide/.test(f.text), 'JSON illisible : arrêt');
  put('v.xrm.json', LABO); put('autre-scene.xrs.json', LABO_SCENE);
  const sceneOverride = path.join(badDir, 'autre-scene.xrs.json');
  await startServer({ data: path.join(TMP, 'data-f'), domain: path.join(badDir, 'v.xrm.json'), scene: sceneOverride });
  const pF = await asPlayer('Eve');
  check(pF.welcome.domain.id === 'labo' && pF.welcome.objects.length === 3, 'DOMAIN_SCENE : la scène peut porter un autre nom que le modèle');
  pF.close(); await stopServer();
  check(!existsSync(path.join(TMP, 'data-fail', 'world.json')), 'un modèle invalide n’écrit rien dans le dossier de données');
} catch (e) {
  failures++; total++;
  console.log(` FAIL  exception : ${e.stack || e}`);
  if (server) console.log(server.output?.().slice(-1500));
} finally {
  await stopServer();
  rmSync(TMP, { recursive: true, force: true });
}

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
