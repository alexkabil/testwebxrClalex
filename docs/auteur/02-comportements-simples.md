# 2 — Comportements simples

[← Guide de l’auteur](00-lisez-moi.md) · précédent : [1 — Poser les objets](01-poser-les-objets.md) · suivant : [3 — Rôles et droits](03-roles-et-droits.md)

**Vous saurez** : faire réagir un objet (une porte qui coulisse, un voyant, un distributeur, un rappel de consigne) en **recopiant une recette** et en changeant des noms et des nombres.

> **Où écrit-on cela ?** Dans le fichier de modèle de l’exemple, `docs/auteur/exemples/atelier-securite.xrm.json`, avec un éditeur de texte ordinaire (le Bloc-notes suffit ; un éditeur comme VS Code souligne vos fautes de frappe). Ce sont des extraits **repris tels quels** de ce fichier, qui est vérifié à chaque modification du guide.

## Comment cela marche, en une minute

1. Un comportement s’appelle une **machine**. On la rattache à une **classe** d’objets : `"machine": "Coulisse"` dans la classe `Porte`. Tous les objets de cette classe ont alors ce comportement.
2. Une machine a des **états** (la situation de l’objet : *Fermée*, *Ouverte*) et des **règles de passage** (« quand on la sélectionne, elle passe de *Fermée* à *Ouverte* et se déplace d’un mètre »).
3. Une règle de passage se lit ainsi :

   | Mot | Sens |
   |---|---|
   | `from`, `to` | de quel état, vers quel état |
   | `on` | **ce qui la déclenche** : `user.select` (un participant **prend** l’objet), `user.deselect` (il le **lâche**), `time` (le temps passe), `user.leave` (il quitte la séance) |
   | `guard` | une **condition** facultative : « seulement si… » |
   | `effect` | **ce qui se produit** : `move` (déplacer), `spawn` (faire apparaître), `despawn` (faire disparaître), `setProperty` (changer une valeur), `notify` (afficher un message), `refuse` (refuser) |

4. **Sélectionner, c’est prendre.** Dans ce monde, un clic sur un objet le « prend » (un halo apparaît) ; un clic de plus, ou ailleurs, le « lâche ». Une machine réagit donc à la prise (`user.select`) et au relâchement (`user.deselect`).

## La règle d’or : prévoir le relâchement

Quand une classe a une machine, **tout ce que la machine ne prévoit pas est refusé**. Si vous ne décrivez que la prise, le participant ne pourra plus **lâcher** l’objet : le serveur répond « refusé » (`not-selected`) à chaque tentative (essayé). **Chaque machine a donc une règle `user.deselect`**, même vide : c’est la ligne `{ "from": "Fermee", "to": "Fermee", "on": "user.deselect" }` que vous verrez dans chaque recette.

## Recette 1 — Une porte qui coulisse

Ce qu’elle fait : on sélectionne la porte, elle se décale d’un mètre vers la droite ; on la sélectionne encore, elle revient. Déplacement : `"x": 1` (1 m vers la droite) ; `"relative": true` veut dire « à partir de là où elle est ».

La classe (l’objet : sa forme, sa couleur, sa machine) :

<!-- extrait: atelier-securite.xrm -->
```json
{
  "id": "Porte",
  "machine": "Coulisse",
  "representation": { "shape": "box", "s": 0.8, "material": { "color": "#8d6e63" } },
  "description": "Sélectionnez-la : elle coulisse d’un mètre. Sélectionnez-la encore : elle se referme."
}
```

Et la machine :

<!-- extrait: atelier-securite.xrm -->
```json
{
  "id": "Coulisse",
  "initial": "Fermee",
  "status": "active",
  "description": "Une porte qui s’ouvre et se ferme à chaque sélection.",
  "states": [{ "name": "Fermee" }, { "name": "Ouverte" }],
  "transitions": [
    { "from": "Fermee", "to": "Ouverte", "on": "user.select", "effect": [{ "kind": "move", "x": 1, "relative": true }] },
    { "from": "Ouverte", "to": "Fermee", "on": "user.select", "effect": [{ "kind": "move", "x": -1, "relative": true }] },
    { "from": "Fermee", "to": "Fermee", "on": "user.deselect" },
    { "from": "Ouverte", "to": "Ouverte", "on": "user.deselect" }
  ]
}
```

