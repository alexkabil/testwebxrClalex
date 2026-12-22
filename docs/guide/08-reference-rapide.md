# 8 — Référence rapide

[← Guide](../00-guide-utilisateur.md) · précédent : [7f — De la description à l’analyse](07f-de-la-description-a-l-analyse.md) · suivant : [9 — Dépannage](09-depannage.md)

Tout ce qui suit se trouve dans le code et la documentation ; les commandes ont été exécutées pour ce guide (voir les chapitres) sauf mention contraire.

## 1. Commandes `npm run …`

Toutes se lancent depuis le dossier du projet. `npm start` et `npm test` n’ont pas besoin de `run`. Les arguments après `--` sont transmis à l’outil (`npm run bench -- domains/monde-agents.xrm.json`). La liste fait foi : la section `scripts` de `package.json` (le test du guide vérifie que chaque commande citée dans le guide existe).

**Lancer**

| Commande | Ce qu’elle fait |
|---|---|
| `npm install` | installe les dépendances (`three`, `ws`, `selfsigned` ; `marked` et `mermaid` pour la documentation HTML) |
| `npm start` | lance le serveur (HTTPS 8443, HTTP 8080) |
| `npm run dev` | comme `npm start`, mais relance le serveur à chaque modification du code (`node --watch`) ; pour le développeur de l’application |

**Outils sur un domaine** (aucun ne touche au monde en cours, aucun n’appelle le réseau)

| Commande | Ce qu’elle fait |
|---|---|
| `npm run bench -- <domaine.xrm.json>` | banc d’essai d’un domaine, couche par couche ([7d](07d-tester-un-domaine.md), [7f](07f-de-la-description-a-l-analyse.md)) ; `--static`, `--json`, `--layers`, `--quiet` ; code de sortie 0 / 1 / 2 |
| `npm run roles -- <domaine.xrm.json>` | matrice des droits rôle × action ([chapitre 6](06-roles-droits-appareils.md)) ; `--json` |
| `npm run derive` | rétro-modélise un monde en domaine et le vérifie ; `--default`, `--dry`, `--verify <modèle> <scène>` ([chapitre 5](05-environnements-domaines.md)) |
| `npm run derive:example` | régénère `domains/monde-initial.*` (si le monde d’origine du serveur change ; développeur) |
| `npm run xmi -- <fichier.xmi>` | importe un modèle UML en domaine ; `--export <domaine>` fait l’inverse |
| `npm run generate -- <modèle> [scène] --seed N` | exécute les générateurs d’une scène hors serveur ; `--dry`, `--out`, `--scene-out` ([7c](07c-environnement-reproductible.md)) |

**Génération assistée par un modèle de langage** (l’application **n’appelle aucun modèle** : vous copiez et collez ; [chapitre 5](05-environnements-domaines.md) § 7, [7f](07f-de-la-description-a-l-analyse.md), [docs/18](../18-generation-assistee.md))

| Commande | Ce qu’elle fait |
|---|---|
| `npm run m2-schema` | écrit le **schéma JSON** du métamodèle (domaine et scène), dérivé des constantes du code ; `-- --out <dossier>` pour des fichiers |
| `npm run llm-prompt -- --fichier description.txt --out consigne.txt` | fabrique la **consigne** à coller dans l’assistant (ou `-- "description"`) ; `--schema`, `--exemples` |
| `npm run llm-check -- reponse.txt` | **vérifie** la réponse collée (extraction bornée, gardes, validateurs, banc statique), écrit le **retour d’erreurs** (`--retour`) et, si valide, le domaine et la scène (`--out`) ; `--json`, `--sans-banc`, `--pas-d-ecriture` |
| `npm run llm-eval -- <dossier-de-cas>` | **mesure** un jeu de cas (taux de réussite au 1er essai, après réparation) ; sans dossier, affiche l’usage. Sur le jeu livré (`docs/guide/exemples/generation`) : 9 cas, 2 valides au 1er essai, 6 après réparation, 3 hostiles refusés — des réponses **écrites à la main**, qui ne mesurent aucun vrai modèle |

**Documentation**

