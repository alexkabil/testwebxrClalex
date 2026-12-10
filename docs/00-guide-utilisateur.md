# 00 — Guide d’utilisation de XR Multi (version finale)

XR Multi est une application **WebXR multi-utilisateurs** : un serveur Node.js et un client three.js, où des joueurs sur **ordinateur, smartphone ou casque XR** (Quest, Pico) partagent un monde en temps réel. Elle sert aussi d’**instrument d’expérimentation** : enregistrement et analyse de sessions, tâches mesurées, agents virtuels, environnements générés, vérification d’un environnement avant son utilisation.

Ce guide explique **comment s’en servir**, avec des **exemples concrets rejoués pour de bon** : chaque commande a été exécutée et les sorties citées sont les sorties réelles (abrégées). Ce qui n’a pas pu être essayé (casque, vrai téléphone, vrai export UML, autre machine) est marqué **« non vérifié »** à l’endroit où il apparaît, et résumé au [chapitre 10](guide/10-limites-et-suite.md).

> **Participants simulés.** Les expériences des chapitres 7a, 7b et 7d font jouer des **participants simulés** (un petit programme, `docs/guide/exemples/simuler-participants.mjs`) pour produire de vraies sorties sans réunir des personnes. Les chiffres obtenus décrivent ce programme, pas un comportement humain.

## Par où commencer

| Vous êtes… | Lisez dans cet ordre |
|---|---|
| **un participant** qui doit entrer dans le monde | [2 — Démarrer](guide/02-demarrer.md) (connexion), [3 — Jouer](guide/03-jouer.md) |
| **l’expérimentateur** qui conduit des essais | 1, 2, 4, puis [7a — Recherche de cibles](guide/07a-experience-recherche-de-cibles.md), [7b](guide/07b-humains-et-agents.md) ; [9 — Dépannage](guide/09-depannage.md) |
| **le développeur** qui écrit des environnements | 5, 6, [7c](guide/07c-environnement-reproductible.md), [7d](guide/07d-tester-un-domaine.md), [7e](guide/07e-importer-une-scene-fbx.md), 8 |

## Table des matières

| | Chapitre | Contenu |
|---|---|---|
| 1 | [Vue d’ensemble](guide/01-vue-d-ensemble.md) | à quoi sert l’application, qui utilise quoi, schéma d’architecture, glossaire |
| 2 | [Démarrer](guide/02-demarrer.md) | installation, lancement, adresses, connexion depuis un ordinateur, un smartphone, un casque ; HTTPS et pare-feu ; commandes |
| 3 | [Jouer](guide/03-jouer.md) | sélectionner, se déplacer, menu, info-bulle et réglages de l’objet tenu, pupitre 3D, alerte « on me pointe », couleurs |
| 4 | [Administrer la scène](guide/04-administrer-la-scene.md) | objets, matériaux, animations, import `.glb` / `.fbx`, réglages, joueurs et éditeurs, annuler, export / import |
| 5 | [Environnements (domaines)](guide/05-environnements-domaines.md) | exemples livrés, `DOMAIN=`, changement à chaud, `npm run derive`, écrire un domaine, import XMI |
| 6 | [Rôles, droits et appareils](guide/06-roles-droits-appareils.md) | matrice des droits, restriction concrète, appareil de l’utilisateur |
| 7a | [Mener une expérience « recherche de cibles »](guide/07a-experience-recherche-de-cibles.md) | préparer, enregistrer, mesurer, analyser, comparer ordinateur / smartphone / casque |
| 7b | [Comparer humains et agents](guide/07b-humains-et-agents.md) | agents, graine, reproductibilité, bloc « humains et agents » |
| 7c | [Générer un environnement reproductible](guide/07c-environnement-reproductible.md) | générateur, graine, aperçu, application, annulation |
| 7d | [Tester un domaine avant de l’utiliser](guide/07d-tester-un-domaine.md) | banc d’essai, rapport par couche, « jouer en tant que », chargement |
| 7e | [Importer une scène depuis un FBX](guide/07e-importer-une-scene-fbx.md) | paramètres dans les noms, classes et valeurs |
| 8 | [Référence rapide](guide/08-reference-rapide.md) | commandes `npm run`, variables d’environnement, ports, dossier `data/`, protocole |
| 9 | [Dépannage](guide/09-depannage.md) | problèmes reproduits ou rencontrés, avec remèdes |
| 10 | [Limites connues et suite](guide/10-limites-et-suite.md) | non vérifié, repoussé, état de chaque fonction, défauts rencontrés |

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
- **Exemples livrés** : `docs/guide/exemples/` (domaines `labo` et `labo-visite`, scène FBX `paillasse.fbx`, simulateur de participants). Ils sont vérifiés par `npm run test:guide`.
