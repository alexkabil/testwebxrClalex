// Test du LOT E, partie 2 : REPRÉSENTATION PAR APPAREIL (`representation.byDevice` : la qualité du rendu s'adapte à l'appareil DÉCLARÉ). Sans réseau ni serveur.
//   1. M1 : `representation.byDevice` (liste blanche de 4 réglages, valeurs bornées) : validation à erreurs précises, normalisation, rien d'ajouté sans le bloc ;
//   2. résolution : MÊME résolution que l'interaction (classe du vocabulaire, `devices[]` par capacités, `extends`, spécificité), indépendante du bloc `interaction` ;
//   3. serveur : `Domain.representationFor` / `hasDeviceRepresentation` ; aucune lecture de droit ; équivalence (domaine sans bloc : rien) ;
//   4. rendu : `createMaterial(def, 'light')`, matériaux d'origine allégés, `SceneObjects.setRepresentation` (animations, matériaux refaits, clips) — les valeurs du réseau sont relues et bornées ;
//   5. XMI : aller-retour de `representationByDevice` (étiquette JSON), réparation des valeurs invalides ;
//   6. banc d'essai statique : réglage inconnu = avertissement, entrée vide, classe non déclarée ;
//   7. exemple versionné docs/guide/exemples/labo-interaction ;
//   8. analyse statique : réglage de RENDU seulement (aucun droit, aucun envoi, aucun enregistrement) ; le client lit des valeurs bornées.
// Usage : node test/representation.test.mjs  (ou npm run test:representation)
import * as THREE from 'three';
import {
  validateDomain, validateScene, representationFor, interactionFor, hasDeviceRepresentation, hasDeviceInteraction, sanitizeRepresentation, withRepresentationDefaults, representationDefaults,
  checkRepresentationSetting, REPRESENTATION_SETTINGS, REPRESENTATION_KEYS_BY_DEVICE, mayDo,
} from '../public/js/metamodel.js';
import { defaultMaterial, defaultAnim, defaultObject } from '../public/js/shared.js';
import { capsFor } from '../public/js/system.js';
import { createMaterial, lightenOriginal } from '../public/js/materials.js';
import { SceneObjects } from '../public/js/scene.js';
import { computeAnim } from '../public/js/animation.js';
import { loadDomainDocs } from '../server/domain.js';
import { World } from '../server/world.js';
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
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');

const base = () => ({
  format: 'xr-vem-domain', version: 1, id: 'essai', name: 'Essai',
  devices: [
    { id: 'poste', kind: 'computer', capabilities: ['pointer:mouse', 'text-input', 'display:2d'] },
    { id: 'casque', kind: 'xr-headset', capabilities: ['pointer:ray6dof', 'locomotion:teleport', 'hands:controllers'] },
    { id: 'mains', extends: 'casque', capabilities: ['hands:tracking'] },
    { id: 'tel', kind: 'smartphone', capabilities: ['pointer:touch', 'display:2d'] },
  ],
  representation: { byDevice: {
    smartphone: { maxPixelRatio: 1, materials: 'light', animations: 'reduced' },
    tablet: { materials: 'light' },
    'xr-headset': { xrScale: 0.8, animations: 'reduced' },
    mains: { animations: 'off', xrScale: 0.6 },
  } },
  organisation: { roles: [
    { id: 'Participant', actorKind: 'any', allowedActions: ['select', 'deselect', 'hover', 'setParam'] },
    { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }, { id: 'Moniteur', actorKind: 'human' },
  ], procedures: [] },
  classes: [{ id: 'Chose', properties: [{ name: 'n', type: 'int', range: [0, 9], default: 0, writableBy: ['Participant'] }] }],
});
const check1 = (mut) => { const d = base(); mut(d); return validateDomain(d); };
const hasErr = (r, p, rx) => r.errors.some((e) => e.path === p && rx.test(e.msg));
const hasWarn = (r, p, rx) => r.warnings.some((e) => e.path === p && rx.test(e.msg));
const sysOf = (kind, mode = 'desktop') => ({ kind, caps: capsFor(kind, mode) });

