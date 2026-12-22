# Documentation de XR Multi — index

Point d’entrée pour utiliser l’application : **[00 — Guide d’utilisation](00-guide-utilisateur.md)** (avec exemples rejoués, chapitres sous [`guide/`](guide/)).

| Document | En une ligne |
|---|---|
| [00 — Guide d’utilisation](00-guide-utilisateur.md) | comment utiliser la version actuelle, avec des exemples concrets rejoués : démarrer, jouer, administrer, domaines (contraintes, procédures et actions 3D imposées, génération assistée), rôles et appareils, scénarios de bout en bout, dépannage |
| [01 — Guide d’architecture](01-guide-architecture.md) | comprendre l’application de A à Z : notions de base, vue d’ensemble, chronologies (lancement, arrivée d’un joueur, clic sur un objet), référence des fonctions |
| [02 — Exercices](02-exercices.md) | exercices de programmation du plus simple au plus ambitieux : fichiers à toucher, plan pas à pas, critères de réussite |
| [03 — Parallèle avec Unity](03-parallele-unity.md) | la même application sous Unity (Netcode for GameObjects, XR Interaction Toolkit, OpenXR) : correspondance des concepts |
| [04 — Administration](04-administration.md) | l’interface d’administration 2D : objets, matériaux, shaders, animations, import de modèles, protocole, sécurité, persistance |
| [05 — Enregistrement et analyse](05-enregistrement-et-analyse.md) | enregistrer les sessions des joueurs, formats de fichiers, indicateurs d’analyse (distance, immobilité, sélections) et CSV |
| [06 — Métamodèle d’environnement virtuel](06-metamodele-mascaret.md) | la conception du métamodèle (classes, machines, procédures, agents, générateurs) et ce qui a été réalisé, phase par phase |
| [07 — Guide de modélisation de domaine](07-guide-modelisation-de-domaine.md) | décrire un monde par un domaine (modèle et scène), vérifier, charger, interfaces générées |
| [08 — Profil UML et import XMI](08-profil-uml-et-import-xmi.md) | écrire un domaine dans un modeleur UML et l’importer ; sécurité de l’analyseur XML |
| [09 — Comportements et contraintes](09-comportements-et-contraintes.md) | langage d’expressions sûr et machines à états exécutées par le serveur |
| [10 — Activités et procédures](10-activites-et-procedures.md) | procédures en étapes observées et mesurées, détours, blocages, analyse par procédure |
| [11 — Agents](11-agents.md) | agents virtuels : perception, procédure, but, messages, graine, comparaison humains / agents |
| [12 — Générateurs](12-generateurs.md) | générateurs d’environnement déterministes (anneaux, grille, semis) et contraintes de placement |
| [13 — Résumé des phases](13-resume-des-phases.md) | ce qu’apporte chaque phase (0 à 5) et chaque lot transverse (1, 2, 3, A à E, G, M1 à M3, correctifs, documentation HTML, diagrammes, guides Z à Z4), et ce qui reste constant |
| [14 — Rechargement et bibliothèque de domaines](14-rechargement-et-bibliotheque-de-domaines.md) | charger, recharger et changer de domaine à chaud, sauvegardes du monde |
| [15 — Appareil de l’utilisateur-système](15-appareil-utilisateur-systeme.md) | classe d’appareil et mode déclarés par le client, enregistrés et analysés ; classes d’appareil et rôles limités à un appareil dans le modèle (lot B) ; interaction par appareil, propriétés modifiables selon les capacités, aide par classe et mode (lot C) ; procédures qui exigent un appareil, agents qui simulent un appareil, analyse par appareil, « jouer en tant que casque XR » (lot D) ; qualité du rendu par appareil (lot E) |
| [16 — Droits par rôle](16-droits-par-role.md) | application de `allowedActions` aux joueurs, agents, administration et monitoring ; `writableBy` sur les rôles effectifs, session et scène (lot E) |
| [17 — Banc d’essai et MetaAdmin](17-banc-d-essai-metaadmin.md) | vérifier un domaine couche par couche, sessions de test « jouer en tant que » |
| [18 — Génération assistée par modèle de langage](18-generation-assistee.md) | décrire un environnement en français et le faire écrire par un assistant de votre choix : consigne, vérification de la réponse (document hostile), retour d’erreurs, schéma JSON du métamodèle, mesure ; l’application n’appelle aucun modèle (lot G) |

**Guide de l’auteur** (pour qui n’est pas informaticien : poser les objets, comportements simples, rôles, évaluer ; un exemple fil rouge) : [Lisez-moi](auteur/00-lisez-moi.md) · [1 Poser les objets](auteur/01-poser-les-objets.md) · [2 Comportements simples](auteur/02-comportements-simples.md) · [3 Rôles et droits](auteur/03-roles-et-droits.md) · [4 Évaluer](auteur/04-evaluer.md) · [5 Vérifier, essayer, lancer](auteur/05-verifier-essayer-lancer.md).

Chapitres du guide d’utilisation (`guide/`) : [1 Vue d’ensemble](guide/01-vue-d-ensemble.md) · [2 Démarrer](guide/02-demarrer.md) · [3 Jouer](guide/03-jouer.md) · [4 Administrer](guide/04-administrer-la-scene.md) · [5 Domaines](guide/05-environnements-domaines.md) · [6 Rôles et appareils](guide/06-roles-droits-appareils.md) · [7a](guide/07a-experience-recherche-de-cibles.md) · [7b](guide/07b-humains-et-agents.md) · [7c](guide/07c-environnement-reproductible.md) · [7d](guide/07d-tester-un-domaine.md) · [7e](guide/07e-importer-une-scene-fbx.md) · [7f De la description à l’analyse](guide/07f-de-la-description-a-l-analyse.md) · [8 Référence](guide/08-reference-rapide.md) · [9 Dépannage](guide/09-depannage.md) · [10 Limites](guide/10-limites-et-suite.md).

Chantiers repoussés : [`../todo/TODO.md`](../todo/TODO.md) et ses fiches ([plusieurs mondes](../todo/plusieurs-mondes.md), [génération assistée](../todo/generation-assistee.md), [stéréotype utilisateur-système](../todo/stereotype-utilisateur-systeme.md), [relations et scénarios](../todo/relations-et-scenarios.md)).

**Diagrammes générés** (jamais dessinés à la main, donc toujours à jour) : métamodèle M2, composants du code et un diagramme par domaine d’exemple (classes, machines à états, procédures en couloirs par rôle). Ils n’existent pas en Markdown : ils sont ajoutés à la version HTML (groupe « Diagrammes générés » du menu) ou produits à la demande par `npm run diagrams` ([06](06-metamodele-mascaret.md) § 30).

## Lire cette documentation au format HTML

Ces documents Markdown se lisent plus confortablement en pages HTML (menu, recherche dans les titres, diagrammes dessinés, mode clair / sombre, copie des blocs de code, impression). Après `npm install` (une fois), lancez :

```powershell
npm run docs
```

puis ouvrez la page `index.html` du dossier docs-html (créé à la racine du projet, hors Git : il se régénère à volonté). La génération vérifie tous les liens et toutes les ancres ; elle fonctionne sans réseau. Les sources restent les fichiers `.md` : on ne modifie jamais les pages HTML à la main.
