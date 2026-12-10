// Test de l'ActivityEngine (phase 3) : procédures, étapes, rôles, faisabilité, avancement, détours, blocages, exécutions individuelles et
// partagées, acteurs « agent », expressions hostiles, ET analyse par procédure des événements produits — SANS réseau, avec une horloge simulée
// (les durées attendues sont donc exactes). Usage : node test/activity.test.mjs
import { validateDomain, parseStepAction } from '../public/js/metamodel.js';
import { World } from '../server/world.js';
import { loadDomainDocs } from '../server/domain.js';
import { BehaviorEngine } from '../server/behavior.js';
import { ActivityEngine } from '../server/activity.js';
import { analyze, parseRecording, usersCsv, selectionsCsv, procedureRunsCsv, procedureStepsCsv } from '../server/analysis.js';

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);

/* ---------------------------------------------------------------- le domaine d'essai */
const props = [
  { name: 'found', type: 'bool', default: false, writableBy: ['Participant', 'Robot'] },
  { name: 'level', type: 'int', range: [0, 5], default: 0, writableBy: ['Participant', 'Robot'] },
  { name: 'tag', type: 'enum', values: ['none', 'target', 'decoy'], default: 'none', writableBy: ['Participant', 'Robot'] },
];
const trouver = {
  id: 'Trouver', description: 'Trouver une cible', autoStart: false,
  steps: [
    { id: 'Chercher', role: 'Participant', action: 'user.select', on: 'Base', description: 'Sélectionnez un objet', post: ['self.holder = actor'], next: ['Evaluer'] },
    { id: 'Evaluer', role: 'Participant', action: 'setProperty:found', on: 'Base', pre: ['self.holder = actor'], preText: ['tenir l’objet'], post: ['self.found'], next: ['Etiqueter'] },
    { id: 'Etiqueter', role: 'Participant', action: 'setProperty:tag', on: 'Base', pre: ['self.holder = actor', 'self.found'], preText: ['tenir l’objet', 'objet trouvé'], post: ["self.tag != 'none'"], next: [] },
  ],
};
const MODEL = {
  format: 'xr-vem-domain', version: 1, id: 'essai', name: 'Essai des activités',
  organisation: {
    roles: [{ id: 'Participant', actorKind: 'any' }, { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }, { id: 'Robot', actorKind: 'agent' }],
    procedures: [
      trouver,
      { id: 'Collectif', mode: 'shared', autoStart: false, steps: [
        { id: 'Prendre', role: 'Participant', action: 'user.select', on: 'Base', post: ['self.holder = actor'], next: ['Lacher'] },
        { id: 'Lacher', role: 'Participant', action: 'user.deselect', on: 'Base', next: [] }] },
      { id: 'Auto', autoStart: true, timeLimitSec: 10, steps: [{ id: 'Seul', role: 'Participant', action: 'user.select', on: 'Base', next: [] }] },
      { id: 'Reserve', steps: [{ id: 'Pupitre', role: 'Editeur', action: 'user.select', on: 'Base', pre: ['self.found'], preText: ['objet trouvé'], next: [] }] },
      { id: 'Hostile', steps: [
        { id: 'Piege', role: 'Participant', action: 'user.select', on: 'Base', pre: ['self.level + self.tag = 1'], post: ['1 / 0 = 1'], next: ['Piege2'] },
        { id: 'Piege2', role: 'Participant', action: 'user.deselect', on: 'Base', pre: ['self.found.x = 1', "size(world.objects) > 1000000000 or world.objects[0].p[9] = 1"], next: [] }] },
      { id: 'Boucle', steps: [{ id: 'A', role: 'Participant', action: 'user.select', on: 'Base', next: ['B'] }, { id: 'B', role: 'Participant', action: 'user.deselect', on: 'Base', next: ['A'] }] },
      { id: 'Curieux', steps: [{ id: 'X', role: 'Participant', action: 'danse', on: 'Base', next: [] }] },
    ],
  },
  machines: [],
  classes: [
    { id: 'Base', abstract: true, interaction: { selectable: true }, properties: props },
    { id: 'Cible', extends: 'Base' }, { id: 'Leurre', extends: 'Base' }, { id: 'Mur', interaction: { selectable: false } },
  ],
};
const SCENE = {
  format: 'xr-vem-scene', version: 1, domain: 'essai',
  instances: [['Cible', 0], ['Cible', 1], ['Leurre', 2], ['Mur', 3]].map(([c, i]) => ({ id: `obj-${i}`, class: c, label: `${c} ${i}`, p: [i, 1.2, 0] })),
  assignments: [{ role: 'Participant', who: 'any-agent' }, { role: 'Admin', who: 'admin' }, { role: 'Editeur', who: 'name:Chef' }, { role: 'Participant', who: 'any-player' }],
};

