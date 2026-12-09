// Test des fonctions d'analyse sur une session à DEUX utilisateurs (test/fixtures/session-2-users.jsonl).
// Chaque valeur attendue se calcule à la main : voir l'en-tête de test/fixtures/generate-two-users.mjs.
// Usage : node test/analysis.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseRecording, trackOf, resample, distanceTravelled, idleTime, selectionStats, selectedObjectsOccurrence, analyze, usersCsv, selectionsCsv,
} from '../server/analysis.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);

const text = readFileSync(path.join(dir, 'fixtures', 'session-2-users.jsonl'), 'utf8');
const rec = parseRecording(text);
const A = trackOf(rec.events, 'u1'), B = trackOf(rec.events, 'u2');
const teleOf = (uid) => rec.events.filter((e) => e.e === 'teleport' && e.uid === uid).map((e) => e.ts);

section('1. Lecture de l\'enregistrement');
check(rec.meta?.name.includes('2 utilisateurs') && rec.objects.length === 4 && rec.end?.reason === 'stop', 'en-tête, état de la scène et fin lus');
check(A.length === 126 && B.length === 101, 'positions : 126 pour Alice (25 s à 5 Hz), 101 pour Bob (20 s)', `${A.length} / ${B.length}`);
check(rec.events.every((e, i, a) => i === 0 || a[i - 1].ts <= e.ts), 'événements triés dans le temps');
const damaged = parseRecording(`${text}{"ts":1,"e":"pose","uid":"u1","p":[0,`);       // fichier coupé net par un arrêt brutal
check(damaged.badLines === 1 && damaged.events.length === rec.events.length, 'une ligne finale tronquée est ignorée, le reste est conservé');

section('2. Distance parcourue');
const dA = distanceTravelled(A, teleOf('u1'));
check(near(dA.walkedM, 15) && near(dA.teleportM, 10) && dA.teleports === 1 && dA.jumps === 0, 'Alice : 15 m marchés (10 + 5), 10 m téléportés, 1 téléportation', J(dA));
const dA2 = distanceTravelled(A, []);
check(near(dA2.walkedM, 15) && near(dA2.teleportM, 10) && dA2.jumps === 1 && dA2.teleports === 0, 'sans événement de téléportation, le saut est détecté par sa vitesse (10 m en 0,2 s, bien au-delà de 8 m/s)', J(dA2));
const dB = distanceTravelled(B, teleOf('u2'));
check(near(dB.walkedM, 10) && dB.teleportM === 0 && dB.teleports === 0, 'Bob : 10 m marchés ; le tremblement de ±1 cm de sa tête n\'ajoute rien', J(dB));
const naive = A.reduce((t, p, i) => (i ? t + Math.hypot(p.x - A[i - 1].x, p.z - A[i - 1].z) : 0), 0);
check(near(naive, 25), 'contre-exemple : sommer toutes les positions brutes compterait la téléportation comme de la marche (25 m)', String(naive));
const slow = [{ ts: 0, x: 0, z: 0 }, { ts: 1000, x: 0.04, z: 0 }, { ts: 2000, x: 0.08, z: 0 }];
check(distanceTravelled(slow).walkedM === 0, 'des pas de 4 cm par seconde sont du bruit, pas de la marche');
// la marche qui précède un saut dans la MÊME seconde n'est pas absorbée par le saut (trajectoire recousue)
const mixed = [];
for (let k = 0; k <= 10; k++) mixed.push({ ts: k * 200, x: k * 0.2, z: 0 });            // 2 s de marche à 1 m/s : 2 m
mixed.push({ ts: 2200, x: 52, z: 0 });                                                  // saut de ~50 m en 0,2 s
for (let k = 1; k <= 10; k++) mixed.push({ ts: 2200 + k * 200, x: 52 + k * 0.2, z: 0 }); // puis 2 s de marche : 2 m
const dm = distanceTravelled(mixed, [2150]);
check(near(dm.walkedM, 4, 0.01) && near(dm.teleportM, 50, 0.01), 'marche avant et après un saut : 4 m marchés (2 + 2) et 50 m sautés, aucune marche perdue', J(dm));
const partial = [{ ts: 0, x: 0, z: 0 }, { ts: 1000, x: 1, z: 0 }, { ts: 1500, x: 1.6, z: 0 }];
check(near(distanceTravelled(partial).walkedM, 1.6), 'le dernier pas partiel (0,5 s) est compté : 1,6 m et non 1 m', String(distanceTravelled(partial).walkedM));

