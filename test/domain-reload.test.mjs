// Test UNITAIRE du rechargement à chaud (lot 1), sans réseau : lecteur borné et confiné, bibliothèque de domaines (identifiants, jamais de chemin libre),
// sauvegardes bornées, monde candidat / adoption, hôte de domaine avec les VRAIS moteurs (procédures terminées, agents retirés, sélections libérées),
// échec à la préparation (rien ne change), échec à la mise en service (retour à l'ancien domaine), enregistrement en cours, analyse.
// Usage : node test/domain-reload.test.mjs
import { mkdtempSync, rmSync, writeFileSync, readFileSync, copyFileSync, mkdirSync, readdirSync, existsSync, symlinkSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { World } from '../server/world.js';
import { Domain, DomainError } from '../server/domain.js';
import { DomainLibrary, boundedReader, MAX_DOMAIN_FILE_BYTES } from '../server/domainlib.js';
import { createEngines, createDomainHost, writeBackup, pruneBackups, listBackups, statusOfResult, BACKUP_ID } from '../server/domainhost.js';
import { parseRecording, analyze } from '../server/analysis.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-domreload-unit-'));
const J = (v) => JSON.stringify(v);

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const throwsWith = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

/* ------------------------------------------------------------------ jeu d'essai */
const DOMS = path.join(TMP, 'domains'); mkdirSync(DOMS);
for (const n of ['monde-initial', 'monde-agents', 'anneaux-genere']) for (const ext of ['xrm', 'xrs']) copyFileSync(path.join(ROOT, 'domains', `${n}.${ext}.json`), path.join(DOMS, `${n}.${ext}.json`));
const rj = (f) => JSON.parse(readFileSync(path.join(DOMS, f), 'utf8'));
const wj = (f, v) => writeFileSync(path.join(DOMS, f), JSON.stringify(v));

