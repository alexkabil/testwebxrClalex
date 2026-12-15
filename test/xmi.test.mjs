// Test de l'import XMI (phase 1b) : analyseur XML borné, conversion UML → domaine XR-VEM, rapport, documents HOSTILES, ligne de commande,
// round-trip domaine → XMI → domaine, et chargement du résultat par un serveur éphémère (DOMAIN=…).
// Les fixtures de test/fixtures/xmi/ sont écrites À LA MAIN dans le style de Papyrus et de Modelio : ce ne sont PAS des exports réels.
// Usage : node test/xmi.test.mjs  (ou npm run test:xmi)
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseXml, decodeXmlBytes, XmlError, LIMITS } from '../tools/xml-safe.mjs';
import { convertXmi, domainToXmi, formatReport, sanitizeId, PROFILE_NS } from '../tools/xmi-lib.mjs';
import { diffJson } from '../tools/derive-lib.mjs';
import { validateDomain, validateScene, buildWorld, resolveClass } from '../public/js/metamodel.js';
import { loadDomainDocs } from '../server/domain.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'test', 'fixtures', 'xmi');
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-xmi-'));
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);
const read = (f) => readFileSync(path.join(FIX, f));
const cls = (d, id) => d.classes.find((k) => k.id === id);
const prop = (k, n) => k?.properties.find((p) => p.name === n);
const warned = (r, frag) => r.warnings.some((w) => w.message.includes(frag));
const ignoredType = (r, t) => r.toJSON().ignored.some((e) => e.type === t);
/** Lance fn : renvoie l'erreur levée (ou null). */
const thrown = (fn) => { try { fn(); return null; } catch (e) { return e; } };
const xmlErr = (input, limits) => { const e = thrown(() => parseXml(input, limits)); return e instanceof XmlError ? e : (e ? { code: `NON-XmlError: ${e?.name}: ${e?.message}` } : null); };

const NS = 'xmlns:xmi="http://schema.omg.org/spec/XMI/2.1" xmlns:uml="http://schema.omg.org/spec/UML/2.1.2"';
const wrap = (inner, apps = '', name = 'T') => `<?xml version="1.0"?><xmi:XMI xmi:version="2.1" ${NS} xmlns:xrvem="${PROFILE_NS}"><uml:Model xmi:id="m" name="${name}">${inner}</uml:Model>${apps}</xmi:XMI>`;
const klass = (id, name, inner = '', extra = '') => `<packagedElement xmi:type="uml:Class" xmi:id="${id}" name="${name}"${extra}>${inner}</packagedElement>`;
const prim = '<packagedElement xmi:type="uml:PrimitiveType" xmi:id="tI" name="Integer"/><packagedElement xmi:type="uml:PrimitiveType" xmi:id="tS" name="String"/>';

