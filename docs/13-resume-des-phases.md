# 13 — Résumé des différences entre les phases (0 à 5)

Ce document compare les phases du plan de [06 — métamodèle d'environnement virtuel](06-metamodele-mascaret.md). Chaque phase a été réalisée dans sa propre session, sur sa propre branche git,
chacune partant de la précédente et commitée. Il s'appuie sur les sections « réalisé et écarts » du document 06 (§§ 10 à 17), pas sur le plan initial.

| Branche | Phase | Commit |
|---|---|---|
| `phase-0-metamodele` | 0 | `97815b3` (avec le travail de confort XR qui précédait) |
| `phase-1-domaine` | 1 | `59163be` |
| `phase-1b-xmi` | 1b | `0ccc360` |
| `phase-2-comportements` | 2 | `c34b1d3` |
| `phase-3-activites` | 3 | `b670cba` |
| `phase-4-agents` | 4 | `3bb4732` |
| `phase-5-generateurs` | 5 | `f6ab37e` |

Chaque branche part de la précédente : la dernière contient tout. Les branches ont depuis été poussées sur le dépôt distant (`origin`), et `main` en porte l’état courant.

Les **lots transverses** qui ont suivi les phases (§ 5 bis) ont chacun leur branche et leur commit : `lot-1-rechargement` (`fcf5356`), `lot-2-droits` (`e45a84c`), `lot-3-banc-essai` (`2eda9d2`), `lot-a-appareil` (`0af2053`), `lot-z-guide` (`c3a5d6b`), `lot-correctifs` (`b20aa85`), `lot-b-appareil-modele` (`9f67cd5`), `lot-c-interaction-appareil` (`cd571b0`), `lot-d-procedures-agents-appareil` (`d258715`), `lot-e-writableby-representation` (`08183ba`), `lot-g-generation-assistee` (`29949b3`), `lot-m1-contraintes` (`1ec2351`), `lot-m2-procedures-imposees` (`2e2a99c`), `lot-m3-actions-3d` (`48bac71`), puis `lot-z2-guide` (`5927a8a`, mise à jour d'ensemble du guide), `lot-z3-guide-auteur` (`b7b3ce1`, guide de l'auteur pour non-informaticiens), `lot-z3b-grant-roles` (`87b5aee`), `lot-diagrammes` (`ef1c3fe`) et `lot-z4-coherence-doc` (revue de cohérence de la documentation). La documentation HTML (`npm run docs`) vient de la branche `docs-html` (`bcd3466`) ; la branche `lot-d-procedures-agents-appareil` porte en plus, au-dessus de `d258715`, le commit `daeb666` (`CLAUDE.md`).

## 1. Vue d'ensemble : une idée par phase

| Phase | Question à laquelle elle répond | Le serveur lit-il le modèle ? | Ce que le modèle PILOTE |
|---|---|---|---|
| **0** | Peut-on *décrire* le monde actuel par un modèle ? | non | rien : il décrit |
| **1** | Peut-on faire *lire* ce modèle au serveur ? | oui (`DOMAIN=`) | la structure des objets (classes, propriétés, droits) et les interfaces générées |
| **1b** | Peut-on écrire ce modèle dans un *modeleur UML* ? | non (outil séparé) | rien : c'est un convertisseur de fichiers |
| **2** | Peut-on faire *exécuter* des comportements par le modèle ? | oui | la prise de contrôle des objets (machine à états) |
| **3** | Peut-on *mesurer des tâches* ? | oui | rien d'obligatoire : le moteur observe les procédures et journalise |
| **4** | Peut-on faire agir des *participants virtuels* ? | oui | des agents, soumis aux mêmes règles que les humains |
| **5** | Peut-on *générer* des environnements ? | oui | la création des objets d'une scène (anneaux, grille, semis) |

La progression est celle de MASCARET : structure (VEHA, phases 0–1) → comportement réactif (VEHA, phase 2) → activités (HAVE, phase 3) → agents (*behave*, phase 4) → contraintes spatiales
(VRX-OCL, phases 2 et 5, par le langage d'expressions).

## 2. Ce qu'apporte chaque phase

### Phase 0 — décrire (aucun comportement modifié)
- **Nouveau** : `public/js/metamodel.js` (M2 : classes, propriétés, machines, organisation, agents, générateurs, scène ; validation à erreurs précises avec chemin JSON ; héritage ; instanciation),
  `tools/derive-domain.mjs` (rétro-modélisation d'un `world.json` en domaine M1 + scène M0), `domains/monde-initial.*`.
- **Garde-fou** : la boucle de vérification reconstruit le monde depuis M1 + M0 et le compare champ à champ (ordre compris). Elle a détecté un défaut de l'outil dès le premier essai.
- **Limite** : le modèle n'est lu par personne.

### Phase 1 — le serveur lit le domaine
- **Nouveau** : `server/domain.js`, option `DOMAIN=`, `classId` et `values` dans les objets, `writableBy` appliqué côté serveur, `ActorRef` (humain ou agent), info-bulle / pupitre / inspecteur **générés depuis
  les propriétés de la classe**, clé `class=` dans l'import de scènes 3D.
- **Garde-fou** : sans `DOMAIN`, le JSON d'un monde est *octet pour octet* celui d'avant.
- **Différence avec la phase 0** : le modèle n'est plus seulement un document, il décide de ce qu'un joueur peut modifier.

### Phase 1b — import XMI (outil séparé)
- **Nouveau** : `tools/xml-safe.mjs` (analyseur XML maison borné, sans dépendance), `tools/xmi-lib.mjs`, `tools/xmi-to-xrm.mjs` (`npm run xmi`), profil UML ([08](08-profil-uml-et-import-xmi.md)),
  exporteur minimal. **Aucun fichier du serveur ni du client n'est modifié.**
- **Garde-fou** : XMI hostiles (XXE, « billion laughs », imbrication, taille, 500 mutations) neutralisés.
- **Limite principale** : aucun vrai export Papyrus / Modelio n'a été lu ; les fixtures sont écrites à la main d'après la structure connue d'UML 2.x. Le premier vrai export demandera sans doute des ajustements.

### Phase 2 — comportements exécutés
- **Nouveau** : `public/js/expr.js` (langage d'expressions sûr, sans `eval`, à budget borné), `server/behavior.js` (moteur de machines à états), `server/actions.js` (actions opaques nommées).
  La `SelectionMachine` est maintenant `active` : elle remplace `World.select` / `deselect` / départ d'un joueur.
- **Garde-fou** : `test/equivalence.test.mjs` rejoue un même scénario avec et sans domaine ; les messages du protocole sont identiques.
- **Différence avec la phase 1** : la phase 1 décrit *ce qu'est* un objet ; la phase 2 décrit *ce qu'il fait* quand on interagit avec lui.

### Phase 3 — activités et procédures (observation, pas contrainte)
- **Nouveau** : `server/activity.js` (exécutions de procédures, `feasible`, détours, blocages), journal et analyse **par procédure et par acteur**, panneau « Tâche en cours » pour le joueur, section « Procédures » du monitoring.
- **Choix structurant** : exécution *individuelle* par défaut (une par participant, pour comparer des personnes), partagée en option. Le moteur **n'empêche jamais** une action hors procédure (le lot M2 ajoutera l'option `enforceSteps`, qui l'impose).
- **Garde-fou** : sans procédure, aucun message, événement ni colonne en plus.

### Phase 4 — agents
- **Nouveau** : `server/agents.js` : un agent est un **joueur virtuel** qui passe par les mêmes messages et la même fonction du serveur que les clients, donc les mêmes règles (propriétaire, droits, zone, débit).
  Perception bornée, comportement par procédure / but / machine, graine déterministe, messages `request` / `inform` à vocabulaire blanc, avatar « AGENT », panneau d'administration.
- **Intérêt expérimental** : l'analyse compare humains et agents sur la même procédure.
- **Garde-fou** : sans agent, rien n'est ajouté ; un client ne peut pas se faire passer pour un agent.

### Phase 5 — générateurs
- **Nouveau** : `server/generators.js` (`ring`, `grid`, `scatter`), `public/js/prng.js` (aléa à graine), contraintes de placement par expressions (nouvelle racine `other`), panneau « Générateurs » de l'administration
  (aperçu puis application, annulable), `npm run generate`, exemple `domains/anneaux-genere.*`.
- **Garde-fou** : un générateur configuré reproduit exactement les 24 objets d'origine (test) ; deux exécutions de même graine donnent le même monde, vérifié par une empreinte SHA-256.
- **Reporté** : `fromTemplate`.

## 3. Ce qui reste constant d'une phase à l'autre

- **Sans option, rien ne change** : `DOMAIN` absent (et, selon la phase, ni procédure, ni agent, ni `generate[]`) donne le comportement d'origine, ce que des tests vérifient à chaque phase.
- **Rien n'est cru tel quel** : tout ce qui vient d'un fichier ou du réseau est relu champ par champ et borné ; jamais d'`eval` ; erreurs avec chemin JSON.
- **Fichiers, pas d'éditeur graphique** : le M1 et le M0 s'écrivent à la main (ou s'importent de l'XMI). L'éditeur graphique de modèle reste reporté.
- **Reproductibilité** : générateurs et agents sont déterministes à partir d'une graine.
- **16 suites de tests** chaînées dans `npm test` à la fin de la phase 5 (toutes vertes sur la branche `phase-5-generateurs`, vérifié) ; **48** après le lot M3, **49** avec le guide de l’auteur, **50** avec le lot diagrammes (chaque lot a ajouté les siennes ; `npm test` les enchaîne).

## 4. Écarts avec les décisions de départ, à valider

1. **Persistance (décision n° 5)** : avec un domaine chargé, `world.json` est relu s'il existe (la scène éditée survit au redémarrage, comme avant). Pour repartir de l'état initial du domaine, il faut supprimer ce fichier.
   La décision visait l'état d'*exécution* (machines, procédures), qui n'est bien pas persisté. L'option `DOMAIN_RESET=1` a été ajoutée depuis (lot 1, [14](14-rechargement-et-bibliotheque-de-domaines.md)) : l'ancien monde est sauvegardé, puis le serveur repart de l'état initial du domaine.
2. **Droits des propriétés** : `writableBy` remplace l'ancienne règle « seules found / level / tag », mais la règle « il faut tenir l'objet » reste en plus. `Role.allowedActions` n'était pas appliqué à l'époque : **il l'est depuis le lot 2** ([16](16-droits-par-role.md)).
3. **Exemple `TrouverLesCibles`** : l'esquisse du document 06 bouclait sans fin ; une tâche mesurable doit finir. Elle devient `Chercher → Evaluer → Etiqueter`, une cible par exécution.
4. **Expressions** : `self.p.y` n'existe pas (une position est une liste : `self.p[1]` ou `self.y`) ; `not a = b` signifie `not (a = b)`.
5. **Tests existants modifiés** : deux tests de la phase 1b (phase 2, expressions invalides à l'origine) et une assertion sur la liste des racines d'expressions (phase 5, ajout de `other`). Les autres sont intacts.
6. **Agents** : pas de manettes ni de rayon visible ; la zone navigable est refusée par le serveur pour les agents seulement (pour un humain, c'est le client qui la borne, comme avant).

## 5. Ce qui n'est pas vérifié

- **Casque VR** : aucune phase n'a été vue dans un casque, seulement dans le navigateur de bureau intégré, sur des copies de données.
- **Import XMI réel** : jamais testé sur un export Papyrus ou Modelio.
- **Déterminisme entre machines** : l'empreinte de référence vient de Windows / Node 26 ; jamais comparée à un autre système.
- **Charge** : agents mesurés une fois hors réseau (20 agents, tick médian 1,6 ms, p95 9,4 ms) ; rien de mesuré sur un PC modeste ni avec le serveur réseau complet.
- **Interface d'administration** : vérifiée à la main ; pas de test automatisé de l'interface, seulement du protocole.

## 5 bis. Les lots transverses (après les phases)

| Lot | Contenu | Où |
|---|---|---|
| 1 | rechargement à chaud, bibliothèque de domaines | [14](14-rechargement-et-bibliotheque-de-domaines.md) |
| 2 | droits par rôle (`allowedActions`) | [16](16-droits-par-role.md) |
| 3 | banc d'essai de domaine, rôle MetaAdmin, billets « jouer en tant que » | [17](17-banc-d-essai-metaadmin.md) |
| A à E | **l'appareil de l'utilisateur** : A déclaration, enregistrement et analyse ; B `devices[]`, `Role.deviceKinds`, `actor.device`, `hasCap` ; C `interaction.byDevice`, `editableOn`, client adapté ; **D** étapes de procédure qui exigent un appareil, `AgentClass.simulates`, analyse par appareil, « jouer en tant que casque XR » ; **E** `representation.byDevice` (qualité du rendu par appareil) et correctif `writableBy` (rôles de scène, [16](16-droits-par-role.md) § 11) | [15](15-appareil-utilisateur-systeme.md) § 9 à 12 |
| G | **génération assistée par modèle de langage, variante A** : schéma JSON dérivé du M2, consigne à coller dans l'assistant de son choix, vérification de la réponse (document hostile) et retour d'erreurs, mesure ; l'application n'appelle aucun modèle | [18](18-generation-assistee.md) |
| M1 | **contraintes de classe imposées** : une classe à `enforceConstraints: true` fait refuser atomiquement tout changement (réglage d'un joueur ou d'un agent, transition, administration, ajout, génération) qui violerait ses contraintes (`cause: "constraint"`) ; un état initial qui les viole n'est pas chargé ; le banc d'essai distingue contraintes imposées et observées ; sans la clé, rien ne change | [09](09-comportements-et-contraintes.md) § 9, [06](06-metamodele-mascaret.md) § 27 |
| M2 | **procédures imposées** : une procédure à `enforceSteps: true` fait refuser, pendant son exécution, toute sélection, désélection ou tout réglage d’un participant (joueur ou agent) qu’aucune étape active n’attend (`cause: "procedure"`, étapes attendues) ; l’administration n’est jamais bloquée ; un appareil inadapté n’est refusé que dans une procédure imposée ; l’analyse compte les refus par procédure, étape, appareil ; le banc d’essai signale une étape imposée sans issue et rejoue le refus ; sans la clé, rien ne change | [10](10-activites-et-procedures.md) § 11, [06](06-metamodele-mascaret.md) § 28 |
| M3 | **actions 3D des machines** : `move`, `spawn`, `despawn`, `playClip` deviennent exécutables dans une machine active (avant : refusées au chargement) ; arguments contrôlés, tout ou rien, bornes par événement et du monde ; les joueurs voient glisser, apparaître, disparaître et jouer ; enregistrées (`scene`, cause « model ») et analysées (`modelActions`) ; banc d’essai statique et dynamique ; un domaine sans ces actions ne change pas | [09](09-comportements-et-contraintes.md) § 10, [06](06-metamodele-mascaret.md) § 29 |
| Z3 | **le guide de l'auteur** (`docs/auteur/`, pour qui n'est pas informaticien) : six pages et un exemple fil rouge, l'atelier de sécurité (`docs/auteur/exemples/atelier-securite`) : poser les objets, comportements simples en recettes à recopier, rôles et droits, évaluer, vérifier et lancer ; l'exemple est rejoué par un test de bout en bout (`test/guide-auteur-e2e.test.mjs`) ; trois défauts relevés, non corrigés | [auteur](auteur/00-lisez-moi.md) |
| Z3b | **correctif** : le message `perm` de `a:grant` (droit d'éditeur donné en direct) porte désormais les rôles effectifs et les réglages d'interface, comme `welcome` ; seul changement de code du guide de l'auteur (`server/admin.js`, `server/index.js`) | [chapitre 10](guide/10-limites-et-suite.md) |
| correctifs | **les sept défauts relevés en écrivant le guide** (lot Z), corrigés, dont la restauration d’une sauvegarde depuis l’administration | [chapitre 10](guide/10-limites-et-suite.md) § 4, [14](14-rechargement-et-bibliotheque-de-domaines.md) § 5 bis |
| doc HTML | **la documentation au format HTML** : `npm run docs` (`tools/build-docs.mjs`) produit `docs-html/` (hors Git) avec menu, recherche dans les titres, diagrammes, liens et ancres vérifiés, sans réseau ; test `test/docs-html.test.mjs` | [README](README.md) |
| diagrammes | **diagrammes générés, jamais dessinés à la main** : `npm run diagrams` (`tools/diagrams.mjs`) produit classes, machines à états et procédures en couloirs par rôle d’un domaine validé, le M2 depuis `M2_KEYS`, les composants depuis les `import` ; pages ajoutées au groupe « Diagrammes générés » de la doc HTML | [06](06-metamodele-mascaret.md) § 30 |
| Z4 | **revue de cohérence de la documentation** avec le code après tous les lots (index, compteurs, commandes, champs du M2, contradictions) ; le guide de l’auteur entre au menu de la doc HTML ; relecture complète des docs 01 à 18 et des chapitres 1 à 7f du guide ; l’exemple `atelier-securite` a sa page de diagrammes ; menu HTML regardé dans le navigateur (libellé court « 00 · Lisez-moi », en-tête sur écran étroit) | ce document |
| Z, Z2 | **le guide d'utilisation** : `docs/00-guide-utilisateur.md` et ses chapitres, avec des exemples **rejoués** et un test (`test/guide.test.mjs`) ; le lot Z2 l'a remis d'aplomb après les lots B à M3 (chapitres 1 à 10 relus, chapitre 7f : scénario de bout en bout, quatre captures, défauts connus consolidés au chapitre 10) | [guide](00-guide-utilisateur.md) |

L'appareil est **complet** depuis le lot D (étapes 1 à 4), la représentation par appareil s'y ajoute au lot E ; règle invariante : **l'appareil déclaré, forcé ou simulé ne donne jamais un droit**. À vérifier : casque, téléphone et tablette réels.

## 6. Pour la suite

Reste de l'ensemble (état au lot Z4) : **éditeur graphique du M1** ; **génération assistée par modèle de langage** (variante A faite au lot G, [18](18-generation-assistee.md) ; restent la mesure avec un vrai assistant et la décision sur un appel depuis l'application) ; **multi-domaines** (phase 6 optionnelle, non lancée ; `imports` accepté mais non résolu) ; **plusieurs mondes simultanés** (décidé : pas pour l'instant) ; **vérification en casque, sur téléphone, sur tablette et sur plusieurs machines**, avec un vrai export UML. L'appareil de l'utilisateur est complet (étapes 1 à 4, lots A à E), `Role.allowedActions` est appliqué (lot 2), contraintes, procédures et actions 3D sont imposables (M1 à M3). La liste consolidée des défauts connus non corrigés est au [chapitre 10 du guide](guide/10-limites-et-suite.md) § 5 ; les chantiers repoussés sont dans [`../todo/TODO.md`](../todo/TODO.md).
