# 4 — Évaluer

[← Guide de l’auteur](00-lisez-moi.md) · précédent : [3 — Rôles et droits](03-roles-et-droits.md) · suivant : [5 — Vérifier, essayer, lancer](05-verifier-essayer-lancer.md)

**Vous saurez** : transformer une **question** en **mesure**, décrire la **tâche** que le serveur suit, **mener** une séance enregistrée, **lire** les résultats et éviter les pièges les plus courants.

## 1. Commencez par la question

Avant de toucher à quoi que ce soit, écrivez **ce que vous voulez savoir**. Chaque question correspond à une mesure que l’application sait faire :

| Ma question | Ce qui la mesure | Où je la lis |
|---|---|---|
| Combien de temps leur faut-il pour la tâche ? | la **durée** de la procédure (moyenne, minimum, maximum) | monitoring, *Analyse* ; `procédures.csv`, colonne `duration_s` |
| **Où** perdent-ils du temps ? | la durée de **chaque étape** | monitoring, « par étape » ; `étapes.csv` |
| Réussissent-ils ? | le **statut** de chaque exécution (réussie, abandonnée, délai dépassé…) | `procédures.csv`, colonnes `status`, `success` |
| Se perdent-ils, tâtonnent-ils ? | les **détours** (gestes hors tâche, étapes refaites) et les **blocages** | `procédures.csv`, colonnes `detours`, `detour_kinds`, `blocked_steps` |
| Que touchent-ils, combien de temps ? | les **sélections** : quel objet, pendant combien de temps | `sélections.csv` |
| Est-ce différent sur ordinateur, smartphone, casque ? | la même mesure **par appareil et par mode** | monitoring, « Par appareil et par mode » ([guide d’utilisation, 7a](../guide/07a-experience-recherche-de-cibles.md)) |
| Des humains et des participants virtuels font-ils pareil ? | l’analyse **humains / agents** | [guide d’utilisation, 7b](../guide/07b-humains-et-agents.md) |

**Ce que l’application ne mesure pas** : ce que les gens pensent, ressentent ou comprennent. Elle mesure des **gestes et des durées**. Un questionnaire reste votre affaire.

## 2. Décrire la tâche : une « procédure »

La **procédure** est la tâche en étapes que le serveur suit pour chaque participant. Celle de l’atelier :

<!-- extrait: atelier-securite.xrm -->
```json
{
  "id": "Controle",
  "description": "Contrôler un extincteur puis allumer le voyant de contrôle.",
  "mode": "individual",
  "timeLimitSec": 300,
  "steps": [
    {
      "id": "Prendre",
      "role": "Participant",
      "action": "user.select",
      "on": "Extincteur",
      "description": "Visez un extincteur et prenez-le.",
      "post": ["self.holder = actor"],
      "next": ["Verifier"]
    },
    {
      "id": "Verifier",
      "role": "Participant",
      "action": "setProperty:verifie",
      "on": "Extincteur",
      "description": "Déclarez l’extincteur « Vérifié » dans l’info-bulle.",
      "pre": ["self.holder = actor"],
      "preText": ["tenir l’extincteur"],
      "post": ["self.verifie"],
      "next": ["Allumer"]
    },
    {
      "id": "Allumer",
      "role": "Participant",
      "action": "user.select",
      "on": "Voyant",
      "description": "Visez le voyant et sélectionnez-le pour l’allumer.",
      "next": []
    }
  ]
}
```

Lecture :

- **`mode: "individual"`** : chaque participant a **sa propre exécution**, démarrée en même temps pour tous.
- **`timeLimitSec: 300`** : au bout de 5 minutes, l’exécution s’arrête avec le statut « délai dépassé ». **Mettez toujours un délai.**
- Chaque **étape** a : un `id`, le **rôle** qui la fait, l’**action** attendue (`user.select` : prendre ; `setProperty:verifie` : régler la propriété « Vérifié »), la **classe** d’objet concernée (`on`), une **consigne** (`description`, affichée au participant dans la carte « Tâche en cours »), et `next` : la suite.
- `pre` est une **condition préalable** : `"self.holder = actor"` se lit « l’objet est tenu par celui qui agit ». `post` est ce qui doit être vrai **après** : `"self.verifie"` (la case « Vérifié » est cochée).

Par défaut la procédure **observe** : elle **n’empêche rien**. Un participant peut faire autre chose ; ce sera compté comme un **détour**. Si vous voulez **forcer l’ordre** (refuser tout geste qu’aucune étape n’attend), ajoutez `"enforceSteps": true` à la procédure : c’est une procédure **imposée** ([guide d’utilisation, chapitre 5](../guide/05-environnements-domaines.md)). **Conseil** : commencez **observée** ; n’imposez que si l’ordre fait partie de votre question.

## 3. Mener la séance, pas à pas

Tout se passe dans le **monitoring**, `http://localhost:8080/monitor`, sur l’ordinateur du serveur.

1. **Faites arriver tout le monde.** Une exécution est créée pour **chaque participant connecté au moment où vous démarrez** : quelqu’un qui arrive après n’a pas de tâche.
2. **Désignez le formateur** dans l’administration (bouton **Éditeur**, [chapitre 3](03-roles-et-droits.md)).
3. Dans l’encadré **Enregistrement & analyse**, **donnez un nom** à la séance (« Atelier groupe A ») puis **▶ Démarrer** : le voyant « REC » s’allume.
4. Dans l’encadré **Procédures**, **▶ Démarrer** la procédure : chaque participant voit sa carte **« Tâche en cours »**.
5. Les participants jouent. Vous suivez les étapes en direct.
6. **■ Arrêter** l’enregistrement : le fichier d’analyse est produit.

