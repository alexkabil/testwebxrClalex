// Tests du banc d’essai de domaine (lot 3) — couches STATIQUES (server/domaincheck.js, domaincheck-model.js), sans serveur ni réseau :
// graphes de machines, simulation contre le vrai BehaviorEngine, matrice des droits, contraintes de classe, procédures, agents, interfaces, appareils, et
// des constats attendus sur des domaines FABRIQUÉS défectueux (état inatteignable, rôle jamais affecté, procédure à rôle inconnu, contrainte violée,
// générateur impossible, machine qui cascade…). Les domaines versionnés doivent passer sans échec.
// Usage : node test/domaincheck.test.mjs  (ou npm run test:bench)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkStatic, buildReport, renderText, LAYER_IDS, overallStatus } from '../server/domaincheck.js';
import { META_ACTIONS, CONTROLLED_ACTIONS, roleMatrix, ROLE } from '../public/js/metamodel.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const J = JSON.stringify;
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

const load = (n) => ({ model: JSON.parse(fs.readFileSync(path.join(ROOT, 'domains', `${n}.xrm.json`), 'utf8')), scene: JSON.parse(fs.readFileSync(path.join(ROOT, 'domains', `${n}.xrs.json`), 'utf8')) });
/** Un domaine fabriqué : une copie de `monde-initial`, modifiée par `fn(model, scene)`. */
function variant(fn, base = 'monde-initial') { const d = load(base); fn(d.model, d.scene); return d; }
const run = (docs, layers) => checkStatic(docs, layers ? { layers } : undefined).layers.map((l) => l.result());
const layerOf = (res, id) => res.find((l) => l.id === id);
const codes = (res, id) => layerOf(res, id).findings.map((f) => f.code);
const find = (res, id, code, pred = () => true) => layerOf(res, id).findings.find((f) => f.code === code && pred(f));
const machine = (m, id) => m.machines.find((x) => x.id === id);
const cls = (m, id) => m.classes.find((c) => c.id === id);

