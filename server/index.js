// Serveur local XR : fichiers statiques (HTTP + HTTPS), WebSocket temps réel, monitoring, administration de la scène.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { ensureCert, lanAddresses } from './cert.js';
import { World, PALETTE, SHAPES, ADMIN_ACTOR, MONITOR_ACTOR, HTTP_MONITOR_ACTOR } from './world.js';
import { rolesForSession, validateAclMessage, PLAYER_ACTIONS, ROLE } from '../public/js/metamodel.js';
import { Store } from './store.js';
import { createAdmin } from './admin.js';
import { Recorder, createRecApi } from './recorder.js';
import { readBody } from './admin.js';
import { Domain, DomainError, loadDomainFiles, sceneFileFor, resolveDomainPath } from './domain.js';
import { createEngines, createDomainHost, writeBackup } from './domainhost.js';
import { DomainLibrary } from './domainlib.js';
import { createBenchService } from './bench.js';
import { createTicketStore } from './testsession.js';
import { normalizeSystem, normalizeMode, forceDevice, forcedDeviceView, describeForcedDevice, withoutDeclaration, deviceOf } from '../public/js/system.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const THREE_DIR = path.join(ROOT, 'node_modules', 'three');

const HTTPS_PORT = Number(process.env.HTTPS_PORT || 8443);
const HTTP_PORT = Number(process.env.HTTP_PORT || 8080);
const ALLOW_REMOTE_MONITOR = process.env.ALLOW_REMOTE_MONITOR === '1';
// Administration : réservée à la machine serveur. Pour l'ouvrir au réseau, il faut les DEUX variables (jeton obligatoire).
const ALLOW_REMOTE_ADMIN = process.env.ALLOW_REMOTE_ADMIN === '1';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
// Adresse d'écoute : toutes les interfaces (casques sur le réseau local) par défaut ; le serveur ÉPHÉMÈRE du banc d'essai (lot 3) l'impose en boucle locale.
const BIND_HOST = process.env.BIND_HOST || '0.0.0.0';
// Serveur éphémère du banc d'essai (lot 3) : l'administration n'y est pas soumise aux droits du domaine candidat (le banc doit pouvoir le piloter). Jamais défini par un opérateur ordinaire.
const SANDBOX = process.env.XR_SANDBOX === '1';
const POSE_HZ = 15;
const MAX_LOGS = 1500;

// Modèle de domaine (phase 1) : DOMAIN=<fichier .xrm.json> (la scène M0 est le .xrs.json du même nom, ou DOMAIN_SCENE=<fichier>).
// Sans l'option : aucune classe sauf « Legacy », comportement d'avant. Un modèle invalide arrête le serveur AVANT toute écoute réseau.
let domain = Domain.legacy();
if (process.env.DOMAIN) {
  try {
    const modelFile = resolveDomainPath(process.env.DOMAIN, ROOT);
    domain = loadDomainFiles(modelFile, process.env.DOMAIN_SCENE ? resolveDomainPath(process.env.DOMAIN_SCENE, ROOT) : sceneFileFor(modelFile));
  } catch (err) {
    if (!(err instanceof DomainError)) throw err;
    console.error(`
${err.message}

Serveur non démarré : corrigez le modèle (option DOMAIN=${process.env.DOMAIN}).`);
    process.exit(1);
  }
}

/** Lot M1 : un état initial (scène M0) ou un world.json relu qui viole une contrainte IMPOSÉE arrête le serveur avant toute écoute, avec le chemin et la contrainte. */
function constraintStop(err, hint) {
  if (!(err instanceof DomainError)) throw err;
  console.error(`
${err.message}

Serveur non démarré : ${hint}`);
  process.exit(1);
}
let world;
try { world = new World({ domain }); } catch (err) { constraintStop(err, `l’état initial viole une contrainte imposée (enforceConstraints) : corrigez la scène ou la contrainte (option DOMAIN=${process.env.DOMAIN}).`); }
/** Billets de session de test (lot 3) : en mémoire, à usage unique, à durée courte (server/testsession.js). */
const tickets = createTicketStore();
const store = new Store(DATA_DIR);
const savedWorld = store.loadWorld();
// DOMAIN_RESET=1 (avec DOMAIN) : repartir de l'ÉTAT INITIAL du domaine (scène M0 + générateurs) au lieu de relire world.json. L'ancien world.json n'est jamais
// perdu en silence : il est d'abord copié dans DATA_DIR/backups/. Sans cette option, la scène éditée survit au redémarrage, comme avant.
let resetBackup = null;
if (savedWorld && domain.active && process.env.DOMAIN_RESET === '1') {
  resetBackup = writeBackup({ dataDir: DATA_DIR, worldJson: savedWorld, meta: { op: 'startup-reset', state: 'scene', from: { id: savedWorld.domain ?? null }, to: { id: domain.id }, objects: savedWorld.objects?.length ?? 0 } }).id;
} else if (savedWorld) {
  world.loadJSON(savedWorld);   // la scène éditée survit au redémarrage
  if (domain.enforcing) { try { world.assertConstraints('saved'); } catch (err) { constraintStop(err, `la scène sauvegardée (${path.join(DATA_DIR, 'world.json')}) viole une contrainte imposée du domaine : repartez de l’état initial avec DOMAIN_RESET=1 (l’ancien world.json est d’abord sauvegardé dans backups/), ou corrigez la contrainte.`); } }
}

// Les moteurs du domaine courant : comportements (phase 2), activités (phase 3), agents (phase 4). Sans domaine, ou sans machine / procédure / agent,
// ils restent null et le serveur applique les règles d'avant. Ils sont CONSTRUITS par createEngines et mis en service par installEngines : le même
// chemin sert au démarrage et au changement de domaine à chaud (lot 1).
let behavior = null;
let views = null;   // les vues du monde lisibles par les expressions (aussi utilisées par les procédures, même sans machine active)
let activity = null;
let agents = null;
/** Profondeur des requêtes que index.js traduit lui-même vers le protocole historique (sel / deny) : un changement de propriétaire hors requête est diffusé tel quel. */
let inRequest = 0;
const asRequest = (fn) => { inRequest++; try { return fn(); } finally { inRequest--; } };
const startedAt = Date.now();

/* ------------------------------------------------------------------ logs */
const logs = [];
const stats = { in: 0, out: 0, inPerSec: 0, outPerSec: 0, errors: 0, warns: 0, droppedLogs: 0, totalIn: 0, totalOut: 0 };
let logSeq = 0;
const monitors = new Set();   // moniteurs ET administrateurs (lecture de l'état)
const admins = new Set();     // administrateurs seulement (peuvent modifier la scène)

/* ------------------------------------------------------------ enregistrement */
/** Position de la tête et direction du regard (yaw en degrés, 0 = vers -Z) à partir de `h` = [x,y,z,qx,qy,qz,qw]. */
function headInfo(h) {
  const [qx, qy, qz, qw] = [h[3], h[4], h[5], h[6]];
  const fx = -2 * (qx * qz + qw * qy), fz = -(1 - 2 * (qx * qx + qy * qy));
  return { p: [Math.round(h[0] * 1000) / 1000, Math.round(h[1] * 1000) / 1000, Math.round(h[2] * 1000) / 1000], yaw: Math.round((Math.atan2(fx, -fz) * 180) / Math.PI * 10) / 10 };
}
const rec = new Recorder(path.join(DATA_DIR, 'recordings'), {
  onAutoStop: (reason, id) => slog('warn', 'rec', `Enregistrement ${id} arrêté automatiquement (${reason})`),
});
const recApi = createRecApi({
  rec, slog,
  snapshot: () => ({   // ce que l'enregistrement doit savoir au démarrage : la scène, les joueurs déjà connectés (et, phase 3, les procédures)
    objects: world.liteObjects(),
    users: [...world.users.values()].map((u) => ({ uid: u.id, name: u.name, color: u.color, device: u.device, mode: u.mode, ...(u.system && !u.simulates ? { system: { kind: u.system.kind, caps: u.system.caps } } : {}), ...(u.test ? { test: true } : {}), ...(u.forcedSystem ? { forced: true } : {}), ...(u.simulates ? { simulates: u.simulates } : {}), pose: u.pose ? headInfo(u.pose.h) : null })),
    ...(activity ? activity.recordingSnapshot() : {}),
  }),
});

/* --------------------------------------------------------- comportements : messages et enregistrement */
/**
 * Changements validés d'un dispatch du BehaviorEngine → messages INFORMATIFS (`estate`, `notify`, `objUpdate`) et enregistrements (`state`, `prop`).
 * Le propriétaire (`holder`) d'une requête select / deselect / départ est traduit par les handlers vers les messages historiques (`sel`, `deny`) ;
 * un changement de propriétaire provoqué ailleurs (minuterie, signal) est diffusé ici comme un `sel`.
 */
