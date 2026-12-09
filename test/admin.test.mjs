// Tests de l'administration : démarre un serveur ÉPHÉMÈRE (ports et dossier de données propres), simule joueurs et
// administrateurs, vérifie le protocole, l'import de modèles, la persistance, l'export/import et les garde-fous de sécurité.
// Usage : npm test
import { spawn } from 'node:child_process';
import https from 'node:https';
import { networkInterfaces } from 'node:os';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { buildGlb } from './glb.mjs';
import { validateGlsl, CUSTOM_TEMPLATE, defaultAnim } from '../public/js/shared.js';
import { computeAnim } from '../public/js/animation.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 18000 + Math.floor(Math.random() * 1500), HTTPS = HTTP + 2000;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const DATA = mkdtempSync(path.join(tmpdir(), 'xr-test-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);

/* ----------------------------------------------------------------- serveur */
let server = null;
async function startServer() {
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT, env: { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: DATA }, stdio: 'ignore',
  });
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${BASE}/api/state`)).ok) return; } catch { /* pas encore prêt */ }
    await sleep(250);
  }
  throw new Error('le serveur ne démarre pas');
}
async function stopServer() {
  if (!server) return;
  server.kill();
  await new Promise((r) => { server.once('exit', r); setTimeout(r, 2000); });
  server = null;
}

/* ----------------------------------------------------------------- clients */
class Client {
  constructor(role, name = 'Joueur', headers = {}) {
    this.msgs = [];
    this.role = role;
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`, { headers });
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => {
        if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `t-${Math.random()}`, ua: 'test' }));
        else resolve();
      });
      this.ws.on('message', (d) => {
        const m = JSON.parse(d); this.msgs.push(m);
        if (role === 'player' && m.t === 'welcome') { this.welcome = m; resolve(); }
        if (role === 'admin' && m.t === 'admin:init') this.init = m;
      });
      this.ws.on('error', reject);
      this.ws.on('unexpected-response', (_, res) => reject(Object.assign(new Error(`HTTP ${res.statusCode}`), { status: res.statusCode })));
    });
  }
  send(o) { this.ws.send(J(o)); }
  last(t, pred = () => true) { return [...this.msgs].reverse().find((m) => m.t === t && pred(m)); }
  all(t) { return this.msgs.filter((m) => m.t === t); }
  clear() { this.msgs.length = 0; }
  async waitFor(t, pred = () => true, ms = 2500) {
    const end = Date.now() + ms;
    while (Date.now() < end) { const m = this.last(t, pred); if (m) return m; await sleep(25); }
    return null;
  }
  close() { this.ws.close(); }
}
const asAdmin = async () => { const a = new Client('admin'); await a.ready; await a.waitFor('admin:models'); return a; };
const asPlayer = async (n) => { const p = new Client('player', n); await p.ready; return p; };
const api = (p, opts = {}) => fetch(`${BASE}${p}`, { ...opts, headers: { 'x-requested-with': 'xr-admin', ...(opts.headers || {}) } });
const upload = (buf, name = 'cube.glb') => api('/api/admin/models', { method: 'POST', body: buf, headers: { 'x-filename': encodeURIComponent(name) } });