**Pour l’adapter** : changez `x` (ou utilisez `y` pour monter, `z` pour avancer) ; la distance est en mètres. Un objet qui se déplace **saute** à sa nouvelle place (il ne glisse pas progressivement).

## Recette 2 — Un interrupteur qui s’éteint tout seul

Ce qu’elle fait : on sélectionne le voyant, il passe à « Allumé » et **celui qui l’a sélectionné** reçoit le message *« Voyant allumé par Alex. »* dans son journal ; au bout de **10 secondes**, il s’éteint tout seul.

<!-- extrait: atelier-securite.xrm -->
```json
{
  "id": "Voyant",
  "machine": "Interrupteur",
  "properties": [{ "name": "allumee", "type": "bool", "label": "Allumé", "default": false, "writableBy": [] }],
  "representation": { "shape": "sphere", "s": 0.25, "material": { "color": "#ffd60a" } },
  "description": "Sélectionnez-le pour l’allumer ; il s’éteint tout seul après 10 secondes."
}
```

<!-- extrait: atelier-securite.xrm -->
```json
{
  "id": "Interrupteur",
  "initial": "Eteint",
  "status": "active",
  "description": "Un voyant qui s’allume à la sélection et s’éteint seul après 10 secondes.",
  "states": [{ "name": "Eteint" }, { "name": "Allume" }],
  "transitions": [
    {
      "from": "Eteint",
      "to": "Allume",
      "on": "user.select",
      "effect": [{ "kind": "setProperty", "target": "self.allumee", "value": true }, { "kind": "notify", "text": "Voyant allumé par {{event.user.name}}." }]
    },
    { "from": "Allume", "to": "Eteint", "on": "user.select", "effect": [{ "kind": "setProperty", "target": "self.allumee", "value": false }] },
    {
      "from": "Allume",
      "to": "Eteint",
      "on": "time",
      "guard": "event.elapsed >= 10",
      "effect": [{ "kind": "setProperty", "target": "self.allumee", "value": false }]
    },
    { "from": "Eteint", "to": "Eteint", "on": "user.deselect" },
    { "from": "Allume", "to": "Allume", "on": "user.deselect" }
  ]
}
```

- La valeur « Allumé » est une **propriété** de la classe (un oui / non). `"writableBy": []` veut dire que **personne ne la règle à la main** : seule la machine la change.
- La règle `"on": "time"` avec `"guard": "event.elapsed >= 10"` se lit : « 10 secondes après être entré dans l’état *Allumé*, repasser à *Éteint* ». Changez `10` pour changer la durée.
- `{{event.user.name}}` est remplacé par le **pseudo** du participant dans le message.

> **Limite honnête.** Le voyant **ne change pas d’apparence** : un comportement ne peut pas recolorer un objet. Les participants sont prévenus par le **message** du journal. Si vous voulez un effet visible, faites **apparaître** ou **disparaître** un objet (recette 3).

## Recette 3 — Un distributeur limité

Ce qu’elle fait : chaque pression fait **apparaître** une paire de gants 40 cm au-dessus ; au bout de trois, le distributeur répond *« Le distributeur est vide. »*. Les gants se prennent ; **lâcher** les gants les **fait disparaître**.

<!-- extrait: atelier-securite.xrm -->
```json
{
  "id": "Distributeur",
  "machine": "Distribue",
  "properties": [{ "name": "reste", "type": "int", "label": "Gants restants", "range": [0, 3], "default": 3, "writableBy": [] }],
  "representation": { "shape": "cylinder", "s": 0.35, "material": { "color": "#7fb3d5" } },
  "description": "Chaque pression fait apparaître une paire de gants (3 au plus)."
}
```

