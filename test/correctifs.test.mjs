// Tests du lot « correctifs » SANS serveur (défauts relevés en écrivant le guide, docs/guide/10-limites-et-suite.md § 4) :
//   3. banc d’essai, couche « Interfaces » : les rôles issus des affectations de la scène (`assignments`) comptent, plus d’avertissement trompeur ;
//   4. import de scène 3D : la liste des classes ne doit pas écraser `selectable=0` du nom du nœud ; la clé interne `originalName` n’est pas « ignorée » ;
//   5. fenêtres d’administration (Domaines, Banc d’essai) : fermées tant que la connexion n’est pas « prête » (contrôle de structure : l’interface n’a pas de test automatisé) ;
//   6. aide « clavier » : texte adapté à la classe d’appareil (toucher sur smartphone / tablette), inchangé ailleurs.
// Les défauts 1, 2 et 7 (serveur) sont dans test/correctifs-e2e.test.mjs.
// Usage : node test/correctifs.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkStatic } from '../server/domaincheck.js';
import { normalizeParams, parseNameParams, applyClassDefaults, CLASS_INTERACTION_KEYS } from '../public/js/sceneparams.js';
import { helpFor } from '../public/js/help.js';
import { detectSystem } from '../public/js/system.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const J = JSON.stringify;
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const load = (n) => ({ model: JSON.parse(read(`domains/${n}.xrm.json`)), scene: JSON.parse(read(`domains/${n}.xrs.json`)) });
function variant(fn, base = 'monde-initial') { const d = load(base); fn(d.model, d.scene); return d; }
const layer = (docs, id) => checkStatic(docs, { layers: [id] }).layers.map((l) => l.result()).find((l) => l.id === id);
const codes = (l) => l.findings.map((f) => f.code);

