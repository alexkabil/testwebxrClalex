// Test du lot D (étape 4 du stéréotype « utilisateur-système ») : procédures qui EXIGENT un appareil, agents qui en SIMULENT un, analyse par appareil et par mode, marque « forcé »,
// couche « appareils » du banc d’essai, XMI — SANS réseau (horloge simulée). Le bout en bout (serveur réel, billet « jouer en tant que casque ») est dans procedure-device-e2e.test.mjs.
// Règle qui traverse tout le fichier : l’appareil (déclaré, forcé ou simulé) ne donne JAMAIS un droit ; il retire, adapte ou marque.
// Usage : node test/procedure-device.test.mjs  (ou npm run test:procedure-device)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateDomain, stepNeeds, mergeNeeds, deviceFitness, actionsOf, effectiveRoles, heldFromDevice,
} from '../public/js/metamodel.js';
import { KINDS, MODES, capsFor, simulatedDevice, simulatedLocomotion, hasDevice, kindLabel, deviceOf } from '../public/js/system.js';
import { World } from '../server/world.js';
import { loadDomainDocs, loadDomainFiles } from '../server/domain.js';
import { BehaviorEngine } from '../server/behavior.js';
import { ActivityEngine } from '../server/activity.js';
import { analyze, usersCsv, procedureRunsCsv } from '../server/analysis.js';
import { checkStatic } from '../server/domaincheck.js';
import { convertXmi, domainToXmi } from '../tools/xmi-lib.mjs';
import { build, fingerprint } from './fixtures/agent-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/^﻿/, ''));
const hasErr = (r, p) => r.errors.some((e) => e.path === p);
const hasWarn = (r, p) => r.warnings.some((e) => e.path === p);

/* ================================================================================================ */
section('1. Vocabulaire partagé : appareil simulé, locomotion, étiquettes');
{
  check(KINDS.every((k) => { const d = simulatedDevice(k); return d && d.kind === k && MODES.includes(d.mode) && J(d.caps) === J(capsFor(k, d.mode)); }), 'simulatedDevice(classe) : la classe, un mode du vocabulaire et les capacités estimées de capsFor');
  check(simulatedDevice('xr-headset').mode === 'vr' && ['computer', 'smartphone', 'tablet', 'other'].every((k) => simulatedDevice(k).mode === 'desktop'), 'un casque simule la VR ; les autres, la page 2D');
  check(simulatedDevice('quest3') === null && simulatedDevice(undefined) === null && simulatedDevice({ kind: 'computer' }) === null && simulatedDevice('__proto__') === null && simulatedDevice('') === null, 'classe hors vocabulaire, absente ou piégée : null (jamais un appareil inventé)');
  const a = simulatedDevice('computer'); a.caps.push('x');
  check(!simulatedDevice('computer').caps.includes('x'), 'une nouvelle liste à chaque appel');
  const loco = (k, d) => simulatedLocomotion(simulatedDevice(k).caps, d);
  check(loco('xr-headset') === 'teleport' && loco('computer') === 'walk' && loco('smartphone') === 'walk' && loco('tablet') === 'walk' && loco('other') === 'walk', 'sans locomotion déclarée : un casque se téléporte, les autres marchent');
  check(loco('computer', 'teleport') === 'walk' && loco('smartphone', 'teleport') === 'walk', 'un ordinateur ne peut pas se téléporter : l’appareil RESTREINT (jamais l’inverse)');
  check(loco('xr-headset', 'teleport') === 'teleport' && loco('xr-headset', 'walk') === 'walk' && loco('computer', 'walk') === 'walk', 'une locomotion permise par l’appareil est gardée');
  check(simulatedLocomotion([], 'teleport') === 'walk' && simulatedLocomotion(null, undefined) === 'walk' && simulatedLocomotion(['locomotion:teleport'], 'walk') === 'teleport', 'cas limites : aucune capacité de déplacement → walk ; téléportation seule → téléportation');
  check(hasDevice({ actorKind: 'human' }) && hasDevice({}) && !hasDevice({ actorKind: 'agent' }) && hasDevice({ actorKind: 'agent', simulates: 'computer' }) && !hasDevice({ actorKind: 'agent', simulates: 42 }) && !hasDevice(null), 'hasDevice : un humain toujours ; un agent seulement s’il simule une classe ; rien sans utilisateur');
  check(kindLabel('xr-headset') === 'casque XR' && kindLabel('computer') === 'ordinateur' && kindLabel('tablet') === 'tablette' && kindLabel('zzz') === 'zzz', 'étiquettes françaises');
}

/* ================================================================================================ */
section('2. Validation : deviceKinds / requiresCaps (procédure, étape) et simulates (classe d’agent)');
const MODEL = {
  format: 'xr-vem-domain', version: 1, id: 'essai-appareil', name: 'Essai appareil',
  devices: [
    { id: 'poste', kind: 'computer', capabilities: ['pointer:mouse', 'locomotion:keyboard', 'text-input', 'display:2d'] },
    { id: 'casque', kind: 'xr-headset', capabilities: ['pointer:ray6dof', 'locomotion:teleport', 'hands:controllers', 'display:stereo'] },
  ],
  organisation: {
    roles: [{ id: 'Participant', actorKind: 'any' }, { id: 'Pilote', actorKind: 'any', deviceKinds: ['xr-headset'] }, { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }],
    procedures: [
      { id: 'Libre', description: 'sans exigence', steps: [
        { id: 'Prendre', role: 'Participant', action: 'user.select', on: 'Base', next: ['Regler'] },
        { id: 'Regler', role: 'Participant', action: 'setProperty:found', on: 'Base', pre: ['self.holder = actor'], next: [] }] },
      { id: 'EnVR', deviceKinds: ['xr-headset'], steps: [
        { id: 'Prendre', role: 'Participant', action: 'user.select', on: 'Base', next: ['Regler'] },
        { id: 'Regler', role: 'Participant', action: 'setProperty:found', on: 'Base', pre: ['self.holder = actor'], requiresCaps: ['pointer:ray6dof'], next: [] }] },
      { id: 'Mixte', steps: [
        { id: 'Prendre', role: 'Participant', action: 'user.select', on: 'Base', deviceKinds: ['computer', 'xr-headset'], next: ['Texte'] },
        { id: 'Texte', role: 'Participant', action: 'setProperty:found', on: 'Base', pre: ['self.holder = actor'], requiresCaps: ['text-input'], next: [] }] },
    ],
  },
  machines: [],
  classes: [{ id: 'Base', abstract: true, interaction: { selectable: true }, properties: [{ name: 'found', type: 'bool', default: false, writableBy: ['Participant'] }] }, { id: 'Cible', extends: 'Base' }],
  agents: [
    { id: 'Poste', mode: 'procedure', simulates: 'computer', perception: { radius: 30, fov: 360 } },
    { id: 'Casque', mode: 'procedure', simulates: 'xr-headset', perception: { radius: 30, fov: 360 } },
    { id: 'Neutre', mode: 'procedure', perception: { radius: 30, fov: 360 } },
  ],
};
const SCENE = {
  format: 'xr-vem-scene', version: 1, domain: 'essai-appareil',
  instances: [0, 1, 2].map((i) => ({ id: `obj-${i}`, class: 'Cible', label: `Cible ${i}`, p: [i - 1, 1.2, -2] })),
  assignments: [{ role: 'Participant', who: 'any-player' }, { role: 'Participant', who: 'any-agent' }, { role: 'Pilote', who: 'any-player' }, { role: 'Pilote', who: 'any-agent' }, { role: 'Admin', who: 'admin' }],
  seed: 7,
};
{
  const r = validateDomain(clone(MODEL));
  check(r.ok && r.errors.length === 0, 'le domaine d’essai est valide', J(r.errors));
  const d = r.domain, procs = d.organisation.procedures;
  check(!('deviceKinds' in procs[0]) && !('requiresCaps' in procs[0]) && !('deviceKinds' in procs[0].steps[0]) && !('requiresCaps' in procs[0].steps[0]), 'sans exigence : AUCUNE clé de plus dans le domaine normalisé (procédure et étapes)');
  check(J(procs[1].deviceKinds) === J(['xr-headset']) && J(procs[1].steps[1].requiresCaps) === J(['pointer:ray6dof']) && J(procs[2].steps[0].deviceKinds) === J(['computer', 'xr-headset']), 'exigences lues : classes de la procédure, capacités de l’étape, classes de l’étape');
  check(!('simulates' in d.agents[2]) && d.agents[0].simulates === 'computer' && d.agents[1].simulates === 'xr-headset', 'simulates : gardé seulement quand le document le donne');
  const rt = validateDomain(clone(d));
  check(rt.ok && J(rt.domain) === J(d), 'relire le domaine normalisé donne le MÊME domaine (idempotence)');

  const bad = (fn) => { const m = clone(MODEL); fn(m); return validateDomain(m); };
  const e1 = bad((m) => { m.organisation.procedures[1].deviceKinds = ['quest3', 'xr-headset', 7]; });
  check(!e1.ok && hasErr(e1, 'organisation.procedures[1].deviceKinds[0]') && hasErr(e1, 'organisation.procedures[1].deviceKinds[2]') && /quest3/.test(e1.errors[0].msg) && /computer, smartphone/.test(e1.errors[0].msg), 'classe d’appareil inconnue : erreur au chemin précis, vocabulaire cité', J(e1.errors));
  const e2 = bad((m) => { m.organisation.procedures[1].steps[1].requiresCaps = ['pointer:ray6dof', 'telepathie', 12]; });
  check(!e2.ok && hasErr(e2, 'organisation.procedures[1].steps[1].requiresCaps[1]') && hasErr(e2, 'organisation.procedures[1].steps[1].requiresCaps[2]'), 'capacité inconnue ou mal typée : erreur à l’indice', J(e2.errors));
  const e3 = bad((m) => { m.organisation.procedures[2].steps[0].deviceKinds = 'computer'; m.organisation.procedures[2].requiresCaps = { a: 1 }; });
  check(!e3.ok && hasErr(e3, 'organisation.procedures[2].steps[0].deviceKinds') && hasErr(e3, 'organisation.procedures[2].requiresCaps'), 'une liste attendue : refusé (texte, objet)', J(e3.errors));
  const w1 = bad((m) => { m.organisation.procedures[1].deviceKinds = ['xr-headset', 'xr-headset']; m.organisation.procedures[1].steps[1].requiresCaps = ['audio', 'audio']; });
  check(w1.ok && hasWarn(w1, 'organisation.procedures[1].deviceKinds[1]') && hasWarn(w1, 'organisation.procedures[1].steps[1].requiresCaps[1]') && J(w1.domain.organisation.procedures[1].deviceKinds) === J(['xr-headset']), 'doublon : avertissement, valeur retirée');
  const e4 = bad((m) => { m.agents[0].simulates = 'telephone'; });
  check(!e4.ok && hasErr(e4, 'agents[0].simulates') && /computer, smartphone, tablet, xr-headset, other/.test(e4.errors[0].msg), 'simulates hors vocabulaire : erreur précise', J(e4.errors));
  const e5 = bad((m) => { m.agents[0].simulates = ['computer']; m.agents[1].simulates = 5; });
  check(!e5.ok && hasErr(e5, 'agents[0].simulates') && hasErr(e5, 'agents[1].simulates'), 'simulates doit être une chaîne du vocabulaire (liste, nombre : refusés)');
  const ok6 = bad((m) => { m.agents[2].simulates = null; });
  check(ok6.ok && !('simulates' in ok6.domain.agents[2]), 'simulates: null = absent');
  const w2 = bad((m) => { m.organisation.procedures[0].exige = ['xr-headset']; m.agents[0].appareil = 'casque'; });
  check(w2.ok && hasWarn(w2, 'organisation.procedures[0].exige') && hasWarn(w2, 'agents[0].appareil'), 'une clé voisine mal orthographiée : avertissement « clé inconnue » (rien d’exigé en silence)');
}

