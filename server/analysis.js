// Analyse d'un enregistrement de session : fonctions PURES (aucune lecture de fichier, aucun réseau, aucune horloge).
// Elles prennent des événements et rendent des nombres : on peut donc les tester sur des données écrites à la main.
//
// Format d'un enregistrement (JSON Lines, un objet JSON par ligne) :
//   {"type":"meta","v":1,"id","name","startedAt"}                       en-tête
//   {"type":"objects","ts","objects":[{id,label,kind,category,selectable,p,s}]}   état de la scène au démarrage
//   {"ts":1234,"e":"join","uid","name","color","device","existing"}     un joueur arrive (existing : déjà là au démarrage)
//   {"ts","e":"leave","uid","released":[ids]}                           il part (ses sélections sont libérées)
//   {"ts","e":"select"|"deselect","uid","obj"}                          sélection acceptée par le serveur ; `from` (select) : l'ancien propriétaire
//                                                                       dont l'objet est PRIS ; `cause:"takeover"` (deselect) : sa sélection prend fin par cette prise
//   {"ts","e":"hover","uid","ids":[objets pointés]}                       survol (à chaque changement)
//   {"ts","e":"deny","uid","obj","reason","action"}                     sélection refusée
//   {"ts","e":"pose","uid","p":[x,y,z],"yaw"}                           position de la tête (≈ 5 Hz), yaw en degrés (0 = vers -Z)
//   {"ts","e":"teleport","uid","x","z","via"}                           téléportation
//   {"ts","e":"mode"|"rename"|"error"|"scene", ...}                     autres événements
//   {"ts","e":"domain.change","op","state","from","to","backup","objects":[{id,label}]}   changement de domaine à chaud pendant la session (lot 1) : les
//                                                                       sélections ouvertes sont closes (deselect, cause "domain-change"), les procédures
//                                                                       en cours se terminent avec le statut "domain-changed" ; l'analyse y gagne `domainChanges`
//   {"type":"end","ts","reason"}                                        fin
// Procédures (phase 3, seulement avec un domaine qui en déclare ; voir docs/10-activites-et-procedures.md) :
//   {"type":"procedures","ts","procedures":[{id,mode,entry,steps:[{id,role,action,on?,next}]}]}   le modèle, en tête
//   {"ts","e":"procedure.start","runId","procedureId","mode","actors":[ActorRef],"entry"}          une exécution commence (existing : déjà en cours)
//   {"ts","e":"step.start","runId","procedureId","step","role","actor?","pre":{ok,missing?}}        une étape devient active
//   {"ts","e":"step.ready"|"step.blocked"|"step.attempt"|"step.detour", ...}                       faisable / bloquée / essai raté / détour
//   {"ts","e":"step.end","runId","procedureId","step","role","actor","pre","post","durationMs"}    étape accomplie ; `unchanged:true` (aussi sur step.attempt) : réglage accepté sans changement
//                                                                                              de valeur (docs/10 § 3) : aucun événement `param` ne l'accompagne
//   {"ts","e":"procedure.end","runId","procedureId","status","actors","durationMs","pending?"}     success | stopped | abandoned | timeout
// ActorRef = { kind: 'human' | 'agent', id } : l'analyse distingue les humains des agents.
// Appareil (lot A, docs/15-appareil-utilisateur-systeme.md) : `join`, `mode` et `system` portent `kind` (computer | smartphone | tablet | xr-headset | other) et `caps`
// quand le client les a déclarés ; `system` = la classe d'appareil change en cours de session. Jamais l'agent utilisateur complet ni un modèle de casque. Sans ces champs
// (client ancien), l'analyse ne produit ni `system`, ni `modeSec`, ni `byDevice`, ni colonnes d'appareil : les sorties sont celles d'avant.
// Agents (phase 4, docs/11-agents.md) : tout événement d'un agent porte `actorKind: 'agent'` (même format que celui d'un humain) ; `agent.msg` (message
// request / inform), `agent.state` (état de la machine d'un agent). Sans agent, rien ne change : ni champ, ni colonne.

export const DEFAULTS = {
  stepMs: 1000,        // pas de rééchantillonnage des trajectoires : lisse le tremblement de la tête
  minStepM: 0.05,      // un pas plus court que cela est du bruit (tête qui bouge un peu), pas de la marche
  idleDispM: 0.15,     // sous ce déplacement par pas : le joueur est immobile
  minIdleRunS: 2,      // une immobilité compte à partir de cette durée (en secondes)
  maxSpeed: 8,         // m/s : au-delà, un déplacement est un « saut » (téléportation, sans événement associé)
  gapMs: 5000,         // sans nouvelle position pendant ce temps : le joueur n'est pas observé (déconnexion, onglet en veille)
  teleportTolMs: 600,  // tolérance entre l'événement « teleport » et le saut de position correspondant
};

import { simulatedDevice } from '../public/js/system.js';   // lot D : le mode d'un appareil simulé (vocabulaire fermé, module pur)

const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

/* ------------------------------------------------------------------ lecture */
/** Texte JSON Lines -> { meta, objects, events, end }. Les lignes illisibles sont ignorées (fichier tronqué par un arrêt brutal). */
export function parseRecording(text) {
  const rec = { meta: null, objects: [], procedures: [], events: [], end: null, badLines: 0 };
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { rec.badLines++; continue; }
    if (o.type === 'meta') rec.meta = o;
    else if (o.type === 'objects') rec.objects = o.objects ?? [];
    else if (o.type === 'procedures') {   // plusieurs lignes possibles : un changement de domaine en cours de session ajoute les procédures du nouveau domaine (lot 1)
      const known = new Map(rec.procedures.map((d) => [d.id, d]));
      for (const d of Array.isArray(o.procedures) ? o.procedures : []) if (d && typeof d.id === 'string') known.set(d.id, d);
      rec.procedures = [...known.values()];
    }
    else if (o.type === 'end') rec.end = o;
    else if (typeof o.e === 'string' && Number.isFinite(o.ts)) rec.events.push(o);
  }
  rec.events.sort((a, b) => a.ts - b.ts);   // l'ordre d'écriture est déjà chronologique ; on se protège d'un fichier assemblé à la main
  return rec;
}

/** Position horizontale d'un joueur au cours du temps : [{ts, x, z}]. */
export function trackOf(events, uid) {
  return events.filter((e) => e.e === 'pose' && e.uid === uid && Array.isArray(e.p)).map((e) => ({ ts: e.ts, x: e.p[0], z: e.p[2] }));
}

/**
 * Rééchantillonne une trajectoire à pas fixe (« maintien d'ordre zéro » : la position d'un instant est la dernière connue).
 * Un instant situé DANS un trou (deux positions consécutives espacées de plus de gapMs : déconnexion, onglet en veille)
 * est marqué `null` : le joueur n'était pas observé, on ne devine pas où il était ni s'il bougeait.
 * @returns {({ts:number, x:number, z:number} | null)[]}
 */
export function resample(track, { stepMs = DEFAULTS.stepMs, gapMs = DEFAULTS.gapMs } = {}) {
  if (track.length < 2) return [];
  const out = [];
  let i = 0;
  for (let t = track[0].ts; t <= track[track.length - 1].ts; t += stepMs) {
    while (i + 1 < track.length && track[i + 1].ts <= t) i++;
    const next = track[i + 1];
    const inGap = t > track[i].ts && next && next.ts - track[i].ts > gapMs;
    out.push(inGap ? null : { ts: t, x: track[i].x, z: track[i].z });
  }
  return out;
}

/* ----------------------------------------------------------------- distance */
/**
 * « Recoud » une trajectoire au niveau des téléportations : à chaque saut, les positions suivantes sont décalées du vecteur du
 * saut, comme si le joueur avait continué à marcher depuis son point de départ. On obtient ainsi la trajectoire de MARCHE seule,
 * et la longueur de chaque saut séparément (sans « perdre » la marche qui précède ou suit le saut dans la même seconde).
 * Un saut est : (a) un événement « teleport » + un déplacement > 0,5 m entre deux positions voisines ; ou (b) un déplacement
 * dont la vitesse dépasse maxSpeed (réapparition, perte de suivi…), compté dans `jumps`.
 */
