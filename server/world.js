// État partagé : objets interactifs, utilisateurs, couleurs, sélection (autorité serveur).
import { SHAPES, defaultObject, defaultMaterial, defaultAnim, sanitizeObject, sanitizeExp, defaultSettings, sanitizeSettings, LEGACY_CLASS, CLASS_ID } from '../public/js/shared.js';
import { checkValue, coerceValue, getPropValue, setPropValue, actorRef, rolesForSession, ROLE, inactiveRolesOf } from '../public/js/metamodel.js';
import { deviceOf, hasDevice } from '../public/js/system.js';
import { Domain, DomainError } from './domain.js';
import { BehaviorEngine } from './behavior.js';
import { checkConstraints } from './constraints.js';

import { createHash } from 'node:crypto';

export { SHAPES };

/** Identité STABLE d'un joueur (survit à la reconnexion et au redémarrage, contrairement à `u7`) : empreinte de son jeton. */
export const hashToken = (token) => (token ? createHash('sha256').update(String(token)).digest('hex').slice(0, 12) : null);

// Couleurs triées pour que les premiers utilisateurs soient le plus distincts possible.
export const PALETTE = [
  '#ff3b30', // rouge
  '#19d3da', // cyan
  '#ffd60a', // jaune
  '#b45cff', // violet
  '#34d058', // vert
  '#ff9500', // orange
  '#2f80ff', // bleu
  '#ff5fb7', // rose
  '#b6f03c', // citron vert
  '#00b894', // émeraude
  '#c8a2ff', // lavande
  '#ff7a59', // corail
];

export function colorFor(index) {
  if (index < PALETTE.length) return PALETTE[index];
  // Au-delà : angle d'or en HSL
  const h = (index * 137.508) % 360;
  return hslToHex(h, 85, 58);
}

