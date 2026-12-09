#!/usr/bin/env node
// Rétro-modélisation : déduit un modèle de domaine (M1, .xrm.json) et une scène (M0, .xrs.json) d'un monde existant, puis les VÉRIFIE
// en reconstruisant le monde et en le comparant à l'original. Aucune modification du serveur ni des données existantes.
//
//   node tools/derive-domain.mjs                       dérive data/world.json  → data/derived/monde-derive.{xrm,xrs}.json
//   node tools/derive-domain.mjs --default             dérive le monde d'origine du serveur (24 objets)
//   node tools/derive-domain.mjs mon-monde.json --name mon-domaine --out dossier
//   node tools/derive-domain.mjs --verify domaine.xrm.json scene.xrs.json [monde.json]    vérifie un couple existant
//
// Options : --models <data/models.json> (noms lisibles pour les classes des modèles .glb), --name <identifiant>, --out <dossier>, --dry (n'écrit rien).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { World } from '../server/world.js';
import { validateDomain, validateScene, buildWorld } from '../public/js/metamodel.js';
import { deriveFromWorld, verifyRoundTrip, canonicalWorld, pretty } from './derive-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, def) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def; };
const positional = args.filter((a, i) => !a.startsWith('--') && !['--models', '--name', '--out'].includes(args[i - 1]));
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.error(`✗ ${f} : ${e.message}`); process.exit(2); } };
const printErrors = (list) => { for (const e of list.slice(0, 30)) console.error(`   • ${e.path || '(racine)'} : ${e.msg ?? `${JSON.stringify(e.a)} ≠ ${JSON.stringify(e.b)}`}`); };

if (flag('--verify')) {
  const [dFile, sFile, wFile] = positional;
  if (!dFile || !sFile) { console.error('usage : --verify domaine.xrm.json scene.xrs.json [monde.json]'); process.exit(2); }
  const domainJson = readJson(dFile), sceneJson = readJson(sFile);
  if (!wFile) {
    const d = validateDomain(domainJson);
    if (!d.ok) { console.error('✗ domaine invalide :'); printErrors(d.errors); process.exit(1); }
    const s = validateScene(sceneJson, d.domain);
    if (!s.ok) { console.error('✗ scène invalide :'); printErrors(s.errors); process.exit(1); }
    const w = buildWorld(d.domain, s.scene);
    console.log(`✓ domaine « ${d.domain.id} » (${d.domain.classes.length} classes) et scène (${s.scene.instances.length} instances) valides → monde de ${w.objects.length} objets`);
    for (const x of [...d.warnings, ...s.warnings]) console.log(`   ! ${x.path} : ${x.msg}`);
    process.exit(0);
  }
  const v = verifyRoundTrip(readJson(wFile), domainJson, sceneJson);
  if (v.ok) { console.log('✓ le modèle reconstruit exactement le monde d\'origine'); process.exit(0); }
  console.error(`✗ échec (${v.stage}) :`); printErrors(v.errors ?? v.diffs); process.exit(1);
}

const input = flag('--default') ? null : (positional[0] ?? path.join(ROOT, 'data', 'world.json'));
let worldJson;
if (input === null) worldJson = new World().toJSON();
else { if (!fs.existsSync(input)) { console.error(`✗ ${input} introuvable (essayez --default)`); process.exit(2); } worldJson = readJson(input); }
const modelsFile = opt('--models', input && fs.existsSync(path.join(path.dirname(input), 'models.json')) ? path.join(path.dirname(input), 'models.json') : null);
const models = modelsFile && fs.existsSync(modelsFile) ? readJson(modelsFile) : [];
const name = opt('--name', 'monde-derive');
if (!/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(name)) { console.error('✗ --name : lettre puis lettres / chiffres / _ / - (40 au plus)'); process.exit(2); }
const out = path.resolve(opt('--out', path.join(ROOT, 'data', 'derived')));

const { domain, scene, report } = deriveFromWorld(worldJson, { id: name, name, models });
const d = validateDomain(domain), s = d.ok ? validateScene(scene, d.domain) : null;
if (!d.ok || !s.ok) { console.error('✗ le modèle dérivé est invalide (bug de l\'outil) :'); printErrors(d.ok ? s.errors : d.errors); process.exit(1); }
const v = verifyRoundTrip(worldJson, domain, scene);

console.log(`Monde analysé : ${report.objects} objets`);
console.log(`Modèle dérivé : ${report.classes} classes concrètes + ${report.parentClasses} classes mères, ${report.overrides} instance(s) avec surcharges, ${report.generators} générateur(s)`);
for (const c of report.perClass) console.log(`   ${c.id.padEnd(24)} ← ${c.parent.padEnd(12)} ${String(c.instances).padStart(3)} instance(s)${c.withOverrides ? `, ${c.withOverrides} avec surcharges` : ''}`);
if (!v.ok) { console.error('✗ VÉRIFICATION ÉCHOUÉE : le monde reconstruit diffère de l\'original :'); printErrors(v.diffs ?? v.errors); process.exit(1); }
console.log('✓ vérification : M1 + M0 reconstruisent exactement le monde d\'origine (objets, paramètres, réglages)');

if (!flag('--dry')) {
  fs.mkdirSync(out, { recursive: true });
  const dFile = path.join(out, `${name}.xrm.json`), sFile = path.join(out, `${name}.xrs.json`);
  fs.writeFileSync(dFile, `${pretty(domain)}\n`);
  fs.writeFileSync(sFile, `${pretty(scene)}\n`);
  console.log(`Écrit : ${path.relative(process.cwd(), dFile)}\n        ${path.relative(process.cwd(), sFile)}`);
}
void canonicalWorld;