export function stitchTeleports(track, teleportTimes = [], opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const jumpAt = new Map();                                  // indice de la position d'arrivée -> { d, labeled }
  const step = (i) => ({ d: Math.hypot(track[i].x - track[i - 1].x, track[i].z - track[i - 1].z), dt: (track[i].ts - track[i - 1].ts) / 1000 });
  for (const tt of teleportTimes) {                           // (a) événements : on retient le plus grand déplacement dans la fenêtre
    let best = -1, bd = 0.5;
    for (let i = 1; i < track.length; i++) {
      if (tt < track[i - 1].ts - o.teleportTolMs || tt > track[i].ts + o.teleportTolMs) continue;
      const d = step(i).d;
      if (d > bd) { bd = d; best = i; }
    }
    if (best > 0) jumpAt.set(best, { d: bd, labeled: true });
  }
  for (let i = 1; i < track.length; i++) {                    // (b) sauts sans événement : trop rapides pour être de la marche
    const { d, dt } = step(i);
    if (!jumpAt.has(i) && dt > 0 && dt * 1000 <= o.gapMs && d / dt > o.maxSpeed) jumpAt.set(i, { d, labeled: false });
  }
  const out = [];
  let ox = 0, oz = 0, jumpM = 0, unlabeled = 0;
  track.forEach((p, i) => {
    const j = jumpAt.get(i);
    if (j) { ox += p.x - track[i - 1].x; oz += p.z - track[i - 1].z; jumpM += j.d; if (!j.labeled) unlabeled++; }
    out.push({ ts: p.ts, x: p.x - ox, z: p.z - oz });
  });
  return { track: out, jumpM, jumps: unlabeled };
}

/**
 * Distance parcourue sur le sol (plan horizontal : se baisser ne compte pas).
 *  - `walkedM`   : marche réelle, mesurée sur la trajectoire recousue (voir stitchTeleports) ;
 *  - `teleportM` : distance « sautée » par les téléportations, comptée À PART (ce n'est pas du déplacement physique) ;
 *  - `teleports` : nombre d'événements de téléportation ;
 *  - `jumps`     : sauts de position sans événement associé.
 * La marche est mesurée par pas d'une seconde (les petits tremblements de la tête s'annulent), y compris le dernier pas partiel.
 * @param {{ts:number,x:number,z:number}[]} track
 * @param {number[]} teleportTimes  horodatages des événements « teleport » du joueur
 */
export function distanceTravelled(track, teleportTimes = [], opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const { track: walk, jumpM, jumps } = stitchTeleports(track, teleportTimes, o);
  const steps = resample(walk, o);
  let walkedM = 0;
  const add = (a, b) => { const d = Math.hypot(b.x - a.x, b.z - a.z); if (d >= o.minStepM) walkedM += d; };   // sous minStepM : tremblement
  for (let k = 1; k < steps.length; k++) if (steps[k - 1] && steps[k]) add(steps[k - 1], steps[k]);
  // dernier pas PARTIEL : entre la dernière seconde entière et la dernière position (sinon jusqu'à 1 s de marche serait perdue)
  const tail = steps[steps.length - 1], last = walk[walk.length - 1];
  if (tail && last && last.ts > tail.ts) add(tail, last);
  return { walkedM: round(walkedM), teleportM: round(jumpM), teleports: teleportTimes.length, jumps, totalM: round(walkedM + jumpM) };
}

/* ------------------------------------------------------------ temps immobile */
/**
 * Temps passé immobile : par pas d'une seconde, le joueur est immobile si sa position a bougé de moins de `idleDispM`.
 * Seules les immobilités d'au moins `minIdleRunS` secondes comptent (s'arrêter une demi-seconde n'est pas être immobile).
 * La rotation de la tête ne compte pas : on peut regarder autour de soi en restant immobile.
 * @returns {{idleSec:number, activeSec:number, idleRatio:number, periods:number, longestSec:number, runs:{startTs:number,endTs:number,sec:number}[]}}
 */
export function idleTime(track, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const steps = resample(track, o);
  const stepS = o.stepMs / 1000;
  let activeSec = 0, idleSec = 0, longest = 0;
  const runs = [];
  let run = null;
  const closeRun = () => {
    if (run && run.sec >= o.minIdleRunS) { runs.push(run); idleSec += run.sec; longest = Math.max(longest, run.sec); }
    else if (run) activeSec += run.sec;                    // un arrêt trop court est de l'activité
    run = null;
  };
  for (let k = 1; k < steps.length; k++) {
    const a = steps[k - 1], b = steps[k];
    if (!a || !b) { closeRun(); continue; }                // pas observé : ni actif ni immobile
    const idle = Math.hypot(b.x - a.x, b.z - a.z) < o.idleDispM;
    if (idle) {
      if (!run) run = { startTs: a.ts, endTs: a.ts, sec: 0 };
      run.endTs = b.ts; run.sec += stepS;
    } else { closeRun(); activeSec += stepS; }
  }
  closeRun();
  const seen = idleSec + activeSec;
  return { idleSec: round(idleSec, 2), activeSec: round(activeSec, 2), idleRatio: seen ? round(idleSec / seen, 3) : 0, periods: runs.length, longestSec: round(longest, 2), runs };
}

/* ---------------------------------------------------------------- sélections */
/**
 * Les sélections d'UN joueur, avec leur durée.
 * Une sélection commence à « select », finit à « deselect » — ou, si le joueur part ou si l'enregistrement s'arrête avant,
 * à ce moment-là (`closedBy` le précise : on ne perd pas une sélection ouverte, on la borne).
 * @param {object[]} events tous les événements (triés)
 * @param {string} uid
 * @param {number} endTs fin de l'enregistrement
 */
export function selectionStats(events, uid, endTs, labelOf = (id) => id) {
  const open = new Map();                                  // objet -> ts de début
  const sessions = [];
  let denied = 0, takeovers = 0;
  const close = (obj, ts, closedBy) => {
    const start = open.get(obj);
    if (start === undefined) return;
    open.delete(obj);
    sessions.push({ obj, label: labelOf(obj), startTs: start, endTs: ts, sec: round((ts - start) / 1000, 3), closedBy });
  };
  for (const e of events) {
    if (e.uid !== uid) continue;
    if (e.e === 'select' && !open.has(e.obj)) { open.set(e.obj, e.ts); if (e.from) takeovers++; }
    else if (e.e === 'deselect') close(e.obj, e.ts, e.cause ?? 'deselect');          // cause : « takeover » si un autre joueur a pris l'objet
    else if (e.e === 'deny') denied++;
    else if (e.e === 'leave') for (const obj of [...open.keys()]) close(obj, e.ts, 'leave');
  }
  for (const obj of [...open.keys()]) close(obj, endTs, 'end');
  sessions.sort((a, b) => a.startTs - b.startTs);

  const byObjectMap = new Map();
  for (const s of sessions) {
    const o = byObjectMap.get(s.obj) ?? { id: s.obj, label: s.label, count: 0, totalSec: 0, maxSec: 0 };
    o.count++; o.totalSec += s.sec; o.maxSec = Math.max(o.maxSec, s.sec);
    byObjectMap.set(s.obj, o);
  }
  const byObject = [...byObjectMap.values()]
    .map((o) => ({ ...o, totalSec: round(o.totalSec, 2), avgSec: round(o.totalSec / o.count, 2), maxSec: round(o.maxSec, 2) }))
    .sort((a, b) => b.count - a.count || b.totalSec - a.totalSec || a.id.localeCompare(b.id));
  const total = sessions.reduce((t, s) => t + s.sec, 0);
  const joinTs = events.find((e) => e.e === 'join' && e.uid === uid)?.ts;
  return {
    count: sessions.length,
    distinctObjects: byObject.length,
    totalHoldSec: round(total, 2),
    avgHoldSec: sessions.length ? round(total / sessions.length, 2) : 0,
    maxHoldSec: sessions.length ? round(Math.max(...sessions.map((s) => s.sec)), 2) : 0,
    denied,
    takeovers,                                                          // fois où CE joueur a pris l'objet d'un autre
    lostToTakeover: sessions.filter((x) => x.closedBy === 'takeover').length,   // fois où un autre lui a pris un objet
    firstSelectionAfterJoinSec: sessions.length && joinTs !== undefined ? round((sessions[0].startTs - joinTs) / 1000, 2) : null,
    byObject, sessions,
  };
}

