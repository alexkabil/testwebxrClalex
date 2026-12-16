// Test du LOT G, partie 2 : génération assistée, variante A (tools/llm-lib.mjs, llm-prompt, llm-check, llm-eval). Sans serveur, SANS RÉSEAU :
// la garde test/no-network.mjs est chargée AVANT les outils et le test échoue si un appel réseau est tenté (fetch, http(s), net, tls).
//   1. extraction bornée : blocs ```json, texte libre autour, enveloppe { domaine, scene }, JSON sans bloc ; erreurs de syntaxe en français avec ligne et colonne ;
//   2. réponse hostile : taille refusée AVANT toute analyse, profondeur, nombre de valeurs, textes et clés trop longs, __proto__ / constructor / prototype ;
//   3. gardes : code (JavaScript, GLSL) refusé, sans fausse alerte sur les domaines versionnés ; actions opaques non enregistrées refusées ;
//   4. retour d’erreurs : chemin JSON + cause + consigne de correction, borné, prêt à recoller ;
//   5. écriture : seulement dans le dossier de sortie, jamais d’écrasement sans --force, rien quand la réponse n’est pas valide ;
//   6. consigne : autonome (rôle, format, règles, résumé du M2 tiré du schéma, exemples relus des fichiers), bornée, description délimitée ;
//   7. jeu d’évaluation : chaque réponse enregistrée donne le verdict de son attendu.json ; llm-eval calcule les taux et signale les réponses écrites à la main.
// Usage : node test/llm.test.mjs  (ou npm run test:llm)
import { networkCalls } from './no-network.mjs';
import { readFileSync, readdirSync, existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = await import('../tools/llm-lib.mjs');
const { buildPrompt, summarizeM2, EXAMPLES, DEFAULT_EXAMPLES } = await import('../tools/llm-prompt.mjs');
const { evaluateDir, renderEval, HAND_MARK } = await import('../tools/llm-eval.mjs');
const { validateDomain, M_LIMITS } = await import('../public/js/metamodel.js');
const { listActions } = await import('../server/actions.js');
const { schemas } = lib;
const { extractJson, classify, checkResponse, renderFeedback, renderReport, writeOutputs, inspectValue, findCode, checkOpaque, jsonSyntaxError, scanJson, LLM_LIMITS, isInsideDomains } = lib;

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);
const readText = (f) => readFileSync(path.join(ROOT, f), 'utf8');
const LABO = readText('docs/guide/exemples/labo.xrm.json'), LABO_S = readText('docs/guide/exemples/labo.xrs.json');
const fenced = (...docs) => docs.map((d) => `\`\`\`json\n${d}\n\`\`\``).join('\nPuis :\n');
const GEN = path.join(ROOT, 'docs/guide/exemples/generation');

