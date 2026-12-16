# Guide de l’auteur — créer une application immersive partagée, sans programmer

**Pour qui ?** Pour vous qui voulez **proposer une expérience immersive à plusieurs** (sur ordinateur, smartphone ou casque) : une formation, un exercice, une visite, une expérience de recherche. Vous savez ce que vous voulez faire vivre aux participants ; vous n’êtes pas informaticien. Ce guide vous mène **pas à pas, avec un seul exemple fil rouge**, de l’idée à la séance mesurée.

Il complète le [guide d’utilisation](../00-guide-utilisateur.md) (qui explique comment l’application fonctionne) : ici on suit **vos tâches d’auteur**, dans l’ordre.

## Ce que vous allez faire, en six étapes

| # | Étape | Chapitre | Avec quoi ? |
|---|---|---|---|
| 1 | **Poser les objets** : quoi, où, à quelle taille | [1 — Poser les objets](01-poser-les-objets.md) | une page web, à la souris |
| 2 | **Donner des comportements simples** : une porte qui coulisse, un voyant, un distributeur | [2 — Comportements simples](02-comportements-simples.md) | un fichier texte : on **recopie une recette** |
| 3 | **Définir les rôles** : qui peut faire quoi | [3 — Rôles et droits](03-roles-et-droits.md) | le même fichier texte |
| 4 | **Choisir ce qu’on évalue** : une tâche mesurée, un enregistrement, des tableaux | [4 — Évaluer](04-evaluer.md) | le fichier texte, puis des boutons |
| 5 | **Vérifier, essayer, lancer** | [5 — Vérifier, essayer, lancer](05-verifier-essayer-lancer.md) | trois commandes à copier-coller |

## Ce que ce guide ne vous cache pas

- **Il n’y a pas encore d’éditeur graphique** pour les comportements et les rôles. Les objets se placent à la souris ; le reste s’écrit dans **un fichier texte** (au format JSON). Vous n’écrivez pas de programme : vous **recopiez une recette** et vous changez des noms et des nombres. Un outil vérifie votre fichier et vous dit **précisément où est la faute** ([chapitre 5](05-verifier-essayer-lancer.md)). Vous pouvez aussi **faire écrire ce fichier par un assistant conversationnel** à partir d’une description en français ([guide d’utilisation, chapitre 5 § 7](../guide/05-environnements-domaines.md)) ; cela n’a été essayé ici qu’avec des réponses écrites à la main, **pas avec un vrai assistant**.
- **Une personne de votre équipe doit installer et lancer le serveur une fois** ([chapitre 2 du guide d’utilisation](../guide/02-demarrer.md)) : c’est un programme sur un ordinateur. Ensuite, tout se fait dans le navigateur, sauf les commandes du chapitre 5.
- **Rien de ce qui suit n’a été essayé dans un casque ni sur un vrai téléphone.** Les exemples ont été rejoués dans un navigateur d’ordinateur, avec des **participants simulés** (de petits programmes qui jouent à la place de personnes). Les chiffres obtenus décrivent ces programmes, pas des personnes.

## L’exemple fil rouge : un atelier de sécurité

Un atelier de formation. Dans une salle virtuelle, des stagiaires doivent **contrôler un extincteur** (le prendre, le déclarer « vérifié »), puis **allumer le voyant de contrôle**. Il y a aussi une **porte coulissante**, un **distributeur de gants** (trois paires au plus) et un **formateur** qui, seul, peut **valider** un contrôle.

| Objet | Où dans le guide | Ce qu’il illustre |
|---|---|---|
| 2 extincteurs | chapitres 1, 2, 3 | poser des objets ; un rappel à la prise ; une case « Vérifié » que le stagiaire règle et une case « Validé » que seul le formateur règle |
| 1 porte coulissante | chapitre 2 | un déplacement à la sélection |
| 1 voyant de contrôle | chapitre 2 | un interrupteur qui s’éteint seul après 10 secondes |
| 1 distributeur de gants | chapitre 2 | un compteur et l’apparition d’objets |
| la tâche « Contrôle » | chapitre 4 | ce qu’on mesure |

Ses deux fichiers, **rejoués et vérifiés** à chaque modification du guide :

- `docs/auteur/exemples/atelier-securite.xrm.json` : les **types d’objets**, leurs comportements, les rôles et la tâche (le « modèle ») ;
- `docs/auteur/exemples/atelier-securite.xrs.json` : les **objets de départ**, avec leur position, et qui tient quel rôle (la « scène »).

## Les mots, simplement

| Mot | Ce que cela veut dire |
|---|---|
| **Objet** | une chose dans la salle : extincteur, porte, voyant… |
| **Classe** | un **type** d’objet (« Extincteur »). Tous les extincteurs partagent ses réglages et ses comportements |
| **Propriété** | un **réglage** d’une classe : « Vérifié » (oui / non), « Gants restants » (0 à 3) |
| **Machine** | un **comportement** : « quand on sélectionne la porte, elle coulisse ». Elle a des états et des règles de passage |
| **Rôle** | **ce qu’une personne est** dans l’expérience (stagiaire, formateur) ; il fixe ce qu’elle a le droit de faire |
| **Procédure** | une **tâche en étapes** que le serveur suit et mesure (prendre → vérifier → allumer) |
| **Domaine** | l’ensemble des deux fichiers ci-dessus : c’est « votre application » |
| **Séance** | un moment où des participants jouent ; on peut l’**enregistrer** puis l’**analyser** |
| **Banc d’essai** | l’outil qui **vérifie** votre domaine et le fait jouer par des participants simulés, avant de le charger |

## Les trois commandes dont vous aurez besoin

Toutes se tapent dans un terminal, dans le dossier du projet (un collègue technique vous montre en une minute où). Elles ne modifient rien : elles **vérifient** ou **simulent**.

| Pour… | Commande |
|---|---|
| vérifier votre fichier | `npm run derive -- --verify <modèle> <scène>` |
| voir qui peut quoi | `npm run roles -- <modèle>` |
| passer le banc d’essai complet | `npm run bench -- <modèle>` |

Le [chapitre 5](05-verifier-essayer-lancer.md) les rejoue sur l’exemple.

Ensuite : [1 — Poser les objets](01-poser-les-objets.md).
