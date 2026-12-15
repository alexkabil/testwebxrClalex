# 10 — Activités et procédures (phase 3 : rôles, étapes, journal et analyse)

> Spécification de ce que fait `server/activity.js` (l'`ActivityEngine`) et de ce qu'il écrit dans l'enregistrement et l'analyse. Conception d'ensemble : [06](06-metamodele-mascaret.md) (§ 3.2, § 5, § 14). Expressions : [09](09-comportements-et-contraintes.md).

## 1. À quoi ça sert

Pour l'**expérimentation** : décrire une tâche (« trouver une cible, la déclarer trouvée, l'étiqueter »), la proposer à des participants — **humains ou agents** — et **mesurer** comment chacun la fait : réussite, durée totale
et par étape, ordre réel des étapes, détours, blocages. Le moteur **observe** : il ne refuse jamais une action (pas d'*enforcement* en phase 3). Une action que la procédure ne prévoit pas reste possible ; elle est comptée
comme un **détour**.

Tout est **donnée** (M1) : une procédure s'écrit dans `organisation.procedures` du fichier `.xrm.json`, sans JavaScript. **Sans `DOMAIN`, ou sans procédure : le moteur n'existe pas** — messages, enregistrements, analyse et CSV sont ceux d'avant.

## 2. Écrire une procédure

```json
"organisation": {
  "roles": [ { "id": "Participant", "actorKind": "any" }, { "id": "Admin", "actorKind": "human" } ],
  "procedures": [ {
    "id": "TrouverLesCibles",
    "description": "Trouver une cible : la tenir, la déclarer « trouvée », puis lui donner une étiquette.",
    "mode": "individual",            // « individual » (défaut) ou « shared »
    "autoStart": false,              // true : démarre à l'arrivée de chaque participant
    "timeLimitSec": 600,             // facultatif : délai limite (statut « timeout »)
    "entry": "Chercher",             // facultatif : étape d'entrée (défaut : la première)
    "preconditions": [], "postconditions": [],
    "steps": [
      { "id": "Chercher", "role": "Participant", "action": "user.select", "on": "Interactable",
        "description": "Visez un objet et sélectionnez-le (gâchette ou clic).",
        "pre": [], "post": ["self.holder = actor"], "next": ["Evaluer"] },
      { "id": "Evaluer", "role": "Participant", "action": "setProperty:found", "on": "Interactable",
        "pre": ["self.holder = actor"], "preText": ["tenir l’objet (le sélectionner)"],
        "post": ["self.found"], "next": ["Etiqueter"] },
      { "id": "Etiqueter", "role": "Participant", "action": "setProperty:tag", "on": "Interactable",
        "pre": ["self.holder = actor", "self.found"], "preText": ["tenir l’objet", "l’objet doit être déclaré trouvé"],
        "post": ["self.tag != 'none'"], "next": [] } ] } ] }
```

| Champ | Sens |
|---|---|
| `role` | qui fait l'étape : un rôle de `organisation.roles` (voir § 2.2) |
| `action` | ce que l'étape **observe** (§ 2.1) |
| `on` | classe de l'entité visée (sous-classes comprises). Sans `on`, `self` est `null` |
| `pre` | **préconditions** : l'étape est *faisable* si toutes sont vraies pour au moins une entité visée |
| `post` | **postconditions** : évaluées juste après l'action ; l'étape n'est accomplie que si toutes sont vraies |
| `next` | étapes qui deviennent actives ensuite (plusieurs = au choix du participant) ; vide = **fin, succès** |
| `description` | texte montré au participant (panneau « Tâche en cours ») |
| `preText` | texte lisible de chaque précondition (même rang que `pre`) ; à défaut, l'expression elle-même |

Les expressions sont celles de [09](09-comportements-et-contraintes.md) : racines `self` (l'entité visée), `actor` (qui agit), `event` (l'action), `world`, `holder`. Une erreur de syntaxe est une **erreur de modèle** (le serveur ne
démarre pas) ; une expression qui échoue à l'évaluation (type, division par zéro, budget) est une condition **non satisfaite**, avec le diagnostic.

### 2.1 Actions observables

| `action` | Observe |
|---|---|
| `user.select`, `user.deselect` | une sélection / désélection **acceptée par le serveur** |
| `setProperty:<propriété>` (ou `property.changed:<p>`, `user.param:<p>`) | un joueur règle cette propriété (info-bulle) ; événement `user.param` |
| `user.param`, `user.leave`, `user.enter` | l'événement correspondant (`user.leave` / `user.enter` ne sont pas encore émis vers les procédures) |

Une action non reconnue (`danse`) est signalée au démarrage du serveur : l'étape ne se terminera jamais. Seules les actions **acceptées** sont observées : un `setParam` refusé (pas propriétaire, valeur invalide) n'est pas un événement.

### 2.2 Rôles et affectations

Les rôles d'un acteur sont ceux de sa session — joueur : `Participant` (+ `Editeur` si l'administrateur lui a donné le droit du pupitre) ; administration : `Admin` ; monitoring : `Moniteur` — **plus** ceux que donne `assignments` de la
scène (M0), puis filtrés par genre : un rôle `actorKind: "human"` n'est jamais tenu par un agent.

