# XR Multi — carte du projet pour Claude Code

Application **WebXR multi-utilisateurs** (Quest, Pico, ordinateur, smartphone) : serveur Node (`server/`) + client three.js (`public/`), plus un **métamodèle d'environnement virtuel XR-VEM** inspiré de MASCARET (domaine M1 `.xrm.json`, scène M0 `.xrs.json`). L'utilisateur est **francophone** : code commenté, documentation et messages en français.

Cette carte sert à **éviter de relire tout le dépôt** (≈ 1,4 Mo de code, 1 Mo de docs). Lis le fichier précis dont tu as besoin ; n'ouvre jamais `docs/06-metamodele-mascaret.md` en entier (170 Ko) : va à la section voulue (voir « Documentation »).

## Commandes

| Besoin | Commande |
|---|---|
| Lancer (HTTPS `8443`, HTTP/monitoring `8080`) | `npm start` (`DOMAIN=<fichier>.xrm.json` pour charger un domaine) |
| Tous les tests (50 suites, plusieurs minutes) | `npm test` — sort en 0 si tout est vert |
| Une suite | `node test/<nom>.test.mjs` ; scripts `test:*` dans `package.json` |
| Matrice des droits, banc d'essai, génération, import XMI, dérivation | `npm run roles`, `npm run bench`, `npm run generate`, `npm run xmi`, `npm run derive` |
| Génération assistée par modèle de langage (aucun appel réseau) | `npm run m2-schema` (M2 en JSON Schema), `npm run llm-prompt`, `npm run llm-check`, `npm run llm-eval` |
| Documentation HTML (hors Git, dans `docs-html/`) | `npm run docs` (menu : guide d’utilisation, guide de l’auteur, conception, « Diagrammes générés », chantiers repoussés) |
| Diagrammes Mermaid générés (domaine, M2, composants) | `npm run diagrams -- <domaine.xrm.json>` · `-- --m2` · `-- --components` (`--out page.md`) |

Variables d'environnement utiles : `DATA_DIR` (données ; **toujours un dossier temporaire dans les tests**), `DOMAIN`, `DOMAINS_DIR`, `HTTP_PORT`, `HTTPS_PORT`, `ADMIN_TOKEN`, `BIND_HOST`.

## Carte du code