/* ======================================================================== tests */
section('0. Animations : calcul pur, déterministe et périodique (base de la synchronisation entre joueurs)');
{
  const a = defaultAnim();
  a.spin = { on: true, axis: 'y', speed: 90 }; a.bob = { on: true, amp: 0.2, freq: 0.5 };
  a.orbit = { on: true, radius: 1, speed: 90 }; a.pulse = { on: true, amp: 0.1, freq: 0.25 };
  const r = computeAnim(a, 1), near = (x, y) => Math.abs(x - y) < 1e-9;
  check(near(r.spinAngle, Math.PI / 2) && r.spinAxis === 'y', 'rotation : 90°/s -> π/2 après 1 s');
  check(near(computeAnim(a, 0.5).dy, 0.2), 'flottement : amplitude atteinte au quart de période');
  check(near(r.dx, 0) && near(r.dz, 1), 'orbite : rayon 1 m, quart de tour après 1 s à 90°/s');
  check(near(r.scale, 1.1), 'battement : échelle ×1,1 au quart de période');
  const t0 = 3.7, T = 1 / 0.25;                       // période du battement (0,25 Hz)
  check(near(computeAnim(a, t0).scale, computeAnim(a, t0 + T).scale), 'périodique : même échelle une période plus tard');
  check(J(computeAnim(a, 12.34)) === J(computeAnim(a, 12.34)), 'déterministe : mêmes entrées -> mêmes sorties (tous les clients voient la même chose)');
  const off = defaultAnim(); off.pulse = { on: false, amp: 0.5, freq: 1 };
  check(computeAnim(off, 5).scale === 1 && computeAnim(off, 5).dy === 0, 'animation désactivée : aucun effet');
  const shifted = { ...a, phase: 1 };
  check(!near(computeAnim(shifted, 2).dy, computeAnim(a, 2).dy), 'le décalage (phase) sépare les mouvements des objets');
}