/**
 * Survol : combien de temps un joueur a POINTÉ des objets (au moins un), et lesquels. Un survol commence quand l'objet entre dans
 * `ids` et finit quand il en sort, quand le joueur part, ou à la fin de l'enregistrement.
 */
export function hoverStats(events, uid, endTs, labelOf = (id) => id) {
  const open = new Map();                                  // objet -> début
  const per = new Map();                                   // objet -> { count, totalSec }
  const intervals = [];
  const close = (id, ts) => {
    const st = open.get(id);
    if (st === undefined) return;
    open.delete(id);
    const o = per.get(id) ?? { id, label: labelOf(id), count: 0, totalSec: 0 };
    o.count++; o.totalSec += (ts - st) / 1000; per.set(id, o);
    intervals.push([st, ts]);
  };
  for (const e of events) {
    if (e.uid !== uid) continue;
    if (e.e === 'hover') {
      const now = new Set(e.ids ?? []);
      for (const id of [...open.keys()]) if (!now.has(id)) close(id, e.ts);
      for (const id of now) if (!open.has(id)) open.set(id, e.ts);
    } else if (e.e === 'leave') for (const id of [...open.keys()]) close(id, e.ts);
  }
  for (const id of [...open.keys()]) close(id, endTs);
  // temps pendant lequel le joueur pointait AU MOINS un objet (union des intervalles : deux manettes ne comptent pas double)
  intervals.sort((a, b) => a[0] - b[0]);
  let any = 0, curS = null, curE = null;
  for (const [a, b] of intervals) {
    if (curE === null || a > curE) { if (curE !== null) any += curE - curS; curS = a; curE = b; } else curE = Math.max(curE, b);
  }
  if (curE !== null) any += curE - curS;
  const byObject = [...per.values()].map((o) => ({ ...o, totalSec: round(o.totalSec, 2) })).sort((a, b) => b.totalSec - a.totalSec || a.id.localeCompare(b.id));
  return { totalSec: round(any / 1000, 2), distinctObjects: byObject.length, byObject };
}

/** Quels objets ont été sélectionnés, combien de fois, par combien de joueurs, pendant combien de temps (tous joueurs confondus). */
export function selectedObjectsOccurrence(perUserSelections) {
  const m = new Map();
  for (const [uid, sel] of perUserSelections) {
    for (const s of sel.sessions) {
      const o = m.get(s.obj) ?? { id: s.obj, label: s.label, count: 0, totalSec: 0, users: new Set() };
      o.count++; o.totalSec += s.sec; o.users.add(uid);
      m.set(s.obj, o);
    }
  }
  return [...m.values()]
    .map((o) => ({ id: o.id, label: o.label, count: o.count, users: o.users.size, totalSec: round(o.totalSec, 2), avgSec: round(o.totalSec / o.count, 2) }))
    .sort((a, b) => b.count - a.count || b.totalSec - a.totalSec || a.id.localeCompare(b.id));
}

/* ---------------------------------------------------------------- procédures */
const PROC_EVENTS = new Set(['procedure.start', 'procedure.end', 'step.start', 'step.ready', 'step.end', 'step.attempt', 'step.detour', 'step.blocked']);
const mean = (xs) => (xs.length ? round(xs.reduce((t, x) => t + x, 0) / xs.length, 2) : null);
const stats = (xs) => ({ n: xs.length, mean: mean(xs), min: xs.length ? round(Math.min(...xs), 2) : null, max: xs.length ? round(Math.max(...xs), 2) : null });

/**
 * Analyse des PROCÉDURES (phase 3) : une exécution = un `runId`. Pour chaque exécution : réussite, durée totale, durée de chaque étape, ORDRE RÉEL
 * des étapes, détours (étape répétée, étape pas encore active, action hors modèle, mauvais rôle), essais ratés, BLOCAGES (une étape active dont
 * la précondition n'a jamais été satisfaite) ; puis, par procédure, par acteur et par genre d'acteur (humain / agent).
 * Les durées viennent des horodatages des événements (jamais d'une horloge). null s'il n'y a aucun événement de procédure.
 * @param {object[]} events événements triés ; @param {object[]} defs `rec.procedures` ; @param {number} endTs fin de l'enregistrement
 * @param {(ref:{kind:string,id:string})=>string} nameOf
 */