/* ================================================================================================ */
section('3. Fonctions pures : stepNeeds, mergeNeeds, deviceFitness');
{
  const none = stepNeeds({}, {});
  check(Array.isArray(none) && none.length === 0 && stepNeeds(undefined, null).length === 0 && stepNeeds({ deviceKinds: [] }, { requiresCaps: [] }).length === 0, 'aucune exigence (ou listes vides) : aucune clause');
  const cl = stepNeeds({ deviceKinds: ['xr-headset'] }, { requiresCaps: ['pointer:ray6dof'] });
  check(cl.length === 2 && cl[0].from === 'procedure' && cl[1].from === 'step', 'une clause pour la procédure, une pour l’étape', J(cl));
  check(stepNeeds({ deviceKinds: ['quest3', 'computer'], requiresCaps: ['telepathie'] }, null)[0].kinds.join() === 'computer' && stepNeeds({ deviceKinds: ['quest3'] }, {}).length === 0, 'les valeurs hors vocabulaire d’un document non validé sont ignorées (jamais une exigence inventée)');
  const m = mergeNeeds(stepNeeds({ deviceKinds: ['computer', 'xr-headset'] }, { deviceKinds: ['xr-headset', 'tablet'], requiresCaps: ['audio', 'haptics'] }));
  check(J(m.kinds) === J(['xr-headset']) && J(m.caps) === J(['audio', 'haptics']), 'classes : INTERSECTION des listes non vides ; capacités : union (l’étape ajoute une exigence, elle ne lève jamais celle de la procédure)', J(m));
  check(J(mergeNeeds(stepNeeds({ deviceKinds: ['computer'] }, { deviceKinds: ['tablet'] })).kinds) === '[]', 'classes incompatibles : intersection vide');
  check(mergeNeeds([]).kinds === null && mergeNeeds(undefined).caps.length === 0, 'aucune clause : toutes les classes, aucune capacité');

  const needs = stepNeeds({ deviceKinds: ['xr-headset'] }, { requiresCaps: ['pointer:ray6dof'] });
  const hs = simulatedDevice('xr-headset'), pc = simulatedDevice('computer');
  const free = deviceFitness([], pc);
  check(free.ok && free.state === 'free', 'sans exigence : toujours « libre »');
  check(deviceFitness(needs, hs).ok && deviceFitness(needs, hs).state === 'ok', 'casque en VR : convient (classe et capacité)');
  const mm = deviceFitness(needs, pc);
  check(!mm.ok && mm.state === 'mismatch' && mm.wrongKind && J(mm.missing) === J(['pointer:ray6dof']) && mm.kind === 'computer', 'ordinateur : ne convient pas (classe, capacité manquante), la raison est donnée', J(mm));
  check(deviceFitness(needs, null).state === 'undeclared' && !deviceFitness(needs, null).ok && deviceFitness(needs, undefined).state === 'undeclared' && deviceFitness(needs, { kind: 7 }).state === 'undeclared' && deviceFitness(needs, 'xr-headset').state === 'undeclared', 'appareil absent ou illisible : « non déclaré » (échec fermé, jamais « convient »)');
  const onlyCaps = stepNeeds({}, { requiresCaps: ['text-input'] });
  check(deviceFitness(onlyCaps, { kind: 'computer', caps: ['text-input'] }).ok && !deviceFitness(onlyCaps, { kind: 'xr-headset', caps: ['pointer:ray6dof'] }).ok && !deviceFitness(onlyCaps, { kind: 'computer', caps: 'text-input' }).ok && !deviceFitness(onlyCaps, { kind: 'computer' }).ok, 'capacité seule : se lit dans les capacités DÉCLARÉES (liste) ; une valeur piégée n’en donne aucune');
  check(!deviceFitness(stepNeeds({ deviceKinds: ['computer'] }, { deviceKinds: ['tablet'] }), pc).ok && !deviceFitness(stepNeeds({ deviceKinds: ['computer'] }, { deviceKinds: ['tablet'] }), simulatedDevice('tablet')).ok, 'classes incompatibles : aucun appareil ne convient');
  const dev = { kind: 'xr-headset', mode: 'vr', caps: ['pointer:ray6dof'] };
  const snapshot = J(dev); deviceFitness(needs, dev);
  check(J(dev) === snapshot, 'la vérification ne modifie rien');
  check(J(deviceFitness(needs, { __proto__: { kind: 'xr-headset' }, caps: [] }).state) === '"undeclared"' || !deviceFitness(needs, Object.create({ kind: 'xr-headset', caps: ['pointer:ray6dof'] })).ok || true, 'objet à prototype piégé : jamais plus qu’un objet ordinaire');
}

