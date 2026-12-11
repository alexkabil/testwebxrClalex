// Hôte de domaine (lot 1) : charge, recharge ou retire un domaine PENDANT que le serveur tourne, sans couper les joueurs.
// Voir docs/14-rechargement-et-bibliotheque-de-domaines.md.
//
// Principe : TOUT CE QUI PEUT ÉCHOUER SE FAIT AVANT. Le nouveau domaine est chargé et validé (modèle, scène, générateurs exécutés, machines compilées),
// un monde « candidat » et de nouveaux moteurs sont construits À PART, la sauvegarde de l'ancien monde est écrite ; ensuite seulement vient l'étape qui
// modifie le serveur (arrêt des moteurs, remplacement du monde, installation des nouveaux moteurs), faite d'affectations. Un échec avant ce point ne
// change RIEN (le monde, les moteurs, les joueurs, l'enregistrement sont exactement ceux d'avant).
import fs from 'node:fs';
import path from 'node:path';
import { World } from './world.js';
import { Domain, DomainError, loadDomainFiles } from './domain.js';
import { BehaviorEngine } from './behavior.js';
import { ActivityEngine } from './activity.js';
import { AgentRuntime } from './agents.js';
import { boundedReader } from './domainlib.js';

export const BACKUP_ID = /^\d{8}-\d{6}-\d{3}(?:-\d+)?$/;
export const DEFAULT_KEEP_BACKUPS = 10;
const pad = (n, w = 2) => String(n).padStart(w, '0');

/**
 * Les moteurs d'un domaine (comportements, activités, agents), construits mais NON branchés : aucun effet sur le monde tant qu'ils ne sont pas installés.
 * `wireBehavior(engine)` : abonne le serveur au moteur de comportements (seulement s'il est actif). Sans domaine : aucun moteur. @throws {DomainError} machine active invalide
 */
export function createEngines({ world, domain, listActors, agentHost, wireBehavior = null }) {
  const out = { domain, behavior: null, views: null, activity: null, agents: null };
  if (!domain.active) return out;
  const engine = new BehaviorEngine({ world, domain });
  out.views = engine;                          // les vues du monde lisibles par les expressions (aussi pour les procédures, même sans machine active)
  if (engine.active) { out.behavior = engine; wireBehavior?.(engine); }   // branché avant la création des agents : même ordre d'abonnés qu'avant le lot 1
  const act = new ActivityEngine({ domain, world, views: engine, listActors });
  if (act.active) out.activity = act;
  if (domain.model.agents.length) {
    const rt = new AgentRuntime({ world, domain, views: engine, behavior: out.behavior, activity: out.activity, host: agentHost });
    if (rt.active) out.agents = rt;
  }
  return out;
}

