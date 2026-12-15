// Test du LOT C (étape 3 du stéréotype « utilisateur-système ») : l'INTERACTION s'adapte à l'appareil DÉCLARÉ. Sans réseau ni serveur.
//   1. M1 : `interaction.byDevice` (liste blanche de réglages, valeurs bornées) : validation à erreurs précises, normalisation, rien d'ajouté sans le champ ;
//   2. résolution : classe du vocabulaire, classes d'appareil de `devices[]` (capacités déclarées), héritage `extends`, spécificité, appareil absent / piégé ;
//   3. `Property.editableOn` : validation, règle par défaut IDENTIQUE à l'ancienne règle codée en dur (équivalence), exigence de capacités, échec fermé ;
//   4. serveur (World / Domain) : `setParam` refusé « forbidden / capability » si l'appareil déclaré n'a pas la capacité ; JAMAIS de droit en plus (rôle, propriétaire d'abord) ;
//   5. aide selon la classe ET le mode (help.js) ; équivalence avec l'aide d'avant ;
//   6. XMI : aller-retour de `editableOn` et de `interaction.byDevice` ;
//   7. banc d'essai statique : réglages inconnus, propriétés qu'aucun appareil déclaré ne peut modifier ;
//   8. exemple versionné docs/guide/exemples/labo-interaction ;
//   9. analyse statique : le client lit les réglages BORNÉS (jamais le réseau tel quel) ; aucun droit ne dépend des réglages.
// Usage : node test/interaction-device.test.mjs  (ou npm run test:interaction)
import {
  validateDomain, validateScene, interactionFor, hasDeviceInteraction, sanitizeInteraction, withInteractionDefaults, checkInteractionSetting, interactionDefaults,
  INTERACTION_SETTINGS, INTERACTION_KEYS_BY_DEVICE, editableOnDevice, missingCaps, EDITABLE_TYPES, READONLY_BY_DEFAULT, describeClass, resolveClass, mayDo, actionsOf, DEVICE_CAPS,
} from '../public/js/metamodel.js';
import { KINDS, capsFor, normalizeSystem, deviceOf } from '../public/js/system.js';
import { helpFor } from '../public/js/help.js';
import { World } from '../server/world.js';
import { loadDomainDocs } from '../server/domain.js';
import { convertXmi, domainToXmi } from '../tools/xmi-lib.mjs';
import { checkStatic } from '../server/domaincheck.js';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const C = (v) => JSON.stringify(canon(v));   // JSON canonique : l'ordre des clés ne compte pas
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');

/* ---------------------------------------------------------------- un domaine d'essai */
const base = () => ({
  format: 'xr-vem-domain', version: 1, id: 'essai', name: 'Essai',
  devices: [
    { id: 'poste', kind: 'computer', capabilities: ['pointer:mouse', 'text-input', 'display:2d'] },
    { id: 'casque', kind: 'xr-headset', capabilities: ['pointer:ray6dof', 'locomotion:teleport', 'hands:controllers'] },
    { id: 'mains', extends: 'casque', capabilities: ['hands:tracking'] },
    { id: 'tel', kind: 'smartphone', capabilities: ['pointer:touch', 'display:2d'] },
  ],
  interaction: { byDevice: {
    smartphone: { tooltipScale: 1.6, hoverFeedback: false, morph: false, panelScale: 1.4, lookSpeed: 1.5 },
    'xr-headset': { tooltipScale: 1.2, panelHeight: 1, speedScale: 0.8, help: false },
    mains: { tooltipScale: 2, pointing: 'ray' },
  } },
  organisation: { roles: [
    { id: 'Participant', actorKind: 'any', allowedActions: ['select', 'deselect', 'hover', 'setParam'] },
    { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }, { id: 'Moniteur', actorKind: 'human' },
  ], procedures: [] },
  classes: [{ id: 'Chose', properties: [
    { name: 'n', type: 'int', range: [0, 9], default: 0, writableBy: ['Participant'] },
    { name: 'note', type: 'string', default: '', writableBy: ['Participant'], editableOn: ['text-input'] },
    { name: 'libre', type: 'string', default: '', writableBy: ['Participant'] },
    { name: 'secret', type: 'string', default: '', writableBy: ['Admin'], editableOn: ['text-input'] },
    { name: 'fin', type: 'float', range: [0, 1], default: 0, writableBy: ['Participant'], editableOn: ['pointer:mouse', 'display:2d'] },
  ] }],
});
const check1 = (mut) => { const d = base(); mut(d); return validateDomain(d); };
const hasErr = (r, p, rx) => r.errors.some((e) => e.path === p && rx.test(e.msg));
const hasWarn = (r, p, rx) => r.warnings.some((e) => e.path === p && rx.test(e.msg));