let clock = 100000;
const build = ({ model = MODEL, scene = SCENE, only = null, limits = {} } = {}) => {
  const m = JSON.parse(JSON.stringify(model));
  if (only) m.organisation.procedures = m.organisation.procedures.filter((p) => only.includes(p.id));
  const world = new World({ domain: loadDomainDocs(m, scene) });
  const views = new BehaviorEngine({ world, now: () => clock });
  const eng = new ActivityEngine({ domain: world.domain, world, views, now: () => clock, limits });
  const out = { recs: [], msgs: [] };
  eng.onEmit(({ rec, msg, to }) => { if (rec) out.recs.push(rec); if (msg) out.msgs.push({ ...msg, to }); });
  const join = (name, token = name) => { const u = world.addUser({ name, token, conn: null, device: 'desktop' }); return world.actorOf(u.id); };
  /** Une action de joueur, comme index.js : le monde applique, puis le moteur est prévenu. */
  const select = (a, id) => { const r = world.select(a.id, id); if (r.ok) eng.notify({ kind: 'user.select', entity: id, actor: world.actorOf(a.id) }); return r; };
  const deselect = (a, id) => { const r = world.deselect(a.id, id); if (r.ok) eng.notify({ kind: 'user.deselect', entity: id, actor: world.actorOf(a.id) }); return r; };
  const param = (a, id, key, value) => { const r = world.setParam(a.id, id, key, value); if (r.ok) eng.notify({ kind: 'user.param', entity: id, actor: world.actorOf(a.id), property: key, key, value }); return r; };
  /** Un AGENT agit (le moteur d'agents est la phase 4) : le monde est modifié comme pour un joueur, puis le moteur est prévenu. */
  const agentSelect = (ag, id) => { world.objects.get(id).sel = ag.id; eng.notify({ kind: 'user.select', entity: id, actor: ag }); };
  const agentDeselect = (ag, id) => { world.objects.get(id).sel = null; eng.notify({ kind: 'user.deselect', entity: id, actor: ag }); };
  const agentParam = (ag, id, key, value) => { const r = world.setParam(ag, id, key, value); if (r.ok) eng.notify({ kind: 'user.param', entity: id, actor: ag, property: key, key, value }); return r; };
  return { world, views, eng, join, select, deselect, param, agentSelect, agentDeselect, agentParam, ...out };
};
const kinds = (t) => t.recs.map((r) => r.e);
const last = (t, e) => t.recs.filter((r) => r.e === e).at(-1);
const runOf = (t, id) => t.eng.running().find((r) => r.id === id);

/* ================================================================================================ */
section('1. Chargement : procédures compilées, actions inconnues et affectations signalées');
{
  const t = build();
  check(t.eng.active && [...t.eng.procs.keys()].join() === 'Trouver,Collectif,Auto,Reserve,Hostile,Boucle,Curieux', 'sept procédures compilées', [...t.eng.procs.keys()].join());
  check(t.eng.warnings.length === 1 && /« Curieux ».*« X ».*« danse »/.test(t.eng.warnings[0]), 'action non observable : avertissement précis (procédure, étape, action)', J(t.eng.warnings));
  const w2 = build({ scene: { ...SCENE, assignments: [{ role: 'Participant', who: 'tout-le-monde' }] } });
  check(w2.eng.warnings.some((x) => /tout-le-monde/.test(x)), 'affectation « who » inconnue : avertissement');
  check(!new ActivityEngine({ domain: new World().domain, world: new World(), views: new BehaviorEngine({ world: new World() }) }).active, 'sans domaine (ou sans procédure) : moteur inactif');
  check(J(parseStepAction('setProperty:found')) === J({ kind: 'property', name: 'found' }) && J(parseStepAction('user.select')) === J({ kind: 'event', event: 'user.select' }) && parseStepAction('danse') === null && parseStepAction('time') === null, 'grammaire des actions d’étape');
  const v = validateDomain({ ...MODEL, organisation: { ...MODEL.organisation, procedures: [{ id: 'P', mode: 'collectif', timeLimitSec: 0, entry: 'Z', steps: [{ id: 'S', role: 'Participant', action: 'user.select', next: [] }] }] } });
  check(!v.ok && v.errors.some((e) => e.path === 'organisation.procedures[0].mode') && v.errors.some((e) => e.path === 'organisation.procedures[0].timeLimitSec') && v.errors.some((e) => e.path === 'organisation.procedures[0].entry'), 'validation : mode, délai limite et étape d’entrée fautifs, chemins précis', J(v.errors.map((e) => e.path)));
  const v2 = validateDomain(JSON.parse(JSON.stringify(MODEL)));
  const tr = v2.domain.organisation.procedures[0];
  check(v2.ok && tr.mode === 'individual' && tr.autoStart === false && tr.steps[1].preText[0] === 'tenir l’objet' && v2.domain.organisation.procedures[2].timeLimitSec === 10, 'valeurs par défaut (individual, sans démarrage automatique) et champs conservés');
}