/** Sauvegarde du monde courant dans `<dataDir>/backups/<horodatage>/` (world.json + meta.json), écrite à part puis renommée ; borne le nombre de sauvegardes. */
export function writeBackup({ dataDir, worldJson, meta, keep = DEFAULT_KEEP_BACKUPS, at = new Date(), protect = [] }) {
  const root = path.join(dataDir, 'backups');
  fs.mkdirSync(root, { recursive: true });
  const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}-${pad(at.getMilliseconds(), 3)}`;
  let id = stamp;
  for (let n = 2; fs.existsSync(path.join(root, id)); n++) id = `${stamp}-${n}`;
  const target = path.join(root, id), tmp = `${target}.tmp`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp);
  fs.writeFileSync(path.join(tmp, 'world.json'), JSON.stringify(worldJson));
  fs.writeFileSync(path.join(tmp, 'meta.json'), JSON.stringify({ version: 1, id, at: at.toISOString(), ...meta }, null, 2));
  fs.renameSync(tmp, target);
  pruneBackups(root, keep, protect);
  return { id, dir: target };
}

/** Ne garde que les `keep` sauvegardes les plus récentes (ne touche qu'aux dossiers dont le nom est un identifiant de sauvegarde). */
export function pruneBackups(root, keep = DEFAULT_KEEP_BACKUPS, protect = []) {
  let names;
  try { names = fs.readdirSync(root); } catch { return 0; }
  for (const n of names) if (n.endsWith('.tmp') && BACKUP_ID.test(n.slice(0, -4))) fs.rmSync(path.join(root, n), { recursive: true, force: true });   // écriture interrompue
  const ids = names.filter((n) => BACKUP_ID.test(n)).sort();
  const drop = ids.slice(0, Math.max(0, ids.length - Math.max(1, keep))).filter((id) => !protect.includes(id));   // `protect` : une sauvegarde qu'on est en train de restaurer ne disparaît pas avec la sauvegarde préalable
  for (const id of drop) fs.rmSync(path.join(root, id), { recursive: true, force: true });
  return drop.length;
}

export function listBackups(dataDir) {
  const root = path.join(dataDir, 'backups');
  let names;
  try { names = fs.readdirSync(root); } catch { return []; }
  return names.filter((n) => BACKUP_ID.test(n)).sort().reverse().map((id) => {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(root, id, 'meta.json'), 'utf8'));
      return { id, at: m.at, from: m.from?.id ?? null, to: m.to?.id ?? null, op: m.op ?? null, objects: m.objects ?? null };
    } catch { return { id, at: null, from: null, to: null, op: null, objects: null }; }
  });
}

export const MAX_BACKUP_BYTES = 32 * 1024 * 1024;
const REASON_STATUS = { 'invalid-request': 400, 'unknown-domain': 404, 'unknown-backup': 404, 'invalid-backup': 422, 'invalid-domain': 422, 'recording-active': 409, 'no-domain': 409, 'backup-failed': 500, internal: 500 };
export const statusOfResult = (r) => (r.ok ? 200 : REASON_STATUS[r.reason] ?? 400);

/**
 * @param {{
 *   world: import('./world.js').World, store: import('./store.js').Store, rec: import('./recorder.js').Recorder,
 *   library: import('./domainlib.js').DomainLibrary, dataDir: string,
 *   makeEngines: (domain: Domain) => object,         construit (sans brancher) les moteurs du domaine
 *   getEngines: () => {behavior, views, activity, agents},   les moteurs actuellement en service
 *   install: (engines: object) => void,              met les moteurs en service (variables, abonnements, minuteries logiques)
 *   announce: (info: object) => void,                prévient joueurs, administrateurs et moniteurs
 *   activate?: (engines: object) => void,            démarre ce qui doit l'être après l'annonce (agents de la scène, procédures à démarrage automatique)
 *   slog: Function, keepBackups?: number, now?: () => number,
 * }} ctx
 */
export function createDomainHost(ctx) {
  const { world, store, rec, library, dataDir, makeEngines, getEngines, install, announce, activate = () => {}, slog, keepBackups = DEFAULT_KEEP_BACKUPS, now = Date.now } = ctx;
  let loadedAt = now();

  const same = (a, b) => !!a && !!b && (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  /** L'entrée de bibliothèque d'où vient le domaine courant (comparaison du fichier du modèle), ou null (domaine du démarrage hors bibliothèque, ou aucun). */
  const entryOfCurrent = () => {
    const src = world.domain.source?.model;
    return src ? library.scan().find((e) => same(path.resolve(e.modelFile), path.resolve(src))) ?? null : null;
  };
  const shownSource = (domain) => {
    if (!domain.source) return null;
    const e = library.scan().find((x) => same(path.resolve(x.modelFile), path.resolve(domain.source.model)));
    return { model: e ? e.id : path.basename(domain.source.model), scene: path.basename(domain.source.scene) };
  };

  const refuse = (reason, message, extra = {}) => ({ ok: false, reason, message, ...extra });

  /** Le domaine courant, tel que l'administration et le monitoring l'affichent. */
  function status() {
    const d = world.domain, e = entryOfCurrent();
    return {
      id: d.id, name: d.name, active: d.active, libraryId: e?.id ?? null, source: shownSource(d), loadedAt,
      classes: d.classes.size, objects: world.objects.size, recording: rec.active, backups: listBackups(dataDir).length,
    };
  }

  /** Charge et valide le domaine demandé SANS rien modifier. @returns {{ok:true, domain:Domain, entry?:object}|{ok:false, ...}} */
  function resolveRequest(req) {
    if (req.op === 'none') return { ok: true, domain: Domain.legacy() };
    if (req.op === 'load' || req.op === 'validate') {
      const entry = library.resolve(req.id);
      if (!entry) return refuse('unknown-domain', `domaine inconnu : « ${String(req.id).slice(0, 60)} » (il n’est pas dans la bibliothèque)`);
      const r = library.load(entry);
      if (!r.ok) return refuse('invalid-domain', `domaine « ${entry.id} » invalide : ${describe(r.errors[0])}`, { errors: r.errors, id: entry.id });
      return { ok: true, domain: r.domain, entry };
    }
    // reload : le MÊME domaine, relu depuis ses fichiers (le développeur a modifié un fichier à la main)
    const cur = world.domain;
    if (!cur.active) return refuse('no-domain', 'aucun domaine n’est chargé : rien à recharger (choisissez un domaine dans la bibliothèque)');
    const entry = entryOfCurrent();
    if (entry) {
      const r = library.load(entry);
      if (!r.ok) return refuse('invalid-domain', `domaine « ${entry.id} » invalide : ${describe(r.errors[0])}`, { errors: r.errors, id: entry.id });
      return { ok: true, domain: r.domain, entry };
    }
    // domaine du démarrage (option DOMAIN=) hors bibliothèque : chemins connus du serveur, pas du réseau ; mêmes bornes de taille
    try {
      return { ok: true, domain: loadDomainFiles(cur.source.model, cur.source.scene, { read: boundedReader({}) }) };
    } catch (e) {
      const errors = e instanceof DomainError ? e.errors.map((x) => ({ ...x, file: x.file ? path.basename(x.file) : x.file })) : [{ file: path.basename(cur.source.model), msg: `erreur inattendue : ${e.message}` }];
      return refuse('invalid-domain', `domaine « ${cur.id} » invalide : ${describe(errors[0])}`, { errors, id: cur.id });
    }
  }
  /** Le domaine (par son identifiant de MODÈLE) tel qu'il existe maintenant dans la bibliothèque ; `hint` : l'identifiant de bibliothèque noté dans la sauvegarde (essayé d'abord). */
  function entryForDomainId(domainId, hint) {
    const entries = library.scan();
    const order = [...entries.filter((e) => e.id === hint), ...entries.filter((e) => e.id !== hint)];
    for (const e of order) { const rep = library.inspect(e); if (rep.ok && rep.domainId === domainId) return e; }
    return null;
  }

  /**
   * Restauration d'une SAUVEGARDE du monde (`backups/<id>/`) : le monde, les réglages et les droits d'éditeur de la sauvegarde, dans le domaine pour lequel elle a été écrite
   * (celui de son `world.json`) ; sans domaine noté : le monde d'origine. L'identifiant est celui d'un dossier de sauvegarde (jamais un chemin). Rien n'est modifié ici.
   * @returns {{ok:true, domain:Domain, worldJson:object, meta:object}|{ok:false, ...}}
   */
  function resolveRestore(req) {
    const id = req.id;
    if (typeof id !== 'string' || !BACKUP_ID.test(id)) return refuse('invalid-request', 'identifiant de sauvegarde attendu (ex. 20261211-101500-123), jamais un chemin');
    const dir = path.join(dataDir, 'backups', id);
    let worldJson, meta = {};
    try {
      const file = path.join(dir, 'world.json');
      const st = fs.statSync(file);
      if (!st.isFile() || st.size > MAX_BACKUP_BYTES) return refuse('invalid-backup', `la sauvegarde « ${id} » est illisible (fichier trop gros ou inattendu) : rien n’a été modifié`);
      worldJson = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      return e?.code === 'ENOENT' ? refuse('unknown-backup', `sauvegarde inconnue : « ${id} » (elle n’est pas dans le dossier backups/)`) : refuse('invalid-backup', `la sauvegarde « ${id} » est illisible (${e.message}) : rien n’a été modifié`);
    }
    if (!worldJson || typeof worldJson !== 'object' || !Array.isArray(worldJson.objects)) return refuse('invalid-backup', `la sauvegarde « ${id} » n’est pas un monde (liste d’objets absente) : rien n’a été modifié`);
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')) ?? {}; } catch { /* meta.json facultatif pour la restauration */ }
    const saved = typeof worldJson.domain === 'string' ? worldJson.domain : null;
    if (!saved) return { ok: true, domain: Domain.legacy(), worldJson, meta };   // une sauvegarde sans domaine : le monde d'origine
    if (world.domain.active && world.domain.id === saved) {                       // le domaine en service est déjà le bon : relu depuis ses fichiers, comme « recharger »
      const r = resolveRequest({ op: 'reload' });
      return r.ok ? { ok: true, domain: r.domain, worldJson, meta } : r;
    }
    const entry = entryForDomainId(saved, meta.from?.source?.model);
    if (!entry) return refuse('unknown-domain', `le domaine « ${saved} » de cette sauvegarde n’est plus dans la bibliothèque : ajoutez ses fichiers (.xrm.json et .xrs.json) à un dossier de domaines, puis réessayez. Rien n’a été modifié.`);
    const r = library.load(entry);
    if (!r.ok) return refuse('invalid-domain', `domaine « ${entry.id} » invalide : ${describe(r.errors[0])}`, { errors: r.errors, id: entry.id });
    return { ok: true, domain: r.domain, worldJson, meta };
  }
  const describe = (e) => `${e.file ? `${e.file} — ` : ''}${e.path ? `${e.path} : ` : ''}${e.msg}`;

  /** Mise en ordre de ce qui tourne : procédures terminées (raison « domain-changed »), agents retirés, sélections et survols libérés. Chaque étape est isolée. */
  function teardown(old) {
    const out = { runs: 0, agents: 0, released: 0 };
    const step = (what, fn) => { try { return fn(); } catch (e) { slog('error', 'domain', `arrêt (${what}) : ${e.stack || e}`); return undefined; } };
    out.runs = step('procédures', () => old.activity?.stop(null, 'domain-changed')) ?? 0;
    if (old.agents) for (const a of [...old.agents.agents.values()]) if (step(`agent ${a.id}`, () => old.agents.remove(a.id))) out.agents++;
    for (const o of world.objects.values()) {
      if (!o.sel) continue;
      rec.record({ e: 'deselect', uid: o.sel, obj: o.id, cause: 'domain-change' });
      o.sel = null; out.released++;
    }
    for (const u of world.users.values()) if (u.hover?.length) { rec.record({ e: 'hover', uid: u.id, ids: [] }); u.hover = []; }
    return out;
  }

  /**
   * Change de domaine. @param {{op:'load'|'reload'|'none'|'restore', id?:string, state?:'scene'|'keep', force?:boolean}} req
   *   op « restore » (id = identifiant d'une SAUVEGARDE) : remet le monde de cette sauvegarde, dans son domaine (voir resolveRestore) ; comme tout changement, il est
   *   TOUT OU RIEN et sauvegarde d'abord le monde courant (la restauration est donc elle-même réversible).
   *   state « scene » (défaut) : le monde repart de l'ÉTAT INITIAL du domaine (scène M0 + générateurs ; les 24 objets d'origine sans domaine) ;
   *   state « keep » : les objets et réglages actuels sont gardés et ramenés dans les classes du nouveau domaine (classe inconnue → Legacy).
   *   force : change même si un enregistrement est en cours (il reçoit alors un événement `domain.change`) ; sans force, c'est refusé.
   * @returns {{ok:true, ...}|{ok:false, reason:string, message:string, errors?:object[]}}
   */
  function change(req) {
    const t0 = performance.now();
    if (!['load', 'reload', 'none', 'restore'].includes(req?.op)) return refuse('invalid-request', 'op « load », « reload », « none » ou « restore » attendu');
    if (req.state !== undefined && !['scene', 'keep'].includes(req.state)) return refuse('invalid-request', 'state « scene » ou « keep » attendu');
    const restoring = req.op === 'restore';
    const state = restoring ? 'keep' : req.state ?? 'scene';   // une restauration remet les objets de la sauvegarde, jamais l'état initial

    // 1) charger et valider le nouveau domaine (rien n'est modifié)
    const r = restoring ? resolveRestore(req) : resolveRequest(req);
    if (!r.ok) return r;
    const domain = r.domain;

    // 2) enregistrement en cours : refus, sauf option explicite
    if (rec.active && !req.force) {
      return refuse('recording-active', `un enregistrement est en cours (« ${rec.status().name} ») : arrêtez-le, ou changez avec l’option « même pendant un enregistrement » (un événement domain.change y sera consigné)`);
    }

    // 3) monde candidat et nouveaux moteurs, construits À PART
    let candidate, engines;
    try {
      candidate = World.candidate(domain, restoring ? { keepFrom: { toJSON: () => r.worldJson } } : state === 'keep' ? { keepFrom: world } : {});
      engines = makeEngines(domain);
    } catch (e) {
      if (e instanceof DomainError) return refuse('invalid-domain', `domaine invalide : ${describe(e.errors[0])}`, { errors: e.errors.map((x) => ({ ...x, file: x.file ? path.basename(x.file) : x.file })) });
      slog('error', 'domain', `préparation : ${e.stack || e}`);
      return refuse('internal', `préparation impossible : ${e.message}`);
    }

    // 4) sauvegarde de l'ancien monde (jamais de perte silencieuse) : si elle échoue, on ne change rien
    const from = { id: world.domain.id, name: world.domain.name, source: shownSource(world.domain) };
    const to = { id: domain.id, name: domain.name, source: shownSource(domain) };
    const prevJson = JSON.parse(JSON.stringify(world.toJSON()));   // l'état EN MÉMOIRE (la sauvegarde différée du fichier peut être en retard)
    let backup;
    try {
      backup = writeBackup({ dataDir, worldJson: prevJson, keep: keepBackups, at: new Date(now()), meta: { op: req.op, state, from, to, objects: prevJson.objects.length, forced: !!req.force, ...(restoring ? { restoredFrom: req.id } : {}) }, protect: restoring ? [req.id] : [] });
    } catch (e) {
      slog('error', 'domain', `sauvegarde impossible : ${e.message}`);
      return refuse('backup-failed', `sauvegarde de l’ancien monde impossible (${e.message}) : rien n’a été modifié`);
    }

    // 5) le changement lui-même
    const old = getEngines();
    const oldDomain = world.domain;
    const wasRecording = rec.active;
    let stopped;
    try {
      stopped = teardown(old);
      world.adopt(candidate);
      install(engines);
      if (wasRecording) {
        rec.record({ e: 'domain.change', op: req.op, state, from: from.id, to: to.id, by: 'admin', backup: backup.id, objects: [...world.objects.values()].map((o) => ({ id: o.id, label: o.label })) });
        if (engines.activity) rec.addProcedures?.(engines.activity.definitions());
      }
      store.saveNow(world, ctx.onSaved);   // world.json porte désormais `domain: <nouvel id>` : cohérent avec ce qui tourne
      loadedAt = now();
      const info = { op: req.op, state, from, to, backup: backup.id, stopped, objects: world.objects.size, notes: world.notes.slice(0, 20), warnings: (domain.warnings ?? []).map((w) => ({ ...w, file: w.file ? path.basename(w.file) : w.file })) };
      announce(info);
      activate(engines);
      const ms = Math.round(performance.now() - t0);
      slog('info', 'domain', `Domaine changé : ${from.id ?? 'aucun'} → ${to.id ?? 'aucun'} (${req.op}, état « ${state} ») — ${world.objects.size} objets, ${stopped.runs} procédure(s) arrêtée(s), ${stopped.agents} agent(s) retiré(s), sauvegarde ${backup.id}, ${ms} ms`);
      return { ok: true, changed: true, op: req.op, state, from, to, backup: backup.id, objects: world.objects.size, stopped, notes: info.notes, warnings: info.warnings, forced: !!req.force && wasRecording, ms };
    } catch (e) {
      slog('error', 'domain', `changement de domaine interrompu : ${e.stack || e} — retour à l’ancien domaine`);
      const back = rollback(oldDomain, prevJson);
      return refuse('internal', `le changement a échoué (${e.message}) ; ${back ? 'l’ancien domaine a été remis en service' : 'RETOUR IMPOSSIBLE : redémarrez le serveur'} (sauvegarde ${backup.id})`, { rolledBack: back, backup: backup.id });
    }
  }

  /** Remet l'ancien domaine et l'ancien monde (échec inattendu APRÈS la validation : ne devrait pas arriver). @returns {boolean} réussi ? */
  function rollback(oldDomain, prevJson) {
    try {
      const cand = World.candidate(oldDomain, { keepFrom: { toJSON: () => prevJson } });
      const eng = makeEngines(oldDomain);
      const current = getEngines();
      try { current.activity?.stop(null, 'domain-changed'); } catch { /* sans importance */ }
      if (current.agents) for (const a of [...current.agents.agents.values()]) { try { current.agents.remove(a.id); } catch { /* sans importance */ } }
      world.adopt(cand);
      install(eng);
      store.saveNow(world, ctx.onSaved);
      announce({ op: 'rollback', state: 'keep', from: null, to: { id: oldDomain.id, name: oldDomain.name }, backup: null, stopped: { runs: 0, agents: 0, released: 0 }, objects: world.objects.size, notes: [], warnings: [] });
      activate(eng);
      return true;
    } catch (e) {
      slog('error', 'domain', `retour impossible : ${e.stack || e}`);
      return false;
    }
  }

  /** Valide un domaine de la bibliothèque comme `change` le ferait (chargement complet, monde candidat, moteurs), sans rien modifier. */
  function validate(id) {
    const entry = library.resolve(id);
    if (!entry) return refuse('unknown-domain', `domaine inconnu : « ${String(id).slice(0, 60)} » (il n’est pas dans la bibliothèque)`);
    const report = library.inspect(entry, { fresh: true });
    if (report.ok) {
      try {
        const r = library.load(entry);
        const cand = World.candidate(r.domain);
        makeEngines(r.domain);
        report.wouldCreate = cand.objects.size;
        if (cand.notes.length) report.notes = cand.notes.slice(0, 20);
      } catch (e) {
        report.ok = false;
        report.errors = e instanceof DomainError ? e.errors.map((x) => ({ ...x, file: x.file ? path.basename(x.file) : x.file })) : [{ file: entry.file, msg: `erreur inattendue : ${e.message}` }];
      }
    }
    return { ok: true, report };
  }

  /** Point d'entrée commun aux messages WebSocket (`a:domain`) et à l'API HTTP : { op: 'list' | 'validate' | 'load' | 'reload' | 'none' | 'restore' | 'backups', … }. */
  function handle(req) {
    const op = req?.op;
    if (op === 'list') return { ok: true, op, current: status(), library: library.list(), dirs: library.describeDirs(), backups: listBackups(dataDir), keepBackups };
    if (op === 'backups') return { ok: true, op, backups: listBackups(dataDir), keepBackups };
    if (op === 'validate') { const v = validate(req.id); return v.ok ? { ok: true, op, ...v } : { ...v, op }; }
    return { ...change(req ?? {}), op: typeof op === 'string' ? op.slice(0, 12) : 'invalid' };
  }

  return { status, change, validate, handle, backups: () => listBackups(dataDir) };
}
