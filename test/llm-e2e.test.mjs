// Test de BOUT EN BOUT du LOT G (génération assistée, variante A), avec les VRAIS outils en ligne de commande, chacun lancé dans un processus fils qui
// charge d’abord la garde test/no-network.mjs (toute tentative de connexion est écrite « APPEL RÉSEAU INTERDIT » et fait échouer ce test) :
//   description → consigne (llm-prompt) → réponse enregistrée INVALIDE (llm-check : code 1, retour d’erreurs écrit, rien d’écrit en sortie)
//   → réponse corrigée → domaine valide écrit dans le dossier de sortie (et seulement là) → banc d’essai statique (npm run bench -- … --static) vert
//   → le domaine se charge (loadDomainFiles). Puis : dossier de sortie par défaut, réponse hostile, réponse trop grande, sortie JSON, llm-eval.
// Aucun modèle de langage n’est interrogé : les réponses sont celles, écrites à la main, de docs/guide/exemples/generation/02-atelier-roles.
// Usage : node test/llm-e2e.test.mjs  (ou npm run test:llm)
import { readFileSync, readdirSync, existsSync, mkdtempSync, rmSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadDomainFiles } from '../server/domain.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = pathToFileURL(path.join(ROOT, 'test/no-network.mjs')).href;
const CASE = path.join(ROOT, 'docs/guide/exemples/generation/02-atelier-roles');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const runs = [];
const run = (tool, args, { cwd = ROOT } = {}) => {
  const r = spawnSync(process.execPath, ['--import', GUARD, path.join(ROOT, tool), ...args], { cwd, encoding: 'utf8', env: { ...process.env, DATA_DIR: path.join(os.tmpdir(), 'xr-llm-e2e-nodata') } });
  runs.push({ tool, status: r.status, stderr: r.stderr });
  return r;
};
const snapshot = (dir) => readdirSync(dir).map((f) => `${f}:${statSync(path.join(dir, f)).mtimeMs}`).sort().join('|');
const domainsBefore = snapshot(path.join(ROOT, 'domains'));
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
check(['m2-schema', 'llm-prompt', 'llm-check', 'llm-eval'].every((s) => pkg.scripts[s] === `node tools/${s}.mjs`) && pkg.scripts['test:llm'] && /llm-e2e\.test\.mjs/.test(pkg.scripts.test), 'scripts npm : m2-schema, llm-prompt, llm-check, llm-eval ; la suite est dans npm test');

