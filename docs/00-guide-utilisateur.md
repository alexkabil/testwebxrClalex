# 00 — Guide d’utilisation de XR Multi

XR Multi est une application **WebXR multi-utilisateurs** : un serveur Node.js et un client three.js, où des joueurs sur **ordinateur, smartphone ou casque XR** (Quest, Pico) partagent un monde en temps réel. Elle sert aussi d’**instrument d’expérimentation** : enregistrement et analyse de sessions, tâches mesurées, agents virtuels, environnements générés, vérification d’un environnement avant son utilisation.

Ce guide explique **comment s’en servir**, avec des **exemples concrets rejoués pour de bon** : chaque commande a été exécutée et les sorties citées sont les sorties réelles (abrégées). Il décrit la version **actuelle** : après le guide d’origine (lot Z), il a été mis à jour pour l’appareil de l’utilisateur (lots A à E), la génération assistée par modèle de langage (lot G), les contraintes, procédures et actions 3D **imposées** par le moteur (lots M1 à M3) ; la mise à jour d’ensemble est le lot Z2. Ce qui n’a pas pu être essayé (casque, vrai téléphone, vrai export UML, autre machine) est marqué **« non vérifié »** à l’endroit où il apparaît, et résumé au [chapitre 10](guide/10-limites-et-suite.md).

> **Participants simulés.** Les expériences des chapitres 6 (§ 8), 7a, 7b, 7d et 7f font jouer des **participants simulés** (un petit programme, `docs/guide/exemples/simuler-participants.mjs`) pour produire de vraies sorties sans réunir des personnes. Les chiffres obtenus décrivent ce programme, pas un comportement humain.

## Par où commencer

| Vous êtes… | Lisez dans cet ordre |
|---|---|
| **un participant** qui doit entrer dans le monde | [2 — Démarrer](guide/02-demarrer.md) (connexion), [3 — Jouer](guide/03-jouer.md) |
| **l’expérimentateur** qui conduit des essais | 1, 2, 4, puis [7a — Recherche de cibles](guide/07a-experience-recherche-de-cibles.md), [7b](guide/07b-humains-et-agents.md) ; [9 — Dépannage](guide/09-depannage.md) |
| **le développeur** qui écrit des environnements | 5, 6, [7c](guide/07c-environnement-reproductible.md), [7d](guide/07d-tester-un-domaine.md), [7e](guide/07e-importer-une-scene-fbx.md), [7f](guide/07f-de-la-description-a-l-analyse.md), 8 |
| **quelqu’un qui veut tout voir d’un coup** | [7f — De la description en français à l’analyse par appareil](guide/07f-de-la-description-a-l-analyse.md) : générer un domaine, le tester, le charger, le jouer en casque XR, imposer sa procédure, lire l’analyse |

## Vous n’êtes pas informaticien et voulez créer une application ?

Lisez le **[guide de l’auteur](auteur/00-lisez-moi.md)** : six pages, un seul exemple fil rouge (un atelier de sécurité), de l’idée à la séance mesurée.

| Étape | Page |
|---|---|
| Présentation, mots simples, exemple fil rouge | [Lisez-moi](auteur/00-lisez-moi.md) |
| Poser les objets (positions, tailles, sauvegarde) | [1 — Poser les objets](auteur/01-poser-les-objets.md) |
| Faire réagir les objets (recettes à recopier) | [2 — Comportements simples](auteur/02-comportements-simples.md) |
| Qui peut faire quoi | [3 — Rôles et droits](auteur/03-roles-et-droits.md) |
| Mesurer, mener une séance, lire les résultats | [4 — Évaluer](auteur/04-evaluer.md) |
| Vérifier, essayer, lancer | [5 — Vérifier, essayer, lancer](auteur/05-verifier-essayer-lancer.md) |

## Table des matières

