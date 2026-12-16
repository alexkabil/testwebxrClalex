// Domaine chargé par le serveur (phase 1) : un modèle M1 (.xrm.json) et sa scène M0 (.xrs.json), validés, indexés, héritage résolu.
// Sans domaine (option DOMAIN absente), `Domain.legacy()` fournit la seule classe implicite « Legacy » : le comportement est celui d'avant.
//
// Ce module ne contient AUCUNE règle de jeu : il répond à « quelle est cette classe ? », « cet acteur peut-il écrire cette propriété ? »,
// « à quoi ressemble un objet neuf de cette classe ? ». Les règles (sélection, propriété, rayon…) restent dans world.js jusqu'à la phase 2.
import fs from 'node:fs';
import path from 'node:path';
import {
  validateDomain, validateScene, resolveClass, instantiate, buildWorld, legacyClass, describeClass, effectiveRoles, canWriteProp, mayDo, actionsOf, CONTROLLED_ACTIONS, interactionFor, hasDeviceInteraction, missingCaps, representationFor, hasDeviceRepresentation,
} from '../public/js/metamodel.js';
import { LEGACY_CLASS, defaultObject, sanitizeObject } from '../public/js/shared.js';
import { validateGeneratorDecl, expandScene, expandedScene, describeGenerators } from './generators.js';
import { compileEnforced } from './constraints.js';

/** Erreur de modèle : arrêt franc, jamais un état à moitié chargé. `errors` = [{ file, path, msg }]. */
export class DomainError extends Error {
  constructor(errors) {
    super(`Erreur de modèle :\n${errors.map((e) => `  ${e.file ? `${e.file} — ` : ''}${e.path ? `${e.path} : ` : ''}${e.msg}`).join('\n')}`);
    this.name = 'DomainError';
    this.errors = errors;
  }
}

export class Domain {
  /** @param {{model:object|null, scene:object|null, source?:{model:string,scene:string}}} p  documents DÉJÀ validés (ou null : classe Legacy seule) */
  constructor({ model = null, scene = null, source = null, generated = null } = {}) {
    this.model = model;
    this.scene = scene;
    this.source = source;
    this.generated = generated;   // phase 5 : { instances, reports } des entrées `generate[]` de la scène, exécutées au chargement (déterministe)
    this.id = model?.id ?? null;
    this.name = model?.name ?? null;
    this.roleDefs = model ? model.organisation.roles : null;
    this.classes = new Map();
    for (const k of model?.classes ?? []) this.classes.set(k.id, resolveClass(model, k.id));
    this.legacy = legacyClass();
    this.enforced = compileEnforced(model);   // lot M1 : contraintes IMPOSÉES (classe → liste) ; vide sans `enforceConstraints` (rien ne change)
  }

  /** Lot M1 : au moins une contrainte imposée ? (Sinon aucun contrôle n'a lieu : comportement d'avant.) */
  get enforcing() { return this.enforced.size > 0; }

  static legacy() { return new Domain(); }

  /** Un domaine chargé (≠ mode « sans option »). */
  get active() { return this.model !== null; }

  /** Cette classe existe-t-elle ? (« Legacy » existe toujours.) */
  has(classId) { return classId === LEGACY_CLASS || this.classes.has(classId); }

  /** Classe résolue d'un objet : `classId` absent ou inconnu → Legacy. */
  classOf(classId) { return (classId && this.classes.get(classId)) || this.legacy; }

  /** Classes qu'on peut instancier (concrètes). `forPlayers` : sans les décors non sélectionnables (le pupitre n'en ajoute pas). */
  instantiable({ forPlayers = false } = {}) {
    return [...this.classes.values()].filter((k) => !k.abstract && (!forPlayers || k.interaction.selectable !== false));
  }

  /** @returns {{ok:true, cls:object}|{ok:false, reason:string}} */
  pickClass(classId, { forPlayers = false } = {}) {
    if (typeof classId !== 'string' || !this.classes.has(classId)) return { ok: false, reason: 'unknown-class' };
    const cls = this.classes.get(classId);
    if (cls.abstract) return { ok: false, reason: 'abstract-class' };
    if (forPlayers && cls.interaction.selectable === false) return { ok: false, reason: 'unknown-class' };
    return { ok: true, cls };
  }

  /** Un objet NEUF de cette classe, aux valeurs par défaut de la classe (représentation, interaction, valeurs), avant sanitizeObject. */
  newObjectDef(classId, { id, label } = {}) {
    const def = instantiate(this.model, { id: id ?? 'obj-0', class: classId, ...(label ? { label } : {}) });
    return def;
  }

  /** L'objet neuf, assaini, prêt à recevoir les champs demandés par l'appelant. */
  newObjectBase(classId, id, label) {
    const base = { ...defaultObject(), id, label };
    return { ...sanitizeObject(this.newObjectDef(classId, { id, label }), base), id };
  }

  /** Le monde initial décrit par M1 + M0 (format de world.json) : les objets GÉNÉRÉS par `generate[]` d'abord, puis les instances explicites. */
  initialWorld() { return this.scene ? buildWorld(this.model, expandedScene(this.scene, this.generated?.instances ?? [])) : null; }