/* ================================================================================================ */
section('2. feasible : rôle, préconditions manquantes lisibles, candidats, acteur agent');
{
  const t = build();
  const alice = t.join('Alice'), bob = t.join('Bob');
  let f = t.eng.feasible('Trouver.Chercher', alice);
  check(f.ok && f.missing.length === 0 && f.all, 'étape sans précondition : faisable', J(f));
  f = t.eng.feasible('Trouver.Evaluer', alice);
  check(!f.ok && J(f.missing) === J(['tenir l’objet']) && f.details[0].expr === 'self.holder = actor' && f.details[0].kind === 'pre', 'précondition non satisfaite : texte lisible (preText) ET expression conservée', J(f));
  t.select(alice, 'obj-0');
  f = t.eng.feasible('Trouver.Evaluer', alice);
  check(f.ok && J(f.candidates) === J(['obj-0']), 'après sélection : faisable, avec l’entité candidate', J(f));
  check(!t.eng.feasible('Trouver.Evaluer', bob).ok, 'la précondition dépend de l’acteur : Bob (qui ne tient rien) ne peut pas');
  f = t.eng.feasible('Trouver.Etiqueter', alice);
  check(!f.ok && J(f.missing) === J(['objet trouvé']), 'plusieurs conditions : seule celle qui manque est listée', J(f));
  f = t.eng.feasible('Reserve.Pupitre', alice);
  check(!f.ok && f.missing[0] === 'rôle « Editeur » requis' && f.details[0].kind === 'role', 'rôle manquant : « rôle « Editeur » requis »', J(f));
  const chef = t.join('Chef');
  check(t.eng.resolve(chef).roles.includes('Editeur') && t.eng.feasible('Reserve.Pupitre', chef).missing[0] === 'objet trouvé', 'scene.assignments : « name:Chef » reçoit le rôle Editeur');
  check(!t.eng.feasible('Trouver.Nope', alice).ok && !t.eng.feasible('Trouver.Chercher', { kind: 'robot', id: 'x' }).ok, 'étape inconnue, acteur invalide : { ok:false } sans exception');
  const agent = { kind: 'agent', id: 'ag-1', name: 'Robbie', roles: ['Robot'] };
  f = t.eng.feasible('Trouver.Chercher', agent);
  check(f.ok && t.eng.resolve(agent).roles.includes('Participant'), 'agent : rôle Participant par l’affectation « any-agent » ; faisable comme pour un humain', J(t.eng.resolve(agent)));
  check(t.eng.feasible('Chercher', alice, { procedure: 'Trouver' }).ok, 'étape désignée par son identifiant seul + procédure');
  check(!t.eng.resolve({ kind: 'agent', id: 'h1', roles: ['Admin'] }).roles.includes('Admin'), 'un rôle « human » n’est jamais tenu par un agent');
  const none = build({ scene: { ...SCENE, instances: [{ id: 'obj-3', class: 'Mur', label: 'Mur', p: [0, 0, 0] }] } });
  check(none.eng.feasible('Trouver.Chercher', none.join('Z')).missing[0] === 'aucun objet de classe « Base »', 'aucune entité de la classe visée : étape infaisable, dit pourquoi');
}

/* ================================================================================================ */
section('3. Exécution individuelle : étapes, durées exactes, journal, messages, succès');
{
  clock = 100000;
  const t = build({ only: ['Trouver'] });
  const alice = t.join('Alice');
  const r = t.eng.start('Trouver');
  check(r.ok && r.runs.length === 1 && t.eng.running().length === 1, 'start : une exécution pour le seul participant', J(r));
  const run = t.eng.running()[0];
  check(J(kinds(t)) === J(['procedure.start', 'step.start']) && t.recs[0].actors[0].id === alice.id && t.recs[0].actors[0].kind === 'human' && t.recs[1].step === 'Chercher' && t.recs[1].pre.ok, 'journal : procedure.start (ActorRef) puis step.start de l’étape d’entrée', J(t.recs));
  const m0 = t.msgs[0];
  check(m0.t === 'step' && m0.run === run.id && m0.procedure === 'Trouver' && m0.step === 'Chercher' && m0.role === 'Participant' && m0.status === 'start' && m0.desc === 'Sélectionnez un objet' && J(m0.to) === J([alice.id]) && m0.index === 1 && m0.total === 3, 'message « step » (start) : run, procédure, étape, rôle, statut, description, rang', J(m0));
  check(t.eng.start('Trouver').reason === 'already-running' || (t.eng.start('Trouver').skipped[0]?.reason === 'already-running'), 'start une 2e fois : pas de doublon pour le même participant');

  clock += 4000; t.select(alice, 'obj-0');
  let e = last(t, 'step.end');
  check(e.step === 'Chercher' && e.durationMs === 4000 && e.actor.id === alice.id && e.pre.ok && e.post.ok && e.entity === 'obj-0' && e.via === 'user.select', 'Chercher : fin après 4 s, acteur, entité, pre / post', J(e));
  check(last(t, 'step.start').step === 'Evaluer' && last(t, 'step.start').pre.ok, 'Evaluer devient active, faisable d’emblée (je tiens l’objet)');
  check(t.msgs.some((m) => m.status === 'done' && m.step === 'Chercher' && J(m.next) === J(['Evaluer'])) && t.msgs.at(-1).status === 'start' && t.msgs.at(-1).step === 'Evaluer', 'messages : « done » (avec la suite) puis « start » de l’étape suivante');

  clock += 6000; t.param(alice, 'obj-0', 'found', true);
  e = last(t, 'step.end');
  check(e.step === 'Evaluer' && e.durationMs === 6000 && e.via === 'user.param' && e.pre.ok && e.post.ok, 'Evaluer : 6 s', J(e));
  clock += 2500; t.param(alice, 'obj-0', 'tag', 'target');
  e = last(t, 'step.end');
  check(e.step === 'Etiqueter' && e.durationMs === 2500, 'Etiqueter : 2,5 s');
  const end = last(t, 'procedure.end');
  check(end.status === 'success' && end.durationMs === 12500 && end.steps === 3 && end.detours === 0 && !end.pending && t.eng.running().length === 0, 'procédure : succès, 12,5 s, 3 étapes, aucun détour', J(end));
  check(t.msgs.at(-1).status === 'end' && t.msgs.at(-1).result === 'success' && t.msgs.at(-1).step === null, 'message « step » (end) avec le résultat');
  check(t.eng.overview().recent[0].status === 'success' && t.eng.overview().runs.length === 0, 'vue d’ensemble : exécution terminée dans « recent »');

  // enregistrement → analyse : les durées retrouvées
  const text = [J({ type: 'meta', v: 1, id: 'x', name: 'X', startedAt: 100000 }), J({ type: 'procedures', ts: 100000, procedures: t.eng.definitions() }),
    J({ ts: 100000, e: 'join', uid: alice.id, name: 'Alice', color: '#fff', device: 'desktop' }), ...t.recs.map(J), J({ type: 'end', ts: clock, reason: 'stop' })].join('\n');
  const a = analyze(parseRecording(text));
  const P = a.procedures;
  check(P && P.runs.length === 1 && P.runs[0].success && P.runs[0].durationSec === 12.5 && J(P.runs[0].order) === J(['Chercher', 'Evaluer', 'Etiqueter']) && P.runs[0].detours === 0, 'analyse : une exécution réussie, 12,5 s, ordre réel des étapes', J(P?.runs?.[0]));
  check(J(P.runs[0].steps.map((s) => s.sec)) === J([4, 6, 2.5]) && P.procedures[0].stepStats.find((s) => s.step === 'Evaluer').sec.mean === 6, 'analyse : durées par étape [4, 6, 2,5] et moyennes par étape');
  check(P.successRate === 1 && P.procedures[0].durationSec.mean === 12.5 && P.procedures[0].byKind.human.runs === 1 && !P.procedures[0].byKind.agent && a.users[0].procedures.success === 1, 'analyse : taux de réussite, durée moyenne, genre « human », total par joueur');
  check(procedureRunsCsv(a).split('\r\n')[1].includes('run-1,Trouver,individual,human') && procedureStepsCsv(a).split('\r\n').length === 5, 'CSV : une ligne par exécution, une par étape');
  check(usersCsv(a).split('\r\n')[0].endsWith('errors,actor_kind,proc_runs,proc_success,proc_failed,proc_total_s,proc_detours,proc_blocked'), 'users.csv : colonnes de procédure AJOUTÉES à la fin');
}

