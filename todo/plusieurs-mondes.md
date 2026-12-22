# Plusieurs mondes en même temps (salles) — notes de reprise

**Statut : repoussé** (décision de l'utilisateur, 2026-12-10). Rien n'est implémenté.

## Ce que ce n'est pas

- Ce n'est **pas** changer de domaine pendant que le serveur tourne : c'est le lot 1 (rechargement à chaud), qui remplace le monde unique.
- Ce n'est **pas** importer un domaine dans un autre (`imports`) : voir « À décider » dans [TODO.md](TODO.md).

## Ce que ce serait

Plusieurs mondes indépendants (« salles ») servis par le même processus, chacun avec son domaine, ses objets, ses joueurs, ses agents, ses procédures et ses enregistrements.
Cas d'usage : plusieurs groupes ou essais en parallèle sur une seule machine.

## Pourquoi c'est lourd

Le serveur est construit autour d'**un seul monde** : une instance `World` partagée et des moteurs uniques (`BehaviorEngine`, `ActivityEngine`, `AgentRuntime`) créés au démarrage dans `server/index.js`.
Tout ce qui suit est donc à rendre « par salle » :

| Élément | Aujourd'hui | À faire |
|---|---|---|
| `World`, moteurs, domaine | singletons de `server/index.js` | un contexte `Room` qui les contient |
| Connexions WebSocket | un seul `/ws` | choix de salle (`/ws?room=…`), diffusions limitées à la salle |
| Persistance | `DATA_DIR/world.json`, `models/`, `recordings/` | `DATA_DIR/rooms/<id>/…` ; modèles `.glb` partagés ou par salle |
| Enregistreur et analyse | un enregistrement à la fois | un par salle ; l'API `/api/rec` doit nommer la salle |
| Administration et monitoring | un monde | sélecteur de salle ; création / suppression de salles |
| Identifiants | `u<n>`, `obj-<n>`, `ag-<id>` globaux | uniques par salle |
| Limites et débit | par joueur | ajouter des limites globales (nombre de salles, joueurs total) |
| Client | un monde | choix de la salle à l'accueil |

## Découpage proposé si on s'y remet

1. **Extraire `Room`** sans changer le comportement (une seule salle « default ») : refactoring couvert par les suites existantes (16 quand cette fiche a été écrite, 50 aujourd'hui).
2. Persistance par salle + migration de `data/` actuel vers `rooms/default/`.
3. Routage WebSocket et diffusions par salle ; API HTTP avec la salle en paramètre.
4. Administration / monitoring avec sélecteur ; création de salles depuis un domaine de la bibliothèque (lot 1).
5. Limites globales, tests de charge, documentation.

Taille : **L à XL**. Le point 1 est le seul risque de régression : il faut le faire en premier, avec les suites actuelles comme garde-fou.

## Alternative bien moins chère

Lancer **plusieurs processus** du serveur, chacun avec son `DATA_DIR`, son domaine et ses ports (`HTTP_PORT`, `HTTPS_PORT`). Aucune modification de code ; la contrainte est de gérer les ports et les certificats.
À essayer avant de décider d'un vrai multi-salles.
