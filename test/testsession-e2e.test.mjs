// Test des sessions de test (lot 3, « jouer en tant que ») : billets à usage unique et à durée courte, créés par un MetaAdmin seulement.
//   1. unitaire : le magasin de billets (usage unique, péremption, empreinte, capacité) et la validation d’une demande ;
//   2. de bout en bout, sur un vrai serveur éphémère : billet valide (rôles et appareil FORCÉS, badge `test`), rejoué, forgé, périmé-ou-garbage, rôles hors domaine,
//      client ordinaire sans privilège, rôles forcés qui REMPLACENT ceux de la session (droit d’éditeur, affectations de scène), appareil forcé enregistré
//      et non redéclarable, marqueur « test » dans l’enregistrement et l’analyse (exclusion), fin de session au changement de domaine, billet jamais journalisé.
// Usage : node test/testsession-e2e.test.mjs  (ou npm run test:bench)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createTicketStore, validateTestRequest, TICKET_LIMITS } from '../server/testsession.js';
import { loadDomainDocs } from '../server/domain.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 34000 + Math.floor(Math.random() * 2500), HTTPS = HTTP + 2600;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-testsession-'));
const DOMS = path.join(TMP, 'domains');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = JSON.stringify;
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

/* ------------------------------------------------------------------ domaines de l’essai */
mkdirSync(DOMS, { recursive: true });
const rj = (n, e) => JSON.parse(readFileSync(path.join(ROOT, 'domains', `${n}.${e}.json`), 'utf8'));
function writeDomain(id, fn) { const m = rj('monde-initial', 'xrm'), s = rj('monde-initial', 'xrs'); m.id = id; m.name = id; s.domain = id; fn(m, s); writeFileSync(path.join(DOMS, `${id}.xrm.json`), J(m)); writeFileSync(path.join(DOMS, `${id}.xrs.json`), J(s)); return { m, s }; }
const A = ['select', 'deselect', 'hover', 'setParam'];   // un Participant SANS rename
const docs = writeDomain('roles-test', (m, s) => {
  m.organisation.roles.find((r) => r.id === 'Participant').allowedActions = A;
  m.organisation.roles.push({ id: 'Lecteur', actorKind: 'human', allowedActions: ['hover'] }, { id: 'Renommeur', actorKind: 'human', allowedActions: ['rename'] }, { id: 'Robot', actorKind: 'agent', allowedActions: [] });
  s.assignments.push({ role: 'Renommeur', who: 'name:Lea' });
});
writeDomain('autre', () => {});
const domObj = loadDomainDocs(docs.m, docs.s);

