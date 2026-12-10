# 10 — Limites connues et suite

[← Guide](../00-guide-utilisateur.md) · précédent : [9 — Dépannage](09-depannage.md)

Ce chapitre dit **ce qui n’est pas vérifié**, **ce qui est repoussé**, l’**état de chaque fonction**, et les **défauts rencontrés en écrivant ce guide**. Tout ce qui est dans `todo/` est « à venir ou décidé plus tard » : **rien de cela n’est disponible aujourd’hui**.

## 1. Ce qui n’est pas vérifié

| Quoi | Pourquoi | Conséquence |
|---|---|---|
| **Casque VR / AR** (Quest, Pico) | aucun casque n’a été utilisé, ni pour les phases, ni pour ce guide | les étapes de connexion en casque, les manettes, la carte de tâche fixée à la tête, le pupitre 3D, la teinte « on me pointe » sont décrits d’après la documentation et les tests, jamais vus |
| **Vrai smartphone, iPhone, iPad, tablette** | seule l’**émulation mobile** du navigateur de bureau a été utilisée | détection d’appareil vérifiée en émulation (Android / Pixel 8) ; tactile réel et performances non vus |
| **Vrai export XMI** (Papyrus, Modelio) | les deux fichiers d’exemple sont écrits à la main « dans le style » de ces logiciels | le premier vrai export demandera sans doute des ajustements du profil ; le modeleur n’est pas choisi |
| **Autre machine** | tout s’est déroulé sur un seul PC Windows 10, Node 26 | l’empreinte de référence des générateurs et la reproductibilité des agents ne sont **pas comparées** à un autre système ; le pare-feu, l’accès depuis un autre appareil du réseau et le Wi-Fi n’ont pas été essayés |
| **FBX réel** | seul un fichier d’exemple fabriqué à la main a été importé | un FBX de Blender, Maya… n’a pas été essayé |
| **Charge** | agents mesurés une fois hors réseau (20 agents, tick médian 1,6 ms) | rien sur un PC modeste ni avec beaucoup de joueurs |
| **Interface d’administration** | vérifiée à la main ; **pas de test automatisé de l’interface**, seulement du protocole | les écrans décrits sont ceux vus pour ce guide |
| **Participants humains** | les expériences du guide utilisent des participants **simulés** | les chiffres des analyses décrivent des scripts, pas des personnes |

## 2. État de chaque fonction

« Stable » = couverte par des tests automatiques **et** rejouée ou vue à l’écran sur ordinateur. « Non vérifié » = voir ci-dessus.

| Fonction | État |
|---|---|
| Serveur, sélection, déplacement, couleurs, info-bulle de l’objet tenu | stable (ordinateur) ; **non vérifié** au casque |
| Administration : plan, inspecteur, import `.glb` / `.fbx`, scène 3D, export / import JSON, annuler / rétablir | stable (protocole testé) ; interface **vue à la main**, sans test automatisé |
| Enregistrement, analyse, CSV (joueurs, sélections, procédures, étapes) | stable |
| Domaine : chargement, validation, propriétés typées, interfaces générées | stable |
| Changement de domaine **à chaud**, bibliothèque, sauvegardes | stable ; pas de bouton « restaurer » |
| Machines à états (la prise de contrôle des objets) | stable |
| Procédures et tâches mesurées | stable ; observent sans jamais refuser |
| Agents | stable (un agent suit une procédure, poursuit un but ou réagit) ; **pas** d’intelligence artificielle ; ajout et messages non rejoués à la main pour ce guide |
| Générateurs (anneaux, grille, semis) | stable ; reproductibilité entre machines non vérifiée |
| Droits par rôle (`allowedActions`) | stable ; interface restreinte vue sur ordinateur seulement |
| Appareil de l’utilisateur | stable comme **déclaration et analyse** ; sans effet sur les droits ni les comportements |
| Banc d’essai et sessions de test | stable ; horloge non accélérée ; pas de client « humain » scripté dans les procédures |
| Import XMI (UML) | **non vérifié** sur de vrais exports ; sûr face aux fichiers piégés |
| Import FBX / `.glb` | stable ; FBX réel non vérifié |
| Connexion en casque, manettes | **non vérifié** |

## 3. Ce qui est repoussé : `todo/`

Ces chantiers sont **volontairement non faits** ; les notes de reprise sont dans [`todo/TODO.md`](../../todo/TODO.md) et ses fichiers.

