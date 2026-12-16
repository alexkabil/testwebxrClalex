# 1 — Vue d’ensemble

[← Guide](../00-guide-utilisateur.md) · suivant : [2 — Démarrer](02-demarrer.md)

## À quoi sert l’application

XR Multi est un **espace virtuel partagé** : plusieurs personnes s’y retrouvent en même temps, chacune depuis son **ordinateur**, son **smartphone** ou un **casque XR** (Meta Quest, Pico), et voient les autres bouger, regarder et manipuler des objets en temps réel. Un **serveur** (un programme Node.js sur un ordinateur) tient l’état du monde et le diffuse ; chaque joueur ouvre une page web (three.js, avec WebXR pour les casques).

Ce n’est pas seulement un jeu : c’est un **instrument d’expérimentation**. L’application sait **enregistrer** ce que font les participants, **mesurer** des tâches (qui a fait quoi, combien de temps, avec quels détours), faire entrer des **agents virtuels** qui jouent la même tâche, **générer** des environnements reproductibles et **vérifier** un environnement avant de l’utiliser. Tout cela est décrit dans les chapitres suivants, avec des exemples rejoués.

## Qui utilise quoi

| Rôle | Qui | Ce qu’il fait | Où |
|---|---|---|---|
| **Joueur** (rôle `Participant`) | un participant | se déplace, sélectionne des objets, règle les valeurs de l’objet qu’il tient | page du jeu : `https://<adresse du PC>:8443` (ou `http://localhost:8080` sur la machine serveur) |
| **Éditeur** | un joueur à qui l’administrateur a donné ce droit | ajoute ou retire des objets depuis le **pupitre 3D** dans la scène | même page |
| **Administrateur** (`Admin`) | l’expérimentateur ou le développeur | ajoute, déplace, modifie, importe des objets ; charge un domaine ; gère agents et générateurs | `http://localhost:8080/admin` (machine serveur) |
| **Moniteur** (`Moniteur`) | l’expérimentateur pendant une séance | voit les clients, la carte, le journal ; démarre les procédures ; **enregistre** et lit l’analyse | `http://localhost:8080/monitor` (machine serveur) |
| **MetaAdmin** | le développeur d’un domaine | lance le **banc d’essai** et les **sessions de test** | `http://localhost:8080/admin?level=meta` |

L’administration et le monitoring sont **réservés à la machine du serveur** (ils refusent les connexions venues du réseau) ; ce choix de sécurité se modifie avec des variables d’environnement (chapitre 8), au risque de les ouvrir à tout le réseau.

## Schéma d’ensemble

```mermaid
flowchart LR
  subgraph Clients["Clients (navigateurs)"]
    PC["Ordinateur"]
    PH["Smartphone"]
    VR["Casque Quest / Pico"]
  end
  subgraph Locale["Machine du serveur (localhost)"]
    ADM["/admin<br/>administration 2D"]
    MON["/monitor<br/>monitoring, enregistrement, analyse"]
  end
  subgraph Serveur["Serveur Node.js (server/index.js)"]
    WORLD["Monde<br/>objets, joueurs, sélection"]
    DOM["Domaine chargé<br/>classes, rôles, droits"]
    ENG["Moteurs<br/>machines à états, procédures,<br/>agents, générateurs"]
    REC["Enregistreur + analyse"]
  end
  DATA[("data/<br/>world.json, models/, recordings/,<br/>backups/, derived/")]
  LIB[("domains/<br/>*.xrm.json + *.xrs.json")]
  PC & PH & VR -- "HTTPS 8443 + WebSocket /ws" --> WORLD
  ADM & MON -- "HTTP 8080 (boucle locale)" --> WORLD
  LIB -- "chargé au démarrage ou à chaud" --> DOM
  DOM --> WORLD
  DOM --> ENG
  ENG --> WORLD
  WORLD --> REC
  WORLD <--> DATA
  REC --> DATA
```

Trois idées à retenir :

1. **Le serveur décide.** Tout ce qui vient d’un navigateur ou d’un fichier est relu et borné ; un client modifié ne peut pas se donner des droits. Les joueurs et les agents passent par les **mêmes règles**.
2. **Sans option, rien ne change.** Sans domaine chargé, l’application se comporte comme à l’origine (24 objets, sélection, administration, enregistrement). Chaque fonction avancée (domaine, procédures, agents, générateurs, contraintes ou procédures imposées, adaptation à l’appareil) ne s’active que si le domaine la déclare.
3. **Tout se rejoue.** Même graine, même environnement ; l’enregistrement contient tout ce qu’il faut pour recalculer l’analyse.

Et une règle qui revient partout : **l’appareil déclaré par un client ne donne jamais un droit de plus.** Il peut seulement retirer un rôle, adapter l’interface ou marquer une mesure ; ce que quelqu’un a le droit de faire ne dépend que de ses rôles ([chapitre 6](06-roles-droits-appareils.md)).