export function procedureStats(events, defs, endTs, nameOf = (r) => r.id) {
  if (!events.some((e) => PROC_EVENTS.has(e.e))) return null;
  const defOf = new Map((defs ?? []).map((d) => [d.id, d]));
  const enforced = new Set((defs ?? []).filter((d) => d.enforceSteps).map((d) => d.id));   // lot M2 : procédures IMPOSÉES (champs de refus seulement pour elles)
  const runs = new Map();
  const get = (e) => {
    let r = runs.get(e.runId);
    if (!r) { r = { runId: e.runId, procedureId: e.procedureId, mode: e.mode ?? defOf.get(e.procedureId)?.mode ?? 'individual', actors: [], startTs: e.ts, endTs: null, status: null, existing: false, steps: [], open: new Map(), detours: [], attempts: 0, pending: null, refusals: [] }; runs.set(e.runId, r); }
    return r;
  };
  const instance = (r, e) => { const i = { step: e.step, role: e.role ?? null, actor: e.actor ?? r.actors[0] ?? null, startTs: e.ts, readyTs: null, endTs: null, attempts: 0, blocked: false, preAtStart: e.pre ?? null, pre: null, post: null, partial: false }; r.steps.push(i); r.open.set(e.step, i); return i; };
  for (const e of events) {
    // lot M2 : un refus d'une procédure imposée (événement `deny`, cause « procedure ») est rattaché à son exécution et aux étapes alors actives
    if (e.e === 'deny' && e.cause === 'procedure' && typeof e.runId === 'string') {
      const r = runs.get(e.runId);
      if (!r) continue;
      const steps = Array.isArray(e.steps) ? e.steps.filter((s) => typeof s === 'string').slice(0, 20) : [];
      r.refusals.push({ ts: e.ts, uid: e.uid ?? null, action: e.action ?? null, obj: e.obj ?? null, steps, step: e.step ?? null, property: e.property ?? null, device: e.device?.kind ?? null });
      for (const s of steps) { const i = r.open.get(s); if (i) i.refusals = (i.refusals ?? 0) + 1; }
      continue;
    }
    if (!PROC_EVENTS.has(e.e) || !e.runId) continue;
    const r = get(e);
    if (e.e === 'procedure.start') { r.actors = e.actors ?? []; r.startTs = e.startedAtRun ?? e.ts; r.existing = !!e.existing; if (e.mode) r.mode = e.mode; }
    else if (e.e === 'step.start') { const i = instance(r, e); if (e.pre?.ok) i.readyTs = e.ts; if (e.existing) i.partial = true; }
    else if (e.e === 'step.ready') { const i = r.open.get(e.step); if (i && i.readyTs === null) i.readyTs = e.ts; }
    else if (e.e === 'step.attempt') { const i = r.open.get(e.step); if (i) i.attempts++; r.attempts++; }
    else if (e.e === 'step.blocked') { const i = r.open.get(e.step); if (i) i.blocked = true; }
    else if (e.e === 'step.detour') r.detours.push({ ts: e.ts, kind: e.kind, step: e.step ?? null, actor: e.actor ?? null, via: e.via ?? null, property: e.property ?? null, entity: e.entity ?? null });
    else if (e.e === 'step.end') {
      const i = r.open.get(e.step) ?? instance(r, { ...e, ts: e.ts - (e.durationMs ?? 0) });
      r.open.delete(e.step);
      i.endTs = e.ts; i.actor = e.actor ?? i.actor; i.pre = e.pre ?? null; i.post = e.post ?? null; i.via = e.via ?? null; i.entity = e.entity ?? null;
      if (e.device) { i.device = e.device; r.hasDev = true; }   // lot D : l'appareil de l'acteur quand il a accompli une étape qui en EXIGE un
      if (i.readyTs === null) i.readyTs = i.startTs;
    } else if (e.e === 'procedure.end') { r.endTs = e.ts; r.status = e.status; r.pending = e.pending ?? null; if (e.actors?.length) r.actors = e.actors; }
  }
  const actorKey = (a) => `${a?.kind ?? 'human'}:${a?.id}`;
  const out = [];
  for (const r of runs.values()) {
    const interrupted = r.status === null;
    if (interrupted) { r.status = 'interrupted'; r.endTs = endTs; }
    const def = defOf.get(r.procedureId);
    const done = r.steps.filter((i) => i.endTs !== null);
    const order = done.slice().sort((a, b) => a.endTs - b.endTs).map((i) => i.step);
    const counts = new Map();
    for (const st of order) counts.set(st, (counts.get(st) ?? 0) + 1);
    // blocages : étapes encore actives à la fin, jamais faisables (procedure.end.pending, à défaut l'état de l'étape)
    const blocked = r.steps.filter((i) => i.endTs === null && i.readyTs === null).map((i) => {
      const p = r.pending?.find((x) => x.step === i.step);
      return { step: i.step, role: i.role, missing: p?.missing ?? i.preAtStart?.missing ?? [], sec: round((r.endTs - i.startTs) / 1000, 2) };
    });
    const detourKinds = {};
    for (const d of r.detours) detourKinds[d.kind] = (detourKinds[d.kind] ?? 0) + 1;
    const actors = r.actors.map((a) => ({ kind: a.kind, id: a.id, name: nameOf(a) }));
    const isEnf = enforced.has(r.procedureId);
    // lot M2 : l'appareil d'un refus = la classe déclarée par l'acteur ; un agent sans appareil simulé : « agent » ; sinon « undeclared »
    const devOf = (x) => x.device ?? (r.actors.find((a) => a.id === x.uid)?.kind === 'agent' ? 'agent' : 'undeclared');
    out.push({
      runId: r.runId, procedureId: r.procedureId, mode: r.mode, actors, status: r.status, success: r.status === 'success',
      startTs: r.startTs, endTs: r.endTs, durationSec: round((r.endTs - r.startTs) / 1000, 2), partial: r.existing,
      stepsDone: done.length, stepsInModel: def?.steps?.length ?? null,
      order, repeated: [...counts].filter(([, n]) => n > 1).map(([st]) => st),
      detours: r.detours.length, detourKinds, detourList: r.detours, attempts: r.attempts, blocked,
      preViolations: done.filter((i) => i.pre && i.pre.ok === false).length,
      ...(r.hasDev ? { offDevice: done.filter((i) => i.device && i.device.ok === false).length } : {}),   // lot D : étapes accomplies depuis un appareil qui ne convenait pas (seulement si le domaine en exige un)
      ...(isEnf ? { refusals: r.refusals.length, refusalList: r.refusals.slice(0, 200).map((x) => ({ ...x, device: devOf(x) })) } : {}),   // lot M2 : seulement pour une procédure imposée
      steps: r.steps.map((i) => ({
        step: i.step, role: i.role, actor: i.actor ? { kind: i.actor.kind, id: i.actor.id, name: nameOf(i.actor) } : null, startTs: i.startTs, endTs: i.endTs,
        done: i.endTs !== null, sec: i.endTs !== null ? round((i.endTs - i.startTs) / 1000, 2) : null,
        waitSec: i.readyTs !== null ? round((i.readyTs - i.startTs) / 1000, 2) : null, ready: i.readyTs !== null,
        attempts: i.attempts, blocked: i.blocked || (i.endTs === null && i.readyTs === null), preOk: i.pre ? i.pre.ok !== false : null, partial: i.partial,
        ...(i.device ? { device: i.device } : {}),
        ...(isEnf ? { refusals: i.refusals ?? 0 } : {}),   // lot M2 : refus pendant que cette étape était active
      })),
    });
  }
  out.sort((a, b) => a.startTs - b.startTs || a.runId.localeCompare(b.runId, undefined, { numeric: true }));

  // agrégats par procédure
  const byProc = new Map();
  for (const run of out) { if (!byProc.has(run.procedureId)) byProc.set(run.procedureId, []); byProc.get(run.procedureId).push(run); }
  const summarize = (list) => {
    const ok = list.filter((x) => x.success);
    return { runs: list.length, success: ok.length, successRate: list.length ? round(ok.length / list.length, 3) : null, durationSec: stats(ok.map((x) => x.durationSec)), detours: list.reduce((t, x) => t + x.detours, 0), blocked: list.filter((x) => x.blocked.length).length, attempts: list.reduce((t, x) => t + x.attempts, 0), ...(list.some((x) => x.offDevice !== undefined) ? { offDevice: list.reduce((t, x) => t + (x.offDevice ?? 0), 0) } : {}), ...(list.some((x) => x.refusals !== undefined) ? { refusals: list.reduce((t, x) => t + (x.refusals ?? 0), 0) } : {}) };
  };
  const procedures = [...byProc].map(([id, runsOf]) => {
    const def = defOf.get(id);
    const stepIds = def?.steps?.map((s) => s.id) ?? [...new Set(runsOf.flatMap((r) => r.steps.map((s) => s.step)))];
    const stepStats = stepIds.map((sid) => {
      const inst = runsOf.flatMap((r) => r.steps.filter((i) => i.step === sid));
      const doneI = inst.filter((i) => i.done);
      return { step: sid, role: def?.steps?.find((s) => s.id === sid)?.role ?? inst[0]?.role ?? null, started: inst.length, completed: doneI.length, sec: stats(doneI.map((i) => i.sec)), waitSec: mean(inst.filter((i) => i.waitSec !== null).map((i) => i.waitSec)), attempts: inst.reduce((t, i) => t + i.attempts, 0), blocked: inst.filter((i) => i.blocked && !i.done).length, preViolations: doneI.filter((i) => i.preOk === false).length, ...(inst.some((i) => i.device) ? { offDevice: doneI.filter((i) => i.device && i.device.ok === false).length } : {}), ...(enforced.has(id) ? { refusals: inst.reduce((t, i) => t + (i.refusals ?? 0), 0) } : {}) };
    });
    // lot M2 : refus d'une procédure imposée, par étape attendue (une fois par étape alors active), par appareil et par action
    const refusalStats = () => {
      const all = runsOf.flatMap((r) => r.refusalList ?? []);
      const count = (key) => { const m = {}; for (const x of all) for (const k of [].concat(key(x))) m[k] = (m[k] ?? 0) + 1; return m; };
      return { total: all.length, byStep: count((x) => (x.steps.length ? x.steps : ['(aucune)'])), byDevice: count((x) => x.device), byAction: count((x) => x.action ?? '?') };
    };
    const byActorMap = new Map();
    for (const r of runsOf) for (const a of r.actors) { if (!byActorMap.has(actorKey(a))) byActorMap.set(actorKey(a), { actor: { kind: a.kind, id: a.id }, name: a.name, runs: [] }); byActorMap.get(actorKey(a)).runs.push(r); }
    const kinds = {};
    for (const r of runsOf) for (const k of new Set(r.actors.map((a) => a.kind))) (kinds[k] ??= []).push(r);
    return {
      id, mode: def?.mode ?? runsOf[0].mode, steps: def?.steps ?? null, ...summarize(runsOf), stepStats,
      ...(enforced.has(id) ? { enforceSteps: true, refusalStats: refusalStats() } : {}),
      byActor: [...byActorMap.values()].map((x) => ({ actor: x.actor, name: x.name, ...summarize(x.runs) })).sort((a, b) => a.actor.id.localeCompare(b.actor.id, undefined, { numeric: true })),
      byKind: Object.fromEntries(Object.entries(kinds).map(([k, l]) => [k, summarize(l)])),
      runList: runsOf,
    };
  });
  const { runs: runCount, ...total } = summarize(out);
  return { procedures, runs: out, runCount, ...total };
}

