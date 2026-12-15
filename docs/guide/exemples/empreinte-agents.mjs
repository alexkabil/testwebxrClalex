// Empreinte d’une exécution d’AGENTS (guide, chapitre 6 § 8 et chapitre 7b) : la même scène, la même graine et la même horloge SIMULÉE donnent la même suite d’actions.
// Aucun serveur, aucun réseau : le moteur d’agents et le moteur de procédures tournent dans ce processus, avec une horloge qui avance par pas de 100 ms.
//
// Usage :
//   node docs/guide/exemples/empreinte-agents.mjs <domaine sans extension> <procédure> <agents> [secondes]
//   <agents> : identifiants d’agents de la scène séparés par des virgules ; « scene » = ceux qui démarrent avec la scène (autoStart)
// Exemples :
//   node docs/guide/exemples/empreinte-agents.mjs domains/monde-agents TrouverLesCibles scene,verif1,veilleur1 90
//   node docs/guide/exemples/empreinte-agents.mjs docs/guide/exemples/labo-casque Calibrer poste1,casque1 60
// Sortie : { hash, actions, ends } — hash = empreinte 32 bits (FNV-1a) de la trace de l’agent (actions, cibles, valeurs, dates) ; actions = longueur de la trace.
// Ce programme n’est pas utilisé par l’application : il n’appartient qu’au guide. Les agents sont des participants SIMULÉS, pas des personnes.
import path from 'node:path';
import { loadDomainFiles } from '../../../server/domain.js';
import { build, fingerprint } from '../../../test/fixtures/agent-harness.mjs';

const [domaine, procedure, agents = 'scene', secondes = '60'] = process.argv.slice(2);
if (!domaine || !procedure) { console.error('usage : node docs/guide/exemples/empreinte-agents.mjs <domaine sans extension> <procédure> <agents> [secondes]'); process.exit(2); }
const t = build({ domainObj: loadDomainFiles(path.resolve(`${domaine}.xrm.json`)) });
for (const id of agents.split(',').map((s) => s.trim()).filter(Boolean)) {
  if (id === 'scene') t.rt.startScene(); else { const r = t.rt.start(id); if (!r.ok) { console.error(`agent « ${id} » : ${r.detail ?? r.reason}`); process.exit(2); } }
}
t.activity.start(procedure);
t.run(Number(secondes) || 60);
for (const a of t.rt.agents.values()) console.log(`${a.name.padEnd(14)} simule : ${(a.device ? `${a.device.kind} / ${a.device.mode}` : '(rien)').padEnd(20)} locomotion : ${a.locomotion.padEnd(8)} actions : ${t.rt.trace.filter((x) => x.agent === a.id).length}`);
console.log(JSON.stringify(fingerprint(t)));