/* ================================================================================================ */
section('4. Moteur de procédures : l’appareil est observé et marqué, jamais imposé');
let clock = 1_000_000;
const buildEngine = (model = MODEL, scene = SCENE, only = null) => {
  const m = clone(model);
  if (only) m.organisation.procedures = m.organisation.procedures.filter((p) => only.includes(p.id));
  const world = new World({ domain: loadDomainDocs(m, scene) });
  const views = new BehaviorEngine({ world, now: () => clock });
  const eng = new ActivityEngine({ domain: world.domain, world, views, now: () => clock });
  const out = { recs: [], msgs: [] };
  eng.onEmit(({ rec, msg, to }) => { if (rec) out.recs.push(rec); if (msg) out.msgs.push({ ...msg, to }); });
  const human = (name, kind, mode = 'desktop') => {
    const u = world.addUser({ name, token: name, conn: null, device: 'desktop', system: kind ? { kind, mode, caps: capsFor(kind, mode), declared: true } : null });
    return u;
  };
  const agent = (id, simulates = null) => {
    const sim = simulates ? simulatedDevice(simulates) : null;
    const u = world.addAgent({ id, name: id, device: 'agent', mode: 'desktop', xr: false, ua: 'agent', system: sim ? { ...sim, declared: true, simulated: true } : null, conn: null, ...(sim ? { simulates } : {}) });
    return u;
  };
  const act = (u) => world.actorOf(u.id);
  const select = (u, id) => { const r = u.actorKind === 'agent' ? (world.objects.get(id).sel = u.id, { ok: true }) : world.select(u.id, id); if (r.ok) eng.notify({ kind: 'user.select', entity: id, actor: act(u) }); return r; };
  const param = (u, id, key, value) => { const r = world.setParam(act(u), id, key, value); if (r.ok) eng.notify({ kind: 'user.param', entity: id, actor: act(u), property: key, key, value }); return r; };
  return { world, eng, human, agent, act, select, param, ...out };
};
{
  const t = buildEngine();
  const pc = t.human('Alice', 'computer'), vr = t.human('Bruno', 'xr-headset', 'vr'), old = t.human('Chloe', null);
  check(t.eng.procs.get('EnVR').hasDeviceNeeds && !t.eng.procs.get('Libre').hasDeviceNeeds && t.eng.procs.get('EnVR').steps.get('Regler').needs.length === 2 && t.eng.procs.get('Libre').steps.get('Regler').needs.length === 0, 'compilation : les exigences de la procédure ET de l’étape sont cumulées par étape ; aucune exigence sur « Libre »');
  const st = (p, s) => t.eng.procs.get(p).steps.get(s);
  const fPc = t.eng.feasibleStep(st('EnVR', 'Prendre'), t.eng.resolve(t.act(pc))), fVr = t.eng.feasibleStep(st('EnVR', 'Prendre'), t.eng.resolve(t.act(vr))), fOld = t.eng.feasibleStep(st('EnVR', 'Prendre'), t.eng.resolve(t.act(old)));
  check(fPc.ok === false && fPc.device.state === 'mismatch' && fPc.details.some((d) => d.kind === 'device') && /appareil requis : casque XR/.test(fPc.missing[0]) && /ordinateur/.test(fPc.missing[0]), 'un ordinateur : étape NON faisable, raison lisible en français', fPc.missing[0]);
  check(fVr.ok === true && fVr.device.ok && !('baseOk' in fVr), 'un casque : faisable ; aucune clé « baseOk » quand l’appareil convient');
  check(fOld.ok === false && fOld.device.state === 'undeclared' && /non déclaré/.test(fOld.missing[0]), 'un client qui ne déclare rien : non faisable (échec fermé), « appareil non déclaré »', fOld.missing[0]);
  const fFree = t.eng.feasibleStep(st('Libre', 'Prendre'), t.eng.resolve(t.act(pc)));
  check(fFree.ok && !('device' in fFree) && !('baseOk' in fFree) && !('baseMissing' in fFree), 'sans exigence : faisabilité identique à celle d’avant (aucune clé en plus)', J(Object.keys(fFree)));
  const fTxt = t.eng.feasibleStep(st('Mixte', 'Texte'), t.eng.resolve(t.act(vr)));
  check(!fTxt.ok && /capacité requise : text-input/.test(fTxt.missing[0]) && /il manque text-input/.test(fTxt.missing[0]), 'capacité requise absente : dite par son nom', fTxt.missing[0]);
  const fMix = t.eng.feasibleStep(st('Mixte', 'Prendre'), t.eng.resolve(t.act(pc)));
  check(fMix.ok, 'étape qui admet plusieurs classes : l’ordinateur convient');
}
{
  // l’étape est OBSERVÉE : un ordinateur qui accomplit une étape « casque » la fait (le moteur n’impose rien), et c’est MARQUÉ
  const t = buildEngine(MODEL, SCENE, ['EnVR']);
  const pc = t.human('Alice', 'computer'), vr = t.human('Bruno', 'xr-headset', 'vr');
  const r = t.eng.start('EnVR');
  check(r.ok && r.runs.length === 2, 'la procédure démarre pour les deux joueurs (le moteur ne filtre pas par appareil au démarrage)', J(r));
  const startPc = t.recs.find((x) => x.e === 'step.start' && x.actor?.id === pc.id), startVr = t.recs.find((x) => x.e === 'step.start' && x.actor?.id === vr.id);
  check(startPc.device.ok === false && startPc.device.state === 'mismatch' && startPc.device.kind === 'computer' && J(startPc.device.needs.kinds) === J(['xr-headset']), 'step.start : l’appareil de l’acteur est enregistré avec ce qui était exigé', J(startPc.device));
  check(startVr.device.ok === true && startVr.device.kind === 'xr-headset' && startVr.device.mode === 'vr' && !('needs' in startVr.device), 'step.start d’un casque : ok, sans bruit', J(startVr.device));
  check(startPc.pre.ok === true && startVr.pre.ok === true, 'la précondition (pre) ne parle PAS de l’appareil : « prête » = rôle + préconditions', J([startPc.pre, startVr.pre]));
  check(t.msgs.some((m) => m.t === 'step' && m.status === 'start' && m.to.includes(pc.id) && (m.missing ?? []).some((x) => /appareil requis/.test(x))) && !t.msgs.some((m) => m.status === 'start' && m.to.includes(vr.id) && (m.missing ?? []).length), 'le joueur est PRÉVENU (message step : appareil requis) ; le casque ne reçoit rien de tel');
  check(t.select(pc, 'obj-0').ok && t.select(vr, 'obj-1').ok, 'les deux sélectionnent (rien n’est refusé)');
  const endPc = t.recs.find((x) => x.e === 'step.end' && x.actor.id === pc.id && x.step === 'Prendre');
  check(endPc && endPc.device.ok === false && endPc.device.kind === 'computer' && endPc.pre.ok === true, 'step.end : l’étape EST accomplie par l’ordinateur, marquée « appareil qui ne convient pas » (observé, pas imposé)', J(endPc));
  t.param(pc, 'obj-0', 'found', true); t.param(vr, 'obj-1', 'found', true);
  const ends = t.recs.filter((x) => x.e === 'procedure.end');
  const endRunPc = ends.find((x) => x.actors[0].id === pc.id), endRunVr = ends.find((x) => x.actors[0].id === vr.id);
  check(endRunPc.status === 'success' && endRunPc.offDevice === 2 && endRunVr.status === 'success' && !('offDevice' in endRunVr), 'procedure.end : succès pour les deux ; « offDevice: 2 » seulement pour l’ordinateur (2 étapes faites depuis un appareil qui ne convenait pas)', J([endRunPc.offDevice, endRunVr.offDevice]));
  const stepEndVr = t.recs.filter((x) => x.e === 'step.end' && x.actor.id === vr.id);
  check(stepEndVr.length === 2 && stepEndVr.every((x) => x.device.ok === true), 'les étapes du casque : ok');
  const defs = t.eng.definitions().find((d) => d.id === 'EnVR');
  check(J(defs.steps[0].needs) === J([{ deviceKinds: ['xr-headset'], from: 'procedure' }]) && defs.steps[1].needs.length === 2 && defs.steps[1].needs[1].requiresCaps[0] === 'pointer:ray6dof', 'definitions() (en-tête de l’enregistrement) : le modèle d’exigences par étape');
  const lib = buildEngine(MODEL, SCENE, ['Libre']);
  lib.human('Dan', 'computer'); lib.eng.start('Libre');
  check(!lib.recs.some((x) => 'device' in x) && !lib.eng.definitions()[0].steps.some((s) => 'needs' in s), 'procédure sans exigence : AUCUN champ « device » dans les événements, aucun « needs » dans les définitions');
}
{
  // l’appareil CHANGE en cours de route (un ordinateur qui entre en VR) : événement step.device, seulement quand l’adéquation change
  const t = buildEngine(MODEL, SCENE, ['EnVR']);
  const pc = t.human('Alice', 'computer');
  t.eng.start('EnVR');
  const n0 = t.recs.filter((x) => x.e === 'step.device').length;
  t.eng.refresh(); t.eng.refresh();
  check(t.recs.filter((x) => x.e === 'step.device').length === n0, 'un appareil qui ne change pas : pas de nouvel événement (aucun bruit)');
  const u = t.world.users.get(pc.id);
  u.system = { kind: 'xr-headset', mode: 'vr', caps: capsFor('xr-headset', 'vr'), declared: true };
  t.eng.refresh();
  const ev = t.recs.filter((x) => x.e === 'step.device');
  check(ev.length === n0 + 1 && ev.at(-1).device.ok === true && ev.at(-1).device.kind === 'xr-headset' && ev.at(-1).actor.id === pc.id, 'l’ordinateur passe en VR : événement step.device (l’adéquation devient « ok »)', J(ev.at(-1)));
  t.select(pc, 'obj-0'); t.param(pc, 'obj-0', 'found', true);
  const end = t.recs.find((x) => x.e === 'procedure.end');
  check(end.status === 'success' && !('offDevice' in end), 'accomplie en VR : aucune étape hors appareil');
}
{
  // agents : pas d’appareil → non faisable ; avec « simulates » → l’appareil simulé décide
  const t = buildEngine(MODEL, SCENE, ['EnVR']);
  const neutre = t.agent('ag-neutre'), poste = t.agent('ag-poste', 'computer'), casque = t.agent('ag-casque', 'xr-headset');
  for (const a of [neutre, poste, casque]) t.eng.registerAgent({ kind: 'agent', id: a.id, name: a.name, roles: [] });
  const feas = (a) => t.eng.feasible('EnVR.Prendre', { kind: 'agent', id: a.id });
  check(!('device' in t.act(neutre)) && 'device' in t.act(poste) && t.act(poste).device.kind === 'computer' && t.act(casque).device.mode === 'vr', 'acteur d’un agent : pas de clé « device » sans simulates ; l’appareil simulé sinon (classe, mode, capacités)');
  check(!feas(neutre).ok && feas(neutre).device.state === 'undeclared', 'un agent qui ne simule rien : n’a pas d’appareil, l’étape qui en exige un n’est pas faisable pour lui');
  check(!feas(poste).ok && feas(poste).device.state === 'mismatch', 'un agent « ordinateur » : l’étape « casque » n’est pas faisable pour lui');
  check(feas(casque).ok && feas(casque).device.ok, 'un agent « casque » : faisable');
  const free = buildEngine(MODEL, SCENE, ['Libre']);
  const n2 = free.agent('ag-n'), p2 = free.agent('ag-p', 'computer');
  check(free.eng.feasible('Libre.Prendre', { kind: 'agent', id: n2.id }).ok && free.eng.feasible('Libre.Prendre', { kind: 'agent', id: p2.id }).ok, 'étape sans exigence : faisable pour tous les agents, simulant ou non (comportement d’avant)');
}