  /** Les générateurs du modèle, tels que l'administration les affiche (paramètres déclarés, graine, présence dans la scène). */
  generators() { return describeGenerators(this.model, this.scene); }

  /* ---------------------------------------------------------------- autorisations */
  /** Rôles effectifs d'un acteur (humain OU agent) dans ce domaine. @param {{kind:string,id:string,roles?:string[]}} actor */
  rolesOf(actor) { return effectiveRoles(actor, this.roleDefs); }

  /** `Property.writableBy`, appliqué : l'acteur tient-il au moins un des rôles autorisés (compte tenu de leur genre humain / agent) ? */
  mayWrite(actor, prop) { return canWriteProp(prop, this.rolesOf(actor)); }

  /**
   * `Role.allowedActions`, appliqué (lot 2) : l'acteur (humain OU agent) peut-il faire cette action ? UNE seule fonction pour les joueurs, les agents,
   * l'administration et le monitoring. Liste absente ou vide = tout ; non vide = ces actions ; union entre les rôles de l'acteur ; sans domaine : tout.
   * Les messages d'infrastructure (hello, pose, log, ping, stats, mode) ne sont jamais contrôlés ; `a:domain` n'est jamais refusé à un administrateur.
   * S'AJOUTE à `writableBy` (droit sur une propriété) et à la règle du propriétaire de `setParam` (world.js) : elles restent.
   */
  mayDo(actor, action) { return mayDo(actor, action, this.roleDefs); }

  /** Actions effectives d'un acteur pour les clients : `null` = tout, sinon la liste (vide = rien). */
  actionsOf(actor) { return actionsOf(actor, this.roleDefs); }

  /** Lot B : les rôles qui ne sont tenus que depuis certains appareils (`deviceKinds` non vide) : [{ id, deviceKinds }]. */
  deviceRoles() { return (this.roleDefs ?? []).filter((r) => r.deviceKinds?.length).map((r) => ({ id: r.id, deviceKinds: [...r.deviceKinds] })); }
  /** Lot B : ce domaine restreint-il des rôles par appareil ? (Sinon l'appareil d'un joueur ne change jamais ses droits : aucun travail de plus.) */
  hasDeviceRoles() { return (this.roleDefs ?? []).some((r) => r.deviceKinds?.length); }

  /**
   * Lot C : `Property.editableOn`, appliqué. Une propriété dont l'écriture EXIGE des capacités d'appareil n'est modifiable (par setParam) que depuis un appareil DÉCLARÉ qui les a toutes.
   * C'est une RESTRICTION qui s'ajoute à `writableBy` et à la règle du propriétaire : elle ne donne jamais un droit. Un acteur sans clé `device` (agent, interface) n'est pas concerné
   * (comme pour `Role.deviceKinds`) ; un joueur dont l'appareil n'est pas déclaré (`device: null`, client ancien) n'a aucune capacité : refusé (échec fermé).
   * Sans `editableOn` : toujours permis ici (la règle d'avant ne vivait que dans l'interface).
   * @returns {{ok:boolean, needs?:string[], missing?:string[]}}
   */
  mayEditOn(actor, prop) {
    const needs = Array.isArray(prop?.editableOn) ? prop.editableOn : [];
    if (!needs.length || !actor || actor.device === undefined) return { ok: true };
    const missing = missingCaps(prop, actor.device?.caps);
    return missing.length ? { ok: false, needs: [...needs], missing } : { ok: true };
  }

  /** Lot C : des propriétés du domaine exigent-elles des capacités d'appareil ? (Sinon l'appareil d'un joueur ne change jamais ce qu'il peut régler.) */
  hasEditableOn() { return [...this.classes.values()].some((k) => k.properties.some((p) => p.editableOn?.length)); }

  /** Lot C : ce domaine déclare-t-il des réglages d'interaction par appareil (`interaction.byDevice`) ? */
  hasDeviceInteraction() { return hasDeviceInteraction(this.model); }

  /** Lot C : les réglages d'interaction servis à un appareil DÉCLARÉ (`{ kind, caps }` ; `null` : aucun). Partiels et bornés ; `{}` sans `byDevice` : le comportement d'avant. */
  interactionFor(system) { return this.active ? interactionFor(this.model, system) : {}; }

  /** Lot E : ce domaine déclare-t-il des réglages de représentation (qualité du rendu) par appareil (`representation.byDevice`) ? */
  hasDeviceRepresentation() { return hasDeviceRepresentation(this.model); }

  /** Lot E : les réglages de représentation servis à un appareil DÉCLARÉ (`{ kind, caps }` ; `null` : aucun). Même résolution que l'interaction ; partiels et bornés ; `{}` sans `byDevice` : le rendu d'avant. */
  representationFor(system) { return this.active ? representationFor(this.model, system) : {}; }

  /** Les rôles restreints du domaine (liste non vide), pour le journal de démarrage : [{ id, count, known }]. */
  restrictedRoles() {
    return (this.roleDefs ?? []).filter((r) => r.allowedActions.length).map((r) => ({ id: r.id, count: r.allowedActions.length, known: r.allowedActions.filter((a) => CONTROLLED_ACTIONS.includes(a)).length }));
  }