function onBehaviorChanges(changes) {
  const estates = new Map();
  let dirty = false;
  for (const c of changes) {
    if (c.type === 'intent') continue;   // demande d'une machine d'agent à son agent : lue par le moteur d'agents
    if ((c.type === 'state' || c.type === 'presentation' || c.type === 'property') && behavior.hosts(c.entity)) {
      // la machine d'un agent n'est pas une entité de la scène : rien n'est diffusé aux clients, on journalise seulement le changement d'état
      if (c.type === 'state') rec.record({ e: 'agent.state', uid: c.entity, machine: c.machine, from: c.from, to: c.to });
      continue;
    }
    if (c.type === 'state') {
      const st = behavior.stateOf(c.entity);
      estates.set(c.entity, { t: 'estate', id: c.entity, machine: c.machine, state: c.to, ...(st?.presentation && Object.keys(st.presentation).length ? { presentation: st.presentation } : {}) });
      rec.record({ e: 'state', obj: c.entity, machine: c.machine, from: c.from, to: c.to, ...(c.by ? { by: c.by } : {}) });
    } else if (c.type === 'presentation') {
      if (!estates.has(c.entity)) { const st = behavior.stateOf(c.entity); if (st) estates.set(c.entity, { t: 'estate', id: c.entity, machine: st.machine, state: st.state, presentation: c.presentation }); }
    } else if (c.type === 'notify') {
      for (const id of c.to) { const u = world.users.get(id); if (u) send(u.conn, { t: 'notify', level: c.level, text: c.text, entity: c.entity }); }
      if (c.level === 'warn') slog('warn', 'behavior', c.text);
    } else if (c.type === 'property') {
      if (c.property === 'holder') {
        if (!inRequest) {
          broadcast({ t: 'sel', id: c.entity, by: c.to, ...(c.to && c.from ? { prev: c.from } : {}) });
          rec.record(c.to ? { e: 'select', uid: c.to, obj: c.entity, ...(c.from ? { from: c.from } : {}) } : { e: 'deselect', uid: c.from, obj: c.entity, cause: 'model' });
        }
      } else {
        const o = world.objects.get(c.entity);
        if (o) toPlayers({ t: 'objUpdate', obj: world.publicObject(o) });
        rec.record({ e: 'prop', obj: c.entity, key: c.property, value: c.to });
        dirty = true;
      }
    } else if (c.type === 'move' || c.type === 'clip') {
      // lot M3 : la machine déplace un objet ou joue un clip de son modèle → même message qu'une mise à jour par l'administration
      const o = world.objects.get(c.entity);
      if (o) toPlayers({ t: 'objUpdate', obj: world.publicObject(o) });
      rec.record(c.type === 'move' ? { e: 'scene', op: 'move', id: c.entity, p: c.to, cause: 'model', ...(c.by ? { by: c.by } : {}) } : { e: 'scene', op: 'clip', id: c.entity, clip: c.clip, ...(c.once ? { once: true } : {}), cause: 'model', ...(c.by ? { by: c.by } : {}) });
      dirty = true;
    } else if (c.type === 'spawn') {
      const o = world.objects.get(c.entity);
      if (o) {
        toPlayers({ t: 'objAdd', obj: world.publicObject(o) });
        rec.record({ e: 'scene', op: 'add', id: o.id, label: o.label, p: o.p, classId: c.classId, cause: 'model', ...(c.by ? { by: c.by } : {}) });
        slog('info', 'behavior', `La machine fait apparaître ${o.label} (${c.classId})`);
      }
      dirty = true;
    } else if (c.type === 'despawn') {
      toPlayers({ t: 'objRemove', id: c.entity });
      if (c.heldBy) rec.record({ e: 'deselect', uid: c.heldBy, obj: c.entity, cause: 'despawn' });   // l'analyse clôt la sélection de celui qui le tenait
      rec.record({ e: 'scene', op: 'remove', id: c.entity, cause: 'model', ...(c.by ? { by: c.by } : {}) });
      slog('info', 'behavior', `La machine retire ${c.label ?? c.entity}`);
      dirty = true;
    }
  }
  for (const m of estates.values()) toPlayers(m);
  if (dirty) store.scheduleSave(world, (at) => toAdmins({ t: 'admin:saved', at }));
  if (changes.length) track(() => activity?.refresh());   // le monde a changé par le modèle : la faisabilité des étapes aussi
}
/** Branche le moteur de comportements sur le serveur (diffusion des changements, diagnostics). Appelé par createEngines dès que le moteur existe. */
function wireBehavior(engine) {
  engine.onChange(onBehaviorChanges);
  engine.onDiagnostic((d) => slog('warn', d.cause === 'constraint' ? 'constraint' : 'behavior', `${d.where} : ${d.msg}`));   // lot M1 : une annulation par contrainte imposée a sa catégorie
}

/** Requête du protocole (select / deselect) → événement du modèle → résultat de même forme que World.select : { ok, prev? } | { ok:false, reason, owner? }. */
function modelRequest(kind, user, id) {
  const res = asRequest(() => behavior.dispatch({ kind, entity: id, actor: world.actorOf(user.id) }));
  if (!res.ok) return { ok: false, reason: res.reason, ...(res.owner ? { owner: res.owner } : {}), ...(res.cause === 'constraint' ? { cause: res.cause, constraint: res.constraint, detail: res.detail } : {}) };
  const h = res.changes.find((c) => c.type === 'property' && c.property === 'holder' && c.entity === id);
  return { ok: true, prev: h?.from ?? null };
}

/* ------------------------------------------------------------ activités (procédures) */
/** Les acteurs présents : joueurs connectés + interfaces d'administration / de monitoring (les agents s'enregistrent eux-mêmes, phase 4). */
function presentActors() {
  const out = [...world.users.keys()].map((id) => world.actorOf(id));
  if (admins.size) out.push(ADMIN_ACTOR);
  if ([...monitors].some((c) => !c.isAdmin)) out.push(MONITOR_ACTOR);
  return out;
}
/** Un incident du moteur d'activités ne doit JAMAIS gêner le jeu : on le journalise. */
function track(fn) { try { return fn(); } catch (err) { slog('error', 'activity', `${err.stack || err}`); return undefined; } }
/** Ce que le moteur d'activités émet : événements d'enregistrement, journal du serveur, messages `step` aux acteurs concernés. */
function onActivityEmit({ rec: r, msg, to }) {
  if (r) {
    rec.record(r);
    if (r.e === 'procedure.start' && !r.existing) slog('info', 'activity', `Procédure « ${r.procedureId} » démarrée (${r.runId}) : ${r.actors.map((a) => `${activity.nameOf(a)}${a.kind === 'agent' ? ' [agent]' : ''}`).join(', ')}`);
    else if (r.e === 'procedure.end') slog(r.status === 'success' ? 'info' : 'warn', 'activity', `Procédure « ${r.procedureId} » (${r.runId}) terminée : ${r.status}, ${r.steps} étape(s), ${(r.durationMs / 1000).toFixed(1)} s, ${r.detours} détour(s)${r.refusals ? `, ${r.refusals} action(s) refusée(s) (procédure imposée)` : ''}`);
    else if (r.e === 'step.blocked') slog('warn', 'activity', `Étape « ${r.step} » bloquée (${r.runId}) : ${r.missing.join(' ; ')}`);
  }
  if (msg) for (const id of to ?? []) { const u = world.users.get(id); if (u) send(u.conn, msg); }
}

/* ------------------------------------------------------------ agents (phase 4) */
/**
 * Un agent est un JOUEUR VIRTUEL : il entre par la même table de joueurs, agit par les MÊMES messages que les clients (`act` = handleClientMessage :
 * mêmes droits, mêmes limites, mêmes moteurs, mêmes enregistrements) et ne dispose d'aucun chemin privilégié. Voir server/agents.js et docs/11-agents.md.
 */
const agentHost = {
  join(user) {
    const u = world.addAgent(user);
    if (!u) return null;
    rec.agentUids.add(u.id);                          // l'enregistrement marque tout événement de cet identifiant (actorKind: 'agent')
    broadcast({ t: 'join', user: world.publicUser(u) }, u.id);
    rec.record({ e: 'join', uid: u.id, name: u.name, color: u.color, device: u.device, ...(u.simulates ? { simulates: u.simulates } : {}) });   // lot D : l'appareil SIMULÉ (jamais confondu avec un appareil déclaré : pas de `kind`)
    slog('info', 'net', `${u.name} (agent${u.simulates ? `, simule : ${deviceName(u.simulates)}` : ''}) entre dans le monde — couleur ${u.color}`, u, { pub: true });
    if (activity) track(() => activity.actorJoined(world.actorOf(u.id)));   // procédures à démarrage automatique
    return u;
  },
  act(agent, msg) { handleClientMessage(agent.conn, msg); },
  leave(agent) { handleClose(agent.conn); rec.agentUids.delete(agent.id); },
  send(userId, msg) { const u = world.users.get(userId); if (u) send(u.conn, msg); },
  record(ev) { rec.record(ev); },
  log(level, msg, user) { slog(level, 'agent', msg, user); },
};
const COLORS = { debug: '\x1b[90m', info: '\x1b[36m', warn: '\x1b[33m', error: '\x1b[31m' };
/** Un incident du moteur d'agents ne doit JAMAIS gêner le jeu. */
function trackAgents(fn) { try { return fn(); } catch (err) { slog('error', 'agent', `${err.stack || err}`); return undefined; } }

/* ------------------------------------------------------------ moteurs du domaine : construction et mise en service */
/** Construit (sans mettre en service) les moteurs d'un domaine : n'a aucun effet sur le monde ni sur les moteurs actuels. */
const makeEngines = (d) => createEngines({ world, domain: d, listActors: presentActors, agentHost, wireBehavior });
/** Met en service des moteurs construits par makeEngines : les variables du serveur, le crochet du monde, la sortie du moteur d'activités. */
function installEngines(e) {
  domain = e.domain; behavior = e.behavior; views = e.views; activity = e.activity; agents = e.agents;
  world.views = e.views;   // lot M1 : contrôle des contraintes imposées avec les vues du moteur en service
  world.hooks.objectChanged = behavior ? (o, before) => asRequest(() => behavior.onObjectUpdated(o, before)) : null;
  if (activity) activity.onEmit(onActivityEmit);
}
// démarrage : un modèle dont une machine active est invalide arrête le serveur AVANT toute écoute réseau
try { installEngines(makeEngines(domain)); } catch (err) {
  if (!(err instanceof DomainError)) throw err;
  console.error(`
${err.message}

Serveur non démarré : corrigez les machines à états du modèle (option DOMAIN=${process.env.DOMAIN}).`);
  process.exit(1);
}

/**
 * @param {'debug'|'info'|'warn'|'error'} level
 * @param {string} cat  catégorie : server | net | interaction | locomotion | xr | client...
 * @param {string} msg
 * @param {object} [user]
 * @param {{pub?:boolean, to?:object, data?:string}} [opts] pub: diffusé à tous les clients, to: à un seul client
 */
function slog(level, cat, msg, user, opts = {}) {
  const e = {
    seq: ++logSeq,
    ts: Date.now(),
    level, cat, msg,
    uid: user?.id ?? null,
    name: user?.name ?? null,
    color: user?.color ?? null,
  };
  if (opts.data) e.data = opts.data;
  logs.push(e);
  if (logs.length > MAX_LOGS) logs.splice(0, logs.length - MAX_LOGS);
  if (level === 'error') stats.errors++;
  if (level === 'warn') stats.warns++;

  const t = new Date(e.ts).toLocaleTimeString('fr-FR');
  console.log(`${COLORS[level] || ''}${t} [${level}] [${cat}]${user ? ` <${user.name}>` : ''} ${msg}\x1b[0m`);

  for (const c of monitors) send(c, { t: 'log', e });
  if (opts.pub) for (const u of world.users.values()) send(u.conn, { t: 'event', e });
  else if (opts.to) send(opts.to.conn, { t: 'event', e });
  return e;
}