/* ================================================================================================ */
section('4. Détours, essais ratés, mauvais rôle');
{
  clock = 200000;
  const t = build({ only: ['Trouver'] });
  const alice = t.join('Alice');
  t.eng.start('Trouver');
  clock += 1000; t.param(alice, 'obj-1', 'tag', 'x');                    // refusé par le monde (pas propriétaire) : le moteur n'est pas prévenu
  check(!t.recs.some((r) => r.e === 'step.detour'), 'une action refusée par le serveur n’est pas un détour (le moteur n’est pas notifié)');
  t.select(alice, 'obj-0');                                              // Chercher fait
  clock += 1000; t.select(alice, 'obj-1');                               // 2e sélection : Chercher déjà accomplie → répétition
  let d = last(t, 'step.detour');
  check(d.kind === 'repeat' && d.step === 'Chercher' && d.actor.id === alice.id && d.via === 'user.select' && d.entity === 'obj-1', 'sélection d’un autre objet : détour « repeat » (étape déjà accomplie)', J(d));
  clock += 500; t.param(alice, 'obj-1', 'tag', 'target');                // Etiqueter pas encore active (Evaluer l'est)
  d = last(t, 'step.detour');
  check(d.kind === 'out-of-order' && d.step === 'Etiqueter' && d.property === 'tag', 'étiqueter avant d’avoir déclaré « trouvé » : « out-of-order »', J(d));
  clock += 500; t.deselect(alice, 'obj-1');
  d = last(t, 'step.detour');
  check(d.kind === 'off-model' && !d.step && d.via === 'user.deselect', 'désélection : aucune étape ne la prévoit → « off-model »', J(d));
  clock += 500; t.param(alice, 'obj-0', 'found', false);                 // Evaluer attend found = true : valeur identique, refusée (unchanged)
  clock += 500; t.param(alice, 'obj-0', 'level', 3);                     // propriété hors modèle
  d = last(t, 'step.detour');
  check(d.kind === 'off-model' && d.property === 'level', 'régler la confiance (hors modèle) : « off-model »', J(d));
  // essai raté : l'étape Evaluer attend found = vrai ; on lui fait observer found = faux via notify direct (valeur remise à faux)
  t.eng.notify({ kind: 'user.param', entity: 'obj-0', actor: t.world.actorOf(alice.id), property: 'found', key: 'found', value: false });
  const at = last(t, 'step.attempt');
  check(at && at.step === 'Evaluer' && at.post.ok === false && J(at.post.missing) === J(['self.found']), 'postcondition fausse : « step.attempt » (essai raté), l’étape reste active', J(at));
  check(t.eng.running()[0].active.has('Evaluer') && t.eng.running()[0].detours === 4, '4 détours comptés, étape toujours active');
  clock += 1000; t.param(alice, 'obj-0', 'found', true);
  const e = last(t, 'step.end');
  check(e.step === 'Evaluer' && e.attempts === 1, 'l’étape finit ensuite, avec le nombre d’essais ratés', J(e));
  // mauvais rôle : un Robot (rôle Robot seulement) n'a pas Participant... via assignation il l'a ; on retire l'affectation
  const t2 = build({ only: ['Trouver'], scene: { ...SCENE, assignments: [] } });
  const rob = { kind: 'agent', id: 'ag-9', roles: ['Robot'] };
  t2.eng.start('Trouver', { actors: [{ kind: 'agent', id: 'ag-9', roles: ['Participant'] }] });
  t2.agentSelect({ kind: 'agent', id: 'ag-9', roles: ['Participant'] }, 'obj-0');
  check(last(t2, 'step.end')?.step === 'Chercher' && last(t2, 'step.end').actor.kind === 'agent', 'référence d’acteur avec ses rôles (sans affectation) : l’étape se termine');
  const t3 = build({ only: ['Trouver'], scene: { ...SCENE, assignments: [] } });
  t3.eng.start('Trouver', { actors: [rob] });
  check(t3.eng.running().length === 0 && t3.eng.start('Trouver', { actors: [rob] }).reason === 'no-actor', 'un agent qui ne tient pas le rôle de l’étape d’entrée n’a pas d’exécution');
}

