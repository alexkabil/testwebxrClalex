// Test du module `public/js/system.js` (lot A, étape 1 du stéréotype utilisateur-système) : vocabulaire fermé, détection d’après des descriptions
// d’environnement, normalisation hostile, capacités par classe et par mode, et règle de sécurité « l’appareil déclaré ne donne jamais de privilège ».
// ATTENTION : les agents utilisateurs ci-dessous sont PLAUSIBLES (écrits d’après le format connu de chaque navigateur) mais ne proviennent PAS d’appareils
// réels : ils vérifient la logique de règles, pas la détection sur de vrais appareils (jamais faite, en particulier sur un casque).
// Usage : node test/system.test.mjs
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KINDS, MODES, CAPS, MAX_CAPS, normalizeSystem, normalizeMode, capsFor, systemForMode, detectSystem, readEnv } from '../public/js/system.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);

section('1. Vocabulaire fermé');
check(J(KINDS) === J(['computer', 'smartphone', 'tablet', 'xr-headset', 'other']), 'classes : computer, smartphone, tablet, xr-headset, other', J(KINDS));
check(J(MODES) === J(['desktop', 'vr', 'ar']), 'modes : desktop, vr, ar');
check(CAPS.length === 14 && new Set(CAPS).size === 14, '14 capacités, sans doublon', String(CAPS.length));
check(Object.isFrozen(KINDS) && Object.isFrozen(MODES) && Object.isFrozen(CAPS), 'les listes sont gelées (le serveur et le client ne peuvent pas les modifier)');
check(!KINDS.some((k) => /quest|pico|oculus|meta/i.test(k)), 'aucun modèle de casque dans le vocabulaire (décision : casques non distingués)');