/* ---------------------------------------------------------------- réseau */
function send(conn, obj) {
  if (!conn) return;
  // un agent n'a pas de socket : les messages DIRECTS (objets : deny, step, notify…) lui sont remis, les diffusions (déjà sérialisées) ne l'intéressent pas
  if (conn.virtual) { if (typeof obj !== 'string') conn.onMessage?.(obj); return; }
  if (conn.ws.readyState !== 1) return;
  const s = typeof obj === 'string' ? obj : JSON.stringify(obj);
  conn.ws.send(s);
  stats.out++; stats.totalOut++;
  conn.msgOut++;
}

function toAdmins(msg) {
  const s = JSON.stringify(msg);
  for (const a of admins) send(a, s);
}
/** Changement de la scène : tous les joueurs ET tous les administrateurs. */
function toPlayers(msg) {
  broadcast(msg);
  toAdmins(msg);
}

function broadcast(obj, exceptId) {
  const s = JSON.stringify(obj);
  for (const u of world.users.values()) if (u.id !== exceptId) send(u.conn, s);
}

const isLoopback = (addr = '') => addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
const finiteArr = (a, n, lim = 1000) =>
  Array.isArray(a) && a.length === n && a.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= lim);

/** La marque d'une session de test dans l'enregistrement (rien pour un joueur ordinaire). */
const testMarker = (u) => (u.test ? { test: true, roles: u.forcedRoles, ...(u.forcedSystem ? { forced: true } : {}) } : {});   // lot D : `forced` = l'appareil de cette session est FORCÉ par le billet (jamais déclaré par le client)

/** Seau à jetons par joueur et par type d'action : `burst` actions d'un coup, puis `perSec` par seconde. */
function takeToken(user, key, burst, perSec) {
  const now = Date.now();
  const b = (user[key] ??= { v: burst, t: now });
  b.v = Math.min(burst, b.v + ((now - b.t) / 1000) * perSec);
  b.t = now;
  if (b.v < 1) return false;
  b.v -= 1;
  return true;
}

/* ------------------------------------------------------- droits d'agir (lot 2 : Role.allowedActions) */
/** Le champ `actions` des messages welcome / domainChanged : la liste des actions permises au joueur ; ABSENT quand tout est permis (sans domaine, ou rôle sans restriction : messages identiques à ceux d'avant). */
function actionsField(u) { const a = world.actionsOf(world.actorOf(u.id)); return a ? { actions: a } : {}; }
/**
 * Lot B : les rôles que le joueur porte mais ne tient pas depuis son appareil (`Role.deviceKinds`) : `inactiveRoles: [{ role, deviceKinds }]`, ABSENT quand il n'y en a
 * aucun (messages identiques à ceux d'avant). Une EXPLICATION pour l'interface ; le serveur reste l'autorité.
 */
function inactiveField(u) { const off = world.inactiveRoles(world.actorOf(u.id)); return off.length ? { inactiveRoles: off } : {}; }
/**
 * Lot C : les réglages d'interaction (`interaction.byDevice` du domaine) qui s'appliquent à l'appareil DÉCLARÉ du joueur : `interaction: { tooltipScale, morph… }`, PARTIELS (seulement
 * ceux que le domaine déclare) et bornés (liste blanche : jamais de texte libre). ABSENT quand le domaine n'en déclare pas, ou n'en a aucun pour cet appareil (messages identiques à ceux d'avant :
 * le client garde ses réglages d'avant). Ce sont des réglages d'INTERFACE : ils ne donnent aucun droit.
 */
function interactionField(u) {
  if (u.conn?.virtual || !world.domain.hasDeviceInteraction()) return {};
  const it = world.domain.interactionFor(deviceOf(u));
  return Object.keys(it).length ? { interaction: it } : {};
}
/**
 * Lot E : les rôles EFFECTIFS du joueur pour `Property.writableBy` (rôles de session + affectations de la scène, filtre d'appareil du lot B) : `effectiveRoles: [...]`, ABSENT quand ils sont
 * ceux de `roles` (messages identiques à ceux d'avant). Une aide pour l'info-bulle (quelles propriétés proposer en saisie) ; le serveur reste l'autorité (World.setParam).
 */
function effectiveRolesField(u) {
  if (!world.domain.active) return {};
  const base = world.rolesOf(u), eff = world.effectiveRolesOf(world.actorOf(u.id));
  return eff.length === base.length && eff.every((r, i) => r === base[i]) ? {} : { effectiveRoles: eff };
}
/**
 * Lot E : les réglages de REPRÉSENTATION (`representation.byDevice` du domaine : qualité du rendu) qui s'appliquent à l'appareil DÉCLARÉ du joueur : `representation: { materials, animations… }`,
 * PARTIELS et bornés (liste blanche). ABSENT quand le domaine n'en déclare pas, ou n'en a aucun pour cet appareil (messages identiques à ceux d'avant : le rendu reste celui d'avant).
 * Réglages de RENDU local : ils ne changent ni l'état partagé, ni les droits, ni l'enregistrement.
 */
function representationField(u) {
  if (u.conn?.virtual || !world.domain.hasDeviceRepresentation()) return {};
  const rp = world.domain.representationFor(deviceOf(u));
  return Object.keys(rp).length ? { representation: rp } : {};
}
/** Les droits d'un joueur tels que ses messages `welcome` / `domainChanged` / `perm` les portent : `actions` (confort) + `inactiveRoles` (lot B) + `interaction` (lot C, réglages d'interface par appareil) + `effectiveRoles` (lot E) + `representation` (lot E, qualité du rendu par appareil). */
const rightsFields = (u) => ({ ...actionsField(u), ...inactiveField(u), ...interactionField(u), ...effectiveRolesField(u), ...representationField(u) });
const DEVICE_LABEL = { computer: 'ordinateur', smartphone: 'smartphone', tablet: 'tablette', 'xr-headset': 'casque XR', other: 'autre appareil' };
const deviceName = (k) => DEVICE_LABEL[k] ?? k;

/**
 * Refus « forbidden » : réponse `deny` (avec l'action), avertissement dans le journal, événement `deny` dans l'enregistrement — comme les autres refus.
 * Un client obstiné (hover à 15 Hz…) n'inonde NI le journal NI l'enregistrement (seau à jetons) ; le refus, lui, est toujours appliqué.
 */
function forbid(actor, action, { user = null, conn = null, id = null } = {}) {
  // lot B : le refus est-il DÛ à l'appareil ? Oui si l'acteur aurait cette action en tenant ses rôles quel que soit l'appareil (même règle, filtre d'appareil levé).
  // Une explication seulement : la décision est déjà prise (mayDo), l'appareil ne fait jamais autoriser quoi que ce soit.
  const off = actor.device !== undefined && world.inactiveRoles(actor).length && world.mayDo({ ...actor, device: undefined }, action) ? world.inactiveRoles(actor) : [];
  if (conn) send(conn, { t: 'deny', id, reason: 'forbidden', action, owner: null, ...(off.length ? { cause: 'device', roles: off } : {}) });
  if (user && !takeToken(user, 'denyBucket', 10, 1)) return false;
  const why = off.length ? ` ; ${off.map((o) => `rôle ${o.role} non tenu depuis cet appareil (${actor.device ? deviceName(actor.device.kind) : 'appareil non déclaré'} ; réservé à : ${o.deviceKinds.map(deviceName).join(', ')})`).join(', ')}` : '';
  slog('warn', 'interaction', `Action « ${action} » refusée (forbidden) : les rôles ${actor.roles?.join(', ') || '(aucun)'} ne la permettent pas${why}`, user, user ? { to: user } : {});
  rec.record({ e: 'deny', uid: actor.id, obj: id, reason: 'forbidden', action, ...(off.length ? { cause: 'device', roles: off.map((o) => o.role) } : {}) });
  return false;
}
/**
 * Lot M2 : une procédure IMPOSÉE (`enforceSteps`) permet-elle cette action d'un participant (joueur ou agent : même chemin) ? Examinée APRÈS les droits
 * (allowedActions) et AVANT d'appliquer quoi que ce soit : un refus n'applique rien et ne diffuse rien. Refus lisible (`cause: 'procedure'`, procédure,
 * étapes attendues, message), journalisé et enregistré comme les autres refus. Sans procédure imposée : toujours vrai, sans aucun coût.
 * Un objet inconnu n'est pas examiné ici : le monde le refuse avec sa raison habituelle.
 */
function procedureGate(user, conn, action, ev) {
  if (!activity?.enforcing || typeof ev.entity !== 'string' || !world.objects.has(ev.entity)) return true;
  const r = activity.permits(ev);
  if (!r) return true;
  const dv = deviceOf(user);   // explication et analyse seulement (classe et mode du vocabulaire fermé) : jamais une décision
  send(conn, { t: 'deny', id: ev.entity, reason: 'forbidden', owner: null, action, cause: 'procedure', procedure: r.procedure, steps: r.steps, ...(r.step ? { step: r.step } : {}), ...(ev.property ? { property: ev.property } : {}), message: r.message });
  rec.record({ e: 'deny', uid: user.id, obj: ev.entity, reason: 'forbidden', action, cause: 'procedure', procedure: r.procedure, runId: r.run, steps: r.steps, ...(r.step ? { step: r.step } : {}), ...(ev.property ? { property: ev.property } : {}), ...(dv ? { device: { kind: dv.kind, ...(dv.mode ? { mode: dv.mode } : {}) } } : {}) });
  if (takeToken(user, 'denyBucket', 10, 1)) slog('warn', 'procedure', `Action « ${action} » refusée — ${r.message}`, user, { to: user });   // un client obstiné n'inonde pas le journal (l'enregistrement, lui, compte tout)
  return false;
}
/** L'acteur peut-il faire cette action ? Sinon : refus journalisé et enregistré. UNE fonction pour les joueurs, les agents, le monitoring (l'administration : admin.js, même règle). */
const authorize = (actor, action, opts) => world.mayDo(actor, action) || forbid(actor, action, opts);

