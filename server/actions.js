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

/* ------------------------------------------------- intentions d'un AGENT (phase 4) */
// La machine à états d'un agent (`AgentClass.behavior`) lui demande d'agir par ces actions : elles RETOURNENT une demande « intent » que le
// BehaviorEngine transmet au moteur d'agents (server/agents.js) quand le dispatch aboutit. L'agent l'exécute avec les mêmes droits et les mêmes
// règles qu'un joueur (rien n'est écrit directement dans le monde). Hors de la machine d'un agent, le moteur refuse la demande.
const idOf = (v) => (v && typeof v === 'object' && typeof v.id === 'string' ? v.id : typeof v === 'string' ? v : null);
const intent = (name, args = {}) => [{ kind: 'intent', name, args }];
/** `agentMode` : { mode: 'procedure' | 'goal' | 'wander' | 'idle' } — change l'activité de l'agent. */
registerAction('agentMode', ({ args }) => intent('mode', { mode: String(args.mode ?? '') }));
/** `agentGoto` : { entity } (un objet ou un acteur) ou { x, z } — marche (ou se téléporte) vers la cible. */
registerAction('agentGoto', ({ args }) => intent('goto', { entity: idOf(args.entity), x: typeof args.x === 'number' ? args.x : null, z: typeof args.z === 'number' ? args.z : null }));
/** `agentSelect` : { entity } — le sélectionne (comme un joueur : le serveur peut refuser). */
registerAction('agentSelect', ({ args }) => intent('select', { entity: idOf(args.entity) }));
/** `agentDeselect` : { entity? } — lâche l'objet (ou tout ce qu'il tient). */
registerAction('agentDeselect', ({ args }) => intent('deselect', { entity: idOf(args.entity) }));
/** `agentSay` : { to, text } — informe un participant (message `agent` de performative « inform »). */
registerAction('agentSay', ({ args }) => intent('say', { to: idOf(args.to), text: String(args.text ?? '').slice(0, 80) }));
