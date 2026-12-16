// Import / export XMI (UML 2.x) ↔ domaine XR-VEM (.xrm.json) — PHASE 1b. Spécification du profil UML : docs/08-profil-uml-et-import-xmi.md.
//
//   convertXmi(texte | octets, options)  → { ok, domain, scene, report }     XMI → M1 (+ scène M0 vide ou de démonstration)
//   domainToXmi(domaine, options)        → texte XMI                          M1 → XMI (exporteur minimal, pour le « round-trip »)
//   formatReport(report)                 → texte lisible (français)
//
// Principes
//   - TOLÉRANT : ce qui n'est pas compris est ignoré et signalé dans le rapport ; aucune exception ne sort de convertXmi sur un document
//     inattendu (XML refusé → { ok:false, report.errors }). Le domaine produit passe TOUJOURS validateDomain, sinon il n'est pas produit.
//   - SÛR : XML analysé par tools/xml-safe.mjs (pas de DTD, pas d'entité, bornes) ; aucune URL ni `href` n'est suivi ; tous les
//     identifiants du résultat sont REBÂTIS (sanitizeId) ; aucun objet reçu n'est recopié, tout passe par des Map et des constructions neuves.
//   - Les gardes, contraintes et conditions importées restent des TEXTES (l'évaluateur est la phase 2).
import { parseXml, textOf, XmlError, LIMITS as XML_LIMITS } from './xml-safe.mjs';
import {
  validateDomain, FORMAT_DOMAIN, FORMAT_SCENE, VERSION, M_LIMITS, PROPERTY_TYPES, EVENT_KINDS, ACTION_KINDS, ACTOR_KINDS, ROLE,
  PROPERTY_DISPLAYS, LEGACY_PATHS, checkValue, AGENT_MODES, AGENT_LOCOMOTIONS, standardRoles, DEVICE_KINDS, DEVICE_CAPS,
} from '../public/js/metamodel.js';
import { SHAPES, CATEGORIES } from '../public/js/shared.js';

export const PROFILE_NS = 'http://xr-multi.local/profile/xr-vem/1.0';
const UML_NS = 'http://www.eclipse.org/uml2/5.0.0/UML';
const XMI_NS_OUT = 'http://www.omg.org/spec/XMI/20131001';
export const STANDARD_ROLES = standardRoles();   // lot 2 : listes d’actions complètes (public/js/metamodel.js), partagées avec la rétro-modélisation

/** Les stéréotypes du profil XR-VEM (clé normalisée : minuscules, sans espaces ni `_`), avec le métaclasse UML visé. */
export const STEREOTYPES = {
  entityclass: { name: 'entityClass', base: 'Class' },
  roleclass: { name: 'roleClass', base: ['Class', 'Interface'] },
  agentclass: { name: 'agentClass', base: 'Class' },
  systemuser: { name: 'systemUser', base: ['Class', 'Actor'] },   // lot B : un appareil de l'utilisateur-système (classe d'appareil : kind + capacités)
  xrproperty: { name: 'xrProperty', base: 'Property' },
  topologicalproperty: { name: 'topologicalProperty', base: 'Property' },
  composition: { name: 'composition', base: 'Association' },
  physicallylinked: { name: 'physicallyLinked', base: 'Association' },
  xrmachine: { name: 'xrMachine', base: 'StateMachine' },
  xrdomain: { name: 'xrDomain', base: 'Model' },
};
const normKey = (s) => String(s).toLowerCase().replace(/[\s_\-]/g, '');

/** Propriétés étiquetées connues, par stéréotype (les autres sont signalées « étiquette inconnue »). */
export const TAGS = {
  entityclass: ['displayName', 'description', 'machine', 'selectable', 'blocksRay', 'hoverable', 'morph', 'representation', 'shape', 'scale', 'category', 'color', 'model', 'stereotypes', 'enforceConstraints'],
  roleclass: ['actorKind', 'description', 'deviceKinds'],
  systemuser: ['deviceKind', 'capabilities', 'tags', 'description'],
  agentclass: ['perceptionRadius', 'perceptionFov', 'behavior', 'languages', 'description', 'mode', 'locomotion', 'speed', 'simulates'],
  xrproperty: ['label', 'unit', 'type', 'min', 'max', 'writableBy', 'editableOn', 'observable', 'display', 'legacyPath', 'valueLabels'],
  topologicalproperty: ['axis'],
  composition: [], physicallylinked: [],
  xrmachine: ['status', 'description'],
  xrdomain: ['domainId', 'displayName', 'description', 'interactionByDevice', 'representationByDevice'],
};

/* ====================================================================== outils */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (o) => JSON.parse(JSON.stringify(o));
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const stripAccents = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Nom UML libre → identifiant XR-VEM (/^[A-Za-z][A-Za-z0-9_-]{0,39}$/). Déterministe, jamais vide, jamais `__proto__`
 * (le premier caractère est une lettre). Renvoie `null` si rien d'exploitable n'est fourni.
 */
export function sanitizeId(name, fallback = null) {
  let s = stripAccents(String(name ?? '')).replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^[^A-Za-z]+/, '').replace(/_+$/, '').slice(0, 40);
  if (!s) s = fallback ?? '';
  return s || null;
}

/** Texte affichable : sans caractères de contrôle ni « < > » (readText du métamodèle). */
const safeText = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/</g, '‹').replace(/>/g, '›').trim().slice(0, max);
/** Expression : « < » et « > » permis (comparaisons) ; renvoie null si trop longue (on n'en garde JAMAIS un début). */
const exprText = (v, max = M_LIMITS.expr) => { const t = String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim(); return t.length > max ? null : t; };

const parseBool = (v) => { const t = String(v ?? '').trim().toLowerCase(); return ['true', '1', 'yes', 'oui', 'vrai'].includes(t) ? true : ['false', '0', 'no', 'non', 'faux'].includes(t) ? false : undefined; };
const parseNum = (v) => { if (v === undefined || String(v).trim() === '') return undefined; const n = Number(v); return Number.isFinite(n) ? n : undefined; };
const splitList = (v) => (v === undefined ? undefined : String(v).split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean));

const xmiType = (el) => { const t = el.attrs.get('xmi:type'); return t ? t.slice(t.lastIndexOf(':') + 1) : null; };
const xmiId = (el) => el.attrs.get('xmi:id') ?? null;
const idrefOf = (el) => el.attrs.get('xmi:idref') ?? null;
const kids = (el, name) => el.children.filter((c) => c.name === name);
const kid = (el, name) => el.children.find((c) => c.name === name) ?? null;

/* ================================================================ rapport */
class Report {
  constructor() {
    this.ok = false; this.source = {}; this.profile = { applied: false, stereotypes: {}, foreignNamespaces: [], otherStereotypes: [] };
    this.summary = {}; this.converted = []; this.ignored = new Map(); this.missingStereotypes = []; this.warnings = []; this.repairs = []; this.errors = []; this.notes = [];
  }
  warn(code, message, where = null, line = null) { if (this.warnings.length < 300) this.warnings.push({ code, message, ...(where ? { where } : {}), ...(line ? { line } : {}) }); else this.truncated = true; }
  note(message) { if (this.notes.length < 100) this.notes.push(message); }
  ignore(type, reason, name = null, line = null) {
    const k = `${type}|${reason}`;
    const e = this.ignored.get(k) ?? { type, reason, count: 0, examples: [] };
    e.count++;
    if (name && e.examples.length < 5 && !e.examples.some((x) => x.name === name)) e.examples.push({ name, ...(line ? { line } : {}) });
    this.ignored.set(k, e);
  }
  convert(kind, id, from = null) { if (this.converted.length < 500) this.converted.push({ kind, id, ...(from && from !== id ? { from } : {}) }); }
  toJSON() {
    return {
      ok: this.ok, source: this.source, profile: this.profile, summary: this.summary,
      converted: this.converted, ignored: [...this.ignored.values()], missingStereotypes: this.missingStereotypes,
      warnings: this.warnings, repairs: this.repairs, errors: this.errors, notes: this.notes,
    };
  }
}

/* ============================================================== XMI → domaine */
const PRIMITIVES = new Map([
  ['boolean', 'bool'], ['bool', 'bool'],
  ['integer', 'int'], ['int', 'int'], ['long', 'int'], ['short', 'int'], ['byte', 'int'], ['natural', 'int'], ['unlimitednatural', 'int'],
  ['real', 'float'], ['double', 'float'], ['float', 'float'], ['number', 'float'], ['decimal', 'float'],
  ['string', 'string'], ['text', 'string'], ['char', 'string'], ['character', 'string'],
  ['color', 'color'], ['colour', 'color'],
]);

/** Les corps de texte d'un élément UML (OpaqueExpression / OpaqueBehavior / Comment) : premier `body`, sinon attribut `value` ou `body`. */
function bodyOf(el) {
  if (!el) return '';
  const b = kid(el, 'body');
  if (b) return textOf(b);
  const spec = kid(el, 'specification');
  if (spec) return bodyOf(spec);
  return (el.attrs.get('value') ?? el.attrs.get('body') ?? '').trim();
}
const commentOf = (el) => bodyOf(kids(el, 'ownedComment')[0]);

/** Étiquettes d'une application de stéréotype : attributs (hors xmi:* et base_*) + sous-éléments à texte simple. */
function readTags(app) {
  const tags = new Map();
  for (const [k, v] of app.attrs) if (!k.startsWith('xmi:') && !k.startsWith('base_')) tags.set(k, v);
  for (const c of app.children) if (c.children.length === 0 && c.attrs.size === 0 && !tags.has(c.name)) tags.set(c.name, textOf(c));
  return tags;
}

/** Dernier segment d'un `href` (« …UMLPrimitiveTypes.library.uml#Boolean » → « Boolean ») : texte seulement, JAMAIS suivi. */
const hrefName = (h) => { const t = String(h ?? ''); const i = Math.max(t.lastIndexOf('#'), t.lastIndexOf('/')); return t.slice(i + 1).slice(0, 80); };

/**
 * @param {string|Uint8Array} input   le contenu du fichier XMI
 * @param {{name?:string, defaultWritableBy?:string[], standardRoles?:boolean, demoScene?:boolean, limits?:object, source?:string}} [opts]
 */