/* =================================================================== 1 */
section('1. Analyseur XML : documents bien formés');
let p = parseXml('<?xml version="1.0"?><a x="1" y=\'2 &amp; 3\'><!-- c --><b/><?pi data?><![CDATA[<z> & ]]>t&lt;&#233;&#x1F600;</a>');
check(p.root.name === 'a' && p.root.attrs.get('x') === '1' && p.root.attrs.get('y') === '2 & 3', 'éléments, attributs, entités prédéfinies');
check(p.root.text === '<z> & t<é😀' && p.root.children.length === 1, 'CDATA, références numériques (é, émoji), commentaires et instructions ignorés', J(p.root.text));
check(parseXml('<a x="l1\nl2\tl3"/>').root.attrs.get('x') === 'l1 l2 l3', 'normalisation des espaces dans les valeurs d’attributs');
check(parseXml('<a x="&#10;"/>').root.attrs.get('x') === '\n', 'référence numérique conservée dans une valeur d’attribut');
p = parseXml('<r xmlns:Z="http://www.omg.org/spec/XMI/20131001" Z:id="a" Z:type="uml:Class"/>');
check(p.root.attrs.get('xmi:id') === 'a' && p.root.attrs.get('xmi:type') === 'uml:Class', 'préfixe XMI quelconque ramené à « xmi: »');
p = parseXml('<r xmi:id="a" xmi.version="2"/>');
check(p.root.attrs.get('xmi:id') === 'a', '« xmi: » sans déclaration xmlns : accepté');
p = parseXml('<r xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="uml:Class"/>');
check(p.root.attrs.get('xmi:type') === 'uml:Class', 'xsi:type reconnu comme xmi:type');
p = parseXml('<u:A xmlns:u="urn:x" xmlns="urn:d"><B/><u:C/></u:A>');
check(p.root.ns === 'urn:x' && p.root.children[0].ns === 'urn:d' && p.root.children[1].name === 'C', 'espaces de noms des éléments (préfixé, par défaut)');
check(parseXml('﻿<a/>').root.name === 'a', 'BOM UTF-8 en tête d’un texte');
check(parseXml(Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from('<a>é</a>')])).root.text === 'é', 'octets UTF-8 avec BOM');
check(parseXml(Buffer.from('<a>é</a>')).root.text === 'é', 'octets UTF-8 sans BOM');
check(parseXml(Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from('<a>é</a>', 'utf16le')])).root.text === 'é', 'UTF-16 petit-boutiste avec BOM');
check(parseXml(Buffer.concat([Buffer.from([0xFE, 0xFF]), Buffer.from('<a>é</a>', 'utf16le').swap16()])).root.text === 'é', 'UTF-16 gros-boutiste avec BOM');
check(parseXml(Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><a>é</a>', 'latin1')).root.text === 'é', 'ISO-8859-1 déclaré');
p = parseXml('<a>\n  <b>\n  </b>\n</a>');
check(p.locate(p.root.children[0].pos).line === 2, 'positions : ligne de l’élément');

section('2. Analyseur XML : refus précis (ligne et colonne)');
const E = (src, code, frag, limits) => { const e = xmlErr(src, limits); return e && e.code === code && (!frag || e.message.includes(frag)) ? e : null; };
check(E('<a>\n<b>\n</a>', 'syntax', 'ligne 3'), 'balise fermante qui ne correspond pas : ligne 3', xmlErr('<a>\n<b>\n</a>')?.message);
check(E('<a>', 'syntax', 'non fermé'), 'élément non fermé');
check(E('<a b="1" b="2"/>', 'syntax', 'en double'), 'attribut en double');
check(E('<a b="<"/>', 'syntax', '« < » interdit'), '« < » dans une valeur d’attribut');
check(E('<a b=1/>', 'syntax', 'guillemets'), 'valeur sans guillemets');
check(E('<a b="1"c="2"/>', 'syntax', 'espace attendu'), 'attributs collés');
check(E('<a/><b/>', 'syntax', 'plusieurs éléments racine'), 'deux éléments racine');
check(E('x<a/>', 'syntax', 'en dehors'), 'texte avant la racine');
check(E('<a/>x', 'syntax', 'en dehors'), 'texte après la racine');
check(E('', 'syntax', 'vide') && E('   \n  ', 'syntax', 'vide'), 'document vide');
check(E('<a><!-- jamais fermé </a>', 'syntax', 'commentaire non terminé'), 'commentaire non terminé');
check(E('<a><![CDATA[ jamais fermé </a>', 'syntax', 'CDATA non terminée'), 'CDATA non terminée');
check(E('<a>&amp</a>', 'entity') && E('<a>&</a>', 'entity'), 'entité sans point-virgule');
check(E('<1a/>', 'syntax'), 'nom d’élément invalide');
check(E('<a></a></a>', 'syntax'), 'balise fermante en trop');
check(E('<a\u0000/>', 'chars', 'U+0000'), 'caractère NUL refusé');
check(E('<a>\u0001</a>', 'chars'), 'caractère de contrôle refusé');
check(E('<a>\uD800</a>', 'chars'), 'demi-paire de substitution refusée');
check(E('<a>&#0;</a>', 'entity') && E('<a>&#x110000;</a>', 'entity') && E('<a>&#xD800;</a>', 'entity') && E('<a>&#x1;</a>', 'entity'), 'références numériques interdites (NUL, hors Unicode, substitut, contrôle)');
check(E(Buffer.from([0x3C, 0x61, 0x3E, 0xFF, 0xFE, 0x3C, 0x2F, 0x61, 0x3E]), 'encoding', 'UTF-8'), 'UTF-8 invalide : refusé (jamais de U+FFFD silencieux)');
check(E(Buffer.from('<?xml version="1.0" encoding="Shift_JIS"?><a/>'), 'encoding', 'non pris en charge'), 'encodage déclaré inconnu');
check(E(Buffer.from('<?xml version="1.0" encoding="UTF-16"?><a/>'), 'encoding'), 'UTF-16 déclaré mais absent');
check(E(Buffer.from([0, 0, 0, 0x3C, 0, 0, 0, 0x61]), 'encoding', 'UTF-32'), 'UTF-32 refusé');
check(E(Buffer.from([0xFF, 0xFE, 0x3C]), 'encoding'), 'UTF-16 tronqué (octet impair)');
check(E(42, 'syntax') && E(null, 'syntax') && E({}, 'syntax'), 'entrée qui n’est ni texte ni octets');

section('3. XMI HOSTILES : DTD, entités, bombes');
const canary = path.join(TMP, 'canari.txt');
writeFileSync(canary, 'SECRET-CANARI-0451');
const canaryUrl = `file:///${canary.replace(/\\/g, '/')}`;
const xxe = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "${canaryUrl}">]><xmi:XMI ${NS}><uml:Model xmi:id="m" name="&e;"/></xmi:XMI>`;
check(E(xxe, 'dtd', 'DOCTYPE'), 'XXE (entité externe SYSTEM) : refusée au DOCTYPE');
let rep = convertXmi(xxe);
check(!rep.ok && rep.domain === null && !JSON.stringify(rep.report.toJSON()).includes('SECRET-CANARI') && !formatReport(rep.report).includes('SECRET-CANARI'), 'XXE : conversion refusée, le contenu du fichier visé n’apparaît nulle part', J(rep.report.errors));
check(E(`<!DOCTYPE x SYSTEM "${canaryUrl}"><x/>`, 'dtd'), 'DTD externe (DOCTYPE SYSTEM) refusée');
check(E('<!DOCTYPE x [<!ENTITY % p SYSTEM "http://127.0.0.1:9/x"> %p;]><x/>', 'dtd'), 'entité paramètre refusée');
check(E('<x><!ENTITY a "b"></x>', 'dtd', 'ENTITY') && E('<x><!ELEMENT y ANY></x>', 'dtd'), '<!ENTITY> / <!ELEMENT> hors DOCTYPE refusés');
check(E('<!doctype x><x/>', 'dtd'), '« doctype » en minuscules refusé aussi');
check(E('<x>&e;</x>', 'entity', 'non définie') && E('<x>&amp;&lol;</x>', 'entity'), 'entité non définie : jamais développée');
check(E('<x a="&secret;"/>', 'entity'), 'entité dans une valeur d’attribut refusée');
const laughs = readFileSync(path.join(FIX, 'hostile-billion-laughs.xmi'), 'utf8');
let t0 = Date.now();
rep = convertXmi(laughs);
check(!rep.ok && rep.report.errors[0].code === 'dtd' && Date.now() - t0 < 500, `« billion laughs » (fixture) refusé en ${Date.now() - t0} ms, sans développement`, J(rep.report.errors));
rep = convertXmi(read('hostile-xxe.xmi'));
check(!rep.ok && rep.report.errors[0].code === 'dtd', 'XXE (fixture) : refusé');
const lolBig = `<?xml version="1.0"?><!DOCTYPE l [${Array.from({ length: 9 }, (_, i) => `<!ENTITY l${i + 1} "${`&l${i};`.repeat(10)}">`).join('')}<!ENTITY l0 "lol">]><r>&l9;</r>`;
check(E(lolBig, 'dtd'), 'billion laughs généré : refusé');
// l'entité prédéfinie ne se « récursive » pas : &amp;amp; donne le texte « &amp; », pas « & »
check(parseXml('<a>&amp;amp;</a>').root.text === '&amp;', '&amp;amp; est développé UNE fois (« &amp; »), pas récursivement');

section('4. XMI HOSTILES : bornes (profondeur, taille, nombre)');
t0 = Date.now();
let e = xmlErr('<a>'.repeat(100000));
check(e?.code === 'depth' && Date.now() - t0 < 500, `100 000 niveaux imbriqués : refusé (« depth ») en ${Date.now() - t0} ms, sans débordement de pile`, e?.code);
e = xmlErr(`${'<a>'.repeat(60)}${'</a>'.repeat(60)}`);
check(e === null, '60 niveaux (bien formé) : accepté');
check(E('<a><b><c/></b></a>', 'depth', 'profonde', { maxDepth: 2 }), 'profondeur configurable');
e = xmlErr(`<r>${'<e/>'.repeat(50)}</r>`, { maxElements: 40 });
check(e?.code === 'limit' && e.message.includes('éléments'), 'trop d’éléments');
e = xmlErr(`<a ${Array.from({ length: 101 }, (_, i) => `a${i}="1"`).join(' ')}/>`);
check(e?.code === 'limit' && e.message.includes('attributs'), 'plus de 100 attributs sur un élément');
e = xmlErr(`<a ${Array.from({ length: 11 }, (_, i) => `xmlns:p${i}="u${i}"`).join(' ')}/>`, { maxNsDecls: 10 });
check(e?.code === 'limit' && e.message.includes('espaces de noms'), 'trop de déclarations xmlns');
e = xmlErr(`<${'n'.repeat(300)}/>`);
check(e?.code === 'limit' && e.message.includes('nom trop long'), 'nom d’élément de 300 caractères');
e = xmlErr(`<a ${'b'.repeat(300)}="1"/>`);
check(e?.code === 'limit', 'nom d’attribut de 300 caractères');
e = xmlErr(`<a b="${'x'.repeat(LIMITS.maxAttrValue + 1)}"/>`);
check(e?.code === 'limit' && e.message.includes('trop longue'), 'valeur d’attribut trop longue');
e = xmlErr(`<a>${'x'.repeat(2000)}</a>`, { maxText: 1000 });
check(e?.code === 'limit' && e.message.includes('texte trop long'), 'texte trop long');
e = xmlErr(`<a><![CDATA[${'x'.repeat(2000)}]]></a>`, { maxText: 1000 });
check(e?.code === 'limit', 'CDATA trop longue');
e = xmlErr(`<a>${'x'.repeat(5000)}</a>`, { maxBytes: 1000 });
check(e?.code === 'size', 'document plus gros que la limite (texte)');
e = xmlErr(Buffer.alloc(2000, 0x20), { maxBytes: 1000 });
check(e?.code === 'size', 'document plus gros que la limite (octets)');
const big = `<r>${'<e a="1" b="x &amp; y"/>'.repeat(100000)}</r>`;
t0 = Date.now();
p = parseXml(big);
check(p.elements === 100001 && Date.now() - t0 < 3000, `document de ${(big.length / 1048576).toFixed(1)} Mo / 100 000 éléments : analysé en ${Date.now() - t0} ms (coût linéaire)`);
t0 = Date.now();
xmlErr(`<a>${'&amp;'.repeat(300000)}</a>`, { maxText: 1e7 });
xmlErr(`<a ${'x'.repeat(10)}="${'&amp;'.repeat(3000)}">${'<!-- -->'.repeat(100000)}</a>`);
check(Date.now() - t0 < 3000, 'entités et commentaires en masse : temps linéaire');
// jamais d'exception « technique »
const garbage = ['<', '<a', '<a ', '<a b', '<a b=', '<a b="', '<a/', '</', '</a', '<!', '<!-', '<![CDATA[', '<?', '&', '<a>&#', '<a>&#x', '<a b="&#', '<<<<', '>>>>', '<a><</a>', '<a>]]></a>', '\u0000', 'plain text', '<a:b:c:d/>', '<:a/>', '<a :b="1"/>', '<a xmlns:="x"/>'];
check(garbage.every((g) => { const x = thrown(() => parseXml(g)); return x === null || x instanceof XmlError; }), 'entrées tronquées ou absurdes : seule XmlError peut sortir', garbage.find((g) => { const x = thrown(() => parseXml(g)); return x && !(x instanceof XmlError); }));
check(({}).polluted === undefined && !('polluted' in Object.prototype), 'aucune pollution de prototype');

section('5. Noms piégés : __proto__, constructor…');
p = parseXml('<__proto__ __proto__="x" constructor="y" toString="z"><__proto__/><constructor/></__proto__>');
check(p.root.name === '__proto__' && p.root.attrs.get('__proto__') === 'x' && p.root.attrs.get('constructor') === 'y' && p.root.children.length === 2, 'éléments et attributs nommés __proto__ / constructor : lus comme n’importe quels autres');
check(Object.getPrototypeOf(p.root.attrs) === Map.prototype && ({}).x === undefined && Object.keys(Object.prototype).length === 0, 'rangés dans des Map : le prototype d’Object n’a pas bougé');
check(sanitizeId('__proto__') === 'proto' && sanitizeId('constructor') === 'constructor' && sanitizeId('') === null && sanitizeId('éà ç') === 'ea_c' && sanitizeId('123abc') === 'abc' && sanitizeId('x'.repeat(100)).length === 40 && sanitizeId('___') === null, 'sanitizeId : jamais de « _ » en tête, jamais vide, 40 caractères');
check(sanitizeId('<script>') === 'script' && sanitizeId('a b/c\\d') === 'a_b_c_d', 'sanitizeId : caractères spéciaux remplacés');

/* =================================================================== 6 */
section('6. Conversion : fixture de style Papyrus (papyrus-bureau.uml)');
const pap = convertXmi(read('papyrus-bureau.uml'), { source: 'papyrus-bureau.uml', demoScene: true });
const pd = pap.domain, pr = pap.report;
check(pap.ok && pd && pr.ok, 'conversion réussie', J(pr.errors));
check(validateDomain(pd).ok && validateDomain(JSON.parse(JSON.stringify(pd))).errors.length === 0, 'le domaine produit passe validateDomain');
check(pd.id === 'bureau' && pd.name.startsWith('Bureau d') && pd.description.includes('bureau d'), 'domaine : id (étiquette domainId), nom et description (commentaire)', J([pd.id, pd.name, pd.description]));
check(J(pd.classes.map((k) => k.id)) === J(['Objet', 'Meuble', 'Table', 'Pied', 'Lampe', 'Tiroir', 'Chaise', 'Bureau_d_angle']), 'classes dans l’ordre du document, identifiants assainis', J(pd.classes.map((k) => k.id)));
check(cls(pd, 'Objet').abstract && cls(pd, 'Meuble').abstract && !cls(pd, 'Table').abstract, 'isAbstract');
check(cls(pd, 'Meuble').extends === 'Objet' && cls(pd, 'Table').extends === 'Meuble' && cls(pd, 'Tiroir').extends === 'Meuble', 'héritage (generalization)');
check(cls(pd, 'Table').name === 'Table de bureau' && cls(pd, 'Bureau_d_angle').name === 'Bureau d\'angle', 'nom d’affichage : étiquette displayName, sinon nom UML d’origine');
check(cls(pd, 'Table').stereotypes.join() === 'entityClass' && cls(pd, 'Chaise').stereotypes.length === 0, 'stéréotypes retenus');
const hauteur = prop(cls(pd, 'Table'), 'hauteur');
check(hauteur.type === 'float' && hauteur.default === 0.75, 'Real (href pathmap) → float, valeur par défaut LiteralReal');
check(prop(cls(pd, 'Objet'), 'found').type === 'bool' && prop(cls(pd, 'Objet'), 'found').label === 'Trouvé' && prop(cls(pd, 'Objet'), 'found').observable === true, 'Boolean → bool, étiquettes label / observable');
check(J(prop(cls(pd, 'Objet'), 'found').writableBy) === J(['Participant', 'Admin']), 'writableBy étiqueté');
check(prop(cls(pd, 'Meuble'), 'couleur').type === 'color' && prop(cls(pd, 'Meuble'), 'couleur').default === '#aa7744', 'étiquette type=color sur un String');
check(prop(cls(pd, 'Meuble'), 'poids').type === 'string' && warned(pr, 'type « Poids » inconnu'), 'type inconnu → texte + avertissement');
check(prop(cls(pd, 'Table'), 'axeVertical').topological?.axis === 'VerticalUp', '«topologicalProperty» → topological.axis');
const rels = Object.fromEntries(cls(pd, 'Table').relations.map((r) => [r.role, r]));
check(rels.pieds.kind === 'composition' && rels.pieds.target === 'Pied' && rels.pieds.cardinality === '3..4', 'aggregation=composite → composition, multiplicité 3..4', J(rels.pieds));
check(rels.tiroirs.kind === 'relatedTo' && rels.tiroirs.cardinality === '0..2', 'association simple → relatedTo, 0..2');
check(rels.lampe.kind === 'physicallyLinked' && rels.lampe.cardinality === '0..1', '«physicallyLinked» (sur l’association) → physicallyLinked');
check(cls(pd, 'Chaise').relations[0]?.target === 'Table' && cls(pd, 'Chaise').relations[0].role === 'tableProche', 'relation portée par une autre classe');
const tir = cls(pd, 'Tiroir');
check(prop(tir, 'ouverture').range?.join() === '0,1' && prop(tir, 'ouverture').unit === 'm', 'étiquettes min / max / unit');
const etat = prop(tir, 'etat');
check(etat.type === 'enum' && J(etat.values) === J(['Ferme', 'EnSortie', 'Ouvert', 'En_rentree']) && etat.default === 'Ferme', 'Enumeration → enum (littéral « En rentrée » assaini), défaut InstanceValue', J(etat));
check(etat.valueLabels.En_rentree === 'En rentrée' && etat.valueLabels.Ferme === 'Fermé', 'libellés : nom d’origine du littéral + étiquette valueLabels');
check(J(etat.writableBy) === J(['Admin']), 'writableBy = Admin seul');
check(J(prop(cls(pd, 'Lampe'), 'puissance').writableBy) === J(['Participant']) && warned(pr, 'rôle « Fantome » inconnu'), 'rôle inconnu retiré de writableBy + avertissement');
check(J(prop(cls(pd, 'Pied') ?? { properties: [] }, 'x') ?? null) === 'null' && cls(pd, 'Pied').interaction.selectable === false && cls(pd, 'Pied').interaction.blocksRay === false, 'étiquettes d’interaction');
check(cls(pd, 'Meuble').representation.shape === 'box' && cls(pd, 'Meuble').representation.s === 0.5 && cls(pd, 'Meuble').representation.material.color === '#aa7744', 'étiquettes shape / scale / color → représentation partielle');
check(cls(pd, 'Tiroir').representation.s === 0.4 && cls(pd, 'Tiroir').representation.material.color === '#c8a070', 'étiquette representation (JSON)');
check(cls(pd, 'Table').constraints[0] === 'self.pieds->size() >= 3' && J(tir.constraints) === J(['self.ouverture >= 0 and self.ouverture <= 1']), 'ownedRule → contraintes (texte, « < » et « > » conservés)');
check(tir.machine === 'DrawerMachine' && cls(pd, 'Table').machine === undefined, 'machine rattachée à sa classe');
const dm = pd.machines[0];
check(dm.id === 'DrawerMachine' && dm.initial === 'Closed' && J(dm.states.map((s) => s.name)) === J(['Closed', 'SlidingOut', 'Open', 'SlidingIn']), 'machine : états et état initial (pseudo-état → transition initiale)');
check(dm.transitions.length === 4 && warned(pr, 'sans déclencheur'), 'transition sans déclencheur ignorée (4 transitions gardées)');
check(dm.transitions[0].on === 'signal' && dm.transitions[0].guard === 'event.name = \'PullEvent\'', 'SignalEvent → signal + garde sur le nom', J(dm.transitions[0]));
check(dm.transitions[1].on === 'property.changed' && dm.transitions[1].guard === 'self.ouverture >= 1', 'ChangeEvent → property.changed ; garde OpaqueExpression');
check(dm.transitions[3].on === 'user.select' && dm.transitions[3].guard === 'self.ouverture < 0.05', 'déclencheur nommé « user.select » reconnu tel quel');
check(dm.transitions[0].effect[0].kind === 'setProperty' && dm.transitions[0].effect[0].target === 'self.etat' && dm.transitions[0].effect[0].value === 'EnSortie', 'effet : « setProperty target="…" value="…" »');
check(dm.transitions[1].effect.length === 2 && dm.transitions[1].effect[0].value === true, 'effet sur plusieurs lignes ; valeur booléenne');
check(dm.states[1].onEnter[0].kind === 'setPresentation' && dm.states[1].onEnter[0].halo === 'holder.color', 'entry → onEnter');
const ag = pd.agents[0];
check(ag.id === 'Assistant' && ag.extends === 'Objet' && ag.perception.radius === 6 && ag.perception.fov === 90 && J(ag.goals) === J(['self.found']) && J(ag.languages) === J(['fipa-acl']), '«agentClass» → agents[] (héritage, perception, buts = ownedRule, langages)', J(ag));
check(!cls(pd, 'Assistant'), 'un agent n’est pas aussi une classe d’entité');
check(J(pd.organisation.roles.map((r) => r.id)) === J(['Participant', 'Admin', 'Moniteur', 'Editeur']) && pd.organisation.roles[0].actorKind === 'any' && pd.organisation.roles[1].actorKind === 'human', '«roleClass» → rôles (+ rôle standard manquant ajouté)', J(pd.organisation.roles.map((r) => r.id)));
check(J(pd.organisation.roles[0].allowedActions) === J(['select', 'setParam']), 'opérations d’un rôle → allowedActions');
check(pd.organisation.procedures.length === 0 && pd.generators.length === 0, 'aucune procédure ni générateur (hors périmètre)');
check(cls(pd, 'Bureau_d_angle').extends === 'Table' && warned(pr, 'héritage multiple'), 'héritage multiple : premier parent + avertissement');
check(J(pr.missingStereotypes.map((m) => m.name)) === J(['Chaise']) && pr.missingStereotypes[0].expected === 'entityClass' && pr.missingStereotypes[0].line > 0, 'stéréotype «entityClass» manquant signalé (avec la ligne)', J(pr.missingStereotypes));
check(['Activity', 'Actor', 'UseCase', 'InstanceSpecification', 'Dependency', 'Interface', 'Association', 'Operation'].every((t) => ignoredType(pr, t)), 'éléments non supportés listés dans « ignored » (activité, acteur, cas d’utilisation, instance, dépendance, interface, association orpheline, opération)', J(pr.toJSON().ignored.map((x) => x.type)));
check(warned(pr, 'étiquette inconnue « foo »'), 'étiquette inconnue signalée');
check(pr.profile.applied && pr.profile.stereotypes.entityClass === 7 && pr.profile.stereotypes.agentClass === 1 && pr.profile.stereotypes.composition === 1, 'rapport : stéréotypes comptés');
check(pr.summary.classes === 8 && pr.summary.machines === 1 && pr.summary.agents === 1 && pr.summary.relations === 4 && pr.summary.enums === 1, 'rapport : résumé chiffré', J(pr.summary));
check(pr.converted.some((c) => c.kind === 'class' && c.id === 'Table') && pr.converted.some((c) => c.kind === 'machine'), 'rapport : éléments convertis');
check(JSON.parse(JSON.stringify(pr.toJSON())).ok === true && typeof formatReport(pr) === 'string' && formatReport(pr).includes('Stéréotypes manquants') && formatReport(pr).includes('Éléments ignorés'), 'rapport sérialisable en JSON et en texte');
check(pr.warnings.every((w) => !w.message.includes('clé inconnue')), 'aucune clé inconnue dans le domaine produit');
const sc = validateScene(pap.scene, validateDomain(pd).domain);
check(sc.ok && pap.scene.instances.length === 6 && pap.scene.domain === 'bureau', 'scène de démonstration valide : une instance par classe concrète', J(sc.errors));
const dom1 = loadDomainDocs(pd, pap.scene);
check(dom1.active && dom1.classes.size === 8 && dom1.initialWorld().objects.length === 6, 'chargeable par server/domain.js : 8 classes, monde de 6 objets');
check(resolveClass(validateDomain(pd).domain, 'Tiroir').properties.some((x) => x.name === 'found'), 'propriétés héritées résolues (Tiroir.found vient d’Objet)');
check(convertXmi(read('papyrus-bureau.uml')).scene.instances.length === 0, 'scène vide par défaut');
check(J(convertXmi(read('papyrus-bureau.uml')).domain) === J(convertXmi(read('papyrus-bureau.uml')).domain), 'conversion déterministe');

/* =================================================================== 7 */
section('7. Conversion : fixture de style Modelio (modelio-labo.xmi)');
const mod = convertXmi(read('modelio-labo.xmi'), { source: 'modelio-labo.xmi' });
const md = mod.domain, mr = mod.report;
check(mod.ok && validateDomain(md).ok, 'conversion réussie, domaine valide', J(mr.errors));
check(md.id === 'Laboratoire_d_optique' && md.name.startsWith('Laboratoire d'), 'identifiant tiré du nom du modèle (« Laboratoire d’optique » assaini)', md.id);
check(J(md.classes.map((k) => k.id)) === J(['Instrument', 'Microscope', 'Lentille', 'Echantillon', 'Microscope-2', 'proto']), 'classes : doublon renommé (Microscope-2), __proto__ assaini, accents retirés', J(md.classes.map((k) => k.id)));
check(warned(mr, 'existe déjà, renommé « Microscope-2 »'), 'collision d’identifiants signalée');
check(cls(md, 'Echantillon').name === 'Échantillon' && cls(md, 'Echantillon').description.startsWith('Lame préparée'), 'nom d’origine gardé comme nom d’affichage ; commentaire → description');
check(mr.profile.foreignNamespaces.join() === 'http://modelio.example/profiles/XR-VEM', 'espace de noms de profil différent signalé', J(mr.profile.foreignNamespaces));
check(mr.profile.stereotypes.entityClass === 5 && mr.profile.stereotypes.roleClass === 2 && mr.profile.stereotypes.xrProperty === 3, 'stéréotypes reconnus malgré un autre préfixe et la casse (EntityClass, XrProperty…)');
check(mr.missingStereotypes.length === 1 && mr.missingStereotypes[0].name === 'Microscope', '«entityClass» manquant sur le second Microscope');
const mic = cls(md, 'Microscope');
check(prop(mic, 'grossissement').type === 'int' && prop(mic, 'grossissement').default === 40 && prop(mic, 'grossissement').range.join() === '1,100', 'int : attribut default="40", min / max');
check(prop(mic, 'luminosite').type === 'float' && prop(mic, 'luminosite').range === undefined && warned(mr, 'intervalle min/max incomplet ou inversé'), 'min > max : intervalle ignoré + avertissement');
check(prop(mic, 'focalise').type === 'bool' && prop(mic, 'focalise').default === false, 'booléen « no » → false ; nom accentué assaini (focalisé → focalise)');
check(J(prop(mic, 'grossissement').writableBy) === J(['Etudiant', 'Tuteur']), 'writableBy vers des rôles Interface stéréotypées «roleClass»');
check(prop(cls(md, 'Instrument'), 'mode').type === 'enum' && prop(cls(md, 'Instrument'), 'mode').default === 'Veille', 'enum : valeur par défaut en attribut default');
check(J(prop(cls(md, 'Instrument'), 'numeroSerie').writableBy) === J([]) && prop(cls(md, 'Instrument'), 'numeroSerie').default === 'S-000', 'writableBy="" : lecture seule (distinct d’une étiquette absente)');
check(J(prop(cls(md, 'Echantillon'), 'teinte').writableBy) === J(['Participant', 'Admin']), 'sans étiquette writableBy : droits par défaut (Participant, Admin)');
check(mic.relations.find((r) => r.role === 'lentilles').kind === 'composition' && mic.relations.find((r) => r.role === 'lentilles').cardinality === '1..*', 'composition 1..* (upper « * »)');
check(mic.relations.find((r) => r.role === 'echantillon').cardinality === '1' && mic.relations.find((r) => r.role === 'echantillon').kind === 'relatedTo', 'multiplicité absente = 1 (UML)');
check(prop(mic, 'compteur').type === 'string' && warned(mr, 'Microscope.compteur'), 'attribut typé par une classe absente : texte + avertissement');
check(prop(cls(md, 'Lentille'), 'focale').default === 0 && warned(mr, 'valeur par défaut « infini » invalide'), 'valeur par défaut illisible ignorée (défaut du type)');
check(prop(cls(md, 'Lentille'), 'reference').topological?.axis === 'FrontAxis' && ignoredType(mr, 'Attribute'), 'topologicalProperty ; attribut sans nom ignoré');
const proto = cls(md, 'proto');
check(J(proto.properties.map((x) => x.name)) === J(['constructor', 'proto', 'toString']), 'propriétés « constructor », « __proto__ », « toString » : assainies, rien de spécial', J(proto?.properties.map((x) => x.name)));
check(Object.getPrototypeOf(md.classes) === Array.prototype && ({}).constructor === Object && Object.keys(Object.prototype).length === 0, 'aucune pollution après conversion');
check(thrown(() => buildWorld(validateDomain(md).domain, validateScene(convertXmi(read('modelio-labo.xmi'), { demoScene: true }).scene, validateDomain(md).domain).scene)) === null, 'monde construit sans erreur avec ces noms piégés');
check(mic.machine === 'CycleMicroscope', 'machine reliée à la classe par `context`');
const cm = md.machines[0];
check(J(cm.states.map((s) => s.name)) === J(['Eteint', 'Actif', 'Hors_service', 'Final']) && cm.initial === 'Eteint', 'états (FinalState sans nom → « Final », nom assaini), initial', J(cm.states.map((s) => s.name)));
check(cm.states[1].onEnter[0].kind === 'opaque' && cm.states[1].onEnter[0].name === 'Calibrer' && warned(mr, 'action opaque'), 'comportement nommé sans corps → action opaque + avertissement');
check(cm.states[1].onExit[0].kind === 'notify' && cm.states[1].onExit[0].text === 'Microscope éteint', 'exit : action notify avec texte entre guillemets');
check(cm.transitions.length === 4, '4 transitions (celle vers le pseudo-état « choice » est ignorée)', J(cm.transitions.length));
check(cm.transitions[0].on === 'signal' && cm.transitions[0].guard === 'event.name = \'Allumer\'', 'CallEvent → signal + garde sur le nom');
check(cm.transitions[1].guard === '(event.name = \'Eteindre\') and (self.mode <> \'Veille\')' && cm.transitions[2].on === 'user.leave' && cm.transitions[2].guard === 'self.mode <> \'Veille\'', 'deux déclencheurs = deux transitions ; garde LiteralString combinée', J(cm.transitions.slice(1, 3)));
check(cm.transitions[3].on === 'time', 'TimeEvent → time');
check(ignoredType(mr, 'Pseudostate') && ignoredType(mr, 'Collaboration') && ignoredType(mr, 'Component') && ignoredType(mr, 'InstanceSpecification') && ignoredType(mr, 'Realization'), 'éléments non supportés : pseudo-état, collaboration, composant, instance, réalisation');
const mroles = Object.fromEntries(md.organisation.roles.map((r) => [r.id, r]));
check(mroles.Etudiant.actorKind === 'human' && J(mroles.Etudiant.allowedActions) === J(['observer', 'setParam']) && mroles.Tuteur.actorKind === 'any' && warned(mr, 'actorKind « martien »'), 'rôles portés par des Interface ; actorKind inconnu → any');
check(['Participant', 'Editeur', 'Admin', 'Moniteur'].every((r) => mroles[r]), 'rôles standard ajoutés (aucun n’était déclaré)');
check(md.agents[0].id === 'RobotLabo' && md.agents[0].extends === 'Instrument' && md.agents[0].perception.radius === 10 && warned(mr, 'perceptionRadius hors de'), 'agent : perception hors bornes → défaut + avertissement');
check(mr.repairs.length === 0, 'aucune réparation nécessaire');

/* =================================================================== 8 */
section('8. Conversion : cas limites et tolérance');
let r = convertXmi(wrap(klass('c1', 'Chose', `<ownedAttribute xmi:type="uml:Property" xmi:id="a1" name="n" type="tI"/>`) + prim));
check(r.ok && cls(r.domain, 'Chose') && !r.report.profile.applied && r.report.notes.some((n) => n.includes('aucun stéréotype')) && r.report.missingStereotypes.length === 1, 'UML brut (sans profil) : classe convertie, note et stéréotype manquant');
check(J(prop(cls(r.domain, 'Chose'), 'n').writableBy) === J(['Participant', 'Admin']) && r.domain.organisation.roles.length === 4, 'sans profil : rôles standard et writableBy par défaut');
r = convertXmi(wrap(klass('c1', 'Chose', `<ownedAttribute xmi:type="uml:Property" xmi:id="a1" name="n" type="tI"/>`) + prim), { standardRoles: false, defaultWritableBy: ['Admin'] });
check(r.ok && r.domain.organisation.roles.length === 0 && J(prop(cls(r.domain, 'Chose'), 'n').writableBy) === J([]), 'standardRoles:false : plus de rôle, donc writableBy vide (rôle inconnu écarté)');
r = convertXmi(wrap(''), {});
check(r.ok && r.domain.classes.length === 0 && r.report.summary.classes === 0, 'modèle vide : domaine vide valide');
r = convertXmi('<xmi:XMI xmi:version="1.2" xmi.version="1.2" xmlns:xmi="http://www.omg.org/XMI"><XMI.content/></xmi:XMI>');
check(!r.ok && r.report.errors[0].code === 'unsupported', 'XMI 1.x : refusé avec un message clair');
r = convertXmi('<html><body>pas de l’UML</body></html>');
check(!r.ok && r.report.errors[0].code === 'no-model', 'XML qui n’est pas de l’UML : refusé');
r = convertXmi('<uml:Model xmlns:uml="http://www.eclipse.org/uml2/5.0.0/UML" name="Racine"><packagedElement xmi:type="uml:Class" xmi:id="c" name="Seule"/></uml:Model>');
check(r.ok && cls(r.domain, 'Seule') && r.domain.id === 'Racine', 'uml:Model comme élément racine (fichier .uml de Papyrus)');
r = convertXmi(wrap(klass('c1', 'A', '<generalization xmi:type="uml:Generalization" general="c2"/>') + klass('c2', 'B', '<generalization xmi:type="uml:Generalization" general="c1"/>')));
check(r.ok && warned(r.report, 'cycle d’héritage') && validateDomain(r.domain).ok, 'cycle d’héritage A ↔ B : lien coupé, domaine valide');
r = convertXmi(wrap(klass('c1', 'A', '<generalization xmi:type="uml:Generalization" general="c1"/>')));
check(r.ok && cls(r.domain, 'A').extends === undefined, 'classe qui hérite d’elle-même : lien retiré');
r = convertXmi(wrap(klass('c1', 'A b') + klass('c2', 'A_b') + klass('c3', 'a-b!') + klass('c4', 'A B')));
check(r.ok && J(r.domain.classes.map((k) => k.id)) === J(['A_b', 'A_b-2', 'a-b', 'A_B']), 'collisions après assainissement : suffixes -2, -3…', J(r.domain.classes.map((k) => k.id)));
r = convertXmi(wrap(klass('c1', 'A') + klass('c1', 'B')));
check(r.ok && warned(r.report, 'xmi:id en double'), 'xmi:id en double : premier conservé, avertissement');
r = convertXmi(wrap(Array.from({ length: 250 }, (_, i) => klass(`c${i}`, `K${i}`)).join('')));
check(r.ok && r.domain.classes.length === 200 && warned(r.report, 'plus de 200 classes') && validateDomain(r.domain).ok, '250 classes : tronquées à la limite du métamodèle, domaine valide');
r = convertXmi(wrap(klass('c1', 'A', Array.from({ length: 60 }, (_, i) => `<ownedAttribute xmi:type="uml:Property" xmi:id="p${i}" name="p${i}" type="tI"/>`).join('')) + prim));
check(r.ok && cls(r.domain, 'A').properties.length === 40 && warned(r.report, 'plus de 40 propriétés'), '60 propriétés : tronquées à 40');
const longGuard = 'x'.repeat(400);
const smWith = (guard, extra = '') => `<packagedElement xmi:type="uml:StateMachine" xmi:id="sm" name="M"><region xmi:id="r"><subvertex xmi:type="uml:Pseudostate" xmi:id="i"/><subvertex xmi:type="uml:State" xmi:id="s1" name="A"/><subvertex xmi:type="uml:State" xmi:id="s2" name="B"/><transition xmi:id="t0" source="i" target="s1"/><transition xmi:id="t1" source="s1" target="s2"><trigger xmi:id="tr" name="user.select"/>${guard}${extra}</transition></region></packagedElement>`;
r = convertXmi(wrap(smWith(`<guard xmi:id="g"><specification xmi:type="uml:OpaqueExpression" xmi:id="gs"><body>${longGuard}</body></specification></guard>`)));
check(r.ok && r.domain.machines[0].transitions.length === 0 && warned(r.report, 'transition ignorée (une garde tronquée serait fausse)'), 'garde de 400 caractères : transition ignorée, jamais tronquée');
r = convertXmi(wrap(klass('c1', 'A', `<ownedRule xmi:type="uml:Constraint" xmi:id="rr"><specification xmi:type="uml:OpaqueExpression" xmi:id="rs"><body>${longGuard}</body></specification></ownedRule>`)));
check(r.ok && cls(r.domain, 'A').constraints.length === 0 && warned(r.report, 'contrainte de plus de 300'), 'contrainte trop longue : ignorée, jamais tronquée');
r = convertXmi(wrap(smWith('', '<effect xmi:type="uml:OpaqueBehavior" xmi:id="e"><body>setProperty kind="evil" target="x"\nnotify text="ok"\nformatC\nsetProperty target="x</body></effect>')));
check(r.ok && J(r.domain.machines[0].transitions[0].effect) === J([{ kind: 'notify', text: 'ok' }]) && r.report.warnings.filter((w) => w.code === 'action').length === 3, 'actions : clé « kind » interdite, texte libre et guillemets manquants ignorés ligne par ligne', J(r.domain.machines[0].transitions[0].effect));
r = convertXmi(wrap(smWith('', '<effect xmi:type="uml:OpaqueBehavior" xmi:id="e"><body>' + Array.from({ length: 20 }, (_, i) => `notify text="n${i}"`).join('\n') + '</body></effect>')));
check(r.ok && r.domain.machines[0].transitions[0].effect.length === 12, 'plus de 12 actions : tronquées à la limite');
r = convertXmi(wrap(klass('c1', 'A') + '<packagedElement xmi:type="uml:Enumeration" xmi:id="en" name="Seul"><ownedLiteral xmi:id="l1" name="X"/></packagedElement>' + klass('c2', 'B', '<ownedAttribute xmi:type="uml:Property" xmi:id="p" name="e" type="en"/>')));
check(r.ok && prop(cls(r.domain, 'B'), 'e').type === 'string' && warned(r.report, 'moins de 2 valeurs'), 'énumération à une valeur : propriété texte (un enum en exige 2)');
r = convertXmi(wrap(klass('c1', 'A', '', ' isAbstract="true"') + klass('c2', 'B'), '<xrvem:entityClass xmi:id="s" base_Class="c1" representation="{&quot;shape&quot;:&quot;dodeca&quot;,&quot;s&quot;:0.4}" selectable="peut-etre" shape="pyramide" category="x"/>'));
check(r.ok && validateDomain(r.domain).ok && cls(r.domain, 'A').representation.s === 0.4 && r.report.repairs.length === 1 && r.report.repairs[0].path === 'classes[0].representation.shape', 'valeur invalide dans l’étiquette JSON : retirée par la réparation, domaine valide', J(r.report.repairs));
check(warned(r.report, 'forme « pyramide » inconnue') && warned(r.report, 'étiquette selectable : vrai ou faux') && warned(r.report, 'catégorie « x » inconnue'), 'formes, catégories et booléens invalides : avertissements précis');
r = convertXmi(wrap(klass('c1', 'A') + klass('c2', 'B'), '<xrvem:entityClass xmi:id="s" base_Class="c1" representation="pas du json"/><xrvem:entityClass xmi:id="s2" base_Class="c2" representation="[1,2]"/>'));
check(r.ok && warned(r.report, 'JSON invalide') && warned(r.report, 'objet JSON attendu'), 'étiquette representation : JSON invalide ou non objet signalé');
r = convertXmi(wrap(klass('c1', 'A'), '<xrvem:entityClass xmi:id="s" base_Property="c1"/><xrvem:autreProfil xmi:id="s9" base_Class="c1"/>'));
check(r.ok && warned(r.report, 's’applique à Class') && r.report.profile.otherStereotypes.some((o) => o.name === 'xrvem:autreProfil'), 'stéréotype posé sur la mauvaise métaclasse ; stéréotype d’un autre profil compté, pas interprété');
r = convertXmi(wrap(klass('c1', 'A', '<ownedAttribute xmi:type="uml:Property" xmi:id="p" name="o" type="c1"/><ownedAttribute xmi:type="uml:Property" xmi:id="q" name="r" type="c1"/>'), '<xrvem:xrProperty xmi:id="s" base_Property="q" type="ref"/>'));
check(r.ok && cls(r.domain, 'A').relations.length === 1 && prop(cls(r.domain, 'A'), 'r').type === 'ref', 'attribut typé par une classe : relation ; étiquette type=ref : propriété de référence');
r = convertXmi(wrap(klass('c1', 'A', '<ownedAttribute xmi:type="uml:Property" xmi:id="p" name="x" type="tI"><defaultValue xmi:type="uml:LiteralInteger" xmi:id="d" value="abc"/></ownedAttribute>') + prim, '<xrvem:xrProperty xmi:id="s" base_Property="p" min="5" max="9"/>'));
check(r.ok && prop(cls(r.domain, 'A'), 'x').default === 5 && warned(r.report, 'valeur par défaut « abc » invalide'), 'défaut illisible : ignoré, le défaut du type est ramené dans l’intervalle');
r = convertXmi(wrap(klass('c1', 'A', '', '') + klass('c2', 'B'), '<xrvem:xrDomain xmi:id="d" base_Model="m" domainId="mon domaine!"/>'), { name: 'forcé' });
check(r.ok && r.domain.id === 'force' && warned(r.report, 'ramené à « force »'), 'option name : prioritaire et assainie');
r = convertXmi(wrap('', '<xrvem:xrDomain xmi:id="d" base_Model="m" domainId="viaTag" displayName="Joli nom" description="Desc"/>'));
check(r.ok && r.domain.id === 'viaTag' && r.domain.name === 'Joli nom' && r.domain.description === 'Desc', 'xrDomain : domainId, displayName, description');
r = convertXmi(wrap('<packagedElement xmi:type="uml:Class" xmi:id="c1"/><packagedElement xmi:id="c2" name="SansType"/><packagedElement xmi:type="uml:Enumeration" name="SansId"/>'));
check(r.ok && r.domain.classes.length === 0 && ignoredType(r.report, 'Class') && ignoredType(r.report, 'packagedElement'), 'classe sans nom, élément sans xmi:type : ignorés');
r = convertXmi(`<?xml version="1.0"?><xmi:XMI ${NS}><uml:Model xmi:id="m" name="${'N'.repeat(300)}"/></xmi:XMI>`);
check(r.ok && r.domain.id.length === 40, 'nom de modèle très long : identifiant limité à 40 caractères');
r = convertXmi(wrap(klass('c1', 'T', '<ownedAttribute xmi:type="uml:Property" xmi:id="p" name="v" type="tS"><defaultValue xmi:type="uml:LiteralString" xmi:id="d" value="a&lt;b&gt;&quot;c&quot;&#9;"/></ownedAttribute>') + prim));
check(r.ok && prop(cls(r.domain, 'T'), 'v').default === '' && warned(r.report, 'valeur par défaut'), 'texte par défaut avec « < > » ou tabulation : refusé par le métamodèle, signalé, jamais accepté tel quel');
r = convertXmi(wrap(klass('c1', 'T') , '<xrvem:entityClass xmi:id="s" base_Class="c1" description="a&lt;b&gt; &#10; c" displayName="x&lt;y"/>'));
check(r.ok && !/[<>]/.test(cls(r.domain, 'T').description + cls(r.domain, 'T').name), 'description et nom : « < > » et retours à la ligne neutralisés');
const noThrow = [Buffer.from(''), Buffer.from('<a/>'), '<?xml version="1.0"?>', null, undefined, 12, {}, [], Buffer.alloc(10, 0xFF)];
check(noThrow.every((x) => { try { const o = convertXmi(x); return o && o.ok === false && o.report.errors.length >= 1 && o.domain === null; } catch { return false; } }), 'entrées absurdes (vide, null, nombre, octets aléatoires) : { ok:false } sans exception');

/* =================================================================== 9 */
section('9. Robustesse : mutations aléatoires des fixtures (graine fixe)');
let seed = 20261209;
const rnd = (n) => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % n; };
let mutants = 0, crashed = 0, invalidOk = 0, refused = 0, converted = 0;
for (const f of ['papyrus-bureau.uml', 'modelio-labo.xmi']) {
  const src = read(f).toString('utf8');
  for (let i = 0; i < 250; i++) {
    let s = src;
    const ops = 1 + rnd(4);
    for (let o = 0; o < ops; o++) {
      const at = rnd(s.length), kind = rnd(7);
      if (kind === 0) s = s.slice(0, at);                                               // troncature
      else if (kind === 1) s = s.slice(0, at) + s.slice(at + 1 + rnd(40));              // suppression
      else if (kind === 2) s = s.slice(0, at) + ['<', '>', '&', '"', '&#', '<!--', '<![CDATA[', ']]>', '\u0000', '/'][rnd(10)] + s.slice(at);
      else if (kind === 3) s = s.replace(/xmi:id="[^"]*"/, (m) => (rnd(2) ? 'xmi:id="c1"' : m));          // identifiants en double
      else if (kind === 4) s = s.replace(/ (type|general|source|target|association|classifier|event)="[^"]*"/, ' $1="nulle-part"'); // références cassées
      else if (kind === 5) s = s.replace(/name="[^"]*"/, () => `name="${['', '__proto__', 'constructor', 'x'.repeat(100), '<b>', '1'][rnd(6)]}"`);
      else s = s.slice(0, at) + s.slice(at, at + 200).replace(/"[^"]*"/g, '"?"') + s.slice(at + 200);
    }
    mutants++;
    let out;
    try { out = convertXmi(rnd(2) ? s : Buffer.from(s)); } catch (e) { crashed++; console.log(`     exception : ${e.message}`); continue; }
    if (!out.ok) { if (out.report.errors.length && out.domain === null) refused++; else crashed++; continue; }
    converted++;
    if (!validateDomain(out.domain).ok || !validateScene(out.scene, validateDomain(out.domain).domain).ok) invalidOk++;
  }
}
check(crashed === 0, `${mutants} documents mutés : aucune exception (${refused} refusés, ${converted} convertis)`, `${crashed} exception(s)`);
check(invalidOk === 0 && converted > 100, `tous les domaines produits (${converted}) passent validateDomain et validateScene`, `${invalidOk} invalide(s)`);
check(Object.keys(Object.prototype).length === 0 && ({}).x === undefined, 'prototype d’Object intact après les mutations');

/* =================================================================== 10 */
section('10. Ligne de commande : npm run xmi');
const CLI = path.join(ROOT, 'tools', 'xmi-to-xrm.mjs');
const run = (args, opts = {}) => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 30000, ...opts });
const OUT = path.join(TMP, 'sortie');
let c = run([path.join(FIX, 'papyrus-bureau.uml'), '--out', OUT, '--name', 'bureau', '--demo-scene']);
check(c.status === 0 && ['bureau.xrm.json', 'bureau.xrs.json', 'bureau.conversion.json', 'bureau.conversion.txt'].every((f) => existsSync(path.join(OUT, f))), 'import : 4 fichiers écrits (domaine, scène, rapport JSON et texte), code 0', c.stdout + c.stderr);
check(c.stdout.includes('Stéréotypes manquants') && c.stdout.includes('Éléments ignorés') && c.stdout.includes('npm run derive -- --verify'), 'le rapport texte est affiché, avec la commande de vérification');
const written = JSON.parse(readFileSync(path.join(OUT, 'bureau.xrm.json'), 'utf8'));
check(validateDomain(written).ok && written.id === 'bureau', 'le .xrm.json écrit est valide');
check(JSON.parse(readFileSync(path.join(OUT, 'bureau.conversion.json'), 'utf8')).ok === true, 'le rapport JSON écrit est lisible');
c = run(['tools/derive-domain.mjs', '--verify', path.join(OUT, 'bureau.xrm.json'), path.join(OUT, 'bureau.xrs.json')].slice(1), {});
const v = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'derive-domain.mjs'), '--verify', path.join(OUT, 'bureau.xrm.json'), path.join(OUT, 'bureau.xrs.json')], { cwd: ROOT, encoding: 'utf8' });
check(v.status === 0 && v.stdout.includes('valides'), 'npm run derive -- --verify accepte la sortie', v.stdout + v.stderr);
c = run([path.join(FIX, 'modelio-labo.xmi'), '--out', path.join(TMP, 's2'), '--json', '--no-standard-roles', '--writable-by', 'Admin']);
let j = null; try { j = JSON.parse(c.stdout.split('\n\nÉcrit')[0]); } catch { /* vérifié ci-dessous */ }
check(c.status === 0 && j?.ok === true && j.summary.classes === 6, '--json : rapport JSON sur la sortie standard', c.stdout.slice(0, 200));
check(c.status === 0 && validateDomain(JSON.parse(readFileSync(path.join(TMP, 's2', 'Laboratoire_d_optique.xrm.json'), 'utf8'))).ok, '--no-standard-roles / --writable-by acceptés ; nom de fichier = identifiant de domaine');
c = run([path.join(FIX, 'papyrus-bureau.uml'), '--dry', '--out', path.join(TMP, 'dry')]);
check(c.status === 0 && !existsSync(path.join(TMP, 'dry')), '--dry : n’écrit rien');
for (const f of ['hostile-xxe.xmi', 'hostile-billion-laughs.xmi']) {
  c = run([path.join(FIX, f), '--out', path.join(TMP, 'hostile')]);
  check(c.status === 1 && c.stdout.includes('Conversion impossible') && c.stdout.includes('DTD') && !/\n\s+at /.test(c.stdout + c.stderr) && !existsSync(path.join(TMP, 'hostile')), `${f} : code 1, message clair, aucune trace d’exécution, rien d’écrit`, c.stdout + c.stderr);
}
const hostileFiles = {
  'profond.xmi': '<a>'.repeat(5000),
  'mal-forme.xmi': '<xmi:XMI><uml:Model></xmi:XMI>',
  'latin.xmi': Buffer.from('<?xml version="1.0" encoding="EBCDIC"?><a/>'),
  'octets.xmi': Buffer.from([0xFF, 0xFE, 0x00, 0x01, 0x02]),
};
for (const [f, content] of Object.entries(hostileFiles)) {
  const file = path.join(TMP, f); writeFileSync(file, content);
  c = run([file, '--out', path.join(TMP, 'hostile')]);
  check(c.status === 1 && !/\n\s+at |TypeError|RangeError/.test(c.stdout + c.stderr), `${f} : refusé proprement (code 1)`, c.stdout + c.stderr);
}
writeFileSync(path.join(TMP, 'gros.xmi'), Buffer.alloc(300000, 0x20));
c = run([path.join(TMP, 'gros.xmi'), '--max-size', '0.1']);
check(c.status === 1 && c.stderr.includes('refusé') && c.stderr.includes('Mo'), 'fichier plus gros que --max-size : refusé AVANT lecture (code 1)', c.stderr);
c = run([path.join(TMP, 'gros.xmi'), '--dry']);
check(c.status === 1 && c.stdout.includes('Conversion impossible'), 'fichier de 300 Ko vide de contenu : refusé comme document vide');
c = run([path.join(TMP, 'absent.xmi')]); check(c.status === 2 && c.stderr.includes('introuvable'), 'fichier absent : code 2');
c = run([TMP]); check(c.status === 2 && c.stderr.includes('pas un fichier ordinaire'), 'dossier au lieu d’un fichier : code 2');
c = run(['--zzz']); check(c.status === 2 && c.stderr.includes('option inconnue'), 'option inconnue : code 2');
c = run([]); check(c.status === 2 && c.stderr.includes('usage'), 'sans argument : usage, code 2');
c = run([path.join(FIX, 'papyrus-bureau.uml'), '--out']); check(c.status === 2, 'option sans valeur : code 2');
c = run([path.join(FIX, 'papyrus-bureau.uml'), '--max-size', '999']); check(c.status === 2, '--max-size hors bornes : code 2');
c = run([path.join(FIX, 'papyrus-bureau.uml'), '--dry', '--name', '../../evil']);
check(c.status === 0 && c.stdout.includes('ramené à « evil »'), 'nom de domaine avec « ../ » : assaini en « evil » (il sert de nom de fichier)', c.stdout.slice(0, 300));
c = run([path.join(FIX, 'papyrus-bureau.uml'), '--out', path.join(TMP, 'trav'), '--name', '../../evil']);
check(c.status === 0 && existsSync(path.join(TMP, 'trav', 'evil.xrm.json')) && !existsSync(path.join(TMP, 'evil.xrm.json')), 'aucune écriture hors du dossier de sortie');

/* =================================================================== 11 */
section('11. Round-trip : domaine → XMI → domaine');
const normalize = (d) => validateDomain(d).domain;
const rtOpts = { standardRoles: false };
const initial = JSON.parse(readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrm.json'), 'utf8'));
const ni = normalize(initial);
const expected = JSON.parse(JSON.stringify(ni)); expected.organisation.procedures = []; expected.generators = [];   // hors profil en phase 1b
const xmi1 = domainToXmi(ni);
const back = convertXmi(xmi1, rtOpts);
check(back.ok && J(diffJson(expected, normalize(back.domain))) === '[]', 'monde-initial : domaine → XMI → domaine identique (hors procédures et générateurs)', J(diffJson(expected, normalize(back.domain ?? {}))).slice(0, 400));
check(back.report.warnings.length === 0 && back.report.ignored.size === 0 && back.report.repairs.length === 0 && back.report.missingStereotypes.length === 0, 'aucun avertissement, élément ignoré ni stéréotype manquant au retour', J(back.report.warnings.slice(0, 3)));
check(back.domain.classes.length === 9 && back.domain.machines[0].transitions.length === 9 && back.domain.machines[0].status === 'active' && back.domain.organisation.roles.length === 4, 'monde-initial : 9 classes, machine de sélection active (9 transitions dont les refus), 4 rôles');
check(domainToXmi(back.domain) === xmi1, 'idempotence : exporter le domaine relu redonne exactement le même XMI');
check(parseXml(xmi1).elements > 100 && xmi1.startsWith('<?xml') && xmi1.includes(PROFILE_NS), 'le XMI exporté est du XML bien formé portant l’espace de noms du profil');
const procsKept = convertXmi(domainToXmi(ni), { standardRoles: false });
check(procsKept.domain.organisation.procedures.length === 0, 'les procédures ne sont pas exportées (phase 3) : documenté, pas silencieux');

const rich = {
  format: 'xr-vem-domain', version: 1, id: 'riche', name: 'Domaine riche', description: 'Tous les concepts du profil : "guillemets" & esperluette.',
  devices: [{ id: 'poste', kind: 'computer', capabilities: ['pointer:mouse', 'text-input'], tags: ['bureau'], description: 'Poste fixe' }, { id: 'casque', kind: 'xr-headset', capabilities: ['pointer:ray6dof'], tags: [] }, { id: 'casque-mains', extends: 'casque', capabilities: ['hands:tracking'], tags: ['mains'] }],
  organisation: { roles: [{ id: 'Eleve', actorKind: 'human', deviceKinds: ['computer', 'xr-headset'], allowedActions: ['select', 'setParam'], description: 'Un élève' }, { id: 'Prof', actorKind: 'any', allowedActions: [] }, { id: 'Robot', actorKind: 'agent', allowedActions: ['hover'] }], procedures: [] },
  machines: [
    { id: 'Cycle', initial: 'A', status: 'active', description: 'Machine d’essai & test', states: [{ name: 'A', onEnter: [{ kind: 'notify', text: 'bonjour "monde" & co', to: 'self' }, { kind: 'setProperty', target: 'self.n', value: 3 }], onExit: [{ kind: 'setPresentation', halo: null, flag: true }] }, { name: 'B' }, { name: 'C' }],
      transitions: [{ from: 'A', to: 'B', on: 'user.select', guard: 'self.n < 3 and self.x > 1 or event.name = \'a&b\'', effect: [{ kind: 'sendSignal', name: 'go' }] }, { from: 'B', to: 'C', on: 'time' }, { from: 'C', to: 'A', on: 'signal', guard: 'event.name = \'go\'', effect: [{ kind: 'opaque', name: 'Calibrer' }] }, { from: 'A', to: 'A', on: 'property.changed' }] },
    { id: 'Autre', initial: 'Seul', states: [{ name: 'Seul' }], transitions: [] },
  ],
  classes: [
    { id: 'Base', name: 'Classe de base', abstract: true, stereotypes: ['entityClass', 'custom'], description: 'Racine', properties: [
      { name: 'flag', type: 'bool', default: true, label: 'Drapeau', observable: true, writableBy: ['Eleve', 'Prof'] },
      { name: 'n', type: 'int', range: [0, 10], default: 3, display: 'stars', writableBy: ['Prof'], legacyPath: 'exp.level' },
      { name: 'x', type: 'float', range: [-1.5, 2.5], default: 0.5, unit: 'm', writableBy: [] },
      { name: 'mode', type: 'enum', values: ['un', 'deux', 'trois'], valueLabels: { un: 'Premier', trois: 'Troisième' }, default: 'deux', writableBy: ['Eleve'] },
      { name: 'texte', type: 'string', default: 'a "b" & c', writableBy: ['Prof'] },
      { name: 'couleur', type: 'color', default: '#12ab34', writableBy: ['Prof'] },
      { name: 'cible', type: 'ref', writableBy: ['Prof'] },
      { name: 'axe', type: 'string', topological: { axis: 'FrontAxis' }, writableBy: [] }],
      constraints: ['self.n >= 0 and self.n <= 10', "self.x < 2.5 and self.texte != 'a & b'"], machine: 'Cycle' },
    { id: 'Fille', name: 'Fille', extends: 'Base', interaction: { selectable: false, hoverable: true },
      representation: { kind: 'primitive', shape: 'icosa', s: 0.7, category: 'animated', material: { type: 'standard', color: '#ff0000', opacity: 0.5 }, anim: { spin: { on: true, speed: 12 }, phase: 1.5 } },
      relations: [{ kind: 'composition', target: 'Petite', cardinality: '1..*', role: 'parties' }, { kind: 'physicallyLinked', target: 'Base', cardinality: '0..1', role: 'posee' }, { kind: 'relatedTo', target: 'Fille', cardinality: '2', role: 'voisines' }, { kind: 'relatedTo', target: 'Petite', cardinality: '0..*' }] },
    { id: 'Petite', name: 'Petite', extends: 'Base', machine: 'Autre', representation: { kind: 'model', model: 'm-8820c1ab' }, interaction: { morph: false, blocksRay: false } },
  ],
  agents: [{ id: 'Guide', extends: 'Base', perception: { radius: 12.5, fov: 200 }, goals: ['self.flag', 'distance(self, actor) < 3'], behavior: 'Autre', languages: ['fipa-acl'] }, { id: 'Muet' }],
  generators: [],
};
const nr = normalize(rich);
check(nr !== null, 'domaine « riche » de test valide');
const xmi2 = domainToXmi(nr);
const back2 = convertXmi(xmi2, rtOpts);
const diff2 = back2.ok ? diffJson(nr, normalize(back2.domain)) : [];
check(back2.ok && diff2.length === 0, 'domaine riche (7 types de propriétés, 3 sortes de relations, machines gardées, agents, rôles, représentation, interaction, contraintes) : aller-retour identique', J(diff2).slice(0, 500) + J(back2.report.errors));
check(nr.devices.length === 3 && J(back2.domain.devices) === J(nr.devices) && J(back2.domain.organisation.roles[0].deviceKinds) === J(['computer', 'xr-headset']) && back2.report.profile.stereotypes.systemUser === 3, 'lot B : classes d’appareil «systemUser» (héritage, capacités, tags, description) et Role.deviceKinds font l’aller-retour', J(back2.domain?.devices));
check(back2.report.warnings.length === 0 && back2.report.repairs.length === 0, 'aucun avertissement ni réparation sur le domaine riche', J(back2.report.warnings.slice(0, 4)));
check(domainToXmi(back2.domain) === xmi2, 'idempotence sur le domaine riche');
check(thrown(() => domainToXmi({ format: 'x' }))?.message.includes('domaine invalide') && thrown(() => domainToXmi(null)) !== null, 'export d’un domaine invalide : erreur explicite');
const star = back2.domain.classes.find((k) => k.id === 'Fille').relations.map((x) => x.cardinality);
check(J(star) === J(['1..*', '0..1', '2', '0..*']), 'cardinalités conservées', J(star));
const mixed = convertXmi(xmi2);
check(mixed.domain.organisation.roles.length === 7, 'avec les rôles standard (option par défaut) : les trois rôles propres + les quatre standard', J(mixed.domain.organisation.roles.map((x) => x.id)));
const xmi3 = domainToXmi(normalize({ format: 'xr-vem-domain', version: 1, id: 'vide' }));
check(convertXmi(xmi3, rtOpts).ok && convertXmi(xmi3, rtOpts).domain.id === 'vide', 'domaine vide : aller-retour');

/* =================================================================== 12 */
section('12. Intégration : un serveur éphémère charge la sortie (DOMAIN=…)');
const HTTP = 26000 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3500;
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
let server = null;
async function startServer(domainFile) {
  const dataDir = path.join(TMP, `data-${Math.random().toString(36).slice(2)}`); mkdirSync(dataDir, { recursive: true });
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: dataDir, DOMAIN: domainFile };
  delete env.DOMAIN_SCENE;
  let out = '';
  server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => { out += d; }); server.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 80; i++) {
    try { const res = await fetch(`http://localhost:${HTTP}/api/state`); if (res.ok) return { out: () => out, state: await res.json() }; } catch { /* pas encore prêt */ }
    if (server.exitCode !== null) throw new Error(`le serveur s’est arrêté : ${out}`);
    await sleep(250);
  }
  throw new Error('le serveur ne démarre pas');
}
async function stopServer() { if (!server) return; server.kill(); await new Promise((res) => { server.once('exit', res); setTimeout(res, 2000); }); server = null; }
try {
  const s1 = await startServer(path.join(OUT, 'bureau.xrm.json'));
  const objs = s1.state.objects ?? s1.state.world?.objects ?? [];
  check(objs.length === 6, 'DOMAIN=<sortie de l’import> : le serveur démarre et sert le monde de la scène (6 objets)', `${objs.length} objet(s) ; ${s1.out().slice(-300)}`);
  check(s1.out().includes('Domaine « bureau » chargé'), 'le journal du serveur annonce le domaine chargé');
} catch (e) { check(false, 'serveur avec le domaine importé', e.message); } finally { await stopServer(); }
const badDir = path.join(TMP, 'sans-scene'); mkdirSync(badDir);
writeFileSync(path.join(badDir, 'x.xrm.json'), readFileSync(path.join(OUT, 'bureau.xrm.json')));
const fail = spawnSync(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: path.join(TMP, 'd2'), DOMAIN: path.join(badDir, 'x.xrm.json') }, encoding: 'utf8', timeout: 20000 });
check(fail.status === 1 && (fail.stdout + fail.stderr).includes('introuvable'), 'sans le .xrs.json voisin, le serveur refuse de démarrer (la sortie de l’outil doit rester complète)');
c = run(['--export', path.join(ROOT, 'domains', 'monde-initial.xrm.json'), '--out', path.join(TMP, 'export')]);
check(c.status === 0 && existsSync(path.join(TMP, 'export', 'monde-initial.xmi')), 'CLI --export : écrit <id>.xmi');
c = run([path.join(TMP, 'export', 'monde-initial.xmi'), '--out', path.join(TMP, 'reimport'), '--name', 'monde-initial', '--no-standard-roles']);
const reimp = JSON.parse(readFileSync(path.join(TMP, 'reimport', 'monde-initial.xrm.json'), 'utf8'));
check(c.status === 0 && J(diffJson(expected, normalize(reimp))) === '[]', 'CLI : export puis import du monde initial = domaine d’origine (hors procédures et générateurs)');
c = run(['--export', path.join(TMP, 'absent.json')]); check(c.status === 2, 'export d’un fichier absent : code 2');
writeFileSync(path.join(TMP, 'casse.json'), '{ pas du json'); c = run(['--export', path.join(TMP, 'casse.json')]); check(c.status === 2 && c.stderr.includes('JSON invalide'), 'export d’un JSON cassé : code 2');
writeFileSync(path.join(TMP, 'invalide.json'), '{"format":"xr-vem-domain","version":1,"id":"1"}'); c = run(['--export', path.join(TMP, 'invalide.json')]); check(c.status === 1 && c.stderr.includes('domaine invalide'), 'export d’un domaine invalide : code 1, erreurs précises');

rmSync(TMP, { recursive: true, force: true });
console.log(`\n${total - failures}/${total} vérifications réussies${failures ? `, ${failures} ÉCHEC(S)` : ''}`);
process.exit(failures ? 1 : 0);