function snapshot() {
  const users = [...world.users.values()].map((u) => ({
    ...world.publicUser(u),
    ip: u.conn.ip, rtt: u.rtt, fps: u.fps, xr: u.xr, mode: u.mode, ua: u.ua,
    ...(u.system ? { system: { kind: u.system.kind, mode: u.system.mode, caps: u.system.caps, ...(u.simulates ? { simulated: true } : { declared: true }) } } : {}),   // lot D : simulated = fixé par le modèle (agent) ; lot A : appareil DÉCLARÉ (monitoring seulement ; jamais diffusé aux joueurs)
    ...(u.test ? { test: { roles: u.forcedRoles, ...forcedDeviceView(u) } } : {}),   // lot 3 : session de test (billet « jouer en tant que ») ; lot D : `kind`/`mode` = appareil FORCÉ
    head: u.pose?.h ?? null, hands: u.pose?.c ?? [],
    sel: [...world.objects.values()].filter((o) => o.sel === u.id).map((o) => o.id),
    connectedAt: u.connectedAt, msgIn: u.conn.msgIn, msgOut: u.conn.msgOut, errors: u.errors,
    canEdit: world.isEditor(u), hover: u.hover,
    ...(u.actorKind === 'agent' ? { agent: true, agentId: u.agentId } : {}),
  }));
  return {
    t: 'state', ts: Date.now(), uptime: Date.now() - startedAt,
    stats: {
      inPerSec: stats.inPerSec, outPerSec: stats.outPerSec, errors: stats.errors, warns: stats.warns,
      droppedLogs: stats.droppedLogs, totalIn: stats.totalIn, totalOut: stats.totalOut,
    },
    users,
    objects: world.liteObjects(),
    settings: world.settings,
    recording: rec.status(),
    ...(world.domain.active ? { domain: { id: world.domain.id, name: world.domain.name, classes: world.domain.classes.size } } : {}),   // le domaine courant (absent : monde d'origine)
    ...(activity ? { activity: activity.overview() } : {}),   // procédures en cours (phase 3) : seulement si le domaine en déclare
    ...(agents?.count ? { agents: agents.overview({ light: true }) } : {}),   // agents vivants (phase 4) : seulement s'il y en a
  };
}

