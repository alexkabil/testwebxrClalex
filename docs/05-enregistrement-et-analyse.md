# Enregistrement et analyse des sessions

Ce document décrit comment **enregistrer ce que font les joueurs**, puis **calculer des indicateurs** : distance parcourue, temps immobile, nombre et occurrence des
objets sélectionnés, temps de sélection. Les fonctions d'analyse sont **pures** (elles lisent des événements, rendent des nombres) et sont testées sur une session à
**deux utilisateurs** dont tous les résultats se calculent à la main.

Sommaire
1. [Utiliser l'enregistrement (monitoring)](#1-utiliser-lenregistrement-monitoring)
2. [Ce qui est enregistré](#2-ce-qui-est-enregistré)
3. [Les fonctions d'analyse](#3-les-fonctions-danalyse)
4. [Le test à 2 utilisateurs](#4-le-test-à-2-utilisateurs)
5. [Fichiers produits et API](#5-fichiers-produits-et-api)
6. [Précision, limites, vie privée](#6-précision-limites-vie-privée)

---

## 1. Utiliser l'enregistrement (monitoring)

Page **`http://localhost:8080/monitor`**, panneau **Enregistrement & analyse** (en haut à gauche) :

1. (facultatif) saisissez un **nom de session** ;
2. **● Démarrer** : le badge `REC` clignote, le compteur affiche durée, événements et joueurs. Les joueurs **déjà connectés** sont inclus ;
3. **■ Arrêter** : l'enregistrement se termine, le **fichier d'analyse** est créé et s'affiche aussitôt ;
4. la liste des sessions propose, pour chacune : **Analyse** (afficher), `analyse.json`, `joueurs.csv` (une ligne par joueur), `sélections.csv` (une ligne par sélection),
   `brut.jsonl` (tous les événements), et **✕** (supprimer).

Les fichiers sont dans `data/recordings/` (`<id>.jsonl`, `<id>.analysis.json`). L'enregistrement s'arrête seul au-delà de 100 Mo ou de 12 h, et à l'arrêt du serveur (Ctrl+C).
Comme le monitoring, il est **réservé à la machine serveur** (`ALLOW_REMOTE_MONITOR=1` pour l'ouvrir au réseau).

---

## 2. Ce qui est enregistré

Un fichier **JSON Lines** (un objet JSON par ligne), écrit toutes les 500 ms. Le format est décrit en tête de [`server/analysis.js`](../server/analysis.js).

| Ligne | Contenu |
|---|---|
| `meta` | `id`, `name`, `startedAt` |
| `objects` | état de la scène au démarrage (id, libellé, position, catégorie, `selectable`) |
| `join` / `leave` | un joueur arrive (`existing` : déjà là au démarrage) / part (`released` : objets libérés) |
| `select` / `deselect` | sélection **acceptée par le serveur** : `uid`, `obj` |
| `deny` | action refusée : `reason` (`busy` en mode « propriétaire unique », `not-selectable`, `forbidden`…), `action` ; depuis les lots B à M2, une `cause` lisible quand le refus vient du modèle (voir « Refus et actions du modèle » en fin de document) |
| `select` avec `from` / `deselect` avec `cause: "takeover"` | prise de contrôle : un joueur prend l'objet d'un autre (compté dans `takeovers` / `lostToTakeover`) |
| `hover` | objets pointés par un joueur (temps de survol dans `hover`) |
| `point` | un joueur pointe son rayon sur un autre joueur (`target` : identifiant, ou `null`) — enregistré, pas encore analysé |
| `param` | un joueur règle un paramètre d'expérimentation de l'objet qu'il tient (`obj`, `key` ∈ `found` / `level` / `tag`, `value`) — enregistré, pas encore analysé |
| `color` | changement de couleur d'un joueur |
| `pose` | position de la tête `p = [x, y, z]` et direction du regard `yaw` (°), **5 Hz au plus** par joueur |
| `teleport` | téléportation : destination `x`, `z`, manette utilisée |
| `mode` / `rename` | VR / AR / écran ; changement de pseudo |
| `error` | erreur JavaScript remontée par le casque |
| `scene` | modification de la scène par l'administrateur (ajout, déplacement, suppression, zone navigable…) |
| `end` | fin, avec la raison (`stop`, `shutdown`, `max-size`…) |

Les événements de sélection sont ceux que **le serveur a validés** (un refus n'est pas une sélection). Le temps vient de l'horloge du serveur : tous les joueurs sont sur la même échelle.

---

## 3. Les fonctions d'analyse

Fichier [`server/analysis.js`](../server/analysis.js). Aucune lecture de fichier, aucun réseau : on peut les appeler depuis un script, un notebook ou un test.

```js
import { parseRecording, trackOf, distanceTravelled, idleTime, selectionStats,
         selectedObjectsOccurrence, analyze, usersCsv, selectionsCsv } from './server/analysis.js';

const rec   = parseRecording(fs.readFileSync('data/recordings/rec-….jsonl', 'utf8'));
const track = trackOf(rec.events, 'u1');                     // [{ ts, x, z }, …]
distanceTravelled(track, teleportTimes);                     // { walkedM, teleportM, teleports, jumps, totalM }
idleTime(track);                                             // { idleSec, activeSec, idleRatio, periods, longestSec, runs }
selectionStats(rec.events, 'u1', rec.end.ts);                // { count, distinctObjects, totalHoldSec, avgHoldSec, maxHoldSec, denied, byObject, sessions }
analyze(rec);                                                // tout, pour tous les joueurs (c'est le contenu du fichier d'analyse)
```

### Distance parcourue — `distanceTravelled(track, teleportTimes, opts)`
- Distance sur le **sol** (plan x/z) : se baisser ne compte pas.
- La trajectoire est **recousue** (`stitchTeleports`) au niveau des téléportations : à chaque saut, les positions suivantes sont décalées du vecteur du saut. On obtient ainsi la **marche seule** (`walkedM`) et la **distance sautée** à part (`teleportM`), sans perdre la marche qui précède ou suit le saut dans la même seconde.
- Un saut est : un événement `teleport` + un déplacement de plus de 0,5 m ; ou un déplacement plus rapide que `maxSpeed` (8 m/s) sans événement (réapparition, perte de suivi) : compté dans `jumps`.
- La marche est mesurée **par pas d'une seconde** (`stepMs`) : le tremblement de la tête s'annule, et un pas de moins de 5 cm (`minStepM`) est du bruit. Le dernier pas partiel est compté.

### Temps immobile — `idleTime(track, opts)`
- La trajectoire est rééchantillonnée à 1 s. Un pas est **immobile** si la position a bougé de moins de **15 cm** (`idleDispM`). Seules les immobilités d'**au moins 2 s** (`minIdleRunS`) comptent ; un arrêt plus court est de l'activité.
- **Tourner la tête ne compte pas** comme un mouvement : seule la position est regardée.
- Un **trou dans les données** (plus de 5 s sans position : déconnexion, onglet en veille) n'est ni immobile ni actif.
- Une téléportation est une **action** : le pas qui la contient est actif.
- Résultat : `idleSec`, `activeSec`, `idleRatio` (immobile / observé), `periods`, `longestSec`, et la liste des périodes.

### Sélections — `selectionStats(events, uid, endTs)` et `selectedObjectsOccurrence(...)`
- Une sélection commence à `select`, finit à `deselect`, ou — si le joueur part ou si l'enregistrement s'arrête avant — à ce moment-là (`closedBy` : `deselect`, `leave`, `end`). Une sélection ouverte n'est donc jamais perdue.
- Par joueur : `count` (nombre de sélections), `distinctObjects`, durée totale / moyenne / maximale (`totalHoldSec`, `avgHoldSec`, `maxHoldSec`), `denied` (refus), `firstSelectionAfterJoinSec`, et `byObject` : pour chaque objet, son **occurrence** (nombre de fois), son temps total, moyen et max.
- `selectedObjectsOccurrence` regroupe tous les joueurs : par objet, le nombre de sélections, le nombre de joueurs différents et le temps total.

Les paramètres (`stepMs`, `idleDispM`, `minIdleRunS`, `maxSpeed`, `gapMs`…) sont dans `DEFAULTS` et peuvent être passés à `analyze(rec, { idleDispM: 0.1 })` ; ils sont recopiés dans `params` du fichier d'analyse pour que le résultat soit reproductible.

---

## 4. Le test à 2 utilisateurs

[`test/fixtures/session-2-users.jsonl`](../test/fixtures/session-2-users.jsonl) est une session de 25 s **fabriquée pour qu'on puisse tout calculer à la main** (elle est générée par [`generate-two-users.mjs`](../test/fixtures/generate-two-users.mjs), où le scénario est décrit). Le test [`test/analysis.test.mjs`](../test/analysis.test.mjs) (`npm run test:analysis`) vérifie chaque résultat.

| | **Alice** (présente 25 s) | **Bob** (présent 20 s) |
|---|---|---|
| Déplacements | marche 10 m, immobile 6 s, **téléportation** de 10 m, immobile 3 s, marche 5 m | tête qui tremble de ±1 cm pendant 12 s, marche 10 m, immobile 3 s |
| **Distance** | **15 m** marchés + **10 m** sautés (1 téléportation) | **10 m** marchés (le tremblement n'ajoute rien) |
| **Temps immobile** | **9 s** (6 + 3) sur 25 s = 36 % | **15 s** (12 + 3) sur 20 s = 75 % |
| **Sélections** | 4 sélections sur 3 objets, 1 refus | 2 sélections sur 2 objets |
| **Temps de sélection** | 12,5 s au total (5 + 1,5 + 4 + 2), max 5 s, moyenne 3,13 s | 8 s au total (2 + 6), max 6 s, moyenne 4 s |
| **Occurrence** | obj-1 ×2 (9 s), obj-2 ×1, obj-3 ×1 (2 s, borné par son départ) | obj-1 ×1, obj-2 ×1 |

Classement global : **obj-1** 3 fois par 2 joueurs (11 s) · **obj-2** 2 fois par 2 joueurs (7,5 s) · **obj-3** 1 fois (2 s). Total : 6 sélections, 25 m marchés, 24 s d'immobilité.

Le test vérifie aussi les cas limites : fichier tronqué par un arrêt brutal (ligne finale ignorée), enregistrement vide, session sans ligne de fin (« interrompue »), sélection encore ouverte à la fin, double `select` sans `deselect`, trou de données, pas partiel, noms avec virgules et guillemets dans les CSV, et que le calcul est **déterministe**.

Un second test, [`test/recording.test.mjs`](../test/recording.test.mjs), fait la même chose **de bout en bout** : un vrai serveur, deux joueurs simulés (Alice marche, se téléporte et sélectionne ; Bob reste immobile, tient un objet et se heurte à celui d'Alice), l'API utilisée par le monitoring, les fichiers produits, les CSV, la suppression et la sécurité d'accès.

---

## 5. Fichiers produits et API

| Fichier | Contenu |
|---|---|
| `data/recordings/<id>.jsonl` | événements bruts |
| `data/recordings/<id>.analysis.json` | analyse complète : `meta`, `params`, `users[]` (distance, immobile, sélections, modes, erreurs), `objects[]`, `overall` |
| `data/recordings/index.json` | liste des sessions terminées |

L'identifiant est `rec-AAAAMMJJ-HHMMSS-<nom>` (nom nettoyé : sans accents ni symboles).

| Requête (monitoring uniquement) | Effet |
|---|---|
| `GET /api/rec` | état + liste des enregistrements |
| `POST /api/rec/start` `{ "name": "…" }` / `POST /api/rec/stop` | démarre / arrête (en-tête `X-Requested-With: xr-monitor`) |
| `GET /api/rec/<id>/analysis` · `/analysis.csv` · `/selections.csv` · `/raw` | analyse JSON, CSV des joueurs, CSV des sélections, fichier brut |
| `DELETE /api/rec/<id>` | supprime (en-tête obligatoire) |

**Sessions de test (lot 3)** : un joueur entré avec un billet « jouer en tant que » a son événement `join` marqué `test: true` (avec les rôles forcés). L'analyse le reprend (`users[].test`, `meta.testUsers`, colonne CSV `test` ajoutée **à la fin**, seulement s'il y a une session de test) ; `GET /api/rec/<id>/analysis?excludeTest=1` (et les CSV) **exclut** ces sessions. Sans session de test, rien ne change. Voir [17](17-banc-d-essai-metaadmin.md) § 5.

Les CSV commencent par un BOM UTF-8 (Excel lit correctement les accents) et sont séparés par des virgules.

---

## 6. Précision, limites, vie privée

- **Précision de la marche** : pas d'une seconde, donc une erreur d'ordre ±1 pas sur une session courte et une légère sous-estimation dans les virages serrés (la corde est plus courte que l'arc). Sur des sessions de plusieurs minutes, c'est négligeable.
- **Positions à 5 Hz** : suffisant pour la distance et l'immobilité, pas pour analyser des gestes rapides (mains, manettes : non enregistrés).
- **Immobilité** : seuils réglables (`idleDispM`, `minIdleRunS`) ; ils dépendent de l'application (un joueur en VR « immobile » bouge toujours un peu).
- **Les événements viennent des clients** (positions, téléportations) : un client modifié pourrait les falsifier. Les sélections, elles, sont validées par le serveur.
- **Vie privée** : l'enregistrement contient pseudos, positions et actions des personnes. Informez les participants, ne conservez que le nécessaire, et supprimez les sessions qui ne servent plus (bouton ✕).
- **Pas de reconnexion automatique d'identité** : un joueur qui se reconnecte reçoit un nouvel identifiant (`u7` au lieu de `u3`) ; les deux apparaissent comme deux joueurs dans l'analyse (même pseudo).
- **Pistes** : relecture visuelle de la session (trajectoires sur le plan), cartes de chaleur, enregistrement des mains, regroupement par pseudo.

## Procédures (phase 3)

Avec un domaine qui déclare des procédures, l'enregistrement contient en plus un en-tête `{"type":"procedures"}` et les événements `procedure.start` / `procedure.end` / `step.start` / `step.end` / `step.ready` / `step.attempt` / `step.detour` / `step.blocked`, et l'analyse
gagne une section `procedures` (réussite, durée totale et par étape, ordre réel des étapes, détours, blocages, par procédure, par acteur et par genre humain / agent), les fichiers `procedures.csv` et `steps.csv`, et des colonnes `proc_*` à la fin de `joueurs.csv`.
**Sans procédure, rien de cela n'apparaît.** Formats : [10 — activités et procédures](10-activites-et-procedures.md) § 5 et § 6.

## Changement de domaine pendant un enregistrement (lot 1)

Le domaine peut changer à chaud ([14](14-rechargement-et-bibliotheque-de-domaines.md)). **Pendant un enregistrement, le changement est refusé** sauf option explicite (`force`) ; dans ce cas l'enregistrement continue et contient :
`procedure.end` avec le statut `domain-changed` (procédures interrompues), `leave` (agents retirés), `deselect` avec `cause: "domain-change"` (sélections closes), puis **`domain.change`** `{op, state, from, to, backup, objects:[{id,label}]}` ; les procédures du nouveau domaine sont ajoutées par une seconde ligne
`{"type":"procedures"}` (fusionnée par identifiant). L'analyse gagne `domainChanges` **seulement s'il y en a** ; une procédure interrompue est comptée non réussie. Limite : les identifiants d'objets sont réutilisés par le nouveau monde et l'analyse ne garde qu'un libellé par identifiant — enregistrez séparément avant et après.

## Agents (phase 4)

Avec des agents virtuels (scène qui en instancie, ou ajout par l'administration), tout événement dont `uid` est un agent porte `actorKind: "agent"` — **même format que pour un humain**, une clé en plus (`join`, `pose`, `select`, `param`, `teleport`…) —, et deux événements propres apparaissent : `agent.msg`
(message request / inform) et `agent.state` (état de la machine d'un agent). L'analyse ajoute `users[i].kind: "agent"` et un bloc `agents` qui **compare humains et agents** (par genre ; par procédure : réussite, durée, détours, marche pendant l'exécution) ;
`joueurs.csv` gagne `actor_kind` **à la fin** s'il y a des agents sans procédure. **Sans agent, rien de cela n'apparaît.** Voir [11 — agents](11-agents.md) § 11.

## Appareil : par appareil, forcé, simulé (lots A et D)

Seulement quand l'enregistrement contient une information d'appareil (`kind` sur `join` / `mode` / `system`, ou `simulates` sur le `join` d'un agent) ; sinon **aucun champ, aucune colonne** de plus. Détail : [15 § 5 et § 11.2](15-appareil-utilisateur-systeme.md).

- `byDevice.byKind[]` (par classe d'appareil et par mode) ; **lot D** : `byDevice.forced` (sessions dont l'appareil est **forcé** par un billet de test) et `byDevice.simulated[]` (agents qui **simulent** un appareil, à part des humains, avec la mention « participants simulés, pas des personnes »).
- `procedures.procedures[].byDevice` : chaque procédure comparée par classe d'appareil et par mode (exécutions, réussites, issues `success` / `abandoned` / `stopped` / `timeout` / `interrupted`, durée d'une réussite, détours, `offDevice`) ; `runs[].devices`.
- Événements ajoutés **seulement** pour une étape qui exige un appareil : `step.start.device`, `step.end.device`, `step.device`, `procedure.end.offDevice`. `join.forced`, `join.simulates`.
- CSV : `device_forced` et `simulates` (joueurs, avant `test`) ; `device_kinds`, `device_modes`, `off_device_steps` (exécutions) — conditionnels.

## Refus et actions du modèle (lots B à M3)

Seulement avec un domaine qui déclare la fonction correspondante ; sinon rien ne change.

- **Refus avec une cause** : l'événement `deny` porte `cause` quand le refus vient du modèle — `device` (rôle non tenu sur cet appareil, lot B, avec `roles`), `capability` (propriété non modifiable avec les capacités déclarées, lot C, avec `property`), `constraint` (contrainte de classe **imposée**, lot M1, avec `constraint`), `procedure` (procédure **imposée**, lot M2, avec `procedure`, `runId`, `steps`, `step`). `selection.denied` compte tous les refus d'un joueur. Pour un réglage, seuls ces refus-là sont enregistrés : un réglage refusé par `writableBy`, par le propriétaire ou hors limites n'est que dans le journal du serveur ([chapitre 10 du guide](guide/10-limites-et-suite.md) § 5).
- **Procédures imposées** : `refusals` par exécution et par étape, `refusalList`, `refusalStats` par procédure (par étape, par appareil, par action), et une colonne `refusals` dans les CSV des procédures — [10](10-activites-et-procedures.md) § 11.4.
- **Actions 3D des machines** (lot M3) : événements `scene` avec `cause: "model"` (`op` : `add`, `remove`, `move`, `clip`) ; l'analyse gagne `modelActions` (nombres par action, apparitions par classe, et par objet avec sa durée de vie) — [09](09-comportements-et-contraintes.md) § 10.4.
