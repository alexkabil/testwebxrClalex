# 3 — Jouer

[← Guide](../00-guide-utilisateur.md) · précédent : [2 — Démarrer](02-demarrer.md) · suivant : [4 — Administrer la scène](04-administrer-la-scene.md)

**Public** : le participant, et l’expérimentateur qui doit expliquer ce que le participant voit.

Ce chapitre décrit la page du jeu. Les commandes (clavier, souris, manettes) sont dans le [tableau du chapitre 2](02-demarrer.md#7-commandes).

## L’écran d’accueil

À l’ouverture de la page, un écran d’accueil propose : votre **pseudo**, votre **couleur**, un encadré **Réglages** (vitesse de déplacement, sons, fondu, teinte), puis les boutons **Entrer en VR** (casque) et **Continuer sur écran (clavier / souris)**. Une ligne indique « WebXR : VR oui/non, AR oui/non ». En haut de l’écran de jeu, une pastille montre votre pseudo, le nombre de joueurs, la latence et les images par seconde ; un bouton **Menu** rouvre les réglages ; un journal en bas à gauche liste les événements (arrivées, sélections, erreurs).

## Ce que fait chaque joueur : sélectionner

- **Viser** un objet (le rayon de la manette ou le pointeur de la souris) fait apparaître son **info-bulle** : nom, qui le tient, qui le regarde.
- **Sélectionner** (gâchette ou clic) vous fait **tenir** l’objet : un halo à votre couleur l’entoure.
- **Prise de contrôle.** Par défaut, **le dernier joueur qui sélectionne prend l’objet** ; l’ancien propriétaire est prévenu (son, vibration, message au journal). L’administrateur peut passer au mode **propriétaire unique** (la tentative est alors refusée avec le motif `busy`). Les objets qu’un joueur tient sont libérés à sa déconnexion.
- **Plusieurs joueurs sur un même objet** (en le tenant ou en le survolant) : son halo **mélange** leurs couleurs (additif par défaut : rouge + vert = jaune) ; l’administrateur peut choisir moyenne, un anneau par joueur ou une couleur de conflit fixe.
- Un objet **non sélectionnable** (le décor : ville, sol, murs) ne se prend pas. Le **rayon de pointage ne traverse rien** : on ne vise pas à travers un mur.

## Se déplacer

- **Marcher** : stick gauche (casque), touches Z Q S D ou flèches (ordinateur).
- **Se téléporter** : stick droit vers l’avant ou grip, puis relâcher (casque) ; clic au sol (ordinateur).
- **Tourner** : stick droit par crans de 30° (casque), glisser ou touches **E** / **R** (ordinateur).
- Le **décor n’empêche jamais de se déplacer** : il arrête seulement le rayon de sélection. La **zone navigable** (un disque de 18 m par défaut) borne les déplacements ; l’administrateur la règle.
- **Retour au départ** : bouton « Départ » du menu ou touche **H**.

## Le menu de réglages

**Aide à l’écran.** Le texte en bas de l’écran suit votre appareil et votre mode : **clavier / souris** sur ordinateur (clic, glisser, ZQSD, `L`) ; **toucher** sur smartphone et tablette (toucher pour sélectionner ou se téléporter, glisser le doigt pour regarder ; pas de clavier) ; **manettes** en VR (gâchette, sticks, B = menu, X / Y = journal), affichées un instant en entrant dans la session ; en **AR**, toucher sur un smartphone ou une tablette, manettes sur un casque. Un domaine peut aussi adapter la taille de l’info-bulle, le retour de survol ou le pointage selon l’appareil ([chapitre 6](06-roles-droits-appareils.md) § 7).

Bouton **Menu** (ordinateur) ou touche **B** (manette droite ; le menu s’affiche sur la gauche). On y règle : **pseudo**, **couleur** (les pastilles barrées sont déjà prises ; chaque joueur a une couleur unique), **vitesse** de déplacement, **retours sonores** (sélection, refus, téléportation), **fondu au noir** à la téléportation (confort en VR) et **teinte de l’écran** quand un joueur vous pointe (voir plus bas). Le son n’est autorisé par les navigateurs qu’après un **premier clic ou toucher** dans la page.

## L’info-bulle et le réglage des paramètres de l’objet tenu

Sur un objet que vous **tenez**, l’info-bulle reste affichée même quand votre rayon est ailleurs et devient un **petit panneau de réglage** :

![Client joueur : l’objet « Objet 8 » est tenu (halo rouge) ; son info-bulle propose Trouvé (Non), Confiance (étoiles) et Étiquette](../img/01-vue-joueur-info-bulle.png)

*Figure — Un joueur tient « Objet 8 » (halo rouge à sa couleur). L’info-bulle propose **Trouvé** (booléen), **Confiance** (de 0 à 5 étoiles) et **Étiquette** (aucune, cible, leurre, neutre). Elle disparaît dès que l’on relâche l’objet.*

- Seul **le propriétaire** (et l’administrateur, depuis l’inspecteur) peut modifier ces valeurs ; le serveur vérifie.
- **Avec un domaine**, le panneau est **généré à partir des propriétés de la classe** de l’objet : avec le domaine `labo` ([chapitre 5](05-environnements-domaines.md)), une lentille propose *Réglée* et *Température* (voir la figure du [chapitre 7d](07d-tester-un-domaine.md)). Seules les propriétés que **vos rôles** peuvent écrire y figurent.
- Les réglages des textes, couleurs et références ne sont pas modifiables en VR (pas de clavier).
- Chaque changement est enregistré dans l’enregistrement de session (événement `param`).

## La « Tâche en cours »

Quand l’expérimentateur démarre une **procédure** (chapitre [7a](07a-experience-recherche-de-cibles.md)), un panneau **« Tâche en cours »** indique l’étape, votre rôle et la consigne (figure du chapitre 7a). Il ne gêne ni le pointage ni la téléportation. **La procédure observe : elle ne vous empêche jamais de faire autre chose**, mais ce que vous faites est mesuré — sauf si le domaine l’**impose** (lot M2) : alors une sélection, une désélection ou un réglage qu’aucune étape n’attend est refusé, et votre journal (ou une bulle dans le casque) dit quelle étape est attendue ([chapitre 5](05-environnements-domaines.md), « Imposer une procédure »).

## Alerte quand un joueur vous pointe

Quand un autre joueur **pointe son rayon sur vous**, votre écran se **teinte à sa couleur** (couleurs mélangées s’ils sont plusieurs), vous entendez un signal et le journal affiche un message. La teinte se désactive dans les réglages (confort, photosensibilité) ; le message reste.

## Le pupitre 3D (éditeurs seulement)

Le **pupitre 3D** est un objet de la scène (un carré orange « P » sur le plan d’administration) qui permet d’**ajouter** ou de **retirer** des objets depuis le monde. Il est réservé aux **éditeurs** : l’administrateur donne ce droit à un joueur connecté (panneau « Joueurs connectés » de l’administration) ; le serveur refuse les demandes des autres (`not-editor`). Le droit suit le joueur (par un jeton) après une reconnexion. Un éditeur ne peut pas retirer le décor non sélectionnable. Avec un domaine, le pupitre propose un bouton **par classe** d’objet concrète et sélectionnable. Position et hauteur se règlent dans l’administration (*Réglages…*, de 0,3 à 2,5 m).

> **Non revu** dans ce lot : le pupitre lui-même, la teinte « on me pointe » et les manettes n’ont pas été rejoués ; ils sont décrits d’après la documentation du projet (README et [docs/04](../04-administration.md)) et couverts par les tests automatiques (`npm run test`).

## Couleurs et identité

Chaque joueur a une **couleur unique** (douze pastilles) qui colore son rayon, son avatar, son survol et le halo des objets qu’il tient. Un joueur qui se reconnecte garde son identité par un jeton ; sinon il apparaît comme un nouveau joueur (y compris dans l’analyse). Les **agents** (joueurs virtuels, [chapitre 7b](07b-humains-et-agents.md)) ont aussi un nom, une couleur et un avatar marqué « AGENT ».

Ensuite : [4 — Administrer la scène](04-administrer-la-scene.md).
