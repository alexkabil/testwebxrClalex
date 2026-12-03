// Test de protocole de l'exercice 3 (réglages : couleur, nom).
// Usage : node test-protocole.mjs [ws://localhost:8080/ws]
import { WebSocket } from 'ws';

const URL = process.argv[2] || 'ws://localhost:8080/ws';
let failures = 0;
const check = (ok, label, extra = '') => { console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : ' ' + extra}`); if (!ok) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(name, token = `test-${name}-${Math.random()}`) {
    this.name = name; this.token = token; this.msgs = []; this.me = null;
    this.ws = new WebSocket(URL);
    this.ready = new Promise((res) => {
      this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'hello', name, device: 'desktop', token, ua: 'test' })));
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
const pal = A.me.palette;
console.log(`Alice=${A.me.color}  Bob=${B.me.color}  palette: ${pal.length} couleurs`);
check(Array.isArray(pal) && pal.length === 12, 'welcome contient la palette (12 couleurs)');
const free = pal.filter((c) => c !== A.me.color && c !== B.me.color);

console.log('\n1. Couleur libre acceptée, diffusée à TOUS (y compris l\'émetteur)');
A.clear(); B.clear();
A.send({ t: 'setColor', color: free[0] }); await sleep(150);
const ua = A.last('user'), ub = B.last('user');
check(ua?.user.id === A.me.id && ua.user.color === free[0], 'Alice reçoit sa propre confirmation `user`', JSON.stringify(ua));
check(ub?.user.id === A.me.id && ub.user.color === free[0], 'Bob reçoit le changement d\'Alice');
check(!A.last('colorRejected'), 'aucun rejet');

console.log('\n2. Couleur déjà prise');
A.clear(); B.send({ t: 'setColor', color: free[0] }); await sleep(100);
B.clear(); B.send({ t: 'setColor', color: free[0] }); await sleep(150);
check(B.last('colorRejected')?.reason === 'taken', 'Bob demande la couleur d\'Alice -> taken', JSON.stringify(B.last('colorRejected')));

console.log('\n3. Valeurs invalides (jamais de couleur arbitraire venue du réseau)');
for (const bad of ['#123456', 'red', '<script>', '', '#FF3B30'.slice(0, 3)]) {
  B.clear(); B.send({ t: 'setColor', color: bad }); await sleep(80);
  check(B.last('colorRejected')?.reason === 'invalid', `refusée : ${JSON.stringify(bad)}`, JSON.stringify(B.last('colorRejected')));
}
B.clear(); B.send({ t: 'setColor', color: B.me.color }); await sleep(80);
check(B.last('colorRejected')?.reason === 'same', 'même couleur que la sienne -> same');
B.clear(); B.send({ t: 'setColor', color: B.me.color.toUpperCase() }); await sleep(80);
check(!B.last('colorRejected')?.reason || B.last('colorRejected').reason === 'same', 'majuscules normalisées côté serveur');

console.log('\n4. Course : deux joueurs demandent la MÊME couleur libre dans le même instant');
const C = new Client('Carol'); await C.ready;
const target = free[1];
A.clear(); C.clear(); B.clear();
B.send({ t: 'setColor', color: target }); C.send({ t: 'setColor', color: target });
await sleep(250);
const winners = [B, C].filter((c) => c.all('user').some((m) => m.user.id === c.me.id && m.user.color === target));
const losers = [B, C].filter((c) => c.last('colorRejected'));
check(winners.length === 1 && losers.length === 1, 'exactement un gagnant et un perdant', `gagnants=${winners.length} perdants=${losers.length}`);
// (qui gagne dépend de l'ordre d'arrivée sur le serveur, pas de l'ordre d'envoi : on ne vérifie que l'unicité)

console.log('\n5. Unicité globale : jamais deux joueurs avec la même couleur');
// source de vérité : l'état du serveur (monitoring local)
const serverColors = async () => (await (await fetch(URL.replace(/^ws/, 'http').replace(/\/ws$/, '/api/state'))).json()).users.map((u) => u.color);
let vals = await serverColors();
check(new Set(vals).size === vals.length, 'couleurs toutes distinctes (état serveur)', JSON.stringify(vals));

console.log('\n6. Renommer');
A.clear(); B.clear();
A.send({ t: 'rename', name: 'Pilote' }); await sleep(150);
check(A.last('user')?.user.name === 'Pilote', 'Alice reçoit `user` avec le nouveau nom');
check(B.last('user')?.user.name === 'Pilote', 'Bob aussi');
A.clear(); A.send({ t: 'rename', name: '<b>x</b>'.padEnd(60, 'y') }); await sleep(120);
const n = A.last('user')?.user.name ?? '';
check(n.length <= 20 && !/[<>]/.test(n), 'nom assaini (≤ 20 caractères, sans < >)', n);

console.log('\n7. Reconnexion avec le même token : le CHOIX de couleur est retrouvé');
const token = 'token-persistant-' + Math.random();
const X = new Client('Xena', token); await X.ready;
const inUse = new Set(await serverColors());
const pick = pal.find((c) => !inUse.has(c));
X.send({ t: 'setColor', color: pick }); await sleep(150);
X.close(); await sleep(200);
const X2 = new Client('Xena', token); await X2.ready;
check(X2.me.color === pick, 'après reconnexion : même couleur choisie', `${X2.me.color} attendu ${pick}`);

[A, B, C, X2].forEach((c) => c.close()); await sleep(100);
console.log(failures ? `\n${failures} échec(s)` : '\nTout est OK');
process.exit(failures ? 1 : 0);
