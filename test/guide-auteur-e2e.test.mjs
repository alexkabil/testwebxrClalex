// Test de bout en bout de l’exemple du GUIDE DE L’AUTEUR (lot Z3) : le domaine « atelier-securite » (docs/auteur/exemples/) est chargé par un vrai serveur éphémère
// et chaque promesse du guide est rejouée avec des clients simulés (ce ne sont pas des personnes) :
//   1. comportements : la porte coulisse et revient ; le distributeur fait apparaître trois paires de gants puis annonce qu’il est vide ; lâcher des gants les retire ;
//      le rappel de consigne à la prise d’un extincteur ; le voyant s’allume et s’éteint seul après 10 s ;
//   2. rôles : un stagiaire ne peut pas valider (writableBy), le formateur (droit d’éditeur donné par l’administrateur) le peut ; l’info-bulle ne propose que « Vérifié » au stagiaire ;
//      une machine qui ne prévoit pas « relâcher » refuse la désélection (règle d’or du chapitre 2) ;
//   3. mesure : la procédure « Controle » est suivie pour chacun, réussie, et l’enregistrement la contient.
// Usage : node test/guide-auteur-e2e.test.mjs  (ou npm run test:guide-auteur)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 36000 + Math.floor(Math.random() * 2000), HTTPS = HTTP + 2200;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-guide-auteur-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = JSON.stringify;
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const HDR = { 'x-requested-with': 'xr-monitor', 'content-type': 'application/json' };
const api = async (method, p, body) => { const r = await fetch(`${BASE}${p}`, { method, headers: HDR, body: body ? J(body) : undefined }); const t = await r.text(); try { return JSON.parse(t); } catch { return { text: t }; } };
const state = () => fetch(`${BASE}/api/state`).then((r) => r.json());

