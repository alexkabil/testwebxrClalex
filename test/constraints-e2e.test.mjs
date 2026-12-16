// Test de BOUT EN BOUT du LOT M1 (contraintes de classe IMPOSÉES) : un vrai serveur éphémère (ports aléatoires, dossier de données temporaire,
// bibliothèque de domaines temporaire), des clients simulés par WebSocket.
//   1. l'exemple versionné docs/guide/exemples/labo-contraintes : TRANSITION (prendre la lentille réglée la réchaufferait au-delà de 25 °C : sélection
//      annulée), JOUEUR (réglage refusé, rien de diffusé, valeur conservée ; l'ordre permis est accepté ; la contrainte OBSERVÉE du miroir n'est pas imposée),
//      ADMINISTRATION (a:set refusé), refus enregistrés (deny + cause + contrainte) ;
//   2. un AGENT à but (« le bocal est plein ») : son réglage est refusé par la même règle ; génération d'objets par l'administration refusée atomiquement ;
//   3. démarrage : une scène M0 qui viole → le serveur ne démarre pas (code 1, chemin + contrainte) ; un world.json sauvegardé qui viole → arrêt avec le
//      conseil DOMAIN_RESET=1, qui permet de repartir ; ÉQUIVALENCE : le même domaine sans enforceConstraints accepte le réglage (aucun champ de plus) ;
//   4. le banc d'essai complet (serveur éphémère) : réglages violants refusés exactement comme le modèle le prévoit ; scène fautive → part dynamique non jouée.
// Usage : node test/constraints-e2e.test.mjs  (ou npm run test:constraints)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { runBench } from '../server/bench.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 40100 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3300;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-m1-e2e-'));
const DOMS = path.join(TMP, 'domains');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

/* ------------------------------------------------------------------ jeu d'essai */
mkdirSync(DOMS, { recursive: true });
for (const ext of ['xrm', 'xrs']) copyFileSync(path.join(ROOT, 'docs', 'guide', 'exemples', `labo-contraintes.${ext}.json`), path.join(DOMS, `labo-contraintes.${ext}.json`));
const ROLES = [{ id: 'Participant', actorKind: 'any' }, { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }, { id: 'Moniteur', actorKind: 'human' }];
const bocalModel = (id, { enforce = true, agent = false } = {}) => ({
  format: 'xr-vem-domain', version: 1, id, name: id,
  organisation: { roles: ROLES, procedures: [] },
  classes: [{ id: 'Bocal', interaction: { selectable: true },
    properties: [{ name: 'plein', type: 'bool', default: false, writableBy: ['Participant', 'Admin'] }, { name: 'niveau', type: 'int', range: [0, 9], default: 2, writableBy: ['Participant', 'Admin'] }],
    constraints: ['self.plein implies self.niveau >= 8'], ...(enforce ? { enforceConstraints: true } : {}) }],
  generators: [{ id: 'Rangee', kind: 'grid', produces: 'Bocal', params: { rows: 1, cols: 2, spacing: 1, values: { plein: true, niveau: 0 } } }],
  ...(agent ? { agents: [{ id: 'Remplisseur', extends: 'Bocal', perception: { radius: 30, fov: 360 }, goals: ['self.plein'], languages: [], mode: 'goal', locomotion: 'teleport' }] } : {}),
});
const bocalScene = (id, { agent = false, bad = false } = {}) => ({
  format: 'xr-vem-scene', version: 1, domain: id,
  instances: [
    { id: 'obj-0', class: 'Bocal', label: 'Bocal A', p: [0, 1, -1], values: { plein: false, niveau: 2 } },
    { id: 'obj-1', class: 'Bocal', label: 'Bocal B', p: [1, 1, -1], values: { plein: true, niveau: bad ? 3 : 9 } },
  ],
  assignments: [{ role: 'Participant', who: 'any-player' }, { role: 'Admin', who: 'admin' }, { role: 'Moniteur', who: 'monitor' }],
  ...(agent ? { agents: [{ id: 'robot', class: 'Remplisseur', name: 'Robot', at: [0, 1] }] } : {}),
});
const writeDomain = (id, m, s) => { writeFileSync(path.join(DOMS, `${id}.xrm.json`), J(m)); writeFileSync(path.join(DOMS, `${id}.xrs.json`), J(s)); };
writeDomain('m1-agent', bocalModel('m1-agent', { agent: true }), bocalScene('m1-agent', { agent: true }));
writeDomain('m1-bad', bocalModel('m1-bad'), bocalScene('m1-bad', { bad: true }));
writeDomain('m1-enf', bocalModel('m1-enf'), bocalScene('m1-enf'));
writeDomain('m1-obs', bocalModel('m1-enf', { enforce: false }), bocalScene('m1-enf'));   // même identifiant de domaine, contraintes seulement observées