const tmp = mkdtempSync(path.join(os.tmpdir(), 'xr-llm-e2e-'));
try {
  section('1. Description → consigne');
  const consigne = path.join(tmp, 'consigne.txt');
  const p = run('tools/llm-prompt.mjs', ['--fichier', path.join(CASE, 'description.txt'), '--out', consigne]);
  const text = existsSync(consigne) ? readFileSync(consigne, 'utf8') : '';
  const size = /consigne : (\d+) caractères \(borne (\d+)\)/.exec(p.stderr);
  check(p.status === 0 && size && Number(size[1]) <= Number(size[2]), `llm-prompt : consigne écrite, taille affichée (${size?.[1]} caractères, borne ${size?.[2]})`, p.stderr);
  check(text.includes(readFileSync(path.join(CASE, 'description.txt'), 'utf8').trim()) && /# Format de sortie exigé/.test(text) && /npm run llm-check/.test(p.stderr), 'la consigne contient la description et le format exigé ; l’outil dit quoi faire ensuite');
  const p2 = run('tools/llm-prompt.mjs', ['Une', 'salle', 'avec', 'deux', 'chaises.']);
  check(p2.status === 0 && p2.stdout.includes('<<<DESCRIPTION\nUne salle avec deux chaises.\nDESCRIPTION>>>'), 'description en argument : consigne sur la sortie standard');

  section('2. Réponse enregistrée invalide → retour d’erreurs');
  const rep1 = path.join(tmp, 'reponse-1.txt');
  copyFileSync(path.join(CASE, 'reponse-1.txt'), rep1);
  const out = path.join(tmp, 'sortie');
  const retour = path.join(tmp, 'retour-1.txt');
  const c1 = run('tools/llm-check.mjs', [rep1, '--out', out, '--retour', retour, '--essai', '1']);
  check(c1.status === 1 && /✗ NON VALIDE/.test(c1.stdout) && /RETOUR À RECOLLER/.test(c1.stdout), 'llm-check : code 1, verdict « non valide », retour affiché', c1.stdout.slice(0, 300));
  const fb = existsSync(retour) ? readFileSync(retour, 'utf8') : '';
  const paths = ['classes[1].properties[0].range', 'classes[1].properties[0].writableBy[0]', 'classes[0].couleur', 'instances[0].id'];
  check(/^RETOUR DU VÉRIFICATEUR \(essai 1\)/.test(fb) && paths.every((x) => fb.includes(x)) && (fb.match(/^ {3}→ /gm) ?? []).length >= paths.length, `retour d’erreurs écrit dans un fichier : chaque chemin (${paths.length}) suivi de sa consigne de correction`, fb.slice(0, 400));
  check(!existsSync(out), 'réponse non valide : rien n’est écrit dans le dossier de sortie');

  section('3. Réponse corrigée → domaine valide, écrit dans le dossier de sortie seulement');
  const rep2 = path.join(tmp, 'reponse-2.txt');
  copyFileSync(path.join(CASE, 'reponse-2.txt'), rep2);
  const c2 = run('tools/llm-check.mjs', [rep2, '--out', out, '--essai', '2']);
  const model = path.join(out, 'atelier.xrm.json');
  check(c2.status === 0 && /✔ VALIDE/.test(c2.stdout) && /banc d’essai statique ✔/.test(c2.stdout), 'llm-check : code 0, valide, banc d’essai statique vert', c2.stdout.slice(0, 400));
  check(existsSync(model) && existsSync(path.join(out, 'atelier.xrs.json')) && readdirSync(out).length === 2, 'atelier.xrm.json et atelier.xrs.json écrits, rien d’autre');
  check(/RIEN n’a été chargé/.test(c2.stdout) && /npm run bench -- .*atelier\.xrm\.json/.test(c2.stdout) && /DOMAIN=.*atelier\.xrm\.json.*npm start/.test(c2.stdout), 'les commandes suivantes sont données (banc d’essai, puis DOMAIN=…), rien n’est chargé');
  check(snapshot(path.join(ROOT, 'domains')) === domainsBefore, 'domains/ n’a pas été touché');

  section('4. Banc d’essai statique et chargement');
  const b = run('tools/bench.mjs', [model, '--static', '--quiet']);
  check(b.status === 0 && /BANC D’ESSAI — domaine « atelier »/.test(b.stdout) && !/✗/.test(b.stdout), 'npm run bench -- <sortie>/atelier.xrm.json --static : aucune couche en échec', b.stdout.slice(0, 500));
  let loaded = null;
  try { loaded = loadDomainFiles(model); } catch (e) { loaded = e.message; }
  check(loaded && typeof loaded === 'object' && loaded.model.id === 'atelier' && loaded.scene.instances.length === 3, 'le domaine écrit se charge (loadDomainFiles : modèle + scène)', String(loaded).slice(0, 200));

  section('5. Dossier par défaut, refus, formats');
  const c3 = run('tools/llm-check.mjs', [rep2], { cwd: tmp });
  check(c3.status === 0 && existsSync(path.join(tmp, 'generation-sortie', 'atelier.xrm.json')), 'sans --out : écrit dans generation-sortie/ du dossier courant (jamais domains/)');
  const c4 = run('tools/llm-check.mjs', [rep2, '--out', out]);
  check(c4.status === 2 && /existe déjà/.test(c4.stdout), 'deuxième écriture au même endroit : refusée sans --force (code 2)');
  const hostile = run('tools/llm-check.mjs', [path.join(ROOT, 'docs/guide/exemples/generation/06-hostile-code/reponse-1.txt'), '--out', path.join(tmp, 'h')]);
  check(hostile.status === 1 && /REFUSÉE/.test(hostile.stdout) && /code interdit/.test(hostile.stdout) && !existsSync(path.join(tmp, 'h')), 'réponse hostile (code, action non enregistrée) : refusée, rien d’écrit');
  const big = path.join(tmp, 'gros.txt');
  writeFileSync(big, `{"x":"${'a'.repeat(300 * 1024)}"}`);
  const gb = run('tools/llm-check.mjs', [big]);
  check(gb.status === 1 && /refusé sans être lu/.test(gb.stdout) && /RETOUR À RECOLLER/.test(gb.stdout), 'réponse de 300 Ko : refusée sans être lue, avec un retour d’erreurs');
  const js = run('tools/llm-check.mjs', [rep1, '--json']);
  let parsed = null; try { parsed = JSON.parse(js.stdout); } catch { /* vide */ }
  check(js.status === 1 && parsed && parsed.ok === false && parsed.errors.length === 5 && parsed.feedback.startsWith('RETOUR DU VÉRIFICATEUR'), '--json : résultat complet lisible par un programme');
  const ev = run('tools/llm-eval.mjs', [path.join(ROOT, 'docs/guide/exemples/generation')]);
  check(ev.status === 0 && /valides au 1er essai : \d+/.test(ev.stdout) && /ne mesurent PAS un vrai modèle/.test(ev.stdout), 'llm-eval : taux calculés, avec la mise en garde « écrites à la main »');
  const usage = run('tools/llm-check.mjs', []);
  check(usage.status === 2 && /usage/.test(usage.stderr), 'llm-check sans fichier : usage (code 2)');
} finally { rmSync(tmp, { recursive: true, force: true }); }

section('6. Aucun appel réseau');
const net = runs.filter((r) => /APPEL RÉSEAU INTERDIT/.test(r.stderr) || r.status === 99);
check(runs.length >= 12 && net.length === 0, `${runs.length} processus lancés avec la garde réseau : aucune tentative de connexion`, net.map((r) => r.tool).join(', '));

console.log(`\n${failures ? `${failures} ÉCHEC(S)` : 'Tout est OK'} (${total} vérifications)`);
process.exit(failures ? 1 : 0);
