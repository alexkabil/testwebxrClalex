// Tests du LOT M1 : contraintes de classe IMPOSÉES par le moteur (opt-in `enforceConstraints` d'une classe). Sans serveur :
//   1. validation (clé booléenne, avertissement sans contrainte, clé absente = domaine identique) et schéma JSON ;
//   2. compilation : la contrainte est imposée par la classe qui la DÉCLARE (héritée par les filles, jamais imposée par une fille à sa mère) ;
//   3. World.setParam / updateObject / addObject : refus atomique sur l'état APRÈS changement (cause « constraint », identifiant, message), état inchangé ;
//      le même domaine SANS la clé accepte (équivalence) ;
//   4. BehaviorEngine : une transition dont l'effet violerait une contrainte est annulée (action-failed + cause), état, propriétaire et valeurs inchangés ;
//   5. contrainte qui lit `world` (un objet changé peut violer la contrainte d'un autre), contrainte non évaluable = violation ;
//   6. état initial : scène M0 et objets générés qui violent → DomainError (chemin + contrainte) ; monde conservé ; contrôle désactivable (banc) ;
//      génération (violationsIfAdded) ;
//   7. banc d'essai statique : « constraint-enforced » (imposée) distinct de « constraint-violated » (observée) ; simulation : annulation = info ;
//   8. XMI : aller-retour de l'étiquette enforceConstraints.
// Usage : node test/constraints.test.mjs  (ou npm run test:constraints)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDomain } from '../public/js/metamodel.js';
import { loadDomainDocs, DomainError } from '../server/domain.js';
import { World } from '../server/world.js';
import { BehaviorEngine } from '../server/behavior.js';
import { compileEnforced } from '../server/constraints.js';
import { checkStatic } from '../server/domaincheck.js';
import { buildDomainSchema } from '../tools/m2-schema.mjs';
import { domainToXmi, convertXmi } from '../tools/xmi-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const J = (v) => JSON.stringify(v);
const clone = (v) => JSON.parse(J(v));
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const readEx = (n) => JSON.parse(readFileSync(path.join(ROOT, 'docs', 'guide', 'exemples', n), 'utf8'));

/* ------------------------------------------------------------------ jeu d'essai */
const ROLES = [{ id: 'Participant', actorKind: 'any' }, { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }, { id: 'Moniteur', actorKind: 'human' }];
const model = ({ enforce = true, parentEnforce = false, extraConstraint = null } = {}) => ({
  format: 'xr-vem-domain', version: 1, id: 'm1', name: 'm1',
  organisation: { roles: ROLES, procedures: [] },
  classes: [
    { id: 'Base', abstract: true, properties: [{ name: 'n', type: 'int', range: [0, 9], default: 0, writableBy: ['Participant', 'Admin'] }],
      constraints: ['self.n != 7'], ...(parentEnforce ? { enforceConstraints: true } : {}) },
    { id: 'Bocal', extends: 'Base', interaction: { selectable: true },
      properties: [{ name: 'plein', type: 'bool', default: false, writableBy: ['Participant', 'Admin'] }, { name: 'niveau', type: 'int', range: [0, 9], default: 2, writableBy: ['Participant', 'Admin'] }],
      constraints: ['self.plein implies self.niveau >= 8', ...(extraConstraint ? [extraConstraint] : [])], ...(enforce ? { enforceConstraints: true } : {}) },
    { id: 'Libre', interaction: { selectable: true }, properties: [{ name: 'niveau', type: 'int', range: [0, 9], default: 0, writableBy: ['Participant', 'Admin'] }] },
  ],
});
const scene = (instances) => ({ format: 'xr-vem-scene', version: 1, domain: 'm1', instances, assignments: [{ role: 'Participant', who: 'any-player' }, { role: 'Admin', who: 'admin' }] });
const BASE_INST = [
  { id: 'obj-0', class: 'Bocal', label: 'Bocal A', p: [0, 1, 0], values: { plein: false, niveau: 2 } },
  { id: 'obj-1', class: 'Bocal', label: 'Bocal B', p: [1, 1, 0], values: { plein: true, niveau: 9 } },
  { id: 'obj-2', class: 'Libre', label: 'Libre', p: [2, 1, 0] },
];
const U = { kind: 'human', id: 'u1', roles: ['Participant'] };
const worldOf = (m, s = scene(BASE_INST)) => { const d = loadDomainDocs(m, s); const w = new World({ domain: d }); return { d, w }; };
const values = (w, id) => clone(w.objects.get(id).values);

