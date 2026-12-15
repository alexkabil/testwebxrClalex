// Banc d'essai déterministe des agents (lot D) : le moteur d'agents, le moteur de procédures et un « serveur en miniature » (mêmes règles que handleClientMessage pour les messages
// dont les agents se servent), avec une horloge SIMULÉE. Sert à calculer l'EMPREINTE d'une exécution d'agents (trace) : même domaine + même graine + même horloge ⇒ même empreinte.
// Copie de l'outillage de test/agents.test.mjs (qui reste autonome) ; utilisé par test/procedure-device.test.mjs.
import { World } from '../../server/world.js';
import { loadDomainDocs } from '../../server/domain.js';
import { BehaviorEngine } from '../../server/behavior.js';
import { ActivityEngine } from '../../server/activity.js';
import { AgentRuntime, hash32 } from '../../server/agents.js';

export const build = ({ model = null, scene = null, only = null, limits = {}, seedOverride = null, clockMs = null, domainObj = null } = {}) => {
  const m = model ? JSON.parse(JSON.stringify(model)) : null;
  if (only && m) m.organisation.procedures = m.organisation.procedures.filter((p) => only.includes(p.id));
  const sc = scene ? JSON.parse(JSON.stringify(scene)) : null;
  if (seedOverride !== null && sc) sc.seed = seedOverride;
  const t = { clock: 1_000_000, recs: [], sent: [], logs: [] };
  const now = () => t.clock;
  const world = new World({ domain: domainObj ?? loadDomainDocs(m, sc) });
  const views = new BehaviorEngine({ world, now });
  const behavior = views.active ? views : null;
  const activity = new ActivityEngine({ domain: world.domain, world, views, now, listActors: () => [...world.users.keys()].map((id) => world.actorOf(id)) });
  activity.onEmit(({ rec }) => { if (rec) t.recs.push(rec); });
  // « le serveur », en miniature : les mêmes règles que handleClientMessage (index.js) pour les messages dont les agents se servent
  const handle = (a, msg) => {
    const u = a.user, actor = world.actorOf(u.id);
    const deny = (reason, id = null) => a.conn.onMessage?.({ t: 'deny', id, reason, owner: null });
    switch (msg.t) {
      case 'pose': if (!world.inZone(msg.h[0], msg.h[2])) return deny('out-of-zone'); u.pose = { h: msg.h, c: msg.c }; u.poseDirty = true; t.recs.push({ e: 'pose', uid: u.id }); break;
      case 'hover': world.setHover(u.id, msg.ids); break;
      case 'select': { const r = world.select(u.id, msg.id); if (!r.ok) return deny(r.reason, msg.id); t.recs.push({ e: 'select', uid: u.id, obj: msg.id }); activity.notify({ kind: 'user.select', entity: msg.id, actor }); break; }
      case 'deselect': { const r = world.deselect(u.id, msg.id); if (!r.ok) return deny(r.reason, msg.id); t.recs.push({ e: 'deselect', uid: u.id, obj: msg.id }); activity.notify({ kind: 'user.deselect', entity: msg.id, actor }); break; }
      case 'setParam': { const r = world.setParam(actor, msg.id, msg.key, msg.value); if (!r.ok) return deny(r.reason, msg.id); t.recs.push({ e: 'param', uid: u.id, obj: msg.id, key: msg.key, value: msg.value }); activity.notify({ kind: 'user.param', entity: msg.id, actor, property: msg.key, key: msg.key, value: msg.value }); break; }
      case 'log': t.recs.push({ e: 'teleport', uid: u.id }); break;
      default: break;
    }
  };
  const host = {
    join(user) { const u = world.addAgent(user); if (u) { t.recs.push({ e: 'join', uid: u.id, kind: 'agent' }); activity.actorJoined(world.actorOf(u.id)); } return u; },
    act: handle,
    leave(a) { world.removeUser(a.id); activity.actorLeft({ kind: 'agent', id: a.id }); },
    send(id, msg) { t.sent.push({ to: id, msg }); },
    record(ev) { t.recs.push(ev); },
    log(level, msg) { t.logs.push({ level, msg }); },
  };
  const rt = new AgentRuntime({ world, domain: world.domain, views, behavior, activity, host, now, clock: clockMs ?? (() => 0), limits: { budgetMs: Infinity, ...limits } });
  const human = (name) => { const u = world.addUser({ name, token: name, conn: null, device: 'desktop' }); return u; };
  const run = (seconds, stepMs = 100) => { for (let i = 0; i < (seconds * 1000) / stepMs; i++) { t.clock += stepMs; rt.tick(); activity.tick(); behavior?.tick(); } };
  return { ...t, get clock() { return t.clock; }, t, world, views, behavior, activity, rt, host, human, run, handle };
};

/** Empreinte d'une exécution : hash32 de la trace de l'agent (actions, cibles, valeurs, dates) + nombre d'actions + issue des procédures. */
export function fingerprint(t) {
  const trace = JSON.stringify(t.rt.trace);
  const ends = t.recs.filter((x) => x.e === 'procedure.end').map((x) => `${x.procedureId}:${x.status}`).join(',');
  return { hash: hash32(trace).toString(16).padStart(8, '0'), actions: t.rt.trace.length, ends };
}