/* ================================================================================================ 1. unitaire */
section('1. Magasin de billets et validation d’une demande (unitaire)');
{
  let t = 1_000_000;
  const store = createTicketStore({ now: () => t });
  const { ticket, expiresAt } = store.create({ roles: ['Lecteur'], device: null, ttlSec: 300 });
  check(/^[a-f0-9]{32}$/.test(ticket) && expiresAt === t + 300_000, 'billet de 32 caractères hexadécimaux, valable 300 s');
  const e = store.consume(ticket);
  check(e && J(e.roles) === J(['Lecteur']) && store.consume(ticket) === null, 'usage UNIQUE : la deuxième utilisation échoue');
  const t2 = store.create({ roles: ['Lecteur'], device: null, ttlSec: 30 }).ticket;
  t += 31_000;
  check(store.consume(t2) === null && store.size === 0, 'billet PÉRIMÉ : ignoré (et retiré)');
  check([null, undefined, 42, {}, [], 'x', 'a'.repeat(32), 'G'.repeat(32), 'a'.repeat(31), `${'a'.repeat(32)}0`, '../../etc/passwd'].every((x) => store.consume(x) === null), 'billet forgé, mal formé ou de mauvais type : ignoré');
  const keep = store.create({ roles: ['Lecteur'], device: null, ttlSec: 300 }).ticket;
  check(store.consume(`${keep.slice(0, 31)}${keep.endsWith('0') ? '1' : '0'}`) === null && store.consume(keep) !== null, 'un billet voisin (un caractère de différence) ne marche pas ; le vrai marche encore');
  for (let i = 0; i < TICKET_LIMITS.pending + 5; i++) store.create({ roles: ['Lecteur'], device: null, ttlSec: 300 });
  check(store.size <= TICKET_LIMITS.pending, `au plus ${TICKET_LIMITS.pending} billets en attente (le plus ancien cède la place)`);
  check(store.revokeAll() > 0 && store.size === 0, 'tout révoquer');
  const calls = [];
  const s2 = createTicketStore({ now: () => t, random: (n) => { calls.push(n); return 'b'.repeat(32); } });
  s2.create({ roles: ['Lecteur'], device: null, ttlSec: 60 });
  check(calls[0] === 16, 'le billet est tiré de 16 octets aléatoires (128 bits)');

  const ok = validateTestRequest({ roles: ['Lecteur', 'Lecteur'], device: { kind: 'smartphone' }, ttlSec: 60 }, domObj);
  check(ok.ok && J(ok.roles) === J(['Lecteur']) && ok.device.kind === 'smartphone' && ok.device.mode === 'desktop' && ok.device.caps.length > 0 && ok.ttlSec === 60, 'demande valide : rôles dédoublonnés, appareil et capacités déduits, durée');
  const bad = (msg, reason) => { const r = validateTestRequest(msg, domObj); return !r.ok && r.reason === reason; };
  check(bad({ roles: ['Inconnu'] }, 'unknown-role') && bad({ roles: ['Robot'] }, 'role-for-agents') && bad({ roles: [] }, 'invalid-roles') && bad({}, 'invalid-roles') && bad({ roles: 'Lecteur' }, 'invalid-roles') && bad({ roles: ['../x'] }, 'invalid-roles') && bad({ roles: Array.from({ length: 9 }, (_, i) => `R${i}`) }, 'invalid-roles'), 'rôle hors domaine, rôle d’agent, liste vide, forme invalide, trop de rôles : refusés');
  check(bad({ roles: ['Lecteur'], device: { kind: 'frigo' } }, 'invalid-device') && bad({ roles: ['Lecteur'], device: { kind: 'tablet', mode: 'holo' } }, 'invalid-device') && bad({ roles: ['Lecteur'], ttlSec: 5 }, 'invalid-ttl') && bad({ roles: ['Lecteur'], ttlSec: 99999 }, 'invalid-ttl') && bad({ roles: ['Lecteur'], ttlSec: 'x' }, 'invalid-ttl') && bad(null, 'invalid-request'), 'appareil, mode ou durée invalides : refusés');
  const none = validateTestRequest({ roles: ['Participant'] }, null);
  check(none.ok && !validateTestRequest({ roles: ['Lecteur'] }, null).ok, 'sans domaine : seulement Participant ou Editeur');
}