function hslToHex(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const hex = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

/**
 * Fichiers de scène écrits AVANT l'attribut « blocksRay » : un modèle non sélectionnable (ville, sol…) est un décor creux dans lequel on
 * se tient ; s'il arrêtait le rayon, presque tous les objets deviendraient invisibles pour le pointage. On lui garde donc l'ancien
 * comportement (le rayon le traverse) ; l'administrateur peut cocher « Rayon » pour qu'il l'arrête.
 */
const legacyDecor = (raw) => (raw && typeof raw === 'object' && raw.blocksRay === undefined && raw.kind === 'model' && raw.selectable === false ? { ...raw, blocksRay: false } : raw);

export const MAX_OBJECTS = 200;   // limite dure : l'administrateur aussi peut se tromper (ou un script)

/** Les 24 objets d'origine : 3 anneaux, TOUS animés (rotation lente + léger flottement), comme avant l'ajout de l'admin. */
function buildObjects() {
  const objs = [];
  let n = 0;
  const ring = (count, radius, y0, size, phase) => {
    for (let i = 0; i < count; i++) {
      const a = phase + (i / count) * Math.PI * 2;
      const anim = defaultAnim();
      anim.spin = { on: true, axis: 'y', speed: 9 + ((n * 5) % 15) };
      anim.bob = { on: true, amp: 0.04, freq: 0.13 };
      anim.phase = +(((n * 2.399963) % (Math.PI * 2)).toFixed(3));
      objs.push({
        ...defaultObject(),
        id: `obj-${n}`,
        label: `Objet ${n + 1}`,
        shape: SHAPES[n % SHAPES.length],
        p: [+(Math.cos(a) * radius).toFixed(2), +(y0 + (i % 3) * 0.25).toFixed(2), +(Math.sin(a) * radius).toFixed(2)],
        s: size,
        category: 'animated',
        material: defaultMaterial(),
        anim,
      });
      n++;
    }
  };
  ring(8, 3.2, 1.0, 0.28, 0.2);
  ring(10, 6.0, 1.1, 0.36, 0.0);
  ring(6, 9.0, 1.3, 0.5, 0.5);
  return objs;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** L'administrateur agit comme un acteur humain de rôle « Admin » (interfaces d'autorisation : ActorRef + rôles). */
export const ADMIN_ACTOR = Object.freeze({ ...actorRef('human', 'admin'), roles: Object.freeze(rolesForSession({ iface: 'admin' })) });
/** L'interface de monitoring (WebSocket « monitor ») : rôle « Moniteur ». */
export const MONITOR_ACTOR = Object.freeze({ ...actorRef('human', 'monitor'), roles: Object.freeze(rolesForSession({ iface: 'monitor' })) });
/**
 * L'appelant des routes HTTP du monitoring (`/api/rec`, `/api/proc`) : la page de monitoring OU l'administration, indiscernables (même machine, mêmes
 * garde-fous). Ses droits sont donc l'UNION des rôles « Moniteur » et « Admin » (lot 2).
 */
/** Le niveau « modèle » de l'administration (lot 3, rôle MetaAdmin) : banc d'essai, billets de session de test. Un rôle que le modèle ne définit pas n'est pas restreint (comme les autres). */
export const META_ADMIN_ACTOR = Object.freeze({ ...actorRef('human', 'metaadmin'), roles: Object.freeze(rolesForSession({ iface: 'meta' })) });
export const HTTP_MONITOR_ACTOR = Object.freeze({ ...actorRef('human', 'monitor'), roles: Object.freeze([...rolesForSession({ iface: 'monitor' }), ...rolesForSession({ iface: 'admin' })]) });

export class World {
  /** @param {{domain?: Domain}} [opts] `domain` : le modèle chargé (M1 + M0) ; absent = comportement d'avant, classe implicite « Legacy » */
  constructor({ domain = Domain.legacy(), checkConstraints: enforce = true } = {}) {
    this.domain = domain;
    this.users = new Map(); // id -> user
    this.nextId = 1;
    this.tokenColor = new Map(); // token -> couleur (reconnexion = même couleur si libre)
    this.settings = defaultSettings();
    this.editors = new Set();   // empreintes des jetons des joueurs autorisés à utiliser le pupitre 3D (droit donné par l'administrateur)
    this.notes = [];            // remarques de chargement (classe inconnue ramenée à Legacy…) : affichées par index.js
    /** Crochets du moteur de comportements (phase 2). `objectChanged(o, before)` : l'objet vient d'être modifié ; retourne l'acteur qui l'a perdu
     *  (null : personne), ou `undefined` si l'objet n'est pas piloté par une machine (le monde applique alors sa règle d'avant). */
    this.hooks = { objectChanged: null };
    /** Lot M1 : les vues du monde du moteur de comportements en service (index.js les branche) ; à défaut, le monde construit les siennes (constraintViews). */
    this.views = null;
    this.resetObjects();
    if (domain.scene) this.settings = sanitizeSettings(domain.scene.settings, defaultSettings());   // réglages initiaux : ceux de la scène M0
    // lot M1 : l'état initial (scène M0 + objets générés) doit respecter les contraintes IMPOSÉES, sinon le domaine n'est pas chargé (DomainError : chemin + contrainte)
    if (enforce && domain.scene && domain.enforcing) this.assertConstraints('scene');
  }

  /* ------------------------------------------------- contraintes imposées (lot M1) */
  /** Les vues lisibles par les expressions : celles du moteur en service si elles portent sur CE monde et CE domaine, sinon un moteur de vues privé. */
  constraintViews() {
    if (this.views && this.views.world === this && this.views.domain === this.domain) return this.views;
    if (this.ownViews?.domain !== this.domain) {
      // machines compilées si possible (`self.state` = état initial, comme au démarrage) ; une machine invalide est signalée ailleurs : vues sans machine
      try { this.ownViews = new BehaviorEngine({ world: this, domain: this.domain }); }
      catch { this.ownViews = new BehaviorEngine({ world: this, domain: Object.create(this.domain, { model: { value: { ...this.domain.model, machines: [] } } }) }); this.ownViews.domain = this.domain; }
    }
    return this.ownViews;
  }

  /**
   * Violations des contraintes imposées dans l'état ACTUEL du monde. `focus` : identifiants des objets changés (null = tous) ; `all` : toutes (bornées).
   * Rien à contrôler (aucune contrainte imposée) : liste vide, sans aucun calcul.
   */
  constraintViolations({ focus = null, all = false } = {}) {
    if (!this.domain.enforcing) return [];
    return checkConstraints({ enforced: this.domain.enforced, objects: this.objects.values(), focus, views: this.constraintViews(), all });
  }

  /** Premier refus pour l'objet changé `id` : { ok:false, reason:'invalid', cause:'constraint', constraint, detail } ou null. */
  constraintRefusal(id) {
    const v = this.constraintViolations({ focus: new Set([id]) })[0];
    return v ? { ok: false, reason: 'invalid', cause: 'constraint', constraint: v.constraint, entity: v.entity, detail: v.message } : null;
  }

  /**
   * Lève une DomainError si l'état du monde viole une contrainte imposée. `where` : 'scene' (état initial du domaine : chemin `instances[i]` ou `generate`
   * dans la scène M0), 'kept' (monde conservé par un changement de domaine) ou 'saved' (world.json relu au démarrage) : chemin `objects[obj-N]`.
   */
  assertConstraints(where) {
    const bad = this.constraintViolations({ all: true });
    if (!bad.length) return;
    const scene = this.domain.scene;
    const file = where === 'scene' ? this.domain.source?.scene ?? 'M0' : where === 'saved' ? 'world.json' : 'monde conservé';
    throw new DomainError(bad.map((v) => {
      let path = `objects[${v.entity}]`;
      if (where === 'scene') {
        const i = scene?.instances?.findIndex((x) => x.id === v.entity) ?? -1;
        path = i >= 0 ? `instances[${i}]` : `generate (objet généré ${v.entity})`;
      }
      return { file, path, msg: v.message, constraint: v.constraint };
    }));
  }

  /* ------------------------------------------------------------- objets */
  /** Revient à l'état initial : les 24 objets d'origine, ou la scène M0 du domaine. Le compteur d'ids ne redescend JAMAIS (un id n'est jamais réutilisé). */
  resetObjects() {
    const keep = this.nextObj ?? 0;
    if (this.domain.scene) {
      const w = this.domain.initialWorld();
      this.objects = new Map(w.objects.map((raw) => { const o = this.normalize(raw, { ...defaultObject(), id: raw.id, label: raw.label }); return [o.id, o]; }));
      this.nextObj = Math.max(keep, w.nextObj);
      return;
    }
    this.objects = new Map(buildObjects().map((o) => [o.id, { ...o, sel: null }]));
    this.nextObj = Math.max(keep, this.objects.size);
  }

  /* ------------------------------------------------------ changement de domaine à chaud */
  /**
   * Un monde CANDIDAT pour `domain`, construit à part (rien n'est modifié ici) : soit l'état initial du domaine (scène M0 + générateurs, ou les 24
   * objets d'origine sans domaine), soit — `keepFrom` — les objets et réglages d'un monde existant, ramenés dans les classes de `domain`
   * (classe inconnue → Legacy, valeurs invalides ramenées). Si quelque chose doit échouer, c'est ICI, avant que le vrai monde ne soit touché.
   * @param {Domain} domain  @param {{keepFrom?: World}} [opts]
   */
  static candidate(domain, { keepFrom = null, checkConstraints = true } = {}) {
    const w = new World({ domain, checkConstraints });
    if (keepFrom) {
      w.loadJSON(JSON.parse(JSON.stringify(keepFrom.toJSON())));
      if (checkConstraints && domain.enforcing) w.assertConstraints('kept');   // lot M1 : les objets CONSERVÉS doivent aussi respecter les contraintes imposées du nouveau domaine
    }
    return w;
  }

  /**
   * Adopte le domaine, les objets et les réglages d'un monde candidat (voir `candidate`) : seule étape qui modifie ce monde, SANS échec possible
   * (affectations). Les joueurs, les droits d'éditeur et les couleurs restent ; les sélections sont libérées (le candidat n'en a aucune) et les
   * survols effacés (leurs objets n'existent peut-être plus). Le compteur d'identifiants ne redescend jamais.
   */
  adopt(candidate) {
    this.domain = candidate.domain;
    this.objects = candidate.objects;
    this.settings = candidate.settings;
    this.nextObj = Math.max(this.nextObj, candidate.nextObj);
    this.notes = candidate.notes;
    for (const u of this.users.values()) u.hover = [];
  }

  /* ------------------------------------------------------------- classes */
  classOf(o) { return this.domain.classOf(o?.classId); }

  /**
   * Un objet venu d'un fichier ou du réseau → un objet du monde : assaini (sanitizeObject), puis RAMENÉ dans sa classe.
   * Classe inconnue → Legacy ; valeurs absentes → défauts de la classe ; valeurs invalides → ramenées (bornées, sinon défaut).
   */
  normalize(raw, base) {
    const o = { ...sanitizeObject(raw, base), id: base.id, sel: null };
    this.reconcile(o);
    return o;
  }

  /** Met `classId` et les valeurs de l'objet en accord avec sa classe (modifie `o`). */
  reconcile(o) {
    if (o.classId && !this.domain.has(o.classId)) { this.notes.push(`${o.id} : classe « ${o.classId} » absente du domaine → ${LEGACY_CLASS}`); delete o.classId; }
    const cls = this.classOf(o);
    const values = {};
    for (const p of cls.properties) {
      if (p.legacyPath) { if (!cls.lenient) setPropValue(o, p, coerceValue(p, getPropValue(o, p))); continue; }
      values[p.name] = o.values?.[p.name] === undefined ? p.default : coerceValue(p, o.values[p.name]);
    }
    if (Object.keys(values).length) o.values = values; else delete o.values;
  }

  /** Vue envoyée aux clients : l'objet complet (forme, matériau, animation…) + qui le tient. */
  publicObject(o) {
    return JSON.parse(JSON.stringify(o));
  }

  /** Réglages de la scène (zone navigable…). */
  setSettings(patch) {
    this.settings = sanitizeSettings(patch, this.settings);
    return { ...this.settings };
  }

  publicObjects() {
    return [...this.objects.values()].map((o) => this.publicObject(o));
  }

  /** Vue légère pour le monitoring (instantané toutes les 500 ms) : pas de code GLSL ni de matériaux. */
  liteObjects() {
    return [...this.objects.values()].map(({ id, label, shape, kind, category, selectable, p, s, sel, classId }) => ({ id, label, shape, kind, category, selectable, p, s, sel, ...(classId ? { classId } : {}) }));
  }

  /**
   * Ajoute un objet. `partial.classId` (une classe CONCRÈTE du domaine) : l'objet part des valeurs de la classe (représentation, interaction,
   * valeurs), puis `partial` les complète ; sans `classId` : objet de classe Legacy, comme avant.
   * @returns {{ok:boolean, reason?:string, obj?:object}} `partial` est assaini champ par champ.
   */
  addObject(partial, { checkConstraints: enforce = true } = {}) {
    if (this.objects.size >= MAX_OBJECTS) return { ok: false, reason: 'too-many' };
    const want = isObj(partial) && typeof partial.classId === 'string' && partial.classId !== LEGACY_CLASS ? partial.classId : null;
    if (want) {
      const pick = this.domain.pickClass(want);
      if (!pick.ok) return { ok: false, reason: pick.reason };
    }
    const n = this.nextObj++;
    const id = `obj-${n}`, label = `Objet ${n + 1}`;
    const base = want ? this.domain.newObjectBase(want, id, label) : { ...defaultObject(), id, label };
    const o = this.normalize(partial, base);
    if (o.kind === 'model' && !o.model) return { ok: false, reason: 'invalid-model' };
    if (o.kind === 'model' && o.material.type === 'standard' && !(partial?.material?.type)) o.material.type = 'original';
    this.objects.set(o.id, o);
    // lot M1 : un objet neuf qui violerait une contrainte imposée n'est pas ajouté (rien n'est diffusé ; l'identifiant n'a servi à personne : il est rendu)
    if (enforce && this.domain.enforcing) {
      const no = this.constraintRefusal(o.id);
      if (no) { this.objects.delete(o.id); if (this.nextObj === n + 1) this.nextObj = n; return no; }
    }
    return { ok: true, obj: this.publicObject(o) };
  }

  /**
   * Lot M1 : les violations de contraintes imposées qu'il y AURAIT si l'on gardait `keep` (objets du monde) et ajoutait `partials` (comme addObject) :
   * calculé sur un monde à part, ce monde-ci n'est pas touché (génération d'objets : refus atomique avant tout changement). Bornées.
   */
  violationsIfAdded(keep, partials) {
    if (!this.domain.enforcing) return [];
    const tmp = new World({ domain: this.domain, checkConstraints: false });
    tmp.settings = { ...this.settings };
    tmp.objects = new Map(keep.map((o) => [o.id, JSON.parse(JSON.stringify(o))]));
    tmp.nextObj = this.nextObj;
    for (const p of partials) if (!tmp.addObject(p, { checkConstraints: false }).ok) break;
    return tmp.constraintViolations({ all: true });
  }

  /**
   * Contrôle les propriétés de classe qu'un patch (`exp`, `values`) toucherait : elles doivent exister dans la classe, être modifiables par
   * l'acteur (`writableBy`) et — pour une classe du domaine — valides (type, intervalle, énuméré : refus, jamais de correction silencieuse).
   * La classe implicite Legacy garde son comportement d'avant (valeurs bornées sans refus). @returns {{ok:true}|{ok:false, reason:string, detail?:string}}
   */
  checkPatch(o, patch, actor) {
    const cls = this.classOf(o);
    const writes = [];
    if (isObj(patch.exp)) {
      for (const key of ['found', 'level', 'tag']) {
        if (patch.exp[key] === undefined) continue;
        const prop = cls.properties.find((p) => p.legacyPath === `exp.${key}`);
        if (!prop) return { ok: false, reason: 'unknown-property', detail: `${key} : la classe « ${cls.id} » n’a pas cette propriété` };
        writes.push([prop, patch.exp[key]]);
      }
    }
    if (isObj(patch.values)) {
      for (const [name, v] of Object.entries(patch.values)) {
        const prop = cls.properties.find((p) => !p.legacyPath && p.name === name);
        if (!prop) return { ok: false, reason: 'unknown-property', detail: `${name} : la classe « ${cls.id} » n’a pas cette propriété` };
        writes.push([prop, v]);
      }
    }
    for (const [prop, v] of writes) {
      if (!this.mayWrite(actor, prop)) return { ok: false, reason: 'forbidden', detail: `${prop.name} : réservée aux rôles ${prop.writableBy.join(', ') || '(aucun)'}` };
      if (cls.lenient) continue;
      const c = checkValue(prop, v);
      if (!c.ok) return { ok: false, reason: 'invalid', detail: `${prop.name} : ${c.error}` };
    }
    return { ok: true };
  }

  /** @param {object} [actor] qui modifie (par défaut l'administrateur) : ses rôles décident des propriétés qu'il peut écrire. */
  updateObject(id, patch, actor = ADMIN_ACTOR) {
    const o = this.objects.get(id);
    if (!o) return { ok: false, reason: 'unknown-object' };
    const { classId: newClass, ...rest } = isObj(patch) ? patch : {};
    const changeClass = newClass !== undefined && (newClass === LEGACY_CLASS ? !!o.classId : newClass !== o.classId);
    if (changeClass && newClass !== LEGACY_CLASS) {
      const pick = this.domain.pickClass(newClass);
      if (!pick.ok) return { ok: false, reason: pick.reason };
    }
    const check = this.checkPatch(changeClass ? { ...o, classId: newClass === LEGACY_CLASS ? undefined : newClass } : o, rest, actor);
    if (!check.ok) return check;
    const clean = sanitizeObject(rest, o);
    if (clean.kind === 'model' && !clean.model) return { ok: false, reason: 'invalid-model' };
    const before = { selectable: o.selectable };
    const snapshot = this.domain.enforcing ? JSON.parse(JSON.stringify(o)) : null;   // lot M1 : de quoi revenir EXACTEMENT à l'état d'avant (même objet)
    Object.assign(o, clean, { id: o.id });
    if (changeClass) { if (newClass === LEGACY_CLASS) delete o.classId; else o.classId = newClass; }
    this.reconcile(o);
    if (snapshot) {
      // lot M1 : contrôle sur l'état APRÈS changement ; violation → l'objet est remis tel qu'il était (rien n'est diffusé ni libéré)
      const no = this.constraintRefusal(o.id);
      if (no) { for (const k of Object.keys(o)) delete o[k]; Object.assign(o, snapshot); return no; }
    }
    // un objet qui devient non sélectionnable est libéré (le joueur qui le tenait le perd) : par la machine de l'objet si elle en a une
    // (événement property.changed), sinon par la règle d'avant
    let released;
    if (this.hooks.objectChanged) released = this.hooks.objectChanged(o, before);
    if (released === undefined) { released = !o.selectable && o.sel ? o.sel : null; if (released) o.sel = null; }
    return { ok: true, obj: this.publicObject(o), released: released ?? null };
  }

  removeObject(id) {
    const o = this.objects.get(id);
    if (!o) return { ok: false, reason: 'unknown-object' };
    this.objects.delete(id);
    return { ok: true, label: o.label, selectedBy: o.sel };
  }

  /** Remplace tous les objets (import de scène). Les sélections en cours sont perdues.
   *  Les ids de la scène importée sont CONSERVÉS quand ils sont valides et uniques (un export puis un import redonne la même
   *  scène) ; le compteur reste au-dessus du plus grand id : un id n'est jamais réutilisé pour un autre objet. */
  replaceObjects(list) {
    this.objects = new Map();
    let max = this.nextObj;
    for (const raw of list) {
      const m = /^obj-(\d{1,9})$/.exec(typeof raw?.id === 'string' ? raw.id : '');
      let id;
      if (m && !this.objects.has(raw.id)) { id = raw.id; max = Math.max(max, Number(m[1]) + 1); } else id = `obj-${max++}`;
      const base = { ...defaultObject(), id, label: `Objet ${Number(id.slice(4)) + 1}` };
      const o = this.normalize(legacyDecor(raw), base);
      if (o.kind === 'model' && !o.model) continue;
      this.objects.set(id, o);
      if (this.objects.size >= MAX_OBJECTS) break;
    }
    this.nextObj = max;
  }

  /**
   * Remet des objets AVEC leur identifiant (annuler / rétablir une génération d'objets) : un objet dont l'id est déjà pris, ou invalide, est ignoré ;
   * le compteur d'ids ne redescend jamais. @returns {object[]} les objets ajoutés (vue publique)
   */
  restoreObjects(list) {
    const out = [];
    for (const raw of Array.isArray(list) ? list : []) {
      if (this.objects.size >= MAX_OBJECTS) break;
      const m = /^obj-(\d{1,9})$/.exec(typeof raw?.id === 'string' ? raw.id : '');
      if (!m || this.objects.has(raw.id)) continue;
      const o = this.normalize(legacyDecor(raw), { ...defaultObject(), id: raw.id, label: `Objet ${Number(m[1]) + 1}` });
      if (o.kind === 'model' && !o.model) continue;
      this.objects.set(o.id, o);
      this.nextObj = Math.max(this.nextObj, Number(m[1]) + 1);
      out.push(this.publicObject(o));
    }
    return out;
  }

  /** Sérialisation pour la sauvegarde : sans les sélections (état de session). */
  toJSON() {
    const out = { version: 1, nextObj: this.nextObj, settings: this.settings, editors: [...this.editors], objects: [...this.objects.values()].map(({ sel, ...o }) => o) };
    if (this.domain.id) out.domain = this.domain.id;   // le domaine pour lequel ce fichier a été écrit (diagnostic : « world.json » reste lisible sans domaine)
    return out;
  }

  loadJSON(data) {
    if (!data || !Array.isArray(data.objects)) return false;
    this.objects = new Map();
    let max = 0;
    for (const raw of data.objects) {
      const m = /^obj-(\d+)$/.exec(raw?.id ?? '');
      if (!m) continue;
      const base = { ...defaultObject(), id: raw.id, label: raw.label ?? raw.id };
      const o = this.normalize(legacyDecor(raw), base);
      if (o.kind === 'model' && !o.model) continue;
      this.objects.set(o.id, o);
      max = Math.max(max, Number(m[1]) + 1);
    }
    this.nextObj = Math.max(Number(data.nextObj) || 0, max);
    this.settings = sanitizeSettings(data.settings, defaultSettings());
    this.editors = new Set((Array.isArray(data.editors) ? data.editors : []).filter((h) => /^[a-f0-9]{12}$/.test(h)).slice(0, 50));
    return true;
  }

  /* ----------------------------------------------------------- joueurs */
  allocColor(token) {
    const used = new Set([...this.users.values()].map((u) => u.color));
    const prev = token && this.tokenColor.get(token);
    if (prev && !used.has(prev)) return prev;
    let i = 0;
    while (used.has(colorFor(i))) i++;
    const c = colorFor(i);
    if (token) this.tokenColor.set(token, c);
    return c;
  }

  addUser(user) {
    user.id = `u${this.nextId++}`;
    user.color = this.allocColor(user.token);
    user.hash = hashToken(user.token);
    user.hover = [];
    this.users.set(user.id, user);
    return user;
  }

  /**
   * Un AGENT (phase 4) entre dans le monde par la même table de joueurs que les humains : `user.actorKind = 'agent'`. Son identifiant est fixé par
   * le moteur d'agents (stable, distinct de « u<n> » : les humains gardent leurs numéros) ; il n'a ni jeton ni droit d'éditeur.
   * Le genre `agent` n'est attribué QUE par cette méthode : aucun message d'un client ne peut le produire.
   */
  addAgent(user) {
    if (!user?.id || this.users.has(user.id)) return null;
    user.actorKind = 'agent';
    user.token = null;
    user.color = this.allocColor(null);
    user.hash = null;
    user.hover = [];
    this.users.set(user.id, user);
    return user;
  }

  /** La position (x, z) est-elle dans la zone navigable ? (les humains sont bornés par leur client ; les agents, par le serveur) */
  inZone(x, z) {
    return Number.isFinite(x) && Number.isFinite(z) && Math.hypot(x, z) <= this.settings.floorRadius;
  }

  removeUser(id) {
    const released = [];
    for (const o of this.objects.values()) {
      if (o.sel === id) { o.sel = null; released.push(o.id); }
    }
    this.users.delete(id);
    return released;
  }

  publicUser(u) {
    return { id: u.id, name: u.name, color: u.color, device: u.device, ...(u.actorKind === 'agent' ? { agent: true } : {}) };
  }

  /** ex. exercice 3 — change la couleur d'un joueur (liste blanche = palette ; unicité arbitrée par le serveur). */
  setColor(userId, color) {
    const u = this.users.get(userId);
    if (!u) return { ok: false, reason: 'unknown-user' };
    if (!PALETTE.includes(color)) return { ok: false, reason: 'invalid' };
    if (color === u.color) return { ok: false, reason: 'same' };
    for (const other of this.users.values()) if (other.id !== userId && other.color === color) return { ok: false, reason: 'taken' };
    u.color = color;
    if (u.token) this.tokenColor.set(u.token, color);
    return { ok: true, color };
  }

  /* --------------------------------------------------------- droit éditeur */
  isEditor(u) {
    if (u?.forcedRoles) return u.forcedRoles.includes(ROLE.EDITOR);   // lot 3 : session de test, les rôles forcés REMPLACENT ceux de la session (le droit donné par a:grant ne compte pas)
    return !!u?.hash && this.editors.has(u.hash);
  }

  /** @returns {{ok:boolean, changed?:boolean}} */
  setEditor(userId, on) {
    const u = this.users.get(userId);
    if (!u?.hash) return { ok: false };
    const had = this.editors.has(u.hash);
    if (on && !had && this.editors.size >= 50) return { ok: false };
    if (on) this.editors.add(u.hash); else this.editors.delete(u.hash);
    return { ok: true, changed: had !== !!on };
  }

  /* ----------------------------------------------------------- survol */
  /** Objets que le joueur pointe (au plus 3 : deux manettes + souris). Seuls les objets existants et sélectionnables comptent.
   *  @returns {{changed:boolean, ids:string[]}} */
  setHover(userId, ids) {
    const u = this.users.get(userId);
    if (!u) return { changed: false, ids: [] };
    const clean = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string'))].filter((id) => this.objects.get(id)?.selectable !== false && this.objects.has(id)).slice(0, 3);
    const changed = clean.length !== u.hover.length || clean.some((id, i) => id !== u.hover[i]);
    u.hover = clean;
    return { changed, ids: clean };
  }

  /* ----------------------------------------------------------- acteurs */
  /**
   * L'acteur (humain OU agent) d'un joueur connecté : { kind, id, roles, device? }. Les rôles viennent de ses droits (Participant, + Editeur).
   * Lot B : un JOUEUR HUMAIN porte `device` (son appareil déclaré, normalisé ; `null` s'il n'en a pas déclaré) : `Role.deviceKinds` ne s'applique qu'aux acteurs qui ont cette clé.
   * Un agent n'a pas d'appareil (pas de clé : ses rôles sont tenus comme avant) ; il en a un SEULEMENT s'il en simule un (lot D : `AgentClass.simulates`) : ses rôles à `deviceKinds` ne sont alors tenus que depuis cette classe.
   */
  actorOf(userId) {
    const u = this.users.get(userId);
    const a = { ...actorRef(u?.actorKind ?? 'human', userId), roles: u ? this.rolesOf(u) : [] };
    if (u && hasDevice(u)) a.device = deviceOf(u);   // lot D : un agent qui SIMULE un appareil en a un ; un autre non
    return a;
  }

  /** Lot B : les rôles de l'acteur (session + scène) qu'il ne tient PAS à cause de son appareil : `[{ role, deviceKinds }]` (explication d'un refus ; jamais une décision). */
  inactiveRoles(actor) { return this.domain.active ? inactiveRolesOf(this.withAssignments(actor), this.domain.roleDefs) : []; }

  /**
   * Une affectation `who` de la scène (M0, `assignments`) s'applique-t-elle à cet acteur ? Formes : any-player, any-agent, editor, admin, monitor,
   * user:<id>, agent:<id>, name:<pseudo>. Utilisée par le moteur d'activités (rôles d'une étape) ET par les droits d'agir (lot 2).
   */
  whoMatches(who, actor) {
    const u = this.users.get(actor.id);
    switch (who) {
      case 'any-player': return actor.kind === 'human' && !!u;
      case 'any-agent': return actor.kind === 'agent';
      case 'editor': return !!u && this.isEditor(u);
      case 'admin': return actor.kind === 'human' && actor.id === 'admin';
      case 'monitor': return actor.kind === 'human' && actor.id === 'monitor';
      default: {
        const m = /^(user|agent|name):(.+)$/.exec(who);
        if (!m) return false;
        if (m[1] === 'user') return actor.id === m[2];
        if (m[1] === 'agent') return actor.kind === 'agent' && actor.id === m[2];
        return !!u && u.name === m[2];
      }
    }
  }

  /** L'acteur avec TOUS ses rôles : ceux de sa session (actorOf, ou ceux de la référence) PLUS les affectations de la scène du domaine. */
  withAssignments(actor) {
    const roles = [...(actor.roles ?? [])];
    if (this.users.get(actor.id)?.forcedRoles) return { ...actor, roles };   // lot 3 : session de test, rôles forcés = exactement ceux demandés (pas d'affectation de scène en plus)
    for (const a of this.domain.scene?.assignments ?? []) if (!roles.includes(a.role) && this.whoMatches(String(a.who), actor)) roles.push(a.role);
    return { ...actor, roles };
  }

  /**
   * Lot E : les rôles EFFECTIFS de l'acteur, pour `Property.writableBy` : EXACTEMENT ceux de `allowedActions` — rôles de session + affectations de la scène (`withAssignments`),
   * puis le filtre du genre (humain / agent) et de l'appareil (`Role.deviceKinds`, lot B) de `Domain.rolesOf`. Sans domaine : les rôles de la référence, tels quels.
   */
  effectiveRolesOf(actor) { return this.domain.rolesOf(this.withAssignments(actor)); }

  /** Lot E : `Property.writableBy`, appliqué aux rôles effectifs (voir effectiveRolesOf) : la même résolution que `mayDo`. La règle du propriétaire et `editableOn` restent des contrôles à part. */
  mayWrite(actor, prop) { return this.domain.mayWrite(this.withAssignments(actor), prop); }

  /** `Role.allowedActions` (lot 2) : l'acteur — joueur, agent ou interface — peut-il faire cette action ? Rôles de session + affectations de la scène ; voir Domain.mayDo. */
  mayDo(actor, action) { return !this.domain.active || this.domain.mayDo(this.withAssignments(actor), action); }

  /** Les actions effectives d'un acteur, pour les clients : `null` = toutes, sinon la liste (vide = aucune). */
  actionsOf(actor) { return this.domain.active ? this.domain.actionsOf(this.withAssignments(actor)) : null; }

  /** Rôles d'un joueur connecté, tels que le modèle les nomme (voir metamodel.js : rolesForSession). */
  rolesOf(u) {
    if (u?.forcedRoles) return [...u.forcedRoles];   // lot 3 : billet de session de test, les rôles forcés REMPLACENT ceux de la session
    const roles = rolesForSession({ iface: 'player', editor: this.isEditor(u) });
    if (u?.actorKind === 'agent') for (const r of u.extraRoles ?? []) if (!roles.includes(r)) roles.push(r);   // rôle supplémentaire d'un agent (scène : agents[].role)
    return roles;
  }

  /* ------------------------------------------------- paramètres d'expérimentation */
  /**
   * Un acteur modifie une propriété de l'objet QU'IL TIENT (le serveur vérifie : l'interface ne fait pas foi).
   * La propriété doit exister dans la classe de l'objet, l'acteur doit avoir un rôle de `writableBy`, la valeur doit convenir (type,
   * intervalle, énuméré) : sinon refus. La règle « seul le propriétaire » reste ici jusqu'à la phase 2 (elle deviendra une garde de machine).
   * @param {string|{kind:string,id:string,roles?:string[]}} who  identifiant d'un joueur connecté, ou un ActorRef avec ses rôles
   * @returns {{ok:boolean, reason?:string, detail?:string, obj?:object, key?:string, value?:any}}
   */
  setParam(who, objId, key, value) {
    const actor = typeof who === 'string' ? this.actorOf(who) : who;
    const o = this.objects.get(objId);
    if (!o) return { ok: false, reason: 'unknown-object' };
    if (o.sel !== actor.id) return { ok: false, reason: 'not-owner' };
    const cls = this.classOf(o);
    const prop = cls.properties.find((p) => p.name === key);
    if (!prop) return { ok: false, reason: 'invalid' };
    if (!this.mayWrite(actor, prop)) return { ok: false, reason: 'forbidden', detail: `${prop.name} : réservée aux rôles ${prop.writableBy.join(', ') || '(aucun)'}` };
    // lot C : `Property.editableOn` — exige des capacités de l'appareil DÉCLARÉ. Vérifié APRÈS le droit de rôle : la cause « capability » n'est donnée que si le rôle l'aurait permis.
    // Une restriction, jamais un droit : sans appareil déclaré (client ancien) ou sans la capacité, refus ; un agent ou une interface n'ont pas d'appareil (comme avant).
    const ed = this.domain.mayEditOn(actor, prop);
    if (!ed.ok) return { ok: false, reason: 'forbidden', cause: 'capability', property: prop.name, needs: ed.needs, missing: ed.missing, detail: `${prop.name} : exige la capacité ${ed.needs.join(' + ')}, que cet appareil n'a pas` };
    let next;
    if (cls.lenient && prop.legacyPath) next = sanitizeExp({ [key]: value }, o.exp)[key];   // classe implicite : valeur bornée / ignorée, comme avant
    else {
      const c = checkValue(prop, value);
      if (!c.ok) return { ok: false, reason: 'invalid', detail: `${prop.name} : ${c.error}` };
      next = c.value;
    }
    // Réglage ACCEPTÉ (propriétaire, droit, valeur valide) mais identique à la valeur actuelle : refusé comme modification (`ok:false`, rien n’est écrit
    // ni diffusé) ; l’objet et la valeur sont rendus pour que le moteur d’activités sache que l’acteur A bien agi (étape `Evaluer` d’un objet déjà « trouvé »)
    if (sameJson(next, getPropValue(o, prop))) return { ok: false, reason: 'unchanged', obj: this.publicObject(o), key, value: next };
    const prev = getPropValue(o, prop);
    setPropValue(o, prop, next);
    if (this.domain.enforcing) {
      // lot M1 : contrainte IMPOSÉE contrôlée sur l'état APRÈS réglage ; violation → la valeur d'avant est remise, rien n'est diffusé ni enregistré comme réglage
      const no = this.constraintRefusal(o.id);
      if (no) { setPropValue(o, prop, prev); return { ...no, property: prop.name }; }
    }
    return { ok: true, obj: this.publicObject(o), key, value: next };
  }

  /* ---------------------------------------------------------- pointage de joueurs */
  /** `userId` pointe son rayon sur le joueur `targetId` (ou sur personne : null). @returns {{changed:boolean, prev:string|null, target:string|null}} */
  setPointing(userId, targetId) {
    const u = this.users.get(userId);
    if (!u) return { changed: false, prev: null, target: null };
    const target = typeof targetId === 'string' && targetId !== userId && this.users.has(targetId) ? targetId : null;
    const prev = u.pointing ?? null;
    u.pointing = target;
    return { changed: prev !== target, prev, target };
  }

  /** Les joueurs qui pointent actuellement `targetId`. */
  pointersOf(targetId) {
    return [...this.users.values()].filter((u) => u.pointing === targetId).map((u) => u.id);
  }

  /* --------------------------------------------------------- sélection */
  /** @returns {{ok:boolean, reason?:string, owner?:string}} */
  select(userId, objId) {
    const o = this.objects.get(objId);
    if (!o) return { ok: false, reason: 'unknown-object' };
    if (o.selectable === false) return { ok: false, reason: 'not-selectable' };   // décor : refusé même si un client modifié l'envoie
    if (o.sel === userId) return { ok: false, reason: 'already-selected' };
    // mode « exclusive » : refus si déjà pris ; mode « takeover » (défaut) : le DERNIER qui sélectionne prend l'objet
    if (o.sel && this.settings.selectionMode === 'exclusive') return { ok: false, reason: 'busy', owner: o.sel };
    const prev = o.sel;
    o.sel = userId;
    return { ok: true, prev: prev ?? null };
  }

  deselect(userId, objId) {
    const o = this.objects.get(objId);
    if (!o) return { ok: false, reason: 'unknown-object' };
    if (o.sel !== userId) return { ok: false, reason: o.sel ? 'not-owner' : 'not-selected', owner: o.sel };
    o.sel = null;
    return { ok: true };
  }
}