try {
  /* ============================================================================================ lecteur borné */
  section('1. Lecteur de fichiers borné et confiné');
  const f1 = path.join(TMP, 'a.json'); writeFileSync(f1, '{"a":1}');
  check(boundedReader({ root: TMP })(f1) === '{"a":1}', 'lit un fichier ordinaire dans le dossier');
  const big = path.join(TMP, 'big.json'); writeFileSync(big, 'x'.repeat(MAX_DOMAIN_FILE_BYTES + 1));
  check(throwsWith(() => boundedReader({ root: TMP })(big), /trop gros/), 'refuse un fichier de plus de 2 Mo (avant de le lire)');
  check(throwsWith(() => boundedReader({ root: TMP, maxBytes: 5 })(f1), /trop gros/), 'la borne est configurable');
  check(throwsWith(() => boundedReader({ root: TMP })(path.join(TMP, 'absent.json')), /ENOENT/), 'fichier absent : ENOENT');
  const sub = path.join(TMP, 'dossier'); mkdirSync(sub);
  check(throwsWith(() => boundedReader({ root: TMP })(sub), /pas un fichier ordinaire/), 'un dossier n’est pas un fichier');
  const outside = path.join(TMP, 'sub-root'); mkdirSync(outside);
  check(throwsWith(() => boundedReader({ root: outside })(f1), /sort du dossier/), 'un fichier hors du dossier de confinement est refusé (chemin réel comparé)');
  let linkOk = true;
  try { symlinkSync(f1, path.join(outside, 'lien.json'), 'file'); } catch { linkOk = false; console.log('  (lien symbolique impossible ici : contrôle ignoré)'); }
  if (linkOk) check(throwsWith(() => boundedReader({ root: outside })(path.join(outside, 'lien.json')), /sort du dossier/), 'un lien symbolique vers l’extérieur est refusé');
  check(boundedReader({})(f1) === '{"a":1}', 'sans confinement (domaine du démarrage) : lit, mais toujours borné');

  /* ============================================================================================ bibliothèque */
  section('2. Bibliothèque : lister, valider, résoudre par identifiant');
  const lib = new DomainLibrary({ dirs: [DOMS, path.join(TMP, 'inexistant')] });
  const list = lib.list();
  check(J(list.map((e) => e.id)) === J(['domains/anneaux-genere', 'domains/monde-agents', 'domains/monde-initial']), 'trois domaines, triés ; le dossier inexistant est ignoré', J(list.map((e) => e.id)));
  const mi = list.find((e) => e.id === 'domains/monde-initial');
  check(mi.ok && mi.classes === 9 && mi.objects === 24 && mi.domainId === 'monde-initial' && mi.scene.found && mi.errors.length === 0, 'rapport : valide, 9 classes, 24 objets, scène trouvée');
  check(lib.describeDirs().length === 2 && lib.describeDirs()[1].exists === false, 'describeDirs : un dossier configuré est signalé absent');
  check(lib.resolve('domains/monde-initial')?.modelFile === path.join(DOMS, 'monde-initial.xrm.json'), 'resolve(id) rend le fichier lu dans le dossier configuré');
  for (const bad of ['../domains/monde-initial', 'domains/../domains/monde-initial', 'domains\\monde-initial', path.join(DOMS, 'monde-initial.xrm.json'), '/etc/passwd', 'C:\\Windows\\win', 'domains/', '', 'domains/monde-initial/../monde-agents', null, undefined, 42, { id: 'domains/monde-initial' }, ['domains/monde-initial'], 'x'.repeat(500)]) {
    if (lib.resolve(bad) !== null) check(false, `resolve(${J(bad)?.slice(0, 40)}) doit être null`);
  }
  check(true, 'resolve refuse : « .. », antislash, chemin absolu, vide, non texte, trop long (aucun chemin construit depuis l’identifiant)');
  // seuls les fichiers « nom.xrm.json » ordinaires du dossier sont vus
  writeFileSync(path.join(DOMS, 'note.txt'), 'x'); writeFileSync(path.join(DOMS, 'x.xrm.json.bak'), '{}'); writeFileSync(path.join(DOMS, 'avec espace.xrm.json'), '{}'); mkdirSync(path.join(DOMS, 'dossier.xrm.json'));
  check(J(lib.scan().map((e) => e.id)) === J(list.map((e) => e.id)), 'fichiers étrangers, noms à espaces et dossiers ignorés');
  // deux dossiers : même nom de fichier → identifiants distincts, pas de collision
  const D2 = path.join(TMP, 'domains2'); mkdirSync(D2);
  copyFileSync(path.join(ROOT, 'domains', 'monde-initial.xrm.json'), path.join(D2, 'monde-initial.xrm.json')); copyFileSync(path.join(ROOT, 'domains', 'monde-initial.xrs.json'), path.join(D2, 'monde-initial.xrs.json'));
  const lib2 = new DomainLibrary({ dirs: [DOMS, D2] });
  check(lib2.scan().filter((e) => e.file === 'monde-initial.xrm.json').map((e) => e.id).join() === 'domains/monde-initial,domains2/monde-initial', 'même nom dans deux dossiers : « domains/… » et « domains2/… »');
  const lib3 = new DomainLibrary({ dirs: [path.join(TMP, 'a', 'domains'), path.join(TMP, 'b', 'domains')] });
  check(J(lib3.dirs.map((d) => d.label)) === J(['domains', 'domains-2']), 'deux dossiers de même nom : étiquettes uniques (domains, domains-2)');

  // validation visible : erreur, scène absente, énorme
  { const m = rj('monde-initial.xrm.json'); m.id = 'casse'; m.classes[2].extends = 'Nope'; wj('casse.xrm.json', m); const s = rj('monde-initial.xrs.json'); s.domain = 'casse'; wj('casse.xrs.json', s); }
  { const m = rj('monde-initial.xrm.json'); m.id = 'sans-scene'; wj('sans-scene.xrm.json', m); }
  writeFileSync(path.join(DOMS, 'enorme.xrm.json'), ' '.repeat(MAX_DOMAIN_FILE_BYTES + 10)); writeFileSync(path.join(DOMS, 'enorme.xrs.json'), '{}');
  const l2 = lib.list(), by = Object.fromEntries(l2.map((e) => [e.id, e]));
  check(!by['domains/casse'].ok && by['domains/casse'].errors[0].file === 'domains/casse.xrm.json' && by['domains/casse'].errors[0].path === 'classes[2].extends', 'erreur : fichier « dossier/fichier », chemin JSON, cause');
  check(!by['domains/sans-scene'].ok && by['domains/sans-scene'].scene.found === false, 'scène absente : signalée');
  check(!by['domains/enorme'].ok && /trop gros/.test(by['domains/enorme'].errors[0].msg), 'fichier énorme : signalé sans être lu');
  check(by['domains/monde-initial'].ok, 'les valides le restent');
  // le cache suit les modifications de fichier
  const before = lib.inspect(lib.resolve('domains/monde-initial'));
  check(lib.inspect(lib.resolve('domains/monde-initial')) === before, 'rapport en cache tant que les fichiers ne changent pas');
  { const m = rj('monde-initial.xrm.json'); m.classes.push({ id: 'Capteur', name: 'Capteur', extends: 'Interactable' }); wj('monde-initial.xrm.json', m); const t = new Date(Date.now() + 5000); utimesSync(path.join(DOMS, 'monde-initial.xrm.json'), t, t); }
  check(lib.inspect(lib.resolve('domains/monde-initial')).classes === 10, 'une modification à la main est vue (10 classes)');
  copyFileSync(path.join(ROOT, 'domains', 'monde-initial.xrm.json'), path.join(DOMS, 'monde-initial.xrm.json'));
  check(lib.inspect(lib.resolve('domains/monde-initial'), { fresh: true }).classes === 9, 'fresh: revalide');
  const ld = lib.load(lib.resolve('domains/monde-agents'));
  check(ld.ok && ld.domain instanceof Domain && ld.domain.id === 'monde-agents', 'load() rend un Domain prêt (sans rien changer ailleurs)');
  const lb = lib.load(lib.resolve('domains/casse'));
  check(!lb.ok && lb.errors.length >= 1, 'load() d’un domaine cassé : erreurs, pas d’exception');

  /* ============================================================================================ sauvegardes */
  section('3. Sauvegardes : écriture, bornage, liste');
  const BD = path.join(TMP, 'data-bk');
  const ids = [];
  for (let i = 0; i < 7; i++) ids.push(writeBackup({ dataDir: BD, worldJson: { version: 1, objects: [{ id: `obj-${i}` }] }, meta: { op: 'load', from: { id: 'a' }, to: { id: 'b' }, objects: 1 }, keep: 3, at: new Date(2026, 11, 10, 10, 0, 0, i) }).id);
  const left = readdirSync(path.join(BD, 'backups'));
  check(left.length === 3 && J(left) === J(ids.slice(-3)), '7 sauvegardes, 3 gardées (les plus récentes)', J(left));
  check(left.every((n) => BACKUP_ID.test(n) && existsSync(path.join(BD, 'backups', n, 'world.json')) && existsSync(path.join(BD, 'backups', n, 'meta.json'))), 'identifiants à horodatage, world.json + meta.json');
  check(JSON.parse(readFileSync(path.join(BD, 'backups', ids[6], 'world.json'), 'utf8')).objects[0].id === 'obj-6', 'le contenu sauvegardé est celui fourni');
  const same = writeBackup({ dataDir: BD, worldJson: {}, meta: {}, keep: 10, at: new Date(2026, 11, 10, 10, 0, 0, 6) });
  check(same.id === `${ids[6]}-2`, 'deux sauvegardes à la même milliseconde : suffixe -2, aucune écrasée', same.id);
  mkdirSync(path.join(BD, 'backups', 'important')); mkdirSync(path.join(BD, 'backups', '20260101-000000-000.tmp'));
  pruneBackups(path.join(BD, 'backups'), 1);
  check(existsSync(path.join(BD, 'backups', 'important')) && !existsSync(path.join(BD, 'backups', '20260101-000000-000.tmp')), 'l’élagage ne touche qu’aux dossiers de sauvegarde (le reste est intact) et nettoie les écritures interrompues');
  check(readdirSync(path.join(BD, 'backups')).filter((n) => BACKUP_ID.test(n)).length === 1, 'au moins une sauvegarde reste toujours (keep ≥ 1)');
  writeBackup({ dataDir: BD, worldJson: {}, meta: { op: 'load', from: { id: 'a' }, to: { id: 'b' }, objects: 1 }, keep: 1, at: new Date(2026, 11, 10, 11, 0, 0, 0) });
  const lbk = listBackups(BD);
  check(lbk.length === 1 && lbk[0].from === 'a' && lbk[0].to === 'b' && lbk[0].op === 'load' && lbk[0].objects === 1, 'listBackups : id, de → vers, op, objets');
  check(J(listBackups(path.join(TMP, 'rien'))) === '[]', 'pas de dossier : liste vide');

  /* ============================================================================================ monde candidat */
  section('4. Monde candidat et adoption (World.candidate / adopt)');
  const dA = lib.load(lib.resolve('domains/monde-initial')).domain, dB = lib.load(lib.resolve('domains/anneaux-genere')).domain;
  const w = new World({ domain: dA });
  w.users.set('u1', { id: 'u1', name: 'X', hover: ['obj-3'], conn: {} });
  w.objects.get('obj-1').sel = 'u1';
  w.editors.add('abcdef012345');
  const snapW = J(w.toJSON());
  const cand = World.candidate(dB);
  check(J(w.toJSON()) === snapW && w.domain === dA, 'construire un candidat ne modifie pas le monde');
  check(cand.domain === dB && cand.objects.size === 24 && cand.objects.get('obj-0').classId === 'Balise', 'le candidat est le monde initial du nouveau domaine');
  w.nextObj = 90;
  w.adopt(cand);
  check(w.domain === dB && w.objects === cand.objects && w.objects.get('obj-0').classId === 'Balise', 'adopt : domaine et objets remplacés');
  check(w.nextObj === 90, 'le compteur d’identifiants ne redescend jamais (90 gardé)');
  check(w.users.has('u1') && w.users.get('u1').hover.length === 0 && w.editors.has('abcdef012345'), 'les joueurs et droits d’éditeur restent ; les survols sont effacés');
  check([...w.objects.values()].every((o) => o.sel === null), 'aucune sélection dans le nouveau monde');
  const legacyCand = World.candidate(Domain.legacy());
  check(legacyCand.objects.size === 24 && [...legacyCand.objects.values()].every((o) => !o.classId) && legacyCand.settings.floorRadius === new World().settings.floorRadius, 'candidat « sans domaine » : les 24 objets d’origine, réglages par défaut');
  const w2 = new World({ domain: dA });
  w2.addObject({ classId: 'Cube', p: [1, 1, 1], label: 'Mon cube' });
  w2.setSettings({ floorRadius: 30 });
  const keep = World.candidate(dB, { keepFrom: w2 });
  check(keep.objects.size === 25 && [...keep.objects.values()].find((o) => o.label === 'Mon cube').classId === undefined && keep.notes.length >= 1 && keep.settings.floorRadius === 30, 'keepFrom : objets et réglages gardés, classe inconnue → Legacy, remarque rendue');
  check(w2.domain === dA && w2.objects.size === 25, 'le monde d’origine de keepFrom n’est pas touché');

  /* ============================================================================================ hôte */
  section('5. Hôte de domaine avec les vrais moteurs');
  const harness = ({ dataDir = path.join(TMP, `d-${Math.random().toString(36).slice(2)}`), recActive = false, install: installHook = null, keepBackups = 3 } = {}) => {
    const world = new World({ domain: Domain.legacy() });
    const rec = { active: recActive, events: [], procs: [], record(e) { this.events.push(e); }, status: () => ({ name: 'essai' }), addProcedures(d) { this.procs.push(d); } };
    const log = [];
    const slog = (lvl, cat, msg) => log.push(`${lvl} ${cat} ${msg}`);
    const leaves = [];
    const agentHost = { join(user) { return world.addAgent(user); }, act() {}, leave(a) { leaves.push(a.id); world.removeUser(a.id); }, send() {}, record() {}, log() {} };
    const wired = [];
    const state = { engines: { domain: world.domain, behavior: null, views: null, activity: null, agents: null }, installed: 0, announced: [], activated: 0, saved: 0 };
    const store = { saveNow() { state.saved++; } };
    const makeEngines = (d) => createEngines({ world, domain: d, listActors: () => [...world.users.keys()].map((id) => world.actorOf(id)), agentHost, wireBehavior: (b) => wired.push(b) });
    const library = new DomainLibrary({ dirs: [DOMS] });
    const host = createDomainHost({
      world, store, rec, library, dataDir, slog, keepBackups,
      makeEngines, getEngines: () => state.engines,
      install: (e) => { if (installHook) installHook(e, state); state.engines = e; state.installed++; world.hooks.objectChanged = null; },
      announce: (info) => state.announced.push(info),
      activate: (e) => { state.activated++; if (e.agents) e.agents.startScene(); },
    });
    return { world, rec, host, state, log, leaves, wired, dataDir, library, makeEngines };
  };
  const user = (world, name = 'Alice') => world.addUser({ name, token: `t-${name}`, conn: {}, device: 'desktop', mode: 'desktop' });

  // 5a. sans domaine → A (monde-agents : machines, procédure, agents)
  {
    const H = harness();
    const u = user(H.world);
    const r = H.host.change({ op: 'load', id: 'domains/monde-agents' });
    check(r.ok && r.changed && r.to.id === 'monde-agents' && r.from.id === null && r.objects === 24 && r.state === 'scene', 'sans domaine → monde-agents : accepté', J(r).slice(0, 200));
    check(H.world.domain.id === 'monde-agents' && H.world.objects.get('obj-0').classId === 'Cube', 'le monde porte le nouveau domaine et ses objets');
    check(H.state.engines.behavior && H.state.engines.activity && H.state.engines.agents && H.state.installed === 1 && H.state.announced.length === 1 && H.state.activated === 1 && H.state.saved === 1, 'moteurs créés et installés, annonce faite, activation, world.json réécrit (une fois)');
    check(H.wired.length >= 1 && H.wired[0] === H.state.engines.behavior, 'le moteur de comportements est branché (wireBehavior) avant la création des agents');
    check(H.state.engines.agents.count === 1 && [...H.world.users.values()].some((x) => x.actorKind === 'agent'), 'l’agent de la scène est entré (activate)');
    check(H.world.users.has(u.id), 'le joueur humain est resté');
    check(listBackups(H.dataDir).length === 1 && listBackups(H.dataDir)[0].from === null && listBackups(H.dataDir)[0].to === 'monde-agents', 'une sauvegarde (de aucun vers monde-agents)');
    // 5b. procédure en cours + sélection + agent → B : tout est arrêté
    const eng = H.state.engines;
    const start = eng.activity.start('TrouverLesCibles', { actors: [H.world.actorOf(u.id)] });
    const ends = []; eng.activity.onEmit((o) => { if (o.rec?.e === 'procedure.end') ends.push(o.rec); });
    check(start.ok && eng.activity.runs.size >= 1, 'une procédure est en cours pour le joueur');
    H.world.objects.get('obj-2').sel = u.id; H.world.users.get(u.id).hover = ['obj-2'];
    const agentId = [...H.world.users.values()].find((x) => x.actorKind === 'agent').id;
    const rb = H.host.change({ op: 'load', id: 'domains/anneaux-genere' });
    check(rb.ok && rb.stopped.runs >= 1 && rb.stopped.agents === 1 && rb.stopped.released === 1, 'monde-agents → anneaux-genere : 1+ procédure arrêtée, 1 agent retiré, 1 sélection libérée', J(rb.stopped));
    check(ends.length >= 1 && ends.every((e) => e.status === 'domain-changed'), 'les procédures se terminent avec la raison « domain-changed »', J(ends.map((e) => e.status)));
    check(eng.activity.runs.size === 0 && eng.agents.count === 0 && H.leaves.includes(agentId), 'l’ancien moteur d’activités n’a plus d’exécution ; l’agent est parti par la porte des joueurs (leave)');
    check(H.state.engines !== eng && H.state.engines.agents === null && H.state.engines.activity !== null, 'de nouveaux moteurs sont en service (B n’a pas d’agent)');
    check(H.world.users.get(u.id).hover.length === 0 && [...H.world.objects.values()].every((o) => !o.sel), 'survol effacé, aucune sélection');
    // 5c. B → sans domaine
    const rn = H.host.change({ op: 'none' });
    check(rn.ok && rn.to.id === null && H.world.domain.active === false && H.world.objects.size === 24 && H.state.engines.behavior === null && H.state.engines.activity === null && H.state.engines.agents === null, 'retour sans domaine : monde d’origine, aucun moteur');
    check(listBackups(H.dataDir).length === 3, 'trois sauvegardes (bornées à 3)');
    for (let i = 0; i < 3; i++) H.host.change({ op: 'load', id: 'domains/monde-initial' });
    check(listBackups(H.dataDir).length === 3, 'après d’autres changements : toujours 3 (bornée)');
    check(H.log.some((l) => l.startsWith('info domain Domaine changé')), 'chaque changement est journalisé');
  }

  // 5d. changements INVALIDES : rien ne change
  {
    const H = harness();
    user(H.world);
    H.host.change({ op: 'load', id: 'domains/monde-agents' });
    const snap = () => J({ w: H.world.toJSON(), d: H.world.domain.id, e: H.state.engines.agents?.count, installed: H.state.installed, ann: H.state.announced.length, users: [...H.world.users.keys()], bk: listBackups(H.dataDir).length, saved: H.state.saved, rec: H.rec.events.length });
    const before = snap();
    const cases = [
      [{ op: 'load', id: 'domains/casse' }, 'invalid-domain'], [{ op: 'load', id: 'domains/sans-scene' }, 'invalid-domain'], [{ op: 'load', id: 'domains/enorme' }, 'invalid-domain'],
      [{ op: 'load', id: 'domains/absent' }, 'unknown-domain'], [{ op: 'load', id: '../domains/monde-initial' }, 'unknown-domain'], [{ op: 'load', id: path.join(DOMS, 'monde-initial.xrm.json') }, 'unknown-domain'],
      [{ op: 'load' }, 'unknown-domain'], [{ op: 'load', id: 7 }, 'unknown-domain'], [{ op: 'detruire' }, 'invalid-request'], [{ op: 'load', id: 'domains/monde-initial', state: 'x' }, 'invalid-request'], [undefined, 'invalid-request'],
    ];
    for (const [req, reason] of cases) {
      const r = H.host.change(req);
      if (r.ok !== false || r.reason !== reason || typeof r.message !== 'string') check(false, `${J(req)?.slice(0, 60)} → ${reason}`, J(r));
    }
    check(true, `${cases.length} demandes invalides : refusées avec la bonne raison et un message`);
    check(snap() === before, 'monde, moteurs, joueurs, sauvegardes, world.json, enregistrement : strictement inchangés');
    check(statusOfResult({ ok: true }) === 200 && statusOfResult({ ok: false, reason: 'unknown-domain' }) === 404 && statusOfResult({ ok: false, reason: 'invalid-domain' }) === 422 && statusOfResult({ ok: false, reason: 'recording-active' }) === 409 && statusOfResult({ ok: false, reason: 'invalid-request' }) === 400, 'correspondance raison → statut HTTP');
    const r = H.host.change({ op: 'load', id: 'domains/casse' });
    check(r.errors[0].path === 'classes[2].extends' && r.errors[0].file === 'domains/casse.xrm.json' && /domaines?\/casse|casse/.test(r.message), 'l’erreur rendue porte fichier, chemin JSON et cause', J(r.errors[0]));
    // reload sans domaine
    const H2 = harness();
    const rn = H2.host.change({ op: 'reload' });
    check(rn.ok === false && rn.reason === 'no-domain', 'reload sans domaine : refusé (no-domain)');
    // sauvegarde impossible : le « dossier de données » est un fichier
    const fileAsDir = path.join(TMP, 'pas-un-dossier'); writeFileSync(fileAsDir, 'x');
    const H3 = harness({ dataDir: fileAsDir });
    const b = H3.host.change({ op: 'load', id: 'domains/monde-agents' });
    check(b.ok === false && b.reason === 'backup-failed' && H3.world.domain.active === false && H3.state.installed === 0 && H3.world.objects.size === 24, 'sauvegarde impossible : refus (backup-failed), rien n’a changé');
  }

  // 5e. échec inattendu à la mise en service : retour à l'ancien domaine
  {
    let fail = true;
    const H = harness({ install: (e, state) => { if (fail && e.domain.id === 'anneaux-genere') { fail = false; throw new Error('panne simulée'); } } });
    user(H.world);
    H.host.change({ op: 'load', id: 'domains/monde-agents' });
    H.world.addObject({ classId: 'Cube', p: [1, 1, 1], label: 'Édité' });
    const objsBefore = J([...H.world.objects.values()].map(({ sel, ...o }) => o));
    const r = H.host.change({ op: 'load', id: 'domains/anneaux-genere' });
    check(r.ok === false && r.reason === 'internal' && r.rolledBack === true && /panne simulée/.test(r.message) && r.backup, 'panne à la mise en service : refus (internal), retour à l’ancien domaine annoncé, sauvegarde citée', J(r).slice(0, 200));
    check(H.world.domain.id === 'monde-agents' && H.state.engines.domain.id === 'monde-agents' && H.state.engines.agents?.count === 1, 'l’ancien domaine est de nouveau en service, avec ses moteurs et son agent');
    check(J([...H.world.objects.values()].map(({ sel, ...o }) => o)) === objsBefore, 'le monde édité est retrouvé objet pour objet (y compris « Édité »)');
    check(H.log.some((l) => l.startsWith('error domain changement de domaine interrompu')), 'l’incident est journalisé');
    check(H.host.change({ op: 'load', id: 'domains/anneaux-genere' }).ok, 'et un nouvel essai réussit');
  }

  // 5f. enregistrement en cours
  {
    const H = harness({ recActive: true });
    user(H.world);
    const r = H.host.change({ op: 'load', id: 'domains/monde-agents' });
    check(r.ok === false && r.reason === 'recording-active' && H.world.domain.active === false && H.state.installed === 0 && listBackups(H.dataDir).length === 0 && H.rec.events.length === 0, 'enregistrement en cours : refus par défaut, rien n’a changé ni été écrit');
    const f = H.host.change({ op: 'load', id: 'domains/monde-agents', force: true });
    check(f.ok && f.forced === true && H.world.domain.id === 'monde-agents', 'avec force : accepté');
    const dc = H.rec.events.find((e) => e.e === 'domain.change');
    check(dc && dc.from === null && dc.to === 'monde-agents' && dc.objects.length === 24 && dc.backup === f.backup, 'événement domain.change (de, vers, objets, sauvegarde)');
    check(H.rec.procs.length === 1 && H.rec.procs[0].some((p) => p.id === 'TrouverLesCibles'), 'les procédures du nouveau domaine sont ajoutées à l’en-tête de l’enregistrement');
    H.world.objects.get('obj-1').sel = [...H.world.users.keys()][0];
    H.host.change({ op: 'none', force: true });
    check(H.rec.events.some((e) => e.e === 'deselect' && e.cause === 'domain-change' && e.obj === 'obj-1'), 'la sélection ouverte est close dans l’enregistrement (deselect, cause domain-change)');
  }

  // 5g. validate, status, handle, reload après modification
  {
    const H = harness();
    const v = H.host.validate('domains/anneaux-genere');
    check(v.ok && v.report.ok && v.report.wouldCreate === 24 && H.world.domain.active === false && H.state.installed === 0, 'validate : rapport complet (24 objets créés), rien n’est changé');
    const vb = H.host.validate('domains/casse');
    check(vb.ok && vb.report.ok === false && vb.report.errors.length >= 1, 'validate d’un domaine cassé : rapport avec erreurs');
    check(H.host.validate('../x').reason === 'unknown-domain', 'validate d’un identifiant inconnu : unknown-domain');
    check(H.host.status().active === false && H.host.status().libraryId === null, 'status : aucun domaine');
    H.host.change({ op: 'load', id: 'domains/monde-initial' });
    const st = H.host.status();
    check(st.id === 'monde-initial' && st.libraryId === 'domains/monde-initial' && st.source.model === 'domains/monde-initial' && st.classes === 9 && st.objects === 24 && st.recording === false, 'status : domaine courant, identifiant de bibliothèque, source', J(st));
    const h = H.host.handle({ op: 'list' });
    check(h.ok && h.current.id === 'monde-initial' && h.library.length >= 6 && h.dirs.length === 1 && Array.isArray(h.backups) && h.keepBackups === 3, 'handle(list) : courant, bibliothèque, dossiers, sauvegardes');
    check(H.host.handle({ op: 'validate', id: 'domains/monde-agents' }).report.ok, 'handle(validate)');
    check(H.host.handle({ op: 'blabla' }).reason === 'invalid-request' && H.host.handle({ op: 'blabla' }).op === 'blabla', 'handle : op inconnue refusée');
    // reload après modification à la main
    { const m = rj('monde-initial.xrm.json'); m.classes.push({ id: 'Capteur', name: 'Capteur', extends: 'Interactable' }); wj('monde-initial.xrm.json', m); }
    const rr = H.host.change({ op: 'reload' });
    check(rr.ok && H.world.domain.classes.has('Capteur') && H.state.engines.domain === H.world.domain, 'reload : la nouvelle classe est prise en compte, les moteurs suivent');
    { const m = rj('monde-initial.xrm.json'); m.classes.find((c) => c.id === 'Capteur').extends = 'Fantome'; wj('monde-initial.xrm.json', m); }
    const keepJson = J(H.world.toJSON());
    const rb = H.host.change({ op: 'reload' });
    check(rb.ok === false && rb.reason === 'invalid-domain' && /Fantome/.test(rb.errors[0].msg) && J(H.world.toJSON()) === keepJson, 'reload d’un fichier devenu invalide : refusé, monde inchangé');
    copyFileSync(path.join(ROOT, 'domains', 'monde-initial.xrm.json'), path.join(DOMS, 'monde-initial.xrm.json'));
    // état « keep »
    H.world.addObject({ classId: 'Cube', p: [0, 1, 2], label: 'Gardé' });
    const rk = H.host.change({ op: 'load', id: 'domains/anneaux-genere', state: 'keep' });
    check(rk.ok && rk.state === 'keep' && rk.objects === 25 && [...H.world.objects.values()].some((o) => o.label === 'Gardé') && rk.notes.length >= 1, 'état « keep » : les 25 objets sont gardés, remarques rendues');
  }

  /* ============================================================================================ moteurs */
  section('6. createEngines');
  {
    const world = new World({ domain: Domain.legacy() });
    const none = createEngines({ world, domain: world.domain, listActors: () => [], agentHost: {} });
    check(none.behavior === null && none.views === null && none.activity === null && none.agents === null, 'sans domaine : aucun moteur (comportement d’avant)');
    const dom = lib.load(lib.resolve('domains/anneaux-genere')).domain;
    const e = createEngines({ world, domain: dom, listActors: () => [], agentHost: {} });
    check(e.behavior && e.views === e.behavior && e.activity && e.agents === null, 'anneaux-genere : comportements + procédure, pas d’agent');
    const order = [];
    createEngines({ world, domain: lib.load(lib.resolve('domains/monde-agents')).domain, listActors: () => [], agentHost: {}, wireBehavior: () => order.push('wire') });
    check(order.length === 1, 'wireBehavior appelé une fois');
    check(throwsWith(() => createEngines({ world, domain: { active: true, source: null, model: { machines: [{ id: 'M', status: 'active', initial: 'a', states: [{ name: 'a', onEnter: [{ kind: 'zzz' }], onExit: [] }], transitions: [] }], agents: [], organisation: { procedures: [] } } }, listActors: () => [], agentHost: {} }), /zzz|action|Erreur de modèle/), 'une machine active invalide est refusée à la construction (DomainError)');
  }

  /* ============================================================================================ analyse */
  section('7. Enregistrement et analyse : changement de domaine pendant la session');
  {
    const base = [
      { type: 'meta', v: 1, id: 'rec-20261210-100000-x', name: 'x', startedAt: 1000 },
      { type: 'objects', ts: 1000, objects: [{ id: 'obj-0', label: 'Ancien' }] },
      { type: 'procedures', ts: 1000, procedures: [{ id: 'P1', mode: 'individual', entry: 'a', steps: [{ id: 'a', role: 'Participant', action: 'user.select', next: [] }] }] },
      { ts: 1100, e: 'join', uid: 'u1', name: 'Alice', color: '#fff', device: 'desktop', existing: true },
      { ts: 1200, e: 'select', uid: 'u1', obj: 'obj-0' },
      { ts: 3000, e: 'deselect', uid: 'u1', obj: 'obj-0', cause: 'domain-change' },
      { ts: 3000, e: 'procedure.end', runId: 'run-1', procedureId: 'P1', status: 'domain-changed', actors: [{ kind: 'human', id: 'u1' }], durationMs: 1000, steps: 0, detours: 0 },
      { ts: 3000, e: 'domain.change', op: 'load', state: 'scene', from: 'A', to: 'B', objects: [{ id: 'obj-0', label: 'Nouveau' }, { id: 'obj-1', label: 'Autre' }] },
      { type: 'procedures', ts: 3000, procedures: [{ id: 'P2', mode: 'shared', entry: 'x', steps: [{ id: 'x', role: 'Participant', action: 'user.select', next: [] }] }] },
      { ts: 3500, e: 'select', uid: 'u1', obj: 'obj-1' },
      { ts: 4000, e: 'deselect', uid: 'u1', obj: 'obj-1' },
      { type: 'end', ts: 5000, reason: 'stop' },
    ].map(J).join('\n');
    const rec = parseRecording(base);
    check(rec.procedures.map((p) => p.id).sort().join() === 'P1,P2', 'parseRecording fusionne les en-têtes de procédures (P1 puis P2 ajouté au changement de domaine)');
    const a = analyze(rec);
    check(J(a.domainChanges) === J([{ ts: 3000, op: 'load', from: 'A', to: 'B' }]), 'analyze : domainChanges', J(a.domainChanges));
    check(a.objects.some((o) => o.label === 'Autre') && !a.objects.some((o) => o.label === 'obj-1'), 'les libellés du nouveau monde (événement domain.change) sont connus de l’analyse', J(a.objects.map((o) => o.label)));
    check(a.users[0].selection.count === 2 && a.procedures.runs[0].status === 'domain-changed' && a.procedures.runs[0].success === false, 'sélections comptées, procédure interrompue marquée « domain-changed » (non réussie)');
    const noChange = analyze(parseRecording(base.split('\n').filter((l) => !l.includes('domain.change')).join('\n')));
    check(!('domainChanges' in noChange), 'sans changement de domaine : aucun champ en plus dans l’analyse (comportement d’avant)');
  }
} catch (e) {
  failures++;
  console.log(` FAIL  exception : ${e.stack || e}`);
} finally {
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* ignoré */ }
}

console.log(`\n${failures ? `ÉCHEC : ${failures} vérification(s) sur ${total}` : `Tout est OK : ${total} vérifications`}`);
process.exit(failures ? 1 : 0);