| Commande | Ce qu’elle fait |
|---|---|
| `npm run docs` | écrit toute la documentation en pages HTML dans `docs-html/` (hors Git) : menu, recherche, diagrammes ; vérifie tous les liens et ancres, sans réseau ; ajoute les pages de **diagrammes générés** ([§ 7](#7-diagrammes-générés)) |
| `npm run diagrams -- <domaine.xrm.json>` | écrit les **diagrammes** d’un domaine (classes, machines à états, procédures) en Markdown + Mermaid ; `-- --m2` (métamodèle), `-- --components` (modules du code), `--out <page.md>` ; refuse un domaine invalide ([§ 7](#7-diagrammes-générés)) |

**Tests** — `npm test` lance les **50 suites** à la suite (47 pour l’application et ses outils, plus trois pour la documentation : ce guide, l’exemple du guide de l’auteur et la documentation HTML), de plusieurs minutes ; il sort avec le code 0 si tout est vert. Chaque suite se lance seule (`node test/<nom>.test.mjs`) ou par son script :

| Commande | Ce qu’elle vérifie |
|---|---|
| `npm test` | les 50 suites |
| `npm run test:analysis` | l’analyse des enregistrements |
| `npm run test:metamodel` · `test:domain` · `test:xmi` | le métamodèle, le chargement d’un domaine, l’import XMI (documents hostiles compris) |
| `npm run test:expr` · `test:behavior` · `test:equivalence` | le langage d’expressions, les machines à états, « même scénario avec et sans domaine » |
| `npm run test:activity` · `test:agents` · `test:generators` | procédures, agents, générateurs (unitaires et de bout en bout) |
| `npm run test:domain-reload` | rechargement à chaud et bibliothèque de domaines |
| `npm run test:system` · `test:device-model` · `test:interaction` · `test:procedure-device` | l’appareil : détection, dans le modèle (`devices[]`, `Role.deviceKinds`, `hasCap`), interaction par appareil, procédures et agents par appareil |
| `npm run test:permissions` · `test:writableby` | droits par rôle (`allowedActions`) et `writableBy` sur les rôles effectifs |
| `npm run test:representation` | qualité du rendu par appareil |
| `npm run test:bench` | banc d’essai et sessions de test |
| `npm run test:correctifs` | les sept défauts du lot « correctifs » |
| `npm run test:m2-schema` · `test:llm` | schéma JSON du métamodèle ; génération assistée (outils, réponses hostiles) |
| `npm run test:constraints` · `test:procedure-enforce` · `test:actions3d` | contraintes imposées (M1), procédures imposées (M2), actions 3D (M3) |
| `npm run test:diagrams` | les diagrammes générés : échappement des textes du modèle, déterminisme, couverture du métamodèle, chaque domaine d’exemple dessiné |
| `npm run test:guide` · `test:guide-auteur` · `test:docs` | ce guide (commandes citées, chemins, liens, images, extraits JSON, exemples) ; l’exemple du [guide de l’auteur](../auteur/00-lisez-moi.md) rejoué sur un vrai serveur (comportements, rôles, mesure) ; la documentation HTML |

Trois suites n’ont pas de script `test:*` : l’administration (`test/admin.test.mjs`), l’enregistrement (`test/recording.test.mjs`) et le confort (`test/qol.test.mjs`) ; `npm test` les lance.

## 2. Variables d’environnement

En PowerShell : `$env:NOM = "valeur"` avant `npm start`. Aucune n’est obligatoire.

| Variable | Rôle | Défaut |
|---|---|---|
| `HTTPS_PORT` | port HTTPS (jeu, pour les appareils du réseau) | `8443` |
| `HTTP_PORT` | port HTTP (administration, monitoring, test local ; redirige vers HTTPS depuis le réseau) | `8080` |
| `BIND_HOST` | adresse d’écoute | `0.0.0.0` (toutes les interfaces) |
| `DATA_DIR` | dossier des données | `data/` du projet |
| `DOMAIN` | fichier modèle `.xrm.json` du domaine à charger | aucun (monde d’origine) |
| `DOMAIN_SCENE` | fichier scène `.xrs.json` (sinon : même nom de base que `DOMAIN`) | — |
| `DOMAINS_DIR` | dossiers de la bibliothèque (séparés par `;` sous Windows) | `domains/` |
| `DOMAIN_RESET` | `1` : repartir de l’état initial du domaine au démarrage (l’ancien monde est sauvegardé) | — |
| `DOMAIN_BACKUPS` | nombre de sauvegardes de monde gardées | 10 |
| `ALLOW_REMOTE_MONITOR` | `1` : ouvre le monitoring et l’enregistrement au réseau (**sans authentification**) | refusé hors machine serveur |
| `ALLOW_REMOTE_ADMIN` + `ADMIN_TOKEN` | les deux ensemble : ouvre l’administration au réseau avec un jeton (`/admin?token=…`) | refusé hors machine serveur |

(`XR_SANDBOX` est réservée au serveur éphémère du banc d’essai : ne la définissez jamais.)

**Ports.** 8443 (HTTPS) pour les joueurs, 8080 (HTTP) pour l’administration et le monitoring ; au besoin `HTTPS_PORT` / `HTTP_PORT`. Un port déjà pris arrête le serveur avec un message qui nomme le port et la variable à changer (code 1 ; voir le [dépannage](09-depannage.md)).

## 3. Le dossier `data/`

Variable `DATA_DIR` ; **ignoré par git** ; à sauvegarder vous-même si vous y tenez.

| Contenu | Sauvegardé ? |
|---|---|
| `world.json` | **oui** : le monde (objets, réglages, droits d’éditeur), écrit automatiquement ; **sans les sélections** (elles ne survivent pas à un redémarrage) |
| `models.json`, `models/m-xxxxxxxx.glb` | **oui** : la bibliothèque de modèles importés |
| `recordings/` | **oui** : `index.json`, et pour chaque session `<id>.jsonl` (événements bruts) et `<id>.analysis.json` (analyse) |
| `backups/<horodatage>/` | **oui** : copies du monde avant chaque changement de domaine (`world.json` + `meta.json`), les 10 dernières |
| `derived/` | **oui** : domaines écrits par `npm run derive` et `npm run xmi` ; fait partie de la bibliothèque |
| *état d’exécution* | **non** : machines à états, procédures en cours, agents, billets de test, sélections, connexions — tout cela repart de zéro au redémarrage |

Aussi : `certs/` (certificat auto-signé, ignoré par git) et `domains/` (exemples versionnés, hors de `data/`).

## 4. Adresses HTTP utiles

Toutes réservées à la machine serveur (`403` sinon). Les requêtes qui modifient demandent l’en-tête `X-Requested-With` (`xr-monitor` pour le monitoring, `xr-admin` pour l’administration).

| Requête | Effet |
|---|---|
| `GET /api/state` | état courant (clients, objets, procédures) |
| `GET /api/rec` · `POST /api/rec/start` `{ "name": "…" }` · `POST /api/rec/stop` | enregistrements |
| `GET /api/rec/<id>/analysis` · `analysis.csv` · `selections.csv` · `procedures.csv` · `steps.csv` · `raw` | résultats d’une session (`?excludeTest=1` exclut les sessions de test). `procedures.csv` et `steps.csv` gagnent les colonnes `device_kinds`, `device_modes`, `off_device_steps` (avec des informations d’appareil) et `refusals` (avec une procédure imposée) |
| `DELETE /api/rec/<id>` | supprime une session |
| `GET /api/proc` · `POST /api/proc/start` `{ "procedure": "…" }` · `POST /api/proc/stop` | procédures |
| `GET` / `POST /api/admin/domain` | bibliothèque de domaines et changement à chaud |
| `GET /api/admin/scene` · `POST /api/admin/scene?mode=replace\|merge` | export / import de la scène complète |

## 5. Le protocole en une page

Les clients (navigateurs, ou un client natif Unity / Godot / OpenXR) parlent au serveur en JSON sur la WebSocket `/ws`.

| Sens | Messages |
|---|---|
| **client → serveur** | `hello` (nom, appareil, jeton) · `pose` (position, 15 Hz) · `select` · `deselect` · `hover` · `point` (joueur pointé) · `setParam` (réglage d’une propriété de l’objet tenu) · `setColor` · `rename` · `addObject` / `removeObject` (éditeurs) · `agent` (message à un agent) · `log` · `mode` · `ping` / `stats` |
| **serveur → client** | `welcome` (monde, domaine, rôles, `actions`, `inactiveRoles`, `test` pour une session de test) · `join` / `leave` / `user` · `poses` · `sel` (sélection acceptée ; `prev` en cas de prise) · `deny` (refus : `busy`, `forbidden`, `not-owner`, `not-editor`, `invalid`… ; voir ci-dessous) · `objUpdate` / `objAdd` / `objRemove` · `hover` · `pointed` · `perm` · `colorRejected` · `event` · `pong` |
| **avec un domaine actif** | `estate` · `notify` (informatifs) · `domainChanged` (changement à chaud) · `step` (étape d’une procédure) |
| **avec des agents** | `agent` (réponse d’un agent) · `agentError` ; `join` porte `agent: true` (et `simulates` pour un agent qui simule un appareil) |
| **administration** | `a:add` `a:set` `a:remove` `a:duplicate` `a:settings` `a:grant` `a:reset` `a:model…` `a:procedure` `a:agent` `a:generate` `a:domain` `a:bench` `a:testsession` → `admin:*` |

**Lire un refus.** Un `deny` de raison `forbidden` ou `invalid` peut porter une **`cause`** qui dit quelle règle du domaine l’a décidé (le client la traduit en message lisible, [chapitre 3](03-jouer.md)) :

| `cause` | Champs en plus | Règle |
|---|---|---|
| (absente) | `owner` | droit de rôle (`allowedActions`, `writableBy`), propriétaire, valeur hors limites, zone navigable (`out-of-zone`), débit (`rate-limit`) |
| `device` | `roles` (`role`, `deviceKinds`) | rôle non tenu depuis cet appareil (`Role.deviceKinds`) |
| `capability` | `property`, `needs` | propriété qui exige une capacité (`Property.editableOn`) |
| `constraint` | `constraint`, `message` | contrainte de classe imposée (`enforceConstraints`) |
| `procedure` | `procedure`, `steps`, `step`, `message` | procédure imposée (`enforceSteps`) ou appareil inadapté dans une procédure imposée |

Ces refus sont **enregistrés** (`deny` avec la même `cause`) et analysés. Aussi dans l’enregistrement, cause **`model`** : ce que les machines font dans la scène (`scene` : déplacer, faire apparaître, retirer, clip ; lot M3).

Détails : [README](../../README.md) (section Architecture), [docs/04](../04-administration.md) § 7, [docs/09](../09-comportements-et-contraintes.md), [docs/10](../10-activites-et-procedures.md), [docs/11](../11-agents.md).

## 6. Où lire le détail

| Sujet | Document |
|---|---|
| architecture du code | [docs/01](../01-guide-architecture.md) |
| administration (matériaux, shaders, protocole) | [docs/04](../04-administration.md) |
| enregistrement et analyse | [docs/05](../05-enregistrement-et-analyse.md) |
| conception du métamodèle | [docs/06](../06-metamodele-mascaret.md) |
| écrire un domaine | [docs/07](../07-guide-modelisation-de-domaine.md) |
| profil UML et import XMI | [docs/08](../08-profil-uml-et-import-xmi.md) |
| machines à états et expressions | [docs/09](../09-comportements-et-contraintes.md) |
| procédures | [docs/10](../10-activites-et-procedures.md) |
| agents | [docs/11](../11-agents.md) |
| générateurs | [docs/12](../12-generateurs.md) |
| résumé des phases | [docs/13](../13-resume-des-phases.md) |
| rechargement et bibliothèque | [docs/14](../14-rechargement-et-bibliotheque-de-domaines.md) |
| appareil | [docs/15](../15-appareil-utilisateur-systeme.md) |
| droits par rôle | [docs/16](../16-droits-par-role.md) |
| banc d’essai | [docs/17](../17-banc-d-essai-metaadmin.md) |
| diagrammes générés (réalisé et écarts) | [docs/06](../06-metamodele-mascaret.md) § 30 |

## 7. Diagrammes générés

Les diagrammes de l’application sont **produits à partir des modèles**, jamais dessinés à la main : ils ne peuvent pas être en retard sur le code. `npm run docs` ajoute au menu de la documentation HTML un groupe **« Diagrammes générés »** :

- **Métamodèle M2** : un diagramme de classes dérivé de la liste des clés permises du code (`M2_KEYS`) ; chaque concept est une classe, chaque clé un attribut ou une association (avec sa cardinalité) ;
- **Composants** : les modules de `server/`, `public/js/` et `tools/` et leurs dépendances (`import`), un cadre par dossier ;
- **un domaine par exemple livré** (`domains/` et `docs/guide/exemples/`) : comme dans MASCARET, ce que décrit l’expert du domaine (classes, machines à états) et ce que décrit l’ergonome (activités, un couloir par rôle).

Pour votre propre domaine, sans passer par la documentation :

```
npm run diagrams -- mon-domaine.xrm.json --out mon-domaine-diagrammes.md
```

Le fichier écrit est une page Markdown dont les diagrammes sont des blocs `mermaid` : un éditeur qui affiche Mermaid (ou la documentation HTML) les dessine. Le domaine est d’abord **validé** : s’il est invalide, aucun diagramme n’est produit et les erreurs s’affichent comme au chargement.

**Lire les diagrammes d’un domaine.** *Classes* : flèche à pointe creuse = héritage (`extends`) ; losange plein = composition, losange creux = lien physique, flèche simple = « en relation avec », avec la cardinalité et le rôle ; dans une propriété, `+nom type = défaut unité · min…max`, ✎ suivi des rôles qui peuvent l’écrire (`writableBy`), ⌨ suivi des capacités d’appareil exigées pour la modifier (`editableOn`) ; les contraintes sont en note, marquées IMPOSÉES (`enforceConstraints`) ou observées ; les annotations « abstraite », « appareil », « agent » et « generateur » (sans accent : Mermaid n’y accepte qu’un mot sans accent) repèrent les classes abstraites, les classes d’appareil, d’agent et les générateurs. *Machines à états* : chaque transition porte `événement · si garde · ⇒ effets` ; « entrée » et « sortie » résument les actions des états. *Procédures* : un cadre par rôle, une boîte par étape (action, classe visée, consigne, préconditions et postconditions, appareils ou capacités exigés), la première boîte résume la procédure (IMPOSÉE si `enforceSteps`, durée limite, appareils).

Les textes du modèle sont raccourcis et leurs caractères spéciaux remplacés par des équivalents typographiques (par exemple `<=` devient ≤, une parenthèse devient （ ）, les deux-points deviennent ∶) : un diagramme est un résumé ; la référence reste le fichier `.xrm.json`.