/* ------------------------------------------------------------------ ensemble */
/** Analyse complète d'un enregistrement (voir parseRecording). */
/**
 * Lot M3 : actions 3D exécutées par les machines (événements `scene` de cause « model » : add = spawn, remove = despawn, move, clip = playClip).
 * @returns {null|{spawn:number, despawn:number, move:number, clip:number, byClass:object, byObject:object[]}} null quand l'enregistrement n'en contient pas
 */
export function modelActionStats(events, labelOf = (id) => id) {
  const list = events.filter((e) => e.e === 'scene' && e.cause === 'model');
  if (!list.length) return null;
  const KIND = { add: 'spawn', remove: 'despawn', move: 'move', clip: 'clip' };
  const out = { spawn: 0, despawn: 0, move: 0, clip: 0, byClass: {}, byObject: [] };
  const classOf = new Map(), per = new Map();
  for (const e of list) {
    const k = KIND[e.op];
    if (!k || typeof e.id !== 'string') continue;
    out[k]++;
    if (e.op === 'add' && e.classId) { classOf.set(e.id, e.classId); out.byClass[e.classId] = (out.byClass[e.classId] ?? 0) + 1; }
    const o = per.get(e.id) ?? { id: e.id, label: null, spawn: 0, despawn: 0, move: 0, clip: 0 };
    o[k]++;
    per.set(e.id, o);
  }
  // durée de vie des objets apparus puis retirés pendant la session
  const born = new Map(list.filter((e) => e.op === 'add').map((e) => [e.id, e.ts]));
  for (const o of per.values()) {
    o.label = labelOf(o.id);
    if (classOf.has(o.id)) o.classId = classOf.get(o.id);
    const gone = list.find((e) => e.op === 'remove' && e.id === o.id);
    if (born.has(o.id) && gone) o.lifeSec = round((gone.ts - born.get(o.id)) / 1000, 2);
  }
  out.byObject = [...per.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return out;
}

export function analyze(rec, opts = {}) {
  let events = rec.events;
  // lot 3 : les sessions de test (billet « jouer en tant que ») portent `test: true` dans leur événement join ; `opts.excludeTest` les écarte de l'analyse
  const testUids = new Set(events.filter((e) => e.e === 'join' && e.test).map((e) => e.uid));
  if (opts.excludeTest && testUids.size) {
    events = events.filter((e) => !(e.uid && testUids.has(e.uid)) && !(e.actor?.id && testUids.has(e.actor.id)) && !(Array.isArray(e.actors) && e.actors.length && e.actors.every((a) => testUids.has(a?.id))));
  }
  const startTs = rec.meta?.startedAt ?? events[0]?.ts ?? 0;
  const endTs = rec.end?.ts ?? events[events.length - 1]?.ts ?? startTs;

  // libellés des objets : état initial, puis modifications de la scène pendant la session
  const labels = new Map((rec.objects ?? []).map((o) => [o.id, o.label]));
  for (const e of events) {
    if (e.e === 'scene' && e.id && e.label) labels.set(e.id, e.label);
    else if (e.e === 'domain.change' && Array.isArray(e.objects)) for (const o of e.objects) if (o?.id && o.label) labels.set(o.id, o.label);   // lot 1 : le nouveau monde
  }
  const labelOf = (id) => labels.get(id) ?? id;
  const domainChanges = events.filter((e) => e.e === 'domain.change').map((e) => ({ ts: e.ts, op: e.op ?? null, from: e.from ?? null, to: e.to ?? null }));

  // lot A : l'enregistrement contient-il des informations d'appareil ? (sinon : aucune sortie nouvelle, rien ne change)
  const hasSystem = events.some((e) => (e.e === 'join' || e.e === 'mode' || e.e === 'system') && typeof e.kind === 'string') || events.some((e) => e.e === 'join' && typeof e.simulates === 'string');   // lot D : un agent qui SIMULE un appareil suffit

  // les joueurs : tous ceux qui ont rejoint ou bougé
  const users = new Map();
  for (const e of events) {
    if (!e.uid) continue;
    const u = users.get(e.uid) ?? { id: e.uid, name: e.uid, color: null, device: null, joins: [], firstTs: e.ts, lastTs: e.ts, connectedMs: 0, _since: null, modes: [] };
    if (e.actorKind === 'agent') u.kind = 'agent';
    if (e.e === 'join') {
      u.name = e.name ?? u.name; u.color = e.color ?? u.color; u.device = e.device ?? u.device;
      if (e.test) u.test = true;
      if (e.forced) u.forced = true;   // lot D : appareil FORCÉ par un billet de test (jamais déclaré par le client)
      if (typeof e.simulates === 'string') u.simulates = e.simulates;   // lot D : appareil SIMULÉ par un agent (fixé par le modèle)
      u._since = e.existing ? startTs : e.ts;
    } else if (e.e === 'rename') u.name = e.name ?? u.name;
    else if (e.e === 'mode') u.modes.push({ ts: e.ts, mode: e.mode });
    else if (e.e === 'leave' && u._since !== null) { u.connectedMs += e.ts - u._since; u._since = null; }
    u.firstTs = Math.min(u.firstTs, e.ts); u.lastTs = Math.max(u.lastTs, e.ts);
    users.set(e.uid, u);
  }

  const perUserSelections = new Map();
  const out = [];
  for (const u of users.values()) {
    if (u._since !== null) u.connectedMs += endTs - u._since;     // encore connecté à la fin
    const track = trackOf(events, u.id);
    const tele = events.filter((e) => e.e === 'teleport' && e.uid === u.id).map((e) => e.ts);
    const selection = selectionStats(events, u.id, endTs, labelOf);
    perUserSelections.set(u.id, selection);
    const hover = hoverStats(events, u.id, endTs, labelOf);
    out.push({
      id: u.id, name: u.name, color: u.color, device: u.device, ...(u.kind === 'agent' ? { kind: 'agent' } : {}), ...(u.test ? { test: true } : {}), ...(u.forced ? { forced: true } : {}), ...(u.simulates ? { simulates: u.simulates } : {}),
      firstSeen: u.firstTs, lastSeen: u.lastTs, connectedSec: round(u.connectedMs / 1000, 1),
      poseSamples: track.length,
      distance: distanceTravelled(track, tele, opts),
      idle: idleTime(track, opts),
      selection,
      hover,
      modes: u.modes,
      errors: events.filter((e) => e.e === 'error' && e.uid === u.id).length,
    });
  }
  out.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));

  const objects = selectedObjectsOccurrence(perUserSelections);
  const modelActions = modelActionStats(events, labelOf);   // lot M3 : null sans action 3D des machines
  const proc = procedureStats(events, rec.procedures, endTs, (r) => (users.get(r.id)?.name ?? r.id));   // phase 3 : null sans procédure
  const byDevice = hasSystem ? deviceStats(out, events, startTs, endTs, proc, opts) : null;   // lot A : null sans information d'appareil
  if (proc) {
    for (const u of out) {
      const mine = proc.runs.filter((r) => r.actors.some((a) => a.id === u.id));
      u.procedures = { kind: u.kind ?? 'human', runs: mine.length, success: mine.filter((r) => r.success).length, failed: mine.filter((r) => !r.success).length, totalSec: round(mine.reduce((t, r) => t + r.durationSec, 0), 2), detours: mine.reduce((t, r) => t + r.detours, 0), blocked: mine.filter((r) => r.blocked.length).length };
    }
  }
  return {
    format: 'xr-multi-analysis', version: 1,
    meta: {
      id: rec.meta?.id ?? null, name: rec.meta?.name ?? null, startedAt: startTs, endedAt: endTs,
      durationSec: round((endTs - startTs) / 1000, 1), events: events.length, users: out.length,
      endReason: rec.end?.reason ?? (rec.end ? 'stop' : 'interrupted'), badLines: rec.badLines ?? 0,
      ...(testUids.size ? { testUsers: testUids.size, testExcluded: !!opts.excludeTest } : {}),   // lot 3 : sessions de test présentes (absent sinon)
    },
    params: { ...DEFAULTS, ...opts },
    users: out,
    objects,
    overall: {
      selections: out.reduce((t, u) => t + u.selection.count, 0),
      distinctObjectsSelected: objects.length,
      walkedM: round(out.reduce((t, u) => t + u.distance.walkedM, 0)),
      idleSec: round(out.reduce((t, u) => t + u.idle.idleSec, 0), 2),
      denied: out.reduce((t, u) => t + u.selection.denied, 0),
    },
    ...(proc ? { procedures: proc } : {}),
    ...(byDevice ? { byDevice } : {}),   // lot A : par classe d'appareil et par mode (absent sans information d'appareil)
    ...(domainChanges.length ? { domainChanges } : {}),   // lot 1 : changements de domaine pendant la session (absent sinon)
    ...(modelActions ? { modelActions } : {}),   // lot M3 : actions 3D des machines (absent sinon)
    ...(out.some((u) => u.kind === 'agent') ? { agents: agentStats(out, proc, events, endTs, opts) } : {}),
  };
}