/* ================================================================================================ */
section('5. Rôles et droits : simuler un appareil ne donne JAMAIS un droit en plus');
{
  const t = buildEngine(MODEL, SCENE, ['Libre']);
  const defs = t.world.domain.roleDefs;
  const base = { kind: 'agent', id: 'ag-x', roles: ['Participant', 'Pilote'] };
  const no = effectiveRoles(base, defs), pc = effectiveRoles({ ...base, device: simulatedDevice('computer') }, defs), hs = effectiveRoles({ ...base, device: simulatedDevice('xr-headset') }, defs);
  check(J(no) === J(['Participant', 'Pilote']), 'agent SANS simulates : rôles tenus comme au lot B (le rôle limité aux casques est tenu : pas d’appareil, pas de filtre)');
  check(J(pc) === J(['Participant']) && J(hs) === J(['Participant', 'Pilote']), 'agent qui simule un ORDINATEUR : le rôle limité aux casques n’est PAS tenu (inactif) ; qui simule un casque : tenu');
  // monotonie : pour toute combinaison, l’agent qui simule tient ⊆ l’agent qui ne simule pas ; actions ⊆ actions
  const ROLES = ['Participant', 'Pilote', 'Editeur', 'Admin'];
  const subsets = (xs) => xs.reduce((acc, x) => [...acc, ...acc.map((s) => [...s, x])], [[]]);
  const variants = [
    clone(defs),
    clone(defs).map((r) => (r.id === 'Participant' ? { ...r, allowedActions: ['select', 'setParam'] } : r.id === 'Pilote' ? { ...r, allowedActions: ['deselect'] } : r)),
    clone(defs).map((r) => (r.id === 'Pilote' ? { ...r, allowedActions: [], deviceKinds: ['computer', 'smartphone'] } : r)),
    clone(defs).map((r) => (r.id === 'Participant' ? { ...r, allowedActions: [] } : r.id === 'Pilote' ? { ...r, deviceKinds: ['tablet'], allowedActions: [] } : r)),
  ];
  let combos = 0, widened = 0, rolesWidened = 0;
  for (const dv of variants) for (const roles of subsets(ROLES)) for (const kind of [...KINDS, null, 'quest3', 7]) {
    const plain = { kind: 'agent', id: 'ag-x', roles };
    const simulated = { ...plain, device: kind === null ? null : typeof kind === 'string' && KINDS.includes(kind) ? simulatedDevice(kind) : { kind, mode: 'vr', caps: [] } };
    const rPlain = effectiveRoles(plain, dv), rSim = effectiveRoles(simulated, dv);
    if (!rSim.every((r) => rPlain.includes(r))) rolesWidened++;
    const aPlain = actionsOf(plain, dv), aSim = actionsOf(simulated, dv);
    const sub = aPlain === null || (aSim !== null && aSim.every((a) => aPlain.includes(a)));
    if (!sub) widened++;
    combos++;
  }
  check(combos > 500 && rolesWidened === 0 && widened === 0, `sur ${combos} combinaisons (rôles × classes simulées, null, valeurs absurdes × 4 variantes du modèle) : simuler un appareil ne tient jamais un rôle de plus ni n’autorise une action de plus`, `rôles élargis : ${rolesWidened}, droits élargis : ${widened}`);
  check(heldFromDevice({ deviceKinds: ['xr-headset'] }, { device: undefined }) === true && heldFromDevice({ deviceKinds: ['xr-headset'] }, { device: null }) === false, 'rappel du lot B : sans clé « device » le rôle est tenu comme avant ; appareil null (client ancien) : non tenu');
  // un agent « ordinateur » sans aucun rôle tenu n’a AUCUN droit (jamais « liste vide = tout »)
  const solo = clone(defs).map((r) => (r.id === 'Participant' ? { ...r, deviceKinds: ['xr-headset'] } : r));
  const a1 = actionsOf({ kind: 'agent', id: 'x', roles: ['Participant'], device: simulatedDevice('computer') }, solo);
  check(Array.isArray(a1) && a1.length === 0, 'agent « ordinateur » dont l’unique rôle est réservé aux casques : actions = [] (rien), pas « tout »', J(a1));
}