![Monitoring : encadré Procédures avec les exécutions en cours (étape active, avancement, détours) et encadré Enregistrement & analyse avec le voyant REC](../img/05-monitoring-procedures.png)

*Figure — Le monitoring pendant une séance (capture prise sur un autre exemple, le « monde initial », avec quatre participants simulés).*

## 4. Lire les résultats

Dans la liste des séances, cliquez **Analyse** :

![Analyse du monitoring : tableaux « par procédure », « par étape », « par acteur » et « exécutions (ordre réel des étapes) » avec les détours](../img/07-analyse-procedures.png)

*Figure — L’analyse d’une séance (même exemple). De haut en bas : la procédure dans son ensemble, chaque étape, chaque acteur, chaque exécution avec l’ordre réel de ses étapes et ses détours.*

Les mêmes résultats existent en **fichiers CSV** que vous ouvrez dans un tableur (les liens sont dans la colonne **Fichiers** de la liste des séances : « joueurs », « sélections », « procédures », « étapes » ; si les colonnes ne se séparent pas à l’ouverture, choisissez la **virgule** comme séparateur) :

| Fichier | Une ligne par… | Pour répondre à… |
|---|---|---|
| `joueurs.csv` | participant | présence, déplacements, sélections, durée de prise des objets |
| `sélections.csv` | prise d’un objet | quel objet, par qui, pendant combien de temps |
| `procédures.csv` | exécution de la tâche | durée, réussite, ordre des étapes, détours |
| `étapes.csv` | étape d’une exécution | où le temps passe |

Exemple, **rejoué** sur l’atelier avec deux participants **simulés** (*Alex* et *Camille*, [chapitre 5](05-verifier-essayer-lancer.md)) — `procédures.csv`, abrégé :

```text
run_id,procedure,mode,actor_names,status,success,duration_s,steps_done,steps_in_model,order,detours,detour_kinds
run-1,Controle,individual,Alex,success,1,4.06,3,3,Prendre > Verifier > Allumer,6,off-model:6
run-2,Controle,individual,Camille,success,1,16.67,3,3,Prendre > Verifier > Allumer,1,off-model:1
```

**Comment lire** : les deux exécutions ont **réussi** et suivi l’ordre prévu. Alex a **6 détours** : ce sont les gestes **étrangers à la tâche** (il a essayé la porte et le distributeur avant de commencer le contrôle) ; Camille n’en a qu’un. Un « détour » n’est **pas une erreur** : c’est un geste hors du modèle de la tâche ; en séance réelle, l’exploration est normale. Ce qui compte, c’est la **comparaison** entre groupes ou entre versions.

## 5. Les pièges à éviter

- **Les participants simulés ne sont pas des personnes.** Les chiffres ci-dessus décrivent des **programmes**. Ils servent à vérifier que votre mesure **fonctionne** avant de faire venir du monde, jamais à conclure.
- **Trois personnes ne font pas une étude.** L’application calcule moyennes et extrêmes ; elle ne dit pas si une différence est **significative**. L’analyse statistique, c’est vous (le tableur) ; prévoyez le **nombre de participants** à l’avance.
- **Excluez vos propres essais.** Une session ouverte par « Jouer en tant que… » est **marquée « test »** ; ajoutez `?excludeTest=1` à l’adresse d’analyse pour l’écarter, ou n’enregistrez pas pendant vos essais. Un joueur qui se **reconnecte** compte comme deux joueurs.
- **Les données personnelles.** L’enregistrement garde des **pseudos**, des positions et des horaires, dans le dossier de données de l’ordinateur du serveur (`data/recordings/`) ; rien n’est envoyé ailleurs. Faites choisir des **pseudonymes**, informez les participants et appliquez les règles de votre établissement ; ce guide n’est pas un avis juridique.
- **Certains refus ne sont pas enregistrés.** Quand un stagiaire tente de cocher « Validé » sans en avoir le droit, le serveur **refuse** et le dit au journal, mais cette tentative **n’apparaît pas** dans l’enregistrement (ni un réglage refusé parce que l’objet n’est pas tenu ou que la valeur est hors limites). Sont enregistrés : les actions refusées au **rôle** (liste d’actions), les refus de **sélection**, d’**appareil**, de **capacité**, de **contrainte** et de **procédure imposée**. Si « combien de tentatives interdites de réglage » est votre question, ce n’est pas encore mesurable ([défauts connus](../guide/10-limites-et-suite.md)).
- **L’horloge est réelle.** Les durées incluent l’hésitation, la lecture de la consigne, la latence du réseau.

## 6. Comparer deux situations

Vous voulez comparer deux **groupes** (avec et sans formation), deux **appareils**, deux **versions** de l’atelier ? Faites **une séance enregistrée par condition**, avec un **nom explicite**, et gardez la même tâche et le même domaine, sauf ce que vous voulez comparer. Pour un changement de version, **rechargez le domaine** depuis l’administration (bouton **Domaines…** : le monde est sauvegardé avant, [chapitre 1](01-poser-les-objets.md)). Pour les appareils, l’analyse les sépare toute seule.

Ensuite : [5 — Vérifier, essayer, lancer](05-verifier-essayer-lancer.md).