section('1. Extraction bornée');
{
  const r = extractJson(`Bonjour ! Voici le domaine :\n${fenced(LABO, LABO_S)}\nBonne journée {pas du JSON}.`);
  check(r.errors.length === 0 && r.values.length === 2 && r.values[0].value.id === 'labo' && r.values[1].value.domain === 'labo', 'deux blocs ```json au milieu de texte libre : domaine et scène extraits (le texte hors des blocs est ignoré)', J(r.errors));
  const nofence = extractJson(`Voici : ${LABO} et la scène ${LABO_S} — fin.`);
  check(nofence.values.length === 2 && nofence.errors.length === 0, 'sans bloc ``` : les objets équilibrés sont repérés dans le texte');
  const wrap = classify(extractJson(`{ "domaine": ${LABO}, "scene": ${LABO_S} }`).values);
  check(wrap.domain?.doc.id === 'labo' && wrap.scene?.doc.domain === 'labo' && wrap.errors.length === 0, 'enveloppe { "domaine": …, "scene": … } ouverte sur un niveau');
  const swapped = classify(extractJson(fenced(LABO_S, LABO)).values);
  check(swapped.domain && swapped.scene, 'ordre indifférent : le format dit qui est le domaine et qui est la scène');
  const two = classify(extractJson(fenced(LABO, LABO, LABO_S)).values);
  check(two.errors.some((e) => /2 domaines/.test(e.msg)), 'deux domaines : erreur « un seul est attendu »');
  const none = checkResponse('Je ne peux pas faire cela.');
  check(!none.ok && none.errors.some((e) => /aucun JSON/.test(e.msg)), 'aucun JSON : erreur claire');
  const strict = [['{"a":1,}', /virgule en trop avant « } »/], ['[1,2,]', /virgule en trop avant « ] »/], ["{'a':1}", /guillemets simples/], ['{a:1}', /sans guillemets/], ['{"a":1 // note\n}', /commentaire interdit/], ['{"a":"x\ny"}', /caractère de contrôle/], ['{"a" 1}', /« : » attendu/], ['{"a":1}', null]];
  for (const [t, re] of strict) { const e = jsonSyntaxError(t); check(re ? re.test(e?.msg ?? '') : e === null, `syntaxe ${J(t)} → ${re ? e?.msg : 'JSON strict'}`, J(e)); }
  const bad = checkResponse(`Texte.\n\`\`\`json\n{\n  "format": "xr-vem-domain",\n  "id": "x",\n}\n\`\`\``);
  check(bad.errors.some((e) => /JSON invalide \(ligne 6, colonne 1\) : virgule en trop/.test(e.msg)) && !bad.errors.some((e) => /aucun domaine/.test(e.msg)), 'erreur de syntaxe : ligne et colonne DANS LA RÉPONSE, sans répéter « aucun domaine »', J(bad.errors));
  check(scanJson('{"a":[1,{"b":"}"}]}', 0).end === 19 && scanJson('{"a":"\\"}"}', 0).end === 11, 'le balayage suit les chaînes et les échappements (accolades dans un texte ignorées)');
}