function handleClientMessage(conn, msg) {
  const user = conn.user;

  if (msg.t === 'hello') {
    if (user) return;
    const u = world.addUser({
      conn,
      token: clean(msg.token, 64) || null,
      name: clean(msg.name, 20) || `Joueur ${world.nextId}`,
      device: clean(msg.device, 16) || 'desktop',
      mode: 'desktop', xr: false,
      ua: clean(msg.ua, 160),
      system: null,
      rtt: null, fps: null, pose: null, poseDirty: false,
      connectedAt: Date.now(), errors: 0,
      bucket: 30, bucketAt: Date.now(),
    });
    conn.user = u;
    // lot A : l’appareil DÉCLARÉ (jamais cru pour un droit : il ne sert qu’à l’analyse et, plus tard, à adapter l’interface). Client ancien : rien n’est envoyé, rien ne change.
    const declared = normalizeSystem(msg.system);
    if (declared) u.system = { kind: declared.kind, mode: 'desktop', caps: declared.caps, declared: true };
    // lot 3 : billet de session de test (« jouer en tant que »). Un billet absent, périmé, déjà utilisé ou forgé est ignoré SANS rien dire : le joueur entre comme
    // un joueur ordinaire, sans aucun privilège. Un billet valide FORCE les rôles (qui remplacent ceux de la session) et, s'il en porte un, l'appareil / mode déclaré.
    if (typeof msg.ticket === 'string') {
      const t = tickets.consume(msg.ticket);
      const rolesOk = t && t.roles.every((r) => (world.domain.active ? world.domain.roleDefs.some((d) => d.id === r && d.actorKind !== 'agent') : [ROLE.PARTICIPANT, ROLE.EDITOR].includes(r)));
      if (rolesOk) {
        u.forcedRoles = [...t.roles];
        if (t.device) forceDevice(u, t.device);   // ÉCRITURE de la déclaration forcée (jamais une lecture pour décider)
        u.test = { at: Date.now() };
        slog('info', 'server', `${u.name} joue en SESSION DE TEST : rôle(s) ${u.forcedRoles.join(', ')}${describeForcedDevice(u)}`, u);
      } else if (t) slog('warn', 'server', 'Un billet de session de test a été ignoré : ses rôles ne sont pas ceux du domaine en service');
    }
    send(conn, {
      t: 'welcome', id: u.id, color: u.color, name: u.name,
      users: [...world.users.values()].filter((x) => x.id !== u.id).map((x) => world.publicUser(x)),
      objects: world.publicObjects(),
      serverTime: Date.now(),   // pour synchroniser les animations entre tous les clients
      epoch: startedAt,
      settings: world.settings,
      ...(behavior ? { states: behavior.snapshotStates() } : {}),   // état des machines (informatif ; le client peut l'ignorer)
      domain: world.domain.describe(),        // les classes (propriétés, droits) : l'info-bulle et le pupitre en sont générés
      roles: world.rolesOf(u),                // mes rôles dans le modèle (Participant, Editeur)
      ...(u.test ? { test: { roles: u.forcedRoles, ...forcedDeviceView(u) } } : {}),   // lot 3 : session de test (le client affiche un badge)
      ...rightsFields(u),                     // lot 2 : mes actions effectives (Role.allowedActions) — clé ABSENTE = toutes, [] = aucune ; confort d'interface, le serveur reste l'autorité. Lot B : + `inactiveRoles` (rôles non tenus depuis mon appareil), seulement s'il y en a
      palette: PALETTE,                       // couleurs proposées dans le menu (la liste appartient au serveur)
      canEdit: world.isEditor(u),             // droit « éditeur » : pupitre 3D d'ajout / retrait d'objets
      hovers: Object.fromEntries([...world.users.values()].filter((x) => x.id !== u.id && x.hover.length).map((x) => [x.id, x.hover])),
      poseHz: POSE_HZ,
    });
    broadcast({ t: 'join', user: world.publicUser(u) }, u.id);
    rec.record({ e: 'join', uid: u.id, name: u.name, color: u.color, device: u.device, ...(u.system ? { kind: u.system.kind, caps: u.system.caps } : {}), ...testMarker(u) });
    slog('info', 'net', `${u.name} connecté (${u.device}, ${conn.ip}) — couleur ${u.color}`, u, { pub: true });
    if (activity) track(() => activity.actorJoined(world.actorOf(u.id)));   // procédures à démarrage automatique
    return;
  }
  if (!user) return;

  // lot 2 : `Role.allowedActions`. Même chemin pour les joueurs ET les agents. Sans domaine : tout est permis (aucun coût). Les messages d'infrastructure
  // (hello, pose, log, ping, stats, mode) ne sont jamais contrôlés ; addObject / removeObject le sont plus bas, APRÈS le droit « éditeur » (ordre des refus d'avant conservé).
  if (msg.t === 'mode' && user.forcedSystem) msg = withoutDeclaration(msg);   // lot 3 : un appareil FORCÉ par un billet de test ne se redéclare pas (le mode d'affichage, lui, suit le vrai client)
  if (world.domain.active && PLAYER_ACTIONS.includes(msg.t) && msg.t !== 'addObject' && msg.t !== 'removeObject') {
    if (!authorize(world.actorOf(user.id), msg.t, { user, conn, id: typeof msg.id === 'string' ? clean(msg.id, 40) || null : null })) return;
  }

  switch (msg.t) {
    case 'pose': {
      const c = Array.isArray(msg.c) ? msg.c.slice(0, 2) : [];
      if (!finiteArr(msg.h, 7) || !c.every((x) => finiteArr(x, 8))) return;
      // un humain est borné par son client (téléportation) ; un AGENT l'est par le serveur : jamais hors de la zone navigable
      if (user.actorKind === 'agent' && !world.inZone(msg.h[0], msg.h[2])) {
        send(conn, { t: 'deny', id: null, reason: 'out-of-zone', owner: null });
        rec.record({ e: 'deny', uid: user.id, obj: null, reason: 'out-of-zone', action: 'pose' });
        return;
      }
      user.pose = { h: msg.h, c };
      user.poseDirty = true;
      if (rec.active) rec.record({ e: 'pose', uid: user.id, ...headInfo(msg.h) });   // échantillonné à 5 Hz par l'enregistreur
      break;
    }
    case 'select': {
      if (!procedureGate(user, conn, 'select', { kind: 'user.select', entity: msg.id, actor: world.actorOf(user.id) })) return;   // lot M2 : procédure imposée
      const o = world.objects.get(msg.id);
      const r = behavior?.handles(msg.id, 'user.select') ? modelRequest('user.select', user, msg.id) : world.select(user.id, msg.id);
      if (r.ok && !world.objects.has(msg.id)) {
        // lot M3 : la machine a retiré l'objet en réponse à la sélection (despawn) : il n'y a plus rien à tenir (objRemove déjà diffusé)
        slog('info', 'interaction', `${user.name} sélectionne ${o.label}, que la machine retire`, user, { pub: true });
        if (activity) track(() => activity.notify({ kind: 'user.select', entity: msg.id, actor: world.actorOf(user.id) }));
      } else if (r.ok) {
        // `prev` : l'ancien propriétaire (mode « takeover », le dernier qui sélectionne prend l'objet) : son client est prévenu
        broadcast({ t: 'sel', id: msg.id, by: user.id, prev: r.prev });
        if (r.prev) rec.record({ e: 'deselect', uid: r.prev, obj: msg.id, cause: 'takeover', by: user.id });   // l'analyse clôt SA sélection
        rec.record({ e: 'select', uid: user.id, obj: msg.id, ...(r.prev ? { from: r.prev } : {}) });
        const prevName = r.prev && world.users.get(r.prev)?.name;
        slog('info', 'interaction', `${user.name} ${prevName ? `prend ${o.label} à ${prevName}` : `sélectionne ${o.label}`}`, user, { pub: true });
        if (activity) track(() => activity.notify({ kind: 'user.select', entity: msg.id, actor: world.actorOf(user.id) }));
      } else {
        send(conn, { t: 'deny', id: msg.id, reason: r.reason, owner: r.owner ?? null, ...(r.cause === 'constraint' ? { cause: 'constraint', constraint: r.constraint, message: r.detail } : {}) });
        rec.record({ e: 'deny', uid: user.id, obj: msg.id, reason: r.reason, action: 'select', ...(r.cause === 'constraint' ? { cause: 'constraint', constraint: r.constraint } : {}) });
        const owner = r.owner && world.users.get(r.owner)?.name;
        slog('warn', 'interaction', `Sélection de ${o?.label ?? msg.id} refusée (${r.reason}${owner ? ` : ${owner}` : ''}${r.cause === 'constraint' ? ` — ${r.detail}` : ''})`, user, { to: user });
      }
      break;
    }
    case 'deselect': {
      if (!procedureGate(user, conn, 'deselect', { kind: 'user.deselect', entity: msg.id, actor: world.actorOf(user.id) })) return;   // lot M2 : procédure imposée
      const o = world.objects.get(msg.id);
      const r = behavior?.handles(msg.id, 'user.deselect') ? modelRequest('user.deselect', user, msg.id) : world.deselect(user.id, msg.id);
      if (r.ok) {
        broadcast({ t: 'sel', id: msg.id, by: null });
        rec.record({ e: 'deselect', uid: user.id, obj: msg.id });
        slog('info', 'interaction', `${user.name} désélectionne ${o.label}`, user, { pub: true });
        if (activity) track(() => activity.notify({ kind: 'user.deselect', entity: msg.id, actor: world.actorOf(user.id) }));
      } else {
        send(conn, { t: 'deny', id: msg.id, reason: r.reason, owner: r.owner ?? null, ...(r.cause === 'constraint' ? { cause: 'constraint', constraint: r.constraint, message: r.detail } : {}) });
        rec.record({ e: 'deny', uid: user.id, obj: msg.id, reason: r.reason, action: 'deselect', ...(r.cause === 'constraint' ? { cause: 'constraint', constraint: r.constraint } : {}) });
        slog('warn', 'interaction', `Désélection de ${o?.label ?? msg.id} refusée (${r.reason}${r.cause === 'constraint' ? ` — ${r.detail}` : ''})`, user, { to: user });
      }
      break;
    }
    case 'hover': {
      // les objets que ce joueur pointe : diffusés aux autres (le survol commun de plusieurs joueurs mélange les couleurs)
      if (!takeToken(user, 'hoverBucket', 20, 15)) return;
      const h = world.setHover(user.id, msg.ids);
      if (h.changed) {
        broadcast({ t: 'hover', uid: user.id, ids: h.ids }, user.id);
        rec.record({ e: 'hover', uid: user.id, ids: h.ids });
      }
      break;
    }
    case 'setColor': {
      const color = clean(msg.color, 7).toLowerCase();
      const r = world.setColor(user.id, color);
      if (r.ok) {
        broadcast({ t: 'user', user: world.publicUser(user) });
        rec.record({ e: 'color', uid: user.id, color });
        slog('info', 'interaction', `${user.name} change de couleur (${color})`, user, { pub: true });
      } else {
        send(conn, { t: 'colorRejected', color, reason: r.reason });
        slog('warn', 'net', `Couleur ${color} refusée (${r.reason})`, user, { to: user });
      }
      break;
    }
    case 'addObject':
    case 'removeObject': {
      // pupitre 3D : réservé aux « éditeurs » (droit donné par l'administrateur) ; limité en débit
      const deny = (reason) => { send(conn, { t: 'deny', id: msg.id ?? null, reason, owner: null }); slog('warn', 'interaction', `${msg.t === 'addObject' ? 'Ajout' : 'Retrait'} d'objet refusé (${reason})`, user, { to: user }); };
      if (!world.isEditor(user)) return deny('not-editor');
      if (world.domain.active && !authorize(world.actorOf(user.id), msg.t, { user, conn, id: typeof msg.id === 'string' ? clean(msg.id, 40) || null : null })) return;   // lot 2
      if (!takeToken(user, 'editBucket', 8, 2)) return deny('rate-limit');
      if (msg.t === 'addObject') {
        const p = msg.p;
        const lim = world.settings.floorRadius;
        // avec un domaine : on instancie une CLASSE (concrète, sélectionnable) ; sans domaine : une forme, comme avant
        const pick = world.domain.active ? world.domain.pickClass(msg.classId, { forPlayers: true }) : { ok: SHAPES.includes(msg.shape) };
        if (!pick.ok || !finiteArr(p, 3, 1000)) return deny(pick.reason ?? 'invalid');
        if (Math.hypot(p[0], p[2]) > lim || p[1] < 0.2 || p[1] > 6) return deny('out-of-bounds');
        const at = p.map((x) => Math.round(x * 100) / 100);
        const r = world.addObject(world.domain.active ? { classId: msg.classId, p: at } : { kind: 'primitive', shape: msg.shape, p: at, s: 0.3, category: 'static' });
        if (!r.ok && r.cause === 'constraint') {   // lot M1 : l'objet neuf violerait une contrainte imposée de sa classe
          send(conn, { t: 'deny', id: null, reason: r.reason, owner: null, action: 'addObject', cause: 'constraint', constraint: r.constraint, message: r.detail });
          rec.record({ e: 'deny', uid: user.id, obj: null, reason: r.reason, action: 'addObject', cause: 'constraint', constraint: r.constraint });
          slog('warn', 'interaction', `Ajout d'objet refusé (${r.reason} — ${r.detail})`, user, { to: user });
          return;
        }
        if (!r.ok) return deny(r.reason);
        toPlayers({ t: 'objAdd', obj: r.obj });
        rec.record({ e: 'scene', op: 'add', id: r.obj.id, label: r.obj.label, p: r.obj.p, ...(r.obj.classId ? { classId: r.obj.classId } : {}), by: user.id });
        slog('info', 'interaction', `${user.name} (éditeur) ajoute ${r.obj.label} (${r.obj.classId ?? r.obj.shape})`, user, { pub: true });
      } else {
        // le décor (non sélectionnable : ville, sol…) ne se retire que depuis l'interface d'administration
        if (world.objects.get(msg.id)?.selectable === false) return deny('not-selectable');
        const r = world.removeObject(msg.id);
        if (!r.ok) return deny(r.reason);
        toPlayers({ t: 'objRemove', id: msg.id });
        rec.record({ e: 'scene', op: 'remove', id: msg.id, by: user.id });
        slog('info', 'interaction', `${user.name} (éditeur) retire ${r.label}`, user, { pub: true });
      }
      store.scheduleSave(world, (at) => toAdmins({ t: 'admin:saved', at }));
      break;
    }
    case 'setParam': {
      // paramètre d'expérimentation de l'objet que CE joueur tient (info-bulle interactive)
      if (!takeToken(user, 'paramBucket', 10, 4)) return send(conn, { t: 'deny', id: msg.id ?? null, reason: 'rate-limit', owner: null });
      if (!procedureGate(user, conn, 'setParam', { kind: 'user.param', entity: clean(msg.id, 40), actor: world.actorOf(user.id), property: clean(msg.key, 40), key: clean(msg.key, 40), value: msg.value })) return;   // lot M2 : procédure imposée
      const r = world.setParam(world.actorOf(user.id), clean(msg.id, 40), clean(msg.key, 40), msg.value);
      if (r.ok) {
        toPlayers({ t: 'objUpdate', obj: r.obj });
        rec.record({ e: 'param', uid: user.id, obj: r.obj.id, key: r.key, value: r.value });
        slog('info', 'interaction', `${user.name} règle ${r.obj.label} : ${r.key} = ${r.value}`, user, { pub: true });
        store.scheduleSave(world, (at) => toAdmins({ t: 'admin:saved', at }));
        if (behavior) {   // les machines de l'objet peuvent réagir (user.param, property.changed) ; la règle du propriétaire reste celle de World.setParam
          const actor = world.actorOf(user.id);
          behavior.dispatch({ kind: 'user.param', entity: r.obj.id, actor, key: r.key, value: r.value });
          behavior.dispatch({ kind: 'property.changed', entity: r.obj.id, actor, property: r.key, value: r.value });
        }
        if (activity) track(() => activity.notify({ kind: 'user.param', entity: r.obj.id, actor: world.actorOf(user.id), property: r.key, key: r.key, value: r.value }));
      } else if (r.reason === 'unchanged') {
        // accepté mais sans changement : ni enregistrement « param », ni diffusion, ni machine ; seul le moteur d’activités est prévenu (une étape active peut ainsi s’accomplir)
        if (activity) track(() => activity.notify({ kind: 'user.param', entity: r.obj.id, actor: world.actorOf(user.id), property: r.key, key: r.key, value: r.value, unchanged: true }));
      } else {
        // lot C : refus dû à la CAPACITÉ de l'appareil (Property.editableOn) : « forbidden » + cause lisible, comme le refus dû au rôle par appareil (lot B)
        const byCap = r.cause === 'capability';
        const byRule = r.cause === 'constraint';   // lot M1 : la valeur violerait une contrainte IMPOSÉE de la classe (domaine à enforceConstraints seulement)
        const dv = deviceOf(user);   // explication seulement (jamais une décision) : l'appareil déclaré, par la seule fonction qui le lit
        send(conn, { t: 'deny', id: msg.id ?? null, reason: r.reason, owner: null, ...(byCap ? { action: 'setParam', cause: 'capability', property: r.property, needs: r.needs } : {}),
          ...(byRule ? { action: 'setParam', cause: 'constraint', property: r.property, constraint: r.constraint, message: r.detail } : {}) });
        slog('warn', 'interaction', `Réglage d'objet refusé (${r.reason}${r.detail ? ` — ${r.detail}` : ''}${byCap ? ` ; appareil : ${dv ? deviceName(dv.kind) : 'non déclaré'}, capacités déclarées : ${dv?.caps?.join(', ') || '(aucune)'}` : ''})`, user, { to: user });
        if (byCap) rec.record({ e: 'deny', uid: user.id, obj: clean(msg.id, 40), reason: 'forbidden', action: 'setParam', cause: 'capability', property: r.property });
        if (byRule) rec.record({ e: 'deny', uid: user.id, obj: clean(msg.id, 40), reason: r.reason, action: 'setParam', cause: 'constraint', property: r.property, constraint: r.constraint });
      }
      break;
    }
    case 'point': {
      // « je pointe mon rayon sur ce joueur » : mesuré par le client du pointeur ; le serveur prévient la personne pointée
      if (!takeToken(user, 'pointBucket', 20, 10)) return;
      const r = world.setPointing(user.id, msg.uid);
      if (r.changed) {
        for (const id of new Set([r.prev, r.target])) {
          const to = id && world.users.get(id);
          if (to) send(to.conn, { t: 'pointed', by: world.pointersOf(id) });
        }
        rec.record({ e: 'point', uid: user.id, target: r.target });
      }
      break;
    }
    case 'log': {
      // Jeton de débit : 30 en rafale, +10/s (protège contre une boucle d'erreurs côté client)
      const now = Date.now();
      user.bucket = Math.min(30, user.bucket + ((now - user.bucketAt) / 1000) * 10);
      user.bucketAt = now;
      if (user.bucket < 1) { stats.droppedLogs++; return; }
      user.bucket -= 1;
      const level = ['debug', 'info', 'warn', 'error'].includes(msg.level) ? msg.level : 'info';
      if (level === 'error') user.errors++;
      const cat = clean(msg.cat, 24) || 'client', text = clean(msg.msg, 400), data = clean(msg.data, 800) || undefined;
      slog(level, cat, text, user, { data });
      if (rec.active) {
        if (cat === 'locomotion' && data) {                       // téléportation : le client joint { x, z, via }
          try { const t = JSON.parse(data); if (Number.isFinite(t.x) && Number.isFinite(t.z)) rec.record({ e: 'teleport', uid: user.id, x: t.x, z: t.z, via: clean(t.via, 12) }); } catch { /* données illisibles : ignorées */ }
        }
        if (level === 'error') rec.record({ e: 'error', uid: user.id, cat, msg: text.slice(0, 200) });
      }
      break;
    }
    case 'agent': {
      // message ≈ FIPA-ACL à un agent : request / inform, contenu JSON borné d'un vocabulaire blanc ; l'expéditeur est CELUI DE LA CONNEXION
      if (!takeToken(user, 'agentBucket', 6, 1)) return send(conn, { t: 'agentError', reason: 'rate-limit', to: null });
      const v = validateAclMessage(msg);
      if (!v.ok) {
        send(conn, { t: 'agentError', reason: v.reason, ...(v.detail ? { detail: v.detail } : {}), to: typeof msg.to === 'string' ? msg.to.slice(0, 40) : null });
        slog('warn', 'agent', `Message d'agent refusé (${v.reason}${v.detail ? ` : ${v.detail}` : ''})`, user, { to: user });
        break;
      }
      const r = agents ? agents.deliver(user, v.msg) : { ok: false, reason: 'no-agents' };
      if (!r.ok) send(conn, { t: 'agentError', reason: r.reason, to: v.msg.to });
      break;
    }
    case 'ping':
      send(conn, { t: 'pong', ts: msg.ts, st: Date.now() });
      break;
    case 'stats':
      if (Number.isFinite(msg.rtt)) user.rtt = Math.round(msg.rtt);
      if (Number.isFinite(msg.fps)) user.fps = Math.round(msg.fps);
      break;
    case 'mode': {
      const mode = normalizeMode(msg.mode);
      user.mode = mode; user.xr = mode !== 'desktop';
      user.device = user.xr ? 'xr' : 'desktop';
      // lot A : appareil déclaré avec le mode (optionnel). Sans `system`, un client ancien garde exactement le comportement d’avant.
      const declared = normalizeSystem(msg.system);
      const before = user.system?.kind;
      const rightsBefore = world.domain.hasDeviceRoles?.() || world.domain.hasDeviceInteraction?.() || world.domain.hasDeviceRepresentation?.() ? JSON.stringify(rightsFields(user)) : null;   // lots B et C : seulement si le domaine restreint des rôles ou règle l'interaction par appareil
      if (declared) user.system = { kind: declared.kind, mode, caps: declared.caps, declared: true };
      else if (user.system) user.system = user.forcedSystem ? user.system : { ...user.system, mode };   // lot D : un appareil FORCÉ garde aussi son MODE forcé (« casque XR en VR ») ; le mode d'affichage réel (user.mode) suit toujours le vrai client
      if (user.system && before !== undefined && before !== user.system.kind) rec.record({ e: 'system', uid: user.id, kind: user.system.kind, caps: user.system.caps });   // la classe a changé en cours de session
      rec.record({ e: 'mode', uid: user.id, mode: user.forcedSystem && user.system ? user.system.mode : mode, ...(user.system ? { kind: user.system.kind, caps: user.system.caps } : {}) });   // lot D : pour une session forcée, l'enregistrement garde l'appareil et le mode FORCÉS
      slog('info', 'xr', `${user.name} passe en mode ${mode}`, user, { pub: true });
      broadcast({ t: 'user', user: world.publicUser(user) });
      // lot B : un ordinateur qui entre en VR devient `xr-headset` (et inversement) : ses rôles tenus par appareil changent avec lui ; le joueur en est informé
      if (rightsBefore !== null && rightsBefore !== JSON.stringify(rightsFields(user))) {
        send(conn, { t: 'perm', canEdit: world.isEditor(user), roles: world.rolesOf(user), ...rightsFields(user) });
        slog('info', 'interaction', `${user.name} : ses rôles ou ses réglages d'interaction tenus par appareil changent (${user.system ? deviceName(user.system.kind) : 'appareil non déclaré'}, mode ${mode})`, user);
      }
      break;
    }
    case 'rename': {
      const name = clean(msg.name, 20);
      if (name && name !== user.name) {
        slog('info', 'net', `${user.name} devient ${name}`, user, { pub: true });
        user.name = name;
        rec.record({ e: 'rename', uid: user.id, name });
        broadcast({ t: 'user', user: world.publicUser(user) });
      }
      break;
    }
    default:
      slog('debug', 'net', `Message inconnu: ${clean(msg.t, 24)}`, user);
  }
}