/* ================================================================================================ 1 */
section('1. M1 : interaction.byDevice (liste blanche, valeurs bornées)');
const ok = validateDomain(base());
{
  check(ok.ok && ok.errors.length === 0, 'le domaine d’essai est valide', J(ok.errors));
  check(J(INTERACTION_KEYS_BY_DEVICE) === J(['tooltipScale', 'hoverFeedback', 'morph', 'pointing', 'panelScale', 'panelHeight', 'help', 'lookSpeed', 'speedScale']), 'la liste blanche : 9 réglages', J(INTERACTION_KEYS_BY_DEVICE));
  check(Object.values(INTERACTION_SETTINGS).every((s) => ['bool', 'number', 'enum'].includes(s.type) && (s.type !== 'number' || (s.min < s.max))) && Object.isFrozen(INTERACTION_SETTINGS), 'chaque réglage a un type fermé (booléen, nombre borné, énuméré) ; la table est gelée');
  check(hasDeviceInteraction(ok.domain) && !hasDeviceInteraction({}) && !hasDeviceInteraction(null) && !hasDeviceInteraction({ interaction: { byDevice: {} } }), 'hasDeviceInteraction');
  const again = validateDomain(ok.domain);
  check(again.ok && J(again.domain) === J(ok.domain), 'idempotent : un domaine normalisé se relit à l’identique');
  const plain = base(); delete plain.interaction;
  const rp = validateDomain(plain);
  check(rp.ok && !('interaction' in rp.domain), 'sans `interaction`, le domaine normalisé n’a pas cette clé (comportement d’avant)');
  const empty = validateDomain({ ...plain, interaction: {} });
  check(empty.ok && J(empty.domain.interaction) === '{}', '`interaction: {}` est valide et reste vide');
  // erreurs précises : chemin JSON + cause
  const e1 = check1((d) => { d.interaction.byDevice.smartphone.tooltipScale = 9; });
  check(!e1.ok && hasErr(e1, 'interaction.byDevice.smartphone.tooltipScale', /entre 0\.5 et 3 attendu \(reçu : 9\)/), 'valeur hors bornes : erreur au chemin du réglage, bornes et valeur reçue dites', J(e1.errors));
  const e2 = check1((d) => { d.interaction.byDevice.smartphone.morph = 'oui'; });
  check(hasErr(e2, 'interaction.byDevice.smartphone.morph', /vrai ou faux attendu/), 'mauvais type (booléen attendu)', J(e2.errors));
  const e3 = check1((d) => { d.interaction.byDevice.smartphone.pointing = 'laser'; });
  check(hasErr(e3, 'interaction.byDevice.smartphone.pointing', /valeur parmi cursor, ray attendue/), 'énuméré hors liste', J(e3.errors));
  const e4 = check1((d) => { d.interaction.byDevice.smartphone.lookSpeed = Number.NaN; d.interaction.byDevice.smartphone.panelScale = '2'; });
  check(hasErr(e4, 'interaction.byDevice.smartphone.panelScale', /nombre attendu/), 'un nombre écrit en texte est refusé', J(e4.errors));
  const e5 = check1((d) => { d.interaction.byDevice.telephone = { help: true }; });
  check(hasErr(e5, 'interaction.byDevice.telephone', /classe d'appareil inconnue.*computer, smartphone, tablet, xr-headset, other, ou un identifiant de devices\[\] : poste, casque, mains, tel/), 'clé inconnue : les classes admises ET les identifiants de devices[] sont listés', J(e5.errors));
  const e6 = check1((d) => { d.interaction.byDevice.smartphone.couleur = 'rouge'; });
  check(e6.ok && hasWarn(e6, 'interaction.byDevice.smartphone.couleur', /réglage inconnu \(ignoré/) && !('couleur' in e6.domain.interaction.byDevice.smartphone), 'réglage inconnu : avertissement, ignoré (jamais gardé)', J(e6.warnings));
  const e7 = check1((d) => { d.interaction.byDevice = []; });
  check(hasErr(e7, 'interaction.byDevice', /objet/), 'byDevice doit être un objet', J(e7.errors));
  const e8 = check1((d) => { d.interaction = 'smartphone'; });
  check(hasErr(e8, 'interaction', /objet/), '`interaction` doit être un objet', J(e8.errors));
  const e9 = check1((d) => { d.interaction.byDevice.smartphone = [1]; });
  check(hasErr(e9, 'interaction.byDevice.smartphone', /objet de réglages/), 'une entrée doit être un objet', J(e9.errors));
  const e10 = check1((d) => { d.interaction.extra = 1; });
  check(e10.ok && hasWarn(e10, 'interaction.extra', /clé inconnue/), 'clé inconnue sous `interaction` : avertissement');
  const e11 = check1((d) => { d.devices.push({ id: 'smartphone', kind: 'computer' }); d.interaction.byDevice.smartphone = { help: true }; });
  check(hasErr(e11, 'interaction.byDevice.smartphone', /ambigu/), 'un identifiant de devices[] qui prend le nom d’une autre classe du vocabulaire est ambigu : refusé', J(e11.errors));
  const e12 = check1((d) => { d.interaction.byDevice['x y'] = {}; });
  check(!e12.ok && e12.errors.some((e) => /^interaction\.byDevice\["x y"\]/.test(e.path)), 'une clé à caractères étranges est refusée, son chemin est cité entre guillemets', J(e12.errors));
  const hostile = JSON.parse('{"__proto__":{"polluted":1},"smartphone":{"__proto__":{"morph":false},"tooltipScale":1.2}}');
  const e13 = check1((d) => { d.interaction.byDevice = hostile; });
  check(!e13.ok && ({}).polluted === undefined, 'clé « __proto__ » dans byDevice : refusée, aucune pollution de prototype', J(e13.errors));
  const e14 = check1((d) => { for (let i = 0; i < 60; i++) d.interaction.byDevice[`k${i}`] = {}; });
  check(hasErr(e14, 'interaction.byDevice', /trop d'entrées/), 'trop d’entrées : refusé');
  check(checkInteractionSetting('tooltipScale', 3).ok && !checkInteractionSetting('tooltipScale', 3.01).ok && !checkInteractionSetting('tooltipScale', 0.49).ok && !checkInteractionSetting('tooltipScale', Infinity).ok && !checkInteractionSetting('tooltipScale', 1e999).ok, 'bornes inclusives ; Infinity et 1e999 refusés');
  check(!checkInteractionSetting('constructor', 1).ok && !checkInteractionSetting('__proto__', 1).ok && !checkInteractionSetting('toString', 1).ok, 'les noms du prototype ne sont pas des réglages');
}

/* ================================================================================================ 2 */
section('2. Résolution : classe du vocabulaire, devices[] par capacités, héritage extends');
{
  const dom = ok.domain;
  const sys = (kind, caps) => ({ kind, caps: caps ?? capsFor(kind, 'desktop') });
  check(C(interactionFor(dom, sys('smartphone'))) === C({ tooltipScale: 1.6, hoverFeedback: false, morph: false, panelScale: 1.4, lookSpeed: 1.5 }), 'smartphone : l’entrée de sa classe du vocabulaire', J(interactionFor(dom, sys('smartphone'))));
  check(J(interactionFor(dom, sys('computer'))) === '{}', 'ordinateur : aucune entrée → {} (comportement d’avant)');
  check(J(interactionFor(dom, sys('tablet'))) === '{}' && J(interactionFor(dom, sys('other'))) === '{}', 'tablette, autre : rien');
  check(C(interactionFor(dom, sys('xr-headset', ['pointer:ray6dof']))) === C({ tooltipScale: 1.2, panelHeight: 1, speedScale: 0.8, help: false }), 'casque : l’entrée de la classe xr-headset', J(interactionFor(dom, sys('xr-headset', ['pointer:ray6dof']))));
  const hm = interactionFor(dom, sys('xr-headset', ['pointer:ray6dof', 'locomotion:teleport', 'hands:controllers', 'hands:tracking']));
  check(C(hm) === C({ tooltipScale: 2, panelHeight: 1, speedScale: 0.8, help: false, pointing: 'ray' }), 'casque avec suivi des mains : « mains » (qui étend « casque ») redéfinit tooltipScale et ajoute pointing ; le reste vient de la classe', J(hm));
  const hm2 = interactionFor(dom, sys('xr-headset', ['hands:tracking']));
  check(C(hm2) === C(interactionFor(dom, sys('xr-headset', ['pointer:ray6dof']))), 'capacités déclarées insuffisantes pour « mains » (il lui faut aussi celles de « casque ») : seule la classe du vocabulaire s’applique', J(hm2));
  // héritage : une entrée sur le parent s'applique à l'enfant
  const d2 = check1((d) => { d.interaction.byDevice = { casque: { speedScale: 1.5, help: false }, mains: { help: true } }; }).domain;
  const inh = interactionFor(d2, sys('xr-headset', ['pointer:ray6dof', 'locomotion:teleport', 'hands:controllers', 'hands:tracking']));
  check(C(inh) === C({ speedScale: 1.5, help: true }), 'héritage : « mains » hérite de « casque » et redéfinit help', J(inh));
  const inhParent = interactionFor(d2, sys('xr-headset', ['pointer:ray6dof', 'locomotion:teleport', 'hands:controllers']));
  check(C(inhParent) === C({ speedScale: 1.5, help: false }), 'sans hands:tracking, seul le parent s’applique', J(inhParent));
  check(J(interactionFor(d2, sys('xr-headset', []))) === '{}', 'un casque qui ne déclare AUCUNE capacité ne correspond à aucune classe d’appareil : {}');
  // la classe du vocabulaire passe avant les classes d'appareil (la plus précise l'emporte)
  const d3 = check1((d) => { d.interaction.byDevice = { 'xr-headset': { tooltipScale: 1.1, help: false }, casque: { tooltipScale: 1.9 } }; }).domain;
  check(C(interactionFor(d3, sys('xr-headset', ['pointer:ray6dof', 'locomotion:teleport', 'hands:controllers']))) === C({ tooltipScale: 1.9, help: false }), 'la classe d’appareil (plus précise) l’emporte, réglage par réglage, sur la classe du vocabulaire');
  // appareil absent ou piégé
  check(J(interactionFor(dom, null)) === '{}' && J(interactionFor(dom, undefined)) === '{}' && J(interactionFor(dom, 'smartphone')) === '{}' && J(interactionFor(dom, { kind: 42 })) === '{}', 'appareil non déclaré / mal formé : {} (échec sûr : le comportement d’avant)');
  check(J(interactionFor(dom, { kind: 'smartphone', caps: 'pointer:touch' })) === J(interactionFor(dom, sys('smartphone'))), 'caps qui n’est pas une liste : traité comme aucune capacité (la classe du vocabulaire s’applique quand même)');
  check(J(interactionFor({}, sys('smartphone'))) === '{}' && J(interactionFor(null, sys('smartphone'))) === '{}', 'domaine sans byDevice : {}');
  const decl = normalizeSystem(JSON.parse('{"kind":"smartphone","caps":["pointer:touch"],"__proto__":{"kind":"computer"},"interaction":{"tooltipScale":99}}'));
  check(J(interactionFor(dom, decl)) === J(interactionFor(dom, sys('smartphone'))), 'une déclaration piégée (clé interaction, __proto__) ne change rien : seuls kind et caps sont lus (normalizeSystem)');
  // pureté
  const before = J(dom); interactionFor(dom, sys('smartphone')); interactionFor(dom, sys('xr-headset', ['pointer:ray6dof']));
  check(J(dom) === before, 'interactionFor ne modifie pas le domaine');
  const r1 = interactionFor(dom, sys('smartphone')); r1.tooltipScale = 99;
  check(interactionFor(dom, sys('smartphone')).tooltipScale === 1.6, 'le résultat est un objet neuf : le modifier ne change pas le domaine');
  // aucun résultat ne sort de la liste blanche, quelles que soient les valeurs
  let allOk = true;
  for (const k of KINDS) for (const caps of [[], capsFor(k, 'desktop'), capsFor(k, 'vr'), DEVICE_CAPS]) { const r = interactionFor(dom, { kind: k, caps }); for (const [key, v] of Object.entries(r)) if (!INTERACTION_KEYS_BY_DEVICE.includes(key) || !checkInteractionSetting(key, v).ok) allOk = false; }
  check(allOk, 'sur toutes les classes × capacités : seulement des réglages de la liste blanche, aux valeurs valides');
  // sanitizeInteraction : ce que le client relit du réseau
  const s1 = sanitizeInteraction({ tooltipScale: 1.5, morph: false, evil: 'x', pointing: 'laser', lookSpeed: '2', help: 1, speedScale: 1e9, panelHeight: null });
  check(C(s1) === C({ tooltipScale: 1.5, morph: false }), 'sanitizeInteraction : valeurs invalides, hors bornes et clés inconnues ignorées', J(s1));
  check(J(sanitizeInteraction(null)) === '{}' && J(sanitizeInteraction([1])) === '{}' && J(sanitizeInteraction('x')) === '{}' && J(sanitizeInteraction(JSON.parse('{"__proto__":{"morph":false}}'))) === '{}', 'sanitizeInteraction : non-objet, tableau, __proto__ → {}');
  const full = withInteractionDefaults(null);
  check(J(full) === J(interactionDefaults()) && full.tooltipScale === 1 && full.hoverFeedback === true && full.morph === true && full.pointing === 'cursor' && full.panelScale === 1 && full.panelHeight === null && full.help === true && full.lookSpeed === 1 && full.speedScale === 1, 'les valeurs par défaut sont exactement le comportement d’avant le lot');
  check(withInteractionDefaults({ tooltipScale: 2 }).tooltipScale === 2 && withInteractionDefaults({ tooltipScale: 99 }).tooltipScale === 1, 'withInteractionDefaults : borne ce qui arrive du réseau (hors bornes → défaut)');
}

/* ================================================================================================ 3 */
section('3. Property.editableOn : capacités exigées pour modifier une propriété');
{
  const prop = (type, editableOn) => ({ name: 'p', type, ...(editableOn ? { editableOn } : {}) });
  // ÉQUIVALENCE : sans editableOn, la règle est celle qui était codée en dur dans tooltip.js (string, color, ref non modifiables ; le reste oui), quel que soit l'appareil
  const old = (p) => !['string', 'color', 'ref'].includes(p.type);
  const types = ['bool', 'int', 'float', 'enum', 'string', 'color', 'ref'];
  let same = true;
  for (const t of types) for (const caps of [null, undefined, [], capsFor('computer', 'desktop'), capsFor('smartphone', 'desktop'), capsFor('xr-headset', 'vr'), DEVICE_CAPS]) if (editableOnDevice(prop(t), caps) !== old(prop(t))) same = false;
  check(same, 'ÉQUIVALENCE : sans editableOn, editableOnDevice = l’ancienne règle codée en dur, pour tous les types et tous les appareils (y compris non déclaré)');
  check(J(READONLY_BY_DEFAULT) === J(['string', 'color', 'ref']) && J(EDITABLE_TYPES) === J(['bool', 'int', 'float', 'enum', 'string']), 'types : lecture seule par défaut = string, color, ref ; saisie possible = bool, int, float, enum, string');
  check(editableOnDevice(prop('string', ['text-input']), ['audio', 'text-input']) && !editableOnDevice(prop('string', ['text-input']), ['audio']), 'une chaîne avec editableOn: [text-input] n’est modifiable qu’avec text-input');
  check(!editableOnDevice(prop('string', ['text-input']), null) && !editableOnDevice(prop('string', ['text-input']), undefined) && !editableOnDevice(prop('string', ['text-input']), 'text-input'), 'appareil non déclaré (null) ou caps qui n’est pas une liste : jamais modifiable (échec fermé)');
  check(editableOnDevice(prop('float', ['pointer:mouse', 'display:2d']), ['pointer:mouse', 'display:2d', 'audio']) && !editableOnDevice(prop('float', ['pointer:mouse', 'display:2d']), ['pointer:mouse']), 'plusieurs capacités : TOUTES sont exigées');
  check(!editableOnDevice(prop('int', ['hands:tracking']), capsFor('computer', 'desktop')) && editableOnDevice(prop('int', ['hands:tracking']), ['hands:tracking']), 'editableOn peut aussi RESTREINDRE un nombre (sinon modifiable partout)');
  check(!editableOnDevice(prop('color', ['text-input']), DEVICE_CAPS) && !editableOnDevice(prop('ref', ['text-input']), DEVICE_CAPS), 'color et ref n’ont pas d’interface de saisie : jamais modifiables, même avec editableOn');
  check(!editableOnDevice(null, DEVICE_CAPS) && !editableOnDevice({ type: 'inconnu' }, DEVICE_CAPS), 'propriété absente ou de type inconnu : non modifiable');
  check(J(missingCaps(prop('string', ['text-input', 'audio']), ['audio'])) === J(['text-input']) && J(missingCaps(prop('string'), [])) === '[]' && J(missingCaps(prop('string', ['audio']), null)) === J(['audio']), 'missingCaps : les capacités qui manquent (toutes si l’appareil n’est pas déclaré)');
  // chaque classe d'appareil estimée par système : ce qu'elle peut modifier
  for (const [k, m, expect] of [['computer', 'desktop', true], ['smartphone', 'desktop', true], ['tablet', 'desktop', true], ['xr-headset', 'desktop', true], ['xr-headset', 'vr', false], ['smartphone', 'ar', false]])
    check(editableOnDevice(prop('string', ['text-input']), capsFor(k, m)) === expect, `capacités estimées de ${k} / ${m} : chaîne à text-input ${expect ? 'modifiable' : 'non modifiable'}`);
  // validation
  const v1 = check1((d) => { d.classes[0].properties[1].editableOn = ['text-input', 'telepathie']; });
  check(hasErr(v1, 'classes[0].properties[1].editableOn[1]', /capacité inconnue : "telepathie"/), 'editableOn : capacité inconnue → erreur au chemin de l’élément, liste des capacités dite', J(v1.errors));
  const v2 = check1((d) => { d.classes[0].properties[1].editableOn = 'text-input'; });
  check(hasErr(v2, 'classes[0].properties[1].editableOn', /doit être une liste/), 'editableOn doit être une liste', J(v2.errors));
  const v3 = check1((d) => { d.classes[0].properties[1].editableOn = ['text-input', 'text-input']; });
  check(v3.ok && hasWarn(v3, 'classes[0].properties[1].editableOn[1]', /en double/) && J(v3.domain.classes[0].properties[1].editableOn) === J(['text-input']), 'doublon : avertissement, gardé une seule fois');
  const v4 = check1((d) => { d.classes[0].properties.push({ name: 'c', type: 'color', writableBy: ['Participant'], editableOn: ['text-input'] }); });
  check(v4.ok && hasWarn(v4, 'classes[0].properties[5].editableOn', /sans effet.*color/), 'editableOn sur une couleur : avertissement « sans effet »', J(v4.warnings));
  const v5 = check1((d) => { d.classes[0].properties[1].editableOn = Array.from({ length: 40 }, () => 'audio'); });
  check(!v5.ok && v5.errors.some((e) => /^classes\[0\]\.properties\[1\]\.editableOn/.test(e.path) && /trop d'éléments/.test(e.msg)), 'editableOn : liste bornée', J(v5.errors));
  const nop = base(); for (const p of nop.classes[0].properties) delete p.editableOn;
  const rn = validateDomain(nop);
  check(rn.ok && rn.domain.classes[0].properties.every((p) => !('editableOn' in p)), 'sans editableOn dans le document, la propriété normalisée n’a pas cette clé');
  const rcls = resolveClass(ok.domain, 'Chose');
  const dc = describeClass(rcls);
  check(J(dc.properties.find((p) => p.name === 'note').editableOn) === J(['text-input']) && !('editableOn' in dc.properties.find((p) => p.name === 'n')), 'describeClass (servi aux clients) porte editableOn, seulement pour les propriétés qui en ont');
  const sub = validateDomain({ ...base(), classes: [...base().classes, { id: 'Fille', extends: 'Chose', properties: [{ name: 'note', type: 'string', default: '', writableBy: ['Participant'] }] }] });
  check(sub.ok && !resolveClass(sub.domain, 'Fille').properties.find((p) => p.name === 'note').editableOn, 'héritage : une redéclaration de la propriété remplace celle du parent, editableOn compris');
}

/* ================================================================================================ 4 */
section('4. Serveur : setParam refusé sans la capacité (cause « capability »), jamais de droit en plus');
{
  const scene = { format: 'xr-vem-scene', version: 1, domain: 'essai', instances: [{ id: 'obj-0', class: 'Chose', label: 'Chose', p: [0, 1, 0] }], assignments: [{ role: 'Participant', who: 'any-player' }, { role: 'Admin', who: 'admin' }] };
  const w = new World({ domain: loadDomainDocs(base(), scene) });
  const dom = w.domain;
  const join = (name, system) => { const u = w.addUser({ name, token: name, conn: null, device: 'desktop', ...(system ? { system } : {}) }); return u; };
  const sysOf = (kind, mode = 'desktop', caps = capsFor(kind, mode)) => ({ kind, mode, caps, declared: true });
  const poste = join('Poste', sysOf('computer')), tel = join('Tel', sysOf('smartphone')), casque = join('Casque', sysOf('xr-headset', 'vr')), ancien = join('Ancien', null);
  const take = (u) => { const o = w.objects.get('obj-0'); o.sel = u.id; };
  const set = (u, key, value) => { take(u); return w.setParam(w.actorOf(u.id), 'obj-0', key, value); };
  check(dom.hasEditableOn() && dom.hasDeviceInteraction(), 'Domain.hasEditableOn / hasDeviceInteraction');
  let r = set(poste, 'note', 'bonjour');
  check(r.ok && r.value === 'bonjour', 'ordinateur (text-input) : écrit la note', J(r));
  r = set(tel, 'note', 'depuis le téléphone');
  check(r.ok, 'smartphone en page 2D (text-input estimé) : écrit la note', J(r));
  r = set(casque, 'note', 'depuis le casque');
  check(!r.ok && r.reason === 'forbidden' && r.cause === 'capability' && r.property === 'note' && J(r.needs) === J(['text-input']) && J(r.missing) === J(['text-input']) && /note : exige la capacité text-input, que cet appareil n'a pas/.test(r.detail), 'casque en VR (sans text-input) : « forbidden », cause « capability », propriété, capacités exigées, cause lisible', J(r));
  check(w.objects.get('obj-0').values?.note !== 'depuis le casque', 'rien n’est écrit');
  r = set(ancien, 'note', 'ancien');
  check(!r.ok && r.cause === 'capability', 'client ancien (appareil non déclaré) : refusé (échec fermé)', J(r));
  r = set(casque, 'libre', 'texte libre');
  check(r.ok, 'une chaîne SANS editableOn reste permise par le serveur, comme avant (la règle par défaut ne vivait que dans l’interface)', J(r));
  r = set(casque, 'n', 4);
  check(r.ok, 'une propriété sans editableOn reste modifiable depuis un casque', J(r));
  r = set(poste, 'fin', 0.5);
  check(r.ok, 'plusieurs capacités exigées : l’ordinateur les a toutes (pointer:mouse + display:2d)', J(r));
  r = set(tel, 'fin', 0.7);
  check(!r.ok && r.cause === 'capability' && J(r.missing) === J(['pointer:mouse']), 'smartphone : manque pointer:mouse → refus, seule la capacité manquante est citée', J(r));
  // AUCUN droit en plus : le rôle et le propriétaire passent d'abord
  take(poste);
  r = w.setParam(w.actorOf(poste.id), 'obj-0', 'secret', 'x');
  check(!r.ok && r.reason === 'forbidden' && !('cause' in r) && /réservée aux rôles Admin/.test(r.detail), 'propriété réservée à Admin : le refus est celui du RÔLE (sans cause d’appareil), même depuis un ordinateur qui a la capacité', J(r));
  w.objects.get('obj-0').sel = null;
  r = w.setParam(w.actorOf(poste.id), 'obj-0', 'note', 'x');
  check(!r.ok && r.reason === 'not-owner', 'objet non tenu : « not-owner » avant tout (règle du propriétaire inchangée)', J(r));
  take(poste);
  r = w.setParam(w.actorOf(poste.id), 'obj-0', 'inconnue', 'x');
  check(!r.ok && r.reason === 'invalid', 'propriété inconnue : « invalid » comme avant');
  // un agent et une interface n'ont pas d'appareil : comme avant
  const agentActor = { kind: 'agent', id: 'ag-1', roles: ['Participant'] };
  w.objects.get('obj-0').sel = 'ag-1';
  r = w.setParam(agentActor, 'obj-0', 'note', 'agent');
  check(r.ok, 'un agent (sans appareil) écrit la note, comme avant', J(r));
  const adminActor = { kind: 'human', id: 'admin', roles: ['Admin'] };
  check(dom.mayEditOn(adminActor, dom.classOf('Chose').properties.find((p) => p.name === 'secret')).ok, 'une interface (sans clé device) n’est pas concernée par editableOn');
  // écriture directe du client : ni ses déclarations ni sa charge utile ne changent rien (le serveur lit deviceOf)
  const liar = join('Menteur', { kind: 'xr-headset', mode: 'vr', caps: capsFor('xr-headset', 'vr'), declared: true });
  liar.canEdit = true; liar.roles = ['Admin']; liar.isAdmin = true;
  r = set(liar, 'secret', 'je suis admin');
  check(!r.ok && r.reason === 'forbidden' && !('cause' in r), 'un client qui ajoute roles / isAdmin / canEdit à sa fiche n’obtient pas la propriété d’Admin', J(r));
  // MONOTONIE : sur toutes les combinaisons appareil × propriété, ce que le serveur permet avec editableOn est inclus dans ce qu'il permet SANS editableOn
  const noCap = JSON.parse(JSON.stringify(base()));
  for (const p of noCap.classes[0].properties) delete p.editableOn;
  const w2 = new World({ domain: loadDomainDocs(noCap, scene) });
  let monotone = true, combos = 0;
  const devices = [null, ...KINDS.flatMap((k) => ['desktop', 'vr', 'ar'].map((m) => sysOf(k, m))), sysOf('computer', 'desktop', []), sysOf('other', 'desktop', DEVICE_CAPS)];
  const roleSets = [['Participant'], ['Admin'], ['Participant', 'Admin'], []];
  for (const dv of devices) for (const roles of roleSets) for (const prop of ['n', 'note', 'libre', 'secret', 'fin']) {
    const u = { id: 'uX', actorKind: 'human', ...(dv ? { system: dv } : {}) };
    const actor = { kind: 'human', id: 'uX', roles, device: deviceOf(u) };
    const value = prop === 'n' ? 3 : prop === 'fin' ? 0.3 : 'v';
    const run = (world) => { const o = world.objects.get('obj-0'); o.sel = 'uX'; o.values = {}; return world.setParam(actor, 'obj-0', prop, value); };
    const withCap = run(w), without = run(w2);
    combos++;
    if (withCap.ok && !without.ok && without.reason !== 'unchanged') monotone = false;
  }
  check(monotone, `aucun élargissement : sur ${combos} combinaisons (appareil × rôles × propriété), ce que permet editableOn est inclus dans ce que permet le même domaine sans lui`);
}

/* ================================================================================================ 5 */
section('5. Aide selon la classe d’appareil ET le mode');
{
  const kb = helpFor('computer');
  for (const k of [...KINDS, undefined, 'inconnu']) check(J(helpFor(k)) === J(helpFor(k, 'desktop')) && J(helpFor(k)) === J(helpFor(k, 'desktop', {})), `helpFor(${k}) : le mode par défaut est la page 2D (appel à un argument inchangé)`);
  check(/Clic.*ZQSD.*L : journal/.test(kb.hint) && !kb.touch && kb.controllers, 'ordinateur, page 2D : clavier / souris (le texte d’avant)');
  for (const k of ['smartphone', 'tablet']) { const h = helpFor(k); check(/^Toucher/.test(h.hint) && !/ZQSD|clavier|journal/i.test(h.hint) && h.touch && !h.controllers, `${k}, page 2D : toucher ; ni clavier ni journal ; pas de lignes « manettes »`, J(h)); }
  const vr = helpFor('xr-headset', 'vr');
  check(/Manettes.*gâchette.*stick gauche.*stick droit.*B = menu.*X \/ Y = journal/.test(vr.hint) && !/Clic|ZQSD/.test(vr.hint) && vr.controllers, 'casque en VR : les manettes (gâchette, sticks, B, X / Y) ; ni clic ni clavier', vr.hint);
  check(helpFor('computer', 'vr').hint === vr.hint && helpFor('smartphone', 'vr').hint === vr.hint, 'le mode VR prime sur la classe (un ordinateur relié à un casque déclare un casque)');
  check(helpFor('smartphone', 'vr').controllers === true, 'en VR les lignes « manettes » du tableau sont affichées, même pour une classe tactile');
  const arPhone = helpFor('smartphone', 'ar'), arHead = helpFor('xr-headset', 'ar'), arTab = helpFor('tablet', 'ar');
  check(/^AR : toucher l’écran/.test(arPhone.hint) && arPhone.hint === arTab.hint && /^AR : gâchette/.test(arHead.hint), 'AR : toucher sur smartphone et tablette, manettes sur un casque', J([arPhone.hint, arHead.hint]));
  check(helpFor('xr-headset', 'desktop').hint === kb.hint, 'casque dans la page 2D : le texte d’avant');
  check(/réticule/.test(helpFor('computer', 'desktop', { pointing: 'ray' }).hint) && /réticule/.test(helpFor('smartphone', 'desktop', { pointing: 'ray' }).hint) && !/réticule/.test(helpFor('computer', 'desktop', { pointing: 'cursor' }).hint) && !/réticule/.test(vr.hint), 'pointing: ray : la phrase de visée parle du réticule (page 2D seulement)');
  check(helpFor('computer', 'inconnu').hint === kb.hint && helpFor('computer', 42).hint === kb.hint && helpFor('computer', undefined, null).hint === kb.hint, 'mode inconnu ou option absente : page 2D, sans exception');
  check(helpFor('smartphone').desktopButton === 'Continuer sur écran (toucher)' && kb.desktopButton === 'Continuer sur écran (clavier / souris)', 'le bouton « Continuer sur écran » est inchangé');
  check(!/net\.send|fetch\(|import /.test(read('public/js/help.js').replace(/^\/\/.*$/gm, '')), 'help.js reste un module pur : un texte, aucun réseau');
}

/* ================================================================================================ 6 */
section('6. XMI : aller-retour de editableOn et d’interaction.byDevice');
{
  const dom = ok.domain;
  const xml = domainToXmi(dom);
  check(/editableOn/.test(xml) && /interactionByDevice/.test(xml), 'l’export porte editableOn (valeur étiquetée de la propriété) et interactionByDevice (valeur étiquetée du modèle)');
  const back = convertXmi(xml, {});
  check(back.ok, 'ré-import', J(back.report?.errors));
  check(J(back.domain.interaction) === J(dom.interaction), 'interaction.byDevice : aller-retour IDENTIQUE', J(back.domain.interaction));
  const pb = (d, n) => d.classes.find((k) => k.id === 'Chose').properties.find((p) => p.name === n);
  check(J(pb(back.domain, 'note').editableOn) === J(['text-input']) && J(pb(back.domain, 'fin').editableOn) === J(['pointer:mouse', 'display:2d']) && !('editableOn' in pb(back.domain, 'n')) && !('editableOn' in pb(back.domain, 'libre')), 'editableOn : aller-retour identique, absent là où il n’y en avait pas');
  const xml2 = domainToXmi(back.domain);
  check(xml2 === xml, 'export → import → export : le même XMI, octet pour octet');
  const plain = base(); delete plain.interaction; for (const p of plain.classes[0].properties) delete p.editableOn;
  const pd = validateDomain(plain).domain;
  const px = domainToXmi(pd);
  check(!/editableOn|interactionByDevice/.test(px) && !('interaction' in convertXmi(px, {}).domain), 'sans le lot C, ni étiquette ni clé : rien de plus dans l’export ni dans le domaine relu');
  // tolérance : étiquettes invalides, signalées et retirées
  const bad = xml.replace(/interactionByDevice="[^"]*"/, 'interactionByDevice="{pas du json"').replace('editableOn="text-input"', 'editableOn="text-input,telepathie"');
  const rb = convertXmi(bad, {});
  check(rb.ok && !('interaction' in rb.domain) && J(pb(rb.domain, 'note').editableOn) === J(['text-input']) && rb.report.warnings.some((w) => /JSON invalide/.test(w.message)) && rb.report.warnings.some((w) => /editableOn « telepathie » inconnue/.test(w.message)), 'étiquettes invalides : JSON illisible ignoré (avertissement), capacité inconnue retirée (avertissement) ; le domaine produit reste valide', J(rb.report?.warnings?.map((w) => w.message)));
  const bad2 = xml.replace(/interactionByDevice="[^"]*"/, `interactionByDevice="${J({ smartphone: { tooltipScale: 99, morph: false }, inconnu: {} }).replace(/"/g, '&quot;')}"`);
  const rb2 = convertXmi(bad2, {});
  check(rb2.ok && validateDomain(rb2.domain).ok && J(rb2.domain.interaction?.byDevice?.smartphone) === J({ morph: false }) && !rb2.domain.interaction?.byDevice?.inconnu, 'valeurs hors bornes / clé inconnue dans l’étiquette : retirées par la réparation, le domaine produit est valide', J(rb2.domain.interaction));
}

/* ================================================================================================ 7 */
section('7. Banc d’essai statique : couche « appareils »');
{
  const run = (mut) => {
    const m = JSON.parse(J(base())); mut?.(m);
    const scene = { format: 'xr-vem-scene', version: 1, domain: 'essai', instances: [{ id: 'obj-0', class: 'Chose', label: 'Chose', p: [0, 1, 0] }], assignments: [{ role: 'Participant', who: 'any-player' }] };
    return checkStatic({ model: m, scene }).layers.map((l) => l.result());
  };
  const layer = (r) => r.find((l) => l.id === 'appareils');
  const find = (r, id) => layer(r)?.findings.find((f) => f.code === id);
  const all = (r, id) => layer(r)?.findings.filter((f) => f.code === id) ?? [];
  const sev = (f) => (f?.level === 'warn' ? 'avertissement' : f?.level);
  const r0 = run();
  check(layer(r0) && !find(r0, 'no-device-interaction') && find(r0, 'device-is-declared'), 'la couche existe ; l’ancien message « l’interaction par appareil n’existe pas encore » a disparu');
  check(all(r0, 'interaction-by-device').length === 3 && /smartphone/.test(all(r0, 'interaction-by-device').map((f) => f.where).join()) && layer(r0).data.interaction.smartphone.includes('tooltipScale'), 'les réglages par appareil sont décrits (une information par entrée)', J(layer(r0).data.interaction));
  check(all(r0, 'property-device-only').length === 3, 'les propriétés à capacité sont décrites (information)', J(all(r0, 'property-device-only').map((f) => f.where)));
  check(find(r0, 'string-not-editable-default')?.where?.includes('libre'), 'une chaîne inscriptible sans editableOn : information « lecture seule dans l’info-bulle »');
  check(layer(r0).data.usesDevice === true && layer(r0).data.editableOn === 3, 'editableOn compte comme dépendance à l’appareil (la partie dynamique vérifie les refus par capacité)');
  const r1 = run((m) => { m.interaction.byDevice.smartphone.couleur = 'rouge'; });
  check(sev(find(r1, 'unknown-interaction-setting')) === 'avertissement' && /couleur/.test(find(r1, 'unknown-interaction-setting').where), 'réglage inconnu : AVERTISSEMENT de la couche appareils', J(layer(r1).findings.map((f) => f.code)));
  const r2 = run((m) => { m.classes[0].properties[1].editableOn = ['hands:tracking', 'haptics', 'locomotion:keyboard']; });
  const w2 = find(r2, 'property-no-device');
  check(sev(w2) === 'avertissement' && /note/.test(w2.where) && /hands:tracking \+ haptics \+ locomotion:keyboard/.test(w2.message), 'propriété qu’AUCUN appareil déclaré ne peut modifier : avertissement', J(layer(r2).findings.map((f) => f.code)));
  check(!find(r0, 'property-no-device'), 'pas d’avertissement quand un appareil déclaré a les capacités (note : l’ordinateur a text-input)');
  const r3 = run((m) => { delete m.devices; m.classes[0].properties[1].editableOn = ['hands:tracking']; });
  check(!find(r3, 'property-no-device'), 'sans devices[] déclaré, rien n’est comparé (n’importe quel client peut déclarer ce qu’il veut)');
  const r4 = run((m) => { m.interaction.byDevice.tablet = { help: false }; });
  check(sev(find(r4, 'interaction-kind-undeclared')) === 'avertissement' && /tablet/.test(find(r4, 'interaction-kind-undeclared').where), 'réglages pour une classe qu’aucun appareil déclaré ne porte : avertissement');
  const r5 = run((m) => { m.interaction.byDevice.smartphone = { couleur: 1 }; });
  check(sev(find(r5, 'interaction-empty')) === 'avertissement', 'entrée sans aucun réglage connu : avertissement');
  const r6 = run((m) => { m.interaction.byDevice.smartphone.tooltipScale = 9; });
  const st6 = r6.find((l) => l.id === 'structure');
  check(st6.status === 'échec' && st6.findings.some((f) => f.level === 'error' && /tooltipScale/.test(f.where + f.message)), 'valeur hors bornes : échec de la couche « structure », erreur précise au chemin du réglage', J(st6.findings.slice(0, 3)));
  const r7 = run((m) => { m.classes[0].properties[2].writableBy = []; m.classes[0].properties[1].writableBy = []; });
  check(find(r7, 'property-readonly') !== undefined, 'editableOn sur une propriété que personne ne peut écrire : information');
}

/* ================================================================================================ 8 */
section('8. Exemple versionné docs/guide/exemples/labo-interaction');
{
  const m = JSON.parse(read('docs/guide/exemples/labo-interaction.xrm.json')), s = JSON.parse(read('docs/guide/exemples/labo-interaction.xrs.json'));
  const v = validateDomain(m);
  check(v.ok && v.warnings.length === 0, 'le modèle est valide, sans avertissement', J([v.errors, v.warnings]));
  check(validateScene(s, v.domain).ok, 'la scène est valide');
  const sm = interactionFor(v.domain, { kind: 'smartphone', caps: capsFor('smartphone', 'desktop') });
  check(sm.tooltipScale === 1.4 && sm.morph === false && sm.hoverFeedback === false, 'sur smartphone : info-bulle 1,4 fois plus grande, sans morph, sans retour de survol', J(sm));
  check(J(interactionFor(v.domain, { kind: 'computer', caps: capsFor('computer', 'desktop') })) === '{}', 'sur ordinateur : rien ne change');
  const note = resolveClass(v.domain, 'Lentille').properties.find((p) => p.name === 'note');
  check(editableOnDevice(note, capsFor('computer', 'desktop')) && editableOnDevice(note, capsFor('smartphone', 'desktop')) && !editableOnDevice(note, capsFor('xr-headset', 'vr')), 'la Note est modifiable depuis un ordinateur ou un smartphone, pas depuis un casque en VR');
  const st = checkStatic({ model: m, scene: s }).layers.map((l) => l.result());
  check(st.every((l) => l.status !== 'échec'), 'banc d’essai statique : aucune couche en échec', J(st.map((l) => [l.id, l.status])));
  check(read('docs/guide/06-roles-droits-appareils.md').includes('labo-interaction'), 'le guide (chapitre 6) cite l’exemple');
}

/* ================================================================================================ 9 */
section('9. Analyse statique : aucun droit ne dépend des réglages ; le client lit des valeurs bornées');
{
  const serverFiles = readdirSync(path.join(ROOT, 'server')).filter((f) => f.endsWith('.js'));
  const uses = [];
  for (const f of serverFiles) read(`server/${f}`).split(/\r?\n/).forEach((line, i) => { if (/interactionFor|interactionField|hasDeviceInteraction|\.interaction\.byDevice/.test(line.replace(/\/\/.*$/, ''))) uses.push({ f, n: i + 1, line: line.trim() }); });
  const where = [...new Set(uses.map((u) => u.f))].sort();
  check(where.every((f) => ['index.js', 'domain.js', 'bench.js', 'domaincheck-model.js', 'agents.js'].includes(f)), 'seuls index.js (servir), domain.js, bench.js, domaincheck-model.js et (lot D) agents.js — un agent qui SIMULE un appareil adapte sa façon d’agir — touchent aux réglages d’interaction', where.join());
  const dec = uses.filter((u) => !/^(import|[A-Za-z_, ]+,$)/.test(u.line) && /\b(mayDo|mayWrite|canDo|isEditor|allowed|forbid|authorize)\b/.test(u.line));
  check(dec.length === 0, 'aucune ligne qui lit les réglages ne décide d’un droit', J(dec));
  check(!/interaction/.test(read('public/js/metamodel.js').split('export function mayDo')[1]?.split('export ')[0] ?? ''), 'mayDo / actionsOf ne lisent aucun réglage d’interaction');
  const main = read('public/js/main.js'), ctl = read('public/js/controls.js');
  check(/withInteractionDefaults\(me\.interaction\)/.test(main) && /setInteraction\(raw\)[\s\S]{0,300}withInteractionDefaults\(raw\)/.test(ctl), 'le client relit ce qui arrive du réseau par withInteractionDefaults (liste blanche + bornes) avant de l’appliquer');
  check(/editableOnDevice\(p, caps\)/.test(main) && !/\['string', 'color', 'ref'\]/.test(read('public/js/tooltip.js')), 'tooltip.js n’a plus la règle codée en dur : elle est dans metamodel.editableOnDevice');
  check(/m\.interaction \?\? null/.test(main), 'main.js lit `interaction` dans welcome, domainChanged et perm');
  const nodes = ['tooltip.js', 'panel3d.js', 'controls.js', 'main.js', 'scene.js'];
  check(nodes.every((f) => !/\beval\b|new Function/.test(read(`public/js/${f}`))), 'aucun eval ni new Function dans les modules client touchés');
}

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