let server = null;
async function startServer(domainFile) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: path.join(TMP, 'data'), DOMAIN: domainFile };
  for (const k of ['DOMAIN_SCENE', 'DOMAIN_RESET', 'XR_SANDBOX', 'BIND_HOST', 'DOMAINS_DIR']) delete env[k];
  let out = '';
  server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => { out += d; }); server.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${BASE}/api/state`)).ok) return; } catch { /* pas encore prêt */ }
    if (server.exitCode !== null) throw new Error(`le serveur s’est arrêté : ${out}`);
    await sleep(250);
  }
  throw new Error('le serveur ne démarre pas');
}
async function stopServer() { if (!server) return; server.kill(); await new Promise((r) => { server.once('exit', r); setTimeout(r, 2000); }); server = null; }
class Joueur {
  constructor(name) {
    this.name = name; this.msgs = [];
    this.ws = new WebSocket(WS);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `auteur-${name}`, ua: 'test', system: { kind: 'computer', caps: ['pointer:mouse', 'text-input'] } })));
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.welcome = m; resolve(); } });
      this.ws.on('error', reject);
    });
  }
  async agir(o) { const i = this.msgs.length; this.ws.send(J(o)); await sleep(350); const r = this.msgs.slice(i); return { deny: r.find((m) => m.t === 'deny'), notify: r.filter((m) => m.t === 'notify').map((m) => m.text), maj: r.filter((m) => m.t === 'objUpdate').map((m) => m.obj), all: r }; }
  derniere(id) { return [...this.msgs].reverse().find((m) => m.t === 'objUpdate' && m.obj.id === id)?.obj; }
  close() { try { this.ws.close(); } catch { /* déjà fermé */ } }
}

try {
  section('1. Le domaine est chargé, les droits sont ceux du guide');
  await startServer(path.join(ROOT, 'docs/auteur/exemples/atelier-securite.xrm.json'));
  const s0 = await state();
  check(s0.domain?.id === 'atelier-securite' && s0.objects.length === 5, 'le serveur charge « atelier-securite » : 5 objets', J(s0.domain));
  const admin = new WebSocket(`ws://localhost:${HTTP}/ws?role=admin`); await new Promise((r, j) => { admin.on('open', r); admin.on('error', j); });
  const rec = await api('POST', '/api/rec/start', { name: 'guide-auteur' });
  const alex = new Joueur('Alex'), camille = new Joueur('Camille');
  await Promise.all([alex.ready, camille.ready]);
  admin.send(J({ t: 'a:grant', uid: camille.welcome.id, canEdit: true }));
  await sleep(400);
  const perm = camille.msgs.find((m) => m.t === 'perm');
  check(perm?.canEdit === true && J(perm.effectiveRoles) === J(['Participant', 'Editeur', 'Formateur']), 'le droit d’éditeur donné EN DIRECT : le message « perm » porte les rôles effectifs (Formateur), l’info-bulle de Camille propose tout de suite « Validé »', J(perm));
  check(J(alex.msgs.filter((m) => m.t === 'perm')) === '[]', 'Alex, lui, ne reçoit aucun message de droits', J(alex.msgs.filter((m) => m.t === 'perm')));
  check(J(alex.welcome.roles) === J(['Participant']) && alex.welcome.actions.length === 8 && !alex.welcome.actions.includes('addObject'), 'Alex : rôle Participant, 8 actions permises, pas d’ajout d’objet', J(alex.welcome.actions));
  // le droit d’éditeur est mémorisé : à la reconnexion, Camille le retrouve
  camille.close(); await sleep(300);
  const camille2 = new Joueur('Camille'); await camille2.ready;
  check(camille2.welcome.canEdit === true && camille2.welcome.actions === undefined && J(camille2.welcome.effectiveRoles) === J(['Participant', 'Editeur', 'Formateur']), 'Camille, à la reconnexion : droit d’éditeur gardé, rôle Formateur venu de l’affectation « editor », sans liste d’actions (tout permis)', J([camille2.welcome.canEdit, camille2.welcome.actions, camille2.welcome.effectiveRoles]));
  await api('POST', '/api/proc/start', { procedure: 'Controle' });
  await sleep(300);

  section('2. Comportements simples (chapitre 2)');
  let r = await alex.agir({ t: 'select', id: 'obj-4' });
  check(J(r.maj.find((o) => o.id === 'obj-4')?.p) === J([1, 1, -4]), 'porte : la sélection la déplace d’un mètre (de [0,1,-4] à [1,1,-4])', J(r.maj.map((o) => o.p)));
  await alex.agir({ t: 'deselect', id: 'obj-4' });
  r = await alex.agir({ t: 'select', id: 'obj-4' });
  check(J(r.maj.find((o) => o.id === 'obj-4')?.p) === J([0, 1, -4]), 'porte : la sélection suivante la ramène');
  await alex.agir({ t: 'deselect', id: 'obj-4' });
  for (let i = 0; i < 3; i++) { await alex.agir({ t: 'select', id: 'obj-2' }); await alex.agir({ t: 'deselect', id: 'obj-2' }); }
  let gants = (await state()).objects.filter((o) => o.classId === 'Gants');
  check(gants.length === 3, 'distributeur : trois paires de gants apparaissent', String(gants.length));
  r = await alex.agir({ t: 'select', id: 'obj-2' });
  check(r.notify.includes('Le distributeur est vide.') && (await state()).objects.filter((o) => o.classId === 'Gants').length === 3, 'distributeur : la quatrième pression annonce « vide » et ne crée rien', J(r.notify));
  await alex.agir({ t: 'deselect', id: 'obj-2' });
  const g = gants[0];
  await alex.agir({ t: 'select', id: g.id });
  await alex.agir({ t: 'deselect', id: g.id });
  check((await state()).objects.filter((o) => o.classId === 'Gants').length === 2, 'gants : les lâcher les fait disparaître (machine Jetable)');
  r = await alex.agir({ t: 'select', id: 'obj-0' });
  check(r.notify.some((t) => /goupille/.test(t)), 'extincteur : le rappel de consigne est envoyé à la prise', J(r.notify));

  section('3. Rôles et droits (chapitre 3)');
  r = await alex.agir({ t: 'setParam', id: 'obj-0', key: 'valide', value: true });
  check(r.deny?.reason === 'forbidden', 'un stagiaire ne peut pas cocher « Validé » (réservé au formateur)', J(r.deny));
  r = await alex.agir({ t: 'setParam', id: 'obj-0', key: 'verifie', value: true });
  check(!r.deny && r.maj.some((o) => o.id === 'obj-0'), 'il peut cocher « Vérifié »');
  const infoStagiaire = alex.welcome.domain?.classes?.Extincteur;
  const writable = (c, role) => (c?.properties ?? []).filter((p) => (p.writableBy ?? []).includes(role)).map((p) => p.name);
  check(J(writable(infoStagiaire, 'Participant')) === J(['verifie']) && writable(infoStagiaire, 'Formateur').includes('valide'), 'les propriétés réglables par rôle : Participant → « verifie » seulement ; Formateur → « valide »', J(infoStagiaire?.properties?.map((p) => [p.name, p.writableBy])));
  await camille2.agir({ t: 'select', id: 'obj-1' });
  await camille2.agir({ t: 'setParam', id: 'obj-1', key: 'verifie', value: true });
  r = await camille2.agir({ t: 'setParam', id: 'obj-1', key: 'valide', value: true });
  check(!r.deny && r.maj.some((o) => o.id === 'obj-1'), 'le formateur peut cocher « Validé »', J(r.deny));
  r = await alex.agir({ t: 'addObject', cls: 'Extincteur' });
  check(['forbidden', 'not-editor'].includes(r.deny?.reason), 'un stagiaire ne peut pas ajouter un objet (ni éditeur, ni action permise au rôle)', J(r.deny));

  section('4. Le voyant s’éteint seul ; la procédure est mesurée (chapitre 4)');
  r = await alex.agir({ t: 'select', id: 'obj-3' });
  check(alex.derniere('obj-3')?.values?.allumee === true && r.notify.some((t) => /Voyant allumé par Alex/.test(t)), 'voyant : allumé, avec le message « Voyant allumé par Alex. »', J(r.notify));
  await sleep(11000);
  check(alex.derniere('obj-3')?.values?.allumee === false, 'voyant : éteint tout seul après 10 secondes');
  await camille2.agir({ t: 'select', id: 'obj-3' });
  await sleep(500);
  await api('POST', '/api/rec/stop');
  const a = await api('GET', `/api/rec/${rec.id}/analysis`);
  const p = a.procedures?.procedures?.find((x) => x.id === 'Controle');
  check(p?.runs === 2 && p.success === 2, 'la procédure « Controle » : 2 exécutions, 2 réussies', J({ runs: p?.runs, success: p?.success }));
  const csv = await (await fetch(`${BASE}/api/rec/${rec.id}/procedures.csv`, { headers: HDR })).text();
  check(/Prendre > Verifier > Allumer/.test(csv) && csv.split('\n').filter((l) => l.startsWith('run-')).length === 2, 'procedures.csv : une ligne par exécution, ordre réel des étapes', csv.slice(0, 200));
  alex.close(); camille2.close(); admin.close();
  await stopServer();

  section('5. La règle d’or (chapitre 2) : sans règle « relâcher », la désélection est refusée');
  const m = JSON.parse(readFileSync(path.join(ROOT, 'docs/auteur/exemples/atelier-securite.xrm.json'), 'utf8')), sc = JSON.parse(readFileSync(path.join(ROOT, 'docs/auteur/exemples/atelier-securite.xrs.json'), 'utf8'));
  const c = m.machines.find((x) => x.id === 'Coulisse'); c.transitions = c.transitions.filter((t) => t.on !== 'user.deselect');
  m.id = sc.domain = 'atelier-sans-relache';
  writeFileSync(path.join(TMP, 'sans.xrm.json'), J(m)); writeFileSync(path.join(TMP, 'sans.xrs.json'), J(sc));
  rmSync(path.join(TMP, 'data'), { recursive: true, force: true });
  await startServer(path.join(TMP, 'sans.xrm.json'));
  const p2 = new Joueur('Pat'); await p2.ready;
  await p2.agir({ t: 'select', id: 'obj-4' });
  r = await p2.agir({ t: 'deselect', id: 'obj-4' });
  check(r.deny?.reason === 'not-selected', 'sans règle « user.deselect », le participant ne peut plus lâcher la porte (refus not-selected)', J(r.deny));
  p2.close();
} catch (e) {
  check(false, 'le test s’est exécuté jusqu’au bout', e.stack ?? String(e));
} finally {
  await stopServer();
  rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