**Serveur (`server/`)** : `index.js` (HTTP/HTTPS, WebSocket, monitoring, `hello`/`welcome`) · `world.js` (état partagé : objets, joueurs, sélection ; autorité serveur) · `store.js` (persistance `data/`) · `admin.js` (administration, import de modèles) · `recorder.js` (enregistrement JSONL) · `analysis.js` (analyse : fonctions pures) · `domain.js` / `domainhost.js` / `domainlib.js` (charger, recharger à chaud, bibliothèque de domaines) · `behavior.js` (machines à états ; actions 3D `move` / `spawn` / `despawn` / `playClip`, lot M3) · `constraints.js` (contraintes de classe imposées, lot M1) · `activity.js` (procédures ; imposées par `enforceSteps`, lot M2) · `agents.js` (joueurs virtuels) · `generators.js` (`ring`, `grid`, `scatter`) · `actions.js` (actions et droits par rôle) · `domaincheck.js` + `domaincheck-model.js` + `bench.js` + `testsession.js` (banc d'essai du MetaAdmin, billets « jouer en tant que »).

**Client (`public/js/`)** : `main.js` (point d'entrée, rendu, WebXR, réseau) · `controls.js` (locomotion, rayon, clavier/tactile) · `tooltip.js` (info-bulle), `panel3d.js` (pupitre), `help.js` (aide), `pointalert.js` · `scene.js`, `avatars.js`, `materials.js`, `animation.js` · `admin.js` (interface d'administration 2D, 116 Ko) · `monitor.js`. **Modules purs partagés client + serveur + tests** : `metamodel.js` (M2, validation `validateDomain`/`validateScene`, 118 Ko), `expr.js` (langage d'expressions sans `eval`), `system.js` (appareil de l'utilisateur), `shared.js`, `prng.js`, `sceneparams.js`, `colormix.js`.

**Outils (`tools/`)** : `xmi-lib.mjs` / `xmi-to-xrm.mjs` / `xml-safe.mjs` (import et export XMI, analyseur XML borné) · `derive-*.mjs` · `generate.mjs` · `roles.mjs` · `bench.mjs` · `build-docs.mjs` · `diagrams.mjs` (diagrammes Mermaid **générés, jamais dessinés à la main** : domaine validé → classes / machines à états / procédures en couloirs par rôle ; M2 dérivé de `M2_KEYS` + table `M2_ASSOCIATIONS` ; composants dérivés des `import` ; échappement `mmText` / `mdText`, tailles bornées ; pages ajoutées par `build-docs.mjs`) · `m2-schema.mjs` (M2 → JSON Schema dérivé de `M2_KEYS` / `M2_BOUNDS` de `metamodel.js`) + `json-schema-lite.mjs` (son validateur) · `llm-lib.mjs` (extraction bornée d'une réponse collée, gardes, retour d'erreurs) + `llm-prompt.mjs` / `llm-check.mjs` / `llm-eval.mjs` (lot G, variante A : l'application n'appelle aucun modèle).

**Exemples versionnés** : `domains/` (`monde-initial`, `monde-agents`, `anneaux-genere`) et `docs/guide/exemples/` (`labo*` dont `labo-contraintes` (M1), `labo-procedure` (M2) et `labo-actions3d` (M3), `serre-complete` (réponse 3 de la génération assistée + 3 ajouts, chapitre 7f), `paillasse.fbx`, `simuler-participants.mjs`, `scenario-serre.mjs`, `generation/` : jeu d'essai de la génération assistée, réponses écrites à la main), `docs/auteur/exemples/` (`atelier-securite`, fil rouge du guide de l’auteur). Chaque domaine d’exemple de ces trois dossiers a sa page de diagrammes générés (`exampleDomainFiles`). **Tests** : `test/*.test.mjs` (une suite = un fichier ; serveurs éphémères sur port aléatoire, clients WebSocket simulés ; `test/no-network.mjs` interdit tout appel réseau sortant, à charger par `--import`).

## Règles du projet (à respecter)

- **Sécurité** : tout ce qui vient d'un fichier ou du réseau est relu, **validé et borné** ; **jamais `eval`** ; l'XMI est la seule entrée XML (analyseur maison borné). L'appareil déclaré par un client est **non fiable** : il ne donne **jamais de privilège**, il ne fait que restreindre ou adapter. Les droits ne peuvent que diminuer quand un rôle n'est pas tenu.
- **Équivalence** : sans domaine qui déclare une nouvelle fonction, le comportement doit rester **identique** à avant (`test/equivalence.test.mjs` et les suites e2e existantes restent vertes sans changer leurs attentes ; toute attente modifiée est justifiée dans la doc).
- **Reproductibilité** : agents et générateurs sont déterministes par **graine** (`prng.js`) ; l'état d'exécution n'est pas persisté.
- **Nouveaux tests** : doivent **échouer sans le code qu'ils vérifient** ; les e2e sont relancés 3 fois ; ajouter la suite à `npm test` et un script `test:*`.
- **Réponses d'erreur et formats** : on **ajoute** des champs, colonnes ou événements seulement quand un domaine les déclare ; on ne casse pas les formats d'enregistrement existants.

## Pièges connus

- **Apostrophes** : dans les chaînes JS en français, utiliser `’` (courbe), **jamais `'`**.
- **PowerShell** est parfois bloqué par l'antivirus : préférer **Bash** (`/d/Claude/CodeTests/xr-multi`). Les avertissements git LF/CRLF sont sans conséquence ; `test/guide.test.mjs` normalise les CRLF.
- Un second `npm start` sur des ports pris s'arrête avec un message clair (code 1).
- Les tests utilisent des **ports aléatoires** et un `DATA_DIR` temporaire : ne jamais écrire dans `data/` réel.
- Ne pas modifier `docs-html/` à la main (généré, ignoré par Git).

## Flux de travail

- **Un lot = une session = une branche = un commit** (message en français, terminé par la ligne `Co-Authored-By` demandée par l'application) ; **rien n'est poussé ni fusionné sans demande explicite de l'utilisateur**. Les lots s'enchaînent : chaque branche part de la précédente.
- **Ne jamais toucher** au dossier `xr-multi-backup-2026-12-09/` du dépôt parent (sauvegarde non commitée). Le dépôt de ce projet est `xr-multi/` lui-même (pas le dossier parent).
- Fin de lot : `npm test` vert, arbre propre, rapport honnête (fait / vérifié / **non vérifié** : casque, téléphone, tablette et vrai modeleur UML n'ont jamais été essayés).

## Documentation (lire seulement la partie utile)

| Besoin | Où |
|---|---|
| **Auteur non informaticien** (poser des objets, comportements simples, rôles, évaluer ; exemple fil rouge `atelier-securite`) | `docs/auteur/00-lisez-moi.md` et pages 01 à 05 ; test de bout en bout `test/guide-auteur-e2e.test.mjs` |
| Utiliser l'application, exemples concrets | `docs/00-guide-utilisateur.md`, chapitres `docs/guide/` (02 démarrer, 05 domaines, 06 rôles et appareils, 07f scénario de bout en bout, 08 référence, 09 dépannage et causes de refus, 10 limites et défauts connus) |
| Comprendre l'architecture et les flux | `docs/01-guide-architecture.md` |
| Concevoir un domaine, expressions, machines, procédures, agents, générateurs | `docs/07` à `docs/12` |
| Métamodèle (conception) | `docs/06` §§ 1 à 9 (les diagrammes du § 3 sont ceux d’origine, périmés : voir la page générée « Métamodèle M2 ») ; **réalisé et écarts par phase/lot** : § 10 (phase 0) à § 30 (lot diagrammes) — lire **seulement le § du lot concerné** |
| Résumé phase par phase | `docs/13-resume-des-phases.md` |
| Rechargement à chaud, droits, banc d'essai, appareil | `docs/14`, `docs/16`, `docs/17`, `docs/15` |
| Génération assistée par modèle de langage (consigne, vérification, schéma JSON) | `docs/18` |
| Import XMI et profil UML | `docs/08` |
| Chantiers repoussés, décisions, dette de vérification | `todo/TODO.md` et ses fiches (`todo/*.md`) |

Index complet : `docs/README.md`.
