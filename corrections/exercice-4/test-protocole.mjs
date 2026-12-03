// Test de protocole de l'exercice 4 (ajout / retrait d'objets).
// Usage : node test-protocole.mjs [ws://localhost:8080/ws]
import { WebSocket } from 'ws';

const URL = process.argv[2] || 'ws://localhost:8080/ws';
let failures = 0;
const check = (ok, label, extra = '') => { console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : ' ' + extra}`); if (!ok) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(name) {
    this.name = name; this.msgs = []; this.me = null;
    this.ws = new WebSocket(URL);
    this.ready = new Promise((res) => {
      this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'hello', name, device: 'desktop', token: `t-${name}-${Math.random()}`, ua: 'test' })));
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.me = m; res(); } });
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  last(t) { return [...this.msgs].reverse().find((m) => m.t === t); }
  all(t) { return this.msgs.filter((m) => m.t === t); }
  clear() { this.msgs.length = 0; }
  close() { this.ws.close(); }
}

const A = new Client('Alice'), B = new Client('Bob');
await Promise.all([A.ready, B.ready]);
const n0 = A.me.objects.length, MAX = A.me.maxObjects;
console.log(`objets au départ : ${n0}, limite : ${MAX}`);
if (n0 !== 24 || A.me.objects.some((o) => Number(o.id.split('-')[1]) >= 24)) {
  console.error('\n⚠  Ce test suppose un monde NEUF (24 objets d\'origine, compteur d\'ids à 24).\n   Redémarrez le serveur (Ctrl+C puis npm start) avant de le relancer.');
  process.exit(2);
}
check(MAX === 60, 'welcome annonce la limite (maxObjects = 60)');

console.log('\n1. Alice ajoute une sphère');
A.clear(); B.clear();
A.send({ t: 'addObject', shape: 'sphere', p: [1.5, 1.2, -2] }); await sleep(150);
const addA = A.last('objAdd'), addB = B.last('objAdd');
check(addA?.obj.shape === 'sphere' && addA.obj.id === `obj-${n0}`, 'Alice reçoit objAdd (id = compteur monotone)', JSON.stringify(addA));
check(addB?.obj.id === addA?.obj.id, 'Bob reçoit le même objet');
check(addB?.obj.sel === null && Array.isArray(addB?.obj.p), 'objet libre, position transmise');
const newId = addA.obj.id;

console.log('\n2. Arrivée tardive : Carol voit l\'objet ajouté dans son welcome');
const C = new Client('Carol'); await C.ready;
check(C.me.objects.some((o) => o.id === newId), 'welcome.objects contient l\'objet ajouté');
check(C.me.objects.length === n0 + 1, `${n0 + 1} objets`);

console.log('\n3. Validation : tout est refusé proprement (jamais de crash, jamais de diffusion)');
const bad = [
  ['forme inconnue', { shape: 'dragon', p: [0, 1, 0] }, 'invalid'],
  ['position non numérique', { shape: 'box', p: ['a', 1, 0] }, 'invalid'],
  ['position NaN/absente', { shape: 'box' }, 'invalid'],
  ['nombre absurde (> 100)', { shape: 'box', p: [500, 1, 0] }, 'invalid'],
  ['hors zone (rayon 50 m)', { shape: 'box', p: [50, 1, 0] }, 'out-of-bounds'],
  ['hors zone (juste au-delà de 17 m)', { shape: 'box', p: [17.5, 1, 0] }, 'out-of-bounds'],
  ['trop haut', { shape: 'box', p: [0, 9, 0] }, 'out-of-bounds'],
  ['sous le sol', { shape: 'box', p: [0, -2, 0] }, 'out-of-bounds'],
];
for (const [label, payload, reason] of bad) {
  B.clear(); A.clear(); B.send({ t: 'addObject', ...payload }); await sleep(120);
  check(B.last('deny')?.reason === reason && !A.last('objAdd') && !B.last('objAdd'), `${label} -> deny ${reason}`, JSON.stringify(B.last('deny')));
  await sleep(450);   // laisse le seau à jetons se remplir (2 jetons/s) pour tester la validation, pas le débit
}

console.log('\n4. Retrait');
A.clear(); B.clear();
B.send({ t: 'removeObject', id: newId }); await sleep(150);   // personne ne le tient : n'importe qui peut le retirer
check(A.last('objRemove')?.id === newId && B.last('objRemove')?.id === newId, 'objRemove diffusé à tous');
const D = new Client('Dave'); await D.ready;
check(!D.me.objects.some((o) => o.id === newId), 'un nouvel arrivant ne voit plus l\'objet');
D.close();
B.clear(); B.send({ t: 'removeObject', id: newId }); await sleep(120);
check(B.last('deny')?.reason === 'unknown-object', 'retirer deux fois -> deny unknown-object');
B.clear(); B.send({ t: 'removeObject', id: 'obj-999' }); await sleep(120);
check(B.last('deny')?.reason === 'unknown-object', 'id inexistant -> deny unknown-object');
await sleep(500);

console.log('\n5. Les ids ne sont JAMAIS réutilisés');
A.clear(); A.send({ t: 'addObject', shape: 'cone', p: [0, 1, 1] }); await sleep(150);
const id2 = A.last('objAdd')?.obj.id;
check(id2 === `obj-${n0 + 1}` && id2 !== newId, `nouvel id ${id2} ≠ ancien ${newId}`);

console.log('\n6. Un objet tenu par un autre ne peut pas être retiré ; par soi-même, si');
A.send({ t: 'select', id: id2 }); await sleep(120);
B.clear(); B.send({ t: 'removeObject', id: id2 }); await sleep(120);
check(B.last('deny')?.reason === 'busy' && !!B.last('deny')?.owner, 'Bob ne peut pas retirer l\'objet tenu par Alice (busy)', JSON.stringify(B.last('deny')));
A.clear(); B.clear(); A.send({ t: 'removeObject', id: id2 }); await sleep(150);
check(!!A.last('objRemove') && !!B.last('objRemove'), 'Alice retire ce qu\'elle tient');

console.log('\n7. Course : Alice sélectionne un objet pendant que Bob le retire (aucune erreur, un seul résultat cohérent)');
await sleep(600);
A.clear(); B.clear(); A.send({ t: 'addObject', shape: 'box', p: [2, 1, 2] }); await sleep(150);
const id3 = A.last('objAdd').obj.id;
A.clear(); B.clear();
A.send({ t: 'select', id: id3 }); B.send({ t: 'removeObject', id: id3 });
await sleep(250);
const removed = !!A.last('objRemove');
const selected = !!A.last('sel');
check(removed !== undefined, 'le serveur n\'a pas planté');
const state = await (await fetch(URL.replace(/^ws/, 'http').replace(/\/ws$/, '/api/state'))).json();
const existsOnServer = state.objects.some((o) => o.id === id3);
check(removed ? !existsOnServer : existsOnServer, `état cohérent (retiré=${removed}, sélection=${selected}, existe=${existsOnServer})`);

console.log('\n8. Limite et débit');
await sleep(4500);   // seau plein (8 jetons)
let ok = 0, denied = [];
A.clear(); B.clear();
for (let i = 0; i < 12; i++) A.send({ t: 'addObject', shape: 'box', p: [(i % 5) - 2, 1, -3 - (i % 3)] });
await sleep(400);
ok = A.all('objAdd').length; denied = A.all('deny').map((d) => d.reason);
check(ok <= 9 && denied.includes('rate-limit'), `rafale de 12 : ${ok} acceptés, ${denied.length} refusés (rate-limit)`, JSON.stringify(denied));
// remplir jusqu'à la limite en respectant le débit
let guard = 0;
while (true) {
  const s = await (await fetch(URL.replace(/^ws/, 'http').replace(/\/ws$/, '/api/state'))).json();
  if (s.objects.length >= MAX || guard++ > 80) break;
  A.clear(); A.send({ t: 'addObject', shape: 'octa', p: [(guard % 7) - 3, 1.5, 4] });
  await sleep(520);
}
const full = await (await fetch(URL.replace(/^ws/, 'http').replace(/\/ws$/, '/api/state'))).json();
check(full.objects.length === MAX, `la limite est atteinte exactement (${full.objects.length}/${MAX})`);
A.clear(); await sleep(600); A.send({ t: 'addObject', shape: 'box', p: [0, 1, 5] }); await sleep(150);
check(A.last('deny')?.reason === 'too-many' && !A.last('objAdd'), '61e objet -> deny too-many');

console.log('\n9. Nettoyage : tout retirer (hors objets d\'origine)');
const extra = full.objects.filter((o) => Number(o.id.split('-')[1]) >= n0).map((o) => o.id);
await sleep(4500);                                              // seau plein
for (const id of extra) { A.send({ t: 'removeObject', id }); await sleep(520); }   // 2 retraits/s maximum en continu
await sleep(300);
const end = await (await fetch(URL.replace(/^ws/, 'http').replace(/\/ws$/, '/api/state'))).json();
check(end.objects.length === n0, `retour à ${n0} objets (${end.objects.length})`);

[A, B, C].forEach((c) => c.close()); await sleep(100);
console.log(failures ? `\n${failures} échec(s)` : '\nTout est OK');
process.exit(failures ? 1 : 0);
