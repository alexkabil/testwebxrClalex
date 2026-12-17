// Administration de la scène : messages WebSocket (rôle « admin ») et API HTTP (import de modèles, export/import de scène).
// Ce module ne connaît NI les sockets NI le serveur HTTP : index.js lui injecte ce dont il a besoin (`ctx`).
import { validateGlsl } from '../public/js/shared.js';
import { validateGlb, MAX_MODEL_BYTES } from './store.js';
import { MAX_OBJECTS, ADMIN_ACTOR, META_ADMIN_ACTOR } from './world.js';
import { validateTestRequest } from './testsession.js';
import { instanceToObject } from '../public/js/metamodel.js';
import { runGenerator, seedFor } from './generators.js';
import { statusOfResult } from './domainhost.js';

const MAX_SCENE_BYTES = 60 * 1024 * 1024;

/** Message d'administration → action contrôlée par `Role.allowedActions` (lot 2). Un message absent de cette table n'est pas contrôlé (il est rejeté plus bas : message inconnu). */
const ADMIN_ACTION_OF = {
  'a:add': 'a:add', 'a:set': 'a:set', 'a:remove': 'a:remove', 'a:duplicate': 'a:duplicate', 'a:settings': 'a:settings', 'a:grant': 'a:grant', 'a:reset': 'a:reset',
  'a:modelDelete': 'a:model', 'a:procedure': 'a:procedure', 'a:agent': 'a:agent', 'a:generate': 'a:generate', 'a:domain': 'a:domain',
};

