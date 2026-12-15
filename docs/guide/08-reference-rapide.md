# 8 — Référence rapide

[← Guide](../00-guide-utilisateur.md) · précédent : [7e — Importer une scène FBX](07e-importer-une-scene-fbx.md) · suivant : [9 — Dépannage](09-depannage.md)

Tout ce qui suit se trouve dans le code et la documentation ; les commandes ont été exécutées pour ce guide (voir les chapitres) sauf mention contraire.

## 1. Commandes `npm run …`

Toutes se lancent depuis le dossier du projet. `npm start` et `npm test` n’ont pas besoin de `run`.

| Commande | Ce qu’elle fait |
|---|---|
| `npm install` | installe les trois dépendances (`three`, `ws`, `selfsigned`) |
| `npm start` | lance le serveur (HTTPS 8443, HTTP 8080) |
| `npm run dev` | comme `npm start`, mais relance le serveur à chaque modification du code (`node --watch`) ; pour le développeur de l’application |
| `npm test` | lance les **26 suites** de tests (25 de l’application + la vérification de ce guide) ; chacune affiche ses vérifications et un « Tout est OK » |
| `npm run test:guide` | vérifie seulement ce guide : commandes citées, chemins, liens, images, extraits JSON |
| `npm run test:analysis` | tests de l’analyse des enregistrements (session à deux utilisateurs) |
| `npm run test:metamodel` | tests du métamodèle (validation, héritage, instanciation) |
| `npm run test:domain` | tests du chargement d’un domaine (serveurs éphémères avec et sans `DOMAIN`) |
| `npm run test:xmi` | tests de l’import XMI (analyseur XML borné, documents hostiles) ; affiche « N/N vérifications réussies » |
| `npm run test:expr` | tests du langage d’expressions |
| `npm run test:behavior` | tests des machines à états |
| `npm run test:equivalence` | même scénario avec et sans domaine : mêmes messages |
| `npm run test:activity` | tests des procédures (unitaires et de bout en bout) |
| `npm run test:agents` | tests des agents (unitaires et de bout en bout) |
| `npm run test:generators` | tests des générateurs (unitaires et de bout en bout) |
| `npm run test:domain-reload` | tests du rechargement à chaud et de la bibliothèque |
| `npm run test:system` | tests de la détection d’appareil |
| `npm run test:device-model` | tests de l’appareil dans le modèle (`devices[]`, `Role.deviceKinds`, `hasCap`, `«systemUser»`, unitaires et de bout en bout) |
| `npm run test:permissions` | tests des droits par rôle |
| `npm run test:bench` | tests du banc d’essai et des sessions de test |
| `npm run bench -- <domaine.xrm.json>` | banc d’essai d’un domaine, couche par couche ([7d](07d-tester-un-domaine.md)) ; `--static`, `--json`, `--layers`, `--quiet` |
| `npm run derive` | rétro-modélise un monde en domaine et le vérifie ; `--default`, `--dry`, `--verify <modèle> <scène>` ([chapitre 5](05-environnements-domaines.md)) |
| `npm run derive:example` | régénère `domains/monde-initial.*` (à faire si le monde d’origine du serveur change ; développeur) |
| `npm run xmi -- <fichier.xmi>` | importe un modèle UML en domaine ; `--export <domaine>` fait l’inverse |
| `npm run generate -- <modèle> [scène] --seed N` | exécute les générateurs d’une scène hors serveur ; `--dry`, `--out`, `--scene-out` ([7c](07c-environnement-reproductible.md)) |
| `npm run roles -- <domaine.xrm.json>` | affiche la matrice des droits rôle × action ([chapitre 6](06-roles-droits-appareils.md)) |

Les arguments après `--` sont transmis à l’outil (`npm run bench -- domains/monde-agents.xrm.json`).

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

**Ports.** 8443 (HTTPS) pour les joueurs, 8080 (HTTP) pour l’administration et le monitoring ; au besoin `HTTPS_PORT` / `HTTP_PORT`. Un port déjà pris n’arrête pas le serveur (voir le [dépannage](09-depannage.md)).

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
| `GET /api/rec/<id>/analysis` · `analysis.csv` · `selections.csv` · `procedures.csv` · `steps.csv` · `raw` | résultats d’une session (`?excludeTest=1` exclut les sessions de test) |
| `DELETE /api/rec/<id>` | supprime une session |
| `GET /api/proc` · `POST /api/proc/start` `{ "procedure": "…" }` · `POST /api/proc/stop` | procédures |
| `GET` / `POST /api/admin/domain` | bibliothèque de domaines et changement à chaud |
| `GET /api/admin/scene` · `POST /api/admin/scene?mode=replace\|merge` | export / import de la scène complète |

## 5. Le protocole en une page

Les clients (navigateurs, ou un client natif Unity / Godot / OpenXR) parlent au serveur en JSON sur la WebSocket `/ws`.

| Sens | Messages |
|---|---|
| **client → serveur** | `hello` (nom, appareil, jeton) · `pose` (position, 15 Hz) · `select` · `deselect` · `hover` · `point` (joueur pointé) · `setParam` (réglage d’une propriété de l’objet tenu) · `setColor` · `rename` · `addObject` / `removeObject` (éditeurs) · `agent` (message à un agent) · `log` · `mode` · `ping` / `stats` |
| **serveur → client** | `welcome` (monde, domaine, rôles, `actions`) · `join` / `leave` / `user` · `poses` · `sel` (sélection acceptée ; `prev` en cas de prise) · `deny` (refus : `busy`, `forbidden`, `not-owner`, `not-editor`, `invalid`…) · `objUpdate` / `objAdd` / `objRemove` · `hover` · `pointed` · `perm` · `colorRejected` · `event` · `pong` |
| **avec un domaine actif** | `estate` · `notify` (informatifs) · `domainChanged` (changement à chaud) · `step` (étape d’une procédure) |
| **avec des agents** | `agent` (réponse d’un agent) · `agentError` ; `join` porte `agent: true` |
| **administration** | `a:add` `a:set` `a:remove` `a:duplicate` `a:settings` `a:grant` `a:reset` `a:model…` `a:procedure` `a:agent` `a:generate` `a:domain` `a:bench` `a:testsession` → `admin:*` |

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