/* ================================================================================================ */
section('5. Deux participants indépendants, et un agent');
{
  clock = 300000;
  const t = build({ only: ['Trouver'] });
  const alice = t.join('Alice'), bob = t.join('Bob');
  const agent = { kind: 'agent', id: 'ag-1', name: 'Robbie', roles: ['Robot'] };
  t.eng.registerAgent(agent);
  const r = t.eng.start('Trouver');
  check(r.ok && r.runs.length === 3 && t.eng.running().length === 3, 'start : une exécution PAR participant (deux humains + un agent)', J(r));
  const byActor = (id) => t.eng.running().find((x) => x.actors.has(id));
  clock += 3000; t.select(alice, 'obj-0');
  clock += 2000; t.select(bob, 'obj-1');
  check(byActor(alice.id).active.has('Evaluer') && byActor(bob.id).active.has('Evaluer') && byActor('ag-1').active.has('Chercher'), 'chacun avance à son rythme : Alice et Bob en « Evaluer », l’agent encore en « Chercher »');
  const ends = t.recs.filter((x) => x.e === 'step.end');
  check(ends.length === 2 && ends[0].durationMs === 3000 && ends[1].durationMs === 5000 && ends[0].actor.id === alice.id && ends[1].actor.id === bob.id, 'durées indépendantes (3 s, 5 s), chaque acteur sur SA ligne', J(ends.map((x) => [x.actor.id, x.durationMs])));
  const sentTo = (status, id) => t.msgs.filter((m) => m.status === status && m.to.includes(id)).length;
  check(sentTo('done', alice.id) === 1 && sentTo('done', bob.id) === 1 && sentTo('done', 'ag-1') === 0, 'les messages « step » ne vont qu’au joueur concerné');
  // l'agent : même moteur, même journal, genre conservé
  clock += 1000; t.agentSelect(agent, 'obj-2');
  const ae = last(t, 'step.end');
  check(ae.actor.kind === 'agent' && ae.actor.id === 'ag-1' && ae.step === 'Chercher' && ae.durationMs === 6000, 'l’agent termine « Chercher » : actor.kind = agent dans le journal', J(ae));
  // Alice finit ; l'agent aussi, avec un détour
  t.param(alice, 'obj-0', 'found', true); t.param(alice, 'obj-0', 'tag', 'target');
  check(last(t, 'procedure.end').actors[0].id === alice.id && last(t, 'procedure.end').status === 'success' && t.eng.running().length === 2, 'Alice termine (succès) sans toucher les autres exécutions');
  clock += 2000; t.agentDeselect(agent, 'obj-2');                          // détour : désélection (hors modèle)…
  t.agentSelect(agent, 'obj-2');                                            // … puis il reprend l'objet (répétition)
  t.agentParam({ ...agent, roles: ['Robot'] }, 'obj-2', 'found', true);
  t.agentParam({ ...agent, roles: ['Robot'] }, 'obj-2', 'tag', 'decoy');
  const text = [J({ type: 'meta', v: 1, id: 'x', name: 'X', startedAt: 300000 }), J({ type: 'procedures', ts: 300000, procedures: t.eng.definitions() }),
    J({ ts: 300000, e: 'join', uid: alice.id, name: 'Alice', color: '#fff', device: 'desktop' }), J({ ts: 300000, e: 'join', uid: bob.id, name: 'Bob', color: '#000', device: 'xr' }),
    ...t.recs.map(J), J({ type: 'end', ts: clock + 1000, reason: 'stop' })].join('\n');
  const a = analyze(parseRecording(text));
  const P = a.procedures.procedures[0];
  const agentRun = a.procedures.runs.find((r) => r.actors[0].id === 'ag-1');
  check(a.procedures.runs.length === 3 && P.runs === 3 && P.success === 2 && P.successRate === 0.667, 'analyse : 3 exécutions, 2 réussites (Bob n’a pas fini : « interrupted »)', J([P.runs, P.success, P.successRate]));
  check(P.byKind.human.runs === 2 && P.byKind.agent.runs === 1 && P.byKind.agent.success === 1 && P.byKind.human.success === 1, 'analyse : humains et agents distingués (actor.kind)', J(P.byKind));
  check(agentRun.detours === 2 && agentRun.detourKinds['off-model'] === 1 && agentRun.detourKinds.repeat === 1 && agentRun.status === 'success' && agentRun.actors[0].kind === 'agent' && agentRun.actors[0].name === 'ag-1', 'analyse : détour de l’agent (désélection hors modèle)', J(agentRun));
  const bobRun = a.procedures.runs.find((r) => r.actors[0].id === bob.id);
  check(bobRun.status === 'interrupted' && !bobRun.success && bobRun.stepsDone === 1 && bobRun.steps[1].done === false && P.byActor.find((x) => x.actor.id === bob.id).success === 0, 'Bob : exécution interrompue par la fin de l’enregistrement, 1 étape faite');
  check(a.users.find((u) => u.id === bob.id).procedures.failed === 1 && a.users.find((u) => u.id === alice.id).procedures.success === 1, 'analyse : totaux par joueur (réussites, échecs)');
  check(a.procedures.successRate === 0.667 && a.procedures.runCount === 3 && a.procedures.detours === 2, 'agrégat global : 3 exécutions, 2 réussites, 2 détours', J([a.procedures.runCount, a.procedures.successRate, a.procedures.detours]));
}

