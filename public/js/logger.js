// Journal client : alimente le panneau XR / HTML et remonte erreurs & événements au serveur.
const MAX = 120;
export const entries = [];
const listeners = new Set();
let sink = null; // (level, cat, msg, data) => void, branché par net.js
let version = 0;

export const getVersion = () => version;
export const onLog = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const setSink = (fn) => { sink = fn; };

/**
 * @param {'debug'|'info'|'warn'|'error'} level
 * @param {string} cat
 * @param {string} msg
 * @param {{send?:boolean, ts?:number, name?:string, color?:string, data?:any}} [opts]
 *   send=false : entrée purement locale ou venant déjà du serveur (pas de renvoi)
 */
export function log(level, cat, msg, opts = {}) {
  const ts = opts.ts ?? Date.now();
  const last = entries[entries.length - 1];
  // Anti-spam : même message répété -> compteur
  if (last && last.msg === msg && last.cat === cat && last.level === level && ts - last.ts < 2000) {
    last.count = (last.count || 1) + 1;
    last.ts = ts;
    version++;
    for (const fn of listeners) fn(last, true);
    return last;
  }
  const e = { ts, level, cat, msg, name: opts.name ?? null, color: opts.color ?? null, count: 1 };
  entries.push(e);
  if (entries.length > MAX) entries.splice(0, entries.length - MAX);
  version++;
  if (opts.send !== false && sink) {
    try { sink(level, cat, msg, opts.data); } catch { /* ne jamais boucler sur une erreur de log */ }
  }
  for (const fn of listeners) fn(e, false);
  return e;
}

const fmtArg = (a) => {
  if (a instanceof Error) return `${a.name}: ${a.message}`;
  if (typeof a === 'object') { try { return JSON.stringify(a); } catch { return String(a); } }
  return String(a);
};

/** Capture erreurs JS, promesses rejetées et console.error/warn. */
export function installErrorHooks() {
  window.addEventListener('error', (ev) => {
    const where = ev.filename ? ` (${ev.filename.split('/').pop()}:${ev.lineno})` : '';
    log('error', 'js', `${ev.message}${where}`, { data: ev.error?.stack?.slice(0, 600) });
  });
  window.addEventListener('unhandledrejection', (ev) => {
    if (ev.reason == null) { ev.preventDefault(); log('warn', 'js', 'Promesse rejetée sans motif (ignorée)'); return; }
    log('error', 'js', `Promesse rejetée: ${fmtArg(ev.reason)}`, { data: ev.reason?.stack?.slice(0, 600) });
  });
  for (const level of ['error', 'warn']) {
    const orig = console[level].bind(console);
    let busy = false;
    console[level] = (...args) => {
      orig(...args);
      if (busy) return;
      busy = true;
      try { log(level, 'console', args.map(fmtArg).join(' ').slice(0, 300)); } finally { busy = false; }
    };
  }
}