section('2. Détection : échantillons plausibles (PAS d’appareils réels)');
const UA = {
  win: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  linux: 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  androidPhone: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  ipadDesktopClass: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  androidTablet: 'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  quest: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.0.0.1.46.6 SamsungBrowser/4.0 Chrome/126.0.0.0 VR Safari/537.36',
  quest2: 'Mozilla/5.0 (Linux; Android 12; Quest 2) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/30.0 Chrome/112.0 Mobile VR Safari/537.36',
  pico: 'Mozilla/5.0 (Linux; Android 10; PICO 4 Ultra Build/SQ3A) AppleWebKit/537.36 (KHTML, like Gecko) PicoBrowser/3.3.5 Chrome/108.0 VR Mobile Safari/537.36',
  unknown: 'Zorglub/1.0 (Quantum OS)',
};
const desktopEnv = { maxTouchPoints: 0, coarsePointer: false, hoverNone: false, screen: { width: 1920, height: 1080 } };
const phoneEnv = { maxTouchPoints: 5, coarsePointer: true, hoverNone: true, vibrate: true, screen: { width: 390, height: 844 } };
const tabletEnv = { maxTouchPoints: 5, coarsePointer: true, hoverNone: true, screen: { width: 820, height: 1180 } };
const kindOf = (env) => detectSystem(env).kind;
check(kindOf({ ...desktopEnv, userAgent: UA.win }) === 'computer', 'Windows / Chrome → computer');
check(kindOf({ ...desktopEnv, userAgent: UA.mac }) === 'computer', 'macOS / Safari (sans écran tactile) → computer');
check(kindOf({ ...desktopEnv, userAgent: UA.linux }) === 'computer', 'Linux / Firefox → computer');
check(kindOf({ ...desktopEnv, userAgent: UA.win, maxTouchPoints: 10 }) === 'computer', 'portable Windows à écran tactile (souris présente) → computer');
check(kindOf({ ...phoneEnv, userAgent: UA.iphone }) === 'smartphone', 'iPhone → smartphone');
check(kindOf({ ...phoneEnv, userAgent: UA.androidPhone }) === 'smartphone', 'Android téléphone (« Mobile ») → smartphone');
check(kindOf({ ...tabletEnv, userAgent: UA.ipad }) === 'tablet', 'iPad → tablet');
check(kindOf({ ...tabletEnv, userAgent: UA.ipadDesktopClass }) === 'tablet', 'iPad en « site pour ordinateur » (agent Mac + écran tactile) → tablet');
check(kindOf({ ...tabletEnv, userAgent: UA.androidTablet }) === 'tablet', 'Android sans « Mobile » → tablet');
check(kindOf({ ...desktopEnv, userAgent: UA.quest }) === 'xr-headset', 'navigateur Quest (OculusBrowser) → xr-headset');
check(kindOf({ ...phoneEnv, userAgent: UA.quest2 }) === 'xr-headset', 'Quest : l’agent « Mobile » ne le fait pas passer pour un téléphone → xr-headset');
check(kindOf({ ...desktopEnv, userAgent: UA.pico }) === 'xr-headset', 'navigateur Pico (PicoBrowser) → xr-headset');
check(kindOf({ ...desktopEnv, userAgent: UA.unknown }) === 'other', 'agent inconnu, sans toucher → other');
check(kindOf({}) === 'other', 'environnement vide → other');
check(kindOf({ userAgent: '' }) === 'other', 'agent vide → other');
check(kindOf(undefined) === 'other', 'rien du tout → other (ne plante pas)');
check(kindOf({ userAgent: UA.unknown, maxTouchPoints: 5, coarsePointer: true, hoverNone: true, screen: { width: 390, height: 800 } }) === 'smartphone', 'agent inconnu + écran tactile seul et petit → smartphone');
check(kindOf({ userAgent: UA.unknown, maxTouchPoints: 5, coarsePointer: true, hoverNone: true, screen: { width: 1024, height: 768 } }) === 'tablet', 'agent inconnu + écran tactile seul et grand → tablet');
check(kindOf({ ...desktopEnv, userAgent: UA.unknown, xr: { vr: true, ar: false } }) === 'xr-headset', 'agent inconnu + WebXR immersif + pas de toucher → xr-headset (casque d’un modèle inconnu)');
check(kindOf({ ...desktopEnv, userAgent: UA.win, xr: { vr: true, ar: false } }) === 'computer', 'un ordinateur dont le casque est branché reste computer (WebXR ne suffit pas)');
check(kindOf({ ...phoneEnv, userAgent: UA.androidPhone, xr: { vr: false, ar: true } }) === 'smartphone', 'un smartphone qui sait faire de l’AR reste smartphone');
check(kindOf({ userAgent: UA.unknown, userAgentDataMobile: true }) === 'smartphone', 'userAgentData.mobile = true → smartphone');
check(detectSystem({ ...desktopEnv, userAgent: UA.quest }).caps.every((c) => CAPS.includes(c)), 'les capacités détectées sont toutes dans la liste blanche');
{
  const d = detectSystem({ ...desktopEnv, userAgent: UA.quest });
  check(!Object.keys(d).some((k) => k !== 'kind' && k !== 'caps'), 'la détection ne rend que { kind, caps } (aucun modèle, aucun agent utilisateur)', J(Object.keys(d)));
  check(!J(d).toLowerCase().includes('quest') && !J(d).toLowerCase().includes('oculus'), 'aucune trace du modèle de casque dans le résultat');
}
{
  const pc = detectSystem({ ...desktopEnv, userAgent: UA.win });
  check(pc.caps.includes('pointer:mouse') && pc.caps.includes('locomotion:keyboard') && pc.caps.includes('display:2d') && !pc.caps.includes('pointer:touch'), 'ordinateur : souris, clavier, écran 2D, pas de toucher', J(pc.caps));
  const touchLaptop = detectSystem({ ...desktopEnv, userAgent: UA.win, maxTouchPoints: 10 });
  check(touchLaptop.caps.includes('pointer:touch') && touchLaptop.caps.includes('pointer:mouse'), 'portable tactile : souris ET toucher', J(touchLaptop.caps));
  const ph = detectSystem({ ...phoneEnv, userAgent: UA.iphone });
  check(ph.caps.includes('pointer:touch') && ph.caps.includes('locomotion:touch-joystick') && ph.caps.includes('haptics') && !ph.caps.includes('pointer:mouse'), 'smartphone : toucher, joystick tactile, vibration', J(ph.caps));
  const ph2 = detectSystem({ ...phoneEnv, vibrate: false, userAgent: UA.iphone });
  check(!ph2.caps.includes('haptics'), 'sans navigator.vibrate : pas de retour haptique déclaré');
}
{
  const long = `Mozilla/5.0 (Windows NT 10.0) ${'x'.repeat(100000)}`;
  check(detectSystem({ ...desktopEnv, userAgent: long }).kind === 'computer', 'agent géant : borné, pas de plantage');
  check(detectSystem({ userAgent: 42, maxTouchPoints: 'beaucoup', screen: { width: 'a' } }).kind === 'other', 'types faux : pas de plantage → other');
  check(detectSystem({ userAgent: null, screen: null, xr: 7 }).kind === 'other', 'null partout : other');
}