/* ================================================================================================ */
section('6. Exécution partagée');
{
  clock = 400000;
  const t = build({ only: ['Collectif'] });
  const alice = t.join('Alice'), bob = t.join('Bob');
  const r = t.eng.start('Collectif');
  check(r.ok && r.runs.length === 1 && t.eng.running()[0].actors.size === 2, 'une seule exécution, deux acteurs', J(r));
  check(t.eng.start('Collectif').reason === 'already-running', 'une 2e exécution partagée est refusée');
  check(t.recs[0].mode === 'shared' && t.recs[1].actor === undefined, 'journal : mode « shared », step.start sans acteur unique');
  const carol = t.join('Carol');
  t.eng.actorJoined(t.world.actorOf(carol.id));
  check(t.eng.running()[0].actors.size === 3 && t.msgs.at(-1).to[0] === carol.id && t.msgs.at(-1).status === 'start', 'un arrivant rejoint l’exécution et reçoit l’étape active');
  clock += 2000; t.select(bob, 'obj-0');
  check(last(t, 'step.end').actor.id === bob.id && t.eng.running()[0].active.has('Lacher'), 'l’étape peut être faite par n’importe quel acteur du rôle (ici Bob)');
  clock += 1000; t.deselect(alice, 'obj-0');                              // Alice ne tient pas l'objet : le monde refuse → pas d'événement
  t.deselect(bob, 'obj-0');
  const end = last(t, 'procedure.end');
  check(end.status === 'success' && end.actors.length === 3 && end.durationMs === 3000, 'fin collective : succès, 3 acteurs, 3 s', J(end));
  const t2 = build({ only: ['Collectif'] });
  const a1 = t2.join('A'); t2.eng.start('Collectif');
  t2.eng.actorLeft({ kind: 'human', id: a1.id });
  check(last(t2, 'procedure.end')?.status === 'abandoned', 'le dernier acteur part : exécution abandonnée');
}