<!-- extrait: atelier-securite.xrm -->
```json
{
  "id": "Distribue",
  "initial": "Pret",
  "status": "active",
  "description": "Un distributeur de gants, limité à trois.",
  "states": [{ "name": "Pret" }],
  "transitions": [
    {
      "from": "Pret",
      "to": "Pret",
      "on": "user.select",
      "guard": "self.reste > 0",
      "effect": [
        { "kind": "setProperty", "target": "self.reste", "value": "{{self.reste - 1}}" },
        { "kind": "spawn", "class": "Gants", "y": 0.4, "label": "Gants de {{event.user.name}}" }
      ]
    },
    { "from": "Pret", "to": "Pret", "on": "user.select", "effect": [{ "kind": "notify", "text": "Le distributeur est vide." }] },
    { "from": "Pret", "to": "Pret", "on": "user.deselect" }
  ]
}
```

- Le **compteur** est la propriété `reste` (de 0 à 3). L’effet `"{{self.reste - 1}}"` retire un à chaque pression ; la condition `self.reste > 0` n’autorise l’apparition que s’il en reste.
- La **deuxième** règle de pression (sans condition) ne s’applique que si la première ne s’est pas appliquée : c’est le cas « vide ». **L’ordre des règles compte** : la première dont la condition est vraie s’exécute.
- Les objets qui apparaissent ont **leur propre comportement** : ici, la classe `Gants` a la machine `Jetable`.

<!-- extrait: atelier-securite.xrm -->
```json
{
  "id": "Gants",
  "machine": "Jetable",
  "representation": { "shape": "sphere", "s": 0.12, "material": { "color": "#f5b041" } },
  "description": "Une paire de gants distribuée ; la lâcher la jette."
}
```

<!-- extrait: atelier-securite.xrm -->
```json
{
  "id": "Jetable",
  "initial": "Libre",
  "status": "active",
  "description": "Un objet qu’on peut prendre ; le lâcher le fait disparaître.",
  "states": [{ "name": "Libre" }, { "name": "Tenu" }],
  "transitions": [
    { "from": "Libre", "to": "Tenu", "on": "user.select", "effect": [{ "kind": "setProperty", "target": "self.holder", "value": "event.user" }] },
    { "from": "Tenu", "to": "Tenu", "on": "user.select", "effect": [{ "kind": "refuse", "reason": "busy", "owner": "self.holder" }] },
    {
      "from": "Tenu",
      "to": "Libre",
      "on": "user.deselect",
      "guard": "self.holder = event.user",
      "effect": [{ "kind": "setProperty", "target": "self.holder", "value": null }, { "kind": "despawn" }]
    },
    { "from": "Tenu", "to": "Tenu", "on": "user.deselect", "effect": [{ "kind": "refuse", "reason": "not-owner", "owner": "self.holder" }] },
    { "from": "Libre", "to": "Libre", "on": "user.deselect", "effect": [{ "kind": "refuse", "reason": "not-selected" }] },
    {
      "from": "Tenu",
      "to": "Libre",
      "on": "user.leave",
      "guard": "self.holder = event.user",
      "effect": [{ "kind": "setProperty", "target": "self.holder", "value": null }]
    }
  ]
}
```

> **Pourquoi `Jetable` ?** Sans elle, les gants s’accumuleraient jusqu’à 200 objets (le maximum du monde). Le banc d’essai vous prévient : *« des machines font apparaître ces objets (spawn) mais aucune machine ne retire jamais d’objet (despawn) : ils s’accumulent »* ([chapitre 5](05-verifier-essayer-lancer.md)). C’est exactement l’avertissement qu’a donné la **première version** de cet exemple, avant l’ajout de `Jetable`.

## Recette 4 — Un rappel de consigne quand on prend un objet

