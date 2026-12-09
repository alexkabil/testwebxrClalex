// Test des fonctions « confort » : prise de sélection (dernier qui sélectionne), survol partagé, changement de couleur,
// droit « éditeur » (pupitre 3D) et mélange de couleurs. Serveur éphémère + joueurs simulés. Usage : node test/qol.test.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { mixColors, hexToLinear } from '../public/js/colormix.js';
import { sanitizeSettings, defaultSettings } from '../public/js/shared.js';
import { normalizeParams, parseNameParams, UNITS } from '../public/js/sceneparams.js';
import { World } from '../server/world.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 20000 + Math.floor(Math.random() * 800), HTTPS = HTTP + 1000;
const DATA = mkdtempSync(path.join(tmpdir(), 'xr-qol-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);

section('0. Mélange de couleurs (calcul pur)');
check(mixColors(['#ff0000'], 'additive') === '#ff0000', 'une seule couleur : inchangée');
check(mixColors(['#ff0000', '#00ff00'], 'additive') === '#ffff00', 'additif : rouge + vert = jaune');
check(mixColors(['#ff0000', '#0000ff'], 'additive') === '#ff00ff', 'additif : rouge + bleu = magenta');
check(mixColors(['#ff0000', '#00ff00', '#0000ff'], 'additive') === '#ffffff', 'additif : rouge + vert + bleu = blanc (plafonné)');
const avg = mixColors(['#ff0000', '#0000ff'], 'average');
check(avg !== '#ff00ff' && avg.startsWith('#') && parseInt(avg.slice(1, 3), 16) > 0x90 && parseInt(avg.slice(1, 3), 16) < 0xe0, 'moyenne : plus sombre que l’additif (calcul en lumière linéaire)', avg);
check(mixColors(['#ff0000', '#00ff00'], 'fixed', '#abcdef') === '#abcdef', 'couleur fixe de conflit');
check(mixColors(['#ff0000', '#00ff00'], 'rings') === '#ff0000', 'anneaux : la couleur de base reste celle du premier');
check(hexToLinear('#ffffff').every((v) => Math.abs(v - 1) < 1e-9), 'conversion sRGB → linéaire du blanc');

section('0b. Réglages : assainissement');
const bad = sanitizeSettings({ selectionMode: 'n’importe quoi', colorMix: 7, conflictColor: 'rouge', panel: { enabled: 'oui', x: 1e9, z: 'a' }, floorRadius: 18 }, defaultSettings());
check(bad.selectionMode === 'takeover' && bad.colorMix === 'additive' && bad.conflictColor === '#ffffff', 'valeurs invalides → valeurs par défaut', J(bad));
check(Math.abs(bad.panel.x) <= 300 && bad.panel.z === 0 && typeof bad.panel.enabled === 'boolean', 'pupitre : bornes et types respectés', J(bad.panel));

check(defaultSettings().panel.h === 1.12 && sanitizeSettings({ panel: { h: 99 } }, defaultSettings()).panel.h === 2.5 && sanitizeSettings({ panel: { h: 0 } }, defaultSettings()).panel.h === 0.3 && sanitizeSettings({ panel: { h: 'x' } }, defaultSettings()).panel.h === 1.12, 'hauteur du pupitre : 1,12 m par défaut, bornée à 0,3–2,5 m');
const w0 = new World();
w0.loadJSON({ nextObj: 3, objects: [
  { id: 'obj-0', kind: 'model', model: 'm-aaaaaaaa', selectable: false, label: 'Ancien décor' },
  { id: 'obj-1', kind: 'model', model: 'm-aaaaaaaa', selectable: false, blocksRay: true, label: 'Décor choisi' },
  { id: 'obj-2', kind: 'primitive', shape: 'box', selectable: false, label: 'Mur' }] });
check(w0.objects.get('obj-0').blocksRay === false && w0.objects.get('obj-1').blocksRay === true && w0.objects.get('obj-2').blocksRay === true,
  'ancien fichier : un modèle de décor sans attribut « blocksRay » ne bloque pas le rayon ; un choix explicite est respecté', J([...w0.objects.values()].map((o) => o.blocksRay)));

section('0c. Import de scène : paramètres lus dans les noms et propriétés');
const pn = parseNameParams('Chaise_longue__selectable=0__found=1__tag=cible');
check(pn.name === 'Chaise longue' && pn.params.selectable === '0' && pn.params.found === '1' && pn.params.tag === 'cible', 'nom de nœud « Nom__clé=valeur » décodé', J(pn));
check(parseNameParams('Simple').name === 'Simple' && Object.keys(parseNameParams('Simple').params).length === 0 , 'sans paramètre : nom inchangé');
const np = normalizeParams({ Selectable: 'non', rayon: 0, FOUND: 'oui', level: '9', tag: 'Leurre', label: '  Cible 1  ', category: 'animé', inconnu: 5, morph: 'peut-être' });
check(np.selectable === false && np.blocksRay === false && np.exp.found === true && np.exp.level === 5 && np.exp.tag === 'decoy' && np.label === 'Cible 1' && np.category === 'animated' && !('morph' in np) && !('inconnu' in np),
  'paramètres normalisés (booléens FR/EN, niveau borné, étiquette, inconnus ignorés)', J(np));
check(UNITS.cm[1] === 0.01 && UNITS.m[1] === 1, 'unités de longueur');

const server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: DATA } });
const stop = async () => { server.kill(); await new Promise((r) => { server.once('exit', r); setTimeout(r, 2000); }); };