section('3. readEnv (fausse fenêtre) : n’échoue jamais');
{
  const win = { navigator: { userAgent: UA.iphone, maxTouchPoints: 5, vibrate() {}, userAgentData: { mobile: true } }, screen: { width: 390, height: 844 }, matchMedia: (q) => ({ matches: q.includes('coarse') || q.includes('none') }) };
  const env = readEnv(win, { vr: false, ar: true });
  check(env.coarsePointer && env.hoverNone && env.vibrate && env.userAgentDataMobile === true && env.screen.width === 390 && env.xr.ar === true, 'valeurs lues sur la fenêtre', J(env));
  check(detectSystem(env).kind === 'smartphone', 'iPhone simulé → smartphone');
  check(readEnv({}).maxTouchPoints === 0 && readEnv(null).userAgent === '', 'fenêtre vide ou absente : valeurs par défaut');
  check(readEnv({ navigator: {}, matchMedia() { throw new Error('boum'); } }).coarsePointer === false, 'matchMedia qui échoue : faux');
}

section('4. normalizeSystem : vocabulaire fermé, entrées hostiles');
check(normalizeSystem(undefined) === null && normalizeSystem(null) === null, 'absent → null (un client ancien ne change rien)');
check(normalizeSystem('computer') === null && normalizeSystem(7) === null && normalizeSystem(true) === null && normalizeSystem([]) === null && normalizeSystem(['computer']) === null, 'pas un objet → null');
check(J(normalizeSystem({ kind: 'computer', caps: ['pointer:mouse'] })) === J({ kind: 'computer', caps: ['pointer:mouse'] }), 'cas normal inchangé');
check(normalizeSystem({}).kind === 'other' && normalizeSystem({}).caps.length === 0, '{} → other, sans capacité');
check(normalizeSystem({ kind: 'quest3' }).kind === 'other', 'valeur inconnue → other');
check(normalizeSystem({ kind: 'Computer' }).kind === 'other' && normalizeSystem({ kind: ' computer' }).kind === 'other', 'casse ou espaces : pas de rattrapage → other');
for (const bad of [42, true, null, {}, [], ['computer'], () => 1, Symbol('x'), 10n]) {
  let r; try { r = normalizeSystem({ kind: bad }); } catch (e) { r = e; }
  check(r?.kind === 'other', `kind de type faux (${typeof bad}) → other`, String(r));
}
check(normalizeSystem({ kind: 'x'.repeat(10 ** 6) }).kind === 'other', 'kind géant (1 Mo) → other');
check(normalizeSystem({ kind: 'computer\u0000' }).kind === 'other' && normalizeSystem({ kind: 'comp\nuter' }).kind === 'other', 'caractères de contrôle → other');
check(normalizeSystem({ kind: '<script>alert(1)</script>' }).kind === 'other', 'balise → other (jamais de texte libre)');
{
  const r = normalizeSystem({ kind: 'xr-headset', caps: ['pointer:ray6dof', 'pointer:ray6dof', 'pointer:ray6dof', 'haptics', 'inconnue', 'pointer:ray6dof ', 'AUDIO', 42, null, {}, [], 'x'.repeat(10 ** 6), 'audio'] });
  check(J(r.caps) === J(['pointer:ray6dof', 'haptics', 'audio']), 'caps : liste blanche, dédoublonnées, ordre canonique', J(r.caps));
}
check(normalizeSystem({ kind: 'computer', caps: 'audio' }).caps.length === 0, 'caps pas une liste → vide');
check(normalizeSystem({ kind: 'computer', caps: { 0: 'audio', length: 1 } }).caps.length === 0, 'caps « presque tableau » (objet) → vide');
{
  const big = Array.from({ length: 5_000_000 }, () => 'audio');
  big[4_999_999] = 'haptics';
  const t0 = Date.now();
  const r = normalizeSystem({ kind: 'computer', caps: big });
  check(Date.now() - t0 < 200, 'liste de 5 millions d’éléments : lecture bornée (rapide)', `${Date.now() - t0} ms`);
  check(r.caps.length === 1 && r.caps[0] === 'audio', 'au-delà de la borne, les éléments sont ignorés', J(r.caps));
  const many = Array.from({ length: MAX_CAPS + 5 }, (_, i) => (i < MAX_CAPS ? 'audio' : 'haptics'));
  check(!normalizeSystem({ kind: 'computer', caps: many }).caps.includes('haptics'), `seuls les ${MAX_CAPS} premiers éléments sont lus`);
}
check(normalizeSystem({ kind: 'computer', caps: Array.from({ length: 100 }, () => 'audio') }).caps.length === 1, 'cent fois la même capacité → une seule');
{
  const evil = JSON.parse('{"__proto__":{"kind":"xr-headset","caps":["audio"],"isAdmin":true},"constructor":{"kind":"xr-headset"},"kind":"computer"}');
  const r = normalizeSystem(evil);
  check(r.kind === 'computer' && r.caps.length === 0, '__proto__ / constructor ignorés : seules les clés propres kind et caps comptent', J(r));
  check(Object.keys(r).sort().join() === 'caps,kind' && ({}).isAdmin === undefined && Object.prototype.kind === undefined, 'résultat à deux clés exactement ; Object.prototype intact');
  const onlyProto = JSON.parse('{"__proto__":{"kind":"xr-headset"}}');
  check(normalizeSystem(onlyProto).kind === 'other', '__proto__ seul : le « kind » hérité n’est pas lu → other');
  const inherited = Object.create({ kind: 'xr-headset', caps: ['audio'] });
  check(normalizeSystem(inherited).kind === 'other' && normalizeSystem(inherited).caps.length === 0, 'propriétés héritées ignorées');
  const withExtra = normalizeSystem({ kind: 'computer', caps: [], admin: true, role: 'Editeur', model: 'Quest 3', ua: 'x', canEdit: true });
  check(Object.keys(withExtra).sort().join() === 'caps,kind' && !J(withExtra).includes('Quest'), 'clés supplémentaires (admin, role, model, ua…) jetées');
}
{
  const getterBomb = { get kind() { throw new Error('getter piégé'); }, caps: [] };
  let r; try { r = normalizeSystem(getterBomb); } catch (e) { r = e; }
  check(r instanceof Error || r?.kind === 'other', 'un getter piégé ne produit pas de valeur hors vocabulaire (levée ou other)', String(r));
}
check(normalizeMode('vr') === 'vr' && normalizeMode('ar') === 'ar' && normalizeMode('desktop') === 'desktop' && normalizeMode('VR') === 'desktop' && normalizeMode(undefined) === 'desktop' && normalizeMode('__proto__') === 'desktop', 'normalizeMode : vocabulaire fermé, inconnu → desktop');

