// Registre des COMPORTEMENTS OPAQUES (« opaque behavior » de MASCARET) : des fonctions écrites par le développeur, enregistrées ICI à l'avance,
// qu'une machine à états appelle par leur NOM (`{ kind: 'opaque', name: 'increment', property: 'level' }`).
//
// Règle de sécurité : on n'exécute JAMAIS du code reçu — ni du réseau, ni d'un fichier de modèle, ni d'un XMI. Un modèle ne peut que
// NOMMER une action de cette liste ; un nom inconnu dans une machine active arrête le chargement (erreur précise).
//
// Une action opaque ne touche pas au monde : elle LIT un contexte (vues en lecture seule) et RETOURNE des demandes, que le moteur exécute
// avec les mêmes règles et le même journal d'annulation que les actions déclaratives :
//   { kind: 'setProperty', entity?: id, property: nom, value }       (entity absente = l'entité de la machine)
//   { kind: 'notify', to?: [id d'acteur…], text, level? }
//   { kind: 'sendSignal', to?: id d'entité, name, payload? }
// contexte : { self, actor, event, world, args } — args = les autres arguments de l'action, évalués (littéraux, expressions, textes).

const registry = new Map();

/** Enregistre une action opaque (au démarrage du serveur, ou dans un test). Le nom suit la règle des identifiants du métamodèle. */
export function registerAction(name, fn) {
  if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(name)) throw new Error(`nom d’action opaque invalide : ${name}`);
  if (typeof fn !== 'function') throw new Error(`l’action opaque « ${name} » doit être une fonction`);
  registry.set(name, fn);
}

export const hasAction = (name) => registry.has(name);
export const getAction = (name) => registry.get(name);
export const listActions = () => [...registry.keys()];
/** Pour les tests : retire une action enregistrée. */
export const unregisterAction = (name) => registry.delete(name);

/* ----------------------------------------------------------- actions fournies */
/** Ne fait rien (utile pour décrire une étape que seul un journal observe). */
registerAction('noop', () => []);

/** Ajoute `by` (défaut 1) à la propriété numérique `property` de l'entité ; le moteur refuse si le résultat sort de l'intervalle de la propriété. */
registerAction('increment', ({ self, args }) => {
  const prop = typeof args.property === 'string' ? args.property : null;
  if (!prop || typeof self[prop] !== 'number') throw new Error(`increment : « property » doit nommer une propriété numérique de l’entité (reçu : ${JSON.stringify(args.property)})`);
  const by = typeof args.by === 'number' && Number.isFinite(args.by) ? args.by : 1;
  return [{ kind: 'setProperty', property: prop, value: self[prop] + by }];
});

/** Inverse la propriété booléenne `property` de l'entité. */
registerAction('toggle', ({ self, args }) => {
  const prop = typeof args.property === 'string' ? args.property : null;
  if (!prop || typeof self[prop] !== 'boolean') throw new Error(`toggle : « property » doit nommer une propriété booléenne de l’entité (reçu : ${JSON.stringify(args.property)})`);
  return [{ kind: 'setProperty', property: prop, value: !self[prop] }];
});