## Glossaire

| Terme | Définition |
|---|---|
| **Monde** | l’ensemble des objets en ce moment sur le serveur ; sauvegardé dans `data/world.json`. |
| **Objet** | une chose dans le monde : forme ou modèle 3D, position, matière, animation. Un joueur peut le **sélectionner** (le « tenir »). |
| **Scène** | deux sens : (1) le contenu 3D visible ; (2) dans un **domaine**, le fichier `.xrs.json` qui liste les objets de départ (les **instances**). |
| **Domaine** | une description du monde faite de **deux fichiers** : un **modèle** (`.xrm.json`) et une **scène** (`.xrs.json`). C’est lui qui dit quelles sortes d’objets existent, quels sont leurs réglages, qui a le droit de quoi et quelle tâche mesurer. |
| **Modèle (M1)** | la partie « types » d’un domaine : classes, propriétés, rôles, machines, procédures, agents, générateurs. |
| **Scène (M0)** | la partie « instances » d’un domaine : les objets réels, leurs valeurs, les agents, la graine. |
| **Classe** | un type d’objet du domaine (« Lentille », « Balise »). Elle a des **propriétés**. |
| **Propriété** | un réglage typé d’une classe : booléen, entier, décimal borné, énuméré, texte, couleur. Le serveur refuse une valeur hors limites. |
| **Machine à états** | un petit automate (états, transitions) exécuté par le serveur ; par exemple la règle « le dernier joueur prend l’objet ». |
| **Procédure** | une tâche en étapes (`Chercher → Evaluer → Etiqueter`) que le serveur **observe et mesure**. Elle ne refuse rien, **sauf si le domaine l’impose** (**procédure imposée**, `enforceSteps`). |
| **Contrainte imposée** | une condition de classe (« une lentille réglée ne dépasse pas 25 °C ») que le serveur **fait respecter** (`enforceConstraints`) : tout changement qui la violerait est refusé. Sans cette option, elle n’est que vérifiée par le banc d’essai. |
| **Action 3D** | ce qu’une machine à états peut faire dans la scène : déplacer un objet (`move`), en faire apparaître (`spawn`) ou disparaître (`despawn`), jouer un clip d’animation (`playClip`). |
| **Agent** | un joueur virtuel piloté par le serveur, soumis aux mêmes règles qu’un humain. |
| **Générateur** | une recette qui produit des objets de façon déterministe (anneaux, grille, semis) à partir d’une **graine**. |
| **Graine** | un entier qui rend un tirage au hasard reproductible : même graine, même résultat. |
| **Rôle** | ce qu’un acteur est dans le domaine (`Participant`, `Editeur`, `Admin`, `Moniteur`, `MetaAdmin`) ; il porte une liste d’**actions permises**. |
| **Appareil** | la classe de matériel *déclarée* par le client : `computer`, `smartphone`, `tablet`, `xr-headset`, `other`. Il sert à l’analyse, à adapter l’interface et à limiter qui tient un rôle ; **jamais** à accorder un droit. Un appareil peut aussi être **forcé** (session de test) ou **simulé** (agent). |
| **Banc d’essai** | l’outil qui vérifie un domaine couche par couche dans un serveur jetable, avant de le charger. |
| **Session de test** | une session de jeu ouverte par le MetaAdmin avec des rôles et un appareil **forcé** choisis (« jouer en tant que », par un billet à usage unique) ; marquée « test ». |
| **Génération assistée** | faire écrire un domaine par un assistant conversationnel : l’application fabrique la consigne et **vérifie** la réponse collée, **sans appeler aucun modèle** ni rien envoyer. |
| **Refus** | réponse du serveur à une action qu’il n’accepte pas (`deny`) ; sa **cause** dit pourquoi : rôle, appareil, capacité, contrainte, procédure ([chapitre 9](09-depannage.md)). |
| **Enregistrement / analyse** | l’enregistrement garde les événements bruts d’une séance ; l’analyse en tire des indicateurs (distance, immobilité, sélections, procédures, appareils). |
| **WebXR** | la technologie des navigateurs qui permet la réalité virtuelle ou augmentée ; elle exige une page en **HTTPS**. |

## Où aller ensuite

- **Vous créez une application et vous n’êtes pas informaticien** : le [guide de l’auteur](../auteur/00-lisez-moi.md) (objets, comportements, rôles, évaluation, un exemple fil rouge).
- Installer et lancer : [chapitre 2](02-demarrer.md).
- Mener une expérience de bout en bout : [chapitre 7a](07a-experience-recherche-de-cibles.md) ; ou tout enchaîner (génération, banc d’essai, casque XR, procédure imposée, analyse) : [chapitre 7f](07f-de-la-description-a-l-analyse.md).
- Comprendre l’architecture du code : [docs/01](../01-guide-architecture.md).