/* ------------------------------------------------------------------ appareil (lot A) */
const DEVICE_MODES = ['desktop', 'vr', 'ar'];
const DEVICE_KIND_ORDER = ['computer', 'smartphone', 'tablet', 'xr-headset', 'other', 'unknown', 'agent'];   // « unknown » : appareil non déclaré (client ancien) ; « agent » : un agent n'a pas d'appareil

/**
 * La chronologie d'appareil d'UN joueur : des segments { kind, mode, startTs, endTs } entre son arrivée et son départ (ou la fin de l'enregistrement).
 * La classe et le mode viennent des événements join / mode / system (`kind` quand il est déclaré). Même définition de la présence que `connectedSec`
 * (les segments recouvrent exactement la présence). Un agent est « agent », un joueur sans déclaration « unknown ».
 */
function deviceTimeline(userEvents, startTs, endTs, isAgent) {
  let kind = isAgent ? 'agent' : 'unknown', caps = null, mode = 'desktop', since = null;
  const segs = [];
  const cut = (ts) => { if (since !== null && ts > since) segs.push({ kind, mode, startTs: since, endTs: ts }); if (since !== null) since = ts; };
  const apply = (e) => { if (!isAgent && typeof e.kind === 'string') { kind = e.kind; if (Array.isArray(e.caps)) caps = e.caps; } };
  for (const e of userEvents) {
    if (e.e === 'join') { if (since === null) since = e.existing ? startTs : e.ts; apply(e); }
    else if (e.e === 'mode') { cut(e.ts); mode = DEVICE_MODES.includes(e.mode) ? e.mode : 'desktop'; apply(e); }
    else if (e.e === 'system') { cut(e.ts); apply(e); }
    else if (e.e === 'leave') { cut(e.ts); since = null; }
  }
  cut(endTs);
  return { segs, kind, caps };
}

/**
 * Comparaison par CLASSE D'APPAREIL et par MODE (lot A) : distance marchée, téléportations, temps immobile, sélections, refus, réglages de paramètres et,
 * s'il y a des procédures, réussite / durée / détours par exécution. Chaque joueur est découpé en segments (classe, mode) ; chaque événement est attribué au segment
 * qui le contient (une exécution de procédure, au segment où elle COMMENCE). La source est « déclarée » : le serveur ne peut pas vérifier l'appareil.
 * Aux frontières entre deux segments, un pas de marche à cheval n'est compté dans aucun des deux (écart < 1 s de marche par changement de mode).
 * Modifie les joueurs de `users` : ajoute `system` et `modeSec`.
 */
function deviceStats(users, events, startTs, endTs, proc, opts) {
  const byUid = new Map();
  for (const e of events) if (e.uid) { let l = byUid.get(e.uid); if (!l) byUid.set(e.uid, l = []); l.push(e); }
  const groups = new Map();                                   // « classe|mode » -> cumul
  const simGroups = new Map();                                // lot D : agents qui SIMULENT un appareil, « classe simulée|mode » -> cumul (jamais mélangés aux humains)
  const segsByUser = new Map();
  const makeGroup = (map) => (kind, mode) => {
    const key = `${kind}|${mode}`;
    let g = map.get(key);
    if (!g) map.set(key, g = { kind, mode, uids: new Set(), forcedUids: new Set(), connectedMs: 0, walkedM: 0, teleportM: 0, teleports: 0, idleSec: 0, activeSec: 0, selections: 0, denied: 0, params: 0, runs: [] });
    return g;
  };
  const group = makeGroup(groups), simGroup = makeGroup(simGroups);
  for (const u of users) {
    const mine = byUid.get(u.id) ?? [];
    const { segs, kind, caps } = deviceTimeline(mine, startTs, endTs, u.kind === 'agent');
    segsByUser.set(u.id, segs);
    const sim = u.kind === 'agent' && u.simulates ? simulatedDevice(u.simulates) : null;
    const modeSec = { desktop: 0, vr: 0, ar: 0 };
    const kindsSeen = [], modesSeen = [];
    segs.forEach((sg, i) => {
      modeSec[sg.mode] += sg.endTs - sg.startTs;
      if (!kindsSeen.includes(sg.kind)) kindsSeen.push(sg.kind);
      if (!modesSeen.includes(sg.mode)) modesSeen.push(sg.mode);
      const last = i === segs.length - 1;
      const inSeg = (ts) => ts >= sg.startTs && (ts < sg.endTs || (last && ts <= sg.endTs));
      const targets = [group(sg.kind, sg.mode), ...(sim ? [simGroup(sim.kind, sim.mode)] : [])];
      const track = trackOf(mine, u.id).filter((p) => inSeg(p.ts));
      const tele = mine.filter((e) => e.e === 'teleport' && inSeg(e.ts)).map((e) => e.ts);
      const d = distanceTravelled(track, tele, opts), idle = idleTime(track, opts);
      for (const g of targets) {
        g.uids.add(u.id);
        if (u.forced) g.forcedUids.add(u.id);
        g.connectedMs += sg.endTs - sg.startTs;
        g.walkedM += d.walkedM; g.teleportM += d.teleportM; g.teleports += d.teleports; g.idleSec += idle.idleSec; g.activeSec += idle.activeSec;
        for (const e of mine) {
          if (!inSeg(e.ts)) continue;
          if (e.e === 'select') g.selections++;
          else if (e.e === 'deny') g.denied++;
          else if (e.e === 'param') g.params++;
        }
        if (proc) {
          const who = u.kind === 'agent' ? 'agent' : 'human';
          for (const r of proc.runs) if (inSeg(r.startTs) && r.actors.some((x) => x.kind === who && x.id === u.id)) g.runs.push(r);
        }
      }
    });
    u.modeSec = { desktop: round(modeSec.desktop / 1000, 1), vr: round(modeSec.vr / 1000, 1), ar: round(modeSec.ar / 1000, 1) };
    u.system = u.kind === 'agent' || kind === 'unknown' ? null : { kind, caps: caps ?? [], modes: modesSeen, ...(kindsSeen.length > 1 ? { kinds: kindsSeen } : {}), declared: true, ...(u.forced ? { forced: true } : {}) };   // lot D : forced = appareil imposé par un billet de test, pas déclaré
  }
  const metrics = (list) => {
    const runs = list.flatMap((g) => g.runs);
    const idle = list.reduce((t, g) => t + g.idleSec, 0), active = list.reduce((t, g) => t + g.activeSec, 0);
    const ok = runs.filter((r) => r.success);
    const forcedUsers = new Set(list.flatMap((g) => [...g.forcedUids])).size;
    return {
      users: new Set(list.flatMap((g) => [...g.uids])).size,
      ...(forcedUsers ? { forcedUsers } : {}),
      connectedSec: round(list.reduce((t, g) => t + g.connectedMs, 0) / 1000, 1),
      walkedM: round(list.reduce((t, g) => t + g.walkedM, 0)), teleportM: round(list.reduce((t, g) => t + g.teleportM, 0)), teleports: list.reduce((t, g) => t + g.teleports, 0),
      idleSec: round(idle, 2), idleRatio: idle + active ? round(idle / (idle + active), 3) : 0,
      selections: list.reduce((t, g) => t + g.selections, 0), denied: list.reduce((t, g) => t + g.denied, 0), params: list.reduce((t, g) => t + g.params, 0),
      ...(proc ? { procedures: { runs: runs.length, success: ok.length, successRate: runs.length ? round(ok.length / runs.length, 3) : null, durationSec: stats(ok.map((r) => r.durationSec)), detours: runs.reduce((t, r) => t + r.detours, 0), detoursPerRun: runs.length ? round(runs.reduce((t, r) => t + r.detours, 0) / runs.length, 2) : null } } : {}),
    };
  };
  const order = (a, b) => (DEVICE_KIND_ORDER.indexOf(a) + 1 || 99) - (DEVICE_KIND_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b);
  const shape = (map) => [...new Set([...map.values()].map((g) => g.kind))].sort(order).map((kind) => {
    const list = [...map.values()].filter((g) => g.kind === kind);
    return { kind, ...metrics(list), modes: DEVICE_MODES.filter((m) => list.some((g) => g.mode === m)).map((m) => ({ mode: m, ...metrics(list.filter((g) => g.mode === m)) })) };
  });
  const forcedIds = users.filter((u) => u.forced).map((u) => u.id);
  if (proc) procedureDevices(proc, users, segsByUser);   // lot D : chaque exécution connaît l'appareil de ses acteurs ; chaque procédure est comparée par appareil et par mode
  return {
    source: 'declared',   // estimé et déclaré par le client, jamais vérifié
    ...(forcedIds.length ? { forced: { users: forcedIds.length, ids: forcedIds, note: 'appareil FORCÉ par un billet « jouer en tant que » (session de test) : imposé, pas déclaré par le client' } } : {}),
    byKind: shape(groups),
    ...(simGroups.size ? { simulated: shape(simGroups), simulatedNote: 'agents qui SIMULENT un appareil (AgentClass.simulates) : des participants simulés, pas des personnes ; jamais mélangés aux humains de la même classe' } : {}),
  };
}

