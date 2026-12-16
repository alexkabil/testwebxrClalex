# 3 — Rôles et droits

[← Guide de l’auteur](00-lisez-moi.md) · précédent : [2 — Comportements simples](02-comportements-simples.md) · suivant : [4 — Évaluer](04-evaluer.md)

**Vous saurez** : distinguer un **stagiaire** d’un **formateur**, décider qui peut **régler** quoi, et **vérifier** le résultat avant la séance.

## Ce qu’est un rôle

Un **rôle** dit **ce qu’une personne est** dans votre expérience, et donc **ce qu’elle a le droit de faire**. Tout joueur qui se connecte tient automatiquement le rôle **`Participant`**. Vous pouvez en créer d’autres (`Formateur`, `Observateur`…) et les **donner à des personnes précises**.

Il y a **trois leviers**, du plus large au plus fin :

| Levier | Question | Où |
|---|---|---|
| **les actions permises** du rôle | « un stagiaire peut-il *prendre* un objet ? *renommer* son avatar ? » | `allowedActions` dans le rôle |
| **qui règle chaque propriété** | « qui peut cocher *Validé* ? » | `writableBy` dans la propriété |
| **qui tient quel rôle** | « Camille est-elle *Formateur* ? » | `assignments` dans la scène |

## Lever 1 — Les actions permises

Les actions que connaît un participant : `hover` (survoler), `point` (viser quelqu’un), `select` / `deselect` (prendre / lâcher), `setParam` (régler une valeur d’un objet qu’il tient), `setColor` (changer sa couleur), `rename` (changer son pseudo), `agent` (parler à un agent virtuel). Un éditeur peut aussi `addObject` / `removeObject` (pupitre 3D).

Les rôles de l’exemple :

<!-- extrait: atelier-securite.xrm -->
```json
[
  {
    "id": "Participant",
    "actorKind": "any",
    "allowedActions": ["hover", "point", "select", "deselect", "setParam", "setColor", "rename", "agent"],
    "description": "Tout stagiaire : regarder, viser, prendre un objet, régler ce qui est réglable."
  },
  {
    "id": "Formateur",
    "actorKind": "human",
    "description": "Le formateur : le joueur à qui l’administrateur a donné le droit d’éditeur. Il peut en plus valider un contrôle (propriété « Validé »)."
  },
  { "id": "Editeur", "actorKind": "human" },
  { "id": "Admin", "actorKind": "human" },
  { "id": "Moniteur", "actorKind": "human" }
]
```

Lecture :

- **`Participant`** reçoit une **liste** : *seules* ces huit actions sont permises à tous les joueurs.
- **`Formateur`** n’a **pas de liste** : **sans liste, un rôle est sans restriction** (tout est permis). Un formateur peut donc faire tout ce que fait un stagiaire, et plus.
- Les rôles **s’additionnent** : celui qui tient plusieurs rôles peut faire tout ce que **l’un** d’eux permet. **Un rôle ne retire jamais un droit qu’un autre donne.**
- `actorKind` dit **qui** peut tenir le rôle : `human` (une personne), `agent` (un participant virtuel) ou `any` (les deux).

> **Piège.** Une liste d’actions **vide** ne veut **pas** dire « aucune action » : cela veut dire « tout est permis ». Pour interdire presque tout, listez les **seules** actions autorisées (par exemple `["hover", "point"]` pour des visiteurs qui regardent sans toucher : exemple `docs/guide/exemples/labo-visite`, [guide d’utilisation, chapitre 6](../guide/06-roles-droits-appareils.md)).

## Lever 2 — Qui règle quelle propriété

Chaque propriété dit **quels rôles** peuvent la modifier. Dans l’atelier, un extincteur a deux cases :

<!-- extrait: atelier-securite.xrm -->
```json
{
  "id": "Equipement",
  "abstract": true,
  "properties": [
    { "name": "verifie", "type": "bool", "label": "Vérifié", "default": false, "writableBy": ["Participant", "Admin"] },
    { "name": "valide", "type": "bool", "label": "Validé par le formateur", "default": false, "writableBy": ["Formateur", "Admin"] }
  ]
}
```

- **Vérifié** : réglable par `Participant` et `Admin` → le **stagiaire** coche lui-même cette case ;
- **Validé par le formateur** : réglable par `Formateur` et `Admin` → **seul le formateur** (ou l’administrateur) la coche.

Ce que **voit** chacun : l’**info-bulle** d’un objet qu’on tient ne propose que les réglages que **ses rôles** permettent. Le stagiaire ne voit donc **pas** la case « Validé » :

![Client d’un stagiaire : « Alex » tient l’extincteur B, qui est devenu un cône rouge ; l’info-bulle ne propose que « Vérifié ✗ Non » ; le journal affiche le rappel « Vérifiez la goupille et le manomètre avant de continuer »](../img/18-auteur-vue-stagiaire.png)

