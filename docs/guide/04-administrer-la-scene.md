# 4 — Administrer la scène

[← Guide](../00-guide-utilisateur.md) · précédent : [3 — Jouer](03-jouer.md) · suivant : [5 — Environnements (domaines)](05-environnements-domaines.md)

**Public** : l’expérimentateur (préparer l’environnement) et le développeur.

L’**administration** est une page 2D, `http://localhost:8080/admin`, **ouverte sur la machine du serveur seulement**. Tout ce que vous y faites est envoyé au serveur, **validé et corrigé par lui**, puis diffusé en direct à tous les joueurs connectés : un casque voit l’objet bouger, changer de matière ou démarrer son animation sans recharger la page.

![Administration : colonne de gauche (domaine, objets, ajout, import, bibliothèque, joueurs, agents), plan de dessus avec la zone navigable et un tore sélectionné, inspecteur à droite](../img/02-administration-plan-inspecteur.png)

*Figure — L’administration. À gauche : domaine en service, liste des objets, ajout et import, bibliothèque de modèles, joueurs connectés, agents. Au centre : le plan de dessus (le cercle bleu est la zone navigable de 18 m, le carré orange « P » est le pupitre 3D). À droite : l’aperçu 3D et l’inspecteur de l’objet choisi (ici un tore).*

> **Ce qui a été vu à l’écran** pour ce guide : le plan, la sélection d’un objet, l’inspecteur, le panneau Domaine, les Générateurs, les Agents, le banc d’essai (dont le choix de l’appareil forcé de « Jouer en tant que… »), l’import de scène 3D, l’annulation. Les actions d’édition plus fines (formes, matériaux, animations) sont décrites d’après la documentation de l’administration ([docs/04](../04-administration.md)) et couvertes par les tests automatiques du protocole (`test/admin.test.mjs`) : l’interface n’a **pas de test automatisé**.

## Objets et formes

| Action | Comment |
|---|---|
| Ajouter une forme | choisir la forme (cube, sphère, icosaèdre, cylindre, tore, cône, octaèdre) puis **+ Ajouter** (au centre de la vue), ou **double-clic** sur le plan |
| Déplacer | **glisser** sur le plan (aimantation à 0,25 m, désactivable), **flèches** (0,25 m ; Maj = 1 m), ou les champs *Position* de l’onglet Objet |
| Dupliquer / supprimer | boutons de l’onglet Objet, **Ctrl+D** / **Suppr** |
| Centrer le plan sur un objet | **double-clic** dans la liste |
| Zoom du plan | **molette** |

Avec un **domaine** chargé, la liste de formes devient la liste des **classes** (par exemple *Lentille*, *Miroir* avec le domaine `labo`) et l’inspecteur affiche les propriétés de la classe ([chapitre 5](05-environnements-domaines.md)).

L’onglet **Objet** de l’inspecteur règle : nom, forme, position, rotation, échelle, catégorie (statique / animé), et des cases qui décident ce que les joueurs peuvent faire de l’objet :

- **Joueurs peuvent le sélectionner** : décochée, l’objet devient du **décor** (non sélectionnable) ;
- **Rayon** : décochée, le rayon de pointage **traverse** l’objet (utile pour un sol ou un grand décor) ;
- **Forme** : l’objet tenu prend la forme associée à son propriétaire et grossit un peu.

## Matériaux et shaders

L’onglet **Matériau** propose des préréglages rapides (plastique, métal, or, verre, néon, cartoon, fil de fer), le type (standard, physique, Phong, toon, sans éclairage, normales), les couleurs et curseurs, et des **shaders** : dégradé, fresnel, rayures, plasma, hologramme, ou **GLSL personnalisé**. Un shader qui ne termine pas gèlerait le GPU : le serveur n’accepte que des programmes bornés (voir [docs/04](../04-administration.md) § 3.2).

## Animations

L’onglet **Animation** donne à un objet une catégorie *Statique* ou *Animé* et un mouvement : rotation, flottement, orbite, battement, ou un **clip** du modèle importé. Tous les joueurs voient la même chose au même moment.

## Importer des modèles et des scènes 3D

