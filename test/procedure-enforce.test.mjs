// Test du LOT M2 (procédures IMPOSÉES) — SANS réseau ni serveur (moteur d'activités, monde, analyse, banc statique) ; le bout en bout est dans
// procedure-enforce-e2e.test.mjs. Règles vérifiées :
//   - opt-in : `enforceSteps: true` sur la procédure ; sans la clé, AUCUN refus et aucun champ de plus (équivalence) ;
//   - pendant une exécution EN COURS d'une procédure imposée, une sélection, une désélection ou un réglage d'un participant (qui tient un rôle de la
//     procédure) qu'aucune étape active n'attend est refusé (cause « procedure », étapes attendues, message) ; non concernés : les acteurs hors
//     exécution, ceux qui ne tiennent aucun rôle de la procédure ; une exécution terminée, arrêtée, abandonnée ne bloque plus rien ;
//   - une étape qui exige un appareil (lot D) : appareil inadapté REFUSÉ seulement dans une procédure imposée ;
//   - l'imposition ne fait que RETIRER : une action permise par l'étape reste soumise aux droits et aux contraintes imposées (M1) ;
//   - analyse : refus par procédure, étape, appareil, action ; colonnes CSV seulement si une procédure est imposée ;
//   - banc statique : étape imposée sans issue (rôle absent, droit manquant…) = erreur ; procédure imposée sans délai = avertissement.
// Usage : node test/procedure-enforce.test.mjs  (ou npm run test:procedure-enforce)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDomain, isEnforceableStep, ENFORCED_ACTIONS } from '../public/js/metamodel.js';
import { capsFor } from '../public/js/system.js';
import { loadDomainDocs } from '../server/domain.js';
import { World, ADMIN_ACTOR } from '../server/world.js';
import { BehaviorEngine } from '../server/behavior.js';
import { ActivityEngine } from '../server/activity.js';
import { procedureStats, procedureRunsCsv, procedureStepsCsv } from '../server/analysis.js';
import { checkStatic } from '../server/domaincheck.js';
import { buildDomainSchema } from '../tools/m2-schema.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const readEx = (f) => JSON.parse(readFileSync(path.join(ROOT, 'docs', 'guide', 'exemples', f), 'utf8'));

/* ------------------------------------------------------------------ jeu d'essai */
const MODEL = readEx('labo-procedure.xrm.json');
const SCENE = readEx('labo-procedure.xrs.json');
const observed = () => { const m = clone(MODEL); for (const p of m.organisation.procedures) delete p.enforceSteps; return m; };   // le MÊME domaine, procédures observées

/** Un monde, ses vues et le moteur d'activités, avec une horloge simulée. */
function setup(model = MODEL, scene = SCENE) {
  let clock = 1000;
  const world = new World({ domain: loadDomainDocs(clone(model), clone(scene)) });
  const views = new BehaviorEngine({ world, now: () => clock });
  const eng = new ActivityEngine({ domain: world.domain, world, views, now: () => clock });
  const out = [];
  eng.onEmit((o) => { if (o.rec) out.push(o.rec); });
  const user = (name, kind = 'computer', mode = 'desktop') => {
    const u = world.addUser({ name, token: name, conn: null, device: 'desktop', system: kind ? { kind, mode, caps: capsFor(kind, mode), declared: true } : null });
    return world.actorOf(u.id);
  };
  return { world, views, eng, out, user, tick: (ms) => { clock += ms; } };
}
const ev = (actor, kind, entity, extra = {}) => ({ kind, entity, actor: { kind: actor.kind, id: actor.id }, ...extra });
const sel = (a, id) => ev(a, 'user.select', id);
const desel = (a, id) => ev(a, 'user.deselect', id);
const param = (a, id, p) => ev(a, 'user.param', id, { property: p, key: p });

