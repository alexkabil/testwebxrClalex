// Génère test/fixtures/session-2-users.jsonl : une session de 25 secondes avec DEUX utilisateurs, écrite pour que chaque
// résultat d'analyse puisse être calculé À LA MAIN (voir test/analysis.test.mjs). Usage : node test/fixtures/generate-two-users.mjs
//
//   Alice (u1) — présente de t = 0 à 25 s, position (x, z) :
//     0 → 10 s   marche vers +x à 1 m/s : de (0,0) à (10,0)                       →  10 m de marche
//     10 → 16 s  immobile en (10,0)                                              →  6 s d'immobilité
//     16,1 s     TÉLÉPORTATION en (20,0) (saut de 10 m)                           →  10 m « sautés »
//     16,2 → 20  immobile en (20,0)                                              →  3 s d'immobilité (après le saut)
//     20 → 25 s  marche vers −x à 1 m/s : de (20,0) à (15,0)                       →  5 m de marche
//     sélections : obj-1 de 3 à 8 s (5 s) · obj-2 de 12 à 13,5 s (1,5 s) · obj-1 de 18 à 22 s (4 s)
//                  obj-3 de 23 s jusqu'à son départ à 25 s (2 s, jamais désélectionné)
//                  + 1 refus (obj-9 déjà pris) à 5 s
//
//   Bob (u2) — présent de t = 2 à 22 s :
//     2 → 14 s   quasi immobile en (5,5) : la tête tremble de ±1 cm                 →  12 s d'immobilité, 0 m de marche
//     14 → 19 s  marche vers +z à 2 m/s : de (5,5) à (5,15)                       →  10 m de marche
//     19 → 22 s  immobile en (5,15)                                              →  3 s d'immobilité
//     sélections : obj-1 de 9 à 11 s (2 s) · obj-2 de 14 à 20 s (6 s)
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const T0 = Date.UTC(2026, 11, 10, 14, 0, 0);   // 10 décembre 2026, 14:00:00 UTC
const ms = (sec) => T0 + Math.round(sec * 1000);
const events = [];
const ev = (sec, e) => events.push({ ts: ms(sec), ...e });

// ---- Alice
ev(0, { e: 'join', uid: 'u1', name: 'Alice', color: '#ff3b30', device: 'desktop', existing: true });
for (let k = 0; k <= 125; k++) {                       // 5 positions par seconde, de 0 à 25 s
  const t = k * 0.2;
  let x;
  if (t <= 10) x = t;
  else if (t <= 16.0 + 1e-9) x = 10;
  else if (t <= 20 + 1e-9) x = 20;
  else x = 20 - (t - 20);
  ev(t, { e: 'pose', uid: 'u1', p: [Number(x.toFixed(3)), 1.6, 0], yaw: 0 });
}
ev(16.1, { e: 'teleport', uid: 'u1', x: 20, z: 0, via: 'right' });
ev(3, { e: 'select', uid: 'u1', obj: 'obj-1' });
ev(5, { e: 'deny', uid: 'u1', obj: 'obj-9', reason: 'busy', action: 'select' });
ev(8, { e: 'deselect', uid: 'u1', obj: 'obj-1' });
ev(12, { e: 'select', uid: 'u1', obj: 'obj-2' });
ev(13.5, { e: 'deselect', uid: 'u1', obj: 'obj-2' });
ev(18, { e: 'select', uid: 'u1', obj: 'obj-1' });
ev(22, { e: 'deselect', uid: 'u1', obj: 'obj-1' });
ev(23, { e: 'select', uid: 'u1', obj: 'obj-3' });
ev(25, { e: 'leave', uid: 'u1', released: ['obj-3'] });

// ---- Bob
ev(2, { e: 'join', uid: 'u2', name: 'Bob', color: '#19d3da', device: 'desktop' });
ev(2.1, { e: 'mode', uid: 'u2', mode: 'vr' });
for (let k = 0; k <= 100; k++) {                       // de 2 à 22 s
  const t = 2 + k * 0.2;
  let x = 5, z;
  if (t < 14) { const j = k % 2 ? 0.01 : -0.01; x = 5 + j; z = 5 + j; }
  else if (t <= 19 + 1e-9) z = 5 + 2 * (t - 14);
  else z = 15;
  ev(t, { e: 'pose', uid: 'u2', p: [Number(x.toFixed(3)), 1.6, Number(z.toFixed(3))], yaw: 90 });
}
ev(9, { e: 'select', uid: 'u2', obj: 'obj-1' });
ev(11, { e: 'deselect', uid: 'u2', obj: 'obj-1' });
ev(14, { e: 'select', uid: 'u2', obj: 'obj-2' });
ev(20, { e: 'deselect', uid: 'u2', obj: 'obj-2' });
ev(22, { e: 'leave', uid: 'u2', released: [] });

events.sort((a, b) => a.ts - b.ts);                    // tri stable : à égalité, l'ordre d'écriture est conservé
const lines = [
  { type: 'meta', v: 1, id: 'rec-fixture', name: 'Session de test à 2 utilisateurs', startedAt: T0 },
  { type: 'objects', ts: T0, objects: ['obj-1', 'obj-2', 'obj-3', 'obj-9'].map((id, i) => ({ id, label: `Objet ${id.slice(4)}`, kind: 'primitive', category: 'static', selectable: true, p: [i, 1, 0], s: 0.3 })) },
  ...events,
  { type: 'end', ts: ms(25), reason: 'stop' },
];
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'session-2-users.jsonl');
writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
console.log(`${file} : ${events.length} événements`);