function handleClose(conn) {
  if (conn.isMonitor) { monitors.delete(conn); admins.delete(conn); return; }
  const user = conn.user;
  if (!user) return;
  const pointedAt = user.pointing && world.users.get(user.pointing) ? user.pointing : null;
  // départ : les machines libèrent d'abord ce que le joueur tient (événement user.leave) ; les objets qu'aucune machine ne pilote le sont par World
  const byModel = behavior ? modelLeave(user) : [];
  const rest = world.removeUser(user.id);
  const gone = new Set([...byModel, ...rest]);
  const released = byModel.length ? [...world.objects.keys()].filter((id) => gone.has(id)) : rest;   // même ordre qu'avant : celui des objets
  rec.record({ e: 'leave', uid: user.id, released });
  if (activity) track(() => activity.actorLeft({ kind: user.actorKind ?? 'human', id: user.id }));
  if (pointedAt) send(world.users.get(pointedAt).conn, { t: 'pointed', by: world.pointersOf(pointedAt) });
  for (const u of world.users.values()) if (u.pointing === user.id) u.pointing = null;   // ceux qui le pointaient ne pointent plus personne
  for (const id of released) broadcast({ t: 'sel', id, by: null });
  if (user.hover?.length) broadcast({ t: 'hover', uid: user.id, ids: [] });
  broadcast({ t: 'leave', id: user.id });
  slog('info', 'net', `${user.name} déconnecté${released.length ? ` (${released.length} objet(s) libéré(s))` : ''}`, user, { pub: true });
}

/** Départ d'un joueur : l'événement user.leave va à toutes les machines ; retourne les objets que le joueur tenait et que le modèle a libérés. */
function modelLeave(user) {
  const res = asRequest(() => behavior.dispatch({ kind: 'user.leave', actor: world.actorOf(user.id) }));
  if (!res.ok) return [];
  return res.changes.filter((c) => c.type === 'property' && c.property === 'holder' && c.from === user.id && c.to === null).map((c) => c.entity);
}

/* ------------------------------------------------------------ HTTP statique */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.map': 'application/json',
};
const MONITOR_PATHS = new Set(['/monitor', '/monitor.html', '/js/monitor.js', '/api/state']);
const ADMIN_PATHS = new Set(['/admin', '/admin.html', '/js/admin.js']);

function adminAllowed(req, url) {
  if (isLoopback(req.socket.remoteAddress)) return true;
  if (!ALLOW_REMOTE_ADMIN || !ADMIN_TOKEN) return false;
  const given = Buffer.from(String(req.headers['x-admin-token'] || url.searchParams.get('token') || ''));
  const want = Buffer.from(ADMIN_TOKEN);
  return given.length === want.length && timingSafeEqual(given, want);
}

/** Un navigateur envoie toujours « Origin » : on exige qu'il désigne CE serveur (sinon n'importe quel site web visité par
 *  l'administrateur pourrait ouvrir une WebSocket vers localhost). Un client sans « Origin » (script, test) est accepté. */
function originOk(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}

const admin = createAdmin({
  world, store, slog, send,
  get activity() { return activity; },   // les moteurs changent avec le domaine (lot 1) : l'administration les lit à chaque message
  get agents() { return agents; },
  domainHost: () => domainHost,
  rightsFields: (u) => rightsFields(u),   // droits d'un joueur (actions, rôles inactifs, interaction, rôles effectifs, représentation) : le message `perm` de a:grant les porte comme `welcome`
  sandbox: SANDBOX,
  bench: () => bench,       // lot 3 : banc d'essai (créé plus bas, avec la bibliothèque de domaines)
  tickets: () => tickets,   // lot 3 : billets de session de test
  onScene: (ev) => rec.record({ e: 'scene', ...ev }),
  onDeny: (ev) => rec.record({ e: 'deny', ...ev }),
  toPlayers: (m) => toPlayers(m),
  toAdmins: (m) => toAdmins(m),
});

/* ------------------------------------------------------------ changement de domaine à chaud (lot 1) */
// Bibliothèque : DOMAINS_DIR (liste de dossiers séparés par « ; » sous Windows, « : » ailleurs ; défaut : domains/ du projet), plus DATA_DIR/derived s'il existe.
const domainDirs = [...(process.env.DOMAINS_DIR ? process.env.DOMAINS_DIR.split(path.delimiter).filter(Boolean) : ['domains']).map((d) => path.resolve(ROOT, d)), path.join(DATA_DIR, 'derived')];
const domainLibrary = new DomainLibrary({ dirs: [...new Set(domainDirs)] });
/** Banc d'essai de domaine (lot 3) : un seul à la fois, dans un serveur éphémère ; le domaine est désigné par un identifiant de la bibliothèque. */
const bench = createBenchService({ library: domainLibrary });