/* ================================================================================================ */
section('7. Départ automatique, délai limite, étapes bloquées, abandon, arrêt');
{
  clock = 500000;
  const t = build({ only: ['Auto', 'Reserve', 'Trouver'] });
  const alice = t.join('Alice');
  const started = t.eng.actorJoined(t.world.actorOf(alice.id));
  check(started.length === 1 && t.eng.running()[0].procedure === 'Auto', 'autoStart : seule la procédure à démarrage automatique démarre à l’arrivée du joueur', J(started));
  clock += 9000; t.eng.tick();
  check(t.eng.running().length === 1, 'avant le délai limite : toujours en cours');
  clock += 1500; t.eng.tick();
  const end = last(t, 'procedure.end');
  check(end.status === 'timeout' && end.durationMs === 10500 && J(end.pending.map((p) => p.step)) === J(['Seul']) && end.pending[0].ready === true, 'délai limite (10 s) : statut « timeout », l’étape en cours est consignée', J(end));
  // bloquée : le rôle Editeur manque à Alice
  clock = 600000;
  const r = t.eng.start('Reserve');
  check(!r.ok && r.reason === 'no-actor' && /Editeur/.test(r.missing[0]), 'start : personne ne tient le rôle de l’étape d’entrée → refus motivé', J(r));
  const chef = t.join('Chef');
  const r2 = t.eng.start('Reserve');
  check(r2.ok && r2.runs.length === 1 && t.eng.running()[0].actors.has(chef.id) && !t.eng.running()[0].actors.has(alice.id), 'seul « Chef » (rôle Editeur par affectation) a une exécution');
  const s0 = last(t, 'step.start');
  check(s0.pre.ok === false && J(s0.pre.missing) === J(['objet trouvé']) && t.msgs.at(-1).missing[0] === 'objet trouvé', 'step.start : précondition non satisfaite, avec ce qui manque (et le message au joueur)', J(s0));
  clock += 20000; t.eng.tick();
  check(!t.recs.some((x) => x.e === 'step.blocked'), 'pas encore « bloquée » après 20 s');
  clock += 15000; t.eng.tick();
  const b = last(t, 'step.blocked');
  check(b && b.step === 'Pupitre' && b.sinceMs === 35000 && t.msgs.at(-1).status === 'blocked', 'bloquée après 30 s sans précondition satisfaite : « step.blocked » + message « blocked »', J(b));
  clock += 100; t.eng.tick();
  check(t.recs.filter((x) => x.e === 'step.blocked').length === 1, 'le blocage n’est signalé qu’une fois');
  // le monde change sans notification : tick le voit (faisabilité)
  t.world.objects.get('obj-0').values.found = true;
  clock += 1000; t.eng.tick();
  check(last(t, 'step.ready')?.step === 'Pupitre' && last(t, 'step.ready').waitMs === 36100, 'quand la condition devient vraie : « step.ready » (attente mesurée)', J(last(t, 'step.ready')));
  t.world.objects.get('obj-0').values.found = false;
  // arrêt
  t.eng.start('Trouver');
  check(t.eng.stop('Trouver') === 2 && last(t, 'procedure.end').status === 'stopped' && t.eng.running().length === 1, 'stop(procédure) : exécutions arrêtées (statut « stopped »)');
  t.eng.actorLeft({ kind: 'human', id: chef.id });
  check(last(t, 'procedure.end').status === 'abandoned' && last(t, 'procedure.end').pending[0].ready === true && t.eng.running().length === 0, 'départ du joueur : « abandoned »');
  // une exécution bloquée, arrêtée : le blocage est lu dans procedure.end.pending
  const t3 = build({ only: ['Reserve'] }); const c3 = t3.join('Chef');
  t3.eng.start('Reserve'); clock += 5000; t3.eng.stop();
  const pe = last(t3, 'procedure.end');
  check(pe.status === 'stopped' && pe.pending[0].ready === false && J(pe.pending[0].missing) === J(['objet trouvé']), 'procedure.end.pending : étape jamais faisable + ce qui manquait', J(pe));
  const text = [J({ type: 'meta', v: 1, id: 'x', name: 'X', startedAt: 600000 }), J({ type: 'procedures', ts: 600000, procedures: t3.eng.definitions() }), ...t3.recs.map(J), J({ type: 'end', ts: clock, reason: 'stop' })].join('\n');
  const a = analyze(parseRecording(text));
  const run = a.procedures.runs[0];
  check(run.blocked.length === 1 && run.blocked[0].step === 'Pupitre' && run.blocked[0].sec === 5 && run.status === 'stopped' && a.procedures.blocked === 1 && void c3 === undefined, 'analyse : blocage (précondition jamais satisfaite) avec sa durée', J(run.blocked));
}

/* ================================================================================================ */
section('8. Expressions hostiles ou en erreur dans pre / post : jamais d’exception, jamais d’avancement indu');
{
  clock = 700000;
  const t = build({ only: ['Hostile'] });
  const alice = t.join('Alice');
  check(t.eng.start('Hostile').ok, 'la procédure démarre (les expressions ne sont évaluées que sur demande)');
  const f = t.eng.feasible('Hostile.Piege', alice);
  check(!f.ok && f.details[0].error && /type|nombre/.test(f.details[0].error), 'précondition en erreur de type : infaisable, l’erreur est donnée', J(f));
  let threw = false;
  try { t.select(alice, 'obj-0'); } catch { threw = true; }
  check(!threw && !t.recs.some((r) => r.e === 'step.end') && last(t, 'step.attempt')?.step === 'Piege', 'postcondition en erreur (1 / 0) : pas d’exception, l’étape ne se termine pas (essai raté)', J(last(t, 'step.attempt')));
  check(t.eng.diagnostics.length > 0 && /division/.test(t.eng.diagnostics.map((d) => d.msg).join()), 'diagnostic « division par zéro » conservé');
  const f2 = t.eng.feasible('Hostile.Piege2', alice);
  check(!f2.ok && f2.details.length === 2, 'plusieurs préconditions hostiles : chacune rapportée, aucune exception', J(f2));
  // hôtile à la validation : accès au prototype, texte trop long, syntaxe
  const bad = (pre) => validateDomain({ ...MODEL, organisation: { ...MODEL.organisation, procedures: [{ id: 'P', steps: [{ id: 'S', role: 'Participant', action: 'user.select', on: 'Base', pre: [pre], next: [] }] }] } });
  check(!bad('self.constructor = 1').ok && !bad('self.__proto__').ok && !bad('x'.repeat(400)).ok && !bad('self. =').ok && !bad('eval(1)').ok && !bad('actor.id == 1').ok, 'prototype, constructor, expression trop longue, syntaxe, fonction inconnue, « == » : tous REFUSÉS à la validation');
  // budget d'évaluation : une expression de longueur maximale reste bornée ; un budget minuscule fait échouer proprement
  const long = `${Array(50).fill('1').join('+')} > 0`;
  const heavy = build({ model: { ...MODEL, organisation: { ...MODEL.organisation, procedures: [{ id: 'Hostile', steps: [{ id: 'Lourd', role: 'Participant', action: 'user.select', on: 'Base', pre: [long, long], next: [] }] }] } }, only: ['Hostile'], limits: { exprSteps: 20 } });
  const ha = heavy.join('H');
  const t0 = Date.now();
  const hf = heavy.eng.feasible('Hostile.Lourd', ha);
  check(Date.now() - t0 < 1000 && !hf.ok && /budget/.test(hf.details[0].error), 'budget d’évaluation dépassé : étape infaisable, erreur « budget » rapportée, réponse immédiate', `${Date.now() - t0} ms ${J(hf)}`);
  const norm = build({ model: { ...MODEL, organisation: { ...MODEL.organisation, procedures: [{ id: 'Hostile', steps: [{ id: 'Lourd', role: 'Participant', action: 'user.select', on: 'Base', pre: [long, long], next: [] }] }] } }, only: ['Hostile'] });
  check(norm.eng.feasible('Hostile.Lourd', norm.join('N')).ok, 'la même expression avec le budget normal : évaluée (vraie)');
  // notify avec des données absurdes
  let ok = true;
  for (const ev of [null, 1, 'x', {}, { kind: 'user.select' }, { kind: 'user.select', actor: { kind: 'robot', id: 'x' } }, { kind: 'user.select', entity: {}, actor: { kind: 'human', id: 'u1' } }, { kind: {}, actor: { kind: 'human', id: 'u1' } }, { kind: 'user.param', entity: 'obj-0', actor: { kind: 'human', id: 'u1' }, property: { a: 1 } }]) {
    try { t.eng.notify(ev); } catch { ok = false; }
  }
  check(ok, 'notify avec des événements absurdes : jamais d’exception');
}