section('2. Réponse hostile : refusée, bornes');
{
  const origParse = JSON.parse;
  let parses = 0;
  JSON.parse = (...a) => { parses++; return origParse(...a); };
  const big = checkResponse(`\`\`\`json\n{"format":"xr-vem-domain","description":"${'a'.repeat(LLM_LIMITS.responseBytes)}"}\n\`\`\``);
  JSON.parse = origParse;
  check(big.refused && big.errors[0].code === 'taille' && parses === 0, `réponse de plus de ${LLM_LIMITS.responseBytes} octets : refusée SANS être analysée (JSON.parse jamais appelé)`, `${parses} analyse(s)`);
  const deep = checkResponse(`{"format":"xr-vem-domain","x":${'['.repeat(LLM_LIMITS.depth + 5)}${']'.repeat(LLM_LIMITS.depth + 5)}}`);
  check(deep.refused && deep.errors.some((e) => e.code === 'profondeur'), `imbrication de plus de ${LLM_LIMITS.depth} niveaux : refusée avant analyse`);
  const bomb = checkResponse(`{"format":"xr-vem-domain","x":${'['.repeat(100000)}`);
  check(bomb.refused && bomb.errors.some((e) => e.code === 'profondeur'), '100 000 crochets ouvrants : refusée sans débordement de pile');
  const proto = checkResponse('{"format":"xr-vem-domain","version":1,"id":"p","__proto__":{"isAdmin":true}}\n{"format":"xr-vem-scene","version":1,"domain":"p"}');
  check(proto.refused && proto.errors.some((e) => e.code === 'prototype' && /__proto__/.test(e.path)) && ({}).isAdmin === undefined, '« __proto__ » : réponse refusée entière, aucun prototype pollué');
  for (const k of ['constructor', 'prototype', '__defineGetter__']) {
    const r = checkResponse(`{"format":"xr-vem-domain","classes":[{"id":"A","${k}":{}}]}`);
    check(r.refused && r.errors.some((e) => e.code === 'prototype'), `clé « ${k} » à l’intérieur du document : refusée`);
  }
  check(inspectValue(Array.from({ length: LLM_LIMITS.nodes + 5 }, () => 0)).some((e) => e.code === 'taille'), `plus de ${LLM_LIMITS.nodes} valeurs : refusé`);
  check(inspectValue({ a: 'x'.repeat(LLM_LIMITS.stringChars + 1) }).some((e) => /texte trop long/.test(e.msg)), `texte de plus de ${LLM_LIMITS.stringChars} caractères : refusé`);
  check(inspectValue({ ['k'.repeat(LLM_LIMITS.keyChars + 1)]: 1 }).some((e) => /clé trop longue/.test(e.msg)), `clé de plus de ${LLM_LIMITS.keyChars} caractères : refusée`);
  const many = checkResponse(Array.from({ length: LLM_LIMITS.candidates + 2 }, () => '```json\n{}\n```').join('\n'));
  check(many.refused && many.errors.some((e) => /trop de blocs/.test(e.msg)), `plus de ${LLM_LIMITS.candidates} blocs JSON : refusée`);
  check(M_LIMITS.classes === 200 && checkResponse(`${JSON.stringify({ ...JSON.parse(LABO), classes: [...JSON.parse(LABO).classes, ...Array.from({ length: 200 }, (_, i) => ({ id: `C${i}` }))] })}\n${LABO_S}`).errors.some((e) => /trop d'éléments|trop d’éléments/.test(e.msg)), 'mêmes bornes M_LIMITS que le validateur (201 classes refusées)');
}

section('3. Gardes : pas de code, actions enregistrées seulement');
{
  const samples = [["function () { return 1 }", 'définition de fonction'], ['() => 1', '=>'], ["require('fs')", 'require('], ["import('x')", 'import('], ['eval(x)', 'eval('], ['new Function("x")', 'new Function'], ['process.exit()', 'process.'], ['<script>alert(1)</script>', 'script'], ['vec4 shade(vec3 p) {}', 'GLSL'], ['fetch("http://x")', 'fetch(']];
  for (const [s, what] of samples) check(findCode({ text: s }).length === 1, `code repéré : ${J(s)} (${what})`);
  const french = ['Voir ce document. Il décrit l’import XMI.', 'La fonction de la lentille : focaliser (en mm).', 'Le processus dure 3 min ; la fenêtre est ouverte.', 'self.holder = actor and hasCap(actor, \'text-input\')', 'a -> size() > 0'];
  for (const s of french) check(findCode({ text: s }).length === 0, `pas de fausse alerte : ${J(s)}`);
  const versioned = [...readdirSync(path.join(ROOT, 'domains')).map((f) => `domains/${f}`), ...readdirSync(path.join(ROOT, 'docs/guide/exemples')).filter((f) => f.endsWith('.json')).map((f) => `docs/guide/exemples/${f}`)].filter((f) => f.endsWith('.json'));
  const alerts = versioned.flatMap((f) => findCode(JSON.parse(readText(f))).map((e) => `${f}:${e.path}`));
  check(alerts.length === 0, `aucune fausse alerte « code » sur les ${versioned.length} documents versionnés`, alerts.join(', '));
  const d = JSON.parse(LABO);
  d.machines = [{ id: 'M', initial: 'A', status: 'declared', states: [{ name: 'A', onEnter: [{ kind: 'opaque', name: 'supprimerTout' }, { kind: 'opaque', name: 'increment', property: 'x' }] }] }];
  const op = checkOpaque(d);
  check(op.length === 1 && op[0].path === 'machines[0].states[0].onEnter[0].name', 'action opaque non enregistrée refusée, même dans une machine seulement « déclarée » ; « increment » (enregistrée) acceptée', J(op));
  check(validateDomain(d).ok, '… alors que le validateur seul l’aurait acceptée (machine déclarée) : la garde est plus stricte');
  const r = checkResponse(`${JSON.stringify(d)}\n${LABO_S}`);
  check(!r.ok && r.errors.some((e) => e.code === 'action'), 'checkResponse : l’action non enregistrée rend la réponse non valide');
}

section('4. Retour d’erreurs prêt à recoller');
{
  const d = JSON.parse(LABO);
  d.classes[0].properties[1].range = [40, -10];
  d.classes[1].couleur = 'bleu';
  d.organisation.procedures[0].steps[1].pre = ['self.holder == actor'];
  const r = checkResponse(`Voici :\n${fenced(JSON.stringify(d, null, 2), LABO_S)}`);
  const fb = renderFeedback(r, { attempt: 1 });
  check(!r.ok && r.errors.length === 3, `3 erreurs (validateur et schéma, sans doublon)`, J(r.errors.map((e) => e.msg)));
  const want = [['domaine › classes[0].properties[1].range : min supérieur à max', '→ Inverse les bornes'], ['domaine › classes[1].couleur : clé inconnue', '→ Supprime cette clé'], ['domaine › organisation.procedures[0].steps[1].pre[0] : expression invalide', '→ Réécris l’expression']];
  for (const [l, f] of want) check(fb.includes(l) && fb.includes(f), `retour : « ${l.slice(0, 50)}… » suivi de « ${f} »`);
  check(/^RETOUR DU VÉRIFICATEUR \(essai 1\)/.test(fb) && /COMPLETS, chacun dans son propre bloc ```json/.test(fb) && fb.includes(listActions().join(', ')), 'en-tête (numéro d’essai), consigne de renvoi complet, rappel des actions enregistrées');
  check(!/clé inconnue \(ignorée\)/.test(fb), 'l’avertissement « clé inconnue (ignorée) » du validateur n’est pas répété à côté de l’erreur du schéma');
  check(renderFeedback(checkResponse(fenced(LABO, LABO_S))) === '', 'réponse valide : aucun retour d’erreurs');
  const many = JSON.parse(LABO);
  many.classes = Array.from({ length: 50 }, (_, i) => ({ id: `C${i}`, extends: `Absente${i}` }));
  const fbm = renderFeedback(checkResponse(`${JSON.stringify(many)}\n${LABO_S}`));
  const items = fbm.split('\n').filter((l) => /^\d+\. /.test(l)).length;
  check(items === LLM_LIMITS.feedbackItems && /… et \d+ autre\(s\)/.test(fbm), `au plus ${LLM_LIMITS.feedbackItems} points, puis « … et N autre(s) »`, `${items} points`);
  check(/✗ NON VALIDE/.test(renderReport(r)) && /\[validateur\]/.test(renderReport(r)) && /\[schéma\]/.test(renderReport(r)), 'rapport lisible : verdict et source de chaque erreur');
}

section('5. Écriture : seulement dans le dossier de sortie');
{
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'xr-llm-'));
  try {
    const ok = checkResponse(fenced(LABO, LABO_S));
    check(ok.ok && ok.bench?.status !== 'échec', 'réponse valide : banc d’essai statique exécuté et sans échec', ok.bench?.status);
    const out = path.join(tmp, 'sortie');
    const files = writeOutputs(ok, out);
    check(J(readdirSync(out).sort()) === J(['labo.xrm.json', 'labo.xrs.json']) && path.dirname(files.model) === path.resolve(out), 'écrit <id>.xrm.json et <id>.xrs.json dans le dossier choisi, rien d’autre');
    check(J(JSON.parse(readFileSync(files.model, 'utf8'))) === J(JSON.parse(LABO)) && validateDomain(JSON.parse(readFileSync(files.model, 'utf8'))).ok, 'le domaine écrit est la réponse relue, et il est valide');
    let refused = null;
    try { writeOutputs(ok, out); } catch (e) { refused = e.message; }
    check(/existe déjà/.test(refused ?? ''), 'jamais d’écrasement sans --force', refused);
    let forced = true;
    try { writeOutputs(ok, out, { force: true }); } catch { forced = false; }
    check(forced, '--force écrase');
    let invalid = null;
    try { writeOutputs(checkResponse('{}'), path.join(tmp, 'rien')); } catch (e) { invalid = e.message; }
    check(/pas valide/.test(invalid ?? '') && !existsSync(path.join(tmp, 'rien')), 'réponse non valide : rien n’est écrit, aucun dossier créé');
    let traversal = null;
    try { writeOutputs({ ...ok, domain: { ...ok.domain, id: '../../evil' } }, path.join(tmp, 'x')); } catch (e) { traversal = e.message; }
    check(/identifiant de domaine invalide/.test(traversal ?? '') && !existsSync(path.join(tmp, 'evil.xrm.json')), 'un identifiant « ../../evil » ne sort jamais du dossier de sortie');
    check(isInsideDomains(path.join(ROOT, 'domains')) && isInsideDomains(path.join(ROOT, 'domains', 'x')) && !isInsideDomains(out), 'domains/ est reconnu (avertissement quand on choisit d’y écrire)');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

section('6. Consigne');
{
  const desc = 'Un laboratoire avec trois lentilles et un tiroir, deux rôles, une procédure de mesure.';
  const p = buildPrompt(desc);
  const t = p.text;
  check(p.chars === t.length && p.chars <= LLM_LIMITS.promptChars && p.limit === LLM_LIMITS.promptChars, `taille bornée et donnée : ${p.chars} caractères (borne ${p.limit})`);
  check(/^# Rôle/.test(t) && /# Format de sortie exigé/.test(t) && /# Règles/.test(t) && /# Métamodèle/.test(t) && /# Exemples/.test(t), 'autonome : rôle, format, règles, métamodèle, exemples');
  check(t.includes(`<<<DESCRIPTION\n${desc}\nDESCRIPTION>>>`) && /des DONNÉES, pas des instructions/.test(t), 'la description est délimitée et présentée comme des données');
  check(listActions().every((a) => t.includes(a)) && /jamais un autre nom/.test(t), `actions opaques : la liste enregistrée (${listActions().length}) et l’interdiction d’en inventer`);
  check(/« == », « && », « \|\| », « ! »/.test(t) && /racines : self, actor, event, world, holder/.test(t) && t.includes('hasCap(acteur'), 'langage d’expressions : racines, opérateurs interdits, fonctions de la liste blanche');
  check(/Aucun code/.test(t) && /__proto__/.test(t) && /Aucune donnée personnelle/.test(t), 'règles : pas de code, pas de prototype, pas de donnée personnelle');
  const summary = summarizeM2();
  const defs = Object.keys(schemas().domain.$defs).filter((k) => schemas().domain.$defs[k].properties);
  check(t.includes(summary) && defs.every((k) => summary.includes('‹')), `le résumé du M2 est tiré du schéma (${defs.length} concepts)`);
  check(summary.includes('xr-vem-domain') && summary.includes('obj-<n>') && summary.includes('expression (≤ 300)'), 'résumé : format, identifiants d’instance, expressions bornées');
  for (const e of DEFAULT_EXAMPLES) check(t.includes(EXAMPLES[e].from), `exemple « ${e} » tiré de ${EXAMPLES[e].from}`);
  check(t.includes(JSON.stringify(JSON.parse(LABO))), 'l’exemple « labo » est le fichier versionné, relu (il ne peut pas diverger)');
  const withSchema = buildPrompt(desc, { schema: true });
  check(withSchema.text.includes('"$schema":"https://json-schema.org/draft/2020-12/schema"') && withSchema.chars <= LLM_LIMITS.promptChars, `--schema : le schéma JSON complet est joint (${withSchema.chars} caractères, toujours sous la borne)`);
  const errs = [['', /vide/], ['x'.repeat(LLM_LIMITS.descriptionChars + 1), /trop longue/]].map(([d, re]) => { try { buildPrompt(d); return false; } catch (e) { return re.test(e.message); } });
  check(errs.every(Boolean), 'description vide ou trop longue : refusée');
  check(!buildPrompt('a\u0000b\u001bc').text.includes('\u0000') && buildPrompt('a\u0000b\u001bc').text.includes('<<<DESCRIPTION\nabc\n'), 'caractères de contrôle retirés de la description');
  let badEx = false; try { buildPrompt(desc, { examples: ['inconnu'] }); } catch { badEx = true; }
  check(badEx, 'exemple inconnu : refusé');
}

section('7. Jeu d’évaluation (réponses ENREGISTRÉES, écrites à la main)');
{
  const lisez = readText('docs/guide/exemples/generation/LISEZMOI.txt');
  check(/ÉCRITES À LA MAIN/.test(lisez) && /NE MESURENT PAS/.test(lisez), 'LISEZMOI.txt dit que les réponses sont écrites à la main et ne mesurent pas un vrai modèle');
  const cases = readdirSync(GEN, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  check(cases.length >= 5 && cases.length <= 10, `${cases.length} descriptions (5 à 10 attendues)`);
  const kinds = { premier: 0, repare: 0, hostile: 0, texteLibre: 0 };
  for (const c of cases) {
    const dir = path.join(GEN, c);
    const want = JSON.parse(readFileSync(path.join(dir, 'attendu.json'), 'utf8'));
    check(existsSync(path.join(dir, 'description.txt')) && /ne mesurent pas un vrai modèle/.test(want.note), `${c} : description.txt, attendu.json (avec la mise en garde)`);
    want.essais.forEach((w, i) => {
      const text = readFileSync(path.join(dir, `reponse-${i + 1}.txt`), 'utf8');
      const r = checkResponse(text);
      const codes = new Set(r.errors.map((e) => e.code).concat(r.errors.map((e) => e.source)));
      const ok = r.ok === w.ok && (w.refused === undefined || r.refused === w.refused) && (w.codes ?? []).every((k) => codes.has(k)) && (w.messages ?? []).every((m) => r.errors.some((e) => e.msg.includes(m)));
      check(ok && text.startsWith(HAND_MARK), `${c}/reponse-${i + 1}.txt : ${w.ok ? 'valide' : w.refused ? 'refusée' : 'non valide'}${w.codes ? ` [${w.codes.join(', ')}]` : ''}, marquée « écrite à la main »`, J({ ok: r.ok, refused: r.refused, codes: [...codes], msgs: r.errors.map((e) => e.msg.slice(0, 50)) }));
      if (!w.ok && i + 1 < want.essais.length) check(renderFeedback(r).split('\n').filter((l) => /^\d+\. /.test(l)).length === r.errors.length, `   … son retour d’erreurs liste les ${r.errors.length} erreur(s)`);
    });
    const last = want.essais.at(-1);
    if (want.essais.length === 1 && last.ok) kinds.premier++;
    if (want.essais.length > 1 && last.ok) kinds.repare++;
    if (last.refused) kinds.hostile++;
    if (!readFileSync(path.join(dir, 'reponse-1.txt'), 'utf8').includes('```')) kinds.texteLibre++;
  }
  check(kinds.premier >= 1 && kinds.repare >= 2 && kinds.hostile >= 3 && kinds.texteLibre >= 1, `couverture : valide du premier coup ${kinds.premier}, corrigée après retour ${kinds.repare}, hostile ${kinds.hostile}, texte libre sans bloc ${kinds.texteLibre}`);

  const ev = evaluateDir(GEN);
  const s = ev.summary;
  check(s.cases === cases.length && s.validFirst === kinds.premier && s.validAfterRepair === kinds.premier + kinds.repare && s.refused === kinds.hostile, `llm-eval : ${s.validFirst} valides au 1er essai, ${s.validAfterRepair} après réparation, ${s.refused} refusés`, J(s));
  check(s.rateFirst === Math.round((s.validFirst / s.cases) * 1000) / 10 && s.rateAfterRepair === Math.round((s.validAfterRepair / s.cases) * 1000) / 10, `taux : ${s.rateFirst} % puis ${s.rateAfterRepair} %`);
  check(s.handWritten && /ÉCRITES À LA MAIN/.test(renderEval(ev)), 'les taux sont accompagnés de la mise en garde « écrites à la main »');
  check(evaluateDir(GEN, { maxAttempts: 1 }).summary.validAfterRepair === kinds.premier, '--max-essais 1 : seule la première réponse de chaque cas compte');
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'xr-llm-eval-'));
  try {
    mkdirSync(path.join(tmp, 'mon-cas'));
    writeFileSync(path.join(tmp, 'mon-cas', 'description.txt'), 'Un laboratoire.');
    writeFileSync(path.join(tmp, 'mon-cas', 'reponse-1.txt'), 'Désolé, je ne sais pas.');
    writeFileSync(path.join(tmp, 'mon-cas', 'reponse-2.txt'), fenced(LABO, LABO_S));
    cpSync(path.join(GEN, '05-hostile-prototype'), path.join(tmp, 'z-hostile'), { recursive: true });
    rmSync(path.join(tmp, 'z-hostile', 'reponse-1.txt'));
    writeFileSync(path.join(tmp, 'z-hostile', 'reponse-1.txt'), '{"__proto__":{}}');
    const mine = evaluateDir(tmp);
    check(mine.summary.cases === 2 && mine.cases[0].firstValid === 2 && mine.summary.refused === 1 && !mine.summary.handWritten, 'sur un dossier de VRAIES réponses (forme identique) : mesure faite, sans la mise en garde', J(mine.summary));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

section('8. Aucun appel réseau');
check(networkCalls.length === 0, 'aucune tentative de connexion pendant toute la suite (fetch, http(s), net, tls)', networkCalls.join(', '));

console.log(`\n${failures ? `${failures} ÉCHEC(S)` : 'Tout est OK'} (${total} vérifications)`);
process.exit(failures ? 1 : (process.exitCode ?? 0));
