// Test de BOUT EN BOUT du rechargement à chaud des domaines (lot 1) : un vrai serveur éphémère (ports aléatoires, dossiers de données et de domaines
// temporaires), des joueurs et un administrateur connectés par WebSocket. On vérifie : la bibliothèque (validation visible, aucun chemin libre), A → B → A
// et « sans domaine » SANS couper les joueurs, les moteurs arrêtés puis relancés (procédures, agents), la sélection libérée, la sauvegarde créée et
// bornée, les changements INVALIDES qui ne changent rien, l'enregistrement en cours, le rechargement après modification à la main, et — sans DOMAIN —
// un comportement inchangé.
// Usage : node test/domain-reload-e2e.test.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, copyFileSync, mkdirSync, readdirSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 33500 + Math.floor(Math.random() * 2000), HTTPS = HTTP + 2500;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-domreload-e2e-'));
const DOMS = path.join(TMP, 'domains');
const OUTSIDE = path.join(TMP, 'dehors');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

/* ------------------------------------------------------------------ jeu d'essai : une bibliothèque de domaines dans un dossier temporaire */
mkdirSync(DOMS, { recursive: true }); mkdirSync(OUTSIDE, { recursive: true });
for (const n of ['monde-initial', 'monde-agents', 'anneaux-genere']) for (const ext of ['xrm', 'xrs']) copyFileSync(path.join(ROOT, 'domains', `${n}.${ext}.json`), path.join(DOMS, `${n}.${ext}.json`));
const rj = (f) => JSON.parse(readFileSync(path.join(DOMS, f), 'utf8'));
const wj = (f, v) => writeFileSync(path.join(DOMS, f), JSON.stringify(v, null, 2));
// un domaine dont l'héritage est cassé (erreur de validation avec chemin JSON)
{ const m = rj('monde-initial.xrm.json'); m.id = 'casse'; m.classes[2].extends = 'ClasseQuiNExistePas'; wj('casse.xrm.json', m); const s = rj('monde-initial.xrs.json'); s.domain = 'casse'; wj('casse.xrs.json', s); }
// un modèle sans scène
{ const m = rj('monde-initial.xrm.json'); m.id = 'sans-scene'; wj('sans-scene.xrm.json', m); }
// un générateur impossible : 40 objets sur un cercle de 1 m, à plus de 0,4 m les uns des autres
{ const m = rj('anneaux-genere.xrm.json'); m.id = 'impossible'; m.generators[0].params.rings = [{ count: 40, radius: 1, y: 1, size: 0.3 }]; wj('impossible.xrm.json', m); const s = rj('anneaux-genere.xrs.json'); s.domain = 'impossible'; wj('impossible.xrs.json', s); }
// un fichier énorme (plus de 2 Mo) : refusé avant d'être lu
writeFileSync(path.join(DOMS, 'enorme.xrm.json'), `{"format":"xr-vem-domain",${' '.repeat(3 * 1024 * 1024)}"x":1}`);
writeFileSync(path.join(DOMS, 'enorme.xrs.json'), '{}');
// un fichier secret hors de la bibliothèque, et un lien symbolique qui y mène (si le système l'autorise)
copyFileSync(path.join(ROOT, 'domains', 'monde-initial.xrm.json'), path.join(OUTSIDE, 'secret.xrm.json'));
copyFileSync(path.join(ROOT, 'domains', 'monde-initial.xrs.json'), path.join(OUTSIDE, 'secret.xrs.json'));
let symlinkOk = true;
try { symlinkSync(path.join(OUTSIDE, 'secret.xrm.json'), path.join(DOMS, 'lien.xrm.json'), 'file'); symlinkSync(path.join(OUTSIDE, 'secret.xrs.json'), path.join(DOMS, 'lien.xrs.json'), 'file'); } catch (e) { symlinkOk = false; console.log(`(lien symbolique impossible sur ce système : ${e.code} — contrôle ignoré)`); }