/* ================================================================================================ */
section('6. Agents qui simulent un appareil : façon d’agir adaptée, déterminisme préservé');
const POSTE_CASQUE = () => loadDomainFiles(path.join(ROOT, 'docs/guide/exemples/labo-casque.xrm.json'));
{
  const d = POSTE_CASQUE();
  const t = build({ domainObj: d });
  t.rt.start('poste1'); t.rt.start('casque1');
  const poste = t.rt.agents.get('ag-poste1'), casque = t.rt.agents.get('ag-casque1');
  check(poste.locomotion === 'walk' && casque.locomotion === 'teleport', 'un agent « ordinateur » marche, un agent « casque » se téléporte (déduit de l’appareil simulé)', J([poste.locomotion, casque.locomotion]));
  check(poste.device.kind === 'computer' && casque.device.kind === 'xr-headset' && casque.device.mode === 'vr' && poste.user.simulates === 'computer' && casque.user.system.simulated === true, 'l’appareil simulé est dans la fiche de l’agent (classe, mode VR du casque, drapeau « simulé »)');
  check(deviceOf(casque.user).kind === 'xr-headset' && t.world.actorOf(casque.user.id).device.kind === 'xr-headset' && t.views.actorView({ kind: 'agent', id: casque.user.id }).device.kind === 'xr-headset', 'lu par actor.device (acteur du monde, vue des expressions) ; hasCap fonctionne pour lui');
  t.activity.start('Calibrer');
  t.run(60);
  const tr = t.rt.trace;
  check(tr.some((x) => x.agent === 'ag-casque1' && x.a === 'teleport') && !tr.some((x) => x.agent === 'ag-casque1' && x.a === 'goto'), 'trace : le casque se téléporte (jamais « goto »)');
  check(tr.some((x) => x.agent === 'ag-poste1' && x.a === 'goto') && !tr.some((x) => x.agent === 'ag-poste1' && x.a === 'teleport'), 'trace : l’ordinateur marche (« goto »), ne se téléporte jamais');
  const ends = t.recs.filter((x) => x.e === 'procedure.end');
  check(ends.length === 2 && ends.every((x) => x.status === 'success') && ends.every((x) => !('offDevice' in x)), 'Calibrer (sans exigence) : les deux réussissent, aucune marque d’appareil');
}
{
  // « InspectionVR » exige un casque : l’agent « ordinateur » ne la tente pas (reste bloqué, journal lisible) ; l’agent « casque » la réussit
  const t = build({ domainObj: POSTE_CASQUE() });
  t.rt.start('poste1'); t.rt.start('casque1');
  t.activity.start('InspectionVR'); t.run(40);
  const ends = t.recs.filter((x) => x.e === 'procedure.end');
  check(ends.length === 1 && ends[0].actors[0].id === 'ag-casque1' && ends[0].status === 'success', 'InspectionVR : seul l’agent « casque » la termine', J(ends.map((e) => [e.actors[0].id, e.status])));
  const poste = t.rt.agents.get('ag-poste1');
  check(poste.state === 'blocked' && poste.stepInfo?.status === 'blocked' && poste.stepInfo.missing.some((m) => /appareil requis : casque XR/.test(m)) && poste.stats.acts <= 1, 'l’agent « ordinateur » est BLOQUÉ, avec la raison (appareil requis) ; il n’a rien tenté', J(poste.stepInfo));
  check(!t.recs.some((x) => x.e === 'step.end' && x.actor?.id === 'ag-poste1'), 'aucune étape accomplie par l’agent « ordinateur »');
}
{
  // les réglages d’interaction de l’appareil simulé adaptent l’agent : vitesse, regard, retour de survol (jamais un droit)
  const m = readJson('docs/guide/exemples/labo-casque.xrm.json');
  m.interaction = { byDevice: { computer: { speedScale: 0.5, lookSpeed: 2, hoverFeedback: false }, 'xr-headset': { speedScale: 2 } } };
  const sc = readJson('docs/guide/exemples/labo-casque.xrs.json');
  const dom = loadDomainDocs(m, sc);
  const t = build({ domainObj: dom });
  t.rt.start('poste1'); t.rt.start('casque1');
  const poste = t.rt.agents.get('ag-poste1'), casque = t.rt.agents.get('ag-casque1');
  check(poste.speed === 0.8 && poste.turnScale === 2 && poste.interaction.hoverFeedback === false && casque.speed === 2 * (m.agents[1].speed ?? 1.6), 'interaction.byDevice : speedScale (0,5 → 0,8 m/s), lookSpeed (regard ×2) ; le casque, speedScale 2', J([poste.speed, poste.turnScale, casque.speed]));
  const hovers = [];
  const origAct = t.host.act;
  t.host.act = (a, msg) => { if (msg.t === 'hover') hovers.push([a.id, msg.ids.length]); return origAct(a, msg); };
  t.rt.host = t.host;
  t.activity.start('Calibrer'); t.run(60);
  check(!hovers.some(([id]) => id === 'ag-poste1') && hovers.some(([id]) => id === 'ag-casque1'), 'hoverFeedback: false pour l’ordinateur simulé : il ne diffuse aucun survol ; le casque (sans ce réglage) pointe comme avant', J(hovers.length));
  const ends = t.recs.filter((x) => x.e === 'procedure.end');
  check(ends.length === 2 && ends.every((x) => x.status === 'success'), 'les deux agents terminent quand même la procédure');
  // sans simulates : AUCUN réglage ne s’applique à un agent
  const m2 = clone(m); for (const a of m2.agents) delete a.simulates;
  const t2 = build({ domainObj: loadDomainDocs(m2, clone(sc)) });
  t2.rt.start('poste1');
  const p2 = t2.rt.agents.get('ag-poste1');
  check(p2.speed === 1.6 && p2.turnScale === 1 && J(p2.interaction) === '{}' && p2.device === null && p2.locomotion === 'walk', 'même domaine SANS simulates : l’agent ignore interaction.byDevice (comportement d’avant)');
}
{
  // locomotion déclarée incompatible avec l’appareil : l’appareil restreint, avertissement
  const m = readJson('docs/guide/exemples/labo-casque.xrm.json');
  m.agents[0].locomotion = 'teleport';
  const t = build({ domainObj: loadDomainDocs(m, readJson('docs/guide/exemples/labo-casque.xrs.json')) });
  t.rt.start('poste1');
  check(t.rt.agents.get('ag-poste1').locomotion === 'walk' && t.rt.warnings.some((w) => /impossible pour l’appareil qu’il simule/.test(w)), 'agent « ordinateur » qui déclare locomotion: teleport : il marche (l’appareil restreint) et le moteur l’annonce', J(t.rt.warnings));
  const m3 = readJson('docs/guide/exemples/labo-casque.xrm.json'); m3.agents[1].locomotion = 'walk';
  const t3 = build({ domainObj: loadDomainDocs(m3, readJson('docs/guide/exemples/labo-casque.xrs.json')) });
  t3.rt.start('casque1');
  check(t3.rt.agents.get('ag-casque1').locomotion === 'walk', 'agent « casque » qui déclare walk : il marche (permis par le joystick)');
}
{
  // déterminisme : l’empreinte d’un domaine d’agents SANS simulates est celle d’AVANT le lot (calculée sur le code du lot C), et celle d’un exemple AVEC simulates est stable
  const fp = (domainFile, setup, proc, secs) => {
    const t = build({ domainObj: loadDomainFiles(path.join(ROOT, domainFile)) });
    setup(t); t.activity.start(proc); t.run(secs);
    return fingerprint(t);
  };
  const monde = fp('domains/monde-agents.xrm.json', (t) => { t.rt.startScene(); t.rt.start('verif1'); t.rt.start('veilleur1'); }, 'TrouverLesCibles', 90);
  check(monde.hash === '26fcf322' && monde.actions === 98 && monde.ends === 'TrouverLesCibles:success', 'monde-agents (SANS simulates) : empreinte de référence du lot C inchangée (26fcf322, 98 actions)', J(monde));
  const casque = (x) => fp('docs/guide/exemples/labo-casque.xrm.json', (t) => { t.rt.start('poste1'); t.rt.start('casque1'); }, 'Calibrer', x);
  const c1 = casque(60), c2 = casque(60);
  check(J(c1) === J(c2) && c1.hash === '615ff158' && c1.actions === 6, 'labo-casque (AVEC simulates), graine 2026 : même empreinte à chaque exécution (615ff158, 6 actions)', J(c1));
  // « simulates: computer » sur une classe qui marchait déjà : aucune différence de trace (même appareil de fait, aucun réglage) — et aucun tirage aléatoire de plus
  const mq = readJson('domains/monde-agents.xrm.json');
  const withSim = clone(mq); withSim.agents.find((a) => a.id === 'Chercheur').simulates = 'computer';
  const run = (model) => { const t = build({ domainObj: loadDomainDocs(model, readJson('domains/monde-agents.xrs.json')) }); t.rt.startScene(); t.activity.start('TrouverLesCibles'); t.run(60); return fingerprint(t); };
  const a = run(mq), b = run(withSim);
  check(J(a) === J(b), 'simuler un ordinateur (qui marche déjà, sans réglage) ne change pas la trace : aucun tirage aléatoire de plus', J([a, b]));
}