| | Chapitre | Contenu |
|---|---|---|
| 1 | [Vue d’ensemble](guide/01-vue-d-ensemble.md) | à quoi sert l’application, qui utilise quoi, schéma d’architecture, glossaire |
| 2 | [Démarrer](guide/02-demarrer.md) | installation, lancement, adresses, connexion depuis un ordinateur, un smartphone, un casque ; HTTPS et pare-feu ; commandes |
| 3 | [Jouer](guide/03-jouer.md) | sélectionner, se déplacer, menu, aide selon l’appareil, info-bulle et réglages de l’objet tenu, tâche en cours, **refus lisibles**, pupitre 3D, alerte « on me pointe », couleurs |
| 4 | [Administrer la scène](guide/04-administrer-la-scene.md) | objets, matériaux, animations, import `.glb` / `.fbx`, réglages, joueurs et éditeurs, annuler, export / import, niveaux Admin et MetaAdmin |
| 5 | [Environnements (domaines)](guide/05-environnements-domaines.md) | exemples livrés, `DOMAIN=`, changement à chaud, écrire un domaine, **imposer** une contrainte ou une procédure, actions 3D, `npm run derive`, import XMI, génération assistée par un assistant |
| 6 | [Rôles, droits et appareils](guide/06-roles-droits-appareils.md) | matrice des droits, restriction concrète, appareil de l’utilisateur (rôles par appareil, interaction, rendu, procédures, agents simulés), récapitulatif |
| 7a | [Mener une expérience « recherche de cibles »](guide/07a-experience-recherche-de-cibles.md) | préparer, enregistrer, mesurer, analyser, comparer ordinateur / smartphone / casque |
| 7b | [Comparer humains et agents](guide/07b-humains-et-agents.md) | agents, graine, reproductibilité, bloc « humains et agents » |
| 7c | [Générer un environnement reproductible](guide/07c-environnement-reproductible.md) | générateur, graine, aperçu, application, annulation |
| 7d | [Tester un domaine avant de l’utiliser](guide/07d-tester-un-domaine.md) | banc d’essai, rapport par couche, « jouer en tant que », chargement |
| 7e | [Importer une scène depuis un FBX](guide/07e-importer-une-scene-fbx.md) | paramètres dans les noms, classes et valeurs |
| 7f | [De la description en français à l’analyse par appareil](guide/07f-de-la-description-a-l-analyse.md) | scénario de bout en bout : génération assistée, banc d’essai, chargement, jouer en casque XR, procédure imposée, analyse par appareil |
| 8 | [Référence rapide](guide/08-reference-rapide.md) | toutes les commandes `npm run` (dont `test:*`, `llm-*`, `m2-schema`, `docs`), variables d’environnement, ports, dossier `data/`, protocole et refus |
| 9 | [Dépannage](guide/09-depannage.md) | problèmes reproduits ou rencontrés, avec remèdes ; lire un refus (`cause` : device, capability, constraint, procedure) |
| 10 | [Limites connues et suite](guide/10-limites-et-suite.md) | non vérifié, repoussé, état de chaque fonction, défauts connus non corrigés (tous lots), défauts rencontrés |

Tous les documents du dépôt sont indexés dans [docs/README.md](README.md).

## Les cinq minutes pour voir quelque chose

Dans un terminal PowerShell, dans le dossier du projet (Node.js 18 ou plus) :

```powershell
npm install
```

```powershell
npm start
```

Puis, dans un navigateur sur la même machine, ouvrez `http://localhost:8080/` (le jeu : **Continuer sur écran**), `http://localhost:8080/admin` (l’administration) et `http://localhost:8080/monitor` (le monitoring). Pour une vraie expérience avec une tâche mesurée, relancez avec un domaine :

```powershell
$env:DOMAIN = "domains/monde-initial.xrm.json"; npm start
```

et suivez le [chapitre 7a](guide/07a-experience-recherche-de-cibles.md).

## Conventions de ce guide

- **Commandes** : PowerShell, une commande par bloc quand elles se suivent. `$env:NOM = "valeur"; npm start` pose une variable d’environnement pour la durée du terminal.
- **Sorties** : les blocs `text` sous une commande sont les sorties réelles, abrégées par `…` ; les dates et chemins personnels sont remplacés.
- **Captures d’écran** : prises dans le navigateur intégré sur des **copies de données** jetables, jamais sur votre monde habituel.
- **« Non vérifié »** : ne jamais lire cela comme « acquis » ; c’est une dette de vérification.
- **« À venir »** : ce qui figure dans `todo/` n’existe pas encore.
- **Exemples livrés** : `docs/guide/exemples/` (une dizaine de domaines `labo*` et `serre-complete`, scène FBX `paillasse.fbx`, jeu d’essai de la génération assistée, simulateurs de participants). Ils sont vérifiés par `npm run test:guide`.
- **Version HTML** : `npm run docs` écrit ce guide et toute la documentation en pages HTML (menu, recherche, diagrammes) dans `docs-html/`, avec les pages de **diagrammes générés** (métamodèle, composants, domaines d’exemple) ; les sources restent les fichiers `.md`.
