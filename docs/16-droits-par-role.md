# 16 — Les droits par rôle (`Role.allowedActions`)

> Lot 2. Jusqu'ici la liste d'actions d'un rôle du modèle était **déclarée, validée, jamais appliquée**. Elle l'est maintenant, au serveur, pour **tout acteur** : joueurs humains, **agents**, administration, monitoring.
> Conception d'ensemble : [06 — métamodèle](06-metamodele-mascaret.md) (§ 20 : réalisé et écarts). Vocabulaire des rôles : [07](07-guide-modelisation-de-domaine.md) · [08](08-profil-uml-et-import-xmi.md).

## 1. La règle (décidée)

| Liste `allowedActions` du rôle | Effet |
|---|---|
| **absente** ou **vide** (`[]`) | le rôle est **sans restriction** : tout est permis |
| **non vide** | **seules** ces actions sont permises |

Pour un acteur qui tient **plusieurs rôles** (ceux de sa session **plus** les affectations de la scène, `assignments` du M0) : une action est permise **si au moins un de ses rôles la permet** (union). Un seul rôle sans restriction suffit pour tout permettre.

- **Sans domaine** (classe implicite `Legacy`, rôles historiques) : **tout est permis**, exactement comme avant.
- Un rôle que le modèle **ne définit pas** n'est pas restreint (même règle que pour le filtrage par genre : `effectiveRoles`).
- Un rôle `actorKind: 'human'` n'est **jamais tenu par un agent** (et inversement) : ses actions ne comptent pas pour lui. Un acteur qui n'a **aucun rôle effectif** ne peut **rien** faire (échec fermé, comme `writableBy` pour une propriété sans rôle).
- Un domaine **sans aucun rôle** ne restreint rien.

La règle est **une seule fonction** : `mayDo(acteur, action, rôles)` dans `public/js/metamodel.js` (module pur, partagé serveur / navigateur / outils), appelée par `Domain.mayDo` → `World.mayDo` côté serveur.

## 2. Le vocabulaire fermé

Les noms sont ceux des messages du protocole (`msg.t`), sauf l'administration (préfixe `a:`) et le monitoring.

| Famille | Actions | Ce qu'elles autorisent |
|---|---|---|
| **Joueurs et agents** (`PLAYER_ACTIONS`) | `select`, `deselect` | prendre / lâcher un objet |
| | `hover`, `point` | diffuser ce que je regarde ; pointer un autre joueur |
| | `setParam` | régler une propriété de l'objet que je tiens (info-bulle) |
| | `setColor`, `rename` | changer ma couleur, mon pseudo |
| | `addObject`, `removeObject` | pupitre 3D (en plus du droit « éditeur », § 4) |
| | `agent` | **envoyer un message** à un agent (FIPA-ACL) — pas « être un agent » |
| **Administration** (`ADMIN_ACTIONS`) | `a:add`, `a:set`, `a:remove`, `a:duplicate` | ajouter, modifier, retirer, dupliquer un objet |
| | `a:settings`, `a:grant`, `a:reset` | réglages de la scène, droit d'éditeur, réinitialisation |
| | `a:model` | importer / supprimer un modèle 3D (message `a:modelDelete` et routes HTTP `/api/admin/models`) |
| | `a:scene` | importer une scène (route HTTP `POST /api/admin/scene`) |
| | `a:procedure`, `a:agent`, `a:generate` | procédures, agents, générateurs |
| | `a:domain` | domaines (lot 1) — **jamais refusé à l'administrateur** (§ 5) |
| **Monitoring** (`MONITOR_ACTIONS`) | `observe` | ouvrir la vue de monitoring (WebSocket « monitor », `/api/state`) |
| | `record` | démarrer / arrêter / supprimer un enregistrement |

**Jamais contrôlés** (`UNCONTROLLED_MESSAGES`) : `hello`, `pose`, `log`, `ping`, `stats`, `mode`. Sans eux il n'y a plus de connexion, de position, de journal ni de mesure : les retirer ne protégerait rien et casserait le client. **La lecture** (export de la scène, liste des enregistrements, téléchargements) n'est pas non plus contrôlée.