/**
 * Lot D : l'appareil de chaque acteur d'une exécution de procédure (celui de la période où l'exécution COMMENCE) et la comparaison de chaque procédure par classe d'appareil et par
 * mode : exécutions, réussites, issues (réussite, abandon, arrêt, délai, interrompue), durée d'une réussite, détours, étapes accomplies depuis un appareil qui ne convenait pas.
 * Les agents qui simulent un appareil forment des groupes à part (`simulated: true`) ; les agents sans appareil sont « agent », les clients anciens « unknown ».
 * Modifie `proc` : `run.devices` et `procedure.byDevice` (seulement quand l'enregistrement contient des informations d'appareil).
 */
function procedureDevices(proc, users, segsByUser) {
  const info = new Map(users.map((u) => [u.id, u]));
  const segAt = (segs, ts) => segs?.find((sg, i) => ts >= sg.startTs && (ts < sg.endTs || (i === segs.length - 1 && ts <= sg.endTs))) ?? segs?.at(-1) ?? null;
  const descr = (a, ts) => {
    const u = info.get(a.id);
    if (!u) return { id: a.id, kind: 'unknown', mode: 'desktop' };
    const sg = segAt(segsByUser.get(a.id), ts);
    const sim = a.kind === 'agent' && u.simulates ? simulatedDevice(u.simulates) : null;
    return { id: a.id, kind: sim ? sim.kind : (sg?.kind ?? (a.kind === 'agent' ? 'agent' : 'unknown')), mode: sim ? sim.mode : (sg?.mode ?? 'desktop'), ...(sim ? { simulated: true } : {}), ...(u.forced ? { forced: true } : {}) };
  };
  for (const run of proc.runs) run.devices = run.actors.map((a) => descr(a, run.startTs));
  const outcome = (r) => (['success', 'abandoned', 'stopped', 'timeout'].includes(r.status) ? r.status : 'interrupted');
  const summ = (runs) => {
    const ok = runs.filter((r) => r.success);
    const outcomes = { success: 0, abandoned: 0, stopped: 0, timeout: 0, interrupted: 0 };
    for (const r of runs) outcomes[outcome(r)]++;
    const detours = runs.reduce((t, r) => t + r.detours, 0);
    const forcedRuns = runs.filter((r) => r.devices.some((d) => d.forced)).length;
    return {
      runs: runs.length, success: ok.length, successRate: runs.length ? round(ok.length / runs.length, 3) : null, outcomes, durationSec: stats(ok.map((r) => r.durationSec)),
      detours, detoursPerRun: runs.length ? round(detours / runs.length, 2) : null,
      ...(runs.some((r) => r.offDevice !== undefined) ? { offDevice: runs.reduce((t, r) => t + (r.offDevice ?? 0), 0) } : {}),
      ...(forcedRuns ? { forcedRuns } : {}),
    };
  };
  for (const p of proc.procedures) {
    const cells = new Map();   // « simulé|classe|mode » -> exécutions (une exécution compte une fois par cellule)
    for (const r of p.runList) for (const d of r.devices) {
      const key = `${d.simulated ? 'sim' : 'real'}|${d.kind}|${d.mode}`;
      if (!cells.has(key)) cells.set(key, { kind: d.kind, mode: d.mode, simulated: !!d.simulated, runs: new Set() });
      cells.get(key).runs.add(r);
    }
    const kinds = [...new Set([...cells.values()].map((c) => `${c.simulated ? 1 : 0}|${c.kind}`))].sort((a, b) => Number(a[0]) - Number(b[0]) || (DEVICE_KIND_ORDER.indexOf(a.slice(2)) + 1 || 99) - (DEVICE_KIND_ORDER.indexOf(b.slice(2)) + 1 || 99));
    p.byDevice = {
      byKind: kinds.map((k) => {
        const simulated = k[0] === '1', kind = k.slice(2);
        const mine = [...cells.values()].filter((c) => c.simulated === simulated && c.kind === kind);
        return { kind, ...(simulated ? { simulated: true } : {}), ...summ([...new Set(mine.flatMap((c) => [...c.runs]))]), modes: DEVICE_MODES.filter((m) => mine.some((c) => c.mode === m)).map((m) => ({ mode: m, ...summ([...new Set(mine.filter((c) => c.mode === m).flatMap((c) => [...c.runs]))]) })) };
      }),
    };
  }
}

/**
 * Humains et AGENTS comparés (phase 4) — seulement quand l'enregistrement contient des agents. Par genre : participants, distance marchée, sélections,
 * refus, immobilité ; par procédure : réussite, durée, détours, essais, ET distance marchée PENDANT l'exécution (le détour spatial : un agent qui marche
 * droit vers sa cible fait moins de chemin qu'une personne qui cherche). Les colonnes et champs existants ne sont pas modifiés.
 */
function agentStats(users, proc, events, endTs, opts) {
  const kindOf = (u) => u.kind ?? 'human';
  const byKind = {};
  for (const k of ['human', 'agent']) {
    const list = users.filter((u) => kindOf(u) === k);
    if (!list.length) continue;
    byKind[k] = {
      users: list.length, connectedSec: round(list.reduce((t, u) => t + u.connectedSec, 0), 1), walkedM: round(list.reduce((t, u) => t + u.distance.walkedM, 0)), teleports: list.reduce((t, u) => t + u.distance.teleports, 0),
      selections: list.reduce((t, u) => t + u.selection.count, 0), denied: list.reduce((t, u) => t + u.selection.denied, 0), idleSec: round(list.reduce((t, u) => t + u.idle.idleSec, 0), 2), errors: list.reduce((t, u) => t + u.errors, 0),
    };
  }
  const walked = (uid, from, to) => {
    const track = trackOf(events, uid).filter((p) => p.ts >= from && p.ts <= to);
    const tele = events.filter((e) => e.e === 'teleport' && e.uid === uid && e.ts >= from && e.ts <= to).map((e) => e.ts);
    return distanceTravelled(track, tele, opts).walkedM;
  };
  const comparison = (proc?.procedures ?? []).map((p) => {
    const row = { procedure: p.id };
    for (const k of ['human', 'agent']) {
      const mine = p.runList.filter((r) => r.actors.some((a) => a.kind === k));
      if (!mine.length) continue;
      const w = mine.map((r) => r.actors.filter((a) => a.kind === k).reduce((t, a) => t + walked(a.id, r.startTs, r.endTs ?? endTs), 0));
      row[k] = { ...p.byKind[k], walkedM: stats(w.map((x) => round(x, 2))) };
    }
    if (row.human?.durationSec?.mean != null && row.agent?.durationSec?.mean != null) row.deltaMeanSec = round(row.agent.durationSec.mean - row.human.durationSec.mean, 2);
    return row;
  });
  return { count: users.filter((u) => u.kind === 'agent').length, ids: users.filter((u) => u.kind === 'agent').map((u) => u.id), byKind, comparison };
}