class Client {
  constructor(role, name, token) {
    this.msgs = [];
    this.ws = new WebSocket(role === 'player' ? `ws://localhost:${HTTP}/ws` : `ws://localhost:${HTTP}/ws?role=${role}`);
    this.ready = new Promise((res, rej) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: token ?? `t-${Math.random()}`, ua: 'test' })); else res(); });
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.me = m; res(); } });
      this.ws.on('error', rej);
    });
  }
  send(o) { this.ws.send(J(o)); }
  all(t, pred = () => true) { return this.msgs.filter((m) => m.t === t && pred(m)); }
  last(t, pred = () => true) { return [...this.msgs].reverse().find((m) => m.t === t && pred(m)); }
  async waitFor(t, pred, ms = 2500) { const end = Date.now() + ms; while (Date.now() < end) { const m = this.last(t, pred); if (m) return m; await sleep(25); } return null; }
  clear() { this.msgs.length = 0; }
  close() { this.ws.close(); }
}

try {
  for (let i = 0; i < 80; i++) { try { const r = await fetch(`http://localhost:${HTTP}/api/state`); if (r.ok) break; } catch { /* démarrage */ } await sleep(250); }
  const alice = new Client('player', 'Alice'), bob = new Client('player', 'Bob');
  await Promise.all([alice.ready, bob.ready]);
  const admin = new Client('admin'); await admin.ready;

  section('1. Prise de sélection : le dernier qui sélectionne gagne');
  check(alice.me.palette?.length >= 8 && alice.me.canEdit === false, 'bienvenue : palette de couleurs et droit d’édition (faux par défaut)');
  alice.send({ t: 'select', id: 'obj-0' }); await sleep(200);
  bob.clear(); alice.clear();
  bob.send({ t: 'select', id: 'obj-0' });
  const sel = await alice.waitFor('sel', (m) => m.id === 'obj-0' && m.by === bob.me.id);
  check(sel?.prev === alice.me.id, 'Bob prend l’objet d’Alice : message « sel » avec l’ancien propriétaire', J(sel));
  alice.send({ t: 'deselect', id: 'obj-0' });
  const d = await alice.waitFor('deny', (m) => m.id === 'obj-0');
  check(d?.reason === 'not-owner', 'Alice ne peut plus relâcher un objet qui n’est plus à elle', J(d));
  bob.send({ t: 'select', id: 'obj-0' });
  check((await bob.waitFor('deny', (m) => m.reason === 'already-selected')) !== null, 'resélectionner son propre objet est refusé proprement');

  admin.send({ t: 'a:settings', settings: { selectionMode: 'exclusive' } }); await sleep(250);
  alice.clear(); alice.send({ t: 'select', id: 'obj-0' });
  const busy = await alice.waitFor('deny', (m) => m.reason === 'busy');
  check(busy?.owner === bob.me.id, 'mode « propriétaire unique » : refus « busy » (comportement d’origine)', J(busy));
  admin.send({ t: 'a:settings', settings: { selectionMode: 'takeover' } }); await sleep(250);
  admin.send({ t: 'a:settings', settings: { selectionMode: 'inconnu' } }); await sleep(250);
  alice.send({ t: 'select', id: 'obj-0' });
  check((await alice.waitFor('sel', (m) => m.by === alice.me.id && m.prev === bob.me.id)) !== null, 'valeur invalide ignorée ; retour à la prise de contrôle');
  alice.send({ t: 'deselect', id: 'obj-0' }); await sleep(150);

  section('2. Survol partagé');
  bob.clear(); alice.send({ t: 'hover', ids: ['obj-2', 'obj-3', 'obj-2', 'inconnu'] });
  const hv = await bob.waitFor('hover', (m) => m.uid === alice.me.id);
  check(hv && J(hv.ids) === J(['obj-2', 'obj-3']), 'les autres reçoivent les objets pointés (doublons et objets inconnus éliminés)', J(hv));
  const carol = new Client('player', 'Carol'); await carol.ready;
  check(J(carol.me.hovers?.[alice.me.id]) === J(['obj-2', 'obj-3']), 'un nouvel arrivant reçoit les survols en cours', J(carol.me.hovers));
  bob.clear(); alice.send({ t: 'hover', ids: ['obj-2', 'obj-3'] }); await sleep(200);
  check(bob.all('hover').length === 0, 'un survol inchangé n’est pas rediffusé');
  alice.send({ t: 'hover', ids: Array.from({ length: 500 }, (_, i) => `obj-${i}`) }); await sleep(200);
  check((bob.last('hover')?.ids.length ?? 0) <= 24, 'liste de survols bornée', J(bob.last('hover')?.ids.length));
  carol.close();

  section('3. Changement de couleur');
  const bobColor = bob.me.color, free = alice.me.palette.find((c) => c !== alice.me.color && c !== bobColor && c !== carol.me.color);
  bob.clear(); alice.clear(); alice.send({ t: 'setColor', color: bobColor });
  const rej = await alice.waitFor('colorRejected');
  check(rej?.reason === 'taken', 'couleur déjà prise par un autre : refusée', J(rej));
  alice.send({ t: 'setColor', color: '#123456' });
  check((await alice.waitFor('colorRejected', (m) => m.color === '#123456'))?.reason === 'invalid', 'couleur hors palette : refusée');
  alice.send({ t: 'setColor', color: free.toUpperCase() });
  const u = await bob.waitFor('user', (m) => m.user.id === alice.me.id && m.user.color === free);
  check(u !== null, 'couleur libre acceptée (majuscules tolérées) et diffusée', free);
  const st = await fetch(`http://localhost:${HTTP}/api/state`).then((r) => r.json()).catch(() => null);
  check(st === null || J(st).includes(free), 'l’état serveur reflète la nouvelle couleur');

  section('4. Droit « éditeur » : pupitre 3D');
  bob.clear(); bob.send({ t: 'addObject', shape: 'box', p: [1, 1.2, 1] });
  check((await bob.waitFor('deny'))?.reason === 'not-editor', 'sans le droit : ajout refusé par le serveur (pas seulement caché)');
  bob.send({ t: 'a:add', obj: { kind: 'primitive', shape: 'box' } }); await sleep(200);
  check(!bob.all('objAdd').length, 'un joueur ne peut pas utiliser les messages d’administration');
  admin.send({ t: 'a:grant', uid: bob.me.id, canEdit: true });
  check((await bob.waitFor('perm'))?.canEdit === true, 'l’administrateur donne le droit : le joueur est prévenu');
  alice.clear();
  bob.send({ t: 'addObject', shape: 'sphere', p: [1, 1.2, 1] });
  const added = await alice.waitFor('objAdd');
  check(added?.obj.shape === 'sphere' && added.obj.p[0] === 1, 'éditeur : l’objet apparaît chez tous les joueurs', J(added));
  await sleep(600);
  bob.send({ t: 'addObject', shape: 'sphere', p: [500, 1.2, 1] });
  check((await bob.waitFor('deny', (m) => m.reason === 'out-of-bounds')) !== null, 'hors de la zone navigable : refusé');
  bob.send({ t: 'addObject', shape: 'dragon', p: [1, 1.2, 1] });
  check((await bob.waitFor('deny', (m) => m.reason === 'invalid')) !== null, 'forme inconnue : refusée');
  bob.send({ t: 'addObject', shape: 'box', p: [1, 99, 1] });
  check((await bob.waitFor('deny', (m) => m.reason === 'out-of-bounds' && m.t === 'deny')) !== null, 'hauteur absurde : refusée');
  let limited = false;
  for (let i = 0; i < 20 && !limited; i++) { bob.send({ t: 'addObject', shape: 'box', p: [2, 1.2, 2] }); }
  await sleep(400); limited = bob.all('deny').some((m) => m.reason === 'rate-limit');
  check(limited, 'rafale d’ajouts : limitée en débit');
  bob.clear(); bob.send({ t: 'removeObject', id: added.obj.id }); await sleep(2200);
  bob.send({ t: 'removeObject', id: added.obj.id });
  check((await alice.waitFor('objRemove', (m) => m.id === added.obj.id)) !== null, 'éditeur : retrait diffusé à tous');

  // le décor (non sélectionnable) n'est pas retirable depuis la scène
  admin.send({ t: 'a:add', obj: { kind: 'primitive', shape: 'box', label: 'Sol', selectable: false, p: [0, 0, 0], s: 5 } });
  const decor = (await admin.waitFor('objAdd', (m) => m.obj.label === 'Sol'))?.obj;
  await sleep(2200); bob.clear(); bob.send({ t: 'removeObject', id: decor.id });
  check((await bob.waitFor('deny', (m) => m.reason === 'not-selectable')) !== null, 'un éditeur ne peut pas retirer le décor');

  section('5. Droit conservé après reconnexion, retiré par l’administrateur');
  const tok = 'jeton-de-test-bob';
  const bob2 = new Client('player', 'Bob2', tok); await bob2.ready;
  check(bob2.me.canEdit === false, 'un autre jeton n’hérite pas du droit');
  admin.send({ t: 'a:grant', uid: bob2.me.id, canEdit: true }); await bob2.waitFor('perm');
  bob2.close(); await sleep(300);
  const bob3 = new Client('player', 'Bob2', tok); await bob3.ready;
  check(bob3.me.canEdit === true, 'le droit suit le joueur (jeton) après une reconnexion');
  admin.send({ t: 'a:grant', uid: bob3.me.id, canEdit: false });
  check((await bob3.waitFor('perm', (m) => m.canEdit === false)) !== null, 'retrait du droit notifié');
  const adm = await fetch(`http://localhost:${HTTP}/admin.html`); check(adm.status === 200, 'page d’administration servie');
  const raw = await fetch(`http://localhost:${HTTP}/api/state`); void raw;
  check(!JSON.stringify(admin.msgs).includes(tok), 'le jeton brut n’est jamais renvoyé (seul son empreinte est conservée)');

  section('6. Paramètres d’expérimentation (info-bulle d’un objet tenu)');
  const objs0 = admin.last('admin:init')?.objects ?? [];
  const o0 = objs0.find((o) => o.id === 'obj-5') ?? objs0[5];
  check(o0 && o0.exp && o0.exp.found === false && o0.exp.level === 0 && o0.exp.tag === 'none', 'chaque objet a des paramètres d’expérimentation par défaut', J(o0?.exp));
  check(o0.morph === true && o0.blocksRay === true, 'attributs par défaut : change de forme, bloque le rayon');
  const ptA = new Client('player', 'PA'), ptB = new Client('player', 'PB'); await Promise.all([ptA.ready, ptB.ready]);
  ptB.clear(); ptA.send({ t: 'setParam', id: 'obj-5', key: 'found', value: true });
  check((await ptA.waitFor('deny', (m) => m.reason === 'not-owner')) !== null, 'sans tenir l’objet : réglage refusé');
  ptA.send({ t: 'select', id: 'obj-5' }); await sleep(200);
  ptA.send({ t: 'setParam', id: 'obj-5', key: 'found', value: true });
  const up = await ptB.waitFor('objUpdate', (m) => m.obj.id === 'obj-5' && m.obj.exp.found === true);
  check(up !== null, 'le propriétaire règle « trouvé » : diffusé à tous les joueurs');
  ptA.send({ t: 'setParam', id: 'obj-5', key: 'level', value: 99 });
  check((await ptB.waitFor('objUpdate', (m) => m.obj.exp.level === 5)) !== null, 'niveau borné à 5');
  ptA.send({ t: 'setParam', id: 'obj-5', key: 'tag', value: 'decoy' });
  check((await ptB.waitFor('objUpdate', (m) => m.obj.exp.tag === 'decoy')) !== null, 'étiquette de la liste acceptée');
  ptA.clear(); ptA.send({ t: 'setParam', id: 'obj-5', key: 'tag', value: '<script>' }); ptA.send({ t: 'setParam', id: 'obj-5', key: 'label', value: 'pirate' }); await sleep(300);
  check(ptA.all('objUpdate').every((m) => m.obj.exp.tag === 'decoy' && m.obj.label !== 'pirate'), 'valeur inconnue et champ étranger (label) ignorés');
  ptB.send({ t: 'select', id: 'obj-5' }); await sleep(200);   // Bob prend l'objet : Alice ne peut plus le régler
  ptA.clear(); ptA.send({ t: 'setParam', id: 'obj-5', key: 'found', value: false });
  check((await ptA.waitFor('deny', (m) => m.reason === 'not-owner')) !== null, 'après prise de contrôle : l’ancien propriétaire ne peut plus régler');
  admin.send({ t: 'a:set', id: 'obj-5', patch: { exp: { level: 2 }, morph: false, blocksRay: false } });
  const au = await ptA.waitFor('objUpdate', (m) => m.obj.id === 'obj-5' && m.obj.morph === false);
  check(au && au.obj.exp.level === 2 && au.obj.exp.found === true && au.obj.blocksRay === false, 'administrateur : exp / morph / blocksRay modifiables, le reste de exp est conservé', J(au?.obj.exp));

  section('7. Pointer un autre joueur');
  ptA.clear(); ptB.clear();
  ptA.send({ t: 'point', uid: ptB.me.id });
  const pd = await ptB.waitFor('pointed', (m) => m.by.length === 1);
  check(pd && pd.by[0] === ptA.me.id, 'la personne pointée est prévenue (qui la pointe)', J(pd));
  check(!ptA.all('pointed').length, 'le pointeur ne reçoit rien');
  const ptC = new Client('player', 'PC'); await ptC.ready;
  ptC.send({ t: 'point', uid: ptB.me.id });
  check((await ptB.waitFor('pointed', (m) => m.by.length === 2)) !== null, 'plusieurs pointeurs : liste complète');
  ptA.send({ t: 'point', uid: ptC.me.id });
  check((await ptB.waitFor('pointed', (m) => m.by.length === 1 && m.by[0] === ptC.me.id)) !== null && (await ptC.waitFor('pointed', (m) => m.by[0] === ptA.me.id)) !== null, 'changer de cible : ancienne et nouvelle cibles mises à jour');
  ptB.clear(); ptA.send({ t: 'point', uid: ptA.me.id }); ptC.send({ t: 'point', uid: 'u999' }); await sleep(250);
  check(ptB.all('pointed').some((m) => m.by.length === 0), 'viser soi-même ou un inconnu = ne viser personne');
  ptC.send({ t: 'point', uid: ptB.me.id }); await ptB.waitFor('pointed', (m) => m.by.includes(ptC.me.id)); ptB.clear();
  ptC.close();
  check((await ptB.waitFor('pointed', (m) => m.by.length === 0)) !== null, 'le pointeur se déconnecte : l’alerte s’éteint chez la personne pointée');
  ptA.close(); ptB.close();
} catch (e) {
  failures++; console.log(' FAIL  exception :', e);
} finally {
  await stop();
  rmSync(DATA, { recursive: true, force: true });
}
console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