try {
  /* ============================================================================================ 1. validation, schéma */
  section('1. Validation : enforceSteps (opt-in, au niveau de la procédure)');
  {
    const v = validateDomain(clone(MODEL));
    check(v.ok && v.domain.organisation.procedures.every((p) => p.enforceSteps === true), 'l’exemple labo-procedure est valide ; ses deux procédures sont imposées', J(v.errors));
    const vo = validateDomain(observed());
    check(vo.ok && vo.domain.organisation.procedures.every((p) => !('enforceSteps' in p)), 'clé absente : la procédure normalisée n’a PAS la clé (domaine identique à avant)');
    const mf = clone(MODEL); mf.organisation.procedures[0].enforceSteps = false;
    check(!('enforceSteps' in validateDomain(mf).domain.organisation.procedures[0]), 'enforceSteps: false équivaut à l’absence');
    const mb = clone(MODEL); mb.organisation.procedures[0].enforceSteps = 'oui';
    const vb = validateDomain(mb);
    check(vb.errors.some((e) => e.path === 'organisation.procedures[0].enforceSteps'), 'valeur non booléenne : erreur sur le chemin exact', J(vb.errors));
    check(!vb.warnings.concat(v.warnings).some((w) => /clé inconnue/.test(w.msg ?? '') && /enforceSteps/.test(w.path ?? '')), 'enforceSteps n’est pas une « clé inconnue »');
    const mu = clone(MODEL); mu.organisation.procedures[0].steps[2].action = 'user.leave';
    const vu = validateDomain(mu);
    check(vu.ok && vu.warnings.some((w) => w.path === 'organisation.procedures[0].steps[2].action' && /procédure imposée/.test(w.msg)), 'étape imposée à l’action non contrôlable (user.leave) : avertissement', J(vu.warnings));
    const mo = observed(); mo.organisation.procedures[0].steps[2].action = 'user.leave';
    check(!validateDomain(mo).warnings.some((w) => w.path === 'organisation.procedures[0].steps[2].action'), 'la même étape dans une procédure observée : aucun avertissement de plus');
    check(isEnforceableStep({ action: 'user.select' }) && isEnforceableStep({ action: 'setProperty:x' }) && isEnforceableStep({ action: 'user.param' }) && !isEnforceableStep({ action: 'user.leave' }) && !isEnforceableStep({ action: 'danse' }) && !isEnforceableStep(null), 'isEnforceableStep : sélection, désélection, réglage seulement');
    check(J(Object.keys(ENFORCED_ACTIONS)) === J(['select', 'deselect', 'setParam']), 'actions contrôlées : select, deselect, setParam');
    check(buildDomainSchema().$defs.procedure.properties.enforceSteps?.type === 'boolean', 'schéma JSON du M2 : enforceSteps (booléen) dans Procedure');
  }

  /* ============================================================================================ 2. équivalence */
  section('2. Équivalence : sans enforceSteps, aucun refus, aucun champ de plus');
  {
    const { eng, world, user, out } = setup(observed());
    const a = user('Alice');
    check(!eng.enforcing, 'moteur : rien d’imposé');
    eng.start('Calibrer');
    check(eng.permits(sel(a, 'obj-2')) === null && eng.permits(param(a, 'obj-0', 'temperature')) === null && eng.permits(desel(a, 'obj-0')) === null, 'toute action est permise (la procédure observe seulement)');
    world.select(a.id, 'obj-2'); eng.notify(sel(a, 'obj-2'));
    check(out.some((r) => r.e === 'step.detour' && r.kind === 'off-model'), 'l’action hors étape reste un DÉTOUR, comme avant');
    const ov = eng.overview();
    check(ov.procedures.every((p) => !('enforceSteps' in p)) && ov.runs.every((r) => !('refusals' in r)) && eng.definitions().every((d) => !('enforceSteps' in d)), 'vue d’ensemble et définitions enregistrées : aucun champ de plus');
    eng.stop();
    check(out.filter((r) => r.e === 'procedure.end').every((r) => !('refusals' in r)), 'procedure.end : pas de champ refusals');
  }

  /* ============================================================================================ 3. refus */
  section('3. Procédure imposée (individuelle) : hors étape refusé, attendu permis');
  {
    const { eng, world, user, out } = setup();
    const a = user('Alice');
    check(eng.enforcing, 'moteur : au moins une procédure imposée');
    check(eng.permits(sel(a, 'obj-2')) === null, 'AVANT le démarrage : rien n’est refusé (aucune exécution en cours)');
    const st = eng.start('Calibrer');
    check(st.ok && st.runs.length === 1, 'Calibrer démarrée pour Alice', J(st));
    const r1 = eng.permits(sel(a, 'obj-2'));
    check(r1 && r1.procedure === 'Calibrer' && J(r1.steps) === J(['Prendre']) && !r1.step && /sélectionner Miroir n’est pas permis maintenant ; étape attendue : « Prendre » \(user\.select sur Lentille, rôle Operateur\)/.test(r1.message), 'sélection du miroir (classe non attendue) : refusée, étape attendue « Prendre »', J(r1));
    check(eng.permits(sel(a, 'obj-0')) === null, 'sélection d’une lentille : l’étape « Prendre » l’attend, permise');
    world.select(a.id, 'obj-0'); eng.notify(sel(a, 'obj-0'));
    const r2 = eng.permits(param(a, 'obj-0', 'temperature'));
    check(r2 && J(r2.steps) === J(['Regler']) && /régler « temperature » de Lentille A/.test(r2.message), 'réglage de la température : refusé (l’étape « Regler » attend « regle »)', J(r2));
    check(eng.permits(desel(a, 'obj-0'))?.steps?.[0] === 'Regler', 'désélection pendant « Regler » : refusée');
    const r3 = eng.permits(param(a, 'obj-1', 'regle'));
    check(r3 && r3.step === 'Regler' && /attend bien cette action, mais : tenir la lentille/.test(r3.message), 'bonne action mais précondition fausse (Lentille B non tenue) : refusée, avec le preText', J(r3));
    check(eng.permits(param(a, 'obj-0', 'regle')) === null, 'réglage attendu (regle de la lentille tenue) : permis');
    check(eng.permits(sel(a, 'obj-inconnu'))?.procedure === 'Calibrer', 'objet inconnu : refusé aussi par le moteur (le serveur, lui, laisse le monde donner sa raison habituelle)');
    const run = eng.overview().runs[0];
    check(run.refusals === 5, 'vue d’ensemble : 5 refus comptés pour l’exécution', J(run));
    check(eng.overview().procedures.every((p) => p.enforceSteps === true) && eng.definitions().every((d) => d.enforceSteps === true), 'vue d’ensemble et définitions : enforceSteps: true');
    // suite normale : régler, poser → succès ; ensuite plus rien n'est refusé
    world.setParam(a, 'obj-0', 'regle', true); eng.notify(param(a, 'obj-0', 'regle'));
    check(eng.permits(desel(a, 'obj-0')) === null, 'après « Regler » : la désélection est attendue (« Poser »)');
    world.deselect(a.id, 'obj-0'); eng.notify(desel(a, 'obj-0'));
    const end = out.find((r) => r.e === 'procedure.end');
    check(end?.status === 'success' && end.refusals === 5, 'procedure.end : succès, refusals: 5', J(end));
    check(eng.permits(sel(a, 'obj-2')) === null && eng.permits(param(a, 'obj-0', 'temperature')) === null, 'exécution TERMINÉE : plus rien n’est refusé');
  }

  section('4. Non concernés, arrêt, abandon');
  {
    const { eng, user } = setup();
    const a = user('Alice');
    eng.start('Calibrer');
    const b = user('Bob');   // arrivé après le démarrage (pas d'autoStart) : hors exécution
    check(eng.permits(sel(b, 'obj-2')) === null, 'un acteur HORS exécution n’est pas concerné');
    const stranger = { kind: 'agent', id: 'agent:inconnu' };
    check(eng.permits(sel(stranger, 'obj-2')) === null, 'un acteur inconnu n’est pas concerné');
    check(eng.permits({ kind: 'user.select', entity: 'obj-2' }) === null && eng.permits(null) === null, 'événement mal formé : rien (jamais d’exception)');
    // un participant qui ne tient plus aucun rôle de la procédure : non concerné
    const run = [...eng.runs.values()][0];
    run.actors.set('x1', { kind: 'human', id: 'x1' });
    check(eng.permits(sel({ kind: 'human', id: 'x1' }, 'obj-2')) === null, 'acteur de l’exécution sans aucun rôle de la procédure : non concerné');
    check(eng.permits(sel(a, 'obj-2')) !== null, 'Alice, elle, est concernée');
    run.actors.delete('x1');
    eng.stop('Calibrer');
    check(eng.permits(sel(a, 'obj-2')) === null, 'exécution ARRÊTÉE : plus rien n’est refusé');
    eng.start('Calibrer');
    check(eng.permits(sel(a, 'obj-2')) !== null, 'redémarrée : refus de nouveau');
    eng.actorLeft(a);
    check(eng.running('Calibrer').every((r) => !r.actors.has(a.id)) && eng.permits(sel(a, 'obj-2')) === null, 'exécution ABANDONNÉE (départ) : plus rien n’est refusé');
    check(eng.permits(sel(b, 'obj-2')) !== null, 'Bob, présent au redémarrage, a sa propre exécution : il est concerné à son tour');
  }

  section('5. Mode partagé : le rôle de l’étape compte');
  {
    const m = clone(MODEL);
    m.organisation.roles.push({ id: 'Chef', actorKind: 'any', allowedActions: ['select', 'deselect', 'setParam'] });
    const p = m.organisation.procedures[0];
    p.mode = 'shared'; p.steps[1].role = 'Chef';
    for (const c of m.classes) for (const q of c.properties ?? []) q.writableBy.push('Chef');
    const s = clone(SCENE); s.assignments.push({ role: 'Chef', who: 'name:Chef' });
    const { eng, world, user } = setup(m, s);
    const a = user('Alice'), chef = user('Chef');
    eng.start('Calibrer');
    check(eng.permits(sel(a, 'obj-0')) === null, 'Alice (Operateur) : la prise attendue est permise');
    world.select(a.id, 'obj-0'); eng.notify(sel(a, 'obj-0'));
    const r = eng.permits(param(a, 'obj-0', 'regle'));
    check(r && r.step === 'Regler' && /rôle « Chef » requis/.test(r.message), 'Alice n’a pas le rôle de « Regler » : refusée (rôle requis)', J(r));
    world.deselect(a.id, 'obj-0'); world.select(chef.id, 'obj-0');
    check(eng.permits(param(chef, 'obj-0', 'regle')) === null, 'le Chef (rôle de l’étape) : permis');
  }

  section('6. Appareil (lot D) : refusé seulement si la procédure est imposée');
  {
    const { eng, user } = setup();
    const poste = user('Poste', 'computer', 'desktop'), casque = user('Casque', 'xr-headset', 'vr'), nu = user('Nu', null);
    eng.start('InspectionVR');
    const r = eng.permits(sel(poste, 'obj-0'));
    check(r && r.procedure === 'InspectionVR' && r.step === 'Prendre' && /appareil requis : casque XR/.test(r.message) && r.device?.ok === false && r.device.kind === 'computer', 'ordinateur : la prise attendue est REFUSÉE (appareil inadapté), avec l’adéquation', J(r));
    check(eng.permits(sel(nu, 'obj-0'))?.device?.state === 'undeclared', 'appareil non déclaré : refusé (échec fermé)');
    check(eng.permits(sel(casque, 'obj-0')) === null, 'casque XR : permise');
    // la même procédure, observée : jamais de refus (comportement du lot D)
    const o = setup(observed());
    const p2 = o.user('Poste', 'computer', 'desktop');
    o.eng.start('InspectionVR');
    check(o.eng.permits(sel(p2, 'obj-0')) === null, 'procédure observée : l’ordinateur n’est PAS refusé (étape marquée comme avant)');
    // deux exécutions imposées : une action est permise si UNE étape active d'UNE exécution l'attend
    const both = setup();
    const p3 = both.user('Poste', 'computer', 'desktop');
    both.eng.start('Calibrer'); both.eng.start('InspectionVR');
    check(both.eng.permits(sel(p3, 'obj-0')) === null, 'Calibrer.Prendre permet la prise même si InspectionVR (appareil) la refuserait');
    check(both.eng.permits(sel(p3, 'obj-2')) !== null, 'le miroir : aucune des deux ne l’attend, refusé');
  }

  section('7. L’imposition ne fait que RETIRER : contrainte imposée (M1) et droits');
  {
    const { eng, world, user } = setup();
    const a = user('Alice');
    eng.start('Calibrer');
    world.select(a.id, 'obj-1'); eng.notify(sel(a, 'obj-1'));
    const adm = world.updateObject('obj-1', { values: { temperature: 27 } }, ADMIN_ACTOR);   // l'administration (a:set : jamais contrôlée par la procédure) réchauffe la lentille
    check(adm.ok && world.objects.get('obj-1').values.temperature === 27, 'la lentille B est réchauffée par l’administration (a:set, pendant l’exécution)', J(adm));
    check(eng.permits(param(a, 'obj-1', 'regle')) === null, 'la procédure PERMET de régler « regle » (étape « Regler »)…');
    const w = world.setParam(a, 'obj-1', 'regle', true);
    check(!w.ok && w.cause === 'constraint', '… mais la contrainte imposée de la lentille la REFUSE quand même (> 25 °C)', J(w));
    // un rôle sans le droit : la procédure ne donne aucun droit (le contrôle de procédure est appelé APRÈS allowedActions ; il ne l'appelle pas)
    const v = world.mayDo({ kind: 'human', id: 'z', roles: ['Participant'] }, 'select');
    check(v === false, 'un Participant seul n’a pas le droit « select » : aucune étape ne le lui donne');
  }

  /* ============================================================================================ 8. analyse */
  section('8. Analyse : refus par procédure, étape, appareil, action ; colonnes seulement si imposée');
  {
    const { eng, world, user, out } = setup();
    const a = user('Alice');
    eng.start('Calibrer');
    const deny = (actor, e, extra) => { const r = eng.permits(e); if (r) out.push({ ts: 1000, e: 'deny', uid: actor.id, obj: e.entity, reason: 'forbidden', action: extra, cause: 'procedure', procedure: r.procedure, runId: r.run, steps: r.steps, ...(r.step ? { step: r.step } : {}), device: { kind: 'computer', mode: 'desktop' } }); return r; };
    deny(a, sel(a, 'obj-2'), 'select');
    world.select(a.id, 'obj-0'); eng.notify(sel(a, 'obj-0'));
    deny(a, desel(a, 'obj-0'), 'deselect');
    deny(a, param(a, 'obj-0', 'temperature'), 'setParam');
    world.setParam(a, 'obj-0', 'regle', true); eng.notify(param(a, 'obj-0', 'regle'));
    world.deselect(a.id, 'obj-0'); eng.notify(desel(a, 'obj-0'));
    const stats = procedureStats(out, eng.definitions(), 5000);   // dans l'ordre d'émission (même horodatage : l'ordre du fichier fait foi)
    const run = stats.runs[0];
    check(run.refusals === 3 && run.refusalList.length === 3 && run.refusalList.every((x) => x.device === 'computer'), 'exécution : 3 refus, avec l’appareil', J(run.refusalList));
    check(run.steps.find((s) => s.step === 'Prendre').refusals === 1 && run.steps.find((s) => s.step === 'Regler').refusals === 2 && run.steps.find((s) => s.step === 'Poser').refusals === 0, 'par étape ACTIVE au moment du refus : Prendre 1, Regler 2, Poser 0', J(run.steps.map((s) => [s.step, s.refusals])));
    const p = stats.procedures.find((x) => x.id === 'Calibrer');
    check(p.enforceSteps === true && p.refusals === 3 && J(p.refusalStats.byStep) === J({ Prendre: 1, Regler: 2 }) && J(p.refusalStats.byDevice) === J({ computer: 3 }) && J(p.refusalStats.byAction) === J({ select: 1, deselect: 1, setParam: 1 }), 'procédure : total, par étape, par appareil, par action', J(p));
    check(p.stepStats.find((s) => s.step === 'Regler').refusals === 2 && p.byActor[0].refusals === 3, 'stepStats et byActor : refus comptés');
    const csvR = procedureRunsCsv({ procedures: stats }).split('\n');
    const csvS = procedureStepsCsv({ procedures: stats }).split('\n');
    check(csvR[0].trim().endsWith(',refusals') && csvR[1].trim().endsWith(',3'), 'procedures.csv : colonne refusals à la fin', csvR.slice(0, 2).join(' | '));
    check(csvS[0].trim().endsWith(',refusals'), 'steps.csv : colonne refusals à la fin', csvS[0]);
    // la même chose avec la procédure observée : aucune colonne, aucun champ
    const o = setup(observed());
    const b = o.user('Bob');
    o.eng.start('Calibrer');
    o.world.select(b.id, 'obj-2'); o.eng.notify(sel(b, 'obj-2'));
    const so = procedureStats([...o.out, { ts: 1500, e: 'deny', uid: b.id, cause: 'procedure', runId: 'run-1', steps: ['Prendre'] }], o.eng.definitions(), 5000);
    check(!('refusals' in so.runs[0]) && !('refusalStats' in so.procedures[0]) && !('refusals' in so.procedures[0]) && !('refusals' in so.runs[0].steps[0]), 'procédure observée : aucun champ de refus (même avec un « deny » parasite)', J(so.runs[0]));
    check(!procedureRunsCsv({ procedures: so }).split('\n')[0].includes('refusals') && !procedureStepsCsv({ procedures: so }).split('\n')[0].includes('refusals'), 'CSV : colonnes d’avant, sans refusals');
  }

  /* ============================================================================================ 9. banc statique */
  section('9. Banc d’essai statique : étape imposée sans issue, délai');
  {
    const layer = (m, s = SCENE) => checkStatic({ model: m, scene: clone(s) }).layers.find((l) => l.id === 'procedures');
    const ok = layer(clone(MODEL));
    check(ok.findings.every((f) => f.level !== 'error') && ok.data.procedures.every((p) => p.enforceSteps === true && J(p.deadEnds) === J([])) && /dont 2 imposées/.test(ok.summary), 'exemple : aucune erreur ; procédures marquées imposées ; résumé', J(ok.findings));
    const m = clone(MODEL);
    m.organisation.roles.push({ id: 'Expert', actorKind: 'any', allowedActions: ['select', 'deselect', 'setParam'] });
    m.organisation.procedures[0].steps[1].role = 'Expert';   // rôle jamais affecté par la scène
    delete m.organisation.procedures[0].timeLimitSec;
    const L = layer(m);
    const dead = L.findings.find((f) => f.code === 'enforced-dead-end');
    check(dead && dead.level === 'error' && /Calibrer étape Regler/.test(dead.where) && /jamais affecté/.test(dead.message) && /sans fin \(aucun délai\)/.test(dead.message), 'rôle jamais affecté dans une étape imposée : erreur « enforced-dead-end »', J(L.findings));
    check(L.findings.some((f) => f.code === 'enforced-no-time-limit' && f.level === 'warn'), 'procédure imposée sans délai : avertissement');
    check(J(L.data.procedures[0].deadEnds) === J(['Regler']), 'données : étapes sans issue');
    const mo = clone(m); delete mo.organisation.procedures[0].enforceSteps; delete mo.organisation.procedures[1].enforceSteps;
    const Lo = layer(mo);
    check(!Lo.findings.some((f) => /^enforced-/.test(f.code)) && Lo.findings.some((f) => f.code === 'step-role-unassigned') && Lo.data.procedures.every((p) => !('enforceSteps' in p)) && !/imposée/.test(Lo.summary), 'la même procédure observée : avertissement d’avant seulement, aucun champ de plus');
    const mu = clone(MODEL); mu.organisation.procedures[0].steps[2].action = 'user.enter';
    check(layer(mu).findings.some((f) => f.code === 'enforced-step-uncontrollable'), 'étape imposée non contrôlable (user.enter) : avertissement');
    const dev = checkStatic({ model: clone(MODEL), scene: clone(SCENE) }).layers.find((l) => l.id === 'appareils');
    check(dev.findings.some((f) => f.code === 'step-device-needs' && /REFUSÉE/.test(f.message)), 'couche appareils : l’étape qui exige un casque est dite REFUSÉE (et non « observée »)');
  }
} catch (e) {
  failures++;
  console.log(` FAIL  exception : ${e.stack ?? e}`);
}

console.log(`\n${failures ? `${failures} ÉCHEC(S)` : 'TOUT EST VERT'} (${total} vérifications)`);
process.exit(failures ? 1 : 0);