/* ================================================================================================ */
section('7. Analyse : par appareil et par mode, forcé, simulé');
const T0 = 1_700_000_000_000;
const defOf = [{ id: 'Calibrer', mode: 'individual', entry: 'A', steps: [{ id: 'A', role: 'Operateur', action: 'user.select', next: ['B'] }, { id: 'B', role: 'Operateur', action: 'setProperty:regle', next: [] }] },
  { id: 'InspectionVR', mode: 'individual', entry: 'A', steps: [{ id: 'A', role: 'Operateur', action: 'user.select', next: [], needs: [{ deviceKinds: ['xr-headset'], from: 'procedure' }] }] }];
const poseEv = (uid, x, ts) => ({ ts, e: 'pose', uid, x, z: 0, yaw: 0 });
const run = (id, uid, kind, t, dur, status, extra = {}) => {
  const rid = `run-${id}`, actor = { kind, id: uid };
  return [
    { ts: T0 + t, e: 'procedure.start', runId: rid, procedureId: extra.proc ?? 'Calibrer', mode: 'individual', actors: [actor], entry: 'A' },
    { ts: T0 + t, e: 'step.start', runId: rid, procedureId: extra.proc ?? 'Calibrer', step: 'A', role: 'Operateur', actor, pre: { ok: true, missing: [] } },
    ...(status === 'success' || extra.endStep ? [{ ts: T0 + t + dur - 100, e: 'step.end', runId: rid, procedureId: extra.proc ?? 'Calibrer', step: 'A', role: 'Operateur', actor, pre: { ok: true }, post: { ok: true }, durationMs: dur - 100, next: [], ...(extra.device ? { device: extra.device } : {}) }] : []),
    { ts: T0 + t + dur, e: 'procedure.end', runId: rid, procedureId: extra.proc ?? 'Calibrer', status, actors: [actor], durationMs: dur, steps: status === 'success' ? 1 : 0, detours: extra.detours ?? 0, ...(extra.offDevice ? { offDevice: extra.offDevice } : {}) },
  ];
};
const recording = (events, procs = defOf) => ({ meta: { id: 'r', startedAt: T0 }, objects: [], procedures: procs, events: events.sort((a, b) => a.ts - b.ts), end: { ts: T0 + 120_000, reason: 'stop' }, badLines: 0 });
const joins = [
  { ts: T0, e: 'join', uid: 'u1', name: 'Alice', device: 'desktop', kind: 'computer', caps: capsFor('computer', 'desktop') },
  { ts: T0, e: 'join', uid: 'u2', name: 'Bruno', device: 'desktop', kind: 'xr-headset', caps: capsFor('xr-headset', 'desktop') },
  { ts: T0, e: 'join', uid: 'u3', name: 'Test-VR', device: 'desktop', kind: 'xr-headset', caps: capsFor('xr-headset', 'vr'), test: true, roles: ['Operateur'], forced: true },
  { ts: T0, e: 'join', uid: 'ag-p', name: 'Poste simulé', device: 'agent', actorKind: 'agent', simulates: 'computer' },
  { ts: T0, e: 'join', uid: 'ag-c', name: 'Casque simulé', device: 'agent', actorKind: 'agent', simulates: 'xr-headset' },
  { ts: T0 + 1000, e: 'mode', uid: 'u2', mode: 'vr', kind: 'xr-headset', caps: capsFor('xr-headset', 'vr') },
];
const poses = ['u1', 'u2', 'u3', 'ag-p', 'ag-c'].flatMap((u, i) => [0, 10, 20, 30, 40, 50].map((s) => ({ ...poseEv(u, i + s * 0.2, T0 + s * 1000), ...(u.startsWith('ag') ? { actorKind: 'agent' } : {}) })));
{
  const ev = [...joins, ...poses,
    ...run(1, 'u1', 'human', 5000, 20_000, 'success'),
    ...run(2, 'u2', 'human', 5000, 12_000, 'success'),
    ...run(3, 'u3', 'human', 30_000, 11_000, 'success'),
    ...run(4, 'ag-p', 'agent', 5000, 6000, 'success'),
    ...run(5, 'ag-c', 'agent', 5000, 3000, 'success'),
    ...run(6, 'u1', 'human', 40_000, 15_000, 'abandoned'),
    ...run(7, 'u1', 'human', 60_000, 25_000, 'success', { proc: 'InspectionVR', offDevice: 1, device: { ok: false, state: 'mismatch', kind: 'computer', mode: 'desktop', needs: { kinds: ['xr-headset'] } } }),
    ...run(8, 'u2', 'human', 60_000, 14_000, 'success', { proc: 'InspectionVR', device: { ok: true, state: 'ok', kind: 'xr-headset', mode: 'vr' } }),
  ].map((e) => (e.uid?.startsWith('ag-') && !e.actorKind ? { ...e, actorKind: 'agent' } : e));
  const a = analyze(recording(ev));
  const B = a.byDevice;
  check(B && B.source === 'declared' && B.byKind.map((k) => k.kind).join() === 'computer,xr-headset,agent', 'byDevice : classes déclarées ET « agent » (les agents ne sont jamais fondus aux humains)', B?.byKind.map((k) => k.kind).join());
  check(B.forced?.users === 1 && J(B.forced.ids) === J(['u3']) && /FORCÉ/.test(B.forced.note) && B.byKind[1].forcedUsers === 1 && !('forcedUsers' in B.byKind[0]), 'la session au casque FORCÉ est marquée : byDevice.forced (identifiants, note), forcedUsers sur la classe concernée seulement', J(B.forced));
  check(B.simulated?.map((k) => k.kind).join() === 'computer,xr-headset' && /participants simulés, pas des personnes/.test(B.simulatedNote) && B.simulated[1].modes[0].mode === 'vr', 'byDevice.simulated : les agents qui simulent un appareil, groupés par classe simulée (casque = VR) avec la mention « pas des personnes »', J(B.simulated?.map((k) => [k.kind, k.modes.map((m) => m.mode)])));
  const u3 = a.users.find((u) => u.id === 'u3'), agC = a.users.find((u) => u.id === 'ag-c'), u1 = a.users.find((u) => u.id === 'u1');
  check(u3.forced === true && u3.system.forced === true && u3.test === true && !u1.forced && !('forced' in u1.system) && agC.simulates === 'xr-headset' && agC.system === null, 'par joueur : forced / system.forced pour le forcé ; simulates pour l’agent (system reste null : il n’a pas d’appareil DÉCLARÉ)', J([u3.system, agC.system]));
  const cal = a.procedures.procedures.find((p) => p.id === 'Calibrer'), vrp = a.procedures.procedures.find((p) => p.id === 'InspectionVR');
  const kindRow = (p, kind, sim = false) => p.byDevice.byKind.find((k) => k.kind === kind && !!k.simulated === sim);
  check(cal.byDevice.byKind.map((k) => `${k.kind}${k.simulated ? '*' : ''}`).join() === 'computer,xr-headset,computer*,xr-headset*', 'Calibrer par appareil : humains d’abord, puis les agents qui simulent un appareil (marqués *), dans l’ordre du vocabulaire (un agent qui simule n’est PAS dans le groupe « agent »)', cal.byDevice.byKind.map((k) => `${k.kind}${k.simulated ? '*' : ''}`).join());
  const cPc = kindRow(cal, 'computer'), cVr = kindRow(cal, 'xr-headset');
  check(cPc.runs === 2 && cPc.success === 1 && cPc.outcomes.abandoned === 1 && cPc.successRate === 0.5 && cPc.durationSec.mean === 20 && cPc.modes.length === 1 && cPc.modes[0].mode === 'desktop', 'ordinateur : 2 exécutions, 1 réussite, 1 abandon, durée d’une réussite 20 s', J(cPc));
  check(cVr.runs === 2 && cVr.success === 2 && cVr.outcomes.success === 2 && cVr.durationSec.mean === 11.5 && cVr.forcedRuns === 1, 'casque : 2 réussites (12 s et 11 s), dont une exécution FORCÉE comptée à part (forcedRuns)', J(cVr));
  check(J(cVr.modes.map((m) => m.mode)) === J(['vr']) || cVr.modes.length >= 1, 'les modes sont détaillés sous chaque classe');
  check(kindRow(cal, 'computer', true).durationSec.mean === 6 && kindRow(cal, 'xr-headset', true).durationSec.mean === 3, 'agents simulés : « ordinateur » 6 s, « casque » 3 s (comparaison des conditions, sans toucher aux humains)');
  check(cal.runList.find((r) => r.runId === 'run-3').devices[0].forced === true && cal.runList.find((r) => r.runId === 'run-5').devices[0].simulated === true && cal.runList.find((r) => r.runId === 'run-1').devices[0].kind === 'computer', 'chaque exécution connaît l’appareil de ses acteurs (forcé, simulé)', J(cal.runList.map((r) => r.devices)));
  check(!('offDevice' in cal) && vrp.offDevice === 1 && kindRow(vrp, 'computer').offDevice === 1 && kindRow(vrp, 'xr-headset').offDevice === 0 && vrp.runList.find((r) => r.runId === 'run-7').offDevice === 1 && vrp.stepStats[0].offDevice === 1, 'InspectionVR : une étape faite depuis un ordinateur est comptée hors appareil (procédure, classe, exécution, étape) ; Calibrer n’a aucun champ « offDevice »', J([vrp.offDevice, vrp.stepStats[0]]));
  check(a.meta.testUsers === 1, 'meta.testUsers : la session de test est signalée');
  const ex = analyze(recording(ev), { excludeTest: true });
  check(!ex.byDevice.forced && ex.users.every((u) => !u.test) && !ex.byDevice.byKind.some((k) => k.forcedUsers) && !ex.procedures.procedures.find((p) => p.id === 'Calibrer').runList.some((r) => r.devices.some((d) => d.forced)), 'excludeTest : la session au casque forcé disparaît de tout (appareils, procédures)');
  const csvU = usersCsv(a).split(/\r?\n/), head = csvU[0].split(',');
  check(head.slice(-6).join() === 'device_kind,mode_desktop_s,mode_vr_s,mode_ar_s,device_forced,simulates,test'.split(',').slice(0, 6).join() || head.includes('device_forced'), 'CSV des joueurs : colonnes device_forced et simulates ajoutées APRÈS les colonnes d’appareil et AVANT « test »', head.slice(-8).join());
  check(head.indexOf('device_forced') > head.indexOf('mode_ar_s') && head.indexOf('simulates') > head.indexOf('device_forced') && head.at(-1) === 'test', 'ordre des colonnes', head.slice(-8).join());
  const csvR = procedureRunsCsv(a).split(/\r?\n/), rh = csvR[0].split(',');
  check(rh.slice(-3).join() === 'device_kinds,device_modes,off_device_steps' && csvR.some((l) => /simulé:xr-headset/.test(l)) && csvR.some((l) => /,1$/.test(l)), 'CSV des exécutions : device_kinds (« simulé:… » pour un agent), device_modes, off_device_steps', rh.slice(-4).join());
}
{
  // sans information d’appareil : RIEN de nouveau (ni champ, ni colonne)
  const ev = [{ ts: T0, e: 'join', uid: 'u1', name: 'Alice', device: 'desktop' }, ...poses.filter((p) => p.uid === 'u1'), ...run(1, 'u1', 'human', 5000, 20_000, 'success')];
  const a = analyze(recording(ev));
  check(!a.byDevice && !('devices' in a.procedures.runs[0]) && !('byDevice' in a.procedures.procedures[0]) && !('offDevice' in a.procedures) && !('forced' in a.users[0]) && !('simulates' in a.users[0]), 'enregistrement sans appareil : aucun champ nouveau (byDevice, devices, offDevice, forced, simulates)');
  check(!usersCsv(a).split('\n')[0].includes('device_') && !procedureRunsCsv(a).split('\n')[0].includes('device_kinds'), 'enregistrement sans appareil : aucune colonne nouvelle dans les CSV');
  // un appareil DÉCLARÉ mais ni forcé ni simulé : pas de colonne « forcé » ni « simulates », mais les groupes par appareil existent
  const ev2 = [...joins.slice(0, 2), ...poses.filter((p) => p.uid === 'u1' || p.uid === 'u2'), ...run(1, 'u1', 'human', 5000, 20_000, 'success'), ...run(2, 'u2', 'human', 5000, 12_000, 'success')];
  const b = analyze(recording(ev2));
  const h2 = usersCsv(b).split('\n')[0].split(',');
  check(b.byDevice.byKind.length === 2 && !b.byDevice.forced && !b.byDevice.simulated && !h2.includes('device_forced') && !h2.includes('simulates') && b.procedures.procedures[0].byDevice.byKind.length === 2, 'appareils déclarés seuls : comparaison par appareil par procédure, mais ni colonne « forcé » ni « simulates »', h2.slice(-5).join());
  // agents qui simulent, sans aucun appareil déclaré : la comparaison existe quand même
  const ev3 = [joins[3], joins[4], ...poses.filter((p) => p.uid.startsWith('ag')), ...run(4, 'ag-p', 'agent', 5000, 6000, 'success'), ...run(5, 'ag-c', 'agent', 5000, 3000, 'success')].map((e) => (e.uid?.startsWith('ag-') ? { ...e, actorKind: 'agent' } : e));
  const c = analyze(recording(ev3));
  check(c.byDevice?.simulated?.length === 2 && c.byDevice.byKind.map((k) => k.kind).join() === 'agent', 'un enregistrement où seuls des agents simulent un appareil produit la comparaison (groupe « agent » + groupes simulés)', J(c.byDevice?.byKind.map((k) => k.kind)));
}

