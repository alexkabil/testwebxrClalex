// Enregistrement des sessions : écrit les événements des joueurs (sélection, déplacement, téléportation…) dans un fichier
// JSON Lines, puis fabrique un fichier d'analyse à l'arrêt. Le format est décrit en tête de analysis.js.
import fs from 'node:fs';
import path from 'node:path';
import { parseRecording, analyze, usersCsv, selectionsCsv, procedureRunsCsv, procedureStepsCsv } from './analysis.js';
import { readBody } from './admin.js';

export const REC_ID = /^rec-\d{8}-\d{6}(?:-[a-z0-9-]{1,40})?$/;

const pad = (n, w = 2) => String(n).padStart(w, '0');
const slug = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);

export class Recorder {
  /**
   * @param {string} dir dossier des enregistrements
   * @param {{maxBytes?:number, maxDurationMs?:number, poseMinMs?:number, onAutoStop?:(reason:string, id:string)=>void}} [opts]
   */
  constructor(dir, opts = {}) {
    this.dir = dir;
    this.maxBytes = opts.maxBytes ?? 100 * 1024 * 1024;
    this.maxDurationMs = opts.maxDurationMs ?? 12 * 3600 * 1000;
    this.poseMinMs = opts.poseMinMs ?? 200;          // une position tous les 200 ms au plus par joueur (5 Hz)
    this.onAutoStop = opts.onAutoStop ?? (() => {});
    this.indexFile = path.join(dir, 'index.json');
    fs.mkdirSync(dir, { recursive: true });
    this.cur = null;                                  // enregistrement en cours
    this.agentUids = new Set();                       // phase 4 : identifiants des agents ; leurs événements portent `actorKind: 'agent'`
  }

  get active() { return this.cur !== null; }

  /* ---------------------------------------------------------------- écriture */
  /** @param {{objects?:object[], users?:object[]}} snapshot état de la scène et joueurs déjà connectés */
  start(name, snapshot = {}) {
    if (this.cur) return { ok: false, error: 'un enregistrement est déjà en cours' };
    const now = new Date();
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const label = String(name ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 60) || 'Session';
    let id = `rec-${stamp}${slug(label) ? `-${slug(label)}` : ''}`;
    for (let n = 2; fs.existsSync(this.file(id)); n++) id = `rec-${stamp}-${slug(label) || 'session'}-${n}`;
    const file = this.file(id);
    const fd = fs.openSync(file, 'a');
    this.cur = {
      id, name: label, file, fd, startedAt: Date.now(), events: 0, bytes: 0, buf: [], users: new Set(), lastPose: new Map(), lastScene: new Map(),
      timer: setInterval(() => this.flush(), 500),
    };
    this.cur.timer.unref?.();
    this.write({ type: 'meta', v: 1, id, name: label, startedAt: this.cur.startedAt });
    this.write({ type: 'objects', ts: this.cur.startedAt, objects: snapshot.objects ?? [] });
    if (snapshot.procedures?.length) this.write({ type: 'procedures', ts: this.cur.startedAt, procedures: snapshot.procedures });   // le modèle des procédures (phase 3) : l'analyse en a besoin
    for (const u of snapshot.users ?? []) {                    // les joueurs DÉJÀ connectés font partie de la session
      const sys = u.system ? { kind: u.system.kind, caps: u.system.caps } : {};   // lot A : appareil déclaré (absent pour un client ancien ou un agent)
      this.record({ e: 'join', uid: u.uid, name: u.name, color: u.color, device: u.device, ...sys, ...(u.test ? { test: true } : {}), ...(u.forced ? { forced: true } : {}), ...(u.simulates ? { simulates: u.simulates } : {}), existing: true });
      if (u.mode && u.mode !== 'desktop') this.record({ e: 'mode', uid: u.uid, mode: u.mode, ...sys });
      if (u.pose) this.record({ e: 'pose', uid: u.uid, p: u.pose.p, yaw: u.pose.yaw }, true);
    }
    for (const ev of snapshot.events ?? []) this.record(ev, true);   // les exécutions de procédures déjà en cours (phase 3)
    return { ok: true, id, name: label, startedAt: this.cur.startedAt };
  }

  /** Un changement de domaine PENDANT l'enregistrement (lot 1) : les procédures du nouveau domaine rejoignent l'en-tête (l'analyse fusionne par identifiant). */
  addProcedures(procedures) {
    if (!this.cur || !procedures?.length) return;
    this.write({ type: 'procedures', ts: Date.now(), procedures });
  }

  file(id, ext = 'jsonl') { return path.join(this.dir, `${id}.${ext}`); }

  write(obj) {
    const c = this.cur;
    const line = JSON.stringify(obj);
    c.buf.push(line);
    c.bytes += line.length + 1;
    if (c.bytes % 65536 < line.length + 1) this.flush();
  }

