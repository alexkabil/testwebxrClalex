# 14 — Rechargement à chaud et bibliothèque de domaines (lot 1)

Jusqu'à la phase 5, un domaine (modèle M1 `.xrm.json` + scène M0 `.xrs.json`) ne se chargeait qu'**au démarrage** (`DOMAIN=…`) : pour en changer — ou pour voir le résultat d'une modification faite à la main —
il fallait arrêter le serveur et déconnecter tout le monde. Le **lot 1** permet de **lister, valider, charger, recharger et retirer** un domaine **pendant que le serveur tourne**, depuis l'administration. Les joueurs
**restent connectés** ; seul ce qui dépend du domaine est reconstruit. C'est le pivot des chantiers suivants (éditeur graphique du M1, multi-domaines).

Conception et écarts : [06 § 18](06-metamodele-mascaret.md). Code : `server/domainhost.js` (l'hôte), `server/domainlib.js` (la bibliothèque), `World.candidate` / `World.adopt` (`server/world.js`).

## 1. En pratique

Administration (`http://localhost:8080/admin`) → encadré **« Domaine »** (à gauche) → **Domaines…** :

- le **domaine en service** (ou « aucun domaine — monde d'origine »), son nombre de classes et d'objets ;
- la **bibliothèque** : un domaine par ligne, **✓ valide** ou **✗ invalide** (avec le fichier, le chemin JSON et la cause), son contenu (classes, objets, procédures, agents, générateurs), les avertissements ;
- **Valider** : revalide les fichiers (modèle, scène, générateurs exécutés, machines compilées) **sans rien changer** ;
- **Charger** (ou **Recharger** si c'est le domaine en service), **Recharger le domaine en service** (après modification d'un fichier à la main), **Sans domaine** (monde d'origine : 24 objets, aucune classe) ;
- au changement : *repartir de l'état initial du domaine* (défaut) ou *garder les objets actuels* ; case **« même pendant un enregistrement »** ;
- une **confirmation explicite** précède tout changement : *« le monde actuel sera REMPLACÉ… une sauvegarde est faite avant… procédures terminées, agents retirés, sélections libérées, les joueurs restent connectés »* ;
- les **sauvegardes** déjà faites (identifiant, de → vers, objets).

Le monitoring affiche le **domaine courant** dans son en-tête.

## 2. Réglages (variables d'environnement)

| Variable | Rôle | Défaut |
|---|---|---|
| `DOMAINS_DIR` | dossiers de la bibliothèque, séparés par `;` (Windows) ou `:` (ailleurs) ; relatifs à la racine du projet | `domains/` |
| *(automatique)* | `<DATA_DIR>/derived/` est toujours ajouté : c'est là que `npm run derive` et `npm run xmi` écrivent leurs sorties | — |
| `DOMAIN_BACKUPS` | nombre de sauvegardes de monde gardées | 10 |
| `DOMAIN_RESET=1` | **au démarrage** avec `DOMAIN` : repartir de l'état initial du domaine au lieu de relire `world.json` (l'ancien est sauvegardé d'abord) | — |

`DOMAIN` et `DOMAIN_SCENE` gardent leur sens. **Sans `DOMAIN`, et tant qu'aucun changement n'est demandé, le serveur se comporte exactement comme avant.**

## 3. La bibliothèque

Un domaine de la bibliothèque est un fichier `nom.xrm.json` d'un dossier configuré ; sa scène est `nom.xrs.json` **dans le même dossier**. Son **identifiant** est `<étiquette du dossier>/<nom>`, par exemple `domains/monde-agents`
(deux dossiers de même nom donnent `domains` et `domains-2`).

**Aucun chemin libre ne vient du réseau.** L'administrateur ne désigne un domaine que par cet identifiant, et le serveur **ne l'assemble jamais en chemin** : il lit les dossiers configurés, construit la liste, et cherche l'identifiant *dans cette liste*.
`../domains/x`, `domains\..\x`, `C:\x`, un chemin absolu, un identifiant vide, long ou qui n'est pas du texte : **inconnus** (`unknown-domain`). De plus :

- seuls les **fichiers ordinaires** `*.xrm.json` **du dossier** sont vus (pas de sous-dossier, pas de `.bak`, pas de nom à espaces) ;
- un **lien symbolique** n'est suivi que s'il reste **dans le dossier** : le chemin réel (`realpath`) est comparé à celui du dossier, avant la lecture ;
- la **taille** d'un fichier est bornée à **2 Mo**, contrôlée avant la lecture **et** pendant (un fichier qui grossit entre-temps est refusé) ;
- les erreurs désignent `dossier/fichier`, jamais un chemin absolu.

**Validation** : le même chargement complet que le démarrage — modèle (M1), scène (M0), générateurs exécutés, machines à états compilées. Une entrée « ✓ » est donc un domaine que le serveur **sait charger**. Le rapport est mis en cache tant que les deux fichiers
(date, taille) ne changent pas : une modification à la main est vue à la liste suivante. Le domaine du démarrage (`DOMAIN=` vers un fichier **hors** bibliothèque) se recharge aussi (chemins connus du serveur, mêmes bornes de taille), mais n'est pas listé.

## 4. Ce que fait un changement

`host.change({ op: 'load' | 'reload' | 'none', id?, state?, force? })`. **Tout ce qui peut échouer se fait AVANT** ; l'étape qui modifie le serveur est faite d'affectations.

| # | Étape | Si ça échoue |
|---|---|---|
| 1 | résoudre l'identifiant, charger et valider le nouveau domaine (modèle, scène, générateurs, machines) | `unknown-domain` / `invalid-domain` : **rien n'a changé** |
| 2 | un enregistrement est-il en cours ? sans `force` : refus | `recording-active` : rien n'a changé |
| 3 | construire **à part** un monde candidat (`World.candidate`) et les nouveaux moteurs (`createEngines`) : aucun effet sur l'actuel | `invalid-domain` / `internal` : rien n'a changé |
| 4 | **sauvegarder** le monde actuel (`backups/<horodatage>/`) | `backup-failed` : rien n'a changé |
| 5 | arrêter les moteurs en cours : procédures terminées (statut `domain-changed`), agents retirés (`leave`), sélections libérées, survols effacés | chaque étape est isolée et journalisée |
| 6 | `world.adopt(candidat)` : domaine, objets, réglages ; **les joueurs, droits d'éditeur et couleurs restent** ; le compteur d'ids ne redescend jamais | — |
| 7 | mettre en service les nouveaux moteurs ; `world.json` est réécrit (il porte `domain: <nouvel id>`) | **retour arrière** (ci-dessous) |
| 8 | annoncer : `domainChanged` à chaque joueur (ses rôles, son droit d'édition), `admin:init` neuf + `admin:domain` aux administrateurs ; journal serveur | — |
| 9 | démarrer : agents de la scène (`autoStart`), procédures à démarrage automatique pour les joueurs présents | — |

**Retour arrière.** Si une erreur *inattendue* survient aux étapes 5 à 7 (après la validation), le serveur remet l'ancien domaine **et l'ancien monde** (reconstruits depuis l'état mémorisé avant le changement), journalise l'incident et répond `internal` avec `rolledBack: true`.
Les sauvegardes restent. C'est du code défensif : aucun cas réel n'a été rencontré ; il est exercé par un test à panne simulée.

Les **joueurs humains restent connectés** (même socket, même identifiant `u<n>`, même couleur). Un **agent** est un joueur virtuel du domaine précédent : il est retiré (ses autres joueurs voient `leave`) ; ceux du nouveau domaine entrent **après** l'annonce (`join`).
Les **administrateurs** et moniteurs restent connectés.

### 4.1 État du monde : `state`

| `state` | Effet |
|---|---|
| `scene` (défaut) | **repartir de l'état initial du domaine** : la scène M0 + `generate[]` ; sans domaine, les 24 objets d'origine ; les réglages (zone navigable…) sont ceux de la scène |
| `keep` | **garder les objets et réglages actuels**, ramenés dans les classes du nouveau domaine (`World.candidate(domain, { keepFrom })` : classe inconnue → Legacy avec une remarque, valeurs invalides ramenées dans leur classe). Utile pour recharger un modèle modifié sans perdre une scène éditée |

Dans les deux cas, **l'état d'exécution** (états des machines, procédures, agents) **repart de zéro** : c'est la décision n° 5 du [document 06 § 9](06-metamodele-mascaret.md) (« repartir de l'état initial »), inchangée.

### 4.2 Lien avec `world.json` — et l'écart avec la décision n° 5

Avant le lot 1, avec `DOMAIN`, le serveur relisait `world.json` s'il existait : une scène éditée survivait au redémarrage, et le seul moyen de repartir de la scène du domaine était de **supprimer le fichier à la main** (écart signalé en phase 1 et dans le [résumé des phases](13-resume-des-phases.md) § 4.1).
Désormais :

- `world.json` porte `domain: <id>` (depuis la phase 1) ; **un changement à chaud le réécrit immédiatement** avec le nouvel id : ce qui tourne et ce qui est sur le disque restent cohérents ;
- **`DOMAIN_RESET=1`** (au démarrage) est le pendant explicite de `state: "scene"` : le monde repart de l'état initial du domaine, et l'ancien `world.json` est **sauvegardé dans `backups/` avant d'être ignoré** (jamais de perte silencieuse) ;
- sans `DOMAIN_RESET`, le comportement d'avant est **inchangé** (la scène éditée survit) ; si `world.json` a été écrit pour un autre domaine, le serveur le dit et propose `DOMAIN_RESET=1` ou un changement à chaud ;
- redémarrer **sans** `DOMAIN` après être passé à chaud à un domaine B : le serveur relit `world.json` (objets de classes de B) ; ses classes sont inconnues, ces objets deviennent **Legacy** (remarque dans le journal). Pour repartir des 24 objets d'origine : changer à chaud vers « Sans domaine ».

## 5. Sauvegardes

Avant **tout** changement accepté (et avant un `DOMAIN_RESET`), le monde **en mémoire** (pas le fichier, que la sauvegarde différée peut laisser en retard) est écrit dans `DATA_DIR/backups/<AAAAMMJJ-HHMMSS-mmm>/` :

- `world.json` : le monde **tel qu'il était** (même format que `data/world.json` : objets édités, réglages, droits d'éditeur) ;
- `meta.json` : l'opération, l'état demandé, le domaine de départ et d'arrivée (id, nom, fichiers), le nombre d'objets.

Les **10 dernières** sont gardées (`DOMAIN_BACKUPS`) ; l'élagage ne touche qu'aux dossiers dont le nom est un identifiant de sauvegarde (et nettoie une écriture interrompue). L'écriture est atomique (dossier temporaire puis renommage).
Si la sauvegarde échoue, le changement est **refusé** (`backup-failed`).

**Ce que la sauvegarde couvre — et ne couvre pas.** « La scène éditée » est le monde (`world.json`) : c'est la seule donnée qui n'existe nulle part ailleurs. Les fichiers M1 / M0 sont des fichiers texte du développeur (gérés par git) et ne sont pas copiés ; les modèles `.glb` sont dans `data/models/`
et ne sont jamais supprimés par un changement de domaine. **Restaurer une sauvegarde** (correctif du lot « correctifs ») : voir le § 5 bis. La procédure manuelle (arrêter le serveur, copier `backups/<id>/world.json` sur `data/world.json`) reste possible mais n'est plus nécessaire.

### 5 bis. Restaurer une sauvegarde du monde

Dans **Domaines…** (administration), sous la liste des domaines : une liste des sauvegardes (la plus récente d'abord : identifiant, domaine, nombre d'objets, opération qui l'a provoquée) et le bouton **Restaurer une sauvegarde…**. Une **fenêtre de confirmation** dit ce qui sera remplacé (objets actuels → objets de la sauvegarde), dans quel domaine, et qu'une sauvegarde du monde actuel est faite avant. Message WebSocket : `{ t: 'a:domain', op: 'restore', id: '<identifiant de sauvegarde>', force? }` ; HTTP : `POST /api/admin/domain` avec le même corps (statuts : 404 `unknown-backup` / `unknown-domain`, 422 `invalid-backup` / `invalid-domain`, 400 `invalid-request`, 409 `recording-active`).

- **Ce qui est remis** : les objets, les réglages du monde (zone navigable, mode de sélection, mélange des couleurs, pupitre) (le compteur d'identifiants, lui, ne redescend jamais), tels qu'ils étaient ; dans **le domaine pour lequel la sauvegarde a été écrite** (le champ `domain` de son `world.json` ; absent = le monde d'origine). Ce domaine doit être **dans la bibliothèque** : s'il n'y est plus, la restauration est refusée (`unknown-domain`) et le message dit lequel ajouter. Si c'est le domaine en service, il est relu depuis ses fichiers, comme « Recharger ».
- **Sauvegarde préalable** : comme tout changement, la restauration écrit d'abord le monde **actuel** dans une nouvelle sauvegarde (`meta.json` : `op: "restore"`, `restoredFrom: "<id>"`). Une restauration se défait donc en restaurant cette nouvelle sauvegarde. La sauvegarde qu'on restaure n'est jamais supprimée par l'élagage de cette occasion (la liste peut dépasser `DOMAIN_BACKUPS` d'une unité).
- **Tout ou rien** : l'identifiant doit être celui d'un dossier de `backups/` (jamais un chemin : `invalid-request`) ; la sauvegarde doit exister (`unknown-backup`), être lisible, faire au plus 32 Mo et contenir une liste d'objets (`invalid-backup`). Le domaine est chargé et validé, le monde candidat et les moteurs sont construits **avant** de toucher à quoi que ce soit ; un refus ne modifie ni le monde, ni les moteurs, ni les sauvegardes.
- **Le reste est comme un changement de domaine** : refusée pendant un enregistrement sauf « même pendant un enregistrement » (événement `domain.change`, `op: "restore"`) ; procédures en cours terminées (`domain-changed`), agents retirés, sélections libérées ; les joueurs restent connectés ; `a:domain` n'est jamais refusé à l'administrateur (anti-verrouillage inchangé : aucun droit nouveau n'est créé ni retiré).
- **Ce que la restauration ne rend pas** : les droits d'éditeur accordés depuis (ils restent ceux d'aujourd'hui, comme pour un changement de domaine), les fichiers M1 / M0 et les modèles `.glb` (jamais sauvegardés ici), l'état des machines et des procédures (non persisté).

## 6. Enregistrement en cours

Un enregistrement (monitoring) décrit **un monde** : sa tête contient la scène et les procédures du début. Le comportement choisi :

- **par défaut, le changement est refusé** (`recording-active`, HTTP 409) avec un message qui dit quoi faire (arrêter l'enregistrement, ou l'option) ;
- avec **`force`** (case « même pendant un enregistrement »), le changement a lieu et l'enregistrement **continue** :
  - les procédures qui s'arrêtent écrivent `procedure.end` avec le statut `domain-changed` ; les agents retirés écrivent `leave` ; les sélections ouvertes sont closes par `deselect` (`cause: "domain-change"`), les survols par `hover` vide ;
  - un événement **`domain.change`** `{ op, state, from, to, backup, objects: [{id, label}] }` marque l'instant ;
  - les procédures du nouveau domaine sont ajoutées à l'en-tête (`{type:"procedures"}`, une seconde ligne ; l'analyse **fusionne** par identifiant).

**L'analyse ne casse pas** (`test/domain-reload-e2e.test.mjs` § 7) : `analysis.domainChanges` liste les changements (absent sinon : sans changement de domaine, rien n'est ajouté), les libellés du nouveau monde sont connus, une procédure interrompue est comptée **non réussie**.
*Limite* : les identifiants d'objets (`obj-0`…) sont **réutilisés** par le nouveau monde ; l'analyse garde un seul libellé par identifiant (celui du dernier monde) : après un changement, les sélections *antérieures* d'un `obj-3` portent le libellé du *nouveau* `obj-3`. Pour une étude propre, **enregistrez séparément avant et après**.

## 7. Protocole

### Administrateur → serveur (WebSocket `?role=admin`)

`{ t: 'a:domain', op, id?, state?, force? }` — `op` : `list` · `validate` (+ `id`) · `load` (+ `id`) · `reload` · `none` · `restore` (+ `id` de sauvegarde) · `backups`. `state` : `scene` (défaut) ou `keep`. `force` : booléen.

### Serveur → administrateur

| Message | Contenu |
|---|---|
| `admin:domain` (réponse, `op` = celui demandé) | `list` : `{ ok, current, library: [rapport…], dirs, backups, keepBackups }` · `validate` : `{ ok, report }` · changement accepté : `{ ok, changed: true, op, state, from, to, backup, objects, stopped: {runs, agents, released}, notes, warnings, forced, ms }` · **refus** : `{ ok: false, reason, message, errors?: [{file, path, msg}] }` |
| `admin:domain` `op: 'changed'` | diffusé à **tous** les administrateurs après un changement : `{ current, info }` |
| `admin:init` | renvoyé après un changement (objets, réglages, domaine, agents, générateurs) : l'administration repart d'un état neuf (historique ↶ ↷ vidé) |

`reason` : `invalid-request` (400) · `unknown-domain` (404) · `invalid-domain` (422) · `recording-active` (409) · `no-domain` (409, `reload` sans domaine) · `backup-failed` (500) · `internal` (500).

### API HTTP (loopback ; en-tête `X-Requested-With: xr-admin` pour POST, comme le reste de l'administration)

| Requête | Effet |
|---|---|
| `GET /api/admin/domain` | = `a:domain list` |
| `POST /api/admin/domain` `{ "op": "validate" \| "load" \| "reload" \| "none" \| "restore", "id"?, "state"?, "force"? }` | = le message du même nom ; le statut HTTP suit `reason` |

L'accès reste **réservé à la machine serveur** (ou `ALLOW_REMOTE_ADMIN=1` + `ADMIN_TOKEN`) ; un site web tiers ne peut ni appeler l'API ni ouvrir la WebSocket (en-tête personnalisé, contrôle d'`Origin`).

### Serveur → joueurs

`domainChanged` : `{ domain: <describe()>, objects, settings, states, roles, canEdit, serverTime, change: { op, state, from, to, toName } }` — même contenu que les champs dépendant du domaine de `welcome`, **sans** identité ni liste de joueurs.
`step` avec `status: 'end'`, `result: 'domain-changed'` ferme la « Tâche en cours ». `leave` / `join` pour les agents. L'événement du journal serveur « Domaine en service… » est diffusé aux joueurs.
Les moniteurs reçoivent `domain: { id, name, classes }` dans l'état (`/api/state`), **absent sans domaine**.

## 8. Client joueur

À `domainChanged`, `public/js/main.js` **reste connecté** et reconstruit : les classes (info-bulle d'édition **générée** depuis les propriétés de la classe de l'objet tenu ; l'objet tenu a été libéré), les **boutons « Ajouter » du pupitre 3D** (un par classe instanciable, avec ses pages au-delà de 9), le compteur,
les **objets**, les états de machines, les rôles et le droit d'édition, le panneau **« Tâche en cours »** (vidé ; celles du nouveau domaine arrivent par `step`), les survols. Un message du journal dit quel domaine est en service ; en VR, un toast.

## 9. Limites et ce qui n'est pas fait

- **Restaurer une sauvegarde** : bouton ajouté par le lot « correctifs » (§ 5 bis) ; jamais vu dans un casque, ni avec un domaine dont les fichiers ont changé depuis la sauvegarde au-delà de ce que `keep` ramène (classe absente → Hérité).
- **Un seul monde** à la fois ; pas de multi-domaines ni de fusion de domaines.
- Les **agents** retirés ne sont pas « migrés » : ceux du nouveau domaine démarrent de zéro. Les procédures interrompues ne reprennent pas.
- **Fichiers énormes / liens** : bornés et confinés ; **jamais testé** sous Linux ou macOS (le test de lien symbolique s'ignore si le système l'interdit ; sous Windows, il faut les droits de création de lien).
- Le changement est **synchrone** (le serveur ne traite rien d'autre pendant ces quelques millisecondes à dizaines de ms ; 24 objets, 3 agents). Non mesuré avec 200 objets et beaucoup de joueurs.
- **Casque** : le changement n'a pas été vu dans un casque ; vérifié dans le navigateur intégré (copie de `data/`) et par des clients simulés.

## 10. Tests

| Suite | Vérifie |
|---|---|
| `test/domain-reload.test.mjs` (95) | lecteur borné et confiné ; bibliothèque (liste, identifiants, `..`, absolu, cache, deux dossiers) ; sauvegardes (bornage, collision, élagage prudent) ; `World.candidate` / `adopt` ; **hôte avec les vrais moteurs** : sans domaine → A → B → sans domaine, procédures `domain-changed`, agents retirés, sélections libérées ; 11 demandes invalides sans effet ; panne à la mise en service (retour arrière) ; sauvegarde impossible ; enregistrement (refus / `force`) ; `validate`, `status`, `reload`, `keep` ; analyse |
| `test/domain-reload-e2e.test.mjs` (99) | serveur éphémère, joueurs et administrateur par WebSocket : bibliothèque (valides, cassé, sans scène, générateur impossible, énorme, lien symbolique) ; A → B → A et « sans domaine » **sans couper les joueurs** ; `domainChanged` (classes, rôles, états) ; agent qui part et revient ; procédure terminée `domain-changed` ; sélection libérée ; **14 changements invalides** (identifiants piégés compris) avec monde, agents, procédures, `world.json` et sauvegardes **strictement inchangés** ; HTTP (statuts) ; sauvegardes bornées (11 changements, 4 gardées) ; enregistrement (refus, `force`, `domain.change`, analyse, CSV) ; rechargement d'un fichier modifié, puis cassé, puis réparé ; état `keep` ; `DOMAIN_RESET=1` ; domaine du démarrage hors bibliothèque |