section('3. Temps immobile');
const iA = idleTime(A);
check(near(iA.idleSec, 9) && near(iA.activeSec, 16) && iA.periods === 2 && near(iA.longestSec, 6) && near(iA.idleRatio, 0.36), 'Alice : 9 s immobile (6 s + 3 s après le saut), 16 s actifs, 36 %', J({ ...iA, runs: undefined }));
check(J(iA.runs.map((r) => (r.endTs - r.startTs) / 1000)) === '[6,3]', 'les deux périodes durent 6 s et 3 s');
const iB = idleTime(B);
check(near(iB.idleSec, 15) && near(iB.activeSec, 5) && iB.periods === 2 && near(iB.longestSec, 12) && near(iB.idleRatio, 0.75), 'Bob : 15 s immobile (12 s + 3 s), 5 s actifs, 75 %', J({ ...iB, runs: undefined }));
const strict = idleTime(A, { minIdleRunS: 4 });
check(near(strict.idleSec, 6) && strict.periods === 1 && near(strict.activeSec, 19), 'avec un seuil de 4 s, seule l\'immobilité de 6 s compte (la plus courte devient de l\'activité)', J({ ...strict, runs: undefined }));
// un trou dans les données (déconnexion) n'est ni de l'immobilité ni de l'activité
const withGap = [0, 1000, 2000, 3000, 20000, 21000, 22000].map((ts) => ({ ts, x: 0, z: 0 }));
const iGap = idleTime(withGap);
check(near(iGap.idleSec, 3 + 2) && iGap.periods === 2, 'un trou de 17 s sans données n\'est pas compté comme de l\'immobilité', J({ ...iGap, runs: undefined }));
check(resample(withGap).filter((s) => s === null).length > 5, 'les instants non observés sont marqués comme tels');

section('4. Sélections (nombre, occurrence par objet, temps de sélection)');
const labelOf = (id) => `Objet ${id.slice(4)}`;
const end = rec.end.ts;
const sA = selectionStats(rec.events, 'u1', end, labelOf);
check(sA.count === 4 && sA.distinctObjects === 3 && sA.denied === 1, 'Alice : 4 sélections sur 3 objets différents, 1 refus', J({ c: sA.count, d: sA.distinctObjects, r: sA.denied }));
check(near(sA.totalHoldSec, 12.5) && near(sA.maxHoldSec, 5) && near(sA.avgHoldSec, 3.13, 0.005), 'Alice : 12,5 s de sélection au total (5 + 1,5 + 4 + 2), max 5 s, moyenne 3,13 s', J({ t: sA.totalHoldSec, m: sA.maxHoldSec, a: sA.avgHoldSec }));
const o1 = sA.byObject.find((o) => o.id === 'obj-1');
check(o1.count === 2 && near(o1.totalSec, 9) && near(o1.avgSec, 4.5) && near(o1.maxSec, 5), 'Alice a sélectionné obj-1 deux fois : 9 s au total (5 s + 4 s), 4,5 s en moyenne', J(o1));
check(sA.byObject[0].id === 'obj-1', 'les objets sont classés par nombre de sélections (obj-1 d\'abord)');
const s3 = sA.sessions.find((s) => s.obj === 'obj-3');
check(near(s3.sec, 2) && s3.closedBy === 'leave', 'obj-3, jamais désélectionné, est borné par le départ d\'Alice : 2 s, closedBy = leave', J(s3));
check(near(sA.firstSelectionAfterJoinSec, 3), 'première sélection 3 s après l\'arrivée');
const sB = selectionStats(rec.events, 'u2', end, labelOf);
check(sB.count === 2 && sB.distinctObjects === 2 && sB.denied === 0 && near(sB.totalHoldSec, 8) && near(sB.avgHoldSec, 4) && near(sB.maxHoldSec, 6), 'Bob : 2 sélections, 8 s au total, moyenne 4 s, max 6 s', J({ c: sB.count, t: sB.totalHoldSec }));
check(near(sB.firstSelectionAfterJoinSec, 7), 'Bob : première sélection 7 s après son arrivée (9 − 2)');
// objet encore sélectionné à la fin de l'enregistrement
const stillOpen = selectionStats([{ ts: 0, e: 'select', uid: 'x', obj: 'a' }], 'x', 4000);
check(near(stillOpen.sessions[0].sec, 4) && stillOpen.sessions[0].closedBy === 'end', 'une sélection encore ouverte à la fin est bornée par la fin de l\'enregistrement');
const dbl = selectionStats([{ ts: 0, e: 'select', uid: 'x', obj: 'a' }, { ts: 1000, e: 'select', uid: 'x', obj: 'a' }, { ts: 3000, e: 'deselect', uid: 'x', obj: 'a' }], 'x', 9000);
check(dbl.count === 1 && near(dbl.totalHoldSec, 3), 'un deuxième « select » sans « deselect » ne crée pas de doublon');