*Figure — Ce que voit un stagiaire qui prend un extincteur : le rappel de consigne (recette 4 du [chapitre 2](02-comportements-simples.md)) et une seule case, « Vérifié ». L’objet tenu change de forme : c’est le comportement d’origine (case « Forme » de l’[inspecteur](01-poser-les-objets.md)).*

Et si un stagiaire **essayait quand même** (un client modifié, par exemple) : le **serveur refuse**, il ne se contente pas de cacher le bouton. Rejoué (chapitre 5) : *« Réglage d’objet refusé (forbidden — valide : réservée aux rôles Formateur, Admin) »*.

## Lever 3 — Qui tient quel rôle

C’est la **scène** qui donne les rôles :

<!-- extrait: atelier-securite.xrs -->
```json
[
  { "role": "Participant", "who": "any-player" },
  { "role": "Formateur", "who": "editor" },
  { "role": "Admin", "who": "admin" },
  { "role": "Moniteur", "who": "monitor" }
]
```

| Ligne | Sens |
|---|---|
| `"Participant"` → `"any-player"` | **tout joueur** est participant |
| `"Formateur"` → `"editor"` | le **formateur** est le joueur à qui **l’administrateur a donné le droit d’éditeur** |
| `"Admin"` → `"admin"`, `"Moniteur"` → `"monitor"` | l’administration et le monitoring |

**Désigner le formateur** : dans l’administration, encadré **Joueurs connectés**, cliquer sur le bouton **Éditeur** à côté du nom de la personne (il se coche : « Éditeur ✓ »). Il le **garde** à sa reconnexion. **Attention** : le serveur accepte tout de suite ses validations, mais **sa propre page ne propose la case « Validé » qu’après un rechargement** (touche F5) ; désignez donc le formateur **avant** la séance, ou demandez-lui de recharger la page (défaut connu, [chapitre 10 du guide d’utilisation](../guide/10-limites-et-suite.md)). L’éditeur reçoit aussi le **pupitre 3D** (ajouter ou retirer des objets depuis la salle) ; dans l’atelier, le formateur y gagne donc un peu de pouvoir sur la salle, ce qui convient.

> **Ne donnez pas un rôle « par pseudo » quand cela compte.** On peut écrire `"who": "name:Camille"` : toute personne qui **tape « Camille »** comme pseudo reçoit alors le rôle, **sans preuve**. C’est pratique pour un essai, **dangereux** pour un droit (par exemple celui de valider). Préférez `"editor"` : c’est **vous**, administrateur, qui choisissez. Autres désignations : `"any-agent"` (tout participant virtuel), `"agent:<id>"`.

**Pour interdire quelque chose à quelqu’un, ne le lui donnez pas.** L’appareil d’un participant (ordinateur, casque) peut aussi **retirer** un rôle, jamais en ajouter ([guide d’utilisation, chapitre 6](../guide/06-roles-droits-appareils.md)).

## Voir qui peut quoi : `npm run roles`

```powershell
npm run roles -- docs/auteur/exemples/atelier-securite.xrm.json
```

```text
Domaine « atelier-securite » — 5 rôle(s)

action         Participant  Formateur    Editeur      Admin        Moniteur
               8 act.       tout         tout         tout         tout
── joueurs et agents ───────────────────────────────────────────────────────────
select         ✓            tout         tout         tout         tout
deselect       ✓            tout         tout         tout         tout
hover          ✓            tout         tout         tout         tout
point          ✓            tout         tout         tout         tout
setParam       ✓            tout         tout         tout         tout
setColor       ✓            tout         tout         tout         tout
rename         ✓            tout         tout         tout         tout
addObject      ·            tout         tout         tout         tout
removeObject   ·            tout         tout         tout         tout
agent          ✓            tout         tout         tout         tout
```

(Sortie abrégée : les actions d’administration suivent.) **« ✓ »** = permis, **« · »** = refusé, **« tout »** = rôle sans restriction. Lisez la colonne `Participant` : c’est ce que peut **n’importe quel stagiaire**. Un participant n’a pas `addObject` : il ne peut pas ajouter d’objets, ce qui est voulu.

Le **banc d’essai** ([chapitre 5](05-verifier-essayer-lancer.md)) contrôle aussi vos droits : il vous prévient si une étape de tâche demande une action que le rôle n’a pas (« l’étape est infaisable »).

## Ce que vous avez maintenant

Des stagiaires qui prennent, vérifient, allument ; un formateur qui valide ; des droits **vérifiés** par un tableau. Il reste à décider **ce qu’on mesure**.

Ensuite : [4 — Évaluer](04-evaluer.md).
