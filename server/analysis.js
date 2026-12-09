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
//   {"type":"end","ts","reason"}                                        fin

export const DEFAULTS = {
  stepMs: 1000,        // pas de rééchantillonnage des trajectoires : lisse le tremblement de la tête
  minStepM: 0.05,      // un pas plus court que cela est du bruit (tête qui bouge un peu), pas de la marche
  idleDispM: 0.15,     // sous ce déplacement par pas : le joueur est immobile
  minIdleRunS: 2,      // une immobilité compte à partir de cette durée (en secondes)
  maxSpeed: 8,         // m/s : au-delà, un déplacement est un « saut » (téléportation, sans événement associé)
  gapMs: 5000,         // sans nouvelle position pendant ce temps : le joueur n'est pas observé (déconnexion, onglet en veille)
  teleportTolMs: 600,  // tolérance entre l'événement « teleport » et le saut de position correspondant
};

const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

/* ------------------------------------------------------------------ lecture */
/** Texte JSON Lines -> { meta, objects, events, end }. Les lignes illisibles sont ignorées (fichier tronqué par un arrêt brutal). */
export function parseRecording(text) {
  const rec = { meta: null, objects: [], events: [], end: null, badLines: 0 };
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { rec.badLines++; continue; }
    if (o.type === 'meta') rec.meta = o;
    else if (o.type === 'objects') rec.objects = o.objects ?? [];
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

/* ------------------------------------------------------------------ ensemble */
/** Analyse complète d'un enregistrement (voir parseRecording). */
export function analyze(rec, opts = {}) {
  const events = rec.events;
  const startTs = rec.meta?.startedAt ?? events[0]?.ts ?? 0;
  const endTs = rec.end?.ts ?? events[events.length - 1]?.ts ?? startTs;

  // libellés des objets : état initial, puis modifications de la scène pendant la session
  const labels = new Map((rec.objects ?? []).map((o) => [o.id, o.label]));
  for (const e of events) if (e.e === 'scene' && e.id && e.label) labels.set(e.id, e.label);
  const labelOf = (id) => labels.get(id) ?? id;

  // les joueurs : tous ceux qui ont rejoint ou bougé
  const users = new Map();
  for (const e of events) {
    if (!e.uid) continue;
    const u = users.get(e.uid) ?? { id: e.uid, name: e.uid, color: null, device: null, joins: [], firstTs: e.ts, lastTs: e.ts, connectedMs: 0, _since: null, modes: [] };
    if (e.e === 'join') {
      u.name = e.name ?? u.name; u.color = e.color ?? u.color; u.device = e.device ?? u.device;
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
      id: u.id, name: u.name, color: u.color, device: u.device,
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
  return {
    format: 'xr-multi-analysis', version: 1,
    meta: {
      id: rec.meta?.id ?? null, name: rec.meta?.name ?? null, startedAt: startTs, endedAt: endTs,
      durationSec: round((endTs - startTs) / 1000, 1), events: events.length, users: out.length,
      endReason: rec.end?.reason ?? (rec.end ? 'stop' : 'interrupted'), badLines: rec.badLines ?? 0,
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
  };
}

/* ------------------------------------------------------------------------ CSV */
const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows) => `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;   // BOM : Excel lit correctement l'UTF-8

/** Une ligne par joueur. */
export function usersCsv(a) {
  const head = ['user_id', 'name', 'device', 'connected_s', 'walked_m', 'teleport_m', 'teleports', 'idle_s', 'active_s', 'idle_ratio', 'idle_periods', 'longest_idle_s',
    'selections', 'distinct_objects', 'hold_total_s', 'hold_avg_s', 'hold_max_s', 'denied', 'takeovers', 'lost_to_takeover', 'hover_total_s', 'first_selection_after_join_s', 'errors'];
  return csv([head, ...a.users.map((u) => [u.id, u.name, u.device, u.connectedSec, u.distance.walkedM, u.distance.teleportM, u.distance.teleports, u.idle.idleSec, u.idle.activeSec, u.idle.idleRatio,
    u.idle.periods, u.idle.longestSec, u.selection.count, u.selection.distinctObjects, u.selection.totalHoldSec, u.selection.avgHoldSec, u.selection.maxHoldSec, u.selection.denied,
    u.selection.takeovers, u.selection.lostToTakeover, u.hover.totalSec, u.selection.firstSelectionAfterJoinSec, u.errors])]);
}

/** Une ligne par sélection (chaque fois qu'un joueur a tenu un objet). */
export function selectionsCsv(a) {
  const rows = [['user_id', 'name', 'object_id', 'object_label', 'start', 'end', 'duration_s', 'closed_by']];
  for (const u of a.users) for (const s of u.selection.sessions) rows.push([u.id, u.name, s.obj, s.label, new Date(s.startTs).toISOString(), new Date(s.endTs).toISOString(), s.sec, s.closedBy]);
  return csv(rows);
}