try {
  /* ====================================================================================== 3. interfaces et rôles affectés */
  section('3. Banc d’essai, couche « Interfaces » : rôles de la scène (assignments)');
  // le droit d’écrire est donné à un rôle « Etudiant », affecté à tout joueur par la scène ; Participant ne l’a plus
  const withEtudiant = (allowed) => variant((m, s) => {
    m.organisation.roles.push({ id: 'Etudiant', actorKind: 'any', allowedActions: allowed });
    for (const k of m.classes) for (const p of k.properties ?? []) if (p.writableBy?.length) p.writableBy = ['Etudiant', 'Admin'];
    s.assignments.push({ role: 'Etudiant', who: 'any-player' });
  });
  for (const [label, allowed] of [['Etudiant sans restriction (liste vide)', []], ['Etudiant limité à select (le droit de régler vient de Participant)', ['select']], ['Etudiant avec setParam', ['select', 'setParam']]]) {
    const l = layer(withEtudiant(allowed), 'interfaces');
    check(!codes(l).includes('no-editable'), `${label} : plus d’avertissement « aucune propriété modifiable »`, J(l.findings.map((f) => [f.code, f.where, f.message])));
    const et = l.data.rows.find((r) => r.role === 'Etudiant');
    check(et && et.classes.some((c) => c.editable.length > 0), `${label} : la ligne du rôle Etudiant montre des propriétés modifiables`, J(et));
  }
  // le vrai problème est toujours signalé
  const noOne = layer(variant((m) => { for (const k of m.classes) for (const p of k.properties ?? []) p.writableBy = ['Admin']; }), 'interfaces');
  check(codes(noOne).includes('no-editable'), 'aucun rôle joueur ne peut écrire : l’avertissement reste');
  const unassigned = layer(variant((m) => { m.organisation.roles.push({ id: 'Fantome', actorKind: 'any', allowedActions: [] }); for (const k of m.classes) for (const p of k.properties ?? []) p.writableBy = ['Fantome']; }), 'interfaces');
  check(codes(unassigned).includes('no-editable'), 'propriétés réservées à un rôle que personne ne tient (jamais affecté) : l’avertissement reste', J(unassigned.findings.map((f) => f.code)));
  const basic = layer(load('monde-initial'), 'interfaces');
  check(!codes(basic).includes('no-editable') && basic.data.rows.find((r) => r.role === 'Participant').classes.find((c) => c.class === 'Cube').editable.length > 0, 'domaine versionné : inchangé (Participant modifie les propriétés du Cube)');

  /* ====================================================================================== 4. import de scène 3D */
  section('4. Import de scène 3D : explicite après la classe, clés internes');
  const named = parseNameParams('Mur__class=Decor__selectable=0');
  const q = normalizeParams(named.params);
  check(q.classId === 'Decor' && q.selectable === false, 'le nom « Mur__class=Decor__selectable=0 » donne la classe ET selectable=false', J(q));
  // une classe qui rend tout sélectionnable (valeurs de départ) ; la ligne vient du nom : selectable posé explicitement
  const row = { selectable: true, blocksRay: true, morph: true, explicit: new Set() };
  const classInteraction = { selectable: true, blocksRay: false, morph: false };
  // 1. paramètres du nom (comme applyParams de l’administration : la classe d’abord, puis l’explicite)
  applyClassDefaults(row, classInteraction);
  Object.assign(row, { selectable: q.selectable }); for (const k of CLASS_INTERACTION_KEYS) if (q[k] !== undefined) row.explicit.add(k);
  check(row.selectable === false && row.blocksRay === false, 'nom : la classe donne le départ (Rayon, Forme), selectable=0 du nom gagne', J(row));
  // 2. la liste déroulante change de classe : le selectable=0 du nom doit rester
  applyClassDefaults(row, { selectable: true, blocksRay: true, morph: true });
  check(row.selectable === false, 'liste déroulante : selectable=0 du nom n’est PAS écrasé par la nouvelle classe', J(row));
  check(row.blocksRay === true && row.morph === true, 'liste déroulante : ce qui n’était pas explicite prend les valeurs de la nouvelle classe', J(row));
  // 3. une case cochée à la main est aussi explicite
  const r2 = { selectable: true, blocksRay: true, morph: true, explicit: new Set() };
  applyClassDefaults(r2, { selectable: false, blocksRay: false, morph: false });
  check(r2.selectable === false && r2.blocksRay === false && r2.morph === false, 'sans paramètre explicite : la classe donne ses valeurs (décor non sélectionnable)', J(r2));
  r2.selectable = true; r2.explicit.add('selectable');
  applyClassDefaults(r2, { selectable: false, blocksRay: true, morph: true });
  check(r2.selectable === true && r2.blocksRay === true, 'case cochée à la main : conservée au changement de classe', J(r2));
  check(applyClassDefaults({ selectable: false }, undefined).selectable === true, 'sans classe : valeurs par défaut (tout vrai)');
  // clés internes des chargeurs : jamais des paramètres, jamais « ignorées »
  const fbx = normalizeParams({ originalName: 'Chaise_01', temperature: 20, OriginalName: 'x', unitScaleFactor: 100 });
  check(!fbx.extra?.originalName && !fbx.extra?.OriginalName && !fbx.extra?.unitScaleFactor && fbx.extra?.temperature === 20, 'originalName (FBX) n’apparaît pas dans les clés extra ; temperature=20 reste', J(fbx));
  check(J(normalizeParams({ originalName: 'x' })) === '{}', 'un nœud qui n’a que originalName : aucun paramètre');
  const src = read('public/js/convert.js') + read('public/js/admin.js');
  check(/applyClassDefaults/.test(read('public/js/admin.js')) && !/for \(const key of \['selectable', 'blocksRay', 'morph'\]\) r\[key\] = k\?\.interaction/.test(read('public/js/admin.js')), 'admin.js applique la classe par applyClassDefaults (plus de remise à zéro systématique)');
  void src;

  /* ====================================================================================== 5. fenêtres avant « prêt » */
  section('5. Fenêtres d’administration : pas avant « prêt » (contrôle de structure)');
  const html = read('public/admin.html'), adm = read('public/js/admin.js');
  check(/<button id="btn-domains" disabled/.test(html) && /<button id="btn-bench" disabled/.test(html), 'admin.html : « Domaines… » et « Banc d’essai… » sont désactivés au chargement');
  check(/case 'admin:level': state\.meta = !!m\.meta; renderLevel\(\); onReady\(\)/.test(adm), 'admin.js : la réception du niveau d’accès (dernier message de la connexion) rend la page « prête »');
  check(/function openDomains\(\) \{\s*if \(\$\('#ddlg'\) \|\| !state\.ready\) return;/.test(adm) && /function openBench\(\) \{\s*if \(\$\('#bdlg'\) \|\| !state\.ready\) return;/.test(adm), 'admin.js : openDomains et openBench refusent de s’ouvrir tant que la page n’est pas prête');
  check(/ws\.onclose = \(\) => \{ state\.connected = false; state\.ready = false;/.test(adm), 'admin.js : une déconnexion remet la page « pas prête »');
  check(/function onReady\(\) \{[^}]*#bdlg[^}]*a:bench[^}]*\}/s.test(adm) || /if \(\$\('#bdlg'\)\) \{ send\(\{ t: 'a:domain', op: 'list' \}\)/.test(adm), 'admin.js : une fenêtre déjà ouverte redemande ses données à la (re)connexion');

  /* ====================================================================================== 6. aide selon l’appareil */
  section('6. Aide « clavier » : adaptée à la classe d’appareil');
  const kb = helpFor('computer');
  check(/ZQSD/.test(kb.hint) && /Clic/.test(kb.hint) && kb.touch === false, 'ordinateur : texte clavier / souris inchangé', J(kb));
  for (const kind of ['smartphone', 'tablet']) {
    const t = helpFor(kind);
    check(t.touch === true && /Toucher/.test(t.hint) && !/ZQSD|WASD|Clic|clic|journal/.test(t.hint), `${kind} : texte tactile, sans clavier ni clic`, J(t));
  }
  check(helpFor('smartphone').desktopButton === 'Continuer sur écran (toucher)' && kb.desktopButton === 'Continuer sur écran (clavier / souris)', 'le bouton « Continuer sur écran » dit toucher sur smartphone, clavier / souris ailleurs');
  for (const kind of ['xr-headset', 'other', undefined, 'n’importe quoi']) check(helpFor(kind).hint === kb.hint && helpFor(kind).touch === false, `${kind} : texte d’avant (inchangé)`);
  const pixel = detectSystem({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36', maxTouchPoints: 5, coarsePointer: true, hoverNone: true, screen: { width: 412, height: 915 } });
  check(helpFor(pixel.kind).touch === true, 'un Pixel 8 (émulation mobile du guide) est détecté smartphone → aide tactile', pixel.kind);
  const html2 = read('public/index.html');
  check(html2.includes(`<div id="hint">${kb.hint}</div>`) && html2.includes(`<button id="btn-desktop">${kb.desktopButton}</button>`), 'index.html : les textes initiaux sont ceux de l’ordinateur (aucun changement avant détection)');
  check((html2.match(/class="kbd-only"/g) ?? []).length === 3 && (html2.match(/class="touch-only"/g) ?? []).length === 1 && /body\.touch \.kbd-only \{ display: none; \}/.test(html2), 'index.html : lignes « clavier » masquées en mode tactile, ligne « toucher » affichée');
  const main = read('public/js/main.js');
  check(/function applyHelp\(\)/.test(main) && /sysBase = refined;\s*applyHelp\(\);/.test(main), 'main.js : l’aide suit la détection (et sa précision par la sonde WebXR)');
  // l’aide ne donne aucun droit : rien d’autre que du texte
  check(!/helpFor|help\.js/.test(read('server/index.js')) && !/net\.send|fetch\(/.test(read('public/js/help.js')), 'l’aide n’est qu’un texte côté client : le serveur ne la connaît pas');
} catch (e) {
  failures++; console.log(` FAIL  exception : ${e?.stack || e}`);
}
console.log(`\n${failures ? 'ÉCHEC' : 'OK'} — ${total - failures}/${total} vérifications réussies`);
process.exit(failures ? 1 : 0);