  /* ---------------------------------------------------------------- vue client */
  /** Ce que les clients reçoivent (welcome, admin:init) : propriétés et interaction de chaque classe, jamais la représentation. */
  describe() {
    const classes = { [LEGACY_CLASS]: describeClass(this.legacy) };
    for (const [id, k] of this.classes) classes[id] = describeClass(k);
    return {
      id: this.id, name: this.name, active: this.active, classes,
      instantiable: this.instantiable().map((k) => ({ id: k.id, name: k.name, selectable: k.interaction.selectable !== false })),
      roles: (this.roleDefs ?? []).map((r) => ({ id: r.id, actorKind: r.actorKind, ...(r.deviceKinds?.length ? { deviceKinds: [...r.deviceKinds] } : {}) })),
    };
  }
}

/* ------------------------------------------------------------------ chargement */
/** Lecteur par défaut (démarrage, outils) : le fichier tel quel. Le rechargement à chaud injecte un lecteur borné et confiné (domainlib.js). */
const plainRead = (file) => fs.readFileSync(file, 'utf8');

function readJson(file, kind, read = plainRead) {
  let text;
  try { text = read(file); } catch (e) { throw new DomainError([{ file, msg: e.code === 'ENOENT' ? `${kind} introuvable` : `${kind} illisible (${e.message})` }]); }
  try { return JSON.parse(text.replace(/^﻿/, '')); } catch (e) { throw new DomainError([{ file, msg: `JSON invalide : ${e.message}` }]); }
}

/** Le chemin de la scène associée à un modèle : même nom de base, `.xrm.json` → `.xrs.json`. */
export function sceneFileFor(modelFile) {
  return /\.xrm\.json$/i.test(modelFile) ? modelFile.replace(/\.xrm\.json$/i, '.xrs.json') : modelFile.replace(/(\.json)?$/i, '.xrs.json');
}

/**
 * Charge et VALIDE un modèle (M1) et sa scène (M0). Toute erreur → DomainError (chemin JSON + cause) : on ne démarre jamais avec un
 * modèle à moitié chargé. @returns {Domain}
 */
export function loadDomainFiles(modelFile, sceneFile = sceneFileFor(modelFile), { read } = {}) {
  const mj = readJson(modelFile, 'modèle (M1)', read);
  const m = validateDomain(mj);
  if (!m.ok) throw new DomainError(m.errors.map((e) => ({ file: modelFile, ...e })));
  const sj = readJson(sceneFile, 'scène (M0)', read);
  return buildDomain(m, validateScene(sj, m.domain), { model: modelFile, scene: sceneFile });
}

/** Comme loadDomainFiles, depuis des documents déjà lus (tests, outils). */
export function loadDomainDocs(modelJson, sceneJson, source = { model: 'M1', scene: 'M0' }) {
  const m = validateDomain(modelJson);
  if (!m.ok) throw new DomainError(m.errors.map((e) => ({ file: source.model, ...e })));
  return buildDomain(m, validateScene(sceneJson, m.domain), source);
}

function buildDomain(m, s, source) {
  const errors = [];
  if (!s.ok) errors.push(...s.errors.map((e) => ({ file: source.scene, ...e })));
  m.domain.classes.forEach((k, i) => { if (k.id === LEGACY_CLASS) errors.push({ file: source.model, path: `classes[${i}].id`, msg: `« ${LEGACY_CLASS} » est le nom de la classe implicite des objets sans classe : choisissez un autre identifiant` }); });
  // phase 5 : les générateurs du modèle sont validés (paramètres, classes, expressions) puis les entrées `generate[]` de la scène EXÉCUTÉES ici : un
  // générateur invalide, ou un placement impossible, arrête le serveur avec une erreur précise (jamais un monde tronqué)
  if (!errors.length) m.domain.generators.forEach((g, i) => errors.push(...validateGeneratorDecl(m.domain, g, { path: `generators[${i}]` }).errors.map((er) => ({ file: source.model, ...er }))));
  let generated = null;
  if (!errors.length) {
    const x = expandScene(m.domain, s.scene, { floorRadius: s.scene.settings.floorRadius });
    if (x.ok) generated = x; else errors.push(...x.errors.map((er) => ({ file: source.scene, ...er })));
  }
  if (errors.length) throw new DomainError(errors);
  const domain = new Domain({ model: m.domain, scene: s.scene, source, generated });
  domain.warnings = [...m.warnings.map((w) => ({ file: source.model, ...w })), ...s.warnings.map((w) => ({ file: source.scene, ...w }))];
  return domain;
}

/** Résout l'option DOMAIN : chemin absolu, ou relatif au dossier courant puis à la racine du projet. */
export function resolveDomainPath(p, root) {
  const direct = path.resolve(p);
  if (fs.existsSync(direct)) return direct;
  const fromRoot = path.resolve(root, p);
  return fs.existsSync(fromRoot) ? fromRoot : direct;
}