Ce qu’elle fait : quand un stagiaire **prend** un extincteur, il lit *« Vérifiez la goupille et le manomètre avant de continuer. »*. Cette recette est aussi le **modèle à recopier** pour « un objet qu’une seule personne tient à la fois ».

<!-- extrait: atelier-securite.xrm -->
```json
{
  "id": "Prise",
  "initial": "Libre",
  "status": "active",
  "description": "Sélection exclusive, avec un rappel au moment de prendre l’extincteur.",
  "states": [{ "name": "Libre" }, { "name": "Tenu" }],
  "transitions": [
    {
      "from": "Libre",
      "to": "Tenu",
      "on": "user.select",
      "effect": [
        { "kind": "setProperty", "target": "self.holder", "value": "event.user" },
        { "kind": "notify", "text": "Vérifiez la goupille et le manomètre avant de continuer." }
      ]
    },
    {
      "from": "Tenu",
      "to": "Tenu",
      "on": "user.select",
      "guard": "self.holder = event.user",
      "effect": [{ "kind": "refuse", "reason": "already-selected" }]
    },
    { "from": "Tenu", "to": "Tenu", "on": "user.select", "effect": [{ "kind": "refuse", "reason": "busy", "owner": "self.holder" }] },
    {
      "from": "Tenu",
      "to": "Libre",
      "on": "user.deselect",
      "guard": "self.holder = event.user",
      "effect": [{ "kind": "setProperty", "target": "self.holder", "value": null }]
    },
    { "from": "Tenu", "to": "Tenu", "on": "user.deselect", "effect": [{ "kind": "refuse", "reason": "not-owner", "owner": "self.holder" }] },
    { "from": "Libre", "to": "Libre", "on": "user.deselect", "effect": [{ "kind": "refuse", "reason": "not-selected" }] },
    {
      "from": "Tenu",
      "to": "Libre",
      "on": "user.leave",
      "guard": "self.holder = event.user",
      "effect": [{ "kind": "setProperty", "target": "self.holder", "value": null }]
    }
  ]
}
```

Ce modèle « sélection exclusive » :

- au premier clic, l’objet est **tenu** par celui qui l’a pris (`"self.holder"` désigne le tenant) ; l’ajout de la consigne est la ligne `notify` ;
- si **quelqu’un d’autre** tente de le prendre : refus « occupé » (`busy`) ; si c’est le même : refus « déjà pris » ;
- on ne peut **lâcher** que ce qu’on tient (sinon `not-owner`) ;
- si le tenant **quitte** la séance, l’objet est libéré (`user.leave`).

Pour un autre objet (une lampe, un outil), **recopiez la machine**, changez son `id`, le texte du `notify`, et rattachez-la à votre classe : `"machine": "Prise"`.

## Les comportements qui ne demandent aucune écriture

Faire **tourner**, **flotter** ou **orbiter** un objet en permanence se règle dans l’administration (onglet **Animation** de l’inspecteur) : [chapitre 1](01-poser-les-objets.md).

## Ce que les comportements simples ne savent pas faire

- **tourner** ou **grossir** un objet dans une règle (seule la **position** bouge) ; **glisser** progressivement ;
- **recolorer** un objet, jouer un son ;
- **calculer** autre chose que des comparaisons et des additions simples sur les propriétés.

Pour aller plus loin (humains conduits par des règles, agents virtuels, contraintes) : [guide d’utilisation, chapitre 5](../guide/05-environnements-domaines.md) et [docs/09](../09-comportements-et-contraintes.md).

## Vérifier votre recette

Après chaque modification : `npm run derive -- --verify` (le fichier est-il juste ?) puis le **banc d’essai**, qui **fait jouer** vos machines par un participant simulé ([chapitre 5](05-verifier-essayer-lancer.md)). Dans l’exemple, il joue la porte (1 déplacement), le distributeur (3 apparitions) et un objet jeté (1 disparition).

Ensuite : [3 — Rôles et droits](03-roles-et-droits.md).