/** Journal : les rôles dont le modèle RESTREINT les actions (allowedActions non vide) ; tout rôle absent de cette liste est sans restriction. */
function logRights(dom) {
  if (!dom.active) return;
  const dr = dom.deviceRoles();
  if (dr.length) slog('info', 'server', `Droits (deviceKinds) : ${dr.map((r) => `${r.id} tenu seulement depuis ${r.deviceKinds.join(' / ')}`).join(', ')} ; l'appareil est DÉCLARÉ par le client : il retire un rôle assigné, il n'en donne jamais`);
  // lot C : interaction par appareil et propriétés qui exigent des capacités (informatif : ce ne sont ni des rôles ni des droits)
  if (dom.hasDeviceInteraction()) slog('info', 'server', `Interaction par appareil (interaction.byDevice) : ${Object.keys(dom.model.interaction.byDevice).join(', ')} ; réglages d'interface servis à l'appareil DÉCLARÉ, aucun droit`);
  if (dom.hasDeviceRepresentation()) slog('info', 'server', `Représentation par appareil (representation.byDevice) : ${Object.keys(dom.model.representation.byDevice).join(', ')} ; qualité du rendu servie à l'appareil DÉCLARÉ (matériaux, animations, résolution), aucun droit, aucun effet sur l'état partagé`);
  if (dom.hasEditableOn()) slog('info', 'server', `Propriétés qui exigent une capacité d'appareil (editableOn) : ${[...dom.classes.values()].flatMap((k) => k.properties.filter((p) => p.editableOn?.length).map((p) => `${k.id}.${p.name} (${p.editableOn.join(' + ')})`)).join(', ')} ; refus « forbidden » depuis un appareil qui ne les déclare pas`);
  const rs = dom.restrictedRoles();
  if (!rs.length) { slog('info', 'server', 'Droits : aucun rôle restreint (allowedActions vides : tout est permis)'); return; }
  slog('info', 'server', `Droits (allowedActions) : ${rs.map((r) => `${r.id} limité à ${r.count} action(s)${r.known < r.count ? ` dont ${r.count - r.known} inconnue(s)` : ''}`).join(', ')} ; les autres rôles sont sans restriction`);
}

/** Prévient tout le monde qu'un nouveau domaine est en service : chaque joueur reçoit ses classes, ses objets, ses rôles ; les administrateurs, une vue neuve. */
function announceDomainChange(info) {
  const base = {
    t: 'domainChanged', domain: world.domain.describe(), objects: world.publicObjects(), settings: world.settings,
    states: behavior ? behavior.snapshotStates() : {}, serverTime: Date.now(),
    change: { op: info.op, state: info.state, from: info.from?.id ?? null, to: info.to?.id ?? null, toName: info.to?.name ?? null },
  };
  for (const u of world.users.values()) {
    if (u.conn.virtual) continue;   // un agent n'a pas de client ; ceux du nouveau domaine entrent après cette annonce
    send(u.conn, { ...base, roles: world.rolesOf(u), canEdit: world.isEditor(u), ...rightsFields(u) });
  }
  // lot 3 : une session de test est liée au domaine pour lequel son billet a été créé ; elle prend fin avec lui (ses rôles forcés n'auraient plus de sens)
  for (const u of [...world.users.values()]) if (u.test && !u.conn.virtual) { send(u.conn, { t: 'testEnded', reason: 'domain-changed' }); try { u.conn.ws.close(4001, 'test session ended'); } catch { /* déjà fermée */ } }
  for (const m of admin.initMessages()) toAdmins(m);
  toAdmins({ t: 'admin:domain', op: 'changed', current: domainHost.status(), info: { op: info.op, state: info.state, from: info.from?.id ?? null, to: info.to?.id ?? null, backup: info.backup, objects: info.objects, stopped: info.stopped } });
  logRights(world.domain);
  slog('info', 'server', `Domaine en service : ${world.domain.active ? `« ${world.domain.id} » (${world.domain.classes.size} classes, ${world.objects.size} objets)` : `aucun — monde d’origine (${world.objects.size} objets)`}`, null, { pub: true });
}
/** Après l'annonce : les agents de la scène entrent, les procédures à démarrage automatique démarrent pour les joueurs déjà présents. */
function activateEngines() {
  if (agents) trackAgents(() => agents.startScene());
  if (activity) for (const u of world.users.values()) if (!u.conn.virtual) track(() => activity.actorJoined(world.actorOf(u.id)));
}
const domainHost = createDomainHost({
  world, store, rec, library: domainLibrary, dataDir: DATA_DIR, slog,
  makeEngines, getEngines: () => ({ behavior, views, activity, agents }), install: installEngines, announce: announceDomainChange, activate: activateEngines,
  keepBackups: Number.isInteger(Number(process.env.DOMAIN_BACKUPS)) && Number(process.env.DOMAIN_BACKUPS) > 0 ? Number(process.env.DOMAIN_BACKUPS) : undefined,
  onSaved: (at) => toAdmins({ t: 'admin:saved', at }),
});

/** API HTTP des procédures : GET /api/proc (vue d'ensemble), POST /api/proc/start { procedure }, POST /api/proc/stop { procedure? }. */
async function procApi(req, res, p) {
  const json = (status, obj) => { res.writeHead(status, { 'content-type': MIME['.json'], 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  if (!activity) return json(404, { ok: false, error: 'aucune procédure dans le domaine chargé' });
  if (p === '/api/proc' && req.method === 'GET') return json(200, { ok: true, ...activity.overview() });
  if ((p === '/api/proc/start' || p === '/api/proc/stop') && req.method === 'POST') {
    let body = {};
    try { body = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}'); } catch { return json(400, { ok: false, error: 'JSON invalide' }); }
    const id = typeof body.procedure === 'string' ? body.procedure.slice(0, 40) : null;
    if (p === '/api/proc/start') {
      if (!id) return json(400, { ok: false, error: 'procedure : identifiant attendu' });
      const r = activity.start(id);
      slog(r.ok ? 'info' : 'warn', 'activity', r.ok ? `Démarrage demandé : « ${id} » (${r.runs.length} exécution(s))` : `Démarrage de « ${id} » impossible (${r.reason}${r.missing?.length ? ` : ${r.missing.join(' ; ')}` : ''})`);
      return json(r.ok ? 200 : 409, r);
    }
    const n = activity.stop(id);
    slog('info', 'activity', `Arrêt demandé : ${id ?? 'toutes les procédures'} (${n} exécution(s))`);
    return json(200, { ok: true, stopped: n });
  }
  return json(404, { ok: false });
}

function serveFile(res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('404'); }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}

/** Réponse HTTP d'un refus « forbidden » (le journal et l'enregistrement ont déjà reçu le refus : voir authorize). */
function forbiddenJson(res, action) {
  res.writeHead(403, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
  res.end(JSON.stringify({ ok: false, reason: 'forbidden', action }));
}

function requestHandler(req, res) {
  const url = new URL(req.url, 'http://x');
  let p;
  try { p = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }
  if (p === '/') p = '/index.html';

  if (MONITOR_PATHS.has(p) && !ALLOW_REMOTE_MONITOR && !isLoopback(req.socket.remoteAddress)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end("Monitoring réservé à la machine serveur (ALLOW_REMOTE_MONITOR=1 pour l'ouvrir au réseau).");
  }
  if (p === '/api/rec' || p.startsWith('/api/rec/')) {
    // même règle que le monitoring : machine serveur seulement (sauf ALLOW_REMOTE_MONITOR), et jamais depuis un autre site web
    if ((!ALLOW_REMOTE_MONITOR && !isLoopback(req.socket.remoteAddress)) || !originOk(req)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Enregistrement réservé à la machine serveur.'); }
    if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'xr-monitor') { res.writeHead(400); return res.end('en-tête X-Requested-With: xr-monitor manquant'); }
    if (req.method !== 'GET' && !authorize(HTTP_MONITOR_ACTOR, 'record')) return forbiddenJson(res, 'record');   // lot 2 : démarrer / arrêter / supprimer un enregistrement
    recApi(req, res, url).then((done) => { if (!done) { res.writeHead(404); res.end('404'); } });
    return;
  }
  if (p === '/api/proc' || p.startsWith('/api/proc/')) {
    // procédures (phase 3) : mêmes règles que l'enregistrement (machine serveur, jamais depuis un autre site web)
    if ((!ALLOW_REMOTE_MONITOR && !isLoopback(req.socket.remoteAddress)) || !originOk(req)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Procédures réservées à la machine serveur.'); }
    if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'xr-monitor') { res.writeHead(400); return res.end('en-tête X-Requested-With: xr-monitor manquant'); }
    if (req.method !== 'GET' && !authorize(HTTP_MONITOR_ACTOR, 'a:procedure')) return forbiddenJson(res, 'a:procedure');   // lot 2 : démarrer / arrêter une procédure depuis le monitoring
    procApi(req, res, p).catch((err) => { slog('error', 'activity', `API ${p} : ${err.message}`); if (!res.headersSent) res.writeHead(500, { 'content-type': MIME['.json'] }); res.end(JSON.stringify({ ok: false, error: err.message })); });
    return;
  }
  const isAdminRoute = ADMIN_PATHS.has(p) || p.startsWith('/api/admin/');
  if (isAdminRoute) {
    if (!adminAllowed(req, url) || !originOk(req)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('Administration réservée à la machine serveur (voir ALLOW_REMOTE_ADMIN et ADMIN_TOKEN dans le README).');
    }
    if (p.startsWith('/api/admin/')) {
      // un en-tête personnalisé impose une requête « préalable » (CORS) aux autres sites : protection contre les requêtes forgées
      if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'xr-admin') { res.writeHead(400); return res.end('en-tête X-Requested-With: xr-admin manquant'); }
      admin.handleHttp(req, res, url).then((done) => { if (!done) { res.writeHead(404); res.end('404'); } });
      return;
    }
    if (p === '/admin') p = '/admin.html';
  }
  const model = /^\/models\/(m-[a-f0-9]{8})\.glb$/.exec(p);
  if (model) {
    const buf = store.readModel(model[1]);
    if (!buf) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('404'); }
    res.writeHead(200, { 'content-type': 'model/gltf-binary', 'content-length': buf.length, 'cache-control': 'public, max-age=86400, immutable' });
    return res.end(buf);
  }
  if (p === '/api/state') {
    if (!authorize(HTTP_MONITOR_ACTOR, 'observe')) return forbiddenJson(res, 'observe');   // lot 2
    res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ ...snapshot(), logs: logs.slice(-200) }));
  }
  if (p === '/monitor') p = '/monitor.html';

  let base = PUBLIC;
  if (p.startsWith('/vendor/three/')) { base = THREE_DIR; p = p.slice('/vendor/three'.length); }
  const file = path.resolve(base, '.' + p);
  if (file !== base && !file.startsWith(base + path.sep)) { res.writeHead(403); return res.end(); }
  serveFile(res, file);
}

// HTTP : sert directement en local, redirige vers HTTPS depuis le réseau (WebXR exige un contexte sécurisé).
const httpServer = http.createServer((req, res) => {
  if (isLoopback(req.socket.remoteAddress)) return requestHandler(req, res);
  const host = (req.headers.host || 'localhost').replace(/:\d+$/, '');
  res.writeHead(302, { location: `https://${host}:${HTTPS_PORT}${req.url}` });
  res.end();
});