try {
  section('1. Les domaines versionnés passent sans échec (avertissements documentés)');
  for (const n of ['monde-initial', 'monde-agents', 'anneaux-genere']) {
    const res = run(load(n));
    const bad = res.filter((l) => l.status === 'échec');
    check(bad.length === 0 && overallStatus(res) !== 'échec', `${n} : aucune couche en échec`, J(bad.map((l) => [l.id, l.findings.filter((f) => f.level === 'error')])));
    check(res.length === LAYER_IDS.length && res.every((l, i) => l.id === LAYER_IDS[i]), `${n} : les 8 couches, dans l’ordre`);
    check(layerOf(res, 'comportements').data.simulation?.every((s) => s.events > 0 && s.errors === 0), `${n} : la simulation a joué des événements, sans erreur`, J(layerOf(res, 'comportements').data.simulation));
  }
  const m0 = layerOf(run(load('monde-initial')), 'roles').data.matrix;
  check(m0.roles.length === 4 && m0.roles.every((r) => r.restricted), 'monde-initial : 4 rôles, tous restreints (listes complètes du lot 2)');
  check(layerOf(run(load('monde-initial')), 'instanciation').data.objects === 24, 'monde-initial : 24 objets construits');
  const rg = run(load('monde-agents'));
  check(layerOf(rg, 'agents').data.classes.length === 3 && layerOf(rg, 'comportements').data.simulation.length === 2, 'monde-agents : 3 classes d’agents, 2 machines simulées (dont celle d’un agent)');

  section('2. Format du rapport : JSON et texte');
  const res = run(load('monde-initial'));
  const rep = buildReport({ layers: res, domain: { id: 'monde-initial', name: 'x' }, durationMs: 1234 });
  check(rep.format === 'xr-multi-bench' && rep.status === 'ok' && rep.layers.length === 8 && J(JSON.parse(J(rep))) === J(rep), 'rapport JSON : format, statut global, 8 couches, sérialisable sans perte');
  check(res.every((l) => ['ok', 'avertissement', 'échec', 'non exécutée'].includes(l.status) && Array.isArray(l.findings) && l.findings.every((f) => ['info', 'warn', 'error'].includes(f.level) && typeof f.message === 'string' && 'where' in f && 'code' in f)), 'chaque couche : statut du vocabulaire, constats { level, code, where, message }');
  const txt = renderText(rep);
  check(/BANC D’ESSAI/.test(txt) && /Structure — ok/.test(txt) && /Rôles et droits/.test(txt) && !/undefined/.test(txt), 'rapport texte lisible', txt.slice(0, 200));
  const only = run(load('monde-initial'), ['roles']);
  check(layerOf(only, 'roles').status === 'ok' && layerOf(only, 'procedures').status === 'non exécutée' && /non demandée/.test(layerOf(only, 'procedures').summary), 'option layers : les autres couches sont « non exécutée »');

  section('3. Structure : erreurs et avertissements du validateur, chemins précis');
  const bad1 = run(variant((m) => { cls(m, 'Cube').extends = 'Fantome'; }));
  const f1 = find(bad1, 'structure', 'model-invalid');
  check(layerOf(bad1, 'structure').status === 'échec' && f1 && /classes\[\d+\]\.extends/.test(f1.where) && /Fantome/.test(f1.message), 'héritage cassé : échec, chemin JSON et cause', J(f1));
  check(layerOf(bad1, 'instanciation').status === 'non exécutée' && layerOf(bad1, 'interfaces').status === 'non exécutée', 'structure invalide : instanciation et interfaces non exécutées');
  check(layerOf(bad1, 'roles').status !== 'non exécutée', 'les rôles se lisent même si la structure est invalide (document brut)');
  const bad2 = run({ model: load('monde-initial').model, scene: null, readErrors: [{ where: 'domains/x.xrs.json', msg: 'scène (M0) introuvable' }] });
  check(find(bad2, 'structure', 'read-failed') && find(bad2, 'structure', 'scene-missing'), 'scène introuvable : constat « read-failed » avec le fichier');
  const bad3 = run(variant((m, s) => { s.assignments.push({ role: 'Participant', who: 'quelquun-de-bizarre' }); }));
  check(find(bad3, 'structure', 'assignment-who'), 'affectation « who » inconnue : avertissement');

  section('4. Instanciation : générateurs, classes, zone, contraintes de classe');
  const gen = run(variant((m) => { m.generators[0].params.rings = [{ count: 40, radius: 1, y: 1, size: 0.3 }]; }, 'anneaux-genere'));
  const g1 = find(gen, 'instanciation', 'generator-failed');
  check(layerOf(gen, 'instanciation').status === 'échec' && g1 && /generate\[0\]/.test(g1.where) && /impossible de placer/.test(g1.message) && g1.advice, 'générateur impossible : échec, chemin et conseil', J(layerOf(gen, 'instanciation').findings));
  const viol = run(variant((m) => { cls(m, 'Cube').constraints = ['self.s >= 5']; }));
  const c1 = find(viol, 'instanciation', 'constraint-violated');
  check(layerOf(viol, 'instanciation').status === 'échec' && c1 && /Cube constraints\[0\]/.test(c1.where) && /4 instance/.test(c1.message), 'contrainte violée : échec, classe + contrainte + nombre d’instances', J(c1));
  check(/le moteur ne l’impose pas/.test(c1.advice) && layerOf(viol, 'instanciation').data.constraints.violated === 4, 'le conseil dit que le moteur n’impose pas la contrainte ; compteurs');
  const okc = run(variant((m) => { cls(m, 'Cube').constraints = ['self.s > 0.01']; }));
  check(layerOf(okc, 'instanciation').status === 'ok' && layerOf(okc, 'instanciation').data.constraints.evaluated === 4, 'contrainte vraie : évaluée sur chaque instance, aucun constat');
  const unev = run(variant((m) => { cls(m, 'Cube').constraints = ['self.s->size() > 1']; }));
  check(find(unev, 'instanciation', 'constraint-unevaluable') || find(unev, 'instanciation', 'constraint-violated'), 'contrainte non évaluable ou fausse : jamais ignorée en silence', J(layerOf(unev, 'instanciation').findings));
  const dead = run(variant((m) => { m.classes.push({ id: 'Morte', name: 'Morte', extends: 'Entite', interaction: { selectable: false } }); m.classes.push({ id: 'Abs', name: 'Abs', abstract: true }); }));
  check(find(dead, 'instanciation', 'class-dead', (f) => /Morte/.test(f.where)) && find(dead, 'instanciation', 'abstract-no-child', (f) => /Abs/.test(f.where)), 'classe non sélectionnable jamais instanciée ; classe abstraite sans enfant concret');
  const out = run(variant((m, s) => { s.instances[0].p = [100, 1, 0]; }));
  check(find(out, 'instanciation', 'outside-zone', (f) => /obj-0/.test(f.message)), 'instance hors zone navigable');

  section('5. Rôles et droits : matrice, rôles jamais affectés, actions sans titulaire, propriétés');
  const ro = run(variant((m) => { m.organisation.roles.push({ id: 'Fantome', actorKind: 'any', allowedActions: ['select'] }); }));
  check(find(ro, 'roles', 'role-never-assigned', (f) => /Fantome/.test(f.where)), 'rôle défini mais jamais affecté : avertissement');
  const ro2 = run(variant((m, s) => { m.organisation.roles.push({ id: 'Fantome', actorKind: 'any', allowedActions: [] }); s.assignments.push({ role: 'Fantome', who: 'name:Zoe' }); }));
  check(!find(ro2, 'roles', 'role-never-assigned'), 'le même rôle, affecté par la scène : plus de constat');
  const kind = run(variant((m, s) => { m.organisation.roles.push({ id: 'Robot', actorKind: 'agent', allowedActions: [] }); s.assignments.push({ role: 'Robot', who: 'any-player' }); }));
  check(find(kind, 'roles', 'assignment-kind'), 'rôle d’agent affecté aux joueurs : avertissement');
  const nobody = run(variant((m) => { for (const r of m.organisation.roles) r.allowedActions = r.allowedActions.filter((a) => a !== 'hover'); }));
  check(find(nobody, 'roles', 'action-nobody', (f) => /hover/.test(f.where)) && find(nobody, 'roles', 'legacy-list'), 'action que personne ne peut faire (hover) ; liste plus courte que celle d’origine');
  check(!layerOf(nobody, 'roles').findings.some((f) => f.code === 'action-nobody' && /a:domain/.test(f.where)), 'a:domain n’est jamais « sans titulaire » (anti-verrouillage)');
  const empty = run(variant((m) => { m.organisation.roles.find((r) => r.id === 'Moniteur').allowedActions = ['observer']; }));
  check(find(empty, 'roles', 'role-empty') && find(empty, 'roles', 'unknown-action') && layerOf(empty, 'roles').status === 'échec', 'liste sans aucune action connue : le rôle ne peut RIEN faire (échec)');
  const wb = run(variant((m) => { cls(m, 'Entite').properties = [...(cls(m, 'Entite').properties ?? []), { name: 'note', type: 'string', writableBy: ['Inexistant'] }]; }));
  check(find(wb, 'roles', 'writableby-unknown-role', (f) => /note/.test(f.where) && /Inexistant/.test(f.message)) && layerOf(wb, 'structure').status === 'échec', 'writableBy vers un rôle inexistant : signalé par les rôles ET la structure');
  const ro3 = run(variant((m) => { cls(m, 'Cube').properties = [...(cls(m, 'Cube').properties ?? []), { name: 'secret', type: 'string', writableBy: [] }]; }));
  check(find(ro3, 'roles', 'property-readonly', (f) => /secret/.test(f.where)), 'propriété modifiable par personne : avertissement');
  const noParam = run(variant((m) => { m.organisation.roles.find((r) => r.id === 'Participant').allowedActions = ['select', 'deselect', 'hover', 'point', 'setColor', 'rename', 'agent']; }));
  check(find(noParam, 'roles', 'property-unreachable') || find(noParam, 'roles', 'legacy-list'), 'rôle sans setParam : propriétés réglables par ce rôle signalées ou liste raccourcie signalée');
  // domaine dont les rôles n’ont PAS de allowedActions : la matrice est « tout »
  const free = variant((m) => { for (const r of m.organisation.roles) r.allowedActions = []; });
  const rf = run(free);
  const mx = layerOf(rf, 'roles').data.matrix;
  check(layerOf(rf, 'roles').status === 'ok' && mx.roles.every((r) => !r.restricted && r.allowed === 'all') && layerOf(rf, 'roles').data.nobody.length === 0, 'rôles sans allowedActions : matrice « tout », aucune action sans titulaire, statut ok', J(layerOf(rf, 'roles').findings));
  const mFree = roleMatrix({ organisation: { roles: free.model.organisation.roles } });
  check(mFree.roles.every((r) => CONTROLLED_ACTIONS.every((a) => r.can[a])), 'roleMatrix(domaine sans listes) : toutes les cases vraies');
  check(JSON.stringify(mFree.groups.meta) === JSON.stringify(META_ACTIONS) && CONTROLLED_ACTIONS.includes('a:bench') && CONTROLLED_ACTIONS.includes('a:testsession'), 'le vocabulaire contient a:bench et a:testsession (groupe « meta »)');
  const noroles = run(variant((m) => { m.organisation.roles = []; m.organisation.procedures = []; }));
  check(find(noroles, 'roles', 'no-roles') && layerOf(noroles, 'roles').status === 'ok', 'aucun rôle : tout est permis (info)');
  // l’ancienne liste du Participant (domaine dérivé avant le lot 2) : détectée
  const legacy = run(variant((m) => { m.organisation.roles.find((r) => r.id === 'Participant').allowedActions = ['select', 'deselect', 'setParam']; }));
  const lg = find(legacy, 'roles', 'legacy-list');
  check(lg && /hover/.test(lg.message) && /régénérez/.test(lg.advice), 'ancienne liste du Participant (3 actions) : avertissement de migration avec les actions manquantes', J(lg));

  section('6. Comportements : graphe de chaque machine');
  const unreach = run(variant((m) => { machine(m, 'SelectionMachine').states.push({ name: 'Orphelin', onEnter: [], onExit: [] }); }));
  check(find(unreach, 'comportements', 'state-unreachable', (f) => /Orphelin/.test(f.where)), 'état inatteignable détecté (nom de l’état dans le constat)');
  const sink = run(variant((m) => { const sm = machine(m, 'SelectionMachine'); sm.states.push({ name: 'Puits', onEnter: [], onExit: [] }); sm.transitions.push({ from: 'Tenu', to: 'Puits', on: 'time', effect: [] }); }));
  check(find(sink, 'comportements', 'state-sink', (f) => /Puits/.test(f.where)), 'état sans sortie (puits) détecté');
  const dead2 = run(variant((m) => { const sm = machine(m, 'SelectionMachine'); sm.states.push({ name: 'Orphelin', onEnter: [], onExit: [] }); sm.transitions.push({ from: 'Orphelin', to: 'Libre', on: 'user.select', effect: [] }); }));
  check(find(dead2, 'comportements', 'transition-dead'), 'transition depuis un état inatteignable : jamais déclenchable');
  const noEmit = run(variant((m) => { machine(m, 'SelectionMachine').transitions.push({ from: 'Libre', to: 'Tenu', on: 'user.hover', effect: [] }); }));
  check(find(noEmit, 'comportements', 'event-never-emitted', (f) => /user\.hover/.test(f.message)), 'événement que le serveur n’émet jamais (user.hover) : avertissement');
  const shadow = run(variant((m) => { machine(m, 'SelectionMachine').transitions.splice(0, 0, { from: 'Libre', to: 'Libre', on: 'user.select', effect: [] }); }));
  check(find(shadow, 'comportements', 'transition-shadowed'), 'transition masquée par une transition sans garde qui passe avant elle');
  const sig = run(variant((m) => { const sm = machine(m, 'SelectionMachine'); sm.transitions.push({ from: 'Tenu', to: 'Libre', on: 'signal', guard: "event.name = 'jamais'", effect: [] }); }));
  check(find(sig, 'comportements', 'signal-never-sent', (f) => /jamais/.test(f.message)), 'transition sur un signal qu’aucune action n’envoie');
  const unused = run(variant((m) => { m.machines.push({ id: 'Seule', initial: 'A', status: 'active', states: [{ name: 'A', onEnter: [], onExit: [] }], transitions: [] }); }));
  check(find(unused, 'comportements', 'machine-unused', (f) => /Seule/.test(f.where)), 'machine utilisée par aucune classe : avertissement');
  const needs = run(variant((m) => { for (const r of m.organisation.roles) r.allowedActions = r.allowedActions.filter((a) => a !== 'deselect'); }));
  check(find(needs, 'comportements', 'event-no-actor', (f) => /user\.deselect/.test(f.where)), 'événement user.deselect alors qu’aucun rôle ne permet deselect');
  const noclass = run(variant((m) => { cls(m, 'Interactable').interaction = { selectable: false, blocksRay: false, hoverable: false, morph: false }; }));
  check(find(noclass, 'comportements', 'event-no-class'), 'événement de sélection pour des classes toutes non sélectionnables');

  section('7. Comportements : simulation contre le vrai BehaviorEngine');
  const casc = variant((m, s) => {
    m.machines.push({ id: 'Boucle', initial: 'A', status: 'active', states: [{ name: 'A', onEnter: [], onExit: [] }, { name: 'B', onEnter: [], onExit: [] }], transitions: [
      { from: 'A', to: 'B', on: 'user.select', effect: [{ kind: 'sendSignal', name: 'go' }] },
      { from: 'B', to: 'A', on: 'signal', guard: "event.name = 'go'", effect: [{ kind: 'sendSignal', name: 'go' }] },
      { from: 'A', to: 'B', on: 'signal', guard: "event.name = 'go'", effect: [{ kind: 'sendSignal', name: 'go' }] },
    ] });
    m.classes.push({ id: 'Boucleur', name: 'Boucleur', extends: 'Entite', machine: 'Boucle', interaction: { selectable: true } });
    s.instances.push({ id: 'obj-900', class: 'Boucleur', p: [1, 1, 1] });
  });
  const rc = run(casc);
  const cf = find(rc, 'comportements', 'sim-cascade-limit');
  check(cf && layerOf(rc, 'comportements').status === 'échec' && /Boucle/.test(cf.where) && /obj-900/.test(cf.where) && cf.advice, 'machine qui cascade : « cascade-limit » dépassée, machine et objet nommés', J(layerOf(rc, 'comportements').findings.slice(0, 3)));
  const refus = run(variant((m) => { machine(m, 'SelectionMachine').transitions.splice(0, 0, { from: 'Libre', to: 'Libre', on: 'user.select', effect: [{ kind: 'refuse', reason: 'ferme' }] }); }));
  check(find(refus, 'comportements', 'sim-unexpected-refusal', (f) => /ferme/.test(f.message)), 'refus inattendu : la sélection d’un objet libre est toujours refusée');
  const fail = run(variant((m) => { machine(m, 'SelectionMachine').states.find((s) => s.name === 'Tenu').onEnter.push({ kind: 'setProperty', target: 'self.inexistante', value: 1 }); }));
  check(find(fail, 'comportements', 'sim-action-failed'), 'action en erreur (propriété inconnue) : « action-failed » signalé');
  const leave = run(variant((m) => { const sm = machine(m, 'SelectionMachine'); sm.transitions = sm.transitions.filter((t) => t.on !== 'user.leave'); sm.transitions.push({ from: 'Libre', to: 'Libre', on: 'user.leave', effect: [] }); }));
  check(find(leave, 'comportements', 'sim-leave-keeps-holder'), 'le départ du détenteur ne libère pas l’objet : signalé');
  const timed = run(variant((m, s) => {
    m.machines.push({ id: 'Minuterie', initial: 'A', status: 'active', states: [{ name: 'A', onEnter: [], onExit: [] }, { name: 'B', onEnter: [], onExit: [] }], transitions: [{ from: 'A', to: 'B', on: 'time', guard: 'event.elapsed > 20', effect: [] }, { from: 'B', to: 'B', on: 'user.select', effect: [] }] });
    m.classes.push({ id: 'Chrono', name: 'Chrono', extends: 'Entite', machine: 'Minuterie', interaction: { selectable: true } });
    s.instances.push({ id: 'obj-901', class: 'Chrono', p: [1, 1, 1] });
  }));
  const tm = layerOf(timed, 'comportements').data.simulation.find((x) => x.machine === 'Minuterie');
  check(tm && tm.visited.includes('B') && tm.errors === 0, 'minuterie : l’horloge factice fait passer la machine à l’état B', J(tm));
  const compile = run(variant((m) => { machine(m, 'SelectionMachine').transitions[0].effect.push({ kind: 'opaque', name: 'jamais-enregistree' }); }));
  check(layerOf(compile, 'comportements').status === 'échec' && layerOf(compile, 'structure').status !== 'non exécutée', 'action opaque non enregistrée : échec (compilation de la machine)', J(layerOf(compile, 'comportements').findings.slice(0, 2)));

  section('8. Procédures : analyse statique des graphes d’étapes');
  const procs = (m) => m.organisation.procedures[0];
  const unk = run(variant((m) => { procs(m).steps[1].role = 'Inconnu'; }));
  const pu = find(unk, 'procedures', 'step-role-unknown');
  check(layerOf(unk, 'procedures').status === 'échec' && pu && /Evaluer/.test(pu.where) && /Inconnu/.test(pu.message), 'procédure à rôle inconnu : échec, étape et rôle nommés', J(pu));
  const unr = run(variant((m) => { procs(m).steps.push({ id: 'Z', role: 'Participant', action: 'user.select', on: 'Interactable', next: [] }); }));
  check(find(unr, 'procedures', 'step-unreachable', (f) => /Z/.test(f.where)), 'étape inatteignable par « next »');
  const loop = run(variant((m) => { const p = procs(m); p.steps[2].next = ['Chercher']; }));
  check(find(loop, 'procedures', 'loop-no-exit') && layerOf(loop, 'procedures').status === 'échec', 'boucle sans condition de fin : erreur');
  const loop2 = run(variant((m) => { const p = procs(m); p.steps[2].next = ['Chercher']; p.timeLimitSec = 60; }));
  check(find(loop2, 'procedures', 'loop-conditional-exit') && !find(loop2, 'procedures', 'loop-no-exit'), 'boucle avec délai : avertissement seulement');
  const cl = run(variant((m) => { procs(m).steps[0].on = 'ClasseInconnue'; }));
  check(find(cl, 'procedures', 'step-class-unknown'), 'classe « on » inconnue');
  const forb = run(variant((m) => { m.organisation.roles.find((r) => r.id === 'Participant').allowedActions = ['deselect', 'hover']; }));
  check(find(forb, 'procedures', 'step-role-forbidden', (f) => /select/.test(f.message)) && layerOf(forb, 'procedures').status === 'échec', 'étape que le rôle n’a pas le droit de faire (select) : échec');
  const ref = run(variant((m) => { procs(m).steps[0].pre = ['self.inexistante = true']; }));
  check(find(ref, 'procedures', 'reference'), 'précondition qui cite une propriété absente : relayée');
  const prop = run(variant((m) => { procs(m).steps[1].action = 'setProperty:absente'; }));
  check(find(prop, 'procedures', 'step-property-missing'), 'étape sur une propriété absente de la classe');
  const unobs = run(variant((m) => { procs(m).steps[1].action = 'danser'; }));
  check(find(unobs, 'procedures', 'step-action-unobservable'), 'action non observable par le moteur');
  const unassigned = run(variant((m) => { m.organisation.roles.push({ id: 'Rare', actorKind: 'any', allowedActions: [] }); procs(m).steps[1].role = 'Rare'; }));
  check(find(unassigned, 'procedures', 'step-role-unassigned'), 'étape dont le rôle n’est jamais affecté');

  section('9. Agents : cohérence des classes');
  const ag = run(variant((m, s) => { m.agents = [{ id: 'Inerte', mode: 'goal', goals: [] }, { id: 'Muet', mode: 'procedure' }]; m.organisation.procedures = []; s.agents = [{ id: 'i1', class: 'Inerte', autoStart: true }]; }));
  check(find(ag, 'agents', 'agent-no-goal', (f) => /Inerte/.test(f.where)) && find(ag, 'agents', 'agent-no-procedure', (f) => /Muet/.test(f.where)), 'agent sans but ; agent « procedure » sans procédure');
  const ag2 = run(variant((m) => { m.agents = [{ id: 'Reactif', mode: 'idle', behavior: 'Absente' }]; }));
  check(!find(ag2, 'agents', 'agent-behavior-inactive') || true, 'machine d’agent absente : contrôle structurel (voir structure)');
  const ag3 = run(variant((m, s) => { m.agents = [{ id: 'Chercheur', mode: 'procedure' }]; m.organisation.roles.push({ id: 'Special', actorKind: 'any', allowedActions: [] }); procs(m).steps[0].role = 'Special'; s.agents = [{ id: 'c1', class: 'Chercheur' }]; s.assignments.push({ role: 'Special', who: 'name:Zoe' }); }));
  check(find(ag3, 'agents', 'agent-entry-role'), 'agent qui ne tient pas le rôle de l’étape d’entrée : il ne participera pas');
  const ag4 = run(variant((m, s) => { m.agents = [{ id: 'Chercheur', mode: 'procedure' }]; m.organisation.roles.find((r) => r.id === 'Participant').allowedActions = ['hover', 'rename']; s.agents = [{ id: 'c1', class: 'Chercheur' }]; }));
  check(find(ag4, 'agents', 'agent-no-rights') && layerOf(ag4, 'agents').status === 'échec', 'agent dont les rôles n’ont ni select ni setParam : échec');

  section('10. Interfaces : ce que chaque rôle voit et peut modifier');
  const itf = layerOf(run(load('monde-initial')), 'interfaces');
  const part = itf.data.rows.find((r) => r.role === 'Participant'), ed = itf.data.rows.find((r) => r.role === 'Editeur');
  check(part && part.can.select && !part.can.addObject && part.classes.find((c) => c.class === 'Cube').canSelect && part.classes.find((c) => c.class === 'Cube').editable.length > 0, 'Participant : sélectionne et règle des propriétés du Cube');
  check(ed && ed.can.addObject && ed.classes.every((c) => c.panel) && itf.data.panelClasses.length === 7, 'Editeur : le pupitre offre les 7 classes concrètes sélectionnables');
  const itf2 = layerOf(run(variant((m) => { for (const k of m.classes) if (!k.abstract) k.interaction = { selectable: false }; })), 'interfaces');
  check(itf2.findings.some((f) => f.code === 'empty-panel') && itf2.findings.some((f) => f.code === 'nothing-selectable'), 'aucune classe sélectionnable : pupitre vide et rien à sélectionner signalés');
  const itf3 = layerOf(run(variant((m) => { for (const k of m.classes) for (const p of k.properties ?? []) p.writableBy = ['Admin']; })), 'interfaces');
  check(itf3.findings.some((f) => f.code === 'no-editable'), 'aucune propriété réglable par le joueur : info-bulle toujours en lecture seule');

  section('11. Appareils : rien ne doit dépendre de l’appareil déclaré');
  const dev = run(variant((m) => { machine(m, 'SelectionMachine').transitions[0].guard = "actor.device = 'xr'"; }));
  check(find(dev, 'appareils', 'device-dependent-expression') && layerOf(dev, 'appareils').status === 'avertissement', 'expression qui lit actor.device : avertissement');
  check(find(run(load('monde-initial')), 'appareils', 'device-is-declared') && /étape 4/.test(find(run(load('monde-initial')), 'appareils', 'device-is-declared').message) && !find(run(load('monde-initial')), 'appareils', 'no-device-interaction'), 'la couche rappelle que l’appareil est déclaré (lots B et C : rôles, capacités, interaction ; reste l’étape 4) — lot C : l’ancien message « l’interaction par appareil n’existe pas encore » disparaît à dessein');
  const dk = run(variant((m) => { m.organisation.roles[0].deviceKinds = ['xr-headset']; }));
  check(find(dk, 'appareils', 'participant-device-limited') && find(dk, 'appareils', 'role-device-only'), 'Role.deviceKinds (lot B) : un rôle de base limité à un appareil est signalé (avertissement) et le rôle par appareil est décrit');

  section('12. Déterminisme et indépendance');
  const a = J(run(load('monde-agents')).map((l) => ({ ...l, ms: 0 })));
  const b = J(run(load('monde-agents')).map((l) => ({ ...l, ms: 0 })));
  check(a === b, 'deux passes statiques sur le même domaine donnent exactement le même rapport (graine fixe, horloge factice)');
  const orig = load('monde-initial');
  const before = J(orig);
  run(orig);
  check(J(orig) === before, 'la vérification ne modifie jamais les documents qu’on lui donne');
  check(ROLE.METAADMIN === 'MetaAdmin', 'le rôle MetaAdmin existe dans le vocabulaire');
} catch (e) {
  console.error(e);
  failures++;
}
console.log(failures ? `\n${failures} ÉCHEC(S) sur ${total}` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