/** Lit le corps d'une requête avec une limite stricte (la connexion est coupée au-delà). */
export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) { reject(Object.assign(new Error('corps trop gros'), { status: 413 })); req.destroy(); return; }
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('corps trop gros'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * @param {{
 *   world: import('./world.js').World, store: import('./store.js').Store,
 *   slog: Function, send: Function,
 *   toPlayers: (msg:object)=>void,   // diffuse aux joueurs ET aux administrateurs
 *   toAdmins: (msg:object)=>void,
 * }} ctx
 */
export function createAdmin(ctx) {
  const { world, store, slog, send, toPlayers, toAdmins, onScene = () => {}, onDeny = () => {} } = ctx;
  // les moteurs (procédures, agents) changent avec le domaine (lot 1) : ctx les expose par des accesseurs, lus à chaque message
  const host = () => ctx.domainHost?.() ?? null;

  const err = (conn, msg) => { if (conn) send(conn, { t: 'admin:error', msg }); slog('warn', 'admin', msg); };
  /**
   * Droit d'agir (lot 2) : l'administration est l'acteur ADMIN_ACTOR (rôle « Admin ») ; `a:domain` n'est jamais refusé (anti-verrouillage, voir metamodel.js).
   * Refus : `deny` (reason « forbidden » + action), message d'erreur lisible pour l'interface, avertissement dans le journal et événement dans l'enregistrement.
   */
  const may = (action) => ctx.sandbox === true || world.mayDo(ADMIN_ACTOR, action);   // sandbox : serveur éphémère du banc d'essai (lot 3), piloté sans les droits du domaine candidat
  const forbid = (action) => {
    slog('warn', 'admin', `Action « ${action} » refusée (forbidden) : le rôle Admin du domaine ne la permet pas`);
    onDeny({ uid: ADMIN_ACTOR.id, obj: null, reason: 'forbidden', action });
  };
  const changed = () => store.scheduleSave(world, (at) => toAdmins({ t: 'admin:saved', at }));
  const modelsMsg = () => ({ t: 'admin:models', models: store.listModels() });
  const modelInUse = (id) => [...world.objects.values()].some((o) => o.model === id);
  const generators = () => (world.domain.active && world.domain.model.generators.length ? world.domain.generators() : []);
  const stripSel = (o) => { const { sel, ...rest } = world.publicObject(o); return rest; };
  /** Historique des générations appliquées (pour annuler / rétablir) : { n, state: 'applied'|'undone', removed: objets, added: objets } ; les 8 dernières. */
  const genHistory = new Map();
  let genSeq = 0;

  /** Messages envoyés à un administrateur qui vient de se connecter. */
  function initMessages() {
    const agents = ctx.agents;
    return [
      { t: 'admin:init', objects: world.publicObjects(), maxObjects: MAX_OBJECTS, savedAt: store.lastSaved, settings: world.settings, domain: world.domain.describe(), ...(agents ? { agents: agents.overview() } : {}), ...(generators().length ? { generators: generators() } : {}) },
      modelsMsg(),
    ];
  }

  /* ------------------------------------------------------------- niveau « modèle » (lot 3, rôle MetaAdmin) */
  /**
   * `a:bench` (banc d'essai) et `a:testsession` (billets « jouer en tant que ») : réservés à une connexion d'administration ouverte au niveau « modèle »
   * (`?role=admin&level=meta` : mêmes contrôles d'accès que l'administration : machine locale ou jeton, origine, en-tête) ET permis par `allowedActions`
   * du rôle MetaAdmin du domaine (rôle absent du modèle : pas de restriction). Un administrateur ordinaire ne les atteint pas.
   */
  function handleMeta(conn, msg) {
    const action = msg.t;
    const refuse = (why) => {
      slog('warn', 'admin', `Action « ${action} » refusée (forbidden) : ${why}`);
      onDeny({ uid: META_ADMIN_ACTOR.id, obj: null, reason: 'forbidden', action });
      send(conn, { t: 'deny', id: null, reason: 'forbidden', action, owner: null });
      send(conn, { t: 'admin:error', msg: `action « ${action} » refusée : ${why}` });
    };
    if (!conn.isMeta) return refuse('réservée au rôle MetaAdmin (ouvrez l’administration avec ?level=meta)');
    if (ctx.sandbox !== true && !world.mayDo(META_ADMIN_ACTOR, action)) return refuse('le rôle MetaAdmin du domaine ne la permet pas (allowedActions)');
    if (action === 'a:bench') {
      const bench = ctx.bench?.();
      if (!bench) return err(conn, 'banc d’essai indisponible');
      const reply = (m) => send(conn, { t: 'admin:bench', ...m });
      if (msg.op === 'run') {
        const r = bench.start({ id: msg.id, layers: msg.layers }, (p) => toAdmins({ t: 'admin:bench', op: 'progress', ...p }));
        if (!r.ok) { slog('warn', 'admin', `Banc d’essai refusé : ${r.message}`); return reply({ op: 'refused', reason: r.reason, message: r.message }); }
        slog('info', 'admin', `Banc d’essai lancé : « ${r.id} » (couches : ${r.layers.join(', ')})`);
        toAdmins({ t: 'admin:bench', op: 'started', id: r.id, layers: r.layers, startedAt: Date.now() });
        r.promise.then((report) => {
          slog(report.status === 'échec' ? 'warn' : 'info', 'admin', `Banc d’essai terminé : « ${r.id} » — ${report.status} (${(report.durationMs / 1000).toFixed(1)} s)`);
          toAdmins({ t: 'admin:bench', op: 'report', report });
        }).catch((e) => { slog('error', 'admin', `Banc d’essai : ${e.stack || e}`); toAdmins({ t: 'admin:bench', op: 'error', message: String(e.message ?? e).slice(0, 300) }); });
      } else if (msg.op === 'cancel') {
        const ok = bench.cancel();
        reply({ op: 'cancelling', ok });
      } else if (msg.op === 'status') reply({ op: 'status', ...bench.status() });
      else if (msg.op === 'last') reply({ op: 'last', report: bench.lastReport() });
      else err(conn, 'a:bench : op « run », « cancel », « status » ou « last » attendu');
      return;
    }
    // a:testsession : { op: 'create', roles, system?, ttlSec? } | { op: 'revoke' }
    const tickets = ctx.tickets?.();
    if (!tickets) return err(conn, 'sessions de test indisponibles');
    const reply = (m) => send(conn, { t: 'admin:testsession', ...m });
    if (msg.op === 'create') {
      const v = validateTestRequest(msg, world.domain);
      if (!v.ok) { slog('warn', 'admin', `Billet de session de test refusé : ${v.message}`); return reply({ op: 'refused', reason: v.reason, message: v.message }); }
      const t = tickets.create(v);
      slog('info', 'admin', `Billet de session de test créé : rôle(s) ${v.roles.join(', ')}${v.device ? `, appareil ${v.device.kind} / ${v.device.mode}` : ''}, valable ${v.ttlSec} s, à usage unique`);
      reply({ op: 'created', ticket: t.ticket, url: `/?ticket=${t.ticket}`, expiresAt: t.expiresAt, ttlSec: v.ttlSec, roles: v.roles, device: v.device, domain: world.domain.id });
    } else if (msg.op === 'revoke') reply({ op: 'revoked', count: tickets.revokeAll() });
    else err(conn, 'a:testsession : op « create » ou « revoke » attendu');
  }

  function handleMessage(conn, msg) {
    if (msg.t === 'a:bench' || msg.t === 'a:testsession') return handleMeta(conn, msg);
    const activity = ctx.activity, agents = ctx.agents;
    const action = ADMIN_ACTION_OF[msg.t];
    if (action && !may(action)) {
      forbid(action);
      send(conn, { t: 'deny', id: null, reason: 'forbidden', action, owner: null });
      send(conn, { t: 'admin:error', msg: `action « ${action} » refusée : le rôle Admin du domaine ne la permet pas (allowedActions)` });
      return;
    }
    switch (msg.t) {
      case 'a:add': {
        if (msg.obj?.kind === 'model' && !store.models.has(msg.obj.model)) return err(conn, 'ajout refusé : modèle inconnu');
        const r = world.addObject(msg.obj);
        if (!r.ok && r.cause === 'constraint') onDeny({ uid: ADMIN_ACTOR.id, obj: null, reason: r.reason, action: 'a:add', cause: 'constraint', constraint: r.constraint });   // lot M1
        if (!r.ok) return err(conn, `ajout refusé (${r.reason}${msg.obj?.classId ? ` : classe « ${String(msg.obj.classId).slice(0, 40)} »` : ''}${r.cause === 'constraint' ? ` — ${r.detail}` : ''})`);
        toPlayers({ t: 'objAdd', obj: r.obj });
        onScene({ op: 'add', id: r.obj.id, label: r.obj.label, p: r.obj.p, ...(r.obj.classId ? { classId: r.obj.classId } : {}) });
        slog('info', 'admin', `Ajout de ${r.obj.label} (${r.obj.classId ? `classe ${r.obj.classId}, ` : ''}${r.obj.kind === 'model' ? `modèle ${r.obj.model}` : r.obj.shape})`);
        changed();
        break;
      }
      case 'a:set': {
        if (typeof msg.id !== 'string' || !world.objects.has(msg.id)) return err(conn, 'objet inconnu');
        const patch = msg.patch && typeof msg.patch === 'object' ? msg.patch : {};
        if (patch.kind === 'model' || patch.model) {
          if (!store.models.has(patch.model ?? world.objects.get(msg.id).model)) return err(conn, 'modification refusée : modèle inconnu');
        }
        // le serveur re-valide le GLSL : on avertit l'admin si son code a été écarté
        const code = patch.material?.shader?.code;
        const glsl = code === undefined ? { ok: true } : validateGlsl(code);
        const r = world.updateObject(msg.id, patch, ADMIN_ACTOR);
        if (!r.ok && r.cause === 'constraint') onDeny({ uid: ADMIN_ACTOR.id, obj: msg.id, reason: r.reason, action: 'a:set', cause: 'constraint', constraint: r.constraint });   // lot M1 : contrainte imposée
        if (!r.ok) {
          // refus : l'administrateur voit sa valeur locale revenir à celle du serveur (sinon l'inspecteur mentirait jusqu'au prochain écho)
          send(conn, { t: 'objUpdate', obj: world.publicObject(world.objects.get(msg.id)) });
          return err(conn, `modification refusée (${r.reason}${r.detail ? ` — ${r.detail}` : ''})`);
        }
        toPlayers({ t: 'objUpdate', obj: r.obj });
        onScene({ op: 'update', id: r.obj.id, label: r.obj.label, p: r.obj.p, selectable: r.obj.selectable });
        if (!glsl.ok) err(conn, `GLSL refusé : ${glsl.error}`);
        // un glisser à la souris envoie 20 messages/s : on ne journalise que les vrais changements
        const keys = Object.keys(patch).filter((k) => k !== 'p' && k !== 'r');
        if (r.released) slog('info', 'admin', `${r.obj.label} n’est plus sélectionnable : libéré`);
        if (keys.length) slog('info', 'admin', `${r.obj.label} : ${keys.join(', ')} modifié`);
        changed();
        break;
      }
      case 'a:settings': {
        const settings = world.setSettings(msg.settings);
        toPlayers({ t: 'settings', settings });
        onScene({ op: 'settings', floorRadius: settings.floorRadius, selectionMode: settings.selectionMode, colorMix: settings.colorMix });
        slog('info', 'admin', `Réglages de la scène : zone ${settings.floorRadius} m, sélection « ${settings.selectionMode} », mélange « ${settings.colorMix} »`);
        changed();
        break;
      }
      case 'a:grant': {
        // droit « éditeur » (pupitre 3D) donné ou retiré à un joueur connecté ; mémorisé par l'empreinte de son jeton
        const u = world.users.get(msg.uid);
        if (!u) return err(conn, 'joueur inconnu');
        const r = world.setEditor(msg.uid, !!msg.canEdit);
        if (!r.ok) return err(conn, 'droit impossible (limite de 50 éditeurs ?)');
        // mêmes champs de droits que `welcome` et que le changement d'appareil (actions, rôles inactifs, interaction, rôles EFFECTIFS, représentation) : sans `effectiveRoles`, l'info-bulle du joueur
        // ne proposait les propriétés réservées au rôle d'éditeur (`writableBy`) qu'après un rechargement de sa page (défaut trouvé au lot Z3, corrigé ensuite)
        const acts = world.actionsOf(world.actorOf(u.id));   // lot 2 : actions effectives (clé absente = toutes)
        const off = world.inactiveRoles(world.actorOf(u.id));   // lot B : rôles non tenus depuis l'appareil du joueur (absent quand il n'y en a pas)
        const rights = ctx.rightsFields ? ctx.rightsFields(u) : { ...(acts ? { actions: acts } : {}), ...(off.length ? { inactiveRoles: off } : {}) };
        send(u.conn, { t: 'perm', canEdit: world.isEditor(u), roles: world.rolesOf(u), ...rights });
        slog('info', 'admin', `${u.name} ${world.isEditor(u) ? 'devient' : 'n’est plus'} éditeur`);
        changed();
        break;
      }
      case 'a:remove': {
        const r = world.removeObject(msg.id);
        if (!r.ok) return err(conn, `suppression refusée (${r.reason})`);
        toPlayers({ t: 'objRemove', id: msg.id });
        onScene({ op: 'remove', id: msg.id });
        slog('info', 'admin', `Suppression de ${r.label}`);
        changed();
        break;
      }
      case 'a:duplicate': {
        const o = world.objects.get(msg.id);
        if (!o) return err(conn, 'objet inconnu');
        const { id, sel, ...copy } = JSON.parse(JSON.stringify(o));
        copy.p = [copy.p[0] + 0.5, copy.p[1], copy.p[2] + 0.5];
        copy.label = `${o.label} (copie)`.slice(0, 40);
        const r = world.addObject(copy);
        if (!r.ok) return err(conn, `duplication refusée (${r.reason})`);
        toPlayers({ t: 'objAdd', obj: r.obj });
        onScene({ op: 'add', id: r.obj.id, label: r.obj.label, p: r.obj.p });
        slog('info', 'admin', `Duplication de ${o.label}`);
        changed();
        break;
      }
      case 'a:procedure': {
        // procédures (phase 3) : { op: 'start' | 'stop', id? } — démarre / arrête les exécutions ; la vue d'ensemble est dans le monitoring
        if (!activity) return err(conn, 'aucune procédure dans le domaine chargé');
        const id = typeof msg.id === 'string' ? msg.id.slice(0, 40) : null;
        if (msg.op === 'start') {
          const r = activity.start(id ?? '');
          if (!r.ok) return err(conn, `démarrage de « ${id} » impossible (${r.reason}${r.missing?.length ? ` : ${r.missing.join(' ; ')}` : ''})`);
          slog('info', 'admin', `Procédure « ${id} » démarrée (${r.runs.length} exécution(s))`);
        } else if (msg.op === 'stop') {
          const n = activity.stop(id);
          slog('info', 'admin', `Procédure ${id ? `« ${id} »` : '(toutes)'} arrêtée (${n} exécution(s))`);
        } else return err(conn, 'a:procedure : op « start » ou « stop » attendu');
        break;
      }
      case 'a:agent': {
        // agents (phase 4) : { op: 'add', class, name?, seed?, role? } | { op: 'start' | 'remove' | 'pause' | 'resume', id } — chaque agent entre par la porte des joueurs
        if (!agents) return err(conn, 'aucun agent dans le domaine chargé');
        const text = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, n) : '');
        const id = text(msg.id, 60);
        let r;
        if (msg.op === 'add') {
          r = agents.spawn({ class: text(msg.class, 40), name: text(msg.name, 20) || undefined, seed: Number.isInteger(msg.seed) && msg.seed >= 0 && msg.seed < 2 ** 31 ? msg.seed : undefined, role: text(msg.role, 40) || undefined, source: 'admin' });
          if (!r.ok) return err(conn, `ajout d’agent refusé (${r.reason}${r.detail ? ` : ${r.detail}` : ''})`);
          slog('info', 'admin', `Agent « ${r.agent.name} » ajouté (classe ${r.agent.cls.id}, mode ${r.agent.mode}, graine ${r.agent.seed})`);
        } else if (msg.op === 'start') {
          r = agents.start(id);
          if (!r.ok) return err(conn, `démarrage d’agent refusé (${r.reason}${r.detail ? ` : ${r.detail}` : ''})`);
          slog('info', 'admin', `Agent « ${r.agent.name} » démarré`);
        } else if (msg.op === 'remove') {
          const name = agents.agents.get(id)?.name ?? id;
          if (!agents.remove(id)) return err(conn, 'agent inconnu');
          slog('info', 'admin', `Agent « ${name} » retiré`);
        } else if (msg.op === 'pause' || msg.op === 'resume') {
          if (!agents.pause(id, msg.op === 'pause')) return err(conn, 'agent inconnu');
          slog('info', 'admin', `Agent « ${id} » ${msg.op === 'pause' ? 'mis en pause' : 'relancé'}`);
        } else return err(conn, 'a:agent : op « add », « start », « remove », « pause » ou « resume » attendu');
        toAdmins({ t: 'admin:agents', ...agents.overview() });
        break;
      }
      case 'a:generate': return handleGenerate(conn, msg);
      case 'a:domain': {
        // domaines (lot 1) : { op: 'list' | 'validate' | 'load' | 'reload' | 'none' | 'backups', id?, state?: 'scene' | 'keep', force? } — le résultat revient dans `admin:domain`
        const res = runDomain(msg);
        send(conn, { t: 'admin:domain', ...res });
        break;
      }
      case 'a:reset': {
        world.resetObjects();
        toPlayers({ t: 'objectsReset', objects: world.publicObjects() });
        onScene({ op: 'reset' });
        slog('info', 'admin', world.domain.scene ? `Scène réinitialisée (scène du domaine « ${world.domain.id} »)` : 'Scène réinitialisée (24 objets d’origine)');
        changed();
        break;
      }
      case 'a:modelDelete': {
        if (!store.models.has(msg.id)) return err(conn, 'modèle inconnu');
        if (modelInUse(msg.id)) return err(conn, 'ce modèle est utilisé par des objets : supprimez-les d’abord');
        store.deleteModel(msg.id);
        toAdmins(modelsMsg());
        slog('info', 'admin', `Modèle ${msg.id} supprimé`);
        break;
      }
      default:
        err(conn, `message admin inconnu : ${String(msg.t).slice(0, 24)}`);
    }
  }

  /* ------------------------------------------------------------- domaines (lot 1) */
  /** Un message `a:domain` ou une requête HTTP → l'hôte de domaine ; les identifiants viennent de la bibliothèque, jamais d'un chemin. */
  function runDomain(msg) {
    const h = host();
    if (!h) return { ok: false, op: 'invalid', reason: 'internal', message: 'changement de domaine indisponible' };
    const req = {
      op: typeof msg?.op === 'string' ? msg.op : '',
      ...(typeof msg?.id === 'string' ? { id: msg.id.slice(0, 120) } : {}),
      ...(msg?.state !== undefined ? { state: msg.state } : {}),
      force: msg?.force === true,
    };
    const res = h.handle(req);
    if (!res.ok) slog('warn', 'admin', `Domaine : ${req.op}${req.id ? ` « ${req.id} »` : ''} refusé (${res.reason}) — ${res.message}`);
    return res;
  }

  /* ------------------------------------------------------------- générateurs (phase 5) */
  /**
   * Générateurs d'environnement : { op: 'preview' | 'apply', generator, seed?, params?, mode?: 'merge' | 'replace' } · { op: 'undo' | 'redo', n }.
   * L'aperçu n'a AUCUN effet sur le monde. « apply » en mode « replace » retire d'abord tous les objets ; « merge » ajoute aux objets existants (qui
   * comptent pour les contraintes et pour la limite). Les ids commencent à world.nextObj : un id n'est jamais réutilisé. Chaque application est
   * annulable (l'historique d'annulation de l'administration reçoit une entrée « gen »).
   */
  function handleGenerate(conn, msg) {
    const dom = world.domain;
    const reply = (m) => send(conn, { t: 'admin:generate', ...m });
    const fail = (op, errors) => { reply({ op: 'error', for: op, errors }); err(conn, `génération refusée : ${errors[0].path ? `${errors[0].path} : ` : ''}${errors[0].msg}`); };
    const op = msg.op;
    const addOne = (o) => { toPlayers({ t: 'objAdd', obj: o }); onScene({ op: 'add', id: o.id, label: o.label, p: o.p, ...(o.classId ? { classId: o.classId } : {}) }); };
    const removeOne = (id) => { const r = world.removeObject(id); if (r.ok) { toPlayers({ t: 'objRemove', id }); onScene({ op: 'remove', id }); } return r.ok; };

    if (op === 'undo' || op === 'redo') {
      const e = genHistory.get(msg.n);
      if (!e) return fail(op, [{ path: '', msg: 'historique de génération expiré (seules les 8 dernières générations sont gardées)' }]);
      if ((op === 'undo') !== (e.state === 'applied')) return fail(op, [{ path: '', msg: op === 'undo' ? 'cette génération est déjà annulée' : 'cette génération n’est pas annulée' }]);
      const [drop, put] = op === 'undo' ? [e.added, e.removed] : [e.removed, e.added];
      let gone = 0;
      for (const o of drop) if (removeOne(o.id)) gone++;
      const back = world.restoreObjects(put);
      back.forEach(addOne);
      e.state = op === 'undo' ? 'undone' : 'applied';
      slog('info', 'admin', `Génération « ${e.generator} » ${op === 'undo' ? 'annulée' : 'rétablie'} : ${gone} objet(s) retiré(s), ${back.length} remis`);
      reply({ op: op === 'undo' ? 'undone' : 'redone', n: e.n, removed: gone, restored: back.length });
      changed();
      return;
    }
    if (op !== 'preview' && op !== 'apply') return fail(String(op).slice(0, 12), [{ path: 'op', msg: 'op « preview », « apply », « undo » ou « redo » attendu' }]);
    const decl = dom.active ? dom.model.generators.find((g) => g.id === msg.generator) : null;
    if (!decl) return fail(op, [{ path: 'generator', msg: dom.active ? `générateur inconnu : « ${String(msg.generator).slice(0, 40)} »` : 'aucun domaine chargé : pas de générateur' }]);
    const mode = msg.mode === 'replace' ? 'replace' : 'merge';
    const entry = dom.scene?.generate?.find((x) => x.generator === decl.id);
    const seed = Number.isInteger(msg.seed) && msg.seed >= 0 && msg.seed < 2 ** 31 ? msg.seed : seedFor(entry, decl, dom.scene);
    if (msg.params !== undefined && (msg.params === null || typeof msg.params !== 'object' || Array.isArray(msg.params))) return fail(op, [{ path: 'params', msg: 'les paramètres doivent être un objet' }]);
    const keep = mode === 'merge' ? [...world.objects.values()] : [];
    const r = runGenerator(dom.model, decl, {
      seed, params: msg.params, floorRadius: world.settings.floorRadius, maxObjects: MAX_OBJECTS,
      existing: keep.map((o) => ({ id: o.id, label: o.label, classId: o.classId, p: o.p, s: o.s, selectable: o.selectable })), baseCount: keep.length,
      startId: world.nextObj, takenIds: new Set(world.objects.keys()), path: `generators[${dom.model.generators.indexOf(decl)}]`, where: `générateur « ${decl.id} »`,
    });
    if (!r.ok) return fail(op, r.errors);
    // lot M1 : les objets produits (avec ceux qu'on garde) doivent respecter les contraintes IMPOSÉES ; sinon refus AVANT tout changement (aperçu compris)
    const broken = world.violationsIfAdded(keep, r.instances.map((inst) => instanceToObject(dom.model, inst)));
    if (broken.length) {
      onDeny({ uid: ADMIN_ACTOR.id, obj: null, reason: 'invalid', action: 'a:generate', cause: 'constraint', constraint: broken[0].constraint });
      return fail(op, broken.slice(0, 5).map((v) => ({ path: `generators[${dom.model.generators.indexOf(decl)}]`, msg: v.message, constraint: v.constraint })));
    }

    if (op === 'preview') {
      reply({
        op: 'preview', ok: true, generator: decl.id, seed: r.report.seed, mode, report: r.report, existing: keep.length, total: keep.length + r.instances.length,
        items: r.instances.map((i) => ({ id: i.id, class: i.class, p: i.p, s: instanceToObject(dom.model, i).s })),
      });
      return;
    }
    const removed = mode === 'replace' ? [...world.objects.values()].map(stripSel) : [];
    for (const o of removed) removeOne(o.id);
    const added = [];
    for (const inst of r.instances) {
      const a = world.addObject(instanceToObject(dom.model, inst), { checkConstraints: false });   // lot M1 : l’état FINAL a été contrôlé ci-dessus (un état intermédiaire peut ne pas l’être)
      if (!a.ok) { err(conn, `génération interrompue après ${added.length} objet(s) (${a.reason})`); break; }
      added.push(stripSel(world.objects.get(a.obj.id)));
      addOne(a.obj);
    }
    const n = ++genSeq;
    genHistory.set(n, { n, generator: decl.id, state: 'applied', removed, added });
    if (genHistory.size > 8) genHistory.delete(genHistory.keys().next().value);
    slog('info', 'admin', `Génération « ${decl.id} » (${mode === 'replace' ? 'remplacement' : 'fusion'}, graine ${r.report.seed}) : ${added.length} objet(s) ajouté(s)${removed.length ? `, ${removed.length} retiré(s)` : ''}`);
    reply({ op: 'applied', ok: true, n, generator: decl.id, seed: r.report.seed, mode, count: added.length, removed: removed.length, report: r.report });
    changed();
  }

  /* ------------------------------------------------------------- HTTP */
  const json = (res, status, obj) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(obj));
  };

  /** @returns {Promise<boolean>} true si la requête a été traitée */
  async function handleHttp(req, res, url) {
    const p = url.pathname;
    // lot 2 : les routes qui MODIFIENT (import / suppression de modèles 3D, import de scène) sont les actions a:model et a:scene ; `a:domain` n'est jamais refusé
    const mutating = req.method !== 'GET' ? (p.startsWith('/api/admin/models') ? 'a:model' : p === '/api/admin/scene' ? 'a:scene' : null) : null;
    if (mutating && !may(mutating)) { forbid(mutating); return json(res, 403, { ok: false, reason: 'forbidden', action: mutating, error: `action « ${mutating} » refusée (allowedActions du rôle Admin)` }), true; }
    try {
      if (p === '/api/admin/models' && req.method === 'POST') {
        const buf = await readBody(req, MAX_MODEL_BYTES);
        const name = decodeURIComponent(String(req.headers['x-filename'] || 'modele.glb'));
        const r = store.addModel(buf, name);
        if (!r.ok) { slog('warn', 'admin', `Import refusé : ${r.error}`); return json(res, 400, r), true; }
        toAdmins(modelsMsg());
        slog('info', 'admin', `Modèle importé : ${r.model.name} (${(r.model.bytes / 1024).toFixed(0)} Ko) → ${r.model.id}`);
        return json(res, 200, r), true;
      }
      if (p === '/api/admin/models' && req.method === 'GET') return json(res, 200, { models: store.listModels() }), true;

      // domaines (lot 1) : GET = bibliothèque + domaine courant + sauvegardes ; POST { op, id?, state?, force? } = valider / charger / recharger / retirer le domaine
      if (p === '/api/admin/domain' && req.method === 'GET') { const r = runDomain({ op: 'list' }); return json(res, statusOfResult(r), r), true; }
      if (p === '/api/admin/domain' && req.method === 'POST') {
        let body;
        try { body = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}'); } catch { return json(res, 400, { ok: false, reason: 'invalid-request', message: 'JSON illisible' }), true; }
        const r = runDomain(body);
        return json(res, statusOfResult(r), r), true;
      }

      if (p === '/api/admin/scene' && req.method === 'GET') {
        const objects = world.toJSON().objects;
        const used = new Set(objects.map((o) => o.model).filter(Boolean));
        const models = [...used].map((id) => {
          const meta = store.models.get(id), data = store.readModel(id);
          return meta && data ? { id, name: meta.name, data: data.toString('base64') } : null;
        }).filter(Boolean);
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'content-disposition': 'attachment; filename="scene-xr.json"',
          'cache-control': 'no-store',
        });
        res.end(JSON.stringify({ format: 'xr-multi-scene', version: 1, ...(world.domain.id ? { domain: world.domain.id } : {}), settings: world.settings, objects, models }));
        return true;
      }

      if (p === '/api/admin/scene' && req.method === 'POST') {
        const mode = url.searchParams.get('mode') === 'merge' ? 'merge' : 'replace';
        const body = await readBody(req, MAX_SCENE_BYTES);
        let data;
        try { data = JSON.parse(body.toString('utf8')); } catch { return json(res, 400, { ok: false, error: 'JSON illisible' }), true; }
        if (data?.format !== 'xr-multi-scene' || !Array.isArray(data.objects)) return json(res, 400, { ok: false, error: 'ce n’est pas un fichier de scène XR Multi' }), true;
        if (data.objects.length > MAX_OBJECTS) return json(res, 400, { ok: false, error: `trop d’objets (max ${MAX_OBJECTS})` }), true;

        // 1) les modèles embarqués, vérifiés un à un, sous de NOUVEAUX identifiants
        const remap = new Map();
        for (const m of Array.isArray(data.models) ? data.models : []) {
          if (typeof m?.data !== 'string') continue;
          const r = store.addModel(Buffer.from(m.data, 'base64'), m.name);
          if (!r.ok) return json(res, 400, { ok: false, error: `modèle « ${String(m.name).slice(0, 40)} » refusé : ${r.error}` }), true;
          remap.set(m.id, r.model.id);
        }
        // 2) les objets (assainis champ par champ par World)
        // une classe absente du domaine actuel : l'objet devient « Legacy » (même règle que pour world.json)
        const list = data.objects.map((o) => ({ ...o, model: o?.kind === 'model' ? (remap.get(o.model) ?? (store.models.has(o.model) ? o.model : null)) : null, classId: world.domain.has(o?.classId) ? o.classId : undefined }));
        if (mode === 'replace') {
          if (data.settings) { world.setSettings(data.settings); toPlayers({ t: 'settings', settings: world.settings }); }
          world.replaceObjects(list);
        } else {
          for (const o of list) { if (!world.addObject(o).ok) break; }
        }
        toPlayers({ t: 'objectsReset', objects: world.publicObjects() });
        toAdmins(modelsMsg());
        slog('info', 'admin', `Scène importée (${mode}) : ${world.objects.size} objets`);
        changed();
        return json(res, 200, { ok: true, objects: world.objects.size, mode }), true;
      }

      const del = /^\/api\/admin\/models\/(m-[a-f0-9]{8})$/.exec(p);
      if (del && req.method === 'DELETE') {
        if (!store.models.has(del[1])) return json(res, 404, { ok: false, error: 'modèle inconnu' }), true;
        if (modelInUse(del[1])) return json(res, 409, { ok: false, error: 'modèle utilisé par des objets' }), true;
        store.deleteModel(del[1]);
        toAdmins(modelsMsg());
        return json(res, 200, { ok: true }), true;
      }
    } catch (e) {
      const status = e.status || 500;
      slog(status === 500 ? 'error' : 'warn', 'admin', `API ${p} : ${e.message}`);
      if (!res.headersSent) json(res, status, { ok: false, error: e.message });
      return true;
    }
    return false;
  }

  return { handleMessage, handleHttp, initMessages, validateGlb };
}