```json
"assignments": [ { "role": "Participant", "who": "any-player" }, { "role": "Participant", "who": "any-agent" }, { "role": "Editeur", "who": "name:Chef" } ]
```

`who` : `any-player`, `any-agent`, `editor`, `admin`, `monitor`, `user:<id>`, `agent:<id>`, `name:<pseudo>`. Une forme inconnue est signalée au démarrage.

## 3. Modèle d'exécution

Une **exécution** (*run*, `run-1`, `run-2`…) suit une procédure :

- **`individual` (défaut)** : une exécution **par participant** éligible (celui qui tient le rôle de l'étape d'entrée), indépendantes. Alice et Bob avancent chacun à leur rythme ; chacun a sa ligne dans l'analyse.
- **`shared`** : une seule exécution pour tous ; n'importe quel acteur qui tient le rôle d'une étape peut l'accomplir ; les arrivants la rejoignent et reçoivent l'étape active.

**Démarrage** : `autoStart` (à l'arrivée de chaque joueur), ou le bouton **▶ Démarrer** du monitoring, `POST /api/proc/start`, ou le message d'administration `a:procedure { op: "start", id }`. Les `preconditions` de la procédure sont évaluées
à ce moment (refus motivé sinon). Démarrer deux fois ne crée pas de doublon pour un même participant.

**Cycle d'une étape** : *active* (le participant doit la faire) → *accomplie* quand un événement correspondant arrive (`action`, classe `on`, rôle tenu) **et** que les `post` sont vraies. Les étapes de `next` deviennent alors actives. Sans `next`
(ou si les `postconditions` de la procédure sont vraies), l'exécution se termine : **`success`**. Autres fins : `stopped` (arrêt demandé), `abandoned` (le dernier acteur part), `timeout` (`timeLimitSec`), `domain-changed` (le domaine a été changé à chaud : [14](14-rechargement-et-bibliotheque-de-domaines.md)).

**Faisabilité** — `feasible(étape, acteur)` → `{ ok, missing[], details[], candidates[] }` : le rôle est-il tenu ? existe-t-il une entité de classe `on` pour laquelle toutes les `pre` sont vraies ? `missing` liste ce qui manque
(`rôle « Editeur » requis`, `aucun objet de classe « X »`, ou le `preText` / l'expression de chaque précondition non satisfaite). Lisible par un humain (panneau) **et** par un agent (`details` garde l'expression et l'entité). Le moteur
réévalue la faisabilité des étapes actives après chaque action et chaque seconde, et le journal retient la précondition telle qu'elle était **juste avant** l'action.

**Ce qui n'avance pas l'étape active** :

| Cas | Enregistré comme |
|---|---|
| bonne action, mais `post` fausse | `step.attempt` (essai raté) ; l'étape reste active |
| action d'une étape **déjà accomplie** | `step.detour`, `kind: "repeat"` |
| action d'une étape **pas encore active** | `step.detour`, `kind: "out-of-order"` |
| action que **aucune étape** ne prévoit | `step.detour`, `kind: "off-model"` |
| bonne action par quelqu'un qui n'a **pas le rôle** | `step.detour`, `kind: "role"` |

**Réglage accepté mais sans changement** (correctif du lot « correctifs »). Régler une propriété à la valeur qu'elle a déjà (« Trouvé = Oui » sur un objet déjà trouvé par un agent ou un autre participant) est un geste **accepté** (propriétaire, droit, valeur valide) mais qui ne modifie rien : le serveur ne l'enregistre pas comme modification (aucun `param`), ne le diffuse pas et ne prévient pas les machines. Avant le correctif, il disparaissait aussi pour le moteur d'activités : l'étape `Evaluer` ne pouvait pas être accomplie, l'exécution finissait « abandonnée » et la mesure était faussée. **Choix retenu** : le moteur d'activités est prévenu de ce geste (`user.param` avec `unchanged: true`), **uniquement pour accomplir une étape active** :

| Cas d'un réglage sans changement | Résultat |
|---|---|
| une étape **active** attend ce réglage, bon rôle, `post` vraie | l'étape est accomplie ; `step.end` porte `unchanged: true` |
| une étape active l'attend mais `post` fausse | `step.attempt` (avec `unchanged: true`), comme pour un vrai changement |
| aucune étape active ne correspond, ou mauvais rôle | **rien** (pas de détour, pas d'événement) : le comportement d'avant |
| aucune procédure (ou aucun domaine) | **rien** : sans procédure, le comportement observable est celui d'avant |

Effets sur l'analyse : l'exécution de la personne finit en **succès** avec la durée réelle de ses gestes ; son `step.end` compte comme n'importe quel autre. En revanche **aucun événement `param`** n'est enregistré pour ce geste : les décomptes de réglages par objet et par joueur (qui comptent les `param`) ne le voient pas, et c'est voulu — rien n'a changé dans le monde. La colonne `unchanged` n'existe pas dans les CSV ; le champ est visible dans le fichier d'enregistrement brut (`.jsonl`), pour qui veut distinguer un geste « utile » d'un geste qui confirme une valeur déjà posée.

Une étape **bloquée** : active, jamais faisable. Après 30 s : `step.blocked` (+ message `blocked`) ; à la fin de l'exécution, `procedure.end.pending` dit quelles étapes restaient actives, si elles étaient faisables, et ce qui manquait.

## 4. Protocole

**Serveur → joueur concerné** (jamais aux autres) — `step` :

```json
{ "t": "step", "run": "run-3", "procedure": "TrouverLesCibles", "step": "Evaluer", "role": "Participant", "status": "start",
  "actor": { "kind": "human", "id": "u2" }, "desc": "Réglez « Trouvé » sur l’objet que vous tenez.", "action": "setProperty:found",
  "index": 2, "total": 3, "missing": ["tenir l’objet (le sélectionner)"] }
```

`status` : `start` (l'étape devient active ; `missing` si elle n'est pas faisable) · `update` (les conditions manquantes ont changé) · `blocked` (§ 3) · `done` (étape accomplie ; `next`) · `end` (`step: null`, `result` : `success` / `stopped` /
`abandoned` / `timeout`, `durationMs`, `steps`). Un client qui ne connaît pas ces messages les ignore (rien n'en dépend) ; **ils n'existent que si une exécution est en cours**.

**Monitoring** : `/api/state` et les messages `state` portent `activity` : `{ procedures[], runs[], recent[] }` (procédures, exécutions en cours avec acteurs, étape active, état faisable / bloqué, détours ; dernières exécutions terminées).

**API HTTP** (même règle d'accès que l'enregistrement : machine serveur, pas d'autre site, en-tête `X-Requested-With: xr-monitor`) : `GET /api/proc`, `POST /api/proc/start { procedure }`, `POST /api/proc/stop { procedure? }`.
**Administration** : `a:procedure { op: "start" | "stop", id }`.

## 5. Journal (enregistrement)

En tête, le **modèle** des procédures (l'analyse n'en a pas d'autre source) : `{"type":"procedures","procedures":[{ id, mode, entry, steps:[{ id, role, action, on?, next }] }]}`. Puis, avec l'horodatage `ts` de l'horloge du serveur :

| Événement | Champs |
|---|---|
| `procedure.start` | `runId`, `procedureId`, `mode`, `actors:[ActorRef]`, `entry` ; `existing` + `startedAtRun` si l'exécution précède l'enregistrement |
| `step.start` | `runId`, `procedureId`, `step`, `role`, `actor?` (exécution individuelle), `from?`, `pre:{ ok, missing? }` |
| `step.ready` | `step`, `waitMs` : la précondition est devenue vraie après `waitMs` |
| `step.end` | `step`, `role`, `actor` (ActorRef de **celui qui l'a faite**), `entity`, `via`, `unchanged?` (réglage accepté sans changement de valeur : voir § 3), `pre:{ ok, missing? }`, `post:{ ok }`, `durationMs`, `waitMs?`, `attempts?`, `next` |
| `step.attempt` | `step`, `actor`, `unchanged?`, `post:{ ok:false, missing }` |
| `step.detour` | `kind` (`repeat` / `out-of-order` / `off-model` / `role`), `step?`, `actor`, `via`, `property?`, `entity?` |
| `step.blocked` | `step`, `missing`, `sinceMs` |
| `procedure.end` | `status`, `actors`, `durationMs`, `steps`, `detours`, `attempts?`, `pending?:[{ step, role, ready, missing?, sinceMs }]` |

`ActorRef = { kind: "human" | "agent", id }` partout. Ces événements ne portent pas `uid` : un agent n'est pas ajouté à la liste des joueurs.

## 6. Analyse

`analysis.procedures` (absente sans procédure — le JSON, `joueurs.csv` et `selections.csv` sont alors octet pour octet ceux d'avant) :

```text
procedures: { procedures: [ { id, mode, runs, success, successRate, durationSec:{n,mean,min,max}  (réussites seulement), detours, blocked, attempts,
                              stepStats:[ { step, role, started, completed, sec:{…}, waitSec, attempts, blocked, preViolations } ],
                              byActor:[ { actor:{kind,id}, name, runs, success, … } ],   byKind:{ human:{…}, agent:{…} },   runList }, … ],
              runs: [ { runId, procedureId, mode, actors:[{kind,id,name}], status, success, startTs, endTs, durationSec, partial,
                        stepsDone, stepsInModel, order:[étapes dans l’ordre réel], repeated, detours, detourKinds, detourList, attempts,
                        blocked:[{step,role,missing,sec}], preViolations, steps:[{ step, role, actor, startTs, endTs, done, sec, waitSec, ready, attempts, blocked, preOk }] } ],
              runCount, success, successRate, … }
users[i].procedures = { kind, runs, success, failed, totalSec, detours, blocked }        // seulement avec des procédures
```

Les durées viennent des horodatages des événements (jamais d'une horloge). Une exécution sans `procedure.end` (arrêt brutal, fin de l'enregistrement) est `interrupted`. Une exécution commencée avant l'enregistrement est `partial` (sa durée part de son vrai début).

**CSV** : `joueurs.csv` reçoit **à la fin** `actor_kind, proc_runs, proc_success, proc_failed, proc_total_s, proc_detours, proc_blocked` (seulement avec des procédures). Nouveaux : `procedures.csv` (une ligne par exécution : `run_id, procedure, mode,
actor_kinds, actor_ids, actor_names, status, success, start, end, duration_s, steps_done, steps_in_model, order, repeated_steps, detours, detour_kinds, attempts, blocked_steps, pre_violations`) et `steps.csv` (une ligne par étape :
`run_id, procedure, step, role, actor_kind, actor_id, actor_name, start, end, duration_s, wait_s, ready, done, pre_ok, attempts, blocked`). Le monitoring les propose pour les enregistrements qui contiennent des procédures.

## 7. Interfaces

- **Joueur à l'écran** : panneau HTML « Tâche en cours » (procédure, étape *n/N*, rôle, description, ce qu'il faut faire d'abord, barre de progression), puis le résultat 9 s à la fin. `pointer-events: none` : il ne gêne ni la sélection ni la téléportation.
- **Joueur en VR** : carte fixée à la tête (`public/js/hud.js`), en haut à gauche du champ de vision, même contenu. Elle n'est dans aucune liste de cibles du `Raycaster` et son `raycast` est vide : **elle ne peut pas intercepter un rayon**. *Non vérifiée en casque.*
- **Monitoring** : section « Procédures » (▶ Démarrer / ■ Arrêter, exécutions en cours avec le genre de chaque acteur, étape active, faisable / en attente / bloquée, détours) ; analyse : tableaux par procédure, étape, acteur et exécution (ordre réel).

## 8. Agents

Un agent est un `ActorRef { kind: "agent", id }` : `engine.registerAgent(ref)` le déclare, `engine.actorJoined(ref)` lui donne ses exécutions (si son rôle convient), `engine.notify({ kind, entity, actor })` fait avancer ses étapes, `feasible(étape, ref)` lui dit ce
qui manque. Le journal et l'analyse conservent `actor.kind`, et `byKind` compare humains et agents sur la même procédure. Le **moteur d'agents** (perception, buts, communication) est la phase 4 : ici, le socle est testé avec des acteurs simulés.

## 9. Appareil exigé par une étape (lot D)

Une procédure ou une étape peut **exiger un appareil** : `"deviceKinds": ["xr-headset"]` (classes du vocabulaire fermé) et / ou `"requiresCaps": ["pointer:ray6dof"]` (capacités, toutes exigées). Procédure **et** étape se cumulent (classes : intersection ; capacités : union). **Le moteur n'impose rien** : l'étape reste observée.

- **Faisabilité** : un appareil qui ne convient pas rend l'étape *non faisable pour cet acteur* (texte « appareil requis : casque XR (appareil de l'acteur : ordinateur / desktop) » dans `missing` du message `step`) ; `baseOk` / `baseMissing` = sans l'appareil. Un agent ne choisit que des étapes faisables : il reste **bloqué**, avec la raison. Un appareil **non déclaré** ne convient jamais (échec fermé).
- **Accomplie quand même** : si l'acteur fait l'action, l'étape est accomplie et **marquée** : `step.end.device = { ok: false, state, kind, mode, needs, missing }` ; `step.start.device` à l'activation ; événement `step.device` quand l'adéquation change en cours d'étape (ordinateur qui entre en VR) ; `procedure.end.offDevice` = nombre d'étapes faites depuis un appareil qui ne convenait pas. Ces champs n'existent **que** pour une étape qui exige un appareil ; `pre` ne parle pas de l'appareil.
- **Analyse** : chaque procédure est comparée **par classe d'appareil et par mode** (exécutions, réussites, abandons / arrêts / délais, durée d'une réussite, détours, étapes hors appareil) ; les agents qui simulent un appareil forment des lignes à part. Voir [15 § 11.2](15-appareil-utilisateur-systeme.md).
- Exemple rejoué : `docs/guide/exemples/labo-casque` ([guide, chapitre 6 § 8](guide/06-roles-droits-appareils.md#8-comparer-un-poste-et-un-casque-avec-des-participants-simulés-lot-d)). Les procédures n'ont pas de profil XMI : ces champs restent dans le M1 JSON.

## 10. Limites

- Une cible par exécution dans l'exemple ; compter « N cibles » demanderait une fonction d'agrégation dans `expr.js`.
- Observation seulement : pas de refus d'une action hors procédure, `Role.allowedActions` appliqué depuis le lot 2 (hors procédures : [16](16-droits-par-role.md)), règle du propriétaire de `setParam` inchangée.
- Les actions de l'administration ne sont pas observées ; les changements faits par les machines ne font pas avancer d'étape.
- État d'exécution non persisté (redémarrage = repartir de zéro) ; pas d'édition de procédure dans l'administration (le M1 s'écrit par fichiers).
- Import XMI : les `Activity` UML ne sont pas converties.