  flush() {
    const c = this.cur;
    if (!c || !c.buf.length) return;
    fs.writeSync(c.fd, `${c.buf.join('\n')}\n`);
    c.buf.length = 0;
  }

  /** Ajoute un événement (ignoré si rien n'est enregistré). Les positions et les mouvements d'objets sont échantillonnés. */
  record(ev, force = false) {
    const c = this.cur;
    if (!c) return;
    const ts = ev.ts ?? Date.now();
    if (!force && ev.e === 'pose') {
      if (ts - (c.lastPose.get(ev.uid) ?? 0) < this.poseMinMs) return;
      c.lastPose.set(ev.uid, ts);
    } else if (!force && ev.e === 'scene' && ev.op === 'update') {
      if (ts - (c.lastScene.get(ev.id) ?? 0) < this.poseMinMs) return;
      c.lastScene.set(ev.id, ts);
    }
    if (ev.uid) c.users.add(ev.uid);
    if (ev.uid && this.agentUids.has(ev.uid) && ev.actorKind === undefined) ev = { ...ev, actorKind: 'agent' };   // la marque « agent » : mêmes événements que les humains
    this.write({ ts, ...ev });
    c.events++;
    if (c.bytes > this.maxBytes) this.autoStop('max-size');
    else if (ts - c.startedAt > this.maxDurationMs) this.autoStop('max-duration');
  }

  autoStop(reason) {
    const id = this.cur?.id;
    this.stop(reason);
    this.onAutoStop(reason, id);
  }

  /** Termine l'enregistrement, écrit la ligne de fin et FABRIQUE LE FICHIER D'ANALYSE (<id>.analysis.json). */
  stop(reason = 'stop') {
    const c = this.cur;
    if (!c) return { ok: false, error: 'aucun enregistrement en cours' };
    const endedAt = Date.now();
    this.write({ type: 'end', ts: endedAt, reason });
    this.flush();
    clearInterval(c.timer);
    fs.closeSync(c.fd);
    this.cur = null;
    const entry = { id: c.id, name: c.name, startedAt: c.startedAt, endedAt, events: c.events, users: c.users.size, bytes: c.bytes, reason };
    let analysis = null, error = null;
    try {
      analysis = analyze(parseRecording(fs.readFileSync(c.file, 'utf8')));
      fs.writeFileSync(this.file(c.id, 'analysis.json'), JSON.stringify(analysis));
      if (analysis.procedures) entry.procedureRuns = analysis.procedures.runs.length;   // phase 3 : le monitoring propose alors les CSV de procédures
    } catch (e) { error = e.message; }
    this.saveIndex({ ...this.readIndex(), [c.id]: entry });
    return { ok: true, ...entry, analysis: analysis && { meta: analysis.meta, overall: analysis.overall }, analysisError: error };
  }

  status() {
    const c = this.cur;
    if (!c) return { active: false };
    return { active: true, id: c.id, name: c.name, startedAt: c.startedAt, events: c.events, bytes: c.bytes, users: c.users.size };
  }