section('5. capsFor et systemForMode');
{
  const all = KINDS.flatMap((k) => MODES.map((m) => [k, m]));
  check(all.every(([k, m]) => capsFor(k, m).every((c) => CAPS.includes(c)) && capsFor(k, m).length > 0), 'toute combinaison donne des capacités de la liste blanche');
  check(all.every(([k, m]) => J(capsFor(k, m)) === J([...capsFor(k, m)].sort((a, b) => CAPS.indexOf(a) - CAPS.indexOf(b)))), 'ordre canonique');
  const a = capsFor('computer', 'desktop'); a.push('x');
  check(!capsFor('computer', 'desktop').includes('x'), 'une nouvelle liste à chaque appel (non partagée)');
  check(capsFor('inconnu', 'xyz').join() === capsFor('other', 'desktop').join(), 'classe ou mode inconnu → other / desktop');
  check(capsFor('xr-headset', 'vr').includes('pointer:ray6dof') && capsFor('xr-headset', 'vr').includes('locomotion:teleport') && capsFor('xr-headset', 'vr').includes('display:stereo') && !capsFor('xr-headset', 'vr').includes('text-input'), 'casque en VR : rayon 6ddl, téléportation, stéréo, pas de clavier');
  check(capsFor('smartphone', 'ar').includes('pointer:touch') && capsFor('smartphone', 'ar').includes('display:2d') && !capsFor('smartphone', 'ar').includes('display:stereo'), 'smartphone en AR : garde toucher et écran 2D');
  check(capsFor('computer', 'desktop').includes('locomotion:keyboard') && !capsFor('computer', 'desktop').includes('locomotion:teleport'), 'ordinateur : clavier, pas de téléportation');
}
{
  check(J(systemForMode('computer', 'vr')) === J({ kind: 'xr-headset', caps: capsFor('xr-headset', 'vr') }), 'session immersive-vr entrante → xr-headset');
  check(systemForMode('smartphone', 'ar').kind === 'smartphone', 'immersive-ar : un smartphone reste smartphone');
  check(systemForMode('xr-headset', 'ar').kind === 'xr-headset', 'immersive-ar : un casque reste casque');
  check(systemForMode('computer', 'ar').kind === 'computer', 'immersive-ar : un ordinateur reste ordinateur');
  check(systemForMode('computer', 'desktop').kind === 'computer', 'retour à la page 2D : la classe de base revient (ordinateur relié à un casque)');
  check(systemForMode('xr-headset', 'desktop').kind === 'xr-headset', 'casque autonome : reste xr-headset en page 2D');
  check(systemForMode('n’importe quoi', 'vr').kind === 'xr-headset' && systemForMode('n’importe quoi', 'desktop').kind === 'other', 'classe de base invalide → other (sauf VR)');
}