const occ = selectedObjectsOccurrence(new Map([['u1', sA], ['u2', sB]]));
const byId = Object.fromEntries(occ.map((o) => [o.id, o]));
check(byId['obj-1'].count === 3 && byId['obj-1'].users === 2 && near(byId['obj-1'].totalSec, 11) && near(byId['obj-1'].avgSec, 3.67, 0.005), 'obj-1 : 3 fois par 2 joueurs, 11 s au total', J(byId['obj-1']));
check(byId['obj-2'].count === 2 && byId['obj-2'].users === 2 && near(byId['obj-2'].totalSec, 7.5), 'obj-2 : 2 fois par 2 joueurs, 7,5 s (1,5 + 6)', J(byId['obj-2']));
check(byId['obj-3'].count === 1 && byId['obj-3'].users === 1 && near(byId['obj-3'].totalSec, 2), 'obj-3 : 1 fois, 2 s');
check(!byId['obj-9'], 'obj-9 n\'a jamais été sélectionné (seulement refusé) : absent du classement');
check(J(occ.map((o) => o.id)) === '["obj-1","obj-2","obj-3"]', 'classement par occurrence décroissante');

section('5. Analyse complète');
const a = analyze(rec);
check(a.meta.durationSec === 25 && a.meta.users === 2 && a.meta.endReason === 'stop' && a.meta.events === 245, 'durée 25 s, 2 utilisateurs, fin normale', J(a.meta));
const [ua, ub] = a.users;
check(ua.name === 'Alice' && ub.name === 'Bob' && ua.connectedSec === 25 && ub.connectedSec === 20, 'temps de présence : Alice 25 s, Bob 20 s', J([ua.connectedSec, ub.connectedSec]));
check(J(ub.modes) === JSON.stringify([{ ts: rec.events.find((e) => e.e === 'mode').ts, mode: 'vr' }]), 'Bob est passé en mode VR');
check(a.overall.selections === 6 && a.overall.distinctObjectsSelected === 3 && near(a.overall.walkedM, 25) && near(a.overall.idleSec, 24) && a.overall.denied === 1, 'total : 6 sélections, 3 objets, 25 m marchés, 24 s immobiles, 1 refus', J(a.overall));
check(a.objects[0].label === 'Objet 1', 'les libellés viennent de l\'état de la scène');
check(J(analyze(rec)) === J(a), 'déterministe : la même session donne exactement la même analyse');
const noEnd = analyze({ ...rec, end: null });
check(noEnd.meta.endReason === 'interrupted' && noEnd.meta.durationSec === 25, 'sans ligne de fin (arrêt brutal) : session « interrompue », dernier événement pris comme fin');
const empty = analyze(parseRecording(''));
check(empty.users.length === 0 && empty.overall.selections === 0, 'un enregistrement vide ne plante pas');

section('6. Fichiers CSV');
const u = usersCsv(a).replace('﻿', '').trim().split('\r\n');
check(usersCsv(a).startsWith('﻿') && u.length === 3 && u[0].startsWith('user_id,name,'), 'CSV des joueurs : BOM UTF-8, en-tête + 2 lignes');
const alice = u[1].split(',');
const head = u[0].split(',');
const col = (n) => alice[head.indexOf(n)];
check(col('walked_m') === '15' && col('teleport_m') === '10' && col('idle_s') === '9' && col('selections') === '4' && col('hold_total_s') === '12.5', 'la ligne d\'Alice contient les bonnes valeurs', u[1]);
const s = selectionsCsv(a).replace('﻿', '').trim().split('\r\n');
check(s.length === 7 && s[0].startsWith('user_id,name,object_id'), 'CSV des sélections : en-tête + 6 sélections');
check(s.slice(1).some((l) => l.includes('obj-3') && l.endsWith(',leave')), 'la sélection d\'obj-3 est marquée « leave »');
const tricky = analyze({ ...rec, events: rec.events.map((e) => (e.e === 'join' && e.uid === 'u1' ? { ...e, name: 'Alice, "la rapide"' } : e)) });
check(usersCsv(tricky).includes('"Alice, ""la rapide"""'), 'un nom contenant virgule et guillemets est correctement échappé');

console.log(failures ? `\n${failures} échec(s) sur ${total} vérifications` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