| Chantier | Où | Statut |
|---|---|---|
| Génération d’environnement assistée par un modèle de langage | [`todo/generation-assistee.md`](../../todo/generation-assistee.md) | décidé : pas pour l’instant |
| Plusieurs mondes en même temps (salles indépendantes) | [`todo/plusieurs-mondes.md`](../../todo/plusieurs-mondes.md) | décidé : pas pour l’instant (le changement de domaine à chaud couvre les essais successifs) |
| Stéréotype d’appareil, étapes 2 à 4 (appareil lisible par les expressions, droits et interaction par appareil) | [`todo/stereotype-utilisateur-systeme.md`](../../todo/stereotype-utilisateur-systeme.md) | à décider |
| Éditeur graphique du modèle | `todo/TODO.md` | à décider |
| Domaines qui en importent d’autres (`imports`) | `todo/TODO.md` | accepté par le format, non résolu |
| Nouvelles actions 3D dans les machines (`move`, `spawn`, `despawn`, `playClip`) | `todo/TODO.md` | à décider |
| Contraintes de classe imposées par le moteur | `todo/TODO.md` | analysées et évaluées par le banc d’essai, jamais imposées |
| Droits qui dépendent de l’appareil | `todo/TODO.md` | à décider avec le stéréotype d’appareil |
| Procédures qui **refusent** les actions hors procédure | `todo/TODO.md` | à décider (aujourd’hui : observation seule) |
| `fromTemplate` (générateurs) | `todo/TODO.md` | non réalisé, faible priorité |

## 4. Problèmes rencontrés en écrivant ce guide

Aucun n’a été « corrigé » dans le code de l’application : ce lot ne modifie que la documentation, les exemples et les tests. Ils sont aussi notés dans [`todo/TODO.md`](../../todo/TODO.md).

1. **Port occupé : le serveur ne s’arrête pas.** Un second `npm start` sur des ports pris écrit deux `uncaughtException … EADDRINUSE` puis **continue de tourner sans écouter**. Il faut le fermer à la main. *Reproduit.*
2. **Humain et agent sur le même objet : l’étape `Evaluer` ne peut pas être accomplie.** Si l’objet est déjà « trouvé », régler « Trouvé = Oui » ne change rien et le serveur ignore le réglage (`unchanged`) : aucun événement, l’étape reste active et l’exécution finit **abandonnée**. Cela fausse la mesure dès que deux acteurs partagent des objets. *Reproduit* (7b).
3. **Banc d’essai, couche « Interfaces » : avertissements trompeurs avec un rôle personnalisé.** Dans une variante du domaine `labo` où le droit d’écriture était donné à un rôle `Etudiant` (affecté à tout joueur par `assignments`), le banc a averti « le rôle Participant peut régler mais aucune propriété ne lui est modifiable » alors que la procédure a bien réussi dans le même rapport (`réussie par Banc-Etudiant`). *Cause probable* : la couche ne regarde que les rôles de session (`Participant`, `Editeur`) et ignore ceux des affectations de scène. *Contournement* : utiliser les rôles standard dans `writableBy`, comme `docs/guide/exemples/labo.xrm.json`.
4. **Import de scène 3D : la liste déroulante des classes écrase `selectable=0` du nom du nœud**, alors qu’un `class=` écrit dans le nom l’applique avant les paramètres explicites. Et la fenêtre cite une clé interne `originalName` parmi les « ignorés » à chaque nœud (bruit sans conséquence). *Reproduit* (7e).
5. **Fenêtres de l’administration ouvertes trop tôt** : le banc d’essai ouvert avant la connexion affiche « (bibliothèque vide) » et « niveau Admin ». *Reproduit* ; il suffit d’attendre « connecté » et de rouvrir.
6. **Aide « clavier » sur smartphone** : le texte d’aide en bas de l’écran parle de clic, glisser et ZQSD même sur un téléphone (vu en émulation mobile).
7. **Aucun bouton pour restaurer une sauvegarde du monde** : la procédure est manuelle (copier `backups/<id>/world.json` sur `data/world.json`). Déjà connu ([docs/14](../14-rechargement-et-bibliotheque-de-domaines.md)).

## 5. Pour la suite

- **Premier essai en casque** : suivre le [chapitre 2](02-demarrer.md) section 6, puis noter ce qui diffère ; c’est la plus grande dette de vérification.
- **Premier vrai export XMI** : importer, lire le rapport de conversion, ajuster le profil.
- **Étude avec de vrais participants** : reprendre [7a](07a-experience-recherche-de-cibles.md) avec des personnes à la place des participants simulés, noter la graine et le domaine, répartir les objets si des agents sont présents.
- Un bilan de ce qui a été fait phase par phase : [docs/13](../13-resume-des-phases.md).