/* ------------------------------------------------------------- WebSocket */
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
const connByWs = new Map();

function onUpgrade(req, socket, head) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/ws') return socket.destroy();
  const role = url.searchParams.get('role');
  const isAdmin = role === 'admin';
  const isMeta = isAdmin && url.searchParams.get('level') === 'meta';   // lot 3 : l'administration au niveau « modèle » (rôle MetaAdmin) : mêmes contrôles d'accès que l'administration
  const isMonitor = role === 'monitor' || isAdmin;
  const refuse = () => { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); };
  if (isMonitor && !originOk(req)) return refuse();   // anti « WebSocket inter-sites »
  if (isAdmin && !adminAllowed(req, url)) return refuse();
  if (role === 'monitor' && !ALLOW_REMOTE_MONITOR && !isLoopback(req.socket.remoteAddress)) return refuse();
  // lot 2 : « observe » (vue de monitoring) ; l'administration, elle, observe toujours (la vue fait partie de l'interface d'administration)
  if (role === 'monitor' && !authorize(MONITOR_ACTOR, 'observe')) return refuse();
  wss.handleUpgrade(req, socket, head, (ws) => {
    const conn = {
      ws, isMonitor, isAdmin, isMeta, user: null, alive: true, msgIn: 0, msgOut: 0,
      ip: (req.socket.remoteAddress || '').replace(/^::ffff:/, ''),
    };
    connByWs.set(ws, conn);
    ws.on('pong', () => { conn.alive = true; });
    ws.on('message', (data) => {
      stats.in++; stats.totalIn++; conn.msgIn++;
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (!msg || typeof msg.t !== 'string') return;
      if (isAdmin) {
        try { admin.handleMessage(conn, msg); }
        catch (err) { slog('error', 'admin', `Erreur "${msg.t}": ${err.stack || err}`); }
        return;
      }
      if (isMonitor) return;
      try { handleClientMessage(conn, msg); }
      catch (err) { slog('error', 'server', `Erreur traitement "${msg.t}": ${err.stack || err}`, conn.user); }
    });
    ws.on('close', () => { connByWs.delete(ws); handleClose(conn); });
    ws.on('error', (err) => slog('warn', 'net', `Erreur socket ${conn.ip}: ${err.message}`, conn.user));

    if (isMonitor) {
      monitors.add(conn);
      send(conn, { t: 'logs', list: logs.slice(-500) });
      send(conn, snapshot());
      if (isAdmin) {
        admins.add(conn);
        for (const m of admin.initMessages()) send(conn, m);
        send(conn, { t: 'admin:level', meta: isMeta });   // lot 3 : niveau « modèle » (MetaAdmin) ou administration ordinaire
      }
    }
  });
}
httpServer.on('upgrade', onUpgrade);

/* ----------------------------------------------------------- boucles temps */
// Diffusion des poses (uniquement celles qui ont changé) ; chaque client reçoit celles des autres.
setInterval(() => {
  const dirty = [...world.users.values()].filter((u) => u.poseDirty);
  if (!dirty.length) return;
  for (const target of world.users.values()) {
    if (target.actorKind === 'agent') continue;   // un agent n'a pas de client : il lit le monde directement
    const u = {};
    let any = false;
    for (const d of dirty) if (d.id !== target.id) { u[d.id] = d.pose; any = true; }
    if (any) send(target.conn, { t: 'poses', u });
  }
  for (const d of dirty) d.poseDirty = false;
}, 1000 / POSE_HZ);

// Les minuteries des moteurs existent toujours : le domaine peut changer à chaud, elles regardent le moteur EN SERVICE (sans moteur : ne font rien).
setInterval(() => { if (activity) track(() => activity.tick()); }, 1000);   // délais limites, étapes bloquées, faisabilité

setInterval(() => { if (agents) trackAgents(() => agents.tick()); }, 100);   // agents : marche, poses, décisions (budget par tick)

setInterval(() => { if (behavior?.usesTime) behavior.tick(); }, 250);   // événement « time » : seulement si une machine active en a besoin

setInterval(() => {
  stats.inPerSec = stats.in; stats.outPerSec = stats.out; stats.in = 0; stats.out = 0;
}, 1000);

setInterval(() => {
  if (!monitors.size) return;
  const s = JSON.stringify(snapshot());
  for (const m of monitors) send(m, s);
}, 500);

// Détection des connexions mortes (casque éteint, wifi coupé…)
setInterval(() => {
  for (const [ws, conn] of connByWs) {
    if (!conn.alive) { ws.terminate(); continue; }
    conn.alive = false;
    ws.ping();
  }
}, 15000);

/* ------------------------------------------------------------------ start */
if (agents) trackAgents(() => agents.startScene());   // les agents de la scène (autoStart) entrent AVANT toute connexion : tout ce dont handleClientMessage a besoin est défini plus haut
const lan = lanAddresses();
const { key, cert, reused } = await ensureCert(path.join(ROOT, 'certs'), lan.map((l) => l.address));
const httpsServer = https.createServer({ key, cert }, requestHandler);
httpsServer.on('upgrade', onUpgrade);

// Port occupé (ou interdit) : message clair et sortie en erreur, au lieu d’un « uncaughtException » suivi d’un processus vivant qui n’écoute rien
function onListenError(proto, port) {
  const portVar = proto === 'HTTPS' ? 'HTTPS_PORT' : 'HTTP_PORT';
  return (err) => {
    const b = '\x1b[1m', r = '\x1b[0m';
    if (err?.code === 'EADDRINUSE') {
      console.error(`\n${b}Impossible de démarrer : le port ${proto} ${port} est déjà utilisé${r} (adresse ${BIND_HOST}).`);
      console.error(`  Un autre serveur XR multi est probablement déjà lancé : fermez-le, ou choisissez d’autres ports (variable ${portVar}, par exemple ${portVar}=${proto === 'HTTPS' ? 8444 : 8081}).\n`);
    } else if (err?.code === 'EACCES') {
      console.error(`\n${b}Impossible de démarrer : le port ${proto} ${port} n’est pas autorisé${r} (adresse ${BIND_HOST}). Choisissez un port supérieur à 1024 (variable ${portVar}).\n`);
    } else {
      console.error(`\n${b}Impossible de démarrer : erreur sur le port ${proto} ${port}${r} : ${err?.message || err}\n`);
    }
    process.exit(1);
  };
}
httpServer.on('error', onListenError('HTTP', HTTP_PORT));
httpsServer.on('error', onListenError('HTTPS', HTTPS_PORT));
httpServer.listen(HTTP_PORT, BIND_HOST);
httpsServer.listen(HTTPS_PORT, BIND_HOST, () => {
  const b = '\x1b[1m', r = '\x1b[0m', g = '\x1b[32m';
  console.log(`\n${b}Serveur XR multi-utilisateurs${r}  (certificat ${reused ? 'réutilisé' : 'généré'})`);
  console.log('\n  Casques / clients (même wifi) :');
  if (!lan.length) console.log('    (aucune interface réseau détectée)');
  for (const l of lan) console.log(`    ${g}https://${l.address}:${HTTPS_PORT}${r}   (${l.name})`);
  console.log(`\n  Monitoring (machine serveur) : ${g}http://localhost:${HTTP_PORT}/monitor${r}`);
  console.log(`  Administration de la scène   : ${g}http://localhost:${HTTP_PORT}/admin${r}   (données : ${DATA_DIR})`);
  console.log(`  Client local de test         : ${g}http://localhost:${HTTP_PORT}/${r}\n`);
  slog('info', 'server', `Démarré — HTTPS :${HTTPS_PORT}, HTTP :${HTTP_PORT}, ${world.objects.size} objets`);
  if (domain.active) {
    slog('info', 'server', `Domaine « ${domain.id} » chargé (${domain.instantiable().length} classes instanciables) : ${domain.source.model}`);
    for (const w of domain.warnings) slog('warn', 'server', `Modèle : ${w.file} — ${w.path} : ${w.msg}`);
    logRights(domain);
    slog('info', 'server', behavior ? `Comportements : machine(s) active(s) ${[...behavior.machines.keys()].join(', ')} — la sélection est exécutée par le modèle` : 'Comportements : aucune machine active — règles de sélection intégrées');
    if (resetBackup) slog('info', 'server', `DOMAIN_RESET=1 : le monde repart de l’état initial du domaine ; l’ancien world.json est sauvegardé dans backups/${resetBackup}`);
    else if (savedWorld && savedWorld.domain !== domain.id) slog('warn', 'server', `world.json n’a pas été écrit pour ce domaine (${savedWorld.domain ?? 'aucun'}) : ses objets sans classe connue sont de classe Legacy ; relancez avec DOMAIN_RESET=1 (ou changez de domaine dans l’administration, avec l’état « scène ») pour repartir de la scène du domaine`);
  }
  if (activity) {
    slog('info', 'server', `Procédures : ${[...activity.procs.values()].map((x) => `${x.id} (${x.mode}${x.autoStart ? ', démarrage automatique' : ''}${x.enforce ? ', imposée' : ''})`).join(', ')}`);
    for (const w of activity.warnings) slog('warn', 'server', `Procédures : ${w}`);
  }
  if (agents && (agents.count || agents.declared.length)) {   // rien dans le journal tant qu'aucun agent n'est déclaré par la scène (comportement d'avant)
    slog('info', 'server', `Agents : classe(s) ${[...agents.classes.keys()].join(', ')} ; ${agents.count} agent(s) démarré(s) ${[...agents.agents.values()].map((a) => `${a.name} [${a.cls.id}, mode ${a.mode}, graine ${a.seed}]`).join(', ')}`);
    for (const w of agents.warnings) slog('warn', 'server', `Agents : ${w}`);
  }
  for (const note of world.notes.slice(0, 10)) slog('warn', 'server', note);
  if (domain.active) for (const o of world.objects.values()) if (o.model && !store.models.has(o.model)) slog('warn', 'server', `${o.id} (${o.label}) : le modèle ${o.model} est absent de la bibliothèque`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { console.log('\nArrêt…'); if (rec.active) rec.stop('shutdown'); process.exit(0); });
}
process.on('uncaughtException', (err) => slog('error', 'server', `uncaughtException: ${err.stack || err}`));
process.on('unhandledRejection', (err) => slog('error', 'server', `unhandledRejection: ${err?.stack || err}`));