  /* ----------------------------------------------------------------- lecture */
  readIndex() { try { return JSON.parse(fs.readFileSync(this.indexFile, 'utf8')); } catch { return {}; } }
  saveIndex(idx) { const tmp = `${this.indexFile}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(idx)); fs.renameSync(tmp, this.indexFile); }

  list() {
    const idx = this.readIndex();
    const out = [];
    for (const f of fs.readdirSync(this.dir)) {
      const m = /^(rec-[a-z0-9-]+)\.jsonl$/.exec(f);
      if (!m || !REC_ID.test(m[1])) continue;
      const id = m[1];
      let e = idx[id];
      if (!e) {                                        // enregistrement interrompu (arrêt brutal) : on reconstitue ce qu'on peut
        try {
          const head = fs.readFileSync(this.file(id), 'utf8').split('\n', 1)[0];
          const meta = JSON.parse(head);
          e = { id, name: meta.name, startedAt: meta.startedAt, endedAt: null, events: null, users: null, bytes: fs.statSync(this.file(id)).size, reason: 'interrupted' };
        } catch { continue; }
      }
      out.push({ ...e, active: this.cur?.id === id, hasAnalysis: fs.existsSync(this.file(id, 'analysis.json')), durationSec: e.endedAt ? Math.round((e.endedAt - e.startedAt) / 1000) : null });
    }
    const c = this.cur;                                // la session en cours figure toujours dans la liste (son fichier n'est écrit que par blocs)
    if (c && !out.some((e) => e.id === c.id)) out.push({ id: c.id, name: c.name, startedAt: c.startedAt, endedAt: null, events: c.events, users: c.users.size, bytes: c.bytes, reason: null, active: true, hasAnalysis: false, durationSec: null });
    return out.sort((a, b) => b.startedAt - a.startedAt);
  }

  exists(id) { return REC_ID.test(id) && fs.existsSync(this.file(id)); }

  /** L'analyse d'un enregistrement : relue depuis le fichier, ou calculée (et mise en cache) si elle manque. */
  analysisOf(id, force = false, opts = null) {
    if (!this.exists(id) || this.cur?.id === id) return null;
    if (opts?.excludeTest) return analyze(parseRecording(fs.readFileSync(this.file(id), 'utf8')), { excludeTest: true });   // lot 3 : sans les sessions de test (jamais mis en cache)
    const f = this.file(id, 'analysis.json');
    if (!force && fs.existsSync(f)) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* recalculée ci-dessous */ } }
    const a = analyze(parseRecording(fs.readFileSync(this.file(id), 'utf8')));
    try { fs.writeFileSync(f, JSON.stringify(a)); } catch { /* cache facultatif */ }
    return a;
  }

  delete(id) {
    if (!this.exists(id) || this.cur?.id === id) return false;
    for (const ext of ['jsonl', 'analysis.json']) { try { fs.unlinkSync(this.file(id, ext)); } catch { /* déjà absent */ } }
    const idx = this.readIndex(); delete idx[id]; this.saveIndex(idx);
    return true;
  }
}

/** API HTTP de l'enregistrement (l'accès est contrôlé par index.js : même règle que le monitoring). */
export function createRecApi({ rec, snapshot, slog }) {
  const json = (res, status, obj) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const download = (res, body, type, name) => {
    res.writeHead(200, { 'content-type': type, 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' });
    res.end(body);
  };

  /** @returns {Promise<boolean>} true si la requête a été traitée */
  return async function handle(req, res, url) {
    const p = url.pathname;
    try {
      if (p === '/api/rec' && req.method === 'GET') return json(res, 200, { status: rec.status(), recordings: rec.list() }), true;

      if (p === '/api/rec/start' && req.method === 'POST') {
        let name = '';
        try { name = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}').name; } catch { /* nom facultatif */ }
        const r = rec.start(name, snapshot());
        if (r.ok) slog('info', 'rec', `Enregistrement démarré : ${r.name} (${r.id})`);
        return json(res, r.ok ? 200 : 409, r), true;
      }
      if (p === '/api/rec/stop' && req.method === 'POST') {
        const r = rec.stop('stop');
        if (r.ok) slog('info', 'rec', `Enregistrement terminé : ${r.name} — ${r.events} événements, ${r.users} joueur(s)`);
        return json(res, r.ok ? 200 : 409, r), true;
      }

      const m = /^\/api\/rec\/([a-z0-9-]+)(?:\/(raw|analysis|analysis\.csv|selections\.csv|procedures\.csv|steps\.csv))?$/.exec(p);
      if (m && REC_ID.test(m[1])) {
        const id = m[1], what = m[2];
        if (!rec.exists(id)) return json(res, 404, { ok: false, error: 'enregistrement inconnu' }), true;
        if (req.method === 'DELETE' && !what) {
          const ok = rec.delete(id);
          if (ok) slog('info', 'rec', `Enregistrement supprimé : ${id}`);
          return json(res, ok ? 200 : 409, { ok, error: ok ? undefined : 'enregistrement en cours' }), true;
        }
        if (req.method !== 'GET') return false;
        if (what === 'raw') return download(res, fs.readFileSync(rec.file(id)), 'application/x-ndjson; charset=utf-8', `${id}.jsonl`), true;
        const a = rec.analysisOf(id, false, url.searchParams.get('excludeTest') === '1' ? { excludeTest: true } : null);
        if (!a) return json(res, 409, { ok: false, error: 'enregistrement en cours : arrêtez-le pour obtenir l’analyse' }), true;
        if (what === 'analysis.csv') return download(res, usersCsv(a), 'text/csv; charset=utf-8', `${id}-joueurs.csv`), true;
        if (what === 'selections.csv') return download(res, selectionsCsv(a), 'text/csv; charset=utf-8', `${id}-selections.csv`), true;
        if (what === 'procedures.csv') return download(res, procedureRunsCsv(a), 'text/csv; charset=utf-8', `${id}-procedures.csv`), true;
        if (what === 'steps.csv') return download(res, procedureStepsCsv(a), 'text/csv; charset=utf-8', `${id}-etapes.csv`), true;
        if (what === 'analysis') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `inline; filename="${id}-analyse.json"`, 'cache-control': 'no-store' }); res.end(JSON.stringify(a)); return true; }
      }
    } catch (e) {
      slog('error', 'rec', `API ${p} : ${e.message}`);
      if (!res.headersSent) json(res, 500, { ok: false, error: e.message });
      return true;
    }
    return false;
  };
}
