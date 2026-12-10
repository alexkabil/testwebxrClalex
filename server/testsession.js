// Sessions de test (lot 3) : « jouer en tant que » un rôle ou un type d’appareil, avec un BILLET à usage unique et à durée courte.
// Voir docs/17-banc-d-essai-metaadmin.md § 5.
//
// Le billet est créé par un METAADMIN (interface d’administration, niveau « modèle »), jamais par un joueur. Il porte des rôles FORCÉS (un sous-ensemble des
// rôles du domaine) et un appareil / mode DÉCLARÉS forcés. Le joueur l’utilise en ouvrant `/?ticket=<billet>` : son client le joint à son `hello`.
//   - à usage unique : le billet est consommé au premier `hello` qui le présente (valide ou non, il ne sert qu’une fois) ;
//   - à durée courte : 5 minutes par défaut (30 s à 15 min) ; périmé, il est ignoré ;
//   - invisible de l’extérieur : le serveur ne garde que l’EMPREINTE du billet ; un billet forgé, rejoué, périmé ou inconnu est ignoré SANS erreur
//     bavarde (le joueur entre comme un joueur ordinaire, sans aucun privilège : un client ordinaire ne peut jamais se donner des rôles ni un appareil).
//   - les rôles forcés REMPLACENT ceux de la session (Participant, Editeur) et les affectations de scène : pas de cumul avec les droits d’administration.
import { createHash, randomBytes } from 'node:crypto';
import { KINDS, MODES, capsFor } from '../public/js/system.js';
import { ROLE } from '../public/js/metamodel.js';

export const TICKET_FORMAT = /^[a-f0-9]{32}$/;
export const TICKET_LIMITS = { defaultTtlSec: 300, minTtlSec: 30, maxTtlSec: 900, pending: 20, roles: 8 };

const digest = (t) => createHash('sha256').update(t).digest('hex');
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Valide une demande de billet. Les rôles doivent être ceux du domaine en service (sans domaine : les deux rôles historiques d’un joueur).
 * @returns {{ok:true, roles:string[], device:{kind:string,mode:string,caps:string[]}|null, ttlSec:number}|{ok:false, reason:string, message:string}}
 */
export function validateTestRequest(msg, domain) {
  if (!isObj(msg)) return { ok: false, reason: 'invalid-request', message: 'demande illisible' };
  if (!Array.isArray(msg.roles) || !msg.roles.length) return { ok: false, reason: 'invalid-roles', message: 'au moins un rôle est demandé (roles : liste de noms de rôles du domaine)' };
  if (msg.roles.length > TICKET_LIMITS.roles) return { ok: false, reason: 'invalid-roles', message: `au plus ${TICKET_LIMITS.roles} rôles` };
  const defs = domain?.active ? domain.roleDefs ?? [] : [];
  const roles = [];
  for (const r of msg.roles) {
    if (typeof r !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(r)) return { ok: false, reason: 'invalid-roles', message: 'nom de rôle invalide' };
    const known = domain?.active ? defs.find((d) => d.id === r) : [ROLE.PARTICIPANT, ROLE.EDITOR].includes(r) ? { actorKind: 'human' } : null;
    if (!known) return { ok: false, reason: 'unknown-role', message: `rôle « ${r} » : ce n’est pas un rôle du domaine en service${domain?.active ? ` (rôles : ${defs.map((d) => d.id).join(', ') || 'aucun'})` : ' (sans domaine : Participant ou Editeur)'}` };
    if (known.actorKind === 'agent') return { ok: false, reason: 'role-for-agents', message: `le rôle « ${r} » est réservé aux agents (actorKind: "agent") : un joueur ne peut pas le tenir` };
    if (!roles.includes(r)) roles.push(r);
  }
  let device = null;
  if (msg.device !== undefined && msg.device !== null) {
    if (!isObj(msg.device) || !KINDS.includes(msg.device.kind)) return { ok: false, reason: 'invalid-device', message: `appareil inconnu (attendu : ${KINDS.join(', ')})` };
    const mode = msg.device.mode === undefined ? 'desktop' : msg.device.mode;
    if (!MODES.includes(mode)) return { ok: false, reason: 'invalid-device', message: `mode inconnu (attendu : ${MODES.join(', ')})` };
    device = { kind: msg.device.kind, mode, caps: capsFor(msg.device.kind, mode) };
  }
  let ttlSec = TICKET_LIMITS.defaultTtlSec;
  if (msg.ttlSec !== undefined) {
    if (!Number.isInteger(msg.ttlSec) || msg.ttlSec < TICKET_LIMITS.minTtlSec || msg.ttlSec > TICKET_LIMITS.maxTtlSec) return { ok: false, reason: 'invalid-ttl', message: `durée entre ${TICKET_LIMITS.minTtlSec} et ${TICKET_LIMITS.maxTtlSec} secondes` };
    ttlSec = msg.ttlSec;
  }
  return { ok: true, roles, device, ttlSec };
}

/** Les billets en attente (en mémoire seulement : ils ne survivent pas à un redémarrage). */
export function createTicketStore({ now = Date.now, random = (n) => randomBytes(n).toString('hex') } = {}) {
  const pending = new Map();   // empreinte → { roles, device, expiresAt, createdAt }
  const prune = () => { const t = now(); for (const [k, v] of pending) if (v.expiresAt <= t) pending.delete(k); };
  return {
    /** @returns {{ticket:string, expiresAt:number}} le billet en clair, montré UNE fois à celui qui le crée */
    create({ roles, device, ttlSec }) {
      prune();
      while (pending.size >= TICKET_LIMITS.pending) pending.delete(pending.keys().next().value);   // le plus ancien cède la place
      const ticket = random(16);
      const createdAt = now();
      pending.set(digest(ticket), { roles: [...roles], device: device ? { ...device, caps: [...device.caps] } : null, createdAt, expiresAt: createdAt + ttlSec * 1000 });
      return { ticket, expiresAt: createdAt + ttlSec * 1000 };
    },
    /** Consomme un billet : valide et non périmé → ses droits ; sinon null. Un billet ne sert qu’UNE fois (même un billet périmé est retiré). */
    consume(ticket) {
      if (typeof ticket !== 'string' || !TICKET_FORMAT.test(ticket)) return null;
      const key = digest(ticket);
      const e = pending.get(key);
      if (!e) return null;
      pending.delete(key);
      if (e.expiresAt <= now()) return null;
      return e;
    },
    revokeAll() { const n = pending.size; pending.clear(); return n; },
    get size() { prune(); return pending.size; },
  };
}