/* ================================================================================================ 2. de bout en bout */
let server = null;
async function startServer() {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: path.join(TMP, 'data'), DOMAINS_DIR: DOMS, DOMAIN: path.join(DOMS, 'roles-test.xrm.json') };
  delete env.DOMAIN_SCENE; delete env.DOMAIN_RESET; delete env.XR_SANDBOX; delete env.BIND_HOST;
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
async function stopServer() { if (!server) return; server.kill(); await new Promise((r) => { server.once('exit', r); setTimeout(r, 2000); }); server = null; }
class Client {
  constructor(role, name, { hello = {}, query = '' } = {}) {
    this.name = name; this.msgs = []; this.closed = false;
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}${query}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}`, ua: 'test', ...hello })); else resolve(); });
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.welcome = m; resolve(); } });
      this.ws.on('error', reject);
      this.ws.on('close', () => { this.closed = true; });
    });
  }
  send(o) { this.ws.send(J(o)); }
  mark() { return this.msgs.length; }
  since(i, t) { return this.msgs.slice(i).filter((m) => !t || m.t === t); }
  async barrier() { const ts = Math.random(); this.send({ t: 'ping', ts }); const end = Date.now() + 3000; while (Date.now() < end) { if (this.msgs.some((m) => m.t === 'pong' && m.ts === ts)) return; await sleep(5); } }
  close() { this.ws.close(); }
}
const waitFor = async (fn, ms = 5000, step = 25) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); } return null; };
const stateOf = async () => (await fetch(`${BASE}/api/state`)).json();
const HDR = { 'x-requested-with': 'xr-monitor', 'content-type': 'application/json' };

/** Un billet créé par le MetaAdmin : { ok, ticket, … } ou { ok:false, reason, message }. */
async function mint(admin, req) {
  const i = admin.mark();
  admin.send({ t: 'a:testsession', op: 'create', ...req });
  const m = await waitFor(() => admin.since(i, 'admin:testsession').find((x) => x.op === 'created' || x.op === 'refused'), 4000);
  return m?.op === 'created' ? { ok: true, ...m } : { ok: false, ...(m ?? { reason: 'no-answer' }) };
}
async function play(name, hello = {}) { const c = new Client('player', name, { hello }); await c.ready; return c; }
async function trySelect(c, id = 'obj-1') { const i = c.mark(); c.send({ t: 'select', id }); await c.barrier(); return { deny: c.since(i, 'deny').find((m) => m.reason), sel: c.since(i, 'sel').some((m) => m.by === c.welcome.id) }; }
const actionsOf = (c) => c.welcome.actions ?? 'tout';

try {
  section('2. Billet valide : rôles et appareil FORCÉS, session marquée « test »');
  await startServer();
  const admin = new Client('admin', 'Meta', { query: '&level=meta' }); await admin.ready;
  await sleep(200);
  const T1 = await mint(admin, { roles: ['Lecteur'], device: { kind: 'smartphone', mode: 'desktop' } });
  check(T1.ok && /^\/\?ticket=[a-f0-9]{32}$/.test(T1.url) && T1.ttlSec === 300 && T1.roles[0] === 'Lecteur' && T1.device.kind === 'smartphone', 'le MetaAdmin obtient un billet (adresse /?ticket=…, 300 s par défaut)', J(T1));
  const p1 = await play('Test1', { ticket: T1.ticket, system: { kind: 'computer', caps: [] } });
  check(J(p1.welcome.roles) === J(['Lecteur']) && p1.welcome.test && J(p1.welcome.test.roles) === J(['Lecteur']) && p1.welcome.test.kind === 'smartphone', 'welcome : rôles forcés (Lecteur) et champ `test` pour le badge', J(p1.welcome.roles) + J(p1.welcome.test));
  check(J(p1.welcome.actions) === J(['hover']), 'les actions effectives sont celles du rôle forcé (hover seulement)', J(p1.welcome.actions));
  const s1 = await trySelect(p1);
  check(s1.deny?.reason === 'forbidden' && !s1.sel, 'sélection refusée par le serveur (forbidden) : les rôles forcés s’appliquent vraiment');
  let st = await stateOf();
  const me1 = st.users.find((u) => u.id === p1.welcome.id);
  check(me1.system?.kind === 'smartphone' && me1.test && J(me1.test.roles) === J(['Lecteur']), 'monitoring : appareil FORCÉ (smartphone, pas le « computer » déclaré dans le hello) et marqueur test');
  p1.send({ t: 'mode', mode: 'vr', system: { kind: 'xr-headset', caps: ['hand-tracking'] } }); await p1.barrier();
  st = await stateOf();
  check(st.users.find((u) => u.id === p1.welcome.id).system.kind === 'smartphone', 'un appareil forcé ne se redéclare pas (message mode avec un autre appareil : ignoré)');

  section('3. Usage unique, billets forgés ou invalides : ignorés sans privilège ni bavardage');
  const replay = await play('Rejeu', { ticket: T1.ticket });
  check(!replay.welcome.test && J(replay.welcome.roles) === J(['Participant']) && (await trySelect(replay)).sel, 'billet REJOUÉ : joueur ordinaire (Participant), aucune erreur, il sélectionne normalement');
  const logsBefore = (await stateOf()).logs.length;
  const forged = ['a'.repeat(32), '0'.repeat(32), 'f'.repeat(32), T1.ticket.toUpperCase(), `${T1.ticket}0`, T1.ticket.slice(1), '../../etc/passwd', '', 'x'.repeat(5000), 42, { a: 1 }, [T1.ticket], null, true];
  let allOrdinary = true, noise = false;
  for (const f of forged) {
    const c = await play('Forge', { ticket: f });
    if (c.welcome.test || J(c.welcome.roles) !== J(['Participant']) || c.welcome.actions?.length !== A.length) allOrdinary = false;
    await c.barrier();
    if (c.msgs.some((m) => m.t === 'error' || m.t === 'testEnded' || (m.t === 'deny' && m.reason !== 'forbidden'))) noise = true;
    c.close();
  }
  check(allOrdinary && !noise, `${forged.length} billets forgés ou mal formés : joueur ordinaire dans tous les cas, aucune réponse bavarde`);
  const selfmade = await play('Malin', { roles: ['Admin'], forcedRoles: ['Admin'], test: true, system: { kind: 'xr-headset' }, ticket: undefined, role: 'admin', level: 'meta' });
  check(!selfmade.welcome.test && J(selfmade.welcome.roles) === J(['Participant']) && !(await stateOf()).users.find((u) => u.id === selfmade.welcome.id).test, 'un client ordinaire ne peut pas se donner de rôles ni de marque « test » par son hello');
  const plainWs = await new Promise((resolve) => { const ws = new WebSocket(`${WS}?role=admin&level=meta`); const msgs = []; ws.on('open', () => { ws.send(J({ t: 'a:testsession', op: 'create', roles: ['Lecteur'] })); }); ws.on('message', (d) => msgs.push(JSON.parse(d))); setTimeout(() => { ws.close(); resolve(msgs); }, 600); });
  check(plainWs.some((m) => m.t === 'admin:testsession' && m.op === 'created'), 'contrôle : une connexion MetaAdmin (même machine) crée un billet — la frontière est l’accès à l’administration locale (comme l’admin)');
  const player = await play('Lea'), pl = player.mark();
  player.send({ t: 'a:testsession', op: 'create', roles: ['Lecteur'] }); player.send({ t: 'a:bench', op: 'run', id: 'domains/monde-initial' }); await player.barrier();
  check(!player.since(pl, 'admin:testsession').length && !player.since(pl, 'admin:bench').length, 'un client joueur ne peut ni créer de billet ni lancer de banc');
  player.close();
  check(!(await fetch(`${BASE}/api/admin/testsession`, { method: 'POST', headers: { 'x-requested-with': 'xr-admin', 'content-type': 'application/json' }, body: J({ roles: ['Lecteur'] }) })).ok, 'aucune route HTTP ne crée de billet');

  section('4. Rôles hors domaine et demandes invalides : refusés par le MetaAdmin');
  const reasons = [];
  for (const req of [{ roles: ['Inconnu'] }, { roles: ['Robot'] }, { roles: [] }, { roles: ['Lecteur'], device: { kind: 'frigo' } }, { roles: ['Lecteur'], ttlSec: 5 }, { roles: ['Lecteur'], ttlSec: 100000 }]) reasons.push((await mint(admin, req)).reason);
  check(J(reasons) === J(['unknown-role', 'role-for-agents', 'invalid-roles', 'invalid-device', 'invalid-ttl', 'invalid-ttl']), 'rôle inconnu, rôle d’agent, aucun rôle, appareil, durée : refus avec la raison', J(reasons));
  const short = await mint(admin, { roles: ['Lecteur'], ttlSec: 60 });
  check(short.ok && short.ttlSec === 60 && short.expiresAt - Date.now() <= 60_000, 'durée courte personnalisée (60 s) acceptée');
  check(await mint(admin, { roles: ['Lecteur'] }).then((r) => r.ok) && (await mint(admin, { roles: ['Lecteur'] })).ticket !== (await mint(admin, { roles: ['Lecteur'] })).ticket, 'deux billets successifs sont différents');

  section('5. Les rôles forcés REMPLACENT ceux de la session (pas de cumul avec les droits d’administration)');
  const eve = await play('Eve');
  admin.send({ t: 'a:grant', uid: eve.welcome.id, canEdit: true });
  await waitFor(() => eve.msgs.some((m) => m.t === 'perm' && m.canEdit), 3000);
  const evePerm = eve.msgs.find((m) => m.t === 'perm');
  check(J(evePerm.roles) === J(['Participant', 'Editeur']) && evePerm.canEdit, 'Eve (jeton tok-Eve) est éditrice : rôles Participant + Editeur');
  eve.close();
  const T5 = await mint(admin, { roles: ['Participant'] });
  const eve2 = await play('Eve', { ticket: T5.ticket });
  check(!eve2.welcome.canEdit && J(eve2.welcome.roles) === J(['Participant']), 'même jeton, billet [Participant] : le droit d’éditeur donné par l’administrateur ne compte PAS', J(eve2.welcome.roles));
  const i5 = eve2.mark();
  eve2.send({ t: 'addObject', classId: 'Cube', p: [1, 1, 1] }); await eve2.barrier();
  check(eve2.since(i5, 'deny').some((m) => m.reason === 'not-editor'), 'addObject refusé « not-editor » pendant la session de test');
  const T5b = await mint(admin, { roles: ['Editeur'] });
  const eve3 = await play('Eve', { ticket: T5b.ticket });
  check(eve3.welcome.canEdit && J(eve3.welcome.roles) === J(['Editeur']) && (await trySelect(eve3)).deny?.reason === 'forbidden', 'billet [Editeur] seul : éditeur mais SANS les droits du Participant (select refusé) — aucun cumul');
  // affectation de scène : « Lea » tient Renommeur par la scène ; un billet [Participant] pour Lea ne l’a pas
  const lea = await play('Lea');
  check(actionsOf(lea).includes('rename') && !actionsOf({ welcome: { actions: A } }).includes('rename'), 'Lea ordinaire : l’affectation de scène lui donne « rename » (Renommeur) en plus de Participant', J(actionsOf(lea)));
  lea.close();
  const T5c = await mint(admin, { roles: ['Participant'] });
  const lea2 = await play('Lea', { ticket: T5c.ticket });
  check(J(lea2.welcome.actions) === J([...A].sort()) && !lea2.welcome.actions.includes('rename'), 'Lea en session de test [Participant] : l’affectation de scène ne s’applique pas (rename absent)', J(lea2.welcome.actions));
  const i6 = lea2.mark();
  lea2.send({ t: 'rename', name: 'Leonie' }); await lea2.barrier();
  check(lea2.since(i6, 'deny').some((m) => m.reason === 'forbidden' && m.action === 'rename'), 'rename refusé côté serveur pour la session de test');
  for (const c of [eve2, eve3, lea2, p1, replay, selfmade]) c.close();

  section('6. Appareil forcé enregistré ; marqueur « test » dans l’enregistrement et l’analyse');
  await waitFor(async () => (await stateOf()).users.length === 0, 5000, 50);   // les clients des sections précédentes doivent être partis (sinon leur join « existant » entre dans l’enregistrement)
  const r = await (await fetch(`${BASE}/api/rec/start`, { method: 'POST', headers: HDR, body: J({ name: 'essai test' }) })).json();
  const T6 = await mint(admin, { roles: ['Participant'], device: { kind: 'tablet', mode: 'ar' } });
  const t6 = await play('Testeuse', { ticket: T6.ticket });
  const norm = await play('Normale', { system: { kind: 'computer', caps: [] } });
  await trySelect(t6, 'obj-2'); await trySelect(norm, 'obj-4');
  t6.send({ t: 'pose', h: [1, 1.6, 1, 0, 0, 0, 1], c: [] }); norm.send({ t: 'pose', h: [2, 1.6, 2, 0, 0, 0, 1], c: [] });
  await sleep(700);
  const stop = await (await fetch(`${BASE}/api/rec/stop`, { method: 'POST', headers: HDR })).json();
  const raw = (await (await fetch(`${BASE}/api/rec/${r.id}/raw`)).text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const j6 = raw.find((e) => e.e === 'join' && e.uid === t6.welcome.id), jn = raw.find((e) => e.e === 'join' && e.uid === norm.welcome.id);
  check(j6?.test === true && j6.kind === 'tablet' && J(j6.roles) === J(['Participant']) && jn && !('test' in jn), 'enregistrement : join de la session de test marqué `test` avec l’appareil forcé (tablet) ; le joueur normal sans marque', J(j6));
  const an = await (await fetch(`${BASE}/api/rec/${r.id}/analysis`)).json();
  check(stop.ok && an.meta.testUsers === 1 && an.users.find((u) => u.id === t6.welcome.id)?.test === true && !an.users.find((u) => u.id === norm.welcome.id)?.test, 'analyse : joueur marqué `test: true`, meta.testUsers = 1', J(an.meta));
  check(an.byDevice && J(an.users.find((u) => u.id === t6.welcome.id).system?.kind) === '"tablet"', 'analyse : l’appareil forcé est celui de la session de test (tablet)');
  const ex = await (await fetch(`${BASE}/api/rec/${r.id}/analysis?excludeTest=1`)).json();
  check(!ex.users.some((u) => u.id === t6.welcome.id) && ex.users.some((u) => u.id === norm.welcome.id) && ex.meta.testExcluded === true && ex.overall.selections === 1, 'analyse avec excludeTest=1 : la session de test est exclue (1 sélection restante)', J(ex.users.map((u) => u.id)) + J(ex.overall));
  const csv = await (await fetch(`${BASE}/api/rec/${r.id}/analysis.csv`)).text();
  const lines = csv.split(String.fromCharCode(10)).map((l) => l.trim()).filter(Boolean);
  check(lines[0].endsWith(',test') && lines.slice(1).filter((l) => l.endsWith(',1')).length === 1 && lines.slice(1).every((l) => l.endsWith(',1') || l.endsWith(',0')), 'CSV des joueurs : colonne `test` ajoutée à la fin (1 pour la seule session de test, 0 pour les autres)', lines[0]);
  const clean = await (await fetch(`${BASE}/api/rec/${r.id}/analysis?excludeTest=0`)).json();
  check(clean.users.some((u) => u.id === t6.welcome.id), 'sans excludeTest, la session de test reste visible (marquée)');
  await fetch(`${BASE}/api/rec/${r.id}`, { method: 'DELETE', headers: HDR });

  section('7. Fin de session au changement de domaine ; le billet n’est jamais journalisé');
  const T7 = await mint(admin, { roles: ['Participant'] });
  const t7 = await play('Fin', { ticket: T7.ticket });
  const i7 = admin.mark();
  admin.send({ t: 'a:domain', op: 'load', id: 'domains/autre', state: 'scene' });
  const done = await waitFor(() => admin.since(i7, 'admin:domain').find((m) => m.op === 'load'), 8000);
  await waitFor(() => t7.closed && norm.msgs.some((m) => m.t === 'domainChanged'), 4000);
  check(done?.ok && t7.msgs.some((m) => m.t === 'testEnded' && m.reason === 'domain-changed') && t7.closed, 'au changement de domaine, la session de test reçoit « testEnded » et prend fin');
  check(!norm.closed && norm.msgs.some((m) => m.t === 'domainChanged'), 'les joueurs ordinaires restent connectés');
  const T7b = await mint(admin, { roles: ['Lecteur'] });
  check(!T7b.ok && T7b.reason === 'unknown-role', 'le rôle « Lecteur » n’existe pas dans le domaine « autre » : billet refusé');
  const logsText = J((await stateOf()).logs) + server.output();
  const tickets = [T1, T5, T5b, T5c, T6, T7, short].map((x) => x.ticket);
  check(tickets.every((t) => !logsText.includes(t)), 'aucun billet n’apparaît dans le journal du serveur ni sur sa sortie');
  check(/SESSION DE TEST/.test(server.output()) && /billet de session de test créé/i.test(server.output()), 'le journal dit qu’une session de test a eu lieu (sans le billet)');
  void logsBefore;
  for (const c of [admin, norm, t6]) c.close();
} catch (e) {
  console.error(e);
  failures++;
  if (server) console.error('--- sortie du serveur ---\n', server.output().slice(-3000));
} finally {
  await stopServer();
  await sleep(200);
  try { rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* sans importance */ }
}
console.log(failures ? `\n${failures} ÉCHEC(S) sur ${total}` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