try {
  await startServer();

  section('1. État initial : les 24 objets d\'origine, enrichis');
  const P = await asPlayer('Alice');
  const w = P.welcome;
  check(w.objects.length === 24, '24 objets dans le welcome');
  const o0 = w.objects[0];
  check(o0.kind === 'primitive' && o0.category === 'animated' && o0.material?.type === 'standard' && o0.anim?.spin?.on === true, 'objets d\'origine : animés (rotation + flottement), matériau standard', J(o0));
  check(Number.isFinite(w.serverTime) && Number.isFinite(w.epoch) && w.epoch <= w.serverTime, 'welcome : heure du serveur + epoch d\'animation');
  P.send({ t: 'ping', ts: 1 });
  const pong = await P.waitFor('pong');
  check(Number.isFinite(pong?.st), 'pong : contient l\'heure du serveur (synchronisation)');

  section('2. Accès : réservé à la machine locale, protégé contre les requêtes inter-sites');
  check((await fetch(`${BASE}/admin`)).status === 200, 'GET /admin depuis localhost -> 200');
  check((await fetch(`${BASE}/api/admin/scene`)).status === 200, 'GET /api/admin/scene -> 200');
  check((await fetch(`${BASE}/api/admin/scene`, { method: 'POST', body: '{}' })).status === 400, 'POST sans en-tête X-Requested-With -> 400 (anti requêtes forgées)');
  const evil = new Client('admin', 'x', { Origin: 'http://evil.example' });
  const evilRes = await evil.ready.then(() => 'ouvert', (e) => e.status ?? e.message);
  check(evilRes !== 'ouvert', `WebSocket admin avec Origin étranger refusée (${evilRes})`);
  const evil2 = new Client('monitor', 'x', { Origin: 'http://evil.example' });
  check((await evil2.ready.then(() => 'ouvert', () => 'refusé')) === 'refusé', 'WebSocket monitor avec Origin étranger refusée');
  const okOrigin = new Client('admin', 'x', { Origin: BASE });
  check((await okOrigin.ready.then(() => 'ouvert', () => 'refusé')) === 'ouvert', 'WebSocket admin avec Origin = ce serveur acceptée');
  okOrigin.close();

  section('2b. Depuis le RÉSEAU (adresse non locale) : refusé par défaut, accepté seulement avec ALLOW_REMOTE_ADMIN + bon jeton');
  const lan = Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
  if (!lan) console.log('  (aucune adresse réseau non locale : section ignorée)');
  else {
    const get = (port, p, headers = {}) => new Promise((resolve) => {
      https.get({ host: lan, port, path: p, headers, rejectUnauthorized: false }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', () => resolve('erreur'));
    });
    check(await get(HTTPS, '/admin') === 403, `/admin via ${lan} (réseau) -> 403`);
    check(await get(HTTPS, '/api/admin/scene') === 403, '/api/admin/scene via le réseau -> 403');
    check(await get(HTTPS, '/admin?token=nimporte') === 403, 'même avec un jeton : refusé tant que ALLOW_REMOTE_ADMIN n’est pas activé');
    check(await get(HTTPS, '/js/shared.js') === 200 && await get(HTTPS, '/') === 200, 'les fichiers publics (client, shared.js) restent accessibles aux joueurs');
    // second serveur, accès distant explicitement ouvert
    const R_HTTP = HTTP + 1, R_HTTPS = HTTPS + 1, RDATA = mkdtempSync(path.join(tmpdir(), 'xr-test-r-'));
    const remote = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, HTTP_PORT: String(R_HTTP), HTTPS_PORT: String(R_HTTPS), DATA_DIR: RDATA, ALLOW_REMOTE_ADMIN: '1', ADMIN_TOKEN: 'secret-de-test-assez-long' } });
    for (let i = 0; i < 60 && (await get(R_HTTPS, '/') !== 200); i++) await sleep(250);
    check(await get(R_HTTPS, '/admin') === 403, 'accès distant ouvert mais SANS jeton -> 403');
    check(await get(R_HTTPS, '/admin?token=mauvais-jeton-de-meme-taille!') === 403, 'mauvais jeton -> 403');
    check(await get(R_HTTPS, '/admin?token=secret-de-test') === 403, 'jeton tronqué -> 403');
    check(await get(R_HTTPS, '/admin?token=secret-de-test-assez-long') === 200, 'bon jeton (?token=) -> 200');
    check(await get(R_HTTPS, '/api/admin/scene', { 'x-admin-token': 'secret-de-test-assez-long' }) === 200, 'bon jeton (en-tête X-Admin-Token) -> 200');
    remote.kill(); await new Promise((r) => { remote.once('exit', r); setTimeout(r, 1500); });
    try { rmSync(RDATA, { recursive: true, force: true }); } catch { /* ignoré */ }
  }

  section('3. Un joueur ne peut PAS administrer');
  P.clear();
  P.send({ t: 'a:add', obj: { kind: 'primitive', shape: 'box', p: [0, 1, 0] } });
  P.send({ t: 'a:reset' });
  await sleep(250);
  check(!P.last('objAdd') && !P.last('objectsReset'), 'messages a:* d\'un joueur ignorés');

  section('4. Ajouter, modifier, déplacer, dupliquer, supprimer (admin) -> diffusé aux joueurs');
  const A = await asAdmin();
  check(A.init?.objects?.length === 24 && A.init.maxObjects === 200, 'admin:init : 24 objets complets');
  P.clear(); A.clear();
  A.send({ t: 'a:add', obj: { kind: 'primitive', shape: 'torus', p: [1.5, 1.2, -2], s: 0.4, label: 'Mon tore', category: 'animated', anim: { spin: { on: true, speed: 90 } }, material: { type: 'physical', color: '#33ccff' } } });
  const add = await P.waitFor('objAdd');
  check(add?.obj.shape === 'torus' && add.obj.label === 'Mon tore' && add.obj.id === 'obj-24', 'le joueur reçoit objAdd (id suivant le compteur)', J(add));
  check(add?.obj.material.type === 'physical' && add.obj.material.color === '#33ccff' && add.obj.anim.spin.speed === 90, 'matériau et animation transmis');
  check(!!(await A.waitFor('objAdd')), 'l\'admin reçoit aussi objAdd');
  const id = add.obj.id;

  P.clear(); A.clear();
  A.send({ t: 'a:set', id, patch: { p: [3, 1.5, 3] } });
  const up = await P.waitFor('objUpdate');
  check(J(up?.obj.p) === '[3,1.5,3]' && up.obj.label === 'Mon tore', 'déplacement : objUpdate = objet COMPLET');
  check(!!(await A.waitFor('admin:saved', () => true, 3000)), 'l\'admin est prévenu de la sauvegarde (admin:saved)');

  section('5. Le serveur assainit TOUT (rien n\'est cru tel quel)');
  P.clear();
  A.send({ t: 'a:set', id, patch: { p: [999999, 'a', NaN], s: 100000, shape: 'dragon', label: '<b>x</b>', category: 'zzz', material: { color: 'red', opacity: 9, type: 'nimporte', metalness: -4 }, anim: { spin: { speed: 1e9 }, bob: { amp: -3 } } } });
  const clean = (await P.waitFor('objUpdate'))?.obj;
  check(clean && clean.p[0] === 300 && clean.p[1] === 1.5 && clean.s === 200, 'position bornée à ±300 m, nombre invalide ignoré, échelle ≤ 200', J(clean?.p));
  check(clean?.shape === 'torus' && clean.category === 'animated' && !/[<>]/.test(clean.label), 'forme inconnue, catégorie inconnue et HTML refusés');
  check(clean?.material.color === '#33ccff' && clean.material.opacity === 1 && clean.material.type === 'physical' && clean.material.metalness === 0, 'couleur invalide ignorée, opacité/métal bornés, type inconnu ignoré', J(clean?.material));
  check(clean?.anim.spin.speed === 720 && clean.anim.bob.amp === 0, 'vitesse de rotation et amplitude bornées', J(clean?.anim));

  section('5b. Taille, objets NON sélectionnables, zone navigable');
  A.clear(); P.clear();
  A.send({ t: 'a:set', id, patch: { p: [10, 0.6, 10], s: 150 } });
  const big = (await P.waitFor('objUpdate'))?.obj;
  check(big?.s === 150 && J(big.p) === '[10,0.6,10]', 'une échelle de 150 (taille 300 m) est acceptée');
  A.send({ t: 'a:set', id, patch: { s: 1 } });
  await P.waitFor('objUpdate', (m) => m.obj.s === 1);
  // le joueur tient l'objet ; l'admin le rend non sélectionnable -> il est LIBÉRÉ
  P.send({ t: 'select', id });
  check(!!(await P.waitFor('sel', (m) => m.id === id && m.by === P.welcome.id)), 'le joueur sélectionne l’objet');
  P.clear(); A.send({ t: 'a:set', id, patch: { selectable: false } });
  const lock = await P.waitFor('objUpdate');
  check(lock?.obj.selectable === false && lock.obj.sel === null, 'objet rendu non sélectionnable : la sélection en cours est libérée', J(lock?.obj.sel));
  P.clear(); P.send({ t: 'select', id });
  const denied = await P.waitFor('deny');
  check(denied?.reason === 'not-selectable' && !P.last('sel'), 'sélection refusée (not-selectable), même pour un client qui envoie le message à la main');
  A.send({ t: 'a:set', id, patch: { selectable: true } });
  await sleep(100);
  P.clear(); P.send({ t: 'select', id });
  check((await P.waitFor('sel', (m) => m.id === id))?.by === P.welcome.id, 'de nouveau sélectionnable : la sélection fonctionne');
  P.send({ t: 'deselect', id });
  A.clear(); A.send({ t: 'a:add', obj: { kind: 'primitive', shape: 'box', selectable: false, label: 'Décor' } });
  const decor = (await A.waitFor('objAdd'))?.obj;
  check(decor?.selectable === false, 'un objet peut être créé non sélectionnable');
  A.send({ t: 'a:remove', id: decor.id });
  // zone navigable
  P.clear(); A.send({ t: 'a:settings', settings: { floorRadius: 80 } });
  check((await P.waitFor('settings'))?.settings.floorRadius === 80, 'la zone navigable (80 m) est diffusée aux joueurs');
  P.clear(); A.send({ t: 'a:settings', settings: { floorRadius: 99999 } });
  check((await P.waitFor('settings'))?.settings.floorRadius === 300, 'rayon borné à 300 m');
  P.clear(); A.send({ t: 'a:settings', settings: { floorRadius: 1 } });
  check((await P.waitFor('settings'))?.settings.floorRadius === 6, 'rayon minimal 6 m');
  P.clear(); A.send({ t: 'a:settings', settings: { floorRadius: 'abc' } });
  check((await P.waitFor('settings'))?.settings.floorRadius === 6, 'valeur invalide ignorée (le rayon actuel est conservé)');
  A.send({ t: 'a:settings', settings: { floorRadius: 80 } });
  await sleep(150);
  const late = await asPlayer('Retardataire');
  check(late.welcome.settings?.floorRadius === 80, 'un arrivant reçoit la zone navigable dans le welcome');
  late.close();

  section('6. Shader GLSL personnalisé : validé par le serveur');
  check(validateGlsl(CUSTOM_TEMPLATE).ok, 'le gabarit proposé est valide');
  A.clear(); P.clear();
  const goodCode = 'vec4 shade(vec3 pos, vec3 normal, vec3 viewDir, vec2 uv, float time) { return vec4(uColorA, 1.0); }';
  A.send({ t: 'a:set', id, patch: { material: { type: 'shader', shader: { preset: 'custom', code: goodCode } } } });
  const sh1 = (await P.waitFor('objUpdate'))?.obj;
  check(sh1?.material.type === 'shader' && sh1.material.shader.code === goodCode, 'code valide accepté et diffusé');
  check(!A.last('admin:error'), 'aucune erreur pour le code valide');
  for (const [label, code] of [['while', 'vec4 shade(vec3 a, vec3 b, vec3 c, vec2 d, float e) { while (true) { } return vec4(1.0); }'],
    ['gl_FragColor', 'vec4 shade(vec3 a, vec3 b, vec3 c, vec2 d, float e) { gl_FragColor = vec4(1.0); return vec4(1.0); }'],
    ['boucle de 100000', 'vec4 shade(vec3 a, vec3 b, vec3 c, vec2 d, float e) { for (int i = 0; i < 100000; i++) { } return vec4(1.0); }'],
    ['#define', '#define X 1\nvec4 shade(vec3 a, vec3 b, vec3 c, vec2 d, float e) { return vec4(1.0); }'],
    ['trop long', `vec4 shade(vec3 a, vec3 b, vec3 c, vec2 d, float e) { return vec4(1.0); }\n// ${'x'.repeat(5000)}`]]) {
    A.clear(); P.clear();
    A.send({ t: 'a:set', id, patch: { material: { shader: { code } } } });
    const err = await A.waitFor('admin:error');
    const echo = (await P.waitFor('objUpdate'))?.obj;
    check(!!err && /GLSL refusé/.test(err.msg) && echo?.material.shader.code === goodCode, `GLSL « ${label} » refusé : le dernier code valide est conservé`, J(err));
  }

  section('7. Dupliquer, supprimer');
  P.clear();
  A.send({ t: 'a:duplicate', id });
  const dup = await P.waitFor('objAdd');
  check(dup?.obj.label === `${clean.label} (copie)` && dup.obj.id !== id && dup.obj.shape === 'torus' && dup.obj.material.type === 'shader' && dup.obj.selectable === true, 'duplication : copie complète (forme, matériau, animation), nouvel id', J(dup?.obj.label));
  P.clear();
  A.send({ t: 'a:remove', id: dup.obj.id });
  check((await P.waitFor('objRemove'))?.id === dup.obj.id, 'suppression diffusée');
  A.clear(); A.send({ t: 'a:remove', id: 'obj-9999' });
  check(!!(await A.waitFor('admin:error')), 'supprimer un objet inconnu -> erreur claire');

  section('8. Import de modèles .glb');
  const glb = buildGlb({ animated: true });
  const up1 = await upload(glb, 'cube-anime.glb');
  const upj = await up1.json();
  check(up1.status === 200 && /^m-[a-f0-9]{8}$/.test(upj.model?.id) && upj.model.animations[0] === 'Spin', 'un vrai .glb est accepté (id aléatoire, clip détecté)', J(upj));
  const modelId = upj.model.id;
  check(!!(await A.waitFor('admin:models', (m) => m.models.some((x) => x.id === modelId))), 'la bibliothèque est mise à jour chez l\'admin');
  const served = await fetch(`${BASE}/models/${modelId}.glb`);
  check(served.status === 200 && served.headers.get('content-type') === 'model/gltf-binary' && Buffer.from(await served.arrayBuffer()).equals(glb), 'le modèle est servi à tous les clients (octets identiques)');
  check((await fetch(`${BASE}/models/m-00000000.glb`)).status === 404, 'modèle inconnu -> 404');
  const trav = (await fetch(`${BASE}/models/..%2f..%2fpackage.json`)).status;
  check(trav === 403 || trav === 404, `tentative de traversée de dossier refusée (${trav})`);
  // le message d'erreur dit CE QUE EST le fichier (aide à comprendre l'erreur la plus courante)
  for (const [label, buf, expected] of [
    ['un .gltf (JSON)', Buffer.from('{ "asset": { "version": "2.0" }, "scenes": [] }'), /\.gltf/],
    ['une archive ZIP', Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(64)]), /ZIP/],
    ['une page web', Buffer.from('<!DOCTYPE html><html><body>Download</body></html>'), /page web/],
    ['un .obj', Buffer.from('# export\nv 0 0 0\nv 1 0 0\n'), /\.obj/],
  ]) {
    const r = await upload(buf, 'x.glb'); const j = await r.json();
    check(r.status === 400 && expected.test(j.error), `message explicite pour ${label}`, j.error);
  }
  const rejects = [
    ['du texte', Buffer.from('ceci n\'est pas un fichier glb du tout, juste du texte, ok ?')],
    ['glb tronqué', glb.subarray(0, glb.length - 20)],
    ['glb avec ressource externe', buildGlb({ externalUri: 'http://evil.example/x.bin' })],
    ['trop gros (30 Mo)', Buffer.alloc(30 * 1024 * 1024, 1)],
  ];
  for (const [label, buf] of rejects) {
    let status; try { status = (await upload(buf)).status; } catch { status = 'connexion coupée'; }
    check(status !== 200, `refusé : ${label} (${status})`);
  }
  P.clear(); A.clear();
  A.send({ t: 'a:add', obj: { kind: 'model', model: modelId, label: 'cube-anime', p: [0, 1.2, 0], s: 0.5, material: { type: 'original' } } });
  const mAdd = (await P.waitFor('objAdd'))?.obj;
  check(mAdd?.kind === 'model' && mAdd.model === modelId && mAdd.material.type === 'original', 'objet de type modèle ajouté (matériaux d\'origine)', J(mAdd));
  A.clear(); A.send({ t: 'a:add', obj: { kind: 'model', model: 'm-deadbeef' } });
  check(!!(await A.waitFor('admin:error')), 'objet avec un modèle inconnu refusé');
  A.clear(); A.send({ t: 'a:modelDelete', id: modelId });
  check(/utilisé/.test((await A.waitFor('admin:error'))?.msg ?? ''), 'impossible de supprimer un modèle utilisé');

  section('9. La sélection par les joueurs fonctionne sur les nouveaux objets');
  P.clear(); P.send({ t: 'select', id: mAdd.id });
  check((await P.waitFor('sel', (m) => m.id === mAdd.id))?.by === P.welcome.id, 'sélection d\'un modèle');
  P.send({ t: 'deselect', id: mAdd.id });
  await sleep(100);

  section('10. Export / import de scène');
  const exp = await (await api('/api/admin/scene')).json();