### Noms inconnus

Un nom **hors vocabulaire** dans `allowedActions` n'est **pas une erreur** mais un **avertissement** de `validateDomain` (chemin JSON + nom + vocabulaire). Raison : les modèles existants et les XMI importés nomment leurs actions librement (`observer`, `Chercher`, `setProperty:note`…) ; une erreur les rendrait inchargeables. Le serveur **ignore** ce nom. Conséquence **à connaître** : une liste **non vide** sans aucune action connue interdit **tout** à ce rôle ; un second avertissement le dit (« ne pourra rien faire »), et `npm run roles` aussi. Pour ne rien restreindre : **videz la liste**.

## 3. Ce que les listes d'origine contiennent (rien ne change)

`organisationTemplate()` (rétro-modélisation) et l'import XMI sans rôles utilisent **`standardRoles()`** :

| Rôle | Actions |
|---|---|
| `Participant` (tout acteur) | `select`, `deselect`, `hover`, `point`, `setParam`, `setColor`, `rename`, `agent` |
| `Editeur` (humain) | `addObject`, `removeObject` |
| `Admin` (humain) | toutes les actions d'administration (`ADMIN_ACTIONS`) |
| `Moniteur` (humain) | `observe`, `record` |

Un joueur (+ `Editeur` si l'administrateur lui a donné le droit) peut donc faire **exactement** ce qu'il faisait. `domains/*.xrm.json` ont été **régénérés** avec ces listes ; les suites d'équivalence (monde servi avec et sans domaine) passent sans modification.

> **Migration.** Un domaine **dérivé avant le lot 2** (par exemple dans `data/derived/`) porte l'ancienne liste `Participant = [select, deselect, setParam]` : appliquée telle quelle, elle **retirerait** `hover`, `point`, `setColor`, `rename` et `agent` à ses joueurs. Au chargement le journal affiche `Droits (allowedActions) : Participant limité à 3 action(s)…`. Remède : relancer `npm run derive` (ou `npm run xmi`), ou vider / compléter la liste à la main (`npm run roles -- domaine.xrm.json` montre le résultat).

## 4. Articulation avec les autres droits

Les droits **s'additionnent** (il faut **tous** les satisfaire) ; aucun n'en remplace un autre.

| Droit | Où | Portée |
|---|---|---|
| `allowedActions` | `World.mayDo` (lot 2) | **l'action** (« ai-je le droit de sélectionner, de régler… ? ») |
| `Property.writableBy` | `World.mayWrite` → `Domain.mayWrite` (phase 1 ; **lot E** : sur les rôles effectifs, session + scène, § 11) | **une propriété** d'une classe (« puis-je écrire `found` ? ») |
| Règle du propriétaire | `World.setParam` | « je ne règle que l'objet que **je tiens** » (`not-owner`) |
| Droit **éditeur** | `World.isEditor` | donné par l'administrateur (`a:grant`) ; condition du pupitre 3D |

Ordre des refus (celui d'**avant** est conservé, le nouveau vient devant ou derrière selon le cas) :

- `select`, `deselect`, `hover`, `point`, `setParam`, `setColor`, `rename`, `agent` : **`forbidden` d'abord** (avant tout autre contrôle) ; puis, si l'action est permise, les règles habituelles (`busy`, `not-owner`, `invalid`…).
- `addObject`, `removeObject` : **`not-editor` d'abord** (comme avant), **puis** `forbidden` si `allowedActions` ne les liste pas. C'est ce qui garde `not-editor` pour un joueur ordinaire dont `Participant` n'a (normalement) pas `addObject`.

Exemple : un `Participant` sans `select` ne sélectionne jamais, même si une garde du modèle le laisserait faire ; un `Participant` **avec** `setParam` mais sans tenir l'objet reçoit `not-owner`, pas `forbidden`.

## 5. Anti-verrouillage

Une erreur de modèle ne doit jamais enfermer l'administrateur dehors.

- **`a:domain` n'est jamais refusé** à un acteur qui tient le rôle `Admin` (`NEVER_REFUSED`), quelle que soit sa liste (même si elle ne contient aucune action d'administration). C'est la **porte de sortie** : charger un domaine corrigé, ou « aucun » (monde d'origine, sans restriction). Testé de bout en bout (rôle `Admin = ["Chercher"]` : toute action d'administration refusée, `a:domain` accepté).
- L'interface d'administration **observe toujours** (sa WebSocket n'est pas soumise à `observe`) : seule la vue `?role=monitor` l'est.
- Les routes HTTP du monitoring (`/api/rec`, `/api/proc`, `/api/state`) ne distinguent pas la page de monitoring de l'administration (même machine, mêmes garde-fous). Leurs droits sont donc l'**union des rôles `Moniteur` et `Admin`** (`HTTP_MONITOR_ACTOR`) : `record` est refusé seulement si ni l'un ni l'autre ne le liste ; `a:procedure` (démarrer / arrêter une procédure depuis le monitoring) de même.

## 6. Refus

Un refus d'`allowedActions` suit la voie des autres refus, **sans correction silencieuse** :

- au joueur (ou à l'agent) : `{ t: 'deny', id, reason: 'forbidden', action, owner: null }` ; à l'administration : le même `deny` **et** un `admin:error` lisible ; en HTTP : `403 { ok: false, reason: 'forbidden', action }` ;
- au journal : avertissement `Action « select » refusée (forbidden) : les rôles Participant ne la permettent pas` ;
- à l'enregistreur : `{ e: 'deny', uid, obj, reason: 'forbidden', action }` (l'analyse le compte dans `selection.denied`).

Un client obstiné (un `hover` à 15 Hz, par exemple) ne remplit ni le journal ni l'enregistrement : un **seau à jetons** par joueur (10 en rafale, +1 par seconde) limite le **compte rendu**, jamais le **refus**, qui est toujours appliqué et toujours répondu.

Un **agent** agit par le même chemin que les clients (`handleClientMessage`) : ses actions sont soumises aux mêmes listes, il reçoit le même `deny`, le moteur d'agents le compte, et — s'il agissait à la demande d'un joueur — répond `refused / forbidden`.

## 7. Côté client

Le message de bienvenue (`welcome`), `domainChanged` et `perm` portent **`actions`** : la liste effective de l'acteur, triée. **Clé absente = tout est permis** (sans domaine, ou rôle sans restriction : messages identiques à ceux d'avant) ; `[]` = rien.

L'interface ne propose pas ce qui sera refusé (**confort** : le serveur reste l'autorité, un client modifié se fera refuser quand même) :