export function convertXmi(input, opts = {}) {
  const report = new Report();
  report.source = { ...(opts.source ? { file: opts.source } : {}), bytes: input?.length ?? 0 };
  try {
    return convertInner(input, opts, report);
  } catch (e) {
    // Dernier filet : un défaut de l'outil ne doit jamais ressembler à un plantage ni laisser un domaine invalide.
    report.ok = false;
    if (e instanceof XmlError) report.errors.push({ code: e.code, message: e.message, line: e.line, col: e.col });
    else report.errors.push({ code: 'internal', message: `erreur interne du convertisseur : ${String(e?.message ?? e).slice(0, 200)}` });
    return { ok: false, domain: null, scene: null, report };
  }
}

function convertInner(input, opts, report) {
  let parsed;
  try { parsed = parseXml(input, opts.limits ?? {}); } catch (e) {
    if (!(e instanceof XmlError)) throw e;
    report.errors.push({ code: e.code, message: e.message, line: e.line, col: e.col });
    return { ok: false, domain: null, scene: null, report };
  }
  const { root, locate } = parsed;
  const lineOf = (el) => (el ? locate(el.pos).line : null);
  report.source.elements = parsed.elements;
  if (root.attrs.has('xmi.version') || root.qname === 'XMI' && root.children.some((c) => /^UML:/.test(c.qname) || c.qname === 'XMI.content')) {
    report.errors.push({ code: 'unsupported', message: 'XMI 1.x (UML 1.4) non pris en charge : exportez en XMI 2.x / UML 2.x' });
    return { ok: false, domain: null, scene: null, report };
  }

  /* ---------- 1. index des éléments et des applications de stéréotypes ---------- */
  const byId = new Map();
  const apps = new Map();               // id de l'élément de base → Map(clé de stéréotype → { tags, el })
  const models = [];
  const todo = [root];
  const otherStereo = new Map();
  while (todo.length) {
    const el = todo.pop();
    const id = xmiId(el);
    if (id !== null) { if (byId.has(id)) report.warn('duplicate-id', `identifiant xmi:id en double : « ${id.slice(0, 60)} » (le premier est conservé)`, el.qname, lineOf(el)); else byId.set(id, el); }
    if (el.name === 'Model' && xmiType(el) === null && (el.prefix === 'uml' || /UML/i.test(el.ns ?? ''))) models.push(el);
    const base = [...el.attrs.keys()].find((k) => k.startsWith('base_'));
    if (base && xmiType(el) === null) {
      const key = normKey(el.name);
      const baseId = el.attrs.get(base);
      if (own(STEREOTYPES, key)) {
        const st = STEREOTYPES[key];
        if (![].concat(st.base).includes(base.slice(5))) report.warn('stereotype-base', `le stéréotype «${st.name}» s’applique à ${[].concat(st.base).join(' ou ')}, pas à ${base.slice(5, 30)} : ignoré`, el.qname, lineOf(el));
        else {
          if (!apps.has(baseId)) apps.set(baseId, new Map());
          apps.get(baseId).set(key, { el, tags: readTags(el) });
          report.profile.stereotypes[st.name] = (report.profile.stereotypes[st.name] ?? 0) + 1;
          if (el.ns && el.ns !== PROFILE_NS && !report.profile.foreignNamespaces.includes(el.ns.slice(0, 120))) report.profile.foreignNamespaces.push(el.ns.slice(0, 120));
        }
      } else otherStereo.set(el.qname, (otherStereo.get(el.qname) ?? 0) + 1);
    }
    for (let i = el.children.length - 1; i >= 0; i--) todo.push(el.children[i]);
  }
  report.profile.applied = Object.keys(report.profile.stereotypes).length > 0;
  report.profile.otherStereotypes = [...otherStereo].slice(0, 20).map(([name, count]) => ({ name, count }));
  if (!models.length) {
    // pas de uml:Model : on accepte un Package racine, sinon tout élément racine contenant des packagedElement
    const alt = root.name === 'Package' || root.children.some((c) => c.name === 'packagedElement') ? [root] : [];
    if (!alt.length) { report.errors.push({ code: 'no-model', message: 'aucun élément <uml:Model> trouvé : ce fichier ne ressemble pas à un XMI / UML 2.x' }); return { ok: false, domain: null, scene: null, report }; }
    models.push(...alt);
    report.warn('no-model', 'aucun <uml:Model> : l’élément racine est traité comme un paquetage');
  }
  const appOf = (id, key) => (id ? apps.get(id)?.get(key) ?? null : null);
  const tagOf = (app, name) => app?.tags.get(name);
  const checkTags = (app, key, what) => {
    if (!app) return;
    for (const t of app.tags.keys()) if (!TAGS[key].includes(t)) report.warn('unknown-tag', `étiquette inconnue « ${t.slice(0, 40)} » sur «${STEREOTYPES[key].name}» (${what}) : ignorée`, what, lineOf(app.el));
  };

  /* ---------- 2. parcours des paquetages : classificateurs, énumérations, machines… ---------- */
  const classEls = [], assocEls = [], smEls = [], events = new Map();
  const enums = new Map(), prims = new Map(), allSMs = [];
  const visitPackage = (pkg, depth) => {
    if (depth > 60) { report.warn('depth', 'paquetages imbriqués trop profondément : ignorés'); return; }
    for (const c of pkg.children) {
      if (c.name !== 'packagedElement' && c.name !== 'ownedMember') continue;
      const t = xmiType(c);
      const name = c.attrs.get('name') ?? null;
      switch (t) {
        case 'Package': visitPackage(c, depth + 1); break;
        case 'Model': visitPackage(c, depth + 1); break;
        case 'Class': case 'Interface': case 'Component': case 'Actor': classEls.push(c); break;   // `Actor` : converti seulement s'il porte «systemUser» (lot B)
        case 'Enumeration': enums.set(xmiId(c), c); break;
        case 'PrimitiveType': case 'DataType': prims.set(xmiId(c), c); break;
        case 'Association': case 'AssociationClass': assocEls.push(c); if (t === 'AssociationClass') classEls.push(c); break;
        case 'StateMachine': smEls.push(c); break;
        case 'SignalEvent': case 'CallEvent': case 'ChangeEvent': case 'TimeEvent': case 'AnyReceiveEvent': events.set(xmiId(c), c); break;
        case 'Signal': events.set(xmiId(c), c); break;
        case 'Profile': report.ignore('Profile', 'profil UML : le profil XR-VEM est défini par ce convertisseur (docs/08), pas lu dans le modèle', name, lineOf(c)); break;
        case 'Activity': report.ignore('Activity', 'diagramme d’activité (procédures HAVE) : phase 3', name, lineOf(c)); break;
        case 'Collaboration': report.ignore('Collaboration', 'organisation / collaboration : seules les classes «roleClass» sont lues', name, lineOf(c)); break;
        case 'InstanceSpecification': report.ignore('InstanceSpecification', 'instances (scène M0) : non converties en phase 1b', name, lineOf(c)); break;
        case 'Constraint': report.ignore('Constraint', 'contrainte hors classe : seules les contraintes (ownedRule) d’une classe sont lues', name, lineOf(c)); break;
        case 'Comment': break;
        default: report.ignore(t ?? c.qname, 'type d’élément non supporté', name, lineOf(c));
      }
    }
    for (const c of pkg.children) {
      if (c.name === 'ownedBehavior' && xmiType(c) === 'StateMachine') smEls.push(c);
      else if (['packageImport', 'elementImport', 'profileApplication', 'ownedComment', 'packageMerge', 'ownedStereotype', 'Extension', 'Documentation'].includes(c.name)) continue;
      else if (c.name !== 'packagedElement' && c.name !== 'ownedMember' && c.name !== 'eAnnotations') report.ignore(c.name, 'élément de paquetage non supporté', c.attrs.get('name') ?? null, lineOf(c));
    }
  };
  for (const m of models) visitPackage(m, 0);
  for (const c of classEls) for (const b of kids(c, 'ownedBehavior')) if (xmiType(b) === 'StateMachine') smEls.push(b);   // machines portées par une classe

  /* ---------- 3. domaine : identifiant, nom, description ---------- */
  const modelEl = models[0];
  const domApp = appOf(xmiId(modelEl), 'xrdomain');
  checkTags(domApp, 'xrdomain', 'modèle');
  const modelName = modelEl.attrs.get('name') ?? '';
  const domainId = sanitizeId(opts.name) ?? sanitizeId(tagOf(domApp, 'domainId')) ?? sanitizeId(modelName, 'domaine-xmi') ?? 'domaine-xmi';
  if (opts.name && sanitizeId(opts.name) !== opts.name) report.warn('id-renamed', `nom de domaine « ${String(opts.name).slice(0, 50)} » ramené à « ${domainId} »`);
  const domain = {
    format: FORMAT_DOMAIN, version: VERSION, id: domainId,
    name: safeText(tagOf(domApp, 'displayName') ?? modelName, 80) || domainId,
    description: safeText(tagOf(domApp, 'description') ?? commentOf(modelEl) ?? (domApp ? '' : 'Importé d’un XMI (conversion automatique, phase 1b).'), 600),
    classes: [], machines: [], organisation: { roles: [], procedures: [] }, agents: [], generators: [],
  };
  if (!domain.description) delete domain.description;

  /* ---------- 4. identifiants de classes (première passe : résolution des références) ---------- */
  const usedClassIds = new Set();
  const uniq = (base, used, what) => {
    let id = base, n = 2;
    while (used.has(id)) { const suf = `-${n++}`; id = base.slice(0, 40 - suf.length) + suf; }
    used.add(id);
    if (id !== base) report.warn('id-collision', `${what} : l’identifiant « ${base} » existe déjà, renommé « ${id} »`);
    return id;
  };
  const roleEls = [], agentEls = [], entityEls = [], deviceEls = [];
  const classIdOf = new Map();          // xmi:id UML → identifiant XR (classes d'entités seulement)
  for (const c of classEls) {
    const id = xmiId(c);
    const name = c.attrs.get('name') ?? '';
    const ent = appOf(id, 'entityclass'), role = appOf(id, 'roleclass'), agent = appOf(id, 'agentclass'), sys = appOf(id, 'systemuser');
    if (xmiType(c) === 'Actor' && !sys) { report.ignore('Actor', 'type d’élément non supporté', name, lineOf(c)); continue; }   // un acteur UML n'est lu que stéréotypé «systemUser»
    if (sys) {
      deviceEls.push(c);
      if (ent || role || agent) report.warn('systemuser-and-other', `« ${name} » porte «systemUser» et un autre stéréotype de classe : traitée comme appareil seulement`, name, lineOf(c));
      continue;
    }
    if (agent) { agentEls.push(c); if (ent) report.warn('agent-and-entity', `« ${name} » porte «agentClass» et «entityClass» : traitée comme agent`, name, lineOf(c)); continue; }
    if (role) { roleEls.push(c); if (!ent) continue; }
    if (xmiType(c) === 'Interface' && !ent) { report.ignore('Interface', 'interface sans stéréotype «roleClass» ni «entityClass»', name, lineOf(c)); continue; }
    if (xmiType(c) === 'Component') { report.ignore('Component', 'composant UML : seul un composant stéréotypé «entityClass» est converti', name, lineOf(c)); if (!ent) continue; }
    const cid = sanitizeId(name);
    if (!cid) { report.ignore('Class', 'classe sans nom exploitable', null, lineOf(c)); continue; }
    if (usedClassIds.size >= M_LIMITS.classes) { report.warn('limit', `plus de ${M_LIMITS.classes} classes : « ${name} » et les suivantes sont ignorées`); break; }
    classIdOf.set(id, uniq(cid, usedClassIds, `classe « ${name} »`));
    entityEls.push(c);
    if (!ent) report.missingStereotypes.push({ element: 'Class', name, expected: 'entityClass', line: lineOf(c) });
  }

  /* ---------- 5. rôles (organisation) ---------- */
  const roleIds = new Set();
  const roles = [];
  for (const c of roleEls.slice(0, M_LIMITS.roles)) {
    const app = appOf(xmiId(c), 'roleclass');
    checkTags(app, 'roleclass', c.attrs.get('name') ?? '');
    const rid = sanitizeId(c.attrs.get('name'));
    if (!rid) { report.ignore('roleClass', 'rôle sans nom exploitable', null, lineOf(c)); continue; }
    const id = uniq(rid, roleIds, 'rôle');
    const kind = tagOf(app, 'actorKind') ?? 'any';
    if (![...ACTOR_KINDS, 'any'].includes(kind)) report.warn('actor-kind', `rôle « ${id} » : actorKind « ${String(kind).slice(0, 20)} » inconnu (human, agent, any) → any`, id, lineOf(c));
    const role = { id, actorKind: [...ACTOR_KINDS, 'any'].includes(kind) ? kind : 'any', allowedActions: [] };
    for (const op of kids(c, 'ownedOperation').slice(0, M_LIMITS.listed)) {
      const a = safeText(op.attrs.get('name'), 60);
      if (a) role.allowedActions.push(a);
    }
    const desc = safeText(tagOf(app, 'description') ?? commentOf(c), 200);
    if (desc) role.description = desc;
    // lot B : `deviceKinds` = classes d'appareil depuis lesquelles le rôle est tenu (liste séparée par des virgules ; un nom hors vocabulaire est signalé et retiré)
    const dks = splitList(tagOf(app, 'deviceKinds'));
    if (dks) {
      const ok = [];
      for (const k of dks) { if (!DEVICE_KINDS.includes(k)) report.warn('device-kind', `rôle « ${id} » : deviceKinds « ${k.slice(0, 20)} » inconnu (${DEVICE_KINDS.join(', ')}) : retiré`, id, lineOf(c)); else if (!ok.includes(k)) ok.push(k); }
      if (ok.length) role.deviceKinds = ok;
    }
    roles.push(role);
    report.convert('role', id, c.attrs.get('name'));
  }
  if (roleEls.length > M_LIMITS.roles) report.warn('limit', `plus de ${M_LIMITS.roles} rôles : les suivants sont ignorés`);
  if (opts.standardRoles !== false) {
    const added = [];
    for (const std of STANDARD_ROLES) if (!roleIds.has(std.id)) { roles.push(clone(std)); roleIds.add(std.id); added.push(std.id); }
    if (added.length) report.note(`rôles standard ajoutés (${added.join(', ')}) : ce sont ceux que tiennent aujourd’hui les sessions du serveur (joueur, éditeur, administrateur, moniteur)`);
  }
  domain.organisation.roles = roles.slice(0, M_LIMITS.roles);
  const defaultWritableBy = (opts.defaultWritableBy ?? [ROLE.PARTICIPANT, ROLE.ADMIN]).filter((r) => roleIds.has(r));

  /* ---------- 6. énumérations ---------- */
  const enumInfo = new Map();           // xmi:id → { values, labels }
  for (const [id, e] of enums) {
    const lits = kids(e, 'ownedLiteral');
    const values = [], labels = {}, seen = new Set(), litIds = new Map();
    for (const l of lits.slice(0, M_LIMITS.enumValues)) {
      const orig = l.attrs.get('name') ?? '';
      const v = sanitizeId(orig);
      if (!v) continue;
      const val = uniq(v, seen, `énumération « ${e.attrs.get('name') ?? ''} »`);
      values.push(val);
      if (val !== orig && safeText(orig, 40)) labels[val] = safeText(orig, 40);
      if (xmiId(l)) litIds.set(xmiId(l), val);
    }
    enumInfo.set(id, { name: e.attrs.get('name') ?? '', values, labels, litIds });
    report.convert('enum', e.attrs.get('name') ?? '?', null);
    if (lits.length > M_LIMITS.enumValues) report.warn('limit', `énumération « ${e.attrs.get('name')} » : plus de ${M_LIMITS.enumValues} valeurs, les suivantes sont ignorées`);
  }
  const litLookup = new Map();          // xmi:id d'un littéral → valeur (pour les valeurs par défaut InstanceValue)
  for (const info of enumInfo.values()) for (const [k, v] of info.litIds) litLookup.set(k, v);

  /* ---------- 7. machines à états (avant les classes : elles s'y rattachent) ---------- */
  const machineIds = new Set();
  const machineByUml = new Map();       // xmi:id UML → identifiant de machine
  const machineByName = new Map();      // nom UML (ou identifiant) → identifiant
  const machines = [];
  const eventKind = (trg, where) => {
    const evEl = trg.attrs.get('event') ? byId.get(trg.attrs.get('event')) : kid(trg, 'event');
    const candidates = [trg.attrs.get('name'), evEl?.attrs.get('name')].filter(Boolean);
    for (const c of candidates) if (EVENT_KINDS.includes(c)) return { on: c };
    const et = evEl ? xmiType(evEl) : null;
    const label = candidates[0] ?? (evEl?.attrs.get('signal') ? (byId.get(evEl.attrs.get('signal'))?.attrs.get('name') ?? '') : '');
    if (et === 'ChangeEvent') return { on: 'property.changed' };
    if (et === 'TimeEvent') return { on: 'time' };
    if (et === 'SignalEvent' || et === 'CallEvent' || et === 'AnyReceiveEvent' || candidates.length) {
      const nm = String(label).replace(/['\u0000-\u001f]/g, ' ').trim().slice(0, 60);
      return nm ? { on: 'signal', guard: `event.name = '${nm}'` } : { on: 'signal' };
    }
    report.warn('trigger', `déclencheur sans nom ni événement (${where}) : transition ignorée`, where);
    return null;
  };
  const parseActionLine = (line) => {
    const m = /^([A-Za-z][A-Za-z0-9]*)\s*(.*)$/.exec(line.trim());
    if (!m || !ACTION_KINDS.includes(m[1])) return null;
    const act = { kind: m[1] };
    let rest = m[2], guard = 40;
    while (rest.length && guard-- > 0) {
      const kv = /^([A-Za-z][A-Za-z0-9_]{0,30})=/.exec(rest);
      if (!kv || kv[1] === 'kind') return null;
      rest = rest.slice(kv[0].length);
      let val;
      if (rest[0] === '"') {
        let i = 1;
        while (i < rest.length && rest[i] !== '"') i += rest[i] === '\\' ? 2 : 1;
        if (i >= rest.length) return null;
        try { val = JSON.parse(rest.slice(0, i + 1)); } catch { return null; }
        rest = rest.slice(i + 1);
      } else {
        const tok = /^[^\s]*/.exec(rest)[0];
        rest = rest.slice(tok.length);
        val = tok === 'true' ? true : tok === 'false' ? false : tok === 'null' ? null : tok !== '' && Number.isFinite(Number(tok)) ? Number(tok) : tok;
      }
      if (typeof val === 'string' && (val.length > M_LIMITS.text || /[\u0000-\u001f]/.test(val))) return null;
      act[kv[1]] = val;
      rest = rest.trimStart();
    }
    return guard > 0 ? act : null;
  };
  const actionsOf = (beh, where) => {
    if (!beh) return [];
    const body = bodyOf(beh);
    const out = [];
    for (const line of body.split(/\n+/).map((x) => x.trim()).filter(Boolean).slice(0, M_LIMITS.actions)) {
      const a = parseActionLine(line);
      if (a) out.push(a); else report.warn('action', `texte d’action non reconnu (« ${line.slice(0, 50)} ») dans ${where} : ignoré`, where, lineOf(beh));
    }
    if (!out.length) {
      const nm = sanitizeId(beh.attrs.get('name'));
      if (nm) { out.push({ kind: 'opaque', name: nm }); report.warn('opaque', `comportement « ${nm} » : action opaque — le script côté serveur du même nom devra être enregistré (phase 2)`, where, lineOf(beh)); }
      else if (body) report.warn('action', `comportement sans nom ni action reconnue dans ${where} : ignoré`, where, lineOf(beh));
    }
    return out;
  };
  const stateMachineOf = (sm) => {
    const name = sm.attrs.get('name') ?? '';
    const where = `machine « ${name} »`;
    const regions = kids(sm, 'region');
    if (!regions.length) { report.ignore('StateMachine', 'machine sans région', name, lineOf(sm)); return null; }
    if (regions.length > 1) report.warn('regions', `${where} : ${regions.length} régions, seule la première est convertie`, where, lineOf(sm));
    const region = regions[0];
    const vertices = kids(region, 'subvertex');
    const stateNames = new Map();       // xmi:id → nom XR
    const usedStates = new Set();
    const states = [];
    let initialVertex = null;
    for (const v of vertices) {
      const vt = xmiType(v);
      const id = xmiId(v);
      if (vt === 'Pseudostate') {
        const kind = v.attrs.get('kind') ?? 'initial';
        if (kind === 'initial' && !initialVertex) initialVertex = id;
        else report.ignore('Pseudostate', `pseudo-état « ${kind} » : non supporté`, v.attrs.get('name') ?? null, lineOf(v));
        continue;
      }
      if (vt !== 'State' && vt !== 'FinalState') { report.ignore(vt ?? v.qname, 'sommet de machine non supporté', v.attrs.get('name') ?? null, lineOf(v)); continue; }
      if (kids(v, 'region').length) report.warn('composite', `${where} : l’état « ${v.attrs.get('name')} » est composite : ses sous-états sont ignorés`, where, lineOf(v));
      if (states.length >= M_LIMITS.states) { report.warn('limit', `${where} : plus de ${M_LIMITS.states} états, les suivants sont ignorés`); break; }
      const nm = uniq(sanitizeId(v.attrs.get('name'), vt === 'FinalState' ? 'Final' : `Etat${states.length + 1}`), usedStates, where);
      stateNames.set(id, nm);
      const st = { name: nm, onEnter: actionsOf(kid(v, 'entry'), `${where}, état ${nm}`), onExit: actionsOf(kid(v, 'exit'), `${where}, état ${nm}`) };
      if (kid(v, 'doActivity')) report.ignore('doActivity', 'activité « do » d’un état : non supportée', nm, lineOf(v));
      states.push(st);
    }
    if (!states.length) { report.ignore('StateMachine', 'machine sans état', name, lineOf(sm)); return null; }
    const transitions = [];
    let initial = null;
    for (const t of kids(region, 'transition')) {
      const src = t.attrs.get('source'), tgt = t.attrs.get('target');
      if (src !== undefined && src === initialVertex) { if (stateNames.has(tgt) && !initial) initial = stateNames.get(tgt); continue; }
      if (!stateNames.has(src) || !stateNames.has(tgt)) { report.warn('transition', `${where} : transition dont l’origine ou la cible n’est pas un état converti : ignorée`, where, lineOf(t)); continue; }
      const guardEl = kid(t, 'guard');
      const gtxt = guardEl ? exprText(bodyOf(guardEl)) : '';
      if (guardEl && gtxt === null) { report.warn('guard', `${where} : garde de plus de ${M_LIMITS.expr} caractères : transition ignorée (une garde tronquée serait fausse)`, where, lineOf(t)); continue; }
      const effects = actionsOf(kid(t, 'effect'), `${where}, ${stateNames.get(src)} → ${stateNames.get(tgt)}`);
      const trgs = kids(t, 'trigger');
      if (!trgs.length) { report.warn('trigger', `${where} : transition ${stateNames.get(src)} → ${stateNames.get(tgt)} sans déclencheur : ignorée`, where, lineOf(t)); continue; }
      for (const trg of trgs) {
        const ek = eventKind(trg, where);
        if (!ek) continue;
        const parts = [ek.guard, gtxt].filter(Boolean);
        const g = parts.length > 1 ? `(${parts[0]}) and (${parts[1]})` : parts[0];
        if (g !== undefined && g.length > M_LIMITS.expr) { report.warn('guard', `${where} : garde combinée trop longue : transition ignorée`, where, lineOf(t)); continue; }
        const tr = { from: stateNames.get(src), to: stateNames.get(tgt), on: ek.on };
        if (g) tr.guard = g;
        tr.effect = effects.map(clone);
        if (transitions.length < M_LIMITS.transitions) transitions.push(tr); else { report.warn('limit', `${where} : plus de ${M_LIMITS.transitions} transitions, les suivantes sont ignorées`); break; }
      }
    }
    if (!initial) { initial = states[0].name; report.warn('initial', `${where} : pas d’état initial (pseudo-état « initial » relié à un état) : « ${initial} » (premier état) est pris`, where, lineOf(sm)); }
    const app = appOf(xmiId(sm), 'xrmachine');
    checkTags(app, 'xrmachine', where);
    const mid = uniq(sanitizeId(name, 'Machine'), machineIds, where);
    const status = tagOf(app, 'status') ?? 'declared';
    const m = { id: mid, initial, status: ['declared', 'active'].includes(status) ? status : 'declared', states, transitions };
    const d = safeText(tagOf(app, 'description') ?? commentOf(sm), 200);
    if (d) m.description = d;
    report.convert('machine', mid, name);
    return m;
  };
  for (const sm of smEls) {
    if (machines.length >= M_LIMITS.machines) { report.warn('limit', `plus de ${M_LIMITS.machines} machines : les suivantes sont ignorées`); break; }
    const m = stateMachineOf(sm);
    if (!m) continue;
    machines.push(m);
    if (xmiId(sm)) machineByUml.set(xmiId(sm), m.id);
    machineByName.set(sm.attrs.get('name') ?? m.id, m.id);
    machineByName.set(m.id, m.id);
  }
  domain.machines = machines;
  const machineFor = (cls, app, where) => {
    const tagged = tagOf(app, 'machine') ?? tagOf(app, 'behavior');
    if (tagged !== undefined && tagged !== '') {
      const mid = machineByName.get(tagged) ?? machineByName.get(sanitizeId(tagged) ?? '');
      if (mid) return mid;
      report.warn('machine', `${where} : la machine « ${String(tagged).slice(0, 40)} » (étiquette) n’existe pas`, where, lineOf(cls));
    }
    const owned = kids(cls, 'ownedBehavior').filter((b) => xmiType(b) === 'StateMachine');
    const cb = cls.attrs.get('classifierBehavior');
    const pick = (cb && owned.find((b) => xmiId(b) === cb)) || owned[0];
    if (owned.length > 1) report.warn('machine', `${where} : ${owned.length} machines à états, une seule est retenue`, where, lineOf(cls));
    if (pick && machineByUml.has(xmiId(pick))) return machineByUml.get(xmiId(pick));
    if (cb && machineByUml.has(cb)) return machineByUml.get(cb);
    for (const sm of smEls) if (sm.attrs.get('context') === xmiId(cls) && machineByUml.has(xmiId(sm))) return machineByUml.get(xmiId(sm));
    return null;
  };

  /* ---------- 8. types d'attributs ---------- */
  /** @returns {{kind:'prim', type}|{kind:'enum', info}|{kind:'class', cid}|null} */
  const typeOf = (prop) => {
    let ref = prop.attrs.get('type') ?? null;
    let name = null;
    const tEl = kid(prop, 'type');
    if (!ref && tEl) { ref = idrefOf(tEl); if (!ref) name = hrefName(tEl.attrs.get('href')); }
    if (ref) {
      if (enumInfo.has(ref)) return { kind: 'enum', info: enumInfo.get(ref) };
      if (classIdOf.has(ref)) return { kind: 'class', cid: classIdOf.get(ref) };
      const el = byId.get(ref);
      if (el) name = el.attrs.get('name') ?? hrefName(el.attrs.get('href'));
      else name = hrefName(ref);
    }
    if (name === null || name === '') return null;
    const t = PRIMITIVES.get(String(name).toLowerCase());
    return t ? { kind: 'prim', type: t, name } : { kind: 'unknown', name };
  };
  const multiplicity = (prop) => {
    const lo = prop.children.find((c) => c.name === 'lowerValue'), hi = prop.children.find((c) => c.name === 'upperValue');
    const f = (e, def) => { const v = e ? (e.attrs.get('value') ?? def) : def; return v === '*' || v === '-1' ? '*' : /^\d{1,6}$/.test(v) ? v : def; };
    const lower = f(lo, '1'), upper = f(hi, lo && !hi ? lower : '1');
    return lower === upper ? lower : `${lower}..${upper}`;
  };

  /* ---------- 9. classes d'entités ---------- */
  const classOut = new Map();           // identifiant XR → classe XR
  const assocApp = (assocId, key) => appOf(assocId, key);
  const relationsSeen = new Set();
  for (const c of entityEls) {
    const umlId = xmiId(c);
    const cid = classIdOf.get(umlId);
    const name = c.attrs.get('name') ?? cid;
    const where = `classe « ${name} »`;
    const app = appOf(umlId, 'entityclass');
    checkTags(app, 'entityclass', name);
    const k = { id: cid, name: safeText(tagOf(app, 'displayName') ?? name, 80) || cid, abstract: parseBool(c.attrs.get('isAbstract')) ?? false };
    const stTag = splitList(tagOf(app, 'stereotypes'));
    k.stereotypes = (stTag ?? (app ? ['entityClass'] : [])).map((x) => sanitizeId(x)).filter(Boolean).slice(0, M_LIMITS.stereotypes);
    const desc = safeText(tagOf(app, 'description') ?? commentOf(c), 200);
    if (desc) k.description = desc;
    // héritage
    const parents = [];
    for (const g of kids(c, 'generalization')) {
      const gid = g.attrs.get('general') ?? (kid(g, 'general') ? idrefOf(kid(g, 'general')) : null);
      if (gid !== null) parents.push(gid);
    }
    const first = parents.find((p) => classIdOf.has(p));
    if (first !== undefined) k.extends = classIdOf.get(first);
    if (parents.length > 1) report.warn('multiple-inheritance', `${where} : héritage multiple, seul le premier parent converti (« ${k.extends ?? 'aucun'} ») est retenu`, where, lineOf(c));
    if (parents.length && first === undefined) report.warn('generalization', `${where} : le parent n’est pas une classe convertie (interface, agent, classe ignorée…) : héritage ignoré`, where, lineOf(c));
    // propriétés et relations
    k.properties = []; k.relations = [];
    const usedProps = new Set();
    for (const a of kids(c, 'ownedAttribute')) {
      const aname = a.attrs.get('name') ?? '';
      const pid = sanitizeId(aname);
      const pwhere = `${name}.${aname}`;
      const aid = xmiId(a);
      const ty = typeOf(a);
      if (!pid && ty?.kind !== 'class') { report.ignore('Attribute', 'attribut sans nom exploitable', `${name}.${aname || '?'}`, lineOf(a)); continue; }
      const assocId = a.attrs.get('association') ?? null;
      const compositeAggr = a.attrs.get('aggregation') === 'composite' || appOf(aid, 'composition') || (assocId && assocApp(assocId, 'composition'));
      const phys = appOf(aid, 'physicallylinked') || (assocId && assocApp(assocId, 'physicallylinked'));
      if (ty?.kind === 'class' && !appOf(aid, 'xrproperty')?.tags.get('type')) {
        if (k.relations.length >= M_LIMITS.relations) { report.warn('limit', `${where} : plus de ${M_LIMITS.relations} relations, les suivantes sont ignorées`); continue; }
        const rel = { kind: compositeAggr ? 'composition' : phys ? 'physicallyLinked' : 'relatedTo', target: ty.cid, cardinality: multiplicity(a) };
        if (pid) rel.role = pid;
        if (!/^(\d+|\*)(\.\.(\d+|\*))?$/.test(rel.cardinality)) rel.cardinality = '0..*';
        k.relations.push(rel);
        relationsSeen.add(assocId ?? aid);
        report.convert('relation', `${cid}${pid ? `.${pid}` : ''} → ${ty.cid}`, rel.kind);
        continue;
      }
      if (assocId && ty && ty.kind !== 'class') { report.ignore('Association', 'extrémité d’association dont le type n’est pas une classe d’entité convertie', pwhere, lineOf(a)); continue; }
      if (assocId && !ty) { report.ignore('Association', 'extrémité d’association sans type', pwhere, lineOf(a)); continue; }
      if (k.properties.length >= M_LIMITS.properties) { report.warn('limit', `${where} : plus de ${M_LIMITS.properties} propriétés, les suivantes sont ignorées`); break; }
      const pa = appOf(aid, 'xrproperty'), topo = appOf(aid, 'topologicalproperty');
      checkTags(pa, 'xrproperty', pwhere); checkTags(topo, 'topologicalproperty', pwhere);
      const p = { name: uniq(pid, usedProps, `propriété de « ${name} »`) };
      // type
      let type = null;
      const forced = tagOf(pa, 'type');
      if (forced !== undefined) { if (PROPERTY_TYPES.includes(forced)) type = forced; else report.warn('property-type', `${pwhere} : type étiqueté « ${String(forced).slice(0, 20)} » inconnu`, pwhere, lineOf(a)); }
      let enumVals = null, enumLabels = null;
      if (!type) {
        if (ty?.kind === 'prim') type = ty.type;
        else if (ty?.kind === 'enum') {
          if (ty.info.values.length >= 2) { type = 'enum'; enumVals = ty.info.values; enumLabels = ty.info.labels; }
          else { type = 'string'; report.warn('enum', `${pwhere} : l’énumération « ${ty.info.name} » a moins de 2 valeurs : propriété convertie en texte`, pwhere, lineOf(a)); }
        } else {
          type = 'string';
          report.warn('property-type', ty ? `${pwhere} : type « ${String(ty.name).slice(0, 30)} » inconnu → texte` : `${pwhere} : attribut sans type → texte`, pwhere, lineOf(a));
        }
      } else if (type === 'enum') {
        if (ty?.kind === 'enum' && ty.info.values.length >= 2) { enumVals = ty.info.values; enumLabels = ty.info.labels; } else { type = 'string'; report.warn('enum', `${pwhere} : type enum sans énumération UML : texte`, pwhere, lineOf(a)); }
      }
      p.type = type;
      if (enumVals) p.values = enumVals.slice();
      const lo = parseNum(tagOf(pa, 'min')), hi = parseNum(tagOf(pa, 'max'));
      if (lo !== undefined || hi !== undefined) {
        if (type === 'int' || type === 'float') { if (lo !== undefined && hi !== undefined && lo <= hi) p.range = [lo, hi]; else report.warn('range', `${pwhere} : intervalle min/max incomplet ou inversé : ignoré`, pwhere, lineOf(a)); }
        else report.warn('range', `${pwhere} : min/max réservés aux types int et float : ignorés`, pwhere, lineOf(a));
      }
      const label = safeText(tagOf(pa, 'label'), 40); if (label) p.label = label;
      const unit = safeText(tagOf(pa, 'unit'), 16); if (unit) p.unit = unit;
      const disp = tagOf(pa, 'display'); if (disp !== undefined) { if (PROPERTY_DISPLAYS.includes(disp)) p.display = disp; else report.warn('display', `${pwhere} : présentation « ${String(disp).slice(0, 20)} » inconnue`, pwhere, lineOf(a)); }
      const lp = tagOf(pa, 'legacyPath'); if (lp !== undefined) { if (LEGACY_PATHS.includes(lp)) p.legacyPath = lp; else report.warn('legacyPath', `${pwhere} : legacyPath « ${String(lp).slice(0, 20)} » inconnu`, pwhere, lineOf(a)); }
      const obs = parseBool(tagOf(pa, 'observable')); if (obs !== undefined) p.observable = obs;
      const wb = splitList(tagOf(pa, 'writableBy'));
      const requested = wb !== undefined ? wb : defaultWritableBy;
      p.writableBy = [];
      for (const r of requested) {
        const rid = sanitizeId(r);
        if (rid && roleIds.has(rid)) { if (!p.writableBy.includes(rid)) p.writableBy.push(rid); } else report.warn('writableBy', `${pwhere} : rôle « ${String(r).slice(0, 30)} » inconnu (aucune classe «roleClass» de ce nom) : retiré de writableBy`, pwhere, lineOf(a));
      }
      // lot C : `editableOn` = capacités d'appareil EXIGÉES pour modifier la propriété (liste séparée par des virgules ; une capacité inconnue est signalée et retirée)
      const eo = splitList(tagOf(pa, 'editableOn'));
      if (eo !== undefined) {
        const okCaps = [];
        for (const cap of eo) { if (!DEVICE_CAPS.includes(cap)) report.warn('editable-capability', `${pwhere} : editableOn « ${String(cap).slice(0, 30)} » inconnue (${DEVICE_CAPS.join(', ')}) : retirée`, pwhere, lineOf(a)); else if (!okCaps.includes(cap)) okCaps.push(cap); }
        if (okCaps.length) p.editableOn = okCaps;
      }
      if (enumVals) {
        const labels = { ...enumLabels };
        const jl = tagOf(pa, 'valueLabels');
        if (jl !== undefined) {
          try { const o = JSON.parse(String(jl).slice(0, 2000)); if (isObj(o)) for (const v of enumVals) if (typeof o[v] === 'string') labels[v] = safeText(o[v], 40); } catch { report.warn('valueLabels', `${pwhere} : étiquette valueLabels : JSON invalide`, pwhere, lineOf(a)); }
        }
        if (Object.keys(labels).length) p.valueLabels = labels;
      }
      if (topo) { p.topological = { axis: safeText(tagOf(topo, 'axis') ?? 'VerticalUp', 24) || 'VerticalUp' }; }
      // valeur par défaut
      const dv = kid(a, 'defaultValue');
      let raw;
      if (dv) {
        if (xmiType(dv) === 'InstanceValue') raw = litLookup.get(dv.attrs.get('instance') ?? idrefOf(dv) ?? '') ?? (kid(dv, 'instance') ? litLookup.get(idrefOf(kid(dv, 'instance')) ?? '') : undefined);
        else raw = dv.attrs.get('value') ?? (kid(dv, 'body') ? textOf(kid(dv, 'body')) : undefined);
      } else if (a.attrs.has('default')) raw = a.attrs.get('default');
      if (raw !== undefined) {
        let v = raw;
        if (type === 'bool') v = parseBool(raw);
        else if (type === 'int' || type === 'float') v = parseNum(raw);
        else if (type === 'color') v = String(raw).trim();
        const probe = { ...p, default: undefined };
        const ck = v === undefined ? { ok: false, error: 'valeur non lisible' } : checkValue(probe, v);
        if (ck.ok) p.default = ck.value; else report.warn('default', `${pwhere} : valeur par défaut « ${String(raw).slice(0, 30)} » invalide (${ck.error}) : ignorée`, pwhere, lineOf(a));
      }
      k.properties.push(p);
      report.convert('property', `${cid}.${p.name}`, p.type);
    }
    // représentation, interaction
    const rep = {};
    const jr = tagOf(app, 'representation');
    if (jr !== undefined) { try { const o = JSON.parse(String(jr).slice(0, 4000)); if (isObj(o)) Object.assign(rep, o); else report.warn('representation', `${where} : étiquette representation : objet JSON attendu`, where, lineOf(c)); } catch { report.warn('representation', `${where} : étiquette representation : JSON invalide`, where, lineOf(c)); } }
    const shape = tagOf(app, 'shape'); if (shape !== undefined) { if (SHAPES.includes(shape)) { rep.shape = shape; rep.kind = rep.kind ?? 'primitive'; } else report.warn('shape', `${where} : forme « ${String(shape).slice(0, 20)} » inconnue (${SHAPES.join(', ')})`, where, lineOf(c)); }
    const sc = parseNum(tagOf(app, 'scale')); if (sc !== undefined) rep.s = sc;
    const cat = tagOf(app, 'category'); if (cat !== undefined) { if (CATEGORIES.includes(cat)) rep.category = cat; else report.warn('category', `${where} : catégorie « ${String(cat).slice(0, 20)} » inconnue`, where, lineOf(c)); }
    const col = tagOf(app, 'color'); if (col !== undefined) rep.material = { ...(isObj(rep.material) ? rep.material : {}), color: String(col) };
    const mdl = tagOf(app, 'model'); if (mdl !== undefined) { rep.model = mdl; rep.kind = 'model'; }
    if (Object.keys(rep).length) k.representation = rep;
    const inter = {};
    for (const key of ['selectable', 'blocksRay', 'hoverable', 'morph']) { const b = parseBool(tagOf(app, key)); if (b !== undefined) inter[key] = b; else if (tagOf(app, key) !== undefined) report.warn('interaction', `${where} : étiquette ${key} : vrai ou faux attendu`, where, lineOf(c)); }
    if (Object.keys(inter).length) k.interaction = inter;
    // machine, contraintes
    const mid = machineFor(c, app, where);
    if (mid) k.machine = mid;
    k.constraints = [];
    for (const rule of kids(c, 'ownedRule')) {
      const txt = exprText(bodyOf(rule));
      if (txt === null) { report.warn('constraint', `${where} : contrainte de plus de ${M_LIMITS.expr} caractères : ignorée`, where, lineOf(rule)); continue; }
      if (!txt) continue;
      if (k.constraints.length < M_LIMITS.constraints) { k.constraints.push(txt); report.convert('constraint', `${cid}`, rule.attrs.get('name') ?? null); }
    }
    // lot M1 : étiquette enforceConstraints de «entityClass» → contraintes IMPOSÉES par le moteur (absente ou fausse : observées, comme avant)
    const enf = parseBool(tagOf(app, 'enforceConstraints'));
    if (enf === true) k.enforceConstraints = true;
    else if (enf === undefined && tagOf(app, 'enforceConstraints') !== undefined) report.warn('enforce-constraints', `${where} : étiquette enforceConstraints : vrai ou faux attendu (contraintes observées seulement)`, where, lineOf(c));
    for (const op of kids(c, 'ownedOperation')) report.ignore('Operation', 'opération de classe d’entité : non supportée (les actions sont des machines à états)', `${name}.${op.attrs.get('name') ?? '?'}`, lineOf(op));
    for (const n of ['nestedClassifier', 'interfaceRealization', 'ownedConnector', 'ownedPort']) for (const x of kids(c, n)) report.ignore(n, 'élément de classe non supporté', `${name}`, lineOf(x));
    classOut.set(cid, k);
    report.convert('class', cid, name);
  }
  // héritage : pas de cycle (sinon on coupe le lien fautif)
  for (const k of classOut.values()) {
    const seen = new Set([k.id]);
    for (let cur = k; cur.extends; cur = classOut.get(cur.extends)) {
      if (!classOut.has(cur.extends)) { delete cur.extends; break; }
      if (seen.has(cur.extends)) { report.warn('cycle', `cycle d’héritage autour de « ${cur.id} » : lien vers « ${cur.extends} » retiré`, cur.id); delete cur.extends; break; }
      seen.add(cur.extends);
    }
  }
  domain.classes = [...classOut.values()];

  // associations qui n'ont donné aucune relation
  for (const asc of assocEls) {
    const id = xmiId(asc);
    const ends = (asc.attrs.get('memberEnd') ?? '').split(/\s+/).filter(Boolean);
    const navigable = ends.some((e) => { const el = byId.get(e); return el && (el.name === 'ownedAttribute'); });
    if (!navigable && !relationsSeen.has(id)) report.ignore('Association', 'association sans extrémité navigable (portée par une classe) : ignorée', asc.attrs.get('name') ?? null, lineOf(asc));
    if (ends.length > 2) report.warn('association', `association n-aire « ${asc.attrs.get('name') ?? ''} » : seules les extrémités portées par des classes sont converties`, null, lineOf(asc));
  }
  // relations vers une classe inconnue (filet : une relation ne vise que des classes converties)
  for (const k of domain.classes) k.relations = k.relations.filter((r) => classOut.has(r.target));

  /* ---------- 10. agents ---------- */
  const usedAgents = new Set();
  for (const c of agentEls.slice(0, M_LIMITS.agents)) {
    const umlId = xmiId(c);
    const app = appOf(umlId, 'agentclass');
    checkTags(app, 'agentclass', c.attrs.get('name') ?? '');
    const aid = sanitizeId(c.attrs.get('name'));
    if (!aid) { report.ignore('agentClass', 'agent sans nom exploitable', null, lineOf(c)); continue; }
    const id = uniq(aid, usedAgents, 'agent');
    const ag = { id, perception: { radius: 10, fov: 120 }, goals: [], languages: [] };
    for (const g of kids(c, 'generalization')) { const gid = g.attrs.get('general'); if (classIdOf.has(gid)) { ag.extends = classIdOf.get(gid); break; } }
    const rad = parseNum(tagOf(app, 'perceptionRadius')), fov = parseNum(tagOf(app, 'perceptionFov'));
    if (rad !== undefined) { if (rad >= 0.1 && rad <= 300) ag.perception.radius = rad; else report.warn('perception', `agent « ${id} » : perceptionRadius hors de [0,1 ; 300] : valeur par défaut (10) gardée`, id, lineOf(c)); }
    if (fov !== undefined) { if (fov >= 1 && fov <= 360) ag.perception.fov = fov; else report.warn('perception', `agent « ${id} » : perceptionFov hors de [1 ; 360] : valeur par défaut (120) gardée`, id, lineOf(c)); }
    const mid = machineFor(c, app, `agent « ${id} »`);
    if (mid) ag.behavior = mid;
    const langs = splitList(tagOf(app, 'languages'));
    if (langs) ag.languages = langs.filter((l) => l === 'fipa-acl');
    // phase 4 : description, mode d'activité, déplacement, vitesse (étiquettes facultatives ; une valeur invalide est signalée et ignorée)
    const adesc = tagOf(app, 'description');
    if (adesc) ag.description = String(adesc).slice(0, M_LIMITS.text).replace(/[\u0000-\u001f\u007f<>]/g, ' ');
    const amode = tagOf(app, 'mode'), aloc = tagOf(app, 'locomotion'), aspeed = parseNum(tagOf(app, 'speed'));
    if (amode !== undefined) { if (AGENT_MODES.includes(amode)) ag.mode = amode; else report.warn('agent-mode', `agent « ${id} » : mode « ${String(amode).slice(0, 20)} » inconnu (${AGENT_MODES.join(', ')}) : ignoré`, id, lineOf(c)); }
    if (aloc !== undefined) { if (AGENT_LOCOMOTIONS.includes(aloc)) ag.locomotion = aloc; else report.warn('agent-locomotion', `agent « ${id} » : locomotion « ${String(aloc).slice(0, 20)} » inconnue (${AGENT_LOCOMOTIONS.join(', ')}) : ignorée`, id, lineOf(c)); }
    const asim = tagOf(app, 'simulates');   // lot D : la classe d'appareil que l'agent SIMULE (vocabulaire fermé)
    if (asim !== undefined) { if (DEVICE_KINDS.includes(asim)) ag.simulates = asim; else report.warn('device-kind', `agent « ${id} » : simulates « ${String(asim).slice(0, 20)} » inconnu (${DEVICE_KINDS.join(', ')}) : ignoré`, id, lineOf(c)); }
    if (aspeed !== undefined) { if (aspeed >= 0.2 && aspeed <= 6) ag.speed = aspeed; else report.warn('agent-speed', `agent « ${id} » : speed hors de [0,2 ; 6] : ignorée`, id, lineOf(c)); }
    for (const rule of kids(c, 'ownedRule')) { const t = exprText(bodyOf(rule)); if (t) ag.goals.push(t); else if (t === null) report.warn('goal', `agent « ${id} » : but trop long : ignoré`, id, lineOf(rule)); }
    ag.goals = ag.goals.slice(0, M_LIMITS.constraints);
    if (kids(c, 'ownedAttribute').length) report.ignore('Attribute', 'propriétés d’un agent : le schéma des agents n’en a pas (phase 4)', id, lineOf(c));
    domain.agents.push(ag);
    report.convert('agent', id, c.attrs.get('name'));
  }

  /* ---------- 10 bis. classes d'appareil «systemUser» (lot B) ---------- */
  const usedDevices = new Set();
  const deviceIdOf = new Map();
  const deviceDefs = [];
  for (const c of deviceEls.slice(0, M_LIMITS.devices)) {
    const umlId = xmiId(c);
    const app = appOf(umlId, 'systemuser');
    checkTags(app, 'systemuser', c.attrs.get('name') ?? '');
    const did = sanitizeId(c.attrs.get('name'));
    if (!did) { report.ignore('systemUser', 'appareil sans nom exploitable', null, lineOf(c)); continue; }
    const id = uniq(did, usedDevices, 'appareil');
    deviceIdOf.set(umlId, id);
    const dev = { id, capabilities: [], tags: [] };
    const kind = tagOf(app, 'deviceKind');
    if (kind !== undefined) { if (DEVICE_KINDS.includes(kind)) dev.kind = kind; else report.warn('device-kind', `appareil « ${id} » : deviceKind « ${String(kind).slice(0, 20)} » inconnu (${DEVICE_KINDS.join(', ')}) : ignoré`, id, lineOf(c)); }
    const caps = splitList(tagOf(app, 'capabilities')) ?? [];
    for (const cap of caps) { if (!DEVICE_CAPS.includes(cap)) report.warn('device-capability', `appareil « ${id} » : capacité « ${cap.slice(0, 30)} » inconnue : retirée`, id, lineOf(c)); else if (!dev.capabilities.includes(cap)) dev.capabilities.push(cap); }
    for (const t of (splitList(tagOf(app, 'tags')) ?? []).slice(0, M_LIMITS.stereotypes)) { const tid = sanitizeId(t); if (tid && !dev.tags.includes(tid)) dev.tags.push(tid); }
    const ddesc = safeText(tagOf(app, 'description') ?? commentOf(c), 200);
    if (ddesc) dev.description = ddesc;
    deviceDefs.push({ dev, el: c });
    report.convert('device', id, c.attrs.get('name'));
  }
  if (deviceEls.length > M_LIMITS.devices) report.warn('limit', `plus de ${M_LIMITS.devices} appareils : les suivants sont ignorés`);
  // héritage entre appareils (generalization vers un autre «systemUser») ; un cycle est coupé ; un appareil sans classe ni parent reçoit « other » (signalé)
  for (const { dev, el } of deviceDefs) for (const g of kids(el, 'generalization')) { const gid = g.attrs.get('general'); if (deviceIdOf.has(gid)) { dev.extends = deviceIdOf.get(gid); break; } }
  const devById = new Map(deviceDefs.map(({ dev }) => [dev.id, dev]));
  for (const { dev } of deviceDefs) {
    const seen = new Set([dev.id]);
    for (let cur = dev; cur.extends; cur = devById.get(cur.extends)) {
      if (seen.has(cur.extends)) { report.warn('cycle', `cycle d’héritage entre appareils autour de « ${cur.id} » : lien vers « ${cur.extends} » retiré`, cur.id); delete cur.extends; break; }
      seen.add(cur.extends);
    }
  }
  for (const { dev, el } of deviceDefs) {
    let anc = dev, k = dev.kind;
    for (let n = 0; !k && anc.extends && n < 50; n++) { anc = devById.get(anc.extends); k = anc?.kind; }
    if (!k) { dev.kind = 'other'; report.warn('device-kind', `appareil « ${dev.id} » : aucune classe d’appareil (étiquette deviceKind) dans sa chaîne d’héritage : « other » retenu`, dev.id, lineOf(el)); }
    else if (dev.kind && dev.extends && k !== dev.kind) { /* incompatible : validateDomain le dira, la réparation retirera la valeur fautive */ }
  }
  if (deviceDefs.length) domain.devices = deviceDefs.map(({ dev }) => dev);
  // lot C : interaction par classe d'appareil (`interaction.byDevice`) : UN JSON dans la valeur étiquetée « interactionByDevice » du modèle (comme valueLabels), borné ; validateDomain
  // contrôle les clés et les valeurs, et la réparation retire ce qui est invalide (jamais un réglage inconnu ou hors bornes dans le domaine produit)
  const ibd = tagOf(domApp, 'interactionByDevice');
  if (ibd !== undefined) {
    try {
      const o = JSON.parse(String(ibd).slice(0, 8000));
      if (isObj(o)) domain.interaction = { byDevice: o };
      else report.warn('interaction', 'étiquette interactionByDevice : un objet JSON { classe d’appareil : réglages } est attendu : ignorée', 'modèle');
    } catch { report.warn('interaction', 'étiquette interactionByDevice : JSON invalide : ignorée', 'modèle'); }
  }
  // lot E : représentation (qualité du rendu) par classe d'appareil : même traitement, étiquette « representationByDevice » (un JSON borné, validé et réparé de la même façon)
  const rbd = tagOf(domApp, 'representationByDevice');
  if (rbd !== undefined) {
    try {
      const o = JSON.parse(String(rbd).slice(0, 8000));
      if (isObj(o)) domain.representation = { byDevice: o };
      else report.warn('representation', 'étiquette representationByDevice : un objet JSON { classe d’appareil : réglages } est attendu : ignorée', 'modèle');
    } catch { report.warn('representation', 'étiquette representationByDevice : JSON invalide : ignorée', 'modèle'); }
  }

  /* ---------- 11. validation : le domaine produit est TOUJOURS valide ---------- */
  const result = repairAndValidate(domain, report);
  if (!result) { report.errors.push({ code: 'invalid', message: 'le domaine converti reste invalide après réparation (voir « repairs »)' }); return { ok: false, domain: null, scene: null, report }; }
  for (const w of result.warnings) report.warn('schema', `${w.path} : ${w.msg}`);

  /* ---------- 12. scène (M0) ---------- */
  const scene = buildScene(result.domain, opts);
  const d = result.domain;
  report.summary = {
    classes: d.classes.length, abstractClasses: d.classes.filter((k) => k.abstract).length,
    properties: d.classes.reduce((n, k) => n + k.properties.length, 0), relations: d.classes.reduce((n, k) => n + k.relations.length, 0),
    constraints: d.classes.reduce((n, k) => n + k.constraints.length, 0), enums: enumInfo.size,
    machines: d.machines.length, states: d.machines.reduce((n, m) => n + m.states.length, 0), transitions: d.machines.reduce((n, m) => n + m.transitions.length, 0),
    roles: d.organisation.roles.length, agents: d.agents.length, instances: scene.instances.length,
    ...(d.devices?.length ? { devices: d.devices.length } : {}),
  };
  if (!report.profile.applied) report.note('aucun stéréotype du profil XR-VEM trouvé : le modèle UML est converti avec les règles par défaut (toute classe devient une classe d’entité ; voir docs/08)');
  report.ok = true;
  return { ok: true, domain: result.domain, scene, report };
}

/* -------------------------------------------------- réparation et validation */
const parsePath = (p) => [...p.matchAll(/([A-Za-z_][A-Za-z0-9_]*)|\[(\d+)\]/g)].map((m) => (m[1] !== undefined ? m[1] : Number(m[2])));

/** Retire la valeur désignée par un chemin (clé ou élément de liste) ; `up` remonte au premier élément de liste englobant. */
function removePath(root, segs, up = false) {
  let end = segs.length;
  if (up) { while (end > 0 && typeof segs[end - 1] !== 'number') end--; if (end === 0) return null; }
  let cur = root;
  for (let i = 0; i < end - 1; i++) { cur = cur?.[segs[i]]; if (cur === undefined || cur === null) return null; }
  const last = segs[end - 1];
  if (cur === undefined || cur === null) return null;
  if (typeof last === 'number' && Array.isArray(cur)) { cur.splice(last, 1); return segs.slice(0, end); }
  if (typeof last === 'string' && isObj(cur) && own(cur, last)) { delete cur[last]; return segs.slice(0, end); }
  return null;
}

/**
 * Filet de sécurité : tant que validateDomain signale une erreur, retire la valeur fautive (puis, si l'erreur persiste, l'élément de liste
 * qui la contient) et le dit dans le rapport. Les contrôles faits à la conversion évitent normalement d'y arriver.
 */
function repairAndValidate(candidate, report) {
  let last = null;
  for (let i = 0; i < 400; i++) {
    const v = validateDomain(candidate);
    if (v.ok) return v;
    const e = v.errors[0];
    const segs = parsePath(e.path);
    const removed = removePath(candidate, segs, last === e.path);
    last = e.path;
    if (!removed) return null;
    report.repairs.push({ path: e.path, msg: e.msg, removed: removed.map((s) => (typeof s === 'number' ? `[${s}]` : `.${s}`)).join('').replace(/^\./, '') });
    report.warn('repair', `valeur retirée pour rendre le modèle valide : ${e.path} (${e.msg})`);
  }
  return null;
}

/** Scène M0 : vide, ou (demoScene) une instance par classe concrète sélectionnable, en rangées, pour voir le domaine sans rien écrire. */
export function buildScene(domain, opts = {}) {
  const instances = [];
  if (opts.demoScene) {
    const concrete = domain.classes.filter((k) => !k.abstract).slice(0, M_LIMITS.instances);
    concrete.forEach((k, i) => {
      const row = Math.floor(i / 8), col = i % 8;
      instances.push({ id: `obj-${i}`, class: k.id, label: k.name.slice(0, 40), p: [Math.round((col - 3.5) * 150) / 100, 1.2, -2.5 - row * 1.5] });
    });
  }
  return {
    format: FORMAT_SCENE, version: VERSION, domain: domain.id, name: domain.name,
    meta: { nextObj: instances.length }, generate: [], instances,
    assignments: [{ role: ROLE.PARTICIPANT, who: 'any-player' }, { role: ROLE.ADMIN, who: 'admin' }, { role: ROLE.MONITOR, who: 'monitor' }].filter((a) => domain.organisation.roles.some((r) => r.id === a.role)),
  };
}

/* ================================================================== rapport texte */
export function formatReport(report) {
  const r = report.toJSON ? report.toJSON() : report;
  const L = [];
  const s = r.summary ?? {};
  if (!r.ok) {
    L.push('✗ Conversion impossible :');
    for (const e of r.errors) L.push(`   • ${e.message}`);
    return L.join('\n');
  }
  L.push(`Conversion XMI → domaine XR-VEM${r.source.file ? ` (${r.source.file})` : ''}`);
  L.push(`  ${s.classes} classe(s) dont ${s.abstractClasses} abstraite(s), ${s.properties} propriété(s), ${s.relations} relation(s), ${s.constraints} contrainte(s), ${s.enums} énumération(s)`);
  L.push(`  ${s.machines} machine(s) à états (${s.states} états, ${s.transitions} transitions), ${s.roles} rôle(s), ${s.agents} agent(s), ${s.instances} instance(s) dans la scène`);
  const st = Object.entries(r.profile.stereotypes);
  L.push(`  Profil XR-VEM : ${r.profile.applied ? `appliqué (${st.map(([k, v]) => `«${k}» × ${v}`).join(', ')})` : 'NON appliqué (règles par défaut)'}`);
  if (r.profile.foreignNamespaces.length) L.push(`  Espaces de noms de stéréotypes différents du profil (${PROFILE_NS}) : ${r.profile.foreignNamespaces.join(', ')}`);
  if (r.missingStereotypes.length) {
    L.push(`\nStéréotypes manquants (${r.missingStereotypes.length}) :`);
    for (const m of r.missingStereotypes.slice(0, 15)) L.push(`   • ${m.element} « ${m.name} » : «${m.expected}» absent${m.line ? ` (ligne ${m.line})` : ''} — convertie quand même`);
    if (r.missingStereotypes.length > 15) L.push(`   … et ${r.missingStereotypes.length - 15} autre(s)`);
  }
  if (r.ignored.length) {
    L.push(`\nÉléments ignorés (${r.ignored.reduce((n, e) => n + e.count, 0)}) :`);
    for (const e of r.ignored.slice(0, 25)) L.push(`   • ${e.type} × ${e.count} : ${e.reason}${e.examples.length ? ` — ex. ${e.examples.map((x) => `${x.name}${x.line ? ` (l. ${x.line})` : ''}`).join(', ')}` : ''}`);
  }
  if (r.warnings.length) {
    L.push(`\nAvertissements (${r.warnings.length}) :`);
    for (const w of r.warnings.slice(0, 40)) L.push(`   ! ${w.message}${w.line ? ` (ligne ${w.line})` : ''}`);
    if (r.warnings.length > 40) L.push(`   … et ${r.warnings.length - 40} autre(s) (voir le rapport JSON)`);
  }
  if (r.repairs.length) { L.push(`\nRéparations (${r.repairs.length}) — valeurs retirées pour obtenir un modèle valide :`); for (const x of r.repairs.slice(0, 15)) L.push(`   ~ ${x.path} : ${x.msg}`); }
  for (const n of r.notes) L.push(`\nNote : ${n}`);
  L.push(`\n✓ domaine valide (validateDomain)`);
  return L.join('\n');
}

/* ============================================================== domaine → XMI */
const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;').replace(/\t/g, '&#9;');
const escText = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attrs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('');
const actionText = (a) => {
  const { kind, ...rest } = a;
  return [kind, ...Object.entries(rest).map(([k, v]) => `${k}=${typeof v === 'string' ? JSON.stringify(v) : String(v)}`)].join(' ');
};

/**
 * Exporte un domaine XR-VEM en XMI 2.x (UML 2.5 / profil XR-VEM). Sous-ensemble : classes (propriétés, relations, représentation,
 * interaction, machine, contraintes), machines à états, rôles, agents. Les procédures et les générateurs (phases 3 et 5) ne sont PAS
 * exportés. @param {object} domain domaine déjà validé (validateDomain().domain) ou à valider ici.
 */
export function domainToXmi(domainInput) {
  const v = validateDomain(domainInput);
  if (!v.ok) throw new Error(`domaine invalide : ${v.errors[0].path} : ${v.errors[0].msg}`);
  const d = v.domain;
  const out = [];
  const stereos = [];
  const w = (depth, s) => out.push(`${'  '.repeat(depth)}${s}`);
  const app = (name, base, baseId, tags) => stereos.push(`  <xrvem:${name} xmi:id="st_${stereos.length}" base_${base}="${escAttr(baseId)}"${attrs(tags)}/>`);
  const typeIds = { bool: 'T_Boolean', int: 'T_Integer', float: 'T_Real', string: 'T_String', color: 'T_Color', ref: 'T_String' };
  const rule = (depth, id, name, text) => {
    w(depth, `<ownedRule xmi:type="uml:Constraint" xmi:id="${escAttr(id)}"${attrs({ name })}>`);
    w(depth + 1, `<specification xmi:type="uml:OpaqueExpression" xmi:id="${escAttr(id)}_spec"><body>${escText(text)}</body></specification>`);
    w(depth, '</ownedRule>');
  };
  const behaviour = (depth, tag, id, actions) => {
    if (!actions?.length) return;
    w(depth, `<${tag} xmi:type="uml:OpaqueBehavior" xmi:id="${escAttr(id)}">`);
    w(depth + 1, `<body>${escText(actions.map(actionText).join('\n'))}</body>`);
    w(depth, `</${tag}>`);
  };
  w(0, '<?xml version="1.0" encoding="UTF-8"?>');
  w(0, `<xmi:XMI xmi:version="2.5" xmlns:xmi="${XMI_NS_OUT}" xmlns:uml="${UML_NS}" xmlns:xrvem="${PROFILE_NS}">`);
  w(1, `<uml:Model xmi:id="model" name="${escAttr(d.id)}">`);
  for (const [t, id] of [['Boolean', 'T_Boolean'], ['Integer', 'T_Integer'], ['Real', 'T_Real'], ['String', 'T_String'], ['Color', 'T_Color']]) w(2, `<packagedElement xmi:type="uml:PrimitiveType" xmi:id="${id}" name="${t}"/>`);
  // rôles
  for (const r of d.organisation.roles) {
    w(2, `<packagedElement xmi:type="uml:Class" xmi:id="role_${r.id}" name="${escAttr(r.id)}">`);
    r.allowedActions.forEach((a, i) => w(3, `<ownedOperation xmi:id="role_${r.id}_op${i}" name="${escAttr(a)}"/>`));
    w(2, '</packagedElement>');
    app('roleClass', 'Class', `role_${r.id}`, { actorKind: r.actorKind, description: r.description, deviceKinds: r.deviceKinds?.length ? r.deviceKinds.join(',') : undefined });
  }
  // classes d'appareil «systemUser» (lot B)
  for (const dev of d.devices ?? []) {
    w(2, `<packagedElement xmi:type="uml:Class" xmi:id="dev_${dev.id}" name="${escAttr(dev.id)}">`);
    if (dev.extends) w(3, `<generalization xmi:type="uml:Generalization" xmi:id="gen_dev_${dev.id}" general="dev_${dev.extends}"/>`);
    w(2, '</packagedElement>');
    app('systemUser', 'Class', `dev_${dev.id}`, { deviceKind: dev.kind, capabilities: dev.capabilities.length ? dev.capabilities.join(',') : undefined, tags: dev.tags.length ? dev.tags.join(',') : undefined, description: dev.description });
  }
  // énumérations (une par propriété énumérée)
  const enumId = (k, p) => `enum_${k.id}_${p.name}`;
  for (const k of d.classes) for (const p of k.properties) if (p.type === 'enum') {
    w(2, `<packagedElement xmi:type="uml:Enumeration" xmi:id="${enumId(k, p)}" name="${escAttr(`${k.id}_${p.name}`)}">`);
    for (const val of p.values) w(3, `<ownedLiteral xmi:type="uml:EnumerationLiteral" xmi:id="${enumId(k, p)}_${val}" name="${escAttr(val)}"/>`);
    w(2, '</packagedElement>');
  }
  // classes
  const relId = (k, i) => `assoc_${k.id}_${i}`;
  for (const k of d.classes) {
    w(2, `<packagedElement xmi:type="uml:Class" xmi:id="c_${k.id}" name="${escAttr(k.id)}"${attrs({ isAbstract: k.abstract ? 'true' : undefined })}>`);
    if (k.extends) w(3, `<generalization xmi:type="uml:Generalization" xmi:id="gen_${k.id}" general="c_${k.extends}"/>`);
    k.constraints.forEach((c, i) => rule(3, `rule_${k.id}_${i}`, `inv${i + 1}`, c));
    for (const p of k.properties) {
      const pid = `p_${k.id}_${p.name}`;
      w(3, `<ownedAttribute xmi:type="uml:Property" xmi:id="${pid}" name="${escAttr(p.name)}" type="${p.type === 'enum' ? enumId(k, p) : typeIds[p.type]}">`);
      if (p.default !== undefined && p.default !== null) {
        const lit = p.type === 'enum' ? `<defaultValue xmi:type="uml:InstanceValue" xmi:id="${pid}_def" instance="${enumId(k, p)}_${p.default}"/>`
          : `<defaultValue xmi:type="uml:${{ bool: 'LiteralBoolean', int: 'LiteralInteger', float: 'LiteralReal' }[p.type] ?? 'LiteralString'}" xmi:id="${pid}_def" value="${escAttr(p.default)}"/>`;
        w(4, lit);
      }
      w(3, '</ownedAttribute>');
      const tags = { label: p.label, unit: p.unit, type: p.type === 'ref' ? 'ref' : undefined, display: p.display, legacyPath: p.legacyPath };
      if (p.range) { tags.min = p.range[0]; tags.max = p.range[1]; }
      tags.writableBy = p.writableBy.join(',');
      if (p.editableOn?.length) tags.editableOn = p.editableOn.join(',');
      tags.observable = p.observable ? 'true' : 'false';
      if (p.valueLabels) tags.valueLabels = JSON.stringify(p.valueLabels);
      app('xrProperty', 'Property', pid, tags);
      if (p.topological) app('topologicalProperty', 'Property', pid, { axis: p.topological.axis });
    }
    k.relations.forEach((rel, i) => {
      const aid = relId(k, i), eid = `${aid}_end`;
      const composite = rel.kind === 'composition';
      const [lo, hi] = rel.cardinality.includes('..') ? rel.cardinality.split('..') : [rel.cardinality, rel.cardinality];
      w(3, `<ownedAttribute xmi:type="uml:Property" xmi:id="${eid}" ${attrs({ name: rel.role })} type="c_${rel.target}" association="${aid}"${attrs({ aggregation: composite ? 'composite' : undefined })}>`);
      w(4, `<lowerValue xmi:type="uml:LiteralInteger" xmi:id="${eid}_lo" value="${lo === '*' ? 0 : lo}"/>`);
      w(4, `<upperValue xmi:type="uml:LiteralUnlimitedNatural" xmi:id="${eid}_hi" value="${hi}"/>`);
      w(3, '</ownedAttribute>');
    });
    const desc = k.description;
    if (desc) w(3, `<ownedComment xmi:type="uml:Comment" xmi:id="cm_${k.id}"><body>${escText(desc)}</body></ownedComment>`);
    w(2, '</packagedElement>');
    const tags = { displayName: k.name !== k.id ? k.name : undefined, machine: k.machine, stereotypes: k.stereotypes.join(',') };
    for (const key of ['selectable', 'blocksRay', 'hoverable', 'morph']) if (k.interaction && k.interaction[key] !== undefined) tags[key] = String(k.interaction[key]);
    if (k.representation && Object.keys(k.representation).length) tags.representation = JSON.stringify(k.representation);
    if (k.enforceConstraints === true) tags.enforceConstraints = 'true';   // lot M1
    app('entityClass', 'Class', `c_${k.id}`, tags);
    k.relations.forEach((rel, i) => {
      w(2, `<packagedElement xmi:type="uml:Association" xmi:id="${relId(k, i)}" memberEnd="${relId(k, i)}_end ${relId(k, i)}_src">`);
      w(3, `<ownedEnd xmi:type="uml:Property" xmi:id="${relId(k, i)}_src" type="c_${k.id}" association="${relId(k, i)}"/>`);
      w(2, '</packagedElement>');
      if (rel.kind === 'physicallyLinked') app('physicallyLinked', 'Association', relId(k, i), {});
      if (rel.kind === 'composition') app('composition', 'Association', relId(k, i), {});
    });
  }
  // agents
  for (const a of d.agents) {
    w(2, `<packagedElement xmi:type="uml:Class" xmi:id="agent_${a.id}" name="${escAttr(a.id)}">`);
    if (a.extends) w(3, `<generalization xmi:type="uml:Generalization" xmi:id="gen_agent_${a.id}" general="c_${a.extends}"/>`);
    a.goals.forEach((g, i) => rule(3, `goal_${a.id}_${i}`, `but${i + 1}`, g));
    w(2, '</packagedElement>');
    app('agentClass', 'Class', `agent_${a.id}`, { perceptionRadius: a.perception.radius, perceptionFov: a.perception.fov, behavior: a.behavior, languages: a.languages.join(','), description: a.description, mode: a.mode, locomotion: a.locomotion, speed: a.speed, simulates: a.simulates });
  }
  // machines à états
  for (const m of d.machines) {
    const sid = (n) => `s_${m.id}_${n}`;
    w(2, `<packagedElement xmi:type="uml:StateMachine" xmi:id="sm_${m.id}" name="${escAttr(m.id)}">`);
    if (m.description) w(3, `<ownedComment xmi:type="uml:Comment" xmi:id="cm_sm_${m.id}"><body>${escText(m.description)}</body></ownedComment>`);
    w(3, `<region xmi:type="uml:Region" xmi:id="r_${m.id}" name="region">`);
    w(4, `<subvertex xmi:type="uml:Pseudostate" xmi:id="init_${m.id}" name="init" kind="initial"/>`);
    for (const st of m.states) {
      const open = st.onEnter.length || st.onExit.length;
      w(4, `<subvertex xmi:type="uml:State" xmi:id="${sid(st.name)}" name="${escAttr(st.name)}"${open ? '' : '/'}>`);
      if (open) { behaviour(5, 'entry', `${sid(st.name)}_en`, st.onEnter); behaviour(5, 'exit', `${sid(st.name)}_ex`, st.onExit); w(4, '</subvertex>'); }
    }
    w(4, `<transition xmi:type="uml:Transition" xmi:id="ti_${m.id}" source="init_${m.id}" target="${sid(m.initial)}"/>`);
    m.transitions.forEach((t, i) => {
      w(4, `<transition xmi:type="uml:Transition" xmi:id="t_${m.id}_${i}" source="${sid(t.from)}" target="${sid(t.to)}">`);
      w(5, `<trigger xmi:type="uml:Trigger" xmi:id="t_${m.id}_${i}_tr" name="${escAttr(t.on)}"/>`);
      if (t.guard) w(5, `<guard xmi:type="uml:Constraint" xmi:id="t_${m.id}_${i}_g"><specification xmi:type="uml:OpaqueExpression" xmi:id="t_${m.id}_${i}_gs"><body>${escText(t.guard)}</body></specification></guard>`);
      behaviour(5, 'effect', `t_${m.id}_${i}_ef`, t.effect);
      w(4, '</transition>');
    });
    w(3, '</region>');
    w(2, '</packagedElement>');
    app('xrMachine', 'StateMachine', `sm_${m.id}`, { status: m.status });
  }
  w(1, '</uml:Model>');
  app('xrDomain', 'Model', 'model', { domainId: d.id, displayName: d.name, description: d.description, interactionByDevice: d.interaction?.byDevice && Object.keys(d.interaction.byDevice).length ? JSON.stringify(d.interaction.byDevice) : undefined, representationByDevice: d.representation?.byDevice && Object.keys(d.representation.byDevice).length ? JSON.stringify(d.representation.byDevice) : undefined });
  out.push(...stereos);
  w(0, '</xmi:XMI>');
  return `${out.join('\n')}\n`;
}

export { XmlError, XML_LIMITS };
