#!/usr/bin/env node
// Lot G — MESURE de la génération assistée (préparation de l’étape 3 de todo/generation-assistee.md) : sur un dossier de cas, combien de réponses donnent
// un domaine valide au PREMIER essai, et combien APRÈS RÉPARATION (essais suivants, faits en recollant le retour d’erreurs de llm-check).
//
//   npm run llm-eval -- docs/guide/exemples/generation            → tableau par cas + taux
//   npm run llm-eval -- mon-dossier --json                         → résultat en JSON
//   npm run llm-eval -- mon-dossier --max-essais 3                 → ne compter que les 3 premiers essais de chaque cas
//
// Un CAS = un sous-dossier qui contient description.txt et reponse-1.txt, reponse-2.txt… (réponses collées telles quelles, dans l’ordre des essais).
// Les fichiers attendu.json (s’il y en a) ne servent qu’aux tests. Bornes : 100 cas, 10 essais par cas, chaque réponse lue par readBounded.
//
// HONNÊTETÉ : sur le jeu livré (docs/guide/exemples/generation/), les réponses ont été ÉCRITES À LA MAIN pendant le lot G pour exercer l’outil ; les taux
// obtenus ne disent RIEN de la qualité d’un vrai modèle de langage. Pour mesurer, collez les réponses d’un vrai assistant dans un dossier de même forme.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkResponse, readBounded } from './llm-lib.mjs';

export const EVAL_LIMITS = Object.freeze({ cases: 100, attempts: 10 });
/** Première ligne des réponses écrites à la main du jeu livré : leur présence est signalée dans la mesure. */
export const HAND_MARK = '[RÉPONSE ENREGISTRÉE';
const HAND_WARNING = 'ATTENTION : réponses ÉCRITES À LA MAIN (jeu d’essai de l’outil) : ces taux ne mesurent PAS un vrai modèle de langage.';

/** Les réponses d’un cas, dans l’ordre des essais (reponse-1.txt, reponse-2.txt…). */
export function attemptsOf(dir) {
  return fs.readdirSync(dir).map((f) => [f, /^reponse-(\d{1,2})\.(txt|md|json)$/i.exec(f)]).filter(([, m]) => m).sort((a, b) => Number(a[1][1]) - Number(b[1][1])).map(([f]) => f);
}

/**
 * Évalue un dossier de cas. @param {string} root @param {{ maxAttempts?: number, bench?: boolean }} [opts]
 * @returns {{ cases: object[], summary: { cases, validFirst, repaired, validAfterRepair, neverValid, refused, rateFirst, rateAfterRepair, maxAttempts } }}
 */
export function evaluateDir(root, { maxAttempts = EVAL_LIMITS.attempts, bench = true } = {}) {
  const max = Math.max(1, Math.min(EVAL_LIMITS.attempts, Math.floor(maxAttempts) || EVAL_LIMITS.attempts));
  const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && !/^[._]/.test(d.name)).map((d) => d.name).sort();
  if (dirs.length > EVAL_LIMITS.cases) throw new Error(`trop de cas (${dirs.length} > ${EVAL_LIMITS.cases})`);
  const cases = [];
  let handWritten = fs.existsSync(path.join(root, 'LISEZMOI.txt')) && /écrites? à la main/i.test(readBounded(path.join(root, 'LISEZMOI.txt'), 64 * 1024));
  for (const name of dirs) {
    const dir = path.join(root, name);
    const files = attemptsOf(dir);
    if (!files.length || !fs.existsSync(path.join(dir, 'description.txt'))) continue;
    const attempts = [];
    for (const f of files.slice(0, max)) {
      let r;
      try { const text = readBounded(path.join(dir, f)); if (text.startsWith(HAND_MARK)) handWritten = true; r = checkResponse(text, { bench }); }
      catch (e) { r = { ok: false, refused: e.code === 'TOO_BIG', errors: [{ code: e.code === 'TOO_BIG' ? 'taille' : 'lecture', msg: e.message }], warnings: [] }; }
      attempts.push({ file: f, ok: r.ok, refused: r.refused, errors: r.errors.length, warnings: r.warnings.length, codes: [...new Set(r.errors.map((e) => e.code))].slice(0, 8) });
      if (r.ok) break;   // un cas s’arrête au premier essai valide
    }
    const idx = attempts.findIndex((a) => a.ok);
    cases.push({ id: name, attempts, firstValid: idx < 0 ? null : idx + 1, refused: attempts.some((a) => a.refused) });
  }
  const n = cases.length;
  const validFirst = cases.filter((c) => c.firstValid === 1).length;
  const validAfterRepair = cases.filter((c) => c.firstValid !== null).length;
  const pct = (k) => (n ? Math.round((k / n) * 1000) / 10 : 0);
  return {
    cases,
    summary: { cases: n, validFirst, repaired: validAfterRepair - validFirst, validAfterRepair, neverValid: n - validAfterRepair, refused: cases.filter((c) => c.refused).length, rateFirst: pct(validFirst), rateAfterRepair: pct(validAfterRepair), maxAttempts: max, handWritten },
  };
}

export function renderEval(r, root = '') {
  const out = [`MESURE DE LA GÉNÉRATION ASSISTÉE${root ? ` — ${root}` : ''} (au plus ${r.summary.maxAttempts} essai(s) par cas)`, ...(r.summary.handWritten ? [HAND_WARNING] : []), ''];
  for (const c of r.cases) {
    const verdict = c.firstValid === 1 ? '✔ valide au 1er essai' : c.firstValid ? `✔ valide à l’essai ${c.firstValid}` : c.refused ? '✗ refusée (hostile)' : '✗ jamais valide';
    out.push(`  ${c.id.padEnd(32)} ${verdict.padEnd(24)} ${c.attempts.map((a) => `${a.file}:${a.ok ? 'ok' : `${a.errors} err.${a.codes.length ? ` [${a.codes.join(',')}]` : ''}`}`).join('  ')}`);
  }
  const s = r.summary;
  out.push('', `Cas : ${s.cases}  ·  valides au 1er essai : ${s.validFirst} (${s.rateFirst} %)  ·  valides après réparation : ${s.validAfterRepair} (${s.rateAfterRepair} %)  ·  réparés : ${s.repaired}  ·  jamais valides : ${s.neverValid} (dont refusés : ${s.refused})`);
  if (s.handWritten) out.push(HAND_WARNING);
  return out.join('\n');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--max-essais');
  const root = args.find((a, j) => !a.startsWith('--') && (i < 0 || j !== i + 1));
  if (!root || args.includes('--help')) { console.error('usage : npm run llm-eval -- dossier-de-cas [--json] [--max-essais n] [--sans-banc]'); process.exit(2); }
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) { console.error(`✗ ${root} : dossier introuvable`); process.exit(2); }
  const r = evaluateDir(root, { maxAttempts: i >= 0 ? Number(args[i + 1]) : EVAL_LIMITS.attempts, bench: !args.includes('--sans-banc') });
  if (args.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else console.log(renderEval(r, root));
}