/* ------------------------------------------------------------------ serveur et clients */
let server = null;
function spawnServer({ data, domain = null, reset = false }) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: data, DOMAINS_DIR: DOMS };
  delete env.DOMAIN; delete env.DOMAIN_SCENE; delete env.DOMAIN_RESET;
  if (domain) env.DOMAIN = domain;
  if (reset) env.DOMAIN_RESET = '1';
  let out = '';
  const child = spawn(process.execPath, ['--import', './test/no-network.mjs', 'server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  child.output = () => out;
  return child;
}
async function startServer(opts) {
  server = spawnServer(opts);
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${BASE}/api/state`)).ok) return; } catch { /* pas encore prêt */ }
    if (server.exitCode !== null) throw new Error(`le serveur s’est arrêté : ${server.output()}`);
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
const exited = (child, ms) => new Promise((resolve) => {
  if (child.exitCode !== null) return resolve({ code: child.exitCode });
  const t = setTimeout(() => resolve({ code: null }), ms);
  child.once('exit', (code) => { clearTimeout(t); resolve({ code }); });
});

let pingSeq = 0;
class Client {
  constructor(role, name) {
    this.name = name; this.msgs = [];
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}-${Math.random().toString(36).slice(2, 7)}`, ua: 'test' })); else resolve(); });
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
const api = async (method, p, body) => {
  const r = await fetch(`${BASE}${p}`, { method, headers: { 'x-requested-with': 'xr-monitor', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? J(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* pas du JSON */ }
  return { status: r.status, json };
};
const waitFor = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(40); } return null; };
const stateOf = async () => (await fetch(`${BASE}/api/state`)).json();
const readRec = (dir, id) => readFileSync(path.join(dir, 'recordings', `${id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
/** Valeurs d'un objet telles qu'un joueur les voit (welcome puis derniers objUpdate). */
const seen = (c, id) => (c.of('objUpdate').filter((m) => m.obj.id === id).at(-1)?.obj ?? c.welcome.objects.find((o) => o.id === id))?.values;

try {
  /* ============================================================================================ 1. exemple labo-contraintes */
  section('1. Exemple labo-contraintes : transition, joueur, administration, enregistrement');
  const data1 = path.join(TMP, 'data1');
  await startServer({ data: data1, domain: 'docs/guide/exemples/labo-contraintes.xrm.json' });
  const rs = await api('POST', '/api/rec/start', { name: 'M1 contraintes' });
  const alice = new Client('player', 'Alice'); await alice.ready;
  const obs = new Client('player', 'Obs'); await obs.ready;
  await Promise.all([alice.barrier(), obs.barrier()]);
  // transition : Lentille B est réglée à 23 °C ; la prendre la porterait à 26 °C
  let i = alice.mark(), j = obs.mark();
  alice.send({ t: 'select', id: 'obj-1' }); await alice.barrier(); await obs.barrier();
  const d1 = alice.since(i, 'deny')[0];
  check(d1?.reason === 'action-failed' && d1.cause === 'constraint' && d1.constraint === 'Lentille.constraints[0]' && /vaudrait false/.test(d1.message ?? ''), 'TRANSITION : prendre Lentille B (23 → 26 °C, réglée) est annulé : deny action-failed / constraint + message', J(d1));
  check(!obs.since(j, 'sel').length && !obs.since(j, 'objUpdate').length && !obs.since(j, 'estate').length && seen(obs, 'obj-1').temperature === 23, 'rien n’est diffusé : ni sel, ni objUpdate, ni estate ; 23 °C', J(obs.msgs.slice(j)));
  check((await stateOf()).objects.find((o) => o.id === 'obj-1').sel === null, 'Lentille B reste libre');
  // Lentille A : prise (21 → 24 °C), réglée, puis 30 °C refusé
  alice.send({ t: 'select', id: 'obj-0' }); await alice.barrier(); await obs.barrier();
  check(seen(obs, 'obj-0').temperature === 24, 'Lentille A prise : la main la réchauffe (24 °C)', J(seen(obs, 'obj-0')));
  alice.send({ t: 'setParam', id: 'obj-0', key: 'regle', value: true }); await alice.barrier(); await obs.barrier();
  check(seen(obs, 'obj-0').regle === true, 'réglée à 24 °C : accepté');
  i = alice.mark(); j = obs.mark();
  alice.send({ t: 'setParam', id: 'obj-0', key: 'temperature', value: 30 }); await alice.barrier(); await obs.barrier();
  const d2 = alice.since(i, 'deny')[0];
  check(d2?.reason === 'invalid' && d2.cause === 'constraint' && d2.action === 'setParam' && d2.property === 'temperature' && d2.constraint === 'Lentille.constraints[0]' && /Lentille A/.test(d2.message ?? ''), 'JOUEUR : 30 °C sur une lentille réglée : deny invalid / constraint, propriété, contrainte, message', J(d2));
  check(!obs.since(j, 'objUpdate').length && seen(obs, 'obj-0').temperature === 24, 'réglage refusé : aucun objUpdate, la température reste 24 °C', J(obs.since(j, 'objUpdate')));
  alice.send({ t: 'setParam', id: 'obj-0', key: 'temperature', value: 22 }); await alice.barrier(); await obs.barrier();
  check(seen(obs, 'obj-0').temperature === 22, '22 °C : accepté');
  // contrainte OBSERVÉE du miroir (température ≤ 30) : pas imposée
  obs.send({ t: 'select', id: 'obj-2' }); await obs.barrier();
  i = obs.mark();
  obs.send({ t: 'setParam', id: 'obj-2', key: 'temperature', value: 35 }); await obs.barrier();
  check(!obs.since(i, 'deny').length && seen(obs, 'obj-2').temperature === 35, 'contrainte OBSERVÉE (Miroir, ≤ 30 °C) : 35 °C accepté, le serveur ne l’impose pas', J(obs.since(i, 'deny')));
  // administration
  const admin = new Client('admin', 'Admin'); await admin.ready; await sleep(200);
  i = admin.mark();
  admin.send({ t: 'a:set', id: 'obj-1', patch: { values: { temperature: 30 } } }); await sleep(300);
  const ae = admin.since(i, 'admin:error')[0];
  check(/modification refusée \(invalid — contrainte imposée Lentille\.constraints\[0\]/.test(ae?.msg ?? ''), 'ADMINISTRATION : a:set à 30 °C sur la lentille réglée : refusé avec la contrainte', J(admin.msgs.slice(i)));
  await obs.barrier();
  check(seen(obs, 'obj-1').temperature === 23, 'rien n’est appliqué : 23 °C', J(seen(obs, 'obj-1')));
  admin.send({ t: 'a:set', id: 'obj-1', patch: { values: { temperature: 19 } } }); await sleep(300); await obs.barrier();
  check(seen(obs, 'obj-1').temperature === 19, 'a:set à 19 °C : accepté');
  const logs = (await stateOf()).logs ?? [];
  check(logs.some((e) => e.cat === 'interaction' && e.level === 'warn' && /Réglage d'objet refusé \(invalid — contrainte imposée/.test(e.msg)) && logs.some((e) => e.cat === 'admin' && /contrainte imposée/.test(e.msg)), 'journal du serveur : refus du joueur et de l’administration', J(logs.slice(-8).map((e) => e.msg)));
  alice.close(); obs.close(); admin.close();
  await sleep(300);
  const stop = await api('POST', '/api/rec/stop');
  const ev = readRec(data1, stop.json?.id ?? rs.json?.id);
  const denies = ev.filter((e) => e.e === 'deny' && e.cause === 'constraint');
  check(denies.some((e) => e.action === 'select' && e.reason === 'action-failed' && e.constraint === 'Lentille.constraints[0]' && e.obj === 'obj-1'), 'enregistrement : deny de la sélection (cause constraint)', J(denies));
  check(denies.some((e) => e.action === 'setParam' && e.reason === 'invalid' && e.property === 'temperature' && e.obj === 'obj-0'), 'enregistrement : deny du réglage (cause constraint, propriété)', J(denies));
  check(denies.some((e) => e.action === 'a:set' && e.uid === 'admin' && e.obj === 'obj-1'), 'enregistrement : deny de l’administration', J(denies));
  check(!ev.some((e) => e.e === 'param' && e.key === 'temperature' && e.value === 30), 'aucun « param » pour une valeur refusée');
  await stopServer();

  /* ============================================================================================ 2. agent, génération */
  section('2. Agent à but et génération d’objets');
  const data2 = path.join(TMP, 'data2');
  await startServer({ data: data2, domain: path.join(DOMS, 'm1-agent.xrm.json') });
  const agentDenied = await waitFor(async () => ((await stateOf()).logs ?? []).find((e) => e.cat === 'interaction' && e.level === 'warn' && e.name === 'Robot' && /contrainte imposée Bocal\.constraints\[0\]/.test(e.msg)), 12000);
  check(!!agentDenied, 'AGENT : son réglage « plein » sur le bocal à niveau 2 est refusé (contrainte imposée), comme celui d’un joueur', J(((await stateOf()).logs ?? []).slice(-10).map((e) => `${e.name}: ${e.msg}`)));
  const logs2 = (await stateOf()).logs ?? [];
  check(!logs2.some((e) => e.name === 'Robot' && /règle Bocal A : plein = true/.test(e.msg)), 'l’agent n’a jamais réussi le réglage interdit');
  const view = new Client('player', 'Vue'); await view.ready; await view.barrier();
  check(seen(view, 'obj-0').plein === false && seen(view, 'obj-0').niveau === 2, 'Bocal A inchangé (vide, niveau 2)', J(seen(view, 'obj-0')));
  const adm2 = new Client('admin', 'Admin'); await adm2.ready; await sleep(200);
  const n0 = (await stateOf()).objects.length;
  for (const op of ['preview', 'apply']) {
    i = adm2.mark();
    adm2.send({ t: 'a:generate', op, generator: 'Rangee', mode: 'merge' }); await sleep(400);
    const g = adm2.since(i, 'admin:generate')[0];
    check(g?.op === 'error' && g.for === op && g.errors[0].constraint === 'Bocal.constraints[0]' && /contrainte imposée/.test(g.errors[0].msg), `GÉNÉRATION (${op}) : objets produits qui violeraient → refus avant tout changement`, J(g));
  }
  check((await stateOf()).objects.length === n0, 'aucun objet ajouté', `${(await stateOf()).objects.length} ≠ ${n0}`);
  view.close(); adm2.close();
  await stopServer();

  /* ============================================================================================ 3. démarrage et équivalence */
  section('3. Démarrage refusé, world.json, équivalence');
  const bad = spawnServer({ data: path.join(TMP, 'data3'), domain: path.join(DOMS, 'm1-bad.xrm.json') });
  const rb = await exited(bad, 15000);
  check(rb.code === 1 && /instances\[1\]/.test(bad.output()) && /Bocal\.constraints\[0\]/.test(bad.output()) && /Serveur non démarré/.test(bad.output()), 'scène M0 qui viole : le serveur ne démarre pas (code 1), message avec le chemin et la contrainte', `code ${rb.code} ; ${bad.output().slice(-400)}`);
  if (rb.code === null) bad.kill();
  // équivalence : le même domaine SANS enforceConstraints ; l'administration écrit un état qui violerait (sauvegardé dans world.json)
  const data4 = path.join(TMP, 'data4');
  await startServer({ data: data4, domain: path.join(DOMS, 'm1-obs.xrm.json') });
  const bob = new Client('player', 'Bob'); await bob.ready; await bob.barrier();
  bob.send({ t: 'select', id: 'obj-0' }); await bob.barrier();
  i = bob.mark();
  bob.send({ t: 'setParam', id: 'obj-0', key: 'plein', value: true }); await bob.barrier();
  const ups = bob.since(i, 'objUpdate');
  check(!bob.since(i, 'deny').length && ups.length === 1 && ups[0].obj.values.plein === true, 'ÉQUIVALENCE : sans enforceConstraints, le même réglage est accepté (contrainte observée)', J(bob.msgs.slice(i)));
  bob.send({ t: 'deselect', id: 'obj-0' }); await bob.barrier();
  check(await waitFor(() => existsSync(path.join(data4, 'world.json')) && JSON.parse(readFileSync(path.join(data4, 'world.json'), 'utf8')).objects.find((o) => o.id === 'obj-0')?.values?.plein === true, 6000), 'world.json sauvegardé avec Bocal A plein à niveau 2');
  bob.close();
  await stopServer();
  const saved = spawnServer({ data: data4, domain: path.join(DOMS, 'm1-enf.xrm.json') });
  const rsv = await exited(saved, 15000);
  check(rsv.code === 1 && /world\.json/.test(saved.output()) && /objects\[obj-0\]/.test(saved.output()) && /DOMAIN_RESET=1/.test(saved.output()), 'world.json qui viole la contrainte désormais imposée : arrêt (code 1), chemin, conseil DOMAIN_RESET=1', `code ${rsv.code} ; ${saved.output().slice(-400)}`);
  if (rsv.code === null) saved.kill();
  await startServer({ data: data4, domain: path.join(DOMS, 'm1-enf.xrm.json'), reset: true });
  const carl = new Client('player', 'Carl'); await carl.ready;
  check(seen(carl, 'obj-0').plein === false, 'DOMAIN_RESET=1 : le serveur repart de l’état initial (conforme)', J(seen(carl, 'obj-0')));
  carl.close();
  await stopServer();

  /* ============================================================================================ 4. banc d'essai */
  section('4. Banc d’essai complet (serveur éphémère) : imposée ≠ observée, réglage violant refusé');
  const docs = (id, dir) => ({ model: JSON.parse(readFileSync(path.join(dir, `${id}.xrm.json`), 'utf8')), scene: JSON.parse(readFileSync(path.join(dir, `${id}.xrs.json`), 'utf8')) });
  const b1 = await runBench(docs('labo-contraintes', DOMS), { layers: ['structure', 'instanciation', 'comportements'] });
  const inst = b1.layers.find((l) => l.id === 'instanciation');
  const chk = inst.findings.find((f) => f.code === 'enforced-checked');
  check(b1.status === 'ok' && chk && /[1-9]\d* refusé\(s\) pour contrainte imposée, exactement ceux que le modèle prévoit/.test(chk.message) && !inst.findings.some((f) => /^enforced-(not|wrongly)/.test(f.code)), 'partie dynamique : des réglages violants joués, refusés EXACTEMENT comme le modèle le prévoit', J({ status: b1.status, findings: inst.findings }));
  check(inst.data.dynamic?.enforced?.[0]?.tried?.some((t) => t.expectDenied && t.denied) && inst.data.dynamic.enforced[0].tried.some((t) => !t.expectDenied && !t.denied), 'données : au moins un réglage refusé et un accepté', J(inst.data.dynamic));
  const b2 = await runBench(docs('m1-bad', DOMS), { layers: ['structure', 'instanciation', 'comportements'] });
  const i2 = b2.layers.find((l) => l.id === 'instanciation');
  check(b2.status === 'échec' && i2.findings.some((f) => f.code === 'constraint-enforced' && /refusera de charger/.test(f.message)) && b2.layers.find((l) => l.id === 'comportements').findings.some((f) => f.code === 'dynamic-skipped'), 'scène qui viole une contrainte IMPOSÉE : erreur « constraint-enforced », part dynamique non jouée (le serveur ne démarrerait pas)', J(b2.layers.map((l) => [l.id, l.findings.map((f) => f.code)])));
} catch (e) {
  failures++;
  console.error(' FAIL  exception :', e);
  if (server) console.error(server.output().slice(-2000));
} finally {
  await stopServer();
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* fichiers encore ouverts sous Windows : sans conséquence */ }
}

console.log(`\n${failures ? `${failures} ÉCHEC(S)` : 'Tout est OK'} (${total} vérifications)`);
process.exit(failures ? 1 : 0);