section('6. Règle de sécurité : aucun privilège ne dépend de l’appareil déclaré (analyse statique du code serveur)');
{
  // `user.system` / `.system` ne doit apparaître, dans le code serveur, que pour être MÉMORISÉ, ENREGISTRÉ ou MONTRÉ au monitoring : jamais dans une décision.
  const files = readdirSync(path.join(ROOT, 'server')).filter((f) => f.endsWith('.js'));
  const uses = [];
  for (const f of files) {
    readFileSync(path.join(ROOT, 'server', f), 'utf8').split(/\r?\n/).forEach((line, i) => { if (/\.system\b|\bsystem:/.test(line)) uses.push({ f, n: i + 1, line: line.trim() }); });
  }
  const files2 = [...new Set(uses.map((u) => u.f))].sort();
  check(files2.every((f) => ['index.js', 'agents.js', 'recorder.js', 'analysis.js'].includes(f)), 'seuls index.js (mémoriser, enregistrer, monitoring), agents.js (system: null), recorder.js et analysis.js (enregistrer, analyser) y touchent', files2.join());
  const decision = uses.filter((u) => /\b(if|while|\?|&&|\|\||return|case)\b/.test(u.line.replace(/\/\/.*$/, '').replace(/\.\.\.\(u\.system \?/, '')) );
  const suspect = decision.filter((u) => !/(\.\.\.\(u\.system|\.\.\.\(user\.system|if \(declared\)|else if \(user\.system\)|if \(user\.system && before)/.test(u.line));
  check(suspect.length === 0, 'aucune condition de droit, de refus ou de limite ne lit l’appareil', J(suspect));
  const forbidden = uses.filter((u) => /canEdit|isEditor|isAdmin|allowed|deny|refus|permit|role|token|bucket/i.test(u.line.replace(/\/\/.*$/, '')));
  check(forbidden.length === 0, 'les lignes qui lisent l’appareil ne parlent ni de droit, ni de rôle, ni de limite', J(forbidden));
  const others = readdirSync(path.join(ROOT, 'public', 'js')).filter((f) => f !== 'system.js' && f !== 'main.js' && f !== 'monitor.js' && f !== 'metamodel.js');
  const leaks = others.filter((f) => /from '\.\/system\.js'/.test(readFileSync(path.join(ROOT, 'public', 'js', f), 'utf8')));
  check(leaks.length === 0, 'aucun autre module client n’importe system.js (aucune adaptation de comportement dans ce lot)', leaks.join());
  // Lot B : le métamodèle n’importe que le VOCABULAIRE fermé (classes et capacités) ; les droits lisent l’appareil par UNE fonction, deviceOf (voir test/device-model.test.mjs)
  const metaImports = readFileSync(path.join(ROOT, 'public', 'js', 'metamodel.js'), 'utf8').match(/import \{[^}]*\} from '\.\/system\.js';/g) ?? [];
  check(metaImports.length === 1 && /^import \{ KINDS as DEVICE_KINDS, CAPS as DEVICE_CAPS \} from/.test(metaImports[0]), 'metamodel.js (lot B) n’importe de system.js que le vocabulaire fermé : KINDS et CAPS', J(metaImports));
  const strip = (f) => readFileSync(path.join(ROOT, 'server', f), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const world = strip('world.js').replace(/^import .*system\.js';$/m, '');
  check(/\bdeviceOf\(u\)/.test(world) && !/\.system\b|\bsystem\b/.test(world), 'world.js (rôles, droit d’édition) ne lit l’appareil que par deviceOf(u) : aucune lecture directe de user.system', '');
  check(/\bworld\.(rolesOf|isEditor)\b/.test(readFileSync(path.join(ROOT, 'server', 'index.js'), 'utf8')), 'index.js passe par world.rolesOf / world.isEditor pour les rôles');
}

console.log(failures ? `\n${failures} ÉCHEC(S) sur ${total}` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