/* ------------------------------------------------------------------ serveur et clients */
let server = null;
async function startServer({ data, domain = null, env: extra = {} }) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: data, DOMAINS_DIR: DOMS, ...extra };
  delete env.DOMAIN; delete env.DOMAIN_SCENE; delete env.DOMAIN_RESET;
  if (domain) env.DOMAIN = domain;
  if (extra.DOMAIN_RESET) env.DOMAIN_RESET = extra.DOMAIN_RESET;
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
    this.name = name; this.msgs = []; this.role = role; this.closed = false;
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}`, ua: 'test' })); else resolve(); });
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.welcome = m; resolve(); } });
      this.ws.on('error', reject);
      this.ws.on('close', () => { this.closed = true; });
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
const ADMIN_H = { 'x-requested-with': 'xr-admin', 'content-type': 'application/json' };
const http = async (method, p, body, headers = ADMIN_H) => { const r = await fetch(`${BASE}${p}`, { method, headers, ...(body ? { body: J(body) } : {}) }); let j = null; try { j = await r.json(); } catch { /* corps vide */ } return { status: r.status, body: j }; };

/** Envoie `a:domain` et attend la réponse portant l'op demandée. */
async function dom(admin, msg) {
  const i = admin.mark();
  admin.send({ t: 'a:domain', ...msg });
  return waitFor(() => admin.since(i, 'admin:domain').find((m) => m.op === msg.op));
}
/** Une photographie du serveur : objets (sans sélection), nombre d'agents, procédures en cours. */
async function snap(admin) {
  const s = await stateOf();
  return { objects: J(s.objects.map(({ sel, ...o }) => o)), sel: s.objects.filter((o) => o.sel).length, agents: (s.agents?.agents ?? []).length, runs: (s.activity?.runs ?? []).length, domain: s.domain?.id ?? null, users: s.users.length, recording: s.recording?.active ?? false };
}
const dataFiles = (d) => existsSync(path.join(d, 'world.json')) ? readFileSync(path.join(d, 'world.json'), 'utf8') : null;
const backupsOf = (d) => (existsSync(path.join(d, 'backups')) ? readdirSync(path.join(d, 'backups')).filter((n) => /^\d{8}-\d{6}-\d{3}/.test(n)).sort() : []);

try {
  /* ============================================================================================ 1. sans DOMAIN : comportement d’avant */
  section('1. Sans DOMAIN : monde d’origine, bibliothèque lisible, rien d’autre ne change');
  const data = path.join(TMP, 'data');
  await startServer({ data, env: { DOMAIN_BACKUPS: '4' } });
  const alice = new Client('player', 'Alice'); await alice.ready;
  const admin = new Client('admin', 'Admin'); await admin.ready;
  await sleep(200);
  check(alice.welcome.objects.length === 24 && alice.welcome.domain.active === false && J(alice.welcome.domain.instantiable) === '[]', 'sans domaine : 24 objets, domaine inactif (comme avant)');
  check(!('domain' in (await stateOf())), 'l’état du monitoring n’a pas de champ domaine sans domaine');
  const aliceId = alice.welcome.id;

  const list = await dom(admin, { op: 'list' });
  check(list?.ok && list.current.active === false && list.current.id === null, 'a:domain list : domaine courant = aucun');
  const byId = Object.fromEntries((list?.library ?? []).map((e) => [e.id, e]));
  check(['domains/monde-initial', 'domains/monde-agents', 'domains/anneaux-genere', 'domains/casse', 'domains/sans-scene', 'domains/impossible', 'domains/enorme'].every((id) => byId[id]), 'la bibliothèque liste les domaines du dossier configuré (valides ou non)', J(Object.keys(byId)));
  check(byId['domains/monde-initial']?.ok && byId['domains/monde-initial'].classes === 9 && byId['domains/monde-initial'].objects === 24 && byId['domains/monde-initial'].scene.found, 'monde-initial : valide, 9 classes, 24 objets, scène trouvée', J(byId['domains/monde-initial']));
  check(byId['domains/monde-agents']?.ok && byId['domains/monde-agents'].agents === 3 && byId['domains/monde-agents'].machines === 2, 'monde-agents : 3 agents déclarés, 2 machines actives');
  check(byId['domains/anneaux-genere']?.ok && byId['domains/anneaux-genere'].generators === 1 && byId['domains/anneaux-genere'].objects === 24, 'anneaux-genere : le générateur est exécuté (24 objets) à la validation');
  const casse = byId['domains/casse'];
  check(casse && !casse.ok && casse.errors[0].file === 'domains/casse.xrm.json' && /classes\[2\]\.extends/.test(casse.errors[0].path) && /ClasseQuiNExistePas/.test(casse.errors[0].msg), 'domaine cassé : fichier, chemin JSON et cause précis', J(casse?.errors));
  check(byId['domains/sans-scene'] && !byId['domains/sans-scene'].ok && byId['domains/sans-scene'].scene.found === false && /introuvable/.test(byId['domains/sans-scene'].errors[0].msg), 'sans scène : « scène introuvable », scene.found = false', J(byId['domains/sans-scene']));
  check(byId['domains/impossible'] && !byId['domains/impossible'].ok, 'générateur impossible : signalé par la validation', J(byId['domains/impossible']?.errors));
  check(byId['domains/enorme'] && !byId['domains/enorme'].ok && /trop gros/.test(byId['domains/enorme'].errors[0].msg), 'fichier énorme : refusé (trop gros)', J(byId['domains/enorme']?.errors));
  if (symlinkOk) check(byId['domains/lien'] && !byId['domains/lien'].ok && /sort du dossier/.test(byId['domains/lien'].errors[0].msg), 'lien symbolique vers l’extérieur : refusé', J(byId['domains/lien']));
  check(J(list.library.flatMap((e) => e.errors.map((x) => x.file))).split('"').filter((x) => x.includes(':')).length === 0, 'les erreurs désignent « dossier/fichier », pas un chemin absolu');

  const httpList = await http('GET', '/api/admin/domain');
  check(httpList.status === 200 && httpList.body.library.length === list.library.length, 'HTTP GET /api/admin/domain : même liste');
  const noHeader = await fetch(`${BASE}/api/admin/domain`, { method: 'POST', body: J({ op: 'none' }) });
  check(noHeader.status === 400, 'HTTP POST sans l’en-tête X-Requested-With : refusé (400)', String(noHeader.status));

  /* ============================================================================================ 2. chargement */
  section('2. Charger un domaine à chaud : les joueurs restent connectés et reçoivent domainChanged');
  const snapBefore = await snap(admin);
  const worldBefore24 = alice.welcome.objects;
  const m1 = alice.mark(), am1 = admin.mark();
  const r1 = await dom(admin, { op: 'load', id: 'domains/monde-agents' });
  check(r1?.ok && r1.changed && r1.to.id === 'monde-agents' && r1.from.id === null && r1.objects === 24 && r1.state === 'scene', 'load monde-agents : accepté', J(r1));
  await alice.barrier();
  const dc1 = alice.since(m1, 'domainChanged')[0];
  check(!!dc1 && dc1.domain.id === 'monde-agents' && dc1.domain.active && dc1.domain.instantiable.length === 7 && dc1.objects.length === 24, 'Alice reçoit domainChanged (classes du nouveau domaine, 24 objets)', J(dc1 && { d: dc1.domain.id, n: dc1.objects.length }));
  check(dc1?.roles.includes('Participant') && dc1.canEdit === false && dc1.states && Object.keys(dc1.states).length === 24 && dc1.change.to === 'monde-agents', 'domainChanged : rôles, droit d’édition, états des machines (24), changement décrit');
  check(!alice.closed && alice.ws.readyState === 1 && alice.of('welcome').length === 1, 'Alice est toujours connectée (même socket, un seul welcome)');
  check(dc1?.objects.some((o) => o.classId === 'Cube') && worldBefore24.every((o) => !o.classId), 'les objets portent maintenant des classes (avant : aucune)');
  // les agents de la scène (chercheur1) entrent APRÈS l'annonce
  const joinAgent = await waitFor(() => alice.since(m1, 'join').find((m) => m.user.agent));
  check(!!joinAgent && alice.msgs.indexOf(dc1) < alice.msgs.indexOf(joinAgent), 'l’agent de la scène entre après domainChanged (join agent)', J(joinAgent));
  const sAfter = await stateOf();
  check(sAfter.domain?.id === 'monde-agents' && (sAfter.agents?.agents ?? []).length === 1, '/api/state : domaine courant « monde-agents », 1 agent vivant', J(sAfter.domain));
  const adminMsgs = admin.since(am1, 'admin:init');
  check(adminMsgs.length >= 1 && adminMsgs.at(-1).domain.id === 'monde-agents' && adminMsgs.at(-1).agents?.classes?.length === 3, 'l’administration reçoit un admin:init neuf (domaine, agents)');
  check(admin.since(am1, 'admin:domain').some((m) => m.op === 'changed' && m.current.id === 'monde-agents'), 'l’administration reçoit admin:domain « changed »');
  // persistance : world.json porte le nouveau domaine ; sauvegarde du monde d'avant
  await sleep(100);
  const wj1 = JSON.parse(dataFiles(data));
  check(wj1.domain === 'monde-agents' && wj1.objects.length === 24 && wj1.objects[0].classId, 'world.json réécrit : domain = monde-agents, objets de classe');
  let bk = backupsOf(data);
  check(bk.length === 1, 'une sauvegarde créée dans backups/', J(bk));
  const bw = JSON.parse(readFileSync(path.join(data, 'backups', bk[0], 'world.json'), 'utf8'));
  const bm = JSON.parse(readFileSync(path.join(data, 'backups', bk[0], 'meta.json'), 'utf8'));
  check(bw.objects.length === 24 && !bw.domain && !bw.objects[0].classId && bm.from.id === null && bm.to.id === 'monde-agents' && bm.op === 'load', 'la sauvegarde contient le monde d’AVANT (24 objets sans classe) et sa méta (de → vers)', J(bm));

  /* ============================================================================================ 3. sélection, procédures, agents */
  section('3. Sélection libérée, procédures terminées (domain-changed), agents retirés puis relancés');
  const bob = new Client('player', 'Bob'); await bob.ready;
  await sleep(100);
  const target = (await stateOf()).objects.find((o) => o.selectable !== false).id;
  alice.send({ t: 'select', id: target }); await alice.barrier();
  check((await stateOf()).objects.find((o) => o.id === target).sel === aliceId, 'Alice tient un objet');
  const mm = alice.mark();
  admin.send({ t: 'a:procedure', op: 'start', id: 'TrouverLesCibles' });
  const stepStart = await waitFor(() => alice.since(mm, 'step').find((m) => m.status === 'start'));
  check(!!stepStart, 'une procédure démarre pour Alice (message step start)');
  const preRuns = (await stateOf()).activity.runs.length;
  check(preRuns >= 1, 'procédure(s) en cours avant le changement', String(preRuns));

  const m2 = alice.mark(), b2 = bob.mark();
  const r2 = await dom(admin, { op: 'load', id: 'domains/anneaux-genere' });
  check(r2?.ok && r2.to.id === 'anneaux-genere' && r2.stopped.runs >= 1 && r2.stopped.agents === 1 && r2.stopped.released === 1, 'A → B : accepté ; 1+ procédure arrêtée, 1 agent retiré, 1 sélection libérée', J(r2));
  await alice.barrier(); await bob.barrier();
  const end = alice.since(m2, 'step').find((m) => m.status === 'end');
  check(end?.result === 'domain-changed', 'Alice reçoit la fin de sa procédure avec la raison « domain-changed »', J(end));
  check(alice.since(m2, 'leave').some((m) => m.id.startsWith('ag-')), 'les joueurs voient l’agent partir (leave)');
  const dc2 = alice.since(m2, 'domainChanged')[0];
  check(dc2?.domain.id === 'anneaux-genere' && dc2.objects.length === 24 && dc2.objects.every((o) => !o.sel) && J(dc2.domain.instantiable.map((c) => c.id)) === J(['Balise', 'Relais', 'Borne']) && bob.since(b2, 'domainChanged').length === 1, 'B : classes Balise / Relais / Borne, 24 objets sans sélection, reçu par tous les joueurs');
  const sB = await stateOf();
  check(sB.domain.id === 'anneaux-genere' && (sB.agents?.agents ?? []).length === 0 && (sB.activity?.runs ?? []).length === 0 && sB.objects.every((o) => !o.sel), 'état serveur : plus d’agent, plus de procédure en cours, aucune sélection');
  check(alice.ws.readyState === 1 && bob.ws.readyState === 1 && sB.users.length === 2 + 0, 'joueurs toujours connectés', String(sB.users.length));
  // Alice peut de nouveau jouer dans le nouveau monde
  const m3 = alice.mark();
  alice.send({ t: 'select', id: 'obj-0' }); await alice.barrier();
  check(alice.since(m3, 'sel').some((m) => m.id === 'obj-0' && m.by === aliceId), 'Alice sélectionne un objet du nouveau monde');

  const r3 = await dom(admin, { op: 'load', id: 'domains/monde-agents' });
  check(r3?.ok && r3.to.id === 'monde-agents' && r3.stopped.released === 1, 'B → A : accepté, la sélection d’Alice est libérée');
  await alice.barrier();
  await sleep(300);
  const sA2 = await stateOf();
  check(sA2.domain.id === 'monde-agents' && (sA2.agents?.agents ?? []).length === 1 && sA2.objects.length === 24 && sA2.objects.every((o) => !o.sel), 'A de nouveau : l’agent est relancé, monde = scène de A, rien de tenu');
  bk = backupsOf(data);
  check(bk.length === 3, 'trois changements → trois sauvegardes', J(bk));

  /* ============================================================================================ 4. sans domaine */
  section('4. Retour « sans domaine » (monde d’origine)');
  const m4 = alice.mark();
  const r4 = await dom(admin, { op: 'none' });
  check(r4?.ok && r4.to.id === null && r4.objects === 24 && r4.stopped.agents === 1, 'none : accepté (agent retiré)', J(r4));
  await alice.barrier();
  const dc4 = alice.since(m4, 'domainChanged')[0];
  check(dc4?.domain.active === false && dc4.objects.length === 24 && dc4.objects.every((o) => !o.classId && o.shape) && J(dc4.states) === '{}', 'domainChanged : domaine inactif, 24 objets d’origine sans classe, aucun état de machine');
  const sN = await stateOf();
  check(!('domain' in sN) && !sN.agents && !sN.activity && sN.objects.length === 24, 'état serveur : comme au démarrage sans DOMAIN (ni domaine, ni agents, ni procédures)');
  check(!('domain' in JSON.parse(dataFiles(data))), 'world.json sans champ domain (comme avant)');
  // l'ancien monde n'est pas perdu : sa sauvegarde contient les objets de classe
  bk = backupsOf(data);
  const lastB = JSON.parse(readFileSync(path.join(data, 'backups', bk.at(-1), 'world.json'), 'utf8'));
  check(bk.length === 4 && lastB.domain === 'monde-agents', 'sauvegarde du monde de A (domain: monde-agents)');

  /* ============================================================================================ 5. changements invalides */
  section('5. Changements invalides : rien ne change (monde, moteurs, joueurs, world.json, sauvegardes)');
  await dom(admin, { op: 'load', id: 'domains/monde-agents' });   // un état « riche » : agent vivant, procédure démarrée
  admin.send({ t: 'a:procedure', op: 'start', id: 'TrouverLesCibles' });
  await sleep(300);
  alice.send({ t: 'select', id: 'obj-3' }); await alice.barrier();
  const before = await snap(admin);
  const wjBefore = dataFiles(data), bkBefore = backupsOf(data);
  const m5 = alice.mark();
  const bad = [
    ['domaine cassé', { op: 'load', id: 'domains/casse' }, 'invalid-domain', (r) => r.errors?.[0]?.file === 'domains/casse.xrm.json' && /extends/.test(r.errors[0].path)],
    ['scène absente', { op: 'load', id: 'domains/sans-scene' }, 'invalid-domain', (r) => /introuvable/.test(r.errors?.[0]?.msg)],
    ['générateur impossible', { op: 'load', id: 'domains/impossible' }, 'invalid-domain', (r) => r.errors?.length > 0],
    ['fichier énorme', { op: 'load', id: 'domains/enorme' }, 'invalid-domain', (r) => /trop gros/.test(r.errors?.[0]?.msg)],
    ['identifiant inconnu', { op: 'load', id: 'domains/nexiste-pas' }, 'unknown-domain', () => true],
    ['chemin « .. »', { op: 'load', id: '../domains/monde-initial' }, 'unknown-domain', () => true],
    ['chemin « .. » (Windows)', { op: 'load', id: 'domains\\..\\..\\dehors\\secret' }, 'unknown-domain', () => true],
    ['chemin absolu', { op: 'load', id: path.join(OUTSIDE, 'secret.xrm.json') }, 'unknown-domain', () => true],
    ['dossier du serveur', { op: 'load', id: '../data/world' }, 'unknown-domain', () => true],
    ['identifiant absent', { op: 'load' }, 'unknown-domain', () => true],
    ['identifiant non texte', { op: 'load', id: { a: 1 } }, 'unknown-domain', () => true],
    ['op inconnue', { op: 'frobnicate' }, 'invalid-request', () => true],
    ['état inconnu', { op: 'load', id: 'domains/monde-initial', state: 'detruire' }, 'invalid-request', () => true],
  ];
  if (symlinkOk) bad.push(['lien symbolique hors dossier', { op: 'load', id: 'domains/lien' }, 'invalid-domain', (r) => /sort du dossier/.test(r.errors?.[0]?.msg)]);
  for (const [label, req, reason, extra] of bad) {
    const r = await dom(admin, req);
    check(r && r.ok === false && r.reason === reason && extra(r), `${label} : refusé (${reason})`, J(r));
  }
  await alice.barrier();
  const after = await snap(admin);
  check(J(after) === J(before), 'après tous ces refus : objets, sélection, agents, procédures, joueurs strictement inchangés', `${J(before).slice(0, 120)} / ${J(after).slice(0, 120)}`);
  check(alice.since(m5, 'domainChanged').length === 0, 'aucun domainChanged envoyé aux joueurs');
  check(dataFiles(data) === wjBefore && J(backupsOf(data)) === J(bkBefore), 'world.json et sauvegardes inchangés');
  // le même par HTTP (statuts)
  const h404 = await http('POST', '/api/admin/domain', { op: 'load', id: '../x' });
  const h422 = await http('POST', '/api/admin/domain', { op: 'load', id: 'domains/casse' });
  const h400 = await http('POST', '/api/admin/domain', { op: 'zzz' });
  check(h404.status === 404 && h422.status === 422 && h400.status === 400 && h422.body.errors[0].file === 'domains/casse.xrm.json', 'HTTP : 404 / 422 (avec fichier + chemin JSON) / 400', J([h404.status, h422.status, h400.status]));
  // un domaine validé sans être chargé
  const v = await dom(admin, { op: 'validate', id: 'domains/anneaux-genere' });
  check(v?.ok && v.report.ok && v.report.wouldCreate === 24 && J(await snap(admin)) === J(before), 'validate : rapport détaillé, sans rien changer');
  const vBad = await dom(admin, { op: 'validate', id: 'domains/casse' });
  check(vBad?.ok && vBad.report.ok === false && vBad.report.errors.length > 0, 'validate d’un domaine cassé : rapport avec erreurs');

  /* ============================================================================================ 6. sauvegardes bornées */
  section('6. Sauvegardes bornées (DOMAIN_BACKUPS=4)');
  for (let i = 0; i < 6; i++) await dom(admin, { op: 'load', id: i % 2 ? 'domains/monde-agents' : 'domains/anneaux-genere' });
  bk = backupsOf(data);
  check(bk.length === 4, 'après 11 changements : 4 sauvegardes seulement (les plus récentes)', J(bk));
  check(J(bk) === J([...bk].sort()) && bk.every((n) => existsSync(path.join(data, 'backups', n, 'world.json')) && existsSync(path.join(data, 'backups', n, 'meta.json'))), 'chacune a world.json + meta.json');
  const listB = (await dom(admin, { op: 'list' })).backups;
  check(listB.length === 4 && listB[0].id === bk.at(-1), 'a:domain list rend les sauvegardes, la plus récente d’abord');

  /* ============================================================================================ 7. enregistrement */
  section('7. Enregistrement en cours : refus par défaut, option force (événement domain.change)');
  await dom(admin, { op: 'load', id: 'domains/monde-agents' });
  await sleep(200);
  const REC_H = { 'x-requested-with': 'xr-monitor', 'content-type': 'application/json' };
  const st = await http('POST', '/api/rec/start', { name: 'changement' }, REC_H);
  check(st.status === 200, 'enregistrement démarré', J(st));
  alice.send({ t: 'select', id: 'obj-5' }); await alice.barrier();
  const beforeRec = await snap(admin);
  const refused = await dom(admin, { op: 'load', id: 'domains/anneaux-genere' });
  check(refused?.ok === false && refused.reason === 'recording-active' && /enregistrement/.test(refused.message), 'refusé pendant un enregistrement (recording-active)', J(refused));
  check(J(await snap(admin)) === J(beforeRec), 'et rien n’a changé');
  const bkRec = backupsOf(data);
  const forced = await dom(admin, { op: 'load', id: 'domains/anneaux-genere', force: true });
  check(forced?.ok && forced.forced === true, 'avec force : accepté', J(forced));
  await sleep(300);
  check(backupsOf(data).length === Math.min(4, bkRec.length + 1) && backupsOf(data).at(-1) !== bkRec.at(-1), 'la sauvegarde est faite aussi dans ce cas');
  const stop = await http('POST', '/api/rec/stop', {}, REC_H);
  check(stop.status === 200 && stop.body.ok, 'l’enregistrement s’arrête normalement', J(stop.body).slice(0, 200));
  const recId = stop.body.id;
  const raw = await (await fetch(`${BASE}/api/rec/${recId}/raw`)).text();
  const lines = raw.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const dcEv = lines.find((l) => l.e === 'domain.change');
  check(dcEv && dcEv.from === 'monde-agents' && dcEv.to === 'anneaux-genere' && dcEv.op === 'load' && dcEv.objects.length === 24 && dcEv.backup, 'le fichier d’enregistrement contient domain.change (de → vers, objets, sauvegarde)', J(dcEv)?.slice(0, 200));
  check(lines.some((l) => l.e === 'deselect' && l.cause === 'domain-change' && l.obj === 'obj-5'), 'la sélection ouverte est close (deselect, cause domain-change)');
  check(lines.some((l) => l.e === 'leave' && String(l.uid).startsWith('ag-')), 'le départ de l’agent est enregistré');
  const ana = await (await fetch(`${BASE}/api/rec/${recId}/analysis`)).json();
  check(ana.format === 'xr-multi-analysis' && ana.domainChanges?.length === 1 && ana.domainChanges[0].to === 'anneaux-genere' && ana.users.length >= 2, 'l’analyse fonctionne et signale le changement de domaine (domainChanges)', J(ana.domainChanges));
  const sel = ana.users.find((u) => u.name === 'Alice');
  check(sel && sel.selection.count >= 1, 'les sélections d’Alice sont comptées dans l’analyse');
  const csv = await fetch(`${BASE}/api/rec/${recId}/analysis.csv`);
  check(csv.status === 200, 'l’export CSV de l’analyse fonctionne');

  /* ============================================================================================ 8. recharger après modification à la main */
  section('8. Recharger le MÊME domaine après avoir modifié un fichier à la main');
  await dom(admin, { op: 'load', id: 'domains/monde-initial' });
  await sleep(200);
  const mA = alice.mark();
  const m = rj('monde-initial.xrm.json');
  m.classes.push({ id: 'Capteur', name: 'Capteur', extends: 'Interactable', properties: [], relations: [], stereotypes: [] });
  wj('monde-initial.xrm.json', m);
  const lst = await dom(admin, { op: 'list' });
  check(lst.library.find((e) => e.id === 'domains/monde-initial').classes === 10, 'la bibliothèque voit la modification (10 classes) sans rechargement du serveur');
  const r8 = await dom(admin, { op: 'reload' });
  check(r8?.ok && r8.to.id === 'monde-initial' && r8.from.id === 'monde-initial', 'reload : accepté', J(r8));
  await alice.barrier();
  const dc8 = alice.since(mA, 'domainChanged')[0];
  check(dc8?.domain.classes.Capteur && dc8.domain.instantiable.length === 8, 'Alice reçoit la nouvelle classe « Capteur » (8 classes instanciables)', J(dc8?.domain.instantiable.map((c) => c.id)));
  // une modification qui CASSE le fichier : le reload est refusé, le monde reste
  const goodText = readFileSync(path.join(DOMS, 'monde-initial.xrm.json'), 'utf8');
  const broken = JSON.parse(goodText); broken.classes[3].extends = 'Fantome'; wj('monde-initial.xrm.json', broken);
  const beforeR = await snap(admin);
  const r8b = await dom(admin, { op: 'reload' });
  check(r8b?.ok === false && r8b.reason === 'invalid-domain' && /Fantome/.test(r8b.errors[0].msg) && J(await snap(admin)) === J(beforeR), 'reload d’un fichier cassé : refusé avec le chemin JSON, le monde reste celui d’avant');
  writeFileSync(path.join(DOMS, 'monde-initial.xrm.json'), '{ pas du json');
  const r8c = await dom(admin, { op: 'reload' });
  check(r8c?.ok === false && /JSON invalide/.test(r8c.errors?.[0]?.msg), 'reload d’un fichier illisible : « JSON invalide »', J(r8c));
  writeFileSync(path.join(DOMS, 'monde-initial.xrm.json'), goodText);
  const r8d = await dom(admin, { op: 'reload' });
  check(r8d?.ok, 'fichier réparé : reload accepté');

  /* ============================================================================================ 9. état « keep » */
  section('9. État « keep » : garder les objets actuels (ramenés dans les classes du nouveau domaine)');
  admin.send({ t: 'a:add', obj: { classId: 'Cube', p: [1, 1, 1], label: 'Mon cube' } });
  await sleep(200);
  const nObj = (await stateOf()).objects.length;
  const labelBefore = (await stateOf()).objects.find((o) => o.label === 'Mon cube');
  check(nObj === 25 && labelBefore?.classId === 'Cube', 'objet ajouté par l’administrateur (25 objets)');
  const mK = alice.mark();
  const rK = await dom(admin, { op: 'load', id: 'domains/anneaux-genere', state: 'keep' });
  check(rK?.ok && rK.state === 'keep' && rK.objects === 25, 'load en « keep » : les 25 objets sont gardés', J(rK));
  const kept = (await stateOf()).objects;
  check(kept.some((o) => o.label === 'Mon cube') && kept.find((o) => o.label === 'Mon cube').classId === undefined, 'l’objet « Mon cube » reste, sa classe « Cube » (inconnue de B) devient Legacy', J(kept.find((o) => o.label === 'Mon cube')));
  check(rK.notes.length >= 1 && /absente du domaine/.test(rK.notes[0]), 'les remarques de normalisation sont rendues', J(rK.notes?.slice(0, 1)));
  await alice.barrier();
  check(alice.since(mK, 'domainChanged')[0]?.objects.length === 25, 'les joueurs reçoivent les 25 objets');

  /* ============================================================================================ 10. avec DOMAIN= au démarrage */
  section('10. Démarrage avec DOMAIN= : la scène éditée survit ; DOMAIN_RESET=1 repart de l’état initial (avec sauvegarde)');
  for (const c of [alice, bob, admin]) c.close();
  await stopServer();
  const data2 = path.join(TMP, 'data2');
  await startServer({ data: data2, domain: path.join(DOMS, 'anneaux-genere.xrm.json') });
  let a2 = new Client('player', 'Dora'); await a2.ready;
  const ad2 = new Client('admin', 'Admin2'); await ad2.ready;
  ad2.send({ t: 'a:add', obj: { classId: 'Balise', p: [2, 1, 2], label: 'Ajout' } });
  await sleep(1200);   // sauvegarde différée (800 ms)
  check(JSON.parse(dataFiles(data2)).objects.length === 25, 'une scène éditée est sauvegardée (25 objets)');
  const list2 = await dom(ad2, { op: 'list' });
  check(list2.current.id === 'anneaux-genere' && list2.current.libraryId === 'domains/anneaux-genere' && list2.current.source.model === 'domains/anneaux-genere', 'le domaine du démarrage est reconnu dans la bibliothèque (libraryId)', J(list2.current));
  a2.close(); ad2.close();
  await stopServer();
  await startServer({ data: data2, domain: path.join(DOMS, 'anneaux-genere.xrm.json') });
  a2 = new Client('player', 'Dora'); await a2.ready;
  check(a2.welcome.objects.length === 25, 'redémarrage : la scène éditée survit (25 objets) — comportement d’avant, inchangé');
  a2.close();
  await stopServer();
  await startServer({ data: data2, domain: path.join(DOMS, 'anneaux-genere.xrm.json'), env: { DOMAIN_RESET: '1' } });
  a2 = new Client('player', 'Dora'); await a2.ready;
  check(a2.welcome.objects.length === 24 && !a2.welcome.objects.some((o) => o.label === 'Ajout'), 'DOMAIN_RESET=1 : le monde repart de l’état initial du domaine (24 objets)');
  const bkReset = backupsOf(data2);
  check(bkReset.length === 1 && JSON.parse(readFileSync(path.join(data2, 'backups', bkReset[0], 'world.json'), 'utf8')).objects.length === 25, 'l’ancien world.json (25 objets) est sauvegardé avant d’être ignoré');
  check(/DOMAIN_RESET=1/.test(server.output()), 'le journal le dit');
  // reload d'un domaine hors bibliothèque (DOMAIN= vers un autre dossier)
  a2.close();
  await stopServer();
  const OUT2 = path.join(TMP, 'ailleurs'); mkdirSync(OUT2);
  for (const ext of ['xrm', 'xrs']) copyFileSync(path.join(ROOT, 'domains', `monde-initial.${ext}.json`), path.join(OUT2, `perso.${ext}.json`));
  await startServer({ data: path.join(TMP, 'data3'), domain: path.join(OUT2, 'perso.xrm.json') });
  const ad3 = new Client('admin', 'Admin3'); await ad3.ready;
  const l3 = await dom(ad3, { op: 'list' });
  check(l3.current.id === 'monde-initial' && l3.current.libraryId === null, 'domaine du démarrage hors bibliothèque : libraryId = null');
  const r10 = await dom(ad3, { op: 'reload' });
  check(r10?.ok, 'reload d’un domaine hors bibliothèque (chemin connu du serveur)', J(r10));
  ad3.close();
} catch (e) {
  failures++;
  console.log(` FAIL  exception : ${e.stack || e}`);
  if (server) console.log(server.output().split('\n').slice(-25).join('\n'));
} finally {
  await stopServer();
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* ignoré */ }
}

console.log(`\n${failures ? `ÉCHEC : ${failures} vérification(s) sur ${total}` : `Tout est OK : ${total} vérifications`}`);
process.exit(failures ? 1 : 0);