| Sans… | L'interface |
|---|---|
| `addObject` | pas de pupitre 3D (même avec le droit d'éditeur) |
| `setParam` | info-bulle de l'objet tenu en **lecture seule** (aucun réglage) |
| `select` / `deselect` | le clic ou la gâchette ne part pas (retour sonore et haptique de refus) |
| `hover`, `point` | rien n'est envoyé (le survol local reste visible) |
| `setColor`, `rename` | pastilles de couleur désactivées ; menu et champ de pseudo : rien n'est envoyé |

Écarts assumés : (1) un éditeur qui a `removeObject` **sans** `addObject` n'a **aucune interface** pour retirer (le serveur l'autoriserait) : le pupitre est un seul objet 3D, caché dès que l'ajout manque ; (2) avec `addObject` **sans** `removeObject`, le pupitre est visible et son bouton « Retirer » est refusé au clic (message d'avertissement) au lieu d'être grisé.

## 8. Outils

- **`npm run roles -- domaines/mon-domaine.xrm.json`** : la matrice rôle × action (`✓`, `·`, `tout`), les noms inconnus, les règles (`--json` pour la machine). Code de sortie 0 (valide), 1 (invalide), 2 (usage).
- **`roleMatrix(domaine)`** (`public/js/metamodel.js`) : la même matrice, **pure** : `{ actions, groups, roles: [{ id, actorKind, restricted, allowed ('all' | liste), unknown, can: { action: bool } }], neverRefused }`. Prévue pour le **banc d'essai** (lot 3 : jouer « en tant que » un rôle). `allowedActionsOf(rôles, définitions)` et `actionsOf(acteur, définitions)` donnent, pour un acteur, `null` (tout) ou la liste.
- **XMI** : `allowedActions` fait l'aller-retour (opérations de la classe `«roleClass»`, liste vide comprise) ; l'import **avertit** d'un nom d'action hors vocabulaire (le rapport reprend l'avertissement de la validation). Les rôles ajoutés quand le XMI n'en a pas sont les rôles standard **complets** (`standardRoles()`).
- **Journal** : au démarrage et à chaque changement de domaine, une ligne `Droits (allowedActions) : Participant limité à N action(s)…` (ou « aucun rôle restreint »).

## 8 bis. Niveau « modèle » (lot 3)

Le vocabulaire gagne deux actions, groupe `meta` (`META_ACTIONS`) : **`a:bench`** (lancer le banc d'essai) et **`a:testsession`** (créer un billet de session de test), tenues par le rôle **`MetaAdmin`** (connexion d'administration ouverte avec `?level=meta`). Un rôle `MetaAdmin` que le modèle ne définit pas n'est pas restreint ; `a:domain` reste « jamais refusé » à `Admin`. `roleMatrix` rend le groupe `meta`. Voir [17](17-banc-d-essai-metaadmin.md) § 5.

## 9. Limites (hors périmètre du lot)

- **Appareil** : `allowedActions` ne dépend **pas** de l'appareil (décision : pas d'`allowedActions` par classe d'appareil). Depuis le lot B, `Role.deviceKinds` limite seulement **qui tient** un rôle (§ 10) ; il ne donne jamais un droit de plus.
- **Procédures** : observées sans jamais refuser, sauf une procédure **imposée** (`enforceSteps: true`, lot M2 : [docs/10](10-activites-et-procedures.md) § 11), qui refuse ce qu’aucune étape active n’attend ; l’ordre des contrôles est : droits du rôle (`allowedActions`), puis procédure imposée, puis règles du monde.
- **Granularité** : pas de droit par objet ni par classe autre que `writableBy` ; pas de nom du type `setProperty:found` (utiliser `writableBy`).
- **Actions des agents** : un agent n'a pas d'action propre (`a:*`) ; ses actions sont celles du protocole.
- **Interface** : la mise en lecture seule ou le masquage n'a été vérifié que dans le navigateur de bureau (état du client) ; jamais vu dans un casque.

## 10. `Role.deviceKinds` : tenir un rôle depuis certains appareils (lot B)

Un rôle peut porter `deviceKinds` (classes d'appareil : `computer`, `smartphone`, `tablet`, `xr-headset`, `other`). Un joueur **humain** ne **tient** ce rôle que si son appareil **déclaré** est dans la liste ; sinon le rôle **n'est pas tenu** : il sort de ses rôles effectifs, et **les règles ci-dessus s'appliquent à ce qui reste**. Conséquences, toutes testées :

- **Jamais plus de droits** : on retire un terme de l'union (§ 1). Un rôle à liste **vide** (« tout ») qui n'est pas tenu ne donne **pas** tout : il ne donne rien.
- **Aucun rôle tenu ⇒ aucun droit** (`actions: []` dans `welcome` / `perm`, pas de clé absente), comme pour un acteur sans rôle effectif (§ 1).
- **Appareil non déclaré** (client ancien) : le rôle limité n'est pas tenu. **Agent** et **interfaces** (administration, monitoring) : pas d'appareil, rôle tenu comme avant.
- Le refus est le `forbidden` habituel, avec en plus `cause: 'device'` et `roles` (ceux qui manquent) ; journal et enregistrement l'indiquent (§ 6). `welcome`, `domainChanged` et `perm` portent `inactiveRoles` quand il y en a.

Ce n'est **pas un verrou** : l'appareil est déclaré par le client. Voir [15 § 9](15-appareil-utilisateur-systeme.md).

## 11. `Property.writableBy` lit les rôles effectifs (lot E : correctif)

**Défaut corrigé.** Jusqu’au lot D, `World.setParam` (et l’info-bulle du client) ne lisaient pour `Property.writableBy` que les rôles de **session** (`Participant`, `Editeur`…), alors que `allowedActions` (§ 1) tient compte des rôles que la **scène affecte** (`assignments`, M0). Une propriété réservée à `Operateur`, rôle affecté à tous les joueurs par la scène, n’était donc modifiable par personne (le droit d’agir était là, le droit d’écrire jamais) ; deux exemples contournaient en ajoutant `Participant` à `writableBy`.

**Règle.** `writableBy` se lit sur les **mêmes rôles effectifs** que `allowedActions` : une seule résolution (`World.effectiveRolesOf` → `World.withAssignments` puis `Domain.rolesOf`) :

1. rôles de **session** de l’acteur (ou ceux de la référence d’acteur pour un agent) ;
2. **plus** les affectations de la scène qui le désignent (`any-player`, `any-agent`, `editor`, `admin`, `monitor`, `user:<id>`, `agent:<id>`, `name:<pseudo>`) ; une session de test aux rôles **forcés** n’en reçoit aucune (exactement les rôles demandés) ;
3. puis le filtre du **genre** (un rôle `actorKind: 'human'` n’est jamais tenu par un agent) et de l’**appareil** (`Role.deviceKinds`, lot B : un rôle non tenu depuis cet appareil, ou depuis un appareil non déclaré, ne compte pas).

`World.mayWrite(actor, prop)` applique cette règle ; `World.setParam` **et** `World.checkPatch` (patch d’administration `a:set`) l’utilisent. **L’ordre des contrôles est inchangé** : objet inconnu → règle du propriétaire (`not-owner`) → propriété inconnue (`invalid`) → **rôle** (`forbidden`, `writableBy`) → **capacité** (`editableOn`, lot C : `forbidden` / `cause: 'capability'`, donnée seulement si le rôle l’aurait permis) → valeur. La règle du propriétaire et `editableOn` restent des contrôles à part.

**Jamais plus de droits qu’avant que la scène ne l’ait décidé.** Une affectation ne fait qu’**ajouter** des rôles : tout ce qui était permis le reste (test de monotonie). Rien n’est élargi ailleurs : l’affectation d’un autre joueur, d’un autre rôle ou d’un rôle de genre contraire n’ouvre rien ; un rôle non tenu depuis l’appareil ne compte pas. **Équivalence** : sans affectation de scène, ou sans domaine, `World.mayWrite` est identique à `Domain.mayWrite` d’avant (grille de 80 acteurs × 7 propriétés).

**Côté client.** `welcome`, `domainChanged` et `perm` portent `effectiveRoles` (les rôles effectifs ci-dessus) **seulement quand ils diffèrent de `roles`** ; absent sinon (messages identiques à ceux d’avant, sans domaine ou sans affectation ni rôle à appareil). L’info-bulle propose les propriétés selon `me.effectiveRoles ?? me.roles` ; le banc d’essai dynamique choisit ses propriétés de la même façon. Le serveur reste l’autorité (c’est un confort d’interface).

**Exemples.** `labo-interaction` et `labo-casque` n’ont plus `Participant` dans `writableBy` : la scène donne `Operateur`, et c’est tout. Les empreintes d’agents du guide (`26fcf322`, `615ff158`) sont **inchangées**. Tests : `test/writableby.test.mjs` et `test/writableby-e2e.test.mjs` (échouent sans le correctif). Voir aussi [15 § 12.8](15-appareil-utilisateur-systeme.md).

**Non corrigé** : un refus d’écriture dû à un rôle non tenu depuis l’appareil ne porte pas la cause `device` (seul le refus d’une **action**, § 6, l’explique) ; le message dit la liste des rôles autorisés.