- **Un modèle** : bouton **Importer .glb / .fbx** ou glisser-déposer sur le plan. Tout le fichier devient **un** objet, animations comprises. Le serveur n’accepte que du **glTF binaire (`.glb`)**, ≤ 25 Mo ; un `.fbx` est converti en `.glb` **dans votre navigateur** avant l’envoi.
- **Une scène** (plusieurs objets) : bouton **Scène 3D…** : un objet XR par objet du fichier, **à sa place**, avec ses paramètres. Exemple complet rejoué : [7e — Importer une scène depuis un FBX](07e-importer-une-scene-fbx.md) (`test/fixtures/scene-exemple.fbx`).
- **Se tenir dans un grand modèle** (une ville) : augmentez la taille de l’objet jusqu’à 400 m et agrandissez la zone navigable (voir [docs/04](../04-administration.md) § 5).
- **Bibliothèque de modèles** : les modèles importés sont gardés (`data/models/`) ; on peut ajouter une instance de plus ou les supprimer.

## Réglages de la scène

Le bouton **Réglages…** (au-dessus du plan) ouvre les réglages de la scène :

- **Zone navigable** : rayon, en mètres, où les joueurs peuvent marcher et se téléporter (6 à 300 m ; 18 m par défaut). Un cercle bleu la montre sur le plan.
- **Mode de sélection** : *prise de contrôle* (le dernier qui sélectionne prend l’objet, par défaut) ou *propriétaire unique* (refus `busy`).
- **Mélange des couleurs** : additif (par défaut), moyenne, un anneau par joueur, ou une couleur fixe de conflit.
- **Pupitre 3D** : position sur le plan et hauteur (0,3 à 2,5 m) ; on peut aussi **le faire glisser** sur le plan.
- **Décor non sélectionnable** : en contour pointillé ou masqué sur le plan (liste à droite du réglage de zone).

## Joueurs connectés et droit « éditeur »

L’encadré **Joueurs connectés** liste les joueurs (humains et agents, avec un badge `agent`). Pour chaque humain, l’administrateur peut **donner ou retirer le droit d’éditeur** (pupitre 3D). Un **double-clic** sur un joueur centre le plan sur lui.

## Annuler, rétablir, sauvegarde

- **Ctrl+Z** / **Ctrl+Y** (ou les flèches ↶ ↷ au-dessus du plan) annulent et rétablissent les modifications, y compris l’application d’un générateur (rejoué au [chapitre 7c](07c-environnement-reproductible.md) : le monde revient à l’identique).
- **Sauvegarde automatique** dans `data/` : la pastille « ✓ Sauvegardé hh:mm:ss » en haut l’indique. Au redémarrage, la scène (et les modèles) sont relus.
- **Réinitialiser** revient aux 24 objets d’origine ; avec un domaine chargé, à l’état initial de sa scène (la bibliothèque de modèles est conservée).

## Exporter et importer une scène complète

Les boutons **Exporter** et **Importer une scène…** (en haut) enregistrent et restaurent un fichier JSON contenant les objets **et** les modèles embarqués, avec tous leurs paramètres. C’est le moyen de **transférer** un environnement d’une machine à une autre. À l’import, les modèles sont vérifiés un à un et ré-enregistrés sous de nouveaux identifiants.

## Niveau Admin et niveau MetaAdmin

La même page s’ouvre à deux **niveaux**. Par défaut (`/admin`), c’est l’**Admin** : il édite la scène. Avec `/admin?level=meta`, c’est le **MetaAdmin**, qui s’occupe du **modèle** : un badge « MetaAdmin » apparaît et l’encadré **Banc d’essai** devient actif. Il permet de **vérifier un domaine** couche par couche dans un serveur éphémère, de le **charger** pour de bon et de **jouer en tant que** un rôle ou un appareil choisis (appareil **forcé** : casque XR, smartphone…), sans rien ajouter aux droits ([chapitre 7d](07d-tester-un-domaine.md), enchaînement complet au [chapitre 7f](07f-de-la-description-a-l-analyse.md)). Les boutons **Domaines…** et **Banc d’essai…** restent grisés tant que la page n’est pas connectée.

## Sécurité de l’administration

L’administration refuse les connexions venues du réseau (`403` vérifié, chapitre 2). Pour l’ouvrir malgré tout (**non recommandé**) : `$env:ALLOW_REMOTE_ADMIN = "1"; $env:ADMIN_TOKEN = "un-secret-long"` avant `npm start`, puis `https://<adresse>:8443/admin?token=un-secret-long` — non essayé depuis un autre appareil. Détails : [docs/04](../04-administration.md) § 8.

Ensuite : [5 — Environnements (domaines)](05-environnements-domaines.md).