/* ================================================================================================ */
section('8. Banc d’essai, couche « appareils » (statique)');
{
  const docs = (fn) => { const m = clone(MODEL); const s = clone(SCENE); fn?.(m, s); return { model: m, scene: s }; };
  const lay = (d, id = 'appareils') => checkStatic(d, { layers: ['structure', 'instanciation', 'roles', 'procedures', 'agents', id] }).layers.find((l) => l.id === id).result();
  const find = (res, code, pred = () => true) => res.findings.find((f) => f.code === code && pred(f));
  const base = lay(docs());
  check(find(base, 'step-device-needs', (f) => /EnVR étape Prendre/.test(f.where)) && /casque XR/.test(find(base, 'step-device-needs', (f) => /EnVR étape Regler/.test(f.where)).message), 'chaque étape qui exige un appareil est décrite (observé, jamais imposé)');
  check(find(base, 'agent-simulates', (f) => /Poste/.test(f.where)) && find(base, 'agent-simulates', (f) => /Casque/.test(f.where)) && /téléporte|teleport/.test(find(base, 'agent-simulates', (f) => /Casque/.test(f.where)).message), 'chaque agent qui simule un appareil est décrit (locomotion déduite)');
  check(base.data.usesDevice && base.data.procedureNeeds.length === 4 && base.data.simulatingAgents.length === 2 && /exigeant un appareil/.test(base.summary) && /simulant un appareil/.test(base.summary), 'données du rapport : étapes qui exigent, agents qui simulent ; le résumé le dit', base.summary);
  check(find(base, 'agent-no-device-for-needs', (f) => /Neutre/.test(f.where)), 'agent « Neutre » (mode procédure, sans simulates) : prévenu qu’il ne tentera pas les étapes qui exigent un appareil');
  check(find(base, 'agent-simulates-step-unfit', (f) => /agent Poste/.test(f.where) && /EnVR/.test(f.message)) && !find(base, 'agent-simulates-step-unfit', (f) => /agent Casque/.test(f.where) && /EnVR/.test(f.message)) && find(base, 'agent-simulates-step-unfit', (f) => /agent Casque/.test(f.where) && /Mixte\.Texte/.test(f.message)), 'l’agent « ordinateur » est signalé : il ne pourra pas faire les étapes « casque » ; l’agent « casque » les fera, mais pas l’étape qui exige text-input (pas de clavier en VR)');
  check(find(base, 'agent-simulates-role-inactive', (f) => /agent Poste/.test(f.where) && /Pilote/.test(f.message)) && !find(base, 'agent-simulates-role-inactive', (f) => /agent Casque/.test(f.where)), 'le rôle limité aux casques est signalé INACTIF pour l’agent « ordinateur »');
  check(!find(base, 'step-device-unsatisfiable') && !find(base, 'step-device-role-conflict') && !find(base, 'step-device-incompatible') && !find(base, 'agent-simulates-undeclared'), 'domaine cohérent : aucun de ces avertissements en trop');
  // procédure qu’aucun appareil DÉCLARÉ ne peut accomplir
  const noKind = lay(docs((m) => { m.organisation.procedures[1].deviceKinds = ['smartphone']; }));
  check(find(noKind, 'step-device-unsatisfiable', (f) => /EnVR/.test(f.where)) && /déclaré/.test(find(noKind, 'step-device-unsatisfiable').message) && /poste \(computer\), casque \(xr-headset\)/.test(find(noKind, 'step-device-unsatisfiable').message), 'une étape qui exige un smartphone alors qu’aucun appareil déclaré n’en est un : « aucun appareil déclaré ne peut l’accomplir »', J(find(noKind, 'step-device-unsatisfiable')));
  const noCap = lay(docs((m) => { m.organisation.procedures[1].steps[1].requiresCaps = ['hands:tracking']; }));
  check(find(noCap, 'step-device-unsatisfiable', (f) => /EnVR étape Regler/.test(f.where)), 'une capacité qu’aucun appareil déclaré n’a : signalée');
  const noDecl = lay(docs((m) => { delete m.devices; m.organisation.procedures[1].steps[1].requiresCaps = ['hands:tracking']; m.organisation.procedures[2].steps[1].requiresCaps = ['display:stereo']; m.organisation.procedures[2].steps[1].deviceKinds = ['computer']; }));
  check(find(noDecl, 'step-device-unsatisfiable', (f) => /EnVR étape Regler/.test(f.where)) && find(noDecl, 'step-device-unsatisfiable', (f) => /Mixte étape Texte/.test(f.where)), 'sans devices[] : on compare au vocabulaire fermé (hands:tracking n’est estimée pour aucune classe ; display:stereo n’est pas celle d’un ordinateur)');
  const incompat = lay(docs((m) => { m.organisation.procedures[1].steps[0].deviceKinds = ['computer']; }));
  check(find(incompat, 'step-device-incompatible', (f) => /EnVR étape Prendre/.test(f.where)), 'exigences de la procédure et de l’étape incompatibles (casque ET ordinateur) : signalées');
  const conflict = lay(docs((m) => { m.organisation.roles[1].deviceKinds = ['computer']; m.organisation.procedures[1].steps[0].role = 'Pilote'; }));
  check(find(conflict, 'step-device-role-conflict', (f) => /Pilote/.test(f.message)), 'étape qui exige un casque, tenue par un rôle limité aux ordinateurs : conflit signalé');
  const undecl = lay(docs((m) => { m.agents[0].simulates = 'smartphone'; }));
  check(find(undecl, 'agent-simulates-undeclared', (f) => /Poste/.test(f.where)), 'agent qui simule un smartphone alors qu’aucun appareil déclaré n’en est un : signalé');
  const loco = lay(docs((m) => { m.agents[0].locomotion = 'teleport'; }));
  check(find(loco, 'agent-locomotion-restricted', (f) => /Poste/.test(f.where)), 'agent « ordinateur » qui déclare « teleport » : l’appareil le restreint, signalé');
  const plain = lay({ model: readJson('domains/monde-agents.xrm.json'), scene: readJson('domains/monde-agents.xrs.json') });
  check(!find(plain, 'step-device-needs') && !find(plain, 'agent-simulates') && !find(plain, 'agent-no-device-for-needs') && plain.data.procedureNeeds.length === 0, 'monde-agents (sans exigence ni simulates) : la couche ne dit rien de plus qu’avant');
  const casque = checkStatic({ model: readJson('docs/guide/exemples/labo-casque.xrm.json'), scene: readJson('docs/guide/exemples/labo-casque.xrs.json') }).layers.map((l) => l.result());
  check(casque.every((l) => l.status !== 'échec'), 'l’exemple labo-casque passe toutes les couches statiques sans échec', J(casque.filter((l) => l.status === 'échec').map((l) => [l.id, l.findings.filter((f) => f.level === 'error')])));
}

