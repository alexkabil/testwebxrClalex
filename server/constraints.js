// Lot M1 : contraintes de classe IMPOSÉES par le moteur. Voir docs/09-comportements-et-contraintes.md § 9.
//
// Une classe qui déclare `enforceConstraints: true` demande au serveur d'IMPOSER les contraintes (`constraints`) qu'ELLE déclare : elles valent pour ses
// instances et pour celles de ses classes filles (une contrainte héritée n'est imposée que si la classe qui la déclare le demande). Sans cette clé, les
// contraintes restent OBSERVÉES (le banc d'essai les évalue, le moteur ne fait rien) : comportement identique à avant le lot.
//
// Ce module ne connaît ni le monde ni le réseau : il compile les contraintes imposées d'un modèle (une fois, au chargement du domaine) et les évalue sur des
// objets à travers des VUES fournies par l'appelant (celles du moteur de comportements : `self`, `world`, `holder` comme dans une garde). L'évaluation passe
// par public/js/expr.js (sans eval, à budget borné) ; `actor` et `event` valent null (une contrainte est un invariant de l'instance, pas d'un événement).
//
// Règle : une contrainte imposée est SATISFAITE si et seulement si elle vaut exactement `true`. Une valeur fausse, `null` ou une erreur d'évaluation (type,
// budget…) est une VIOLATION (refus prudent : on ne laisse pas passer ce qu'on ne sait pas vérifier ; le message dit laquelle).
import { parseExpr, evalExpr, formatError } from '../public/js/expr.js';
import { classChain } from '../public/js/metamodel.js';

export const CONSTRAINT_LIMITS = Object.freeze({
  exprSteps: 2000,      // nœuds par évaluation d'une contrainte (comme une garde)
  steps: 100000,        // nœuds par contrôle (toutes instances et contraintes confondues) : au-delà, le contrôle échoue → refus
  report: 20,           // violations rapportées au plus (chargement d'une scène)
});

/**
 * Compile les contraintes imposées d'un modèle validé. @returns {Map<string, object[]>} classe (concrète ou non) → contraintes imposées qui s'appliquent à
 * ses instances : { id: 'Classe.constraints[j]', classId (classe qui la déclare), index, src, ast, global }. `global` : l'expression lit `world` (le
 * changement d'un objet peut alors violer la contrainte d'un AUTRE objet) ; sinon seule l'instance changée est contrôlée. Map vide : rien n'est imposé.
 */
export function compileEnforced(model) {
  const out = new Map();
  if (!model?.classes?.some((k) => k.enforceConstraints === true)) return out;
  const own = new Map();   // classe déclarante → ses contraintes compilées (une seule fois)
  for (const k of model.classes) {
    if (k.enforceConstraints !== true) continue;
    own.set(k.id, k.constraints.map((src, index) => {
      const p = parseExpr(src);   // le validateur a déjà refusé une expression invalide : un échec ici est donc impossible, il resterait une violation
      return { id: `${k.id}.constraints[${index}]`, classId: k.id, index, src, ast: p.ok ? p.ast : null, global: p.ok ? p.refs.some((r) => r.root === 'world') : false };
    }));
  }
  for (const k of model.classes) {
    const list = classChain(model, k.id).flatMap((c) => own.get(c.id) ?? []);
    if (list.length) out.set(k.id, list);
  }
  return out;
}

/**
 * Contrôle les contraintes imposées sur des objets du monde.
 * @param {{enforced: Map<string, object[]>, objects: Iterable<object>, focus?: Set<string>|null, views: {viewOf:Function, worldView:Function, actorViewById?:Function},
 *          all?: boolean, limits?: object}} p
 *   `focus` : les objets CHANGÉS (leurs contraintes sont toutes évaluées ; les autres objets ne le sont que pour les contraintes `global`) ; null = tous.
 *   `all` : rapporter toutes les violations (au plus `limits.report`) au lieu de s'arrêter à la première.
 * @returns {object[]} violations : { constraint, classId, src, entity, label, value?, error?, message } (vide : tout est satisfait)
 */
export function checkConstraints({ enforced, objects, focus = null, views, all = false, limits = {} }) {
  const L = { ...CONSTRAINT_LIMITS, ...limits };
  const out = [];
  if (!enforced?.size) return out;
  let steps = 0, wv = null;
  for (const o of objects) {
    const list = enforced.get(o?.classId);
    if (!list) continue;
    const inFocus = !focus || focus.has(o.id);
    for (const c of list) {
      if (!inFocus && !c.global) continue;
      wv ??= views.worldView();
      const room = L.steps - steps;
      let r;
      if (!c.ast) r = { ok: false, error: { code: 'internal', msg: 'contrainte non analysable' }, steps: 0 };
      else if (room <= 0) r = { ok: false, error: { code: 'budget', msg: `budget du contrôle des contraintes dépassé (${L.steps} nœuds)` }, steps: 0 };
      else r = evalExpr(c.ast, { self: views.viewOf(o), actor: null, event: null, world: wv, holder: views.actorViewById?.(o.sel) ?? null }, { maxSteps: Math.min(L.exprSteps, room) });
      steps += r.steps ?? 0;
      if (r.ok && r.value === true) continue;
      const why = r.ok ? `vaudrait ${JSON.stringify(r.value) ?? 'null'}` : `non évaluable : ${formatError(r.error)}`;
      out.push({
        constraint: c.id, classId: c.classId, src: c.src, entity: o.id, label: o.label ?? o.id, ...(r.ok ? { value: r.value } : { error: formatError(r.error) }),
        message: `contrainte imposée ${c.id} « ${c.src} » ${why} pour ${o.label ?? o.id} (${o.id})`,
      });
      if (!all || out.length >= L.report) return out;
    }
  }
  return out;
}
