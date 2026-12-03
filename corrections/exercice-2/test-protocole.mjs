// Test de protocole de l'exercice 2 (sélection multiple).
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
      this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'hello', name, device: 'desktop', token: `test-${name}-${Math.random()}`, ua: 'test' })));
      this.ws.on('message', (d) => {
        const m = JSON.parse(d); this.msgs.push(m);
        if (m.t === 'welcome') { this.me = m; res(); }
      });
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  /** dernier message de type t concernant l'objet id */
  last(t, id) { return [...this.msgs].reverse().find((m) => m.t === t && (!id || m.id === id)); }
  clear() { this.msgs.length = 0; }
  close() { this.ws.close(); }
}

const A = new Client('Alice'), B = new Client('Bob');
await Promise.all([A.ready, B.ready]);
const id = 'obj-3';
console.log(`Alice=${A.me.id} (${A.me.color})  Bob=${B.me.id} (${B.me.color})`);
check(A.me.color !== B.me.color, 'couleurs distinctes');
check(A.me.objects.every((o) => Array.isArray(o.sel)), 'welcome : sel est un tableau pour chaque objet');

console.log('\n1. Alice sélectionne');
A.send({ t: 'select', id }); await sleep(150);
check(JSON.stringify(A.last('sel', id)?.by) === JSON.stringify([A.me.id]), 'Alice reçoit by=[Alice]', JSON.stringify(A.last('sel', id)));
check(JSON.stringify(B.last('sel', id)?.by) === JSON.stringify([A.me.id]), 'Bob reçoit by=[Alice]');

console.log('\n2. Bob sélectionne le MÊME objet (plus de refus busy)');
B.clear(); A.clear();
B.send({ t: 'select', id }); await sleep(150);
check(!B.last('deny'), 'aucun deny pour Bob', JSON.stringify(B.last('deny')));
check(JSON.stringify(A.last('sel', id)?.by) === JSON.stringify([A.me.id, B.me.id]), 'Alice voit by=[Alice,Bob]');
check(JSON.stringify(B.last('sel', id)?.by) === JSON.stringify([A.me.id, B.me.id]), 'Bob voit by=[Alice,Bob]');
const ev = B.msgs.find((m) => m.t === 'event' && m.e.cat === 'interaction');
check(/avec Alice/.test(ev?.e.msg ?? ''), 'le journal mentionne « avec Alice »', ev?.e.msg);

console.log('\n3. Doublon et désélection illégale');
A.clear(); A.send({ t: 'select', id }); await sleep(120);
check(A.last('deny')?.reason === 'already-selected', 'Alice re-sélectionne -> deny already-selected');
A.clear(); A.send({ t: 'deselect', id: 'obj-5' }); await sleep(120);
check(A.last('deny')?.reason === 'not-selected', 'désélection d\'un objet non tenu -> deny not-selected');

console.log('\n4. Alice désélectionne : l\'objet reste à Bob');
A.clear(); B.clear();
A.send({ t: 'deselect', id }); await sleep(150);
check(JSON.stringify(B.last('sel', id)?.by) === JSON.stringify([B.me.id]), 'by=[Bob]', JSON.stringify(B.last('sel', id)));

console.log('\n5. Arrivée tardive : Carol reçoit l\'état dans le welcome');
const C = new Client('Carol'); await C.ready;
check(JSON.stringify(C.me.objects.find((o) => o.id === id).sel) === JSON.stringify([B.me.id]), 'welcome.objects[obj-3].sel = [Bob]');

console.log('\n6. Alice re-sélectionne puis Bob se déconnecte');
A.send({ t: 'select', id }); await sleep(120);
A.clear(); C.clear();
B.close(); await sleep(250);
const afterLeave = C.last('sel', id);
check(JSON.stringify(afterLeave?.by) === JSON.stringify([A.me.id]), 'après départ de Bob : by=[Alice] (pas libre !)', JSON.stringify(afterLeave));
check(!!C.msgs.find((m) => m.t === 'leave'), 'leave diffusé');

console.log('\n7. Alice se déconnecte : l\'objet est libre');
C.clear(); A.close(); await sleep(250);
check(JSON.stringify(C.last('sel', id)?.by) === '[]', 'by=[]', JSON.stringify(C.last('sel', id)));

C.close(); await sleep(100);
console.log(failures ? `\n${failures} échec(s)` : '\nTout est OK');
process.exit(failures ? 1 : 0);