/* ------------------------------------------------------------------------ CSV */
const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows) => `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;   // BOM : Excel lit correctement l'UTF-8

const PROC_USER_COLS = ['actor_kind', 'proc_runs', 'proc_success', 'proc_failed', 'proc_total_s', 'proc_detours', 'proc_blocked'];
const DEVICE_USER_COLS = ['device_kind', 'mode_desktop_s', 'mode_vr_s', 'mode_ar_s'];   // lot A : AJOUTÉES À LA FIN, seulement si l'enregistrement contient des informations d'appareil

/** Une ligne par joueur. Avec des procédures (phase 3), les colonnes `actor_kind`, `proc_*` sont AJOUTÉES à la fin ; sans procédure, rien ne change. */
export function usersCsv(a) {
  const withProc = !!a.procedures;
  const withKind = !withProc && !!a.agents;   // phase 4 : des agents sans procédure → seule la colonne actor_kind est ajoutée (à la fin)
  const head = ['user_id', 'name', 'device', 'connected_s', 'walked_m', 'teleport_m', 'teleports', 'idle_s', 'active_s', 'idle_ratio', 'idle_periods', 'longest_idle_s',
    'selections', 'distinct_objects', 'hold_total_s', 'hold_avg_s', 'hold_max_s', 'denied', 'takeovers', 'lost_to_takeover', 'hover_total_s', 'first_selection_after_join_s', 'errors'];
  const withDev = !!a.byDevice;
  const withTest = a.users.some((u) => u.test);   // lot 3 : colonne `test` AJOUTÉE À LA FIN, seulement s'il y a une session de test
  const withForced = withDev && a.users.some((u) => u.forced), withSim = withDev && a.users.some((u) => u.simulates);   // lot D : colonnes `device_forced` / `simulates`, seulement si l'enregistrement en a
  return csv([[...(withProc ? [...head, ...PROC_USER_COLS] : withKind ? [...head, 'actor_kind'] : head), ...(withDev ? DEVICE_USER_COLS : []), ...(withForced ? ['device_forced'] : []), ...(withSim ? ['simulates'] : []), ...(withTest ? ['test'] : [])], ...a.users.map((u) => [u.id, u.name, u.device, u.connectedSec, u.distance.walkedM, u.distance.teleportM, u.distance.teleports, u.idle.idleSec, u.idle.activeSec, u.idle.idleRatio,
    u.idle.periods, u.idle.longestSec, u.selection.count, u.selection.distinctObjects, u.selection.totalHoldSec, u.selection.avgHoldSec, u.selection.maxHoldSec, u.selection.denied,
    u.selection.takeovers, u.selection.lostToTakeover, u.hover.totalSec, u.selection.firstSelectionAfterJoinSec, u.errors,
    ...(withProc ? [u.procedures?.kind ?? 'human', u.procedures?.runs ?? 0, u.procedures?.success ?? 0, u.procedures?.failed ?? 0, u.procedures?.totalSec ?? 0, u.procedures?.detours ?? 0, u.procedures?.blocked ?? 0] : withKind ? [u.kind ?? 'human'] : []),
    ...(withDev ? [u.kind === 'agent' ? 'agent' : (u.system?.kind ?? 'unknown'), u.modeSec?.desktop ?? 0, u.modeSec?.vr ?? 0, u.modeSec?.ar ?? 0] : []), ...(withForced ? [u.forced ? 1 : 0] : []), ...(withSim ? [u.simulates ?? ''] : []), ...(withTest ? [u.test ? 1 : 0] : [])])]);
}

const iso = (ts) => (Number.isFinite(ts) ? new Date(ts).toISOString() : '');

/** Une ligne par EXÉCUTION de procédure (phase 3) : réussite, durée, ordre réel des étapes, détours, blocages. */
export function procedureRunsCsv(a) {
  const withDevs = (a.procedures?.runs ?? []).some((r) => r.devices);
  const withRef = (a.procedures?.runs ?? []).some((r) => r.refusals !== undefined);   // lot M2 : colonne ajoutée à la fin, seulement si une procédure est imposée
  const rows = [['run_id', 'procedure', 'mode', 'actor_kinds', 'actor_ids', 'actor_names', 'status', 'success', 'start', 'end', 'duration_s', 'steps_done', 'steps_in_model', 'order', 'repeated_steps', 'detours', 'detour_kinds', 'attempts', 'blocked_steps', 'pre_violations', ...(withDevs ? ['device_kinds', 'device_modes', 'off_device_steps'] : []), ...(withRef ? ['refusals'] : [])]];   // lot D : colonnes ajoutées à la fin, seulement avec des informations d'appareil
  for (const r of a.procedures?.runs ?? []) {
    rows.push([r.runId, r.procedureId, r.mode, r.actors.map((x) => x.kind).join(' '), r.actors.map((x) => x.id).join(' '), r.actors.map((x) => x.name).join(' / '), r.status, r.success ? 1 : 0, iso(r.startTs), iso(r.endTs), r.durationSec,
      r.stepsDone, r.stepsInModel, r.order.join(' > '), r.repeated.join(' '), r.detours, Object.entries(r.detourKinds).map(([k, n]) => `${k}:${n}`).join(' '), r.attempts, r.blocked.map((b) => b.step).join(' '), r.preViolations, ...(withDevs ? [(r.devices ?? []).map((d) => (d.simulated ? `simulé:${d.kind}` : d.kind)).join(' '), (r.devices ?? []).map((d) => d.mode).join(' '), r.offDevice ?? ''] : []), ...(withRef ? [r.refusals ?? ''] : [])]);
  }
  return csv(rows);
}

/** Une ligne par ÉTAPE exécutée (phase 3) : acteur (genre compris), début, fin, durée, attente de faisabilité, essais, blocage. */
export function procedureStepsCsv(a) {
  const withRef = (a.procedures?.runs ?? []).some((r) => r.refusals !== undefined);   // lot M2 : seulement si une procédure est imposée
  const rows = [['run_id', 'procedure', 'step', 'role', 'actor_kind', 'actor_id', 'actor_name', 'start', 'end', 'duration_s', 'wait_s', 'ready', 'done', 'pre_ok', 'attempts', 'blocked', ...(withRef ? ['refusals'] : [])]];
  for (const r of a.procedures?.runs ?? []) {
    for (const s of r.steps) rows.push([r.runId, r.procedureId, s.step, s.role, s.actor?.kind, s.actor?.id, s.actor?.name, iso(s.startTs), iso(s.endTs), s.sec, s.waitSec, s.ready ? 1 : 0, s.done ? 1 : 0, s.preOk === null ? '' : s.preOk ? 1 : 0, s.attempts, s.blocked ? 1 : 0, ...(withRef ? [s.refusals ?? ''] : [])]);
  }
  return csv(rows);
}

/** Une ligne par sélection (chaque fois qu'un joueur a tenu un objet). */
export function selectionsCsv(a) {
  const rows = [['user_id', 'name', 'object_id', 'object_label', 'start', 'end', 'duration_s', 'closed_by']];
  for (const u of a.users) for (const s of u.selection.sessions) rows.push([u.id, u.name, s.obj, s.label, new Date(s.startTs).toISOString(), new Date(s.endTs).toISOString(), s.sec, s.closedBy]);
  return csv(rows);
}