/* ================================================================================================ */
section('9. Boucles, suites alternatives, snapshot pour un enregistrement qui démarre');
{
  clock = 800000;
  const t = build({ only: ['Boucle'] });
  const alice = t.join('Alice');
  t.eng.start('Boucle');
  for (let i = 0; i < 3; i++) { clock += 1000; t.select(alice, 'obj-0'); clock += 1000; t.deselect(alice, 'obj-0'); }
  const done = t.recs.filter((r) => r.e === 'step.end');
  check(done.length === 6 && J(done.map((r) => r.step)) === J(['A', 'B', 'A', 'B', 'A', 'B']) && t.eng.running().length === 1, 'une boucle du modèle (A → B → A) : 6 étapes, l’exécution continue, aucun détour');
  const snap = t.eng.recordingSnapshot();
  check(snap.procedures[0].id === 'Boucle' && snap.events.length === 2 && snap.events[0].e === 'procedure.start' && snap.events[0].existing && snap.events[0].startedAtRun === 800000 && snap.events[1].e === 'step.start' && snap.events[1].existing, 'recordingSnapshot : modèle + exécutions déjà en cours', J(snap));
  const ov = t.eng.overview();
  check(ov.runs[0].steps === 6 && ov.runs[0].total === 2 && ov.runs[0].actors[0].name === 'Alice' && ov.runs[0].active[0].step === 'A' && ov.procedures[0].running === 1, 'overview : étape active, acteurs nommés, avancement', J(ov));
  // enregistrement démarré en cours d'exécution : l'analyse garde la durée réelle de l'exécution
  const text = [J({ type: 'meta', v: 1, id: 'x', name: 'X', startedAt: 806000 }), J({ type: 'procedures', ts: 806000, procedures: snap.procedures }), ...snap.events.map((e) => J({ ...e, ts: 806000 })), J({ type: 'end', ts: 809000, reason: 'stop' })].join('\n');
  const a = analyze(parseRecording(text));
  check(a.procedures.runs[0].partial && a.procedures.runs[0].durationSec === 9 && a.procedures.runs[0].status === 'interrupted', 'analyse d’une exécution déjà en cours au démarrage : marquée « partial », durée depuis son vrai début', J(a.procedures.runs[0]));
}

/* ================================================================================================ */
section('10. Sans procédure : l’analyse et les CSV sont ceux d’avant');
{
  const base = [J({ type: 'meta', v: 1, id: 'x', name: 'X', startedAt: 1000 }), J({ type: 'objects', ts: 1000, objects: [{ id: 'obj-0', label: 'A' }] }),
    J({ ts: 1000, e: 'join', uid: 'u1', name: 'Alice', color: '#fff', device: 'desktop' }), J({ ts: 2000, e: 'select', uid: 'u1', obj: 'obj-0' }), J({ ts: 5000, e: 'deselect', uid: 'u1', obj: 'obj-0' }), J({ type: 'end', ts: 6000, reason: 'stop' })].join('\n');
  const a = analyze(parseRecording(base));
  check(!('procedures' in a) && !('procedures' in a.users[0]) && !('procedures' in a.overall), 'aucun champ « procedures » dans l’analyse');
  const head = usersCsv(a).split('\r\n')[0];
  check(head.endsWith('first_selection_after_join_s,errors') && !/proc_/.test(head), 'users.csv : colonnes inchangées', head);
  check(selectionsCsv(a).split('\r\n')[0] === '﻿user_id,name,object_id,object_label,start,end,duration_s,closed_by', 'selections.csv inchangé');
  check(procedureRunsCsv(a).split('\r\n').length === 2 && procedureStepsCsv(a).split('\r\n').length === 2, 'procedures.csv / steps.csv sans procédure : en-tête seul');
  check(a.users[0].selection.totalHoldSec === 3, 'les mesures existantes sont intactes (tenue 3 s)');
}

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