const N = exp.objects.length;   // 24 d'origine + le tore + le modèle
  check(exp.format === 'xr-multi-scene' && N === 26 && exp.models.length === 1 && exp.models[0].data.length > 100, 'export : objets + modèle embarqué en base64', `${N} objets, ${exp.models.length} modèle(s)`);
  check(!exp.objects.some((o) => 'sel' in o), 'l\'export ne contient pas l\'état de sélection');
  P.clear(); A.clear();
  const bad1 = await api('/api/admin/scene', { method: 'POST', body: 'pas du json' });
  const bad2 = await api('/api/admin/scene', { method: 'POST', body: J({ format: 'autre', objects: [] }) });
  check(bad1.status === 400 && bad2.status === 400, 'JSON illisible / mauvais format -> 400');
  const tiny = { format: 'xr-multi-scene', version: 1, objects: [{ kind: 'primitive', shape: 'cone', label: 'Importé', p: [2, 1, 2], s: 0.3, category: 'static', material: { type: 'toon', color: '#ff0000' } }, { shape: 'box', p: [9999, 9999, 9999], label: '<i>x</i>' }], models: [] };
  const merge = await (await api('/api/admin/scene?mode=merge', { method: 'POST', body: J(tiny) })).json();
  const reset1 = await P.waitFor('objectsReset');
  check(merge.ok && reset1?.objects.length === N + 2 && reset1.objects.some((o) => o.label === 'Importé'), 'import « fusionner » : objets ajoutés (assainis), joueurs prévenus');
  P.clear();
  const rep = await (await api('/api/admin/scene?mode=replace', { method: 'POST', body: J(exp) })).json();
  const reset2 = await P.waitFor('objectsReset');
  check(rep.ok && rep.objects === N && reset2?.objects.some((o) => o.kind === 'model'), 'import « remplacer » : la scène exportée est restaurée (modèle remappé)', J(rep));
  check(J(reset2?.objects.map((o) => o.id)) === J(exp.objects.map((o) => o.id)), 'les identifiants des objets sont conservés (export puis import = même scène)');
  const newModel = reset2?.objects.find((o) => o.kind === 'model')?.model;
  check(!!newModel && (await fetch(`${BASE}/models/${newModel}.glb`)).status === 200, 'le modèle embarqué a été ré-enregistré et est servi');

  section('11. Persistance : la scène survit au redémarrage');
  A.send({ t: 'a:set', id: 'obj-0', patch: { label: 'Survivant', material: { type: 'toon', color: '#123456' } } });
  await sleep(1400);                                   // sauvegarde différée de 0,8 s
  check(existsSync(path.join(DATA, 'world.json')) && existsSync(path.join(DATA, 'models.json')), 'data/world.json et data/models.json écrits');
  P.close(); A.close();
  await stopServer();
  await startServer();
  const P2 = await asPlayer('Bob');
  const surv = P2.welcome.objects.find((o) => o.id === 'obj-0');
  check(P2.welcome.objects.length === N, `${N} objets après redémarrage`, String(P2.welcome.objects.length));
  check(surv?.label === 'Survivant' && surv.material.type === 'toon' && surv.material.color === '#123456', 'modifications conservées');
  check(P2.welcome.objects.some((o) => o.kind === 'model') && (await fetch(`${BASE}/models/${newModel}.glb`)).status === 200, 'modèle conservé et toujours servi');
  check(P2.welcome.objects.every((o) => o.sel === null), 'aucune sélection n\'est conservée (état de session)');
  check(P2.welcome.settings?.floorRadius === 80, 'la zone navigable (80 m) est conservée au redémarrage');

  section('12. Réinitialisation');
  const A2 = await asAdmin();
  P2.clear(); A2.send({ t: 'a:reset' });
  const r = await P2.waitFor('objectsReset');
  check(r?.objects.length === 24 && r.objects[0].label === 'Objet 1', 'retour aux 24 objets d\'origine');
  A2.send({ t: 'a:add', obj: { kind: 'primitive', shape: 'box' } });
  const after = await P2.waitFor('objAdd');
  check(Number(after?.obj.id.split('-')[1]) >= N, 'les ids ne sont JAMAIS réutilisés, même après réinitialisation', after?.obj.id);
  P2.close(); A2.close();
} catch (e) {
  failures++; console.error('\n ERREUR DU TEST :', e);
} finally {
  await stopServer();
  try { rmSync(DATA, { recursive: true, force: true }); } catch { /* ignoré */ }
}

console.log(failures ? `\n${failures} échec(s) sur ${total} vérifications` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