/* ================================================================================================ 1 */
section('1. M1 : representation.byDevice (liste blanche, valeurs bornées)');
const ok = validateDomain(base());
{
  check(ok.ok && ok.errors.length === 0 && ok.warnings.length === 0, 'le domaine d’essai est valide, sans avertissement', J([ok.errors, ok.warnings]));
  check(J(REPRESENTATION_KEYS_BY_DEVICE) === J(['maxPixelRatio', 'xrScale', 'materials', 'animations']), 'la liste blanche : 4 réglages de rendu', J(REPRESENTATION_KEYS_BY_DEVICE));
  check(Object.isFrozen(REPRESENTATION_SETTINGS) && Object.values(REPRESENTATION_SETTINGS).every((s) => ['bool', 'number', 'enum'].includes(s.type) && (s.type !== 'number' || (s.min < s.max && s.def >= s.min && s.def <= s.max)) && (s.type !== 'enum' || s.values.includes(s.def))), 'chaque réglage a un type fermé, des bornes et une valeur par défaut DANS les bornes');
  check(J(representationDefaults()) === J({ maxPixelRatio: 2, xrScale: 1, materials: 'full', animations: 'full' }), 'valeurs par défaut = le rendu d’AVANT (rapport de pixels plafonné à 2, résolution XR 1, matériaux et animations complets)', J(representationDefaults()));
  check(hasDeviceRepresentation(ok.domain) && !hasDeviceRepresentation({}) && !hasDeviceRepresentation(null) && !hasDeviceRepresentation({ representation: { byDevice: {} } }), 'hasDeviceRepresentation');
  const again = validateDomain(ok.domain);
  check(again.ok && J(again.domain) === J(ok.domain), 'idempotent : un domaine normalisé se relit à l’identique');
  const plain = base(); delete plain.representation;
  const pv = validateDomain(plain);
  check(pv.ok && !('representation' in pv.domain), 'sans le bloc : la clé n’existe pas dans le domaine normalisé (rien d’ajouté)');
  check(validateDomain({ ...plain, representation: {} }).ok && J(validateDomain({ ...plain, representation: {} }).domain.representation) === '{}', 'representation: {} : valide, sans entrée');
  // erreurs précises
  check(hasErr(check1((d) => { d.representation = 3; }), 'representation', /doit être un objet \(par ex\./), 'representation qui n’est pas un objet : erreur au chemin « representation »');
  check(hasErr(check1((d) => { d.representation.byDevice = []; }), 'representation.byDevice', /doit être un objet \{ classe d'appareil : réglages \}/), 'byDevice qui n’est pas un objet');
  check(hasErr(check1((d) => { d.representation.byDevice.montre = { materials: 'light' }; }), 'representation.byDevice.montre', /classe d'appareil inconnue : "montre" \(attendu : computer, smartphone, tablet, xr-headset, other, ou un identifiant de devices\[\] : poste, casque, mains, tel\)/), 'classe d’appareil inconnue : la liste des classes et identifiants valides est citée');
  check(hasErr(check1((d) => { d.representation.byDevice.smartphone = 4; }), 'representation.byDevice.smartphone', /doit être un objet de réglages/), 'entrée qui n’est pas un objet');
  check(hasErr(check1((d) => { d.representation.byDevice.smartphone.maxPixelRatio = 3; }), 'representation.byDevice.smartphone.maxPixelRatio', /nombre entre 0\.5 et 2 attendu \(reçu : 3\)/), 'maxPixelRatio hors bornes : plage et valeur reçue citées');
  check(hasErr(check1((d) => { d.representation.byDevice.smartphone.maxPixelRatio = 0.1; }), 'representation.byDevice.smartphone.maxPixelRatio', /entre 0\.5 et 2/), 'maxPixelRatio trop bas');
  check(hasErr(check1((d) => { d.representation.byDevice.smartphone.xrScale = '0.8'; }), 'representation.byDevice.smartphone.xrScale', /nombre attendu/), 'xrScale en texte : refusé');
  check(hasErr(check1((d) => { d.representation.byDevice.smartphone.xrScale = 5; }), 'representation.byDevice.smartphone.xrScale', /entre 0\.5 et 1\.5/), 'xrScale hors bornes');
  check(hasErr(check1((d) => { d.representation.byDevice.smartphone.materials = 'ultra'; }), 'representation.byDevice.smartphone.materials', /valeur parmi full, light attendue/), 'materials hors vocabulaire : valeurs permises citées');
  check(hasErr(check1((d) => { d.representation.byDevice.smartphone.animations = true; }), 'representation.byDevice.smartphone.animations', /valeur parmi full, reduced, off attendue/), 'animations booléen : refusé');
  check(hasErr(check1((d) => { d.representation.byDevice.smartphone.animations = NaN; }), 'representation.byDevice.smartphone.animations', /valeur parmi/), 'animations NaN : refusé');
  check(hasErr(check1((d) => { d.representation.byDevice.smartphone.maxPixelRatio = NaN; }), 'representation.byDevice.smartphone.maxPixelRatio', /nombre attendu/) && hasErr(check1((d) => { d.representation.byDevice.smartphone.maxPixelRatio = Infinity; }), 'representation.byDevice.smartphone.maxPixelRatio', /nombre/), 'NaN et Infinity : refusés');
  check(hasErr(check1((d) => { d.devices.push({ id: 'tablet', kind: 'smartphone', capabilities: [] }); d.representation.byDevice.tablet = { materials: 'light' }; }), 'representation.byDevice.tablet', /ambigu/), 'un identifiant de devices[] qui masque une classe du vocabulaire : ambigu');
  const unk = check1((d) => { d.representation.byDevice.smartphone.couleur = 'rouge'; d.representation.byDevice.smartphone.__proto__x = 1; });
  check(unk.ok && hasWarn(unk, 'representation.byDevice.smartphone.couleur', /réglage inconnu \(ignoré ; réglages : maxPixelRatio, xrScale, materials, animations\)/), 'réglage inconnu : AVERTISSEMENT (pas une erreur), les réglages connus sont cités', J(unk.warnings));
  check(!('couleur' in unk.domain.representation.byDevice.smartphone), 'le réglage inconnu n’entre pas dans le domaine normalisé');
  const many = check1((d) => { d.representation.byDevice = {}; for (let i = 0; i < 200; i++) d.representation.byDevice[`x${i}`] = {}; });
  check(!many.ok && many.errors.some((e) => e.path === 'representation.byDevice' && /trop d'entrées/.test(e.msg)), 'trop d’entrées : refusé (borne)');
  const fe = check1((d) => { d.representation.surprise = 1; });
  check(fe.ok && fe.warnings.some((w) => w.path === 'representation.surprise' && /clé inconnue/.test(w.msg)), 'clé inconnue du bloc : avertissement');
  check(J(Object.keys(check1((d) => { d.interaction = { byDevice: { smartphone: { tooltipScale: 2 } } }; }).domain).filter((k) => ['interaction', 'representation'].includes(k))) === J(['interaction', 'representation']), 'interaction et representation coexistent, chacun sa clé');
  check(check1((d) => { d.interaction = { byDevice: { smartphone: { materials: 'light' } } }; }).warnings.some((w) => w.path === 'interaction.byDevice.smartphone.materials' && /réglage inconnu/.test(w.msg)), 'un réglage de rendu glissé dans interaction.byDevice est signalé inconnu (les deux listes blanches restent séparées)');
}

/* ================================================================================================ 2 */
section('2. Résolution : mêmes règles que l’interaction (classe, devices[] par capacités, extends, spécificité)');
{
  const d = ok.domain;
  const R = (kind, mode = 'desktop', caps = capsFor(kind, mode)) => representationFor(d, { kind, caps });
  check(J(R('smartphone')) === J({ maxPixelRatio: 1, materials: 'light', animations: 'reduced' }), 'smartphone : les trois réglages de sa classe', J(R('smartphone')));
  check(J(R('tablet')) === J({ materials: 'light' }), 'tablette : matériaux légers seulement', J(R('tablet')));
  check(J(R('computer')) === '{}' && J(R('other')) === '{}', 'ordinateur et autre : rien (rendu d’avant)');
  check(J(R('xr-headset', 'vr')) === J({ xrScale: 0.8, animations: 'reduced' }), 'casque : la classe du vocabulaire seule tant que les mains ne sont pas déclarées', J(R('xr-headset', 'vr')));
  const withHands = R('xr-headset', 'vr', [...capsFor('xr-headset', 'vr'), 'hands:tracking']);
  check(J(withHands) === J({ xrScale: 0.6, animations: 'off' }), 'casque qui déclare hands:tracking : la classe « mains » (extends casque) l’emporte, réglage par réglage', J(withHands));
  check(J(representationFor(d, null)) === '{}' && J(representationFor(d, undefined)) === '{}' && J(representationFor(d, {})) === '{}' && J(representationFor(d, { kind: 'montre', caps: [] })) === '{}', 'appareil non déclaré ou inconnu : aucun réglage (échec « vers le rendu d’avant »)');
  check(J(representationFor(null, sysOf('smartphone'))) === '{}' && J(representationFor({}, sysOf('smartphone'))) === '{}', 'domaine sans bloc : aucun réglage');
  // même résolution que interactionFor : on y donne les MÊMES entrées et on compare les clés retenues
  const twin = base(); twin.interaction = { byDevice: JSON.parse(J(base().representation.byDevice)) };
  delete twin.representation;
  const tw = JSON.parse(J(twin));
  for (const e of Object.values(tw.interaction.byDevice)) { for (const k of Object.keys(e)) delete e[k]; e.help = false; }
  const tv = validateDomain(tw);
  let same = true;
  for (const [kind, mode] of [['smartphone', 'desktop'], ['tablet', 'desktop'], ['computer', 'desktop'], ['xr-headset', 'vr'], ['xr-headset', 'ar'], ['other', 'desktop']]) for (const extra of [[], ['hands:tracking']]) {
    const sys = { kind, caps: [...capsFor(kind, mode), ...extra] };
    const a = Object.keys(representationFor(d, sys)).length > 0, b = Object.keys(interactionFor(tv.domain, sys)).length > 0;
    if (a !== b) same = false;
  }
  check(same, 'sur 12 appareils × capacités, le bloc representation s’applique exactement aux mêmes appareils que le bloc interaction aux mêmes entrées (une seule résolution)');
  const both = check1((m) => { m.interaction = { byDevice: { smartphone: { tooltipScale: 2 } } }; }).domain;
  check(J(representationFor(both, sysOf('smartphone'))) === J(representationFor(d, sysOf('smartphone'))) && J(interactionFor(both, sysOf('smartphone'))) === J({ tooltipScale: 2 }), 'les deux blocs sont indépendants : ajouter interaction ne change pas la représentation, et inversement');
  // valeurs servies : jamais crues telles quelles
  const hostile = { maxPixelRatio: 99, xrScale: '1', materials: 'neon', animations: null, extra: 'x', __proto__: { materials: 'light' } };
  check(J(sanitizeRepresentation(hostile)) === '{}', 'sanitizeRepresentation : valeurs hors bornes, texte, inconnues et prototype ignorés', J(sanitizeRepresentation(hostile)));
  check(J(sanitizeRepresentation({ maxPixelRatio: 1, materials: 'light', animations: 'off', xrScale: 1.2, junk: 1 })) === J({ maxPixelRatio: 1, xrScale: 1.2, materials: 'light', animations: 'off' }), 'sanitizeRepresentation : seules les clés de la liste blanche, dans un objet neuf');
  check(J(withRepresentationDefaults(undefined)) === J(representationDefaults()) && J(withRepresentationDefaults(null)) === J(representationDefaults()) && J(withRepresentationDefaults('x')) === J(representationDefaults()) && withRepresentationDefaults({ materials: 'light' }).maxPixelRatio === 2, 'withRepresentationDefaults : absent / piégé = les valeurs d’avant ; partiel = complété');
  check(checkRepresentationSetting('materials', 'light').ok && !checkRepresentationSetting('toString', 1).ok && !checkRepresentationSetting('constructor', 1).ok, 'checkRepresentationSetting : « toString » / « constructor » ne sont pas des réglages');
}

/* ================================================================================================ 3 */
section('3. Serveur : Domain.representationFor ; aucun droit ; équivalence');
{
  const scene = { format: 'xr-vem-scene', version: 1, domain: 'essai', instances: [{ id: 'obj-0', class: 'Chose', label: 'Chose', p: [0, 1, 0] }], assignments: [{ role: 'Participant', who: 'any-player' }] };
  const dom = loadDomainDocs(base(), scene);
  check(dom.hasDeviceRepresentation() && J(dom.representationFor({ kind: 'smartphone', caps: capsFor('smartphone', 'desktop') })) === J({ maxPixelRatio: 1, materials: 'light', animations: 'reduced' }), 'Domain.hasDeviceRepresentation / representationFor : les réglages du smartphone');
  check(J(dom.representationFor(null)) === '{}', 'Domain.representationFor(null) : {}');
  const plain = base(); delete plain.representation;
  const d0 = loadDomainDocs(plain, scene);
  check(!d0.hasDeviceRepresentation() && J(d0.representationFor(sysOf('smartphone'))) === '{}', 'sans bloc : hasDeviceRepresentation faux, rien servi');
  check(J(World && new World({}).domain.representationFor(sysOf('smartphone'))) === '{}' && new World({}).domain.hasDeviceRepresentation() === false, 'sans domaine (monde d’origine) : rien');
  // la représentation ne donne ni ne retire AUCUN droit : mêmes droits avec et sans le bloc
  let same = true;
  const roleDefs = ok.domain.organisation.roles;
  for (const kind of ['computer', 'smartphone', 'tablet', 'xr-headset', 'other']) for (const roles of [['Participant'], ['Admin'], ['Participant', 'Editeur']]) for (const a of ['select', 'setParam', 'a:set', 'addObject', 'hover']) {
    const actor = { kind: 'human', id: 'u1', roles, device: { kind, mode: 'desktop', caps: capsFor(kind, 'desktop') } };
    if (mayDo(actor, a, roleDefs) !== mayDo(actor, a, validateDomain(plain).domain.organisation.roles)) same = false;
  }
  check(same, 'mayDo identique avec et sans representation.byDevice (appareil × rôles × actions)');
  const w = new World({ domain: dom }), w0 = new World({ domain: d0 });
  const u = w.addUser({ name: 'A', token: 'a', conn: null, device: 'desktop', system: { kind: 'smartphone', mode: 'desktop', caps: capsFor('smartphone', 'desktop'), declared: true } });
  const u0 = w0.addUser({ name: 'A', token: 'a', conn: null, device: 'desktop', system: { kind: 'smartphone', mode: 'desktop', caps: capsFor('smartphone', 'desktop'), declared: true } });
  w.objects.get('obj-0').sel = u.id; w0.objects.get('obj-0').sel = u0.id;
  check(J(w.setParam(w.actorOf(u.id), 'obj-0', 'n', 3)) === J(w0.setParam(w0.actorOf(u0.id), 'obj-0', 'n', 3)) && J(w.publicObject(w.objects.get('obj-0'))) === J(w0.publicObject(w0.objects.get('obj-0'))), 'setParam et objet publié identiques avec et sans le bloc : l’état partagé ne dépend pas de la représentation');
  check(!JSON.stringify(dom.describe()).includes('byDevice') && !JSON.stringify(dom.describe()).includes('maxPixelRatio'), 'Domain.describe (envoyé aux clients) ne porte jamais le tableau byDevice : chacun ne reçoit que SES réglages');
}

/* ================================================================================================ 4 */
section('4. Rendu : matériaux légers, animations réduites ou coupées, valeurs du réseau bornées');
{
  const mat = (o) => ({ ...defaultMaterial(), ...o });
  const kinds = (q) => ['standard', 'physical', 'phong', 'toon', 'basic', 'normal', 'shader'].map((t) => createMaterial(mat({ type: t }), q).type);
  check(J(kinds()) === J(kinds('full')) && J(kinds('full')) === J(['MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshPhongMaterial', 'MeshToonMaterial', 'MeshBasicMaterial', 'MeshNormalMaterial', 'ShaderMaterial']), 'qualité complète (ou absente) : les matériaux d’avant, type pour type', J(kinds()));
  check(J(kinds('light')) === J(['MeshLambertMaterial', 'MeshLambertMaterial', 'MeshLambertMaterial', 'MeshToonMaterial', 'MeshBasicMaterial', 'MeshNormalMaterial', 'MeshBasicMaterial']), 'qualité légère : standard, verni et phong → Lambert ; shader personnalisé → couleur unie ; toon, basic, normal inchangés', J(kinds('light')));
  const phys = createMaterial(mat({ type: 'physical', color: '#336699', opacity: 0.5, emissive: '#101010', emissiveIntensity: 2, wireframe: true, side: 'double', clearcoat: 1 }), 'light');
  check(phys.color.getHexString() === '336699' && phys.opacity === 0.5 && phys.transparent === true && phys.emissive.getHexString() === '101010' && phys.emissiveIntensity === 2 && phys.wireframe === true && phys.side === THREE.DoubleSide, 'le matériau léger garde couleur, opacité, émission, filaire et faces', J({ c: phys.color.getHexString(), o: phys.opacity }));
  const sh = createMaterial(mat({ type: 'shader', shader: { ...defaultMaterial().shader, preset: 'hologram', colorA: '#00ffaa' } }), 'light');
  check(sh.color.getHexString() === '00ffaa' && sh.transparent === true && sh.opacity === 0.5 && !('fragmentShader' in sh), 'shader « hologram » : couleur unie (colorA), translucide, plus aucun programme GLSL');
  const orig = new THREE.MeshStandardMaterial({ color: '#abcdef', emissive: '#010203', opacity: 0.8, transparent: true, side: THREE.DoubleSide });
  const lo = lightenOriginal(orig);
  check(lo.isMeshLambertMaterial && lo.color.getHexString() === 'abcdef' && lo.emissive.getHexString() === '010203' && lo.opacity === 0.8 && lo.transparent && lo.side === THREE.DoubleSide, 'matériau d’origine d’un modèle : Lambert, mêmes couleur / émission / opacité / faces');
  check(lightenOriginal(orig) === lo, 'mis en cache : le même matériau d’origine donne le même matériau léger (rien n’est recréé à chaque image)');
  const basic = new THREE.MeshBasicMaterial(); const toon = new THREE.MeshToonMaterial();
  check(lightenOriginal(basic) === basic && lightenOriginal(toon) === toon && lightenOriginal(null) === null, 'un matériau déjà léger, ou absent : renvoyé tel quel');
  const arr = lightenOriginal([orig, basic]);
  check(Array.isArray(arr) && arr[0] === lo && arr[1] === basic, 'un maillage à plusieurs matériaux : chacun traité');

  // SceneObjects : la qualité est locale, jamais écrite dans la description serveur
  const so = new SceneObjects(new THREE.Scene());
  so.clock = () => 3.25;
  const defOf = (id, extra = {}) => ({ ...defaultObject(), id, kind: 'primitive', shape: 'box', p: [1, 1, 1], category: 'animated', anim: { ...defaultAnim(), spin: { on: true, axis: 'y', speed: 90 }, bob: { on: true, amp: 0.2, freq: 1 }, pulse: { on: true, amp: 0.1, freq: 0.25 } }, material: mat({ type: 'physical' }), ...extra });
  const d1 = defOf('o1');
  so.add(d1);
  const it = so.items.get('o1');
  so.update(1);
  const full = { y: it.root.position.y, q: it.root.quaternion.y, s: it.root.scale.x };
  const expected = computeAnim(d1.anim, 3.25);
  check(it.body.material.isMeshPhysicalMaterial && Math.abs(full.y - (it.cur.y + expected.dy)) < 1e-9 && Math.abs(full.s - d1.s * expected.scale) < 1e-6 && full.q !== 0, 'par défaut : matériau verni, mouvements calculés (même résultat que computeAnim)');
  check(so.setRepresentation({ materials: 'full', animations: 'full' }) === false, 'setRepresentation avec les valeurs d’avant : rien ne change (aucune reconstruction)');
  const matBefore = it.mat;
  check(so.setRepresentation({ materials: 'light', animations: 'reduced' }) === true && it.mat !== matBefore && it.mat.isMeshLambertMaterial && it.body.material === it.mat, 'matériaux « light » : le matériau est refait en Lambert et posé sur l’objet');
  so.update(1);
  check(Math.abs(it.root.position.y - full.y) < 1e-9 && Math.abs(it.root.scale.x - full.s) < 1e-9, 'animations « reduced » : les mouvements calculés sont identiques à ceux de l’état complet');
  check(so.setRepresentation({ materials: 'light', animations: 'off' }) === true, 'animations « off »');
  so.update(1);
  check(Math.abs(it.root.position.y - it.cur.y) < 1e-9 && Math.abs(it.root.scale.x - d1.s * it.k) < 1e-9 && it.root.quaternion.y === 0, 'animations « off » : l’objet est immobile (position, échelle, rotation de base)', J({ y: it.root.position.y, cur: it.cur.y }));
  check(so.setRepresentation({ materials: 'full', animations: 'full' }) === true && it.mat.isMeshPhysicalMaterial && so.update(1) === undefined && Math.abs(it.root.position.y - full.y) < 1e-9, 'retour à la qualité complète : verni de nouveau, mouvements de nouveau');
  // un clip de modèle : joué seulement en « full »
  let t = 0; const fake = { setTime: (x) => { t = x; } };
  it.action = {}; it.mixer = fake;
  so.setRepresentation({ materials: 'full', animations: 'reduced' }); t = -1; so.update(1);
  check(t === -1, 'animations « reduced » : le clip du modèle n’est plus avancé');
  so.setRepresentation({ materials: 'full', animations: 'full' }); so.update(1);
  check(t === 3.25, 'animations « full » : le clip suit l’horloge du serveur');
  so.setRepresentation({ materials: 'full', animations: 'off' });
  check(t === 0, 'passage à « off » : le clip est ramené à sa pose de départ (pas figé en pleine action)');
  it.action = null; it.mixer = null;
  // la description reçue du serveur n'est jamais modifiée par la qualité
  check(J(d1.material) === J(mat({ type: 'physical' })) && so.items.get('o1').def === d1, 'la description serveur de l’objet (matériau, animations) est intacte : la qualité est une lecture locale');
  const copy = defOf('o2', { material: mat({ type: 'standard' }) });
  so.setRepresentation({ materials: 'light', animations: 'full' });
  so.add(copy);
  check(so.items.get('o2').mat.isMeshLambertMaterial, 'un objet ajouté APRÈS le réglage est directement en qualité légère');
}

/* ================================================================================================ 5 */
section('5. XMI : aller-retour de representation.byDevice (étiquette JSON representationByDevice)');
{
  const dom = ok.domain;
  const xml = domainToXmi(dom);
  check(/representationByDevice/.test(xml), 'l’export porte representationByDevice (valeur étiquetée du modèle)');
  const back = convertXmi(xml, {});
  check(back.ok && J(back.domain.representation) === J(dom.representation), 'representation.byDevice : aller-retour IDENTIQUE', J(back.domain?.representation));
  check(domainToXmi(back.domain) === xml, 'export → import → export : le même XMI, octet pour octet');
  const plain = base(); delete plain.representation;
  const px = domainToXmi(validateDomain(plain).domain);
  check(!/representationByDevice/.test(px) && !('representation' in convertXmi(px, {}).domain), 'sans le bloc : ni étiquette ni clé (rien de plus dans l’export ni dans le domaine relu)');
  const bad = xml.replace(/representationByDevice="[^"]*"/, 'representationByDevice="{pas du json"');
  const rb = convertXmi(bad, {});
  check(rb.ok && !('representation' in rb.domain) && rb.report.warnings.some((w) => /representationByDevice : JSON invalide/.test(w.message)), 'étiquette en JSON invalide : signalée et ignorée');
  const bad2 = xml.replace(/representationByDevice="[^"]*"/, `representationByDevice="${J({ smartphone: { maxPixelRatio: 99, materials: 'light' }, inconnu: {} }).replace(/"/g, '&quot;')}"`);
  const rb2 = convertXmi(bad2, {});
  check(rb2.ok && validateDomain(rb2.domain).ok && J(rb2.domain.representation?.byDevice?.smartphone) === J({ materials: 'light' }) && !rb2.domain.representation?.byDevice?.inconnu, 'valeur hors bornes / classe inconnue : retirées par la réparation, le domaine produit est valide', J(rb2.domain?.representation));
  const bad3 = xml.replace(/representationByDevice="[^"]*"/, 'representationByDevice="[1,2]"');
  check(!('representation' in convertXmi(bad3, {}).domain) && convertXmi(bad3, {}).report.warnings.some((w) => /objet JSON/.test(w.message)), 'étiquette qui n’est pas un objet : ignorée avec avertissement');
}

/* ================================================================================================ 6 */
section('6. Banc d’essai statique : réglage inconnu = avertissement');
{
  const run = (mut) => {
    const m = JSON.parse(J(base())); mut?.(m);
    const scene = { format: 'xr-vem-scene', version: 1, domain: 'essai', instances: [{ id: 'obj-0', class: 'Chose', label: 'Chose', p: [0, 1, 0] }], assignments: [{ role: 'Participant', who: 'any-player' }] };
    return checkStatic({ model: m, scene }).layers.map((l) => l.result());
  };
  const layer = (r) => r.find((l) => l.id === 'appareils');
  const find = (r, id) => layer(r)?.findings.find((f) => f.code === id);
  const sev = (f) => (f?.level === 'warn' ? 'avertissement' : f?.level);
  const r0 = run();
  check(layer(r0).findings.filter((f) => f.code === 'representation-by-device').length === 4 && !layer(r0).findings.some((f) => f.level === 'error'), 'les quatre entrées sont décrites (information), aucune erreur', J(layer(r0).findings.map((f) => f.code)));
  const r1 = run((m) => { m.representation.byDevice.smartphone.ombres = 'oui'; });
  check(sev(find(r1, 'unknown-representation-setting')) === 'avertissement' && /ombres/.test(find(r1, 'unknown-representation-setting').where) && /maxPixelRatio, xrScale, materials, animations/.test(find(r1, 'unknown-representation-setting').hint ?? find(r1, 'unknown-representation-setting').fix ?? J(find(r1, 'unknown-representation-setting'))), 'réglage inconnu (« ombres » : l’application n’en dessine aucune) : AVERTISSEMENT, réglages connus cités', J(layer(r1).findings.map((f) => f.code)));
  check(r1.find((l) => l.id === 'structure').status !== 'échec', 'et pas un échec de la structure (le domaine reste valide)');
  const r2 = run((m) => { m.representation.byDevice.smartphone = { ombres: 'oui' }; });
  check(sev(find(r2, 'representation-empty')) === 'avertissement', 'entrée sans aucun réglage connu : avertissement');
  const r3 = run((m) => { m.representation.byDevice.other = { materials: 'light' }; });
  check(sev(find(r3, 'representation-kind-undeclared')) === 'avertissement', 'réglages pour une classe qu’aucun appareil déclaré ne porte : avertissement');
  const r4 = run((m) => { m.representation.byDevice.smartphone.maxPixelRatio = 7; });
  const st = r4.find((l) => l.id === 'structure');
  check(st.status === 'échec' && st.findings.some((f) => f.level === 'error' && /maxPixelRatio/.test(f.where + f.message)), 'valeur hors bornes : échec de la structure, erreur précise au chemin du réglage');
  const r5 = run((m) => { delete m.representation; });
  check(!layer(r5).findings.some((f) => /representation/.test(f.code)), 'sans bloc : aucune remarque de représentation (rapport d’avant)');
}

/* ================================================================================================ 7 */
section('7. Exemple versionné docs/guide/exemples/labo-interaction');
{
  const m = JSON.parse(read('docs/guide/exemples/labo-interaction.xrm.json')), s = JSON.parse(read('docs/guide/exemples/labo-interaction.xrs.json'));
  const v = validateDomain(m);
  check(v.ok && v.warnings.length === 0, 'le modèle est valide, sans avertissement', J([v.errors, v.warnings]));
  check(validateScene(s, v.domain).ok, 'la scène est valide');
  check(hasDeviceRepresentation(v.domain) && hasDeviceInteraction(v.domain), 'le modèle déclare la représentation ET l’interaction par appareil');
  const R = (k, md = 'desktop') => representationFor(v.domain, { kind: k, caps: capsFor(k, md) });
  check(J(R('smartphone')) === J({ maxPixelRatio: 1, materials: 'light', animations: 'reduced' }), 'smartphone : résolution 1, matériaux légers, mouvements calculés seulement', J(R('smartphone')));
  check(J(R('tablet')) === J({ maxPixelRatio: 1.5, materials: 'light' }) && J(R('computer')) === '{}', 'tablette : 1,5 et matériaux légers ; ordinateur : rien (rendu d’avant)');
  check(R('xr-headset', 'vr').xrScale === 0.8, 'casque XR : résolution VR à 80 %');
  const kinds = new Set(m.classes.flatMap((k) => [k.representation?.material?.type]).filter(Boolean));
  check(kinds.has('physical') && m.classes.some((k) => k.representation?.category === 'animated' && k.representation.anim), 'l’exemple a de quoi VOIR la différence : un matériau verni et un objet animé');
  const st = checkStatic({ model: m, scene: s }).layers.map((l) => l.result());
  check(st.every((l) => l.status !== 'échec'), 'banc d’essai statique : aucune couche en échec', J(st.map((l) => [l.id, l.status])));
  check(read('docs/guide/06-roles-droits-appareils.md').includes('representation.byDevice'), 'le guide (chapitre 6) présente representation.byDevice');
}

/* ================================================================================================ 8 */
section('8. Analyse statique : un réglage de RENDU seulement, borné, local');
{
  const uses = [];
  for (const f of readdirSync(path.join(ROOT, 'server')).filter((x) => x.endsWith('.js'))) read(`server/${f}`).split(/\r?\n/).forEach((line, i) => { if (/representationFor|representationField|hasDeviceRepresentation|\.representation\.byDevice/.test(line.replace(/\/\/.*$/, ''))) uses.push({ f, n: i + 1, line: line.trim() }); });
  const where = [...new Set(uses.map((u) => u.f))].sort();
  check(J(where) === J(['bench.js', 'domain.js', 'index.js']), 'seuls domain.js (résoudre), index.js (servir) et bench.js (vérifier) lisent la représentation par appareil : ni world.js, ni agents.js, ni le moteur de procédures', J(where));
  const dec = uses.filter((u) => !/^(import|[A-Za-z_, ]+,$)/.test(u.line) && /\b(mayDo|mayWrite|canDo|isEditor|allowed|forbid|authorize|setParam)\b/.test(u.line));
  check(dec.length === 0, 'aucune ligne qui lit la représentation ne décide d’un droit', J(dec));
  const idx = read('server/index.js');
  const recLines = idx.split(/\r?\n/).filter((l) => /rec\.record\(/.test(l));
  check(!recLines.some((l) => /representation/.test(l)), 'aucun rec.record (enregistrement) ne porte la représentation');
  const main = read('public/js/main.js'), scn = read('public/js/scene.js');
  check(/withRepresentationDefaults\(me\.representation\)/.test(main), 'le client relit ce qui arrive du réseau par withRepresentationDefaults (liste blanche + bornes)');
  const fn = main.slice(main.indexOf('function applyRepresentation()'), main.indexOf('controls.onReticle'));
  check(fn.length > 100 && !/net\.send|send\(/.test(fn.replace(/\{ send: false \}/g, '')) && /send: false/.test(fn), 'applyRepresentation n’envoie rien au serveur (la mention dans le journal client est locale : send:false)');
  check(/m\.representation \?\? null/.test(main) && (main.match(/applyRepresentation\(\)/g) ?? []).length >= 4, 'main.js lit `representation` dans welcome, domainChanged et perm, et l’applique');
  check(!/net\.|send\(/.test(scn.slice(scn.indexOf('setRepresentation('), scn.indexOf('updateClip(it) {'))), 'SceneObjects.setRepresentation n’envoie rien');
  check(['main.js', 'scene.js', 'materials.js', 'animation.js'].every((f) => !/\beval\b|new Function/.test(read(`public/js/${f}`).replace(/\/\/.*$/gm, ''))), 'aucun eval ni new Function dans les modules client touchés');
  check(/Math\.min\(devicePixelRatio, cfg\.maxPixelRatio\)/.test(main) && /!renderer\.xr\.isPresenting/.test(main), 'le rapport de pixels est PLAFONNÉ (jamais relevé au-delà de celui d’avant), la résolution XR n’est pas changée en séance');
}

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
