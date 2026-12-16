# 1 — Poser les objets

[← Guide de l’auteur](00-lisez-moi.md) · suivant : [2 — Comportements simples](02-comportements-simples.md)

**Vous saurez** : placer des objets dans la salle, régler leur taille, leur couleur et ce que les participants ont le droit d’en faire, et **garder** votre travail.

## Le repère de la salle

Chaque position se donne en **mètres**, par trois nombres : **x** (gauche – droite), **y** (la **hauteur**), **z** (avant – arrière).

- Le participant **apparaît au centre** (0, 0, 0) et regarde vers **z négatif** : un objet en `z = -2` est **à deux mètres devant lui**.
- `x` négatif = à gauche, `x` positif = à droite.
- `y = 0` est le **sol**. Un objet posé « en l’air » à `y = 1` est à un mètre du sol, à peu près à hauteur de poitrine d’un adulte debout.
- Les participants se déplacent dans la **zone navigable** : un disque de **18 m de rayon** par défaut (réglable de 6 à 300 m). Au-delà, ils ne peuvent pas aller.

## Poser un objet à la souris : la page d’administration

Ouvrez `http://localhost:8080/admin` **sur l’ordinateur qui fait tourner le serveur** (cette page n’est pas accessible depuis un autre appareil, par sécurité).

![Administration : le plan de dessus avec les objets de l’atelier, le voyant sélectionné (cercle pointillé) et, à droite, l’inspecteur avec nom, forme, position, rotation, échelle](../img/17-auteur-plan-et-position.png)

*Figure — L’atelier vu de dessus. Les deux rectangles rouges sont les extincteurs, le grand carré brun la porte, le disque jaune le voyant, le cylindre bleu le distributeur ; le carré orange « P » est le pupitre 3D des éditeurs. À droite, l’**inspecteur** de l’objet choisi.*

| Je veux… | Je fais… |
|---|---|
| **ajouter** un objet | choisir sa **classe** dans la liste (« Extincteur », « Porte »…) puis **+ Ajouter**, ou **double-cliquer** sur le plan |
| le **déplacer** | le **glisser** sur le plan (aimantation à 25 cm), ou taper la **position** (x, y, z) dans l’inspecteur |
| le **dresser sur le sol** | bouton « Place l’objet pour que sa base touche le sol » (y = 0) |
| changer sa **taille** | champ **Taille (m)** de l’inspecteur |
| le **copier** ou le **supprimer** | boutons **Dupliquer** (Ctrl+D) et **Supprimer** (Suppr) |
| **zoomer** le plan | boutons **+** et **−**, ou la molette |
| **annuler** | Ctrl+Z (et Ctrl+Y pour rétablir) |

Tout ce que vous faites est **vu immédiatement par les participants connectés** : un objet que vous déplacez bouge sous leurs yeux.

### Ce que les participants ont le droit d’en faire

Trois cases de l’inspecteur (onglet **Objet**) :

- **peuvent le sélectionner** : décochée, l’objet devient du **décor** (mur, sol, plafond) : on ne le prend pas ;
- **Rayon** : décochée, le rayon de visée **traverse** l’objet (utile pour un sol ou une vitre) ;
- **Forme** : l’objet pris change de forme et grossit un peu (c’est le comportement d’origine).

## Habiller les objets, sans écrire quoi que ce soit

Dans l’inspecteur, l’onglet **Matériau** change la couleur, la brillance, la transparence ; l’onglet **Animation** donne un mouvement permanent à un objet (rotation, flottement, orbite, battement). Ce sont des **comportements simples déjà prêts** : un voyant qui tourne, une enseigne qui flotte. Détails : [guide d’utilisation, chapitre 4](../guide/04-administrer-la-scene.md).

## Beaucoup d’objets, ou des objets 3D déjà dessinés

- **Importer un modèle 3D** (`.glb` ou `.fbx`) : bouton **Importer .glb / .fbx**. Tout le fichier devient un objet.
- **Importer une salle entière** depuis un logiciel de 3D (Blender…) : **Scène 3D…** crée un objet par élément, à sa place ([guide d’utilisation, 7e](../guide/07e-importer-une-scene-fbx.md)).
- **Générer** 20 ou 200 objets sur un anneau, une grille ou au hasard, de façon **reproductible** : [guide d’utilisation, 7c](../guide/07c-environnement-reproductible.md).

## Où est gardé mon travail ?

Il y a **deux choses différentes**, et c’est la source de confusion la plus courante :

| | Ce que c’est | Où | Ce qui s’y passe |
|---|---|---|---|
| **Le monde en cours** | ce que vous voyez et modifiez dans l’administration | sauvegardé automatiquement dans le dossier des données (`data/`) | il **survit au redémarrage** ; la pastille « ✓ Sauvegardé » le confirme |
| **L’état de départ du domaine** | les objets décrits dans le fichier `.xrs.json` | le fichier de scène | c’est par là que repart l’application quand on **recharge le domaine** (l’ancien monde est alors mis de côté dans `data/backups/`) |

Autrement dit : **vos déplacements à la souris ne modifient pas le fichier de scène**. Deux façons de les conserver :

1. **Ne rechargez pas le domaine « à neuf »** : le monde en cours garde vos positions. Faites un **Exporter** (bouton en haut de l’administration) de temps en temps : le fichier obtenu contient tous les objets et se **réimporte** (« Importer une scène… ») sur n’importe quelle installation.
2. Pour que ces positions deviennent **l’état de départ** du domaine, recopiez les coordonnées dans le fichier de scène : chaque objet y a une ligne `"p": [x, y, z]`. Par exemple, l’extincteur A de l’atelier :

   ```text
   { "id": "obj-0", "class": "Extincteur", "label": "Extincteur A", "p": [-2, 1, -2] }
   ```

   c’est-à-dire 2 m à gauche, 1 m de haut, 2 m devant le point d’arrivée.

> **Limite à connaître.** Il n’existe pas (encore) de bouton « enregistrer le monde actuel comme état de départ du domaine ». C’est la raison de la recopie ci-dessus ; elle est notée dans les [défauts connus](../guide/10-limites-et-suite.md).

## Ce que vous avez maintenant

Un monde avec ses objets, où les participants peuvent déjà se déplacer, viser et prendre des objets. Mais rien ne **réagit** encore, et tout le monde a **les mêmes droits**.

Ensuite : [2 — Comportements simples](02-comportements-simples.md).