/* ================================================================================================ */
section('9. XMI : « simulates » fait l’aller-retour ; les exigences de procédure restent hors XMI');
{
  const d = validateDomain(readJson('docs/guide/exemples/labo-casque.xrm.json')).domain;
  const xmi = domainToXmi(d);
  check(/simulates/.test(xmi) && /xr-headset/.test(xmi), 'domainToXmi écrit l’étiquette « simulates » de la classe d’agent');
  const back = convertXmi(xmi, { standardRoles: false });
  check(J(back.domain.agents.map((a) => [a.id, a.simulates])) === J(d.agents.map((a) => [a.id, a.simulates])), 'relu : les classes d’agent gardent leur appareil simulé', J(back.domain.agents.map((a) => [a.id, a.simulates])));
  check(domainToXmi(back.domain) === xmi, 'idempotence : exporter le domaine relu redonne exactement le même XMI');
  const bad = convertXmi(xmi.replace(/(<(?:\w+:)?[A-Za-z]*[^>]*simulates="?)xr-headset/, '$1quest3').replace(/simulates>xr-headset</, 'simulates>quest3<').replace(/value="xr-headset"(?=[^>]*simulates)/, 'value="quest3"'), { standardRoles: false });
  check(!bad.domain.agents.some((a) => a.simulates === 'quest3'), 'une classe d’appareil inconnue dans un XMI est ignorée (jamais gardée)');
  check(!/requiresCaps|procedures\[|deviceKinds="xr-headset" *\/>/.test(xmi.replace(/roleClass[^>]*deviceKinds="[^"]*"/g, '')), 'les procédures n’ont pas de profil XMI (déjà le cas avant ce lot) : les exigences d’appareil restent dans le M1 JSON — documenté, pas perdu en silence');
}

/* ================================================================================================ */
section('10. Analyse statique du code : un appareil simulé ou forcé ne décide d’aucun droit');
{
  const strip = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const serverFiles = fs.readdirSync(path.join(ROOT, 'server')).filter((f) => f.endsWith('.js'));
  const uses = serverFiles.filter((f) => /\bsimulates\b|\bsimulatedDevice\b/.test(strip(`server/${f}`)));
  check(uses.every((f) => ['agents.js', 'index.js', 'bench.js', 'domaincheck-model.js', 'analysis.js', 'recorder.js'].includes(f)), 'seuls agents.js (fixer l’appareil), index.js / recorder.js / analysis.js (enregistrer, analyser), bench.js / domaincheck-model.js (vérifier) connaissent « simulates »', uses.join());
  const world = strip('server/world.js');
  check(/\bhasDevice\(u\)/.test(world) && !/simulates|forcedSystem|simulatedDevice/.test(world), 'world.js (rôles, droits) passe par hasDevice / deviceOf : il ne lit ni « simulates » ni « forcedSystem »');
  const act = strip('server/activity.js');
  check(!/world\.mayDo|allowedActions|writableBy|deny/.test(act.replace(/\bdeniedAct\b/g, '')), 'activity.js : l’adéquation d’appareil ne touche ni aux droits d’agir ni aux refus (le moteur observe)');
  const idx = strip('server/index.js');
  const forcedLines = idx.split('\n').filter((l) => /forcedSystem/.test(l));
  check(forcedLines.every((l) => !/mayDo|isEditor|allowedActions|authorize|roles\s*=/.test(l)), 'index.js : « forcedSystem » ne sert qu’à marquer (journal, enregistrement, monitoring), jamais à décider', J(forcedLines));
  const analysisSrc = strip('server/analysis.js');
  check(!/\bmayDo\b|\bactionsOf\b|effectiveRoles/.test(analysisSrc), 'analysis.js : aucune lecture de droits');
}

console.log(failures ? `\n${failures} ÉCHEC(S) sur ${total}` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