try {
  /* ====================================================================== 1. validation */
  section('1. Validation de enforceConstraints');
  const v1 = validateDomain(model());
  check(v1.ok && v1.domain.classes.find((k) => k.id === 'Bocal').enforceConstraints === true, 'enforceConstraints: true est gardé sur la classe validée', J(v1.errors));
  const v2 = validateDomain(model({ enforce: false }));
  check(v2.ok && !('enforceConstraints' in v2.domain.classes.find((k) => k.id === 'Bocal')), 'clé absente : la classe validée n’a pas la clé (domaine identique à avant)');
  const m3 = model(); m3.classes[1].enforceConstraints = false;
  const v3 = validateDomain(m3);
  check(v3.ok && !('enforceConstraints' in v3.domain.classes[1]), 'enforceConstraints: false équivaut à l’absence');
  const m4 = model(); m4.classes[1].enforceConstraints = 'oui';
  const v4 = validateDomain(m4);
  check(!v4.ok && v4.errors.some((e) => e.path === 'classes[1].enforceConstraints'), 'valeur non booléenne : erreur avec le chemin', J(v4.errors));
  const m5 = model(); m5.classes[2].enforceConstraints = true;
  const v5 = validateDomain(m5);
  check(v5.ok && v5.warnings.some((w) => w.path === 'classes[2].enforceConstraints'), 'classe sans contrainte : avertissement (rien à imposer)', J(v5.warnings));
  check(!v1.warnings.some((w) => /clé inconnue/.test(w.msg ?? '')), 'enforceConstraints n’est pas une « clé inconnue »', J(v1.warnings));
  const schema = buildDomainSchema();
  check(schema.$defs.class.properties.enforceConstraints?.type === 'boolean', 'schéma JSON du M2 : enforceConstraints (booléen) dans Class');

  /* ====================================================================== 2. compilation */
  section('2. Compilation : imposée par la classe qui la DÉCLARE');
  const e1 = compileEnforced(validateDomain(model()).domain);
  check(J([...e1.keys()]) === J(['Bocal']) && J(e1.get('Bocal').map((c) => c.id)) === J(['Bocal.constraints[0]']), 'seule la contrainte de Bocal est imposée (celle de Base, héritée, reste observée)', J([...e1].map(([k, l]) => [k, l.map((c) => c.id)])));
  const e2 = compileEnforced(validateDomain(model({ enforce: false, parentEnforce: true })).domain);
  check(J(e2.get('Bocal')?.map((c) => c.id)) === J(['Base.constraints[0]']) && e2.has('Base') && !e2.has('Libre'), 'mère qui impose : sa contrainte vaut pour la fille ; pas pour une autre classe', J([...e2].map(([k, l]) => [k, l.map((c) => c.id)])));
  check(compileEnforced(validateDomain(model({ enforce: false })).domain).size === 0, 'sans clé : rien n’est imposé (Map vide)');
  check(!loadDomainDocs(model({ enforce: false }), scene(BASE_INST)).enforcing && loadDomainDocs(model(), scene(BASE_INST)).enforcing, 'Domain.enforcing reflète la déclaration');

  /* ====================================================================== 3. World */
  section('3. Monde : réglage, administration, ajout');
  {
    const { w } = worldOf(model());
    w.objects.get('obj-0').sel = 'u1';
    const before = clone(w.objects.get('obj-0'));
    const r = w.setParam(U, 'obj-0', 'plein', true);   // niveau 2 : « plein ⇒ niveau ≥ 8 » serait fausse
    check(!r.ok && r.reason === 'invalid' && r.cause === 'constraint' && r.constraint === 'Bocal.constraints[0]' && r.property === 'plein' && /Bocal\.constraints\[0\]/.test(r.detail) && /vaudrait false/.test(r.detail), 'setParam qui viole : refus invalid / constraint, identifiant, message', J(r));
    check(J(w.objects.get('obj-0')) === J(before), 'refus atomique : l’objet est exactement celui d’avant');
    const r2 = w.setParam(U, 'obj-0', 'niveau', 8);
    const r3 = w.setParam(U, 'obj-0', 'plein', true);
    check(r2.ok && r3.ok && values(w, 'obj-0').plein === true, 'l’ordre qui respecte la contrainte est accepté (niveau 8 puis plein)', J([r2, r3]));
    const r4 = w.setParam(U, 'obj-0', 'niveau', 3);
    check(!r4.ok && r4.cause === 'constraint' && values(w, 'obj-0').niveau === 8, 'baisser le niveau d’un bocal plein : refusé, valeur conservée', J(r4));
    // administration
    const b1 = clone(w.objects.get('obj-1'));
    const a1 = w.updateObject('obj-1', { values: { niveau: 1 }, p: [3, 1, 3], label: 'Renommé' });
    check(!a1.ok && a1.cause === 'constraint' && a1.constraint === 'Bocal.constraints[0]' && J(w.objects.get('obj-1')) === J(b1), 'a:set qui viole : refus, et TOUT le patch est annulé (position, nom compris)', J(a1));
    const a2 = w.updateObject('obj-1', { values: { plein: false, niveau: 1 } });
    check(a2.ok && values(w, 'obj-1').niveau === 1, 'a:set qui respecte (plein: false avec niveau 1) : accepté', J(a2));
    const a3 = w.updateObject('obj-2', { values: { niveau: 5 } });
    check(a3.ok, 'classe sans contrainte imposée : inchangé');
    // ajout
    const n0 = w.nextObj, size0 = w.objects.size;
    const add = w.addObject({ classId: 'Bocal', p: [0, 1, 1], values: { plein: true, niveau: 0 } });
    check(!add.ok && add.cause === 'constraint' && w.objects.size === size0 && w.nextObj === n0, 'ajout d’un objet qui viole : refusé, aucun objet, compteur d’identifiants inchangé', J(add));
    check(w.addObject({ classId: 'Bocal', p: [0, 1, 1] }).ok, 'ajout conforme (valeurs par défaut) : accepté');
  }
  {
    const { w } = worldOf(model({ enforce: false }));
    w.objects.get('obj-0').sel = 'u1';
    check(w.setParam(U, 'obj-0', 'plein', true).ok && w.updateObject('obj-1', { values: { niveau: 1 } }).ok && w.addObject({ classId: 'Bocal', p: [0, 1, 1], values: { plein: true, niveau: 0 } }).ok, 'équivalence : le même domaine SANS enforceConstraints accepte tout (contraintes observées seulement)');
    check(w.constraintViolations().length === 0, 'sans contrainte imposée, aucun contrôle (liste vide)');
  }

  /* ====================================================================== 4. machines */
  section('4. Machine à états : transition annulée');
  {
    const m = model();
    m.machines = [{ id: 'Remplir', initial: 'Vide', status: 'active', states: [{ name: 'Vide' }, { name: 'Pris' }], transitions: [
      { from: 'Vide', to: 'Pris', on: 'user.select', effect: [{ kind: 'setProperty', target: 'self.holder', value: 'event.user' }, { kind: 'setProperty', target: 'self.plein', value: true }] },
      { from: 'Pris', to: 'Vide', on: 'user.deselect', effect: [{ kind: 'setProperty', target: 'self.holder', value: null }] },
    ] }];
    m.classes[1].machine = 'Remplir';
    const { d, w } = worldOf(m);
    const eng = new BehaviorEngine({ world: w, domain: d });
    w.views = eng;
    const before = clone(w.objects.get('obj-0'));
    const r = eng.dispatch({ kind: 'user.select', entity: 'obj-0', actor: U });
    check(!r.ok && r.reason === 'action-failed' && r.cause === 'constraint' && r.constraint === 'Bocal.constraints[0]' && r.entity === 'obj-0', 'effet qui violerait : dispatch refusé (action-failed, cause constraint)', J(r));
    check(J(w.objects.get('obj-0')) === J(before) && eng.stateOf('obj-0').state === 'Vide', 'rien n’est appliqué : valeurs, propriétaire et état inchangés', J([w.objects.get('obj-0').sel, eng.stateOf('obj-0')]));
    check(eng.diagnostics.at(-1)?.cause === 'constraint' && /contrainte imposée/.test(eng.diagnostics.at(-1).msg), 'journalisé dans les diagnostics du moteur (cause constraint)', J(eng.diagnostics.at(-1)));
    w.objects.get('obj-0').values.niveau = 9;
    const r2 = eng.dispatch({ kind: 'user.select', entity: 'obj-0', actor: U });
    check(r2.ok && values(w, 'obj-0').plein === true && eng.stateOf('obj-0').state === 'Pris', 'quand la contrainte reste vraie, la transition s’exécute', J(r2));
    const { d: d2, w: w2 } = worldOf({ ...m, classes: model({ enforce: false }).classes.map((k) => (k.id === 'Bocal' ? { ...k, machine: 'Remplir' } : k)) });
    const eng2 = new BehaviorEngine({ world: w2, domain: d2 });
    check(eng2.dispatch({ kind: 'user.select', entity: 'obj-0', actor: U }).ok, 'équivalence : sans enforceConstraints, la même transition s’exécute');
  }

  /* ====================================================================== 5. world, non évaluable */
  section('5. Contrainte qui lit world, contrainte non évaluable');
  {
    const { w } = worldOf(model({ extraConstraint: "count(world.objects) <= 4" }));
    check(w.addObject({ classId: 'Libre', p: [0, 1, 2] }).ok, '4 objets : accepté');
    const r = w.addObject({ classId: 'Libre', p: [0, 1, 3] });
    check(!r.ok && r.cause === 'constraint' && r.constraint === 'Bocal.constraints[1]' && w.objects.size === 4, 'ajouter un objet d’une AUTRE classe qui viole la contrainte globale d’un bocal : refusé', J(r));
    const { w: w2 } = worldOf(model({ extraConstraint: 'self.niveau + self.label >= 0' }), scene(BASE_INST.slice(2)));
    const r2 = w2.addObject({ classId: 'Bocal', p: [0, 1, 1] });
    check(!r2.ok && r2.cause === 'constraint' && /non évaluable/.test(r2.detail), 'contrainte non évaluable (erreur de type) : violation prudente, message « non évaluable »', J(r2));
  }

  /* ====================================================================== 6. état initial */
  section('6. État initial, monde conservé, génération');
  {
    const bad = clone(BASE_INST); bad[1].values.niveau = 3;   // Bocal B plein avec niveau 3
    let err = null;
    try { worldOf(model(), scene(bad)); } catch (e) { err = e; }
    check(err instanceof DomainError && err.errors[0].path === 'instances[1]' && err.errors[0].constraint === 'Bocal.constraints[0]' && /Bocal B \(obj-1\)/.test(err.errors[0].msg), 'scène M0 qui viole : DomainError, chemin instances[1] + contrainte', J(err?.errors ?? String(err)));
    check(/instances\[1\]/.test(err?.message ?? ''), 'le message d’erreur cite le chemin');
    const okw = new World({ domain: loadDomainDocs(model(), scene(bad)), checkConstraints: false });
    check(okw.objects.size === 3 && okw.constraintViolations({ all: true }).length === 1, 'contrôle désactivable (banc d’essai) : le monde se construit, la violation reste mesurable');
    check(worldOf(model({ enforce: false }), scene(bad)).w.objects.size === 3, 'équivalence : sans enforceConstraints, la même scène se charge');
    // générateur qui produit des bocaux pleins à niveau 0
    const mg = model();
    mg.generators = [{ id: 'Rangee', kind: 'grid', produces: 'Bocal', params: { rows: 1, cols: 2, spacing: 1, values: { plein: true, niveau: 0 } } }];
    const sg = { ...scene(BASE_INST.slice(2)), generate: [{ generator: 'Rangee' }] };
    let gerr = null;
    try { worldOf(mg, sg); } catch (e) { gerr = e; }
    check(gerr instanceof DomainError && /^generate/.test(gerr.errors[0].path) && gerr.errors[0].constraint === 'Bocal.constraints[0]', 'objets GÉNÉRÉS au chargement qui violent : DomainError, chemin generate', J(gerr?.errors ?? String(gerr)));
    // monde conservé lors d'un changement de domaine
    const { w: wOld } = worldOf(model({ enforce: false }), scene(bad));
    let kerr = null;
    try { World.candidate(loadDomainDocs(model(), scene(BASE_INST)), { keepFrom: wOld }); } catch (e) { kerr = e; }
    check(kerr instanceof DomainError && kerr.errors[0].path === 'objects[obj-1]' && kerr.errors[0].file === 'monde conservé', 'changement de domaine en gardant les objets : le monde conservé qui viole est refusé', J(kerr?.errors ?? String(kerr)));
    // génération par l'administration : contrôle de l'état final sur un monde à part
    const { w } = worldOf(model());
    const size0 = w.objects.size;
    const viol = w.violationsIfAdded([...w.objects.values()], [{ classId: 'Bocal', p: [0, 1, 4], values: { plein: true, niveau: 1 } }]);
    check(viol.length === 1 && viol[0].constraint === 'Bocal.constraints[0]' && w.objects.size === size0, 'violationsIfAdded : violation prévue, le monde n’est pas touché', J(viol));
    check(w.violationsIfAdded([...w.objects.values()], [{ classId: 'Bocal', p: [0, 1, 4] }]).length === 0, 'violationsIfAdded : objets conformes, aucune violation');
  }

  /* ====================================================================== 7. banc d'essai statique */
  section('7. Banc d’essai statique : imposée ≠ observée');
  {
    const bad = clone(BASE_INST); bad[1].values.niveau = 3;
    const m = model(); m.classes[2].constraints = ['self.niveau = 0'];   // observée ; obj-2 niveau 0 : vraie
    const sBad = scene(bad); sBad.instances[2].values = { niveau: 4 };   // et violée par obj-2
    const rep = checkStatic({ model: m, scene: sBad }).layers;
    const inst = rep.find((l) => l.id === 'instanciation');
    const f = inst.findings;
    check(f.some((x) => x.code === 'constraint-enforced' && /Bocal\.constraints\[0\]/.test(x.where) && /refusera de charger/.test(x.message)), 'contrainte IMPOSÉE violée : erreur « constraint-enforced » (le serveur refusera de charger)', J(f));
    check(f.some((x) => x.code === 'constraint-violated' && /Libre/.test(x.where)), 'contrainte OBSERVÉE violée : « constraint-violated » comme avant', J(f));
    check(inst.data.constraints?.enforced === 1 && inst.data.constraints?.enforcedViolated === 1, 'données : nombre de contraintes imposées et violées', J(inst.data.constraints));
    const rep2 = checkStatic({ model: model({ enforce: false }), scene: scene(BASE_INST) }).layers;
    const c2 = rep2.find((l) => l.id === 'instanciation').data.constraints;
    check(!('enforced' in c2) && !rep2.find((l) => l.id === 'instanciation').findings.some((x) => x.code === 'constraint-enforced'), 'sans enforceConstraints : données et messages d’avant', J(c2));
    // simulation des machines : l'exemple versionné ; prendre la lentille B (réglée, 23 °C) la porterait à 26 °C → annulation = info, pas erreur
    const rep3 = checkStatic({ model: readEx('labo-contraintes.xrm.json'), scene: readEx('labo-contraintes.xrs.json') }).layers;
    const comp = rep3.find((l) => l.id === 'comportements');
    check(comp.findings.some((x) => x.code === 'sim-constraint-refusal' && x.level === 'info') && !comp.findings.some((x) => x.level === 'error' || x.code === 'sim-diagnostic'), 'simulation : l’annulation par contrainte imposée est une info (ni erreur ni diagnostic)', J(comp.findings.map((x) => `${x.level}:${x.code}`)));
    check(rep3.every((l) => !l.findings.some((x) => x.level === 'error')), 'l’exemple labo-contraintes passe le banc statique sans erreur', J(rep3.flatMap((l) => l.findings.filter((x) => x.level === 'error'))));
  }

  /* ====================================================================== 8. XMI */
  section('8. XMI : étiquette enforceConstraints de «entityClass»');
  {
    const src = validateDomain(readEx('labo-contraintes.xrm.json')).domain;
    const xmi = domainToXmi(readEx('labo-contraintes.xrm.json'));
    check(/enforceConstraints="true"/.test(xmi), 'export : l’étiquette est écrite sur «entityClass» de Lentille');
    const back = convertXmi(xmi, { name: 'labo-contraintes' });
    const k = back.domain?.classes.find((c) => c.id === 'Lentille');
    check(k?.enforceConstraints === true && J(k.constraints) === J(src.classes.find((c) => c.id === 'Lentille').constraints), 'aller-retour : enforceConstraints et contraintes retrouvées', J(k));
    check(!('enforceConstraints' in (back.domain?.classes.find((c) => c.id === 'Miroir') ?? {})), 'aller-retour : la classe à contrainte observée reste sans la clé');
    check(validateDomain(back.domain).ok, 'le domaine réimporté est valide');
    const bad = xmi.replace('enforceConstraints="true"', 'enforceConstraints="peut-etre"');
    const back2 = convertXmi(bad, { name: 'x' });
    check(!back2.domain.classes.find((c) => c.id === 'Lentille').enforceConstraints && back2.report.warnings.some((w) => w.code === 'enforce-constraints'), 'étiquette illisible : avertissement, contraintes observées seulement', J(back2.report.warnings?.map((w) => w.code)));
  }
} catch (e) {
  failures++;
  console.error(' FAIL  exception :', e);
}

console.log(`\n${failures ? `${failures} ÉCHEC(S)` : 'Tout est OK'} (${total} vérifications)`);
process.exit(failures ? 1 : 0);
