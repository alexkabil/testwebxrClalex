# Parallèle avec une application équivalente sous Unity (Netcode for GameObjects)

Ce document compare **notre application WebXR (Node.js + three.js)** à la même application qui serait développée dans
**Unity** avec **Netcode for GameObjects (NGO)**, **XR Interaction Toolkit (XRI)** et **OpenXR**. Le but : si vous connaissez
l'un des deux mondes, retrouver instantanément les concepts équivalents dans l'autre, et comprendre *ce qui est automatique*
en Unity et *ce que nous écrivons à la main* ici.

> **Avertissement de version.** NGO, XRI et le package Multiplayer évoluent vite. Les noms ci-dessous correspondent à
> **NGO 1.x / 2.x, XRI 2.5–3.x, Unity 6**. Les extraits C# sont des **squelettes pédagogiques**, non compilés ici :
> vérifiez les signatures exactes dans la documentation de votre version (en particulier l'attribut `[Rpc]` unifié de NGO 2.x,
> qui remplace `[ServerRpc]` / `[ClientRpc]` de NGO 1.x).

> **Portée (relu au lot Z4)** : la comparaison porte sur le **cœur réseau** de l'application (connexion, poses, sélection, journal), celui du [guide d'architecture](01-guide-architecture.md). Les ajouts ultérieurs — administration, enregistrement, métamodèle et domaines, agents, droits par rôle — n'ont pas d'équivalent direct dans NGO et ne sont pas traités ici ; le décompte « ~10 types de messages » est celui de ce cœur.

Sommaire
1. [En une phrase](#1-en-une-phrase)
2. [Table de correspondance générale](#2-table-de-correspondance-générale)
3. [Topologies réseau](#3-topologies-réseau)
4. [Les briques NGO expliquées](#4-les-briques-ngo-expliquées)
5. [Correspondance message par message](#5-correspondance-message-par-message)
6. [Chronologie : un joueur se connecte](#6-chronologie--un-joueur-se-connecte)
7. [Chronologie : un joueur clique sur un objet](#7-chronologie--un-joueur-clique-sur-un-objet)
8. [Synchroniser les avatars (poses)](#8-synchroniser-les-avatars-poses)
9. [XR : locomotion et interaction](#9-xr--locomotion-et-interaction)
10. [Journalisation et monitoring](#10-journalisation-et-monitoring)
11. [Atelier de développement et déploiement](#11-atelier-de-développement-et-déploiement)
12. [Sécurité et validation](#12-sécurité-et-validation)
13. [Bilan comparatif](#13-bilan-comparatif)
14. [Les exercices du fichier 02, version Unity](#14-les-exercices-du-fichier-02-version-unity)

---

## 1. En une phrase

Chez nous, **chaque message réseau est écrit à la main** (JSON sur WebSocket) et le serveur gère explicitement l'état.
Sous Unity/NGO, on **déclare l'état partagé** (`NetworkVariable`, `NetworkObject`, `NetworkTransform`) et on n'écrit à la
main que les **demandes d'action** (RPC) : la synchronisation, la sérialisation, l'arrivée tardive et l'interpolation sont fournies.

---

## 2. Table de correspondance générale

| Notre application | Équivalent Unity / NGO | Remarque |
|---|---|---|
| Programme Node.js (`server/index.js`) | **Serveur dédié** Unity (build « Dedicated Server », `NetworkManager.StartServer()`) | Ou un **Host** (un joueur est aussi serveur : `StartHost()`) |
| Navigateur du casque | **Build Android (APK)** installé sur Quest/Pico | Pas d'installation côté nous : une URL suffit |
| `wss://` + JSON (`net.js`) | **Unity Transport** (UTP, UDP avec couche de fiabilité), ou transport WebSocket pour WebGL | NGO sérialise tout lui-même |
| `world.js` (`World`) | Les **`NetworkObject`** spawnés + leurs **`NetworkVariable`** | Pas de classe « monde » à écrire : la scène *est* l'état |
| Objet `{id, shape, p, sel}` | Un **prefab** avec `NetworkObject` + script `NetworkBehaviour` | `id` ≈ `NetworkObjectId` (attribué par NGO) |
| `obj.sel` (propriétaire de la sélection) | `NetworkVariable<ulong> SelectedBy` (écriture serveur) | `OnValueChanged` remplace notre message `sel` |
| Message `select` / `deselect` | **RPC** vers le serveur (`[Rpc(SendTo.Server)]` ou `[ServerRpc]`) | |
| Message `deny` | **RPC** vers un seul client (`SendTo.SpecifiedInParams`, ou `ClientRpc` + `ClientRpcParams`) | |
| Message `sel` diffusé à tous | **Automatique** : réplication de la `NetworkVariable` | Plus aucun code de diffusion |
| `welcome` (état complet à l'arrivée) | **Synchronisation automatique** des `NetworkObject` et `NetworkVariable` existants à la connexion | « Late-join » intégré |
| `join` / `leave` | `OnClientConnectedCallback` / `OnClientDisconnectCallback` ; spawn/despawn du player prefab | |
| `hello` + `token` | **Connection Approval** (`ConnectionData` envoyée à la connexion) | Pour retrouver sa couleur |
| Couleur du joueur (`user.color`) | `NetworkVariable<Color>` sur le player prefab (écriture serveur) | |
| Pseudo (`rename`) | `NetworkVariable<FixedString32Bytes>` (écriture propriétaire) | `string` n'est pas autorisé dans une `NetworkVariable` : il faut un type non géré (`FixedString`) |
| `pose` + `poses` + `lerp` des avatars | **`NetworkTransform`** (autorité propriétaire) avec interpolation intégrée | Voir §8 |
| `ping` / `pong` / RTT | `UnityTransport.GetCurrentRtt(clientId)` | |
| `log` remonté au serveur | À écrire : `Application.logMessageReceived` → RPC | Ou service de logs/Cloud |
| `/monitor` | **Multiplayer Tools** (Network Profiler, Runtime Net Stats Monitor, Network Simulator) | Dans l'éditeur / en build de développement |
| `three.js` `Scene` / `Mesh` | `Scene` / `GameObject` + `MeshRenderer` | |
| `rig` (chariot) + `camera` | **XR Origin** (+ Camera Offset + Main Camera) | Même idée : on déplace l'origine, jamais la caméra |
| `renderer.xr.getController(i)` | `Left/Right Controller` (ActionBasedController ou `XRController`) | |
| Rayon + survol + gâchette (`Controls`) | **`XRRayInteractor`** + `XRSimpleInteractable` (`hoverEntered`, `selectEntered`, `activated`) | |
| Téléportation en arc (`computeArc`) | `TeleportationProvider` + `TeleportationArea/Anchor` + `XRRayInteractor` (ligne « Projectile Curve ») | |
| Stick gauche (marche), stick droit (crans) | `ContinuousMoveProvider`, `SnapTurnProvider` | |
| Vibration (`pulse`) | `HapticImpulsePlayer` (XRI 3) / `SendHapticImpulse` (XRI 2) | |
| WebXR (navigateur) | **OpenXR** via *XR Plugin Management* (Meta Quest / PICO via leur feature group) | En WebXR, OpenXR est sous le capot du navigateur |
| `npm start`, rechargement de page | *Play Mode*, build APK, *Multiplayer Play Mode* | Voir §11 |

---

## 3. Topologies réseau

```mermaid
flowchart TB
  subgraph A["Notre application : serveur dédié, autoritaire"]
    direction LR
    SA["Serveur Node<br/>(autorité sur la sélection)"]
    A1["Client 1"] <--> SA
    A2["Client 2"] <--> SA
  end
  subgraph B["Unity : Dedicated Server"]
    direction LR
    SB["Serveur Unity<br/>(NetworkManager.StartServer)"]
    B1["Client 1"] <--> SB
    B2["Client 2"] <--> SB
  end
  subgraph C["Unity : Host (un joueur = serveur)"]
    direction LR
    H["Casque hôte<br/>(serveur + client)"]
    C1["Client 1"] <--> H
    C2["Client 2"] <--> H
  end
```

- **Notre modèle = client/serveur à serveur autoritaire**, avec une exception : la position du corps est « autorité client » (chacun
  dit où il est). C'est exactement ce qu'on obtient avec un `NetworkTransform` à **autorité propriétaire** (owner-authoritative).
- **Host** : pratique sur Quest (pas de PC dédié), mais le joueur hôte est à la fois arbitre et participant, et sa déconnexion termine la partie.
- **Distributed Authority** (NGO 2.x) : il n'y a plus de serveur qui arbitre ; l'autorité sur chaque objet est répartie entre les clients (et passe de l'un à l'autre). Intéressant pour la saisie d'objets (*grab*), mais nécessite le service cloud correspondant.
- **Découvrir le serveur** : chez nous, on tape l'IP. Chez Unity il n'existe pas de découverte automatique en LAN ; on saisit l'IP/port, ou on passe par **Relay + Lobby** (Unity Gaming Services) pour se connecter par code de session sans exposer d'IP.

---

## 4. Les briques NGO expliquées

### 4.1 `NetworkManager`
Le chef d'orchestre : démarre le réseau (`StartServer()`, `StartHost()`, `StartClient()`), connaît le transport, la liste des prefabs réseau,
le *player prefab*, le taux de tick (`TickRate`, **30 Hz par défaut**), les clients connectés. C'est l'équivalent de notre `server/index.js`
(+ `net.js` côté client).

### 4.2 `NetworkObject`
Composant qui rend un `GameObject` **répliqué**. Il porte un identifiant réseau, un **propriétaire** (`OwnerClientId`), et l'état *spawné/non spawné*.
Un objet est créé **par le serveur** via `Instantiate` puis `networkObject.Spawn()` : tous les clients (présents ou futurs) reçoivent alors automatiquement une copie.
Pour supprimer : `Despawn()`. L'équivalent chez nous : `world.addObject()` + diffusion `objAdd` (exercice 4 ; fait depuis : pupitre 3D des éditeurs et administration) et le `welcome` pour les arrivants tardifs.
Les prefabs doivent être enregistrés dans la liste **NetworkPrefabs**.

### 4.3 `NetworkBehaviour`
Classe de base de vos scripts réseau (à la place de `MonoBehaviour`). Elle donne les drapeaux `IsServer`, `IsClient`, `IsHost`, `IsOwner`, et les
rappels `OnNetworkSpawn()` / `OnNetworkDespawn()` — le bon endroit pour s'abonner aux `NetworkVariable` (**pas** `Awake`/`Start`, l'état réseau n'est pas prêt).

### 4.4 `NetworkVariable<T>` — l'état partagé
Une variable **synchronisée automatiquement**. Deux permissions :
- **lecture** : `Everyone` ou `Owner` ;
- **écriture** : `Server` (par défaut) ou `Owner`.

Seule la partie autorisée peut écrire ; quand la valeur change, NGO la marque *dirty* et l'envoie à chaque tick aux clients autorisés.
L'événement `OnValueChanged(ancienne, nouvelle)` est appelé **sur chaque machine** (serveur compris) — c'est l'équivalent de notre gestionnaire `.on('sel', …)`.
Contraintes : le type doit être **non géré** (`int`, `float`, `ulong`, `Vector3`, `Color`, `FixedString32Bytes`, structs implémentant `INetworkSerializable`…), pas de `string` ni de `List<T>` (utiliser `NetworkList<T>`).
Une valeur d'**arrivée tardive** est livrée à la connexion : c'est notre `welcome`, gratuit.

### 4.5 RPC — les « demandes d'action »
Un **RPC** (*Remote Procedure Call*) est une méthode que l'on appelle localement mais qui s'**exécute sur une autre machine**.
- NGO 1.x : `[ServerRpc]` (client → serveur) et `[ClientRpc]` (serveur → clients). `RequireOwnership = false` permet à un non-propriétaire d'appeler un `ServerRpc`.
- NGO 2.x : un seul attribut `[Rpc(SendTo.…)]` avec la cible : `Server`, `Owner`, `NotOwner`, `Everyone`, `ClientsAndHost`, `NotServer`, `SpecifiedInParams`…
- Le nom de la méthode **doit se terminer par `Rpc`**.
- Livraison : **fiable et ordonnée par défaut** (comme TCP pour nous) ; on peut choisir `Unreliable` pour des données sans importance.
- Dans un RPC serveur, `rpcParams.Receive.SenderClientId` donne l'expéditeur : c'est le `conn.user` que nous retrouvons grâce à la connexion WebSocket.

**Règle d'or** : *on ne modifie jamais l'état directement depuis un client*. Le client envoie un **RPC de demande**, le serveur **valide**, modifie la `NetworkVariable`, et la réplication fait le reste. C'est exactement la logique `select` → `world.select` → `sel` de notre code.

### 4.6 Propriété (*ownership*)
Chaque `NetworkObject` a un propriétaire (le serveur par défaut). Le joueur possède son *player object*. `IsOwner` sert à écrire les
données qui lui appartiennent (sa pose). On peut transférer : `ChangeOwnership(clientId)`. **Piège** : on pourrait modéliser « sélectionné par Alice » comme
« Alice devient propriétaire de l'objet ». C'est tentant, mais la propriété sert à l'**autorité** (qui peut écrire/bouger), pas à une relation métier ; une `NetworkVariable<ulong> SelectedBy` est plus lisible et permet la règle « plusieurs sélectionneurs » (exercice 2) avec une `NetworkList<ulong>`.

### 4.7 `NetworkTransform`
Réplique position/rotation/échelle, avec **interpolation**, seuils de changement et quantification configurables. En autorité propriétaire,
le propriétaire écrit sa transformation et les autres la reçoivent. C'est l'équivalent de `pose` + `poses` + `Avatar.update` (lerp/slerp).

### 4.8 Approbation de connexion
```csharp
var nm = NetworkManager.Singleton;
nm.NetworkConfig.ConnectionApproval = true;
nm.ConnectionApprovalCallback = (request, response) =>
{
    string token = System.Text.Encoding.UTF8.GetString(request.Payload);   // envoyé par le client dans NetworkConfig.ConnectionData
    response.Approved = true;
    response.CreatePlayerObject = true;       // spawn du player prefab
    response.Pending = false;
};
```
C'est l'équivalent de notre `hello` (+ `token`). Un refus (`Approved = false`) joue le rôle d'une validation ratée côté serveur.

### 4.9 Livraison et tick
NGO envoie les changements **à chaque tick réseau** (30 Hz par défaut), regroupés en paquets : on ne maîtrise pas « un message par événement » comme chez nous.
Nos 15 Hz de poses sont un choix explicite ; sous NGO on règle plutôt les **seuils** du `NetworkTransform` et le `TickRate`.

### 4.10 Visibilité (*interest management*)
Chez nous, tout est envoyé à tout le monde. NGO permet de masquer un objet à certains clients (`NetworkShow` / `NetworkHide`, `CheckObjectVisibility`) : utile pour les gros mondes ou les salles (exercice bonus 5.6).

---

## 5. Correspondance message par message

| Nos messages | Équivalent NGO | Qui écrit le code ? |
|---|---|---|
| `hello {token,name,…}` | `ConnectionData` + `ConnectionApprovalCallback` | NGO + 10 lignes à nous |
| `welcome {id,color,users,objects}` | Spawn du player prefab + synchronisation initiale des `NetworkObject`/`NetworkVariable` | **NGO** |
| `join` / `leave` | Spawn / despawn du player prefab, callbacks de connexion | **NGO** |
| `user` (nom, mode changé) | `OnValueChanged` d'une `NetworkVariable` | **NGO** |
| `pose` + `poses` | `NetworkTransform` (tête, mains) | **NGO** |
| `select` / `deselect` | RPC `[Rpc(SendTo.Server)]` | nous (la demande) |
| `sel {id,by}` | `NetworkVariable<ulong>.OnValueChanged` | **NGO** |
| `deny {reason}` | RPC ciblé sur le demandeur | nous |
| `event` (journal public) | RPC `SendTo.Everyone` ou `NetworkList<FixedString>` | nous |
| `log` (erreurs client) | RPC vers le serveur depuis `Application.logMessageReceived` | nous |
| `ping`/`pong`/`stats` | `GetCurrentRtt`, `FrameTimingManager`/FPS locaux | NGO + peu de code |
| `mode` (vr/ar/bureau) | `NetworkVariable<byte>` ou enum | nous (1 ligne) |
| `rename` | `NetworkVariable<FixedString32Bytes>` (écriture propriétaire) | nous (1 ligne) |

Sur nos ~10 types de messages, NGO en prend en charge **automatiquement** la moitié ; l'autre moitié se résume à des RPC de demande.

---

## 6. Chronologie : un joueur se connecte

### Chez nous (rappel, détaillé dans le guide §6)
`GET /` → `index.html` → `main.js` → WebSocket → **`hello`** → serveur : `addUser`, couleur → **`welcome`** (tout l'état) → client construit la scène ;
le serveur diffuse **`join`** aux autres.

### Sous Unity / NGO
```mermaid
sequenceDiagram
  autonumber
  participant C as Client (APK sur Quest)
  participant T as Transport (UTP)
  participant S as Serveur (NetworkManager)
  participant O as Autres clients

  C->>C: ConnectionData = token, StartClient()
  C->>T: connexion (UDP) vers IP:port
  T->>S: demande de connexion + payload
  S->>S: ConnectionApprovalCallback : Approved, CreatePlayerObject
  S->>S: Instantiate + Spawn du Player prefab (propriétaire = ce client)
  S->>S: OnNetworkSpawn (serveur) : PlayerColor.Value = couleur libre
  S-->>C: synchronisation initiale : tous les NetworkObject déjà spawnés (objets, avatars) + leurs NetworkVariable
  S-->>O: spawn du nouveau Player prefab chez tous les autres
  C->>C: OnClientConnectedCallback, OnNetworkSpawn sur chaque objet : abonnement aux NetworkVariable, application des valeurs
  O->>O: OnNetworkSpawn du nouvel avatar : couleur et nom reçus
```
Différences instructives :
- **Pas de `welcome` écrit à la main**, mais l'ordre d'initialisation devient subtil : une `NetworkVariable` n'a sa bonne valeur qu'**à partir de `OnNetworkSpawn`**.
- La couleur est attribuée **côté serveur dans `OnNetworkSpawn`** (`if (IsServer)`), à l'image de notre `allocColor`.
- La **latence perçue** à l'arrivée dépend de la taille de la scène réseau (beaucoup de `NetworkObject` = synchronisation initiale plus longue).

---

## 7. Chronologie : un joueur clique sur un objet

### 7.1 Chez nous
```mermaid
sequenceDiagram
  actor A as Alice
  participant CA as Client Alice
  participant S as Serveur Node
  participant CB as Client Bob
  A->>CA: gâchette
  CA->>S: select {id}  (1 message)
  S->>S: world.select → ok
  S-->>CA: sel {id, by}
  S-->>CB: sel {id, by}
  S-->>CA: event {journal}
  S-->>CB: event {journal}
  CA->>CA: setSelected() : halo
  CB->>CB: setSelected() : halo
```
Écrit à la main : le message `select`, le traitement serveur, **deux** diffusions (`sel`, `event`), les deux gestionnaires client.

### 7.2 Sous Unity / NGO
```mermaid
sequenceDiagram
  actor A as Alice
  participant XA as XRI chez Alice (XRRayInteractor)
  participant SA as SelectableObject chez Alice
  participant S as Serveur (SelectableObject)
  participant SB as SelectableObject chez Bob

  A->>XA: gâchette sur l'objet visé
  XA->>SA: événement activated (ou selectEntered)
  SA->>S: ToggleSelectRpc()  [Rpc SendTo.Server]  (1 RPC)
  S->>S: SenderClientId = Alice : SelectedBy libre ?
  alt libre
    S->>S: SelectedBy.Value = Alice  (écriture serveur)
    Note over S: marquée « dirty », envoyée au prochain tick (~33 ms à 30 Hz)
    S-->>SA: NetworkVariable mise à jour
    S-->>SB: NetworkVariable mise à jour
    SA->>SA: OnValueChanged(old, new) : halo dans la couleur d'Alice
    SB->>SB: OnValueChanged(old, new) : même halo
  else déjà pris par Bob
    S-->>SA: DenyRpc ciblé sur Alice  [SendTo.SpecifiedInParams]
    SA->>SA: vibration + message
  end
```
Ce que l'on **n'écrit plus** : la diffusion `sel` (réplication de la variable), le `welcome` (arrivée tardive), la sérialisation JSON, la reconnexion/ordre des messages.
Ce que l'on écrit **toujours** : la demande, la **règle** (qui peut sélectionner quoi), le refus ciblé, et le rendu (halo).

Détail utile : la **sélection de Alice** est déjà un état partagé. Un joueur qui arrive 10 minutes plus tard reçoit `SelectedBy` avec la bonne valeur — alors que chez nous
c'est le `welcome` qui doit explicitement transporter `sel` (c'est pourquoi `publicObjects()` l'inclut).

### 7.3 Squelette C# (NGO 2.x)

```csharp
using Unity.Netcode;
using UnityEngine;
using UnityEngine.XR.Interaction.Toolkit;   // XRI 3.x : namespaces .Interactables, .Interactors…

[RequireComponent(typeof(NetworkObject), typeof(XRSimpleInteractable))]
public class SelectableObject : NetworkBehaviour
{
    const ulong Nobody = ulong.MaxValue;

    // Lisible par tous, écrit uniquement par le serveur  (≈ obj.sel dans world.js)
    public readonly NetworkVariable<ulong> SelectedBy = new(
        Nobody, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);

    [SerializeField] Renderer halo;
    XRSimpleInteractable interactable;

    void Awake() => interactable = GetComponent<XRSimpleInteractable>();

    public override void OnNetworkSpawn()
    {
        SelectedBy.OnValueChanged += OnSelectedChanged;     // ≈ .on('sel', …)
        interactable.activated.AddListener(OnActivated);    // gâchette (≈ selectstart)
        ApplyVisual(SelectedBy.Value);                      // arrivée tardive : valeur déjà là
    }

    public override void OnNetworkDespawn()
    {
        SelectedBy.OnValueChanged -= OnSelectedChanged;
        interactable.activated.RemoveListener(OnActivated);
    }

    void OnActivated(ActivateEventArgs _) => ToggleSelectRpc();   // 100 % local : on DEMANDE

    // ≈ case 'select' / 'deselect' dans handleClientMessage — s'exécute sur le SERVEUR
    [Rpc(SendTo.Server)]
    public void ToggleSelectRpc(RpcParams rpcParams = default)
    {
        ulong sender = rpcParams.Receive.SenderClientId;
        if (SelectedBy.Value == Nobody)        SelectedBy.Value = sender;   // select
        else if (SelectedBy.Value == sender)   SelectedBy.Value = Nobody;   // deselect
        else DenyRpc(RpcTarget.Single(sender, RpcTargetUse.Temp));          // ≈ deny/busy
    }

    [Rpc(SendTo.SpecifiedInParams)]
    void DenyRpc(RpcParams rpcParams = default) { /* haptique + bandeau « déjà pris » */ }

    void OnSelectedChanged(ulong previous, ulong current) => ApplyVisual(current);

    void ApplyVisual(ulong owner)
    {
        halo.enabled = owner != Nobody;
        if (owner == Nobody) return;
        var player = NetworkManager.SpawnManager.GetPlayerNetworkObject(owner);   // ≈ colorOf(userId)
        halo.material.color = player.GetComponent<PlayerAvatar>().PlayerColor.Value;
    }
}
```

```csharp
public class PlayerAvatar : NetworkBehaviour
{
    public readonly NetworkVariable<Color> PlayerColor = new(
        Color.white, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Server);
    public readonly NetworkVariable<Unity.Collections.FixedString32Bytes> PlayerName = new(
        default, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Owner);

    public override void OnNetworkSpawn()
    {
        if (IsServer) PlayerColor.Value = ColorPalette.Allocate(OwnerClientId);   // ≈ allocColor
        PlayerColor.OnValueChanged += (_, c) => Recolor(c);
        Recolor(PlayerColor.Value);
    }
    void Recolor(Color c) { /* matériaux de la tête, des mains, du rayon */ }
}
```
Remarque : si la couleur d'un joueur change (exercice 3), les halos des objets qu'il tient doivent être repeints : chez nous c'est `objects.refreshAll()` ; ici, il faut que `SelectableObject` écoute aussi `PlayerColor` (ou
qu'un événement statique prévienne les objets concernés).

### 7.4 Comptage des messages (N joueurs)
| | Chez nous | NGO |
|---|---|---|
| Client → serveur | 1 message JSON | 1 RPC (binaire) |
| Serveur → clients | N × `sel` + N × `event` (JSON) | 1 mise à jour de `NetworkVariable` par client (binaire, groupée avec les autres changements du tick) |
| Délai de diffusion | immédiat (au fil de l'eau) | jusqu'au **prochain tick** (≈ 33 ms à 30 Hz) |
| Journal pour tous | message `event` explicite | à écrire (RPC `Everyone` ou autre) |

---

## 8. Synchroniser les avatars (poses)

**Chez nous** : chaque client envoie `pose` (15 Hz) avec la tête et les mains en coordonnées monde ; le serveur ne relaie que ce qui a changé ;
le client destinataire lisse (`lerp`/`slerp` avec `1 − exp(−16·dt)`).

**Sous Unity** :
1. Le **player prefab** (un `NetworkObject`) contient trois enfants : `Head`, `LeftHand`, `RightHand`, chacun avec un **`NetworkTransform`** en autorité propriétaire
   (`ClientNetworkTransform` des exemples en NGO 1.x ; case « Authority Mode = Owner » en NGO 2.x).
2. Sur la machine du **propriétaire uniquement** (`IsOwner`), un script recopie chaque frame la position du `XR Origin` (caméra, contrôleurs) vers ces enfants.
3. Les autres machines reçoivent et **interpolent** automatiquement.
4. Le **rig local** (XR Origin) n'est **pas** un objet réseau : il reste local ; seul l'avatar est répliqué. Les composants locaux (caméra, `AudioListener`, interacteurs XR) doivent être **désactivés** sur les avatars des autres joueurs (`if (!IsOwner) …`) : classique source de bugs.

Comparaison :
| | Notre `pose` | `NetworkTransform` |
|---|---|---|
| Fréquence | fixe, 15 Hz, choisie | tick réseau (30 Hz) + seuils (position, rotation, échelle) |
| Interpolation | écrite (`Avatar.update`) | intégrée |
| Format | JSON (nombres arrondis à 3 décimales) | binaire, quantification possible |
| Longueur du rayon | 8ᵉ nombre de la main | variable réseau supplémentaire ou composant dédié |
| Repère | monde | monde (ou local selon la hiérarchie) |

---

## 9. XR : locomotion et interaction

| Fonction | Notre code (`controls.js`) | Unity (XRI) |
|---|---|---|
| Origine du joueur | `rig` (Group) ; la caméra est son enfant | `XR Origin` (Camera Offset → Main Camera) |
| Rayon d'interaction | `Raycaster` depuis la manette | `XRRayInteractor` (+ `XRInteractorLineVisual` pour le tracé coloré) |
| Objet interactif | `Mesh` ajouté à `objects.meshes` | `XRSimpleInteractable` (+ `Collider`) |
| Survol | `st.hover`, `setHover` | `hoverEntered` / `hoverExited` |
| Sélection au clic | `selectstart` → `toggleObject` | `activated` (ou `selectEntered` avec *Select Action Trigger = Toggle*) |
| Marche fluide | stick gauche, `MOVE_SPEED` 2,4 m/s, relatif à la tête | `ContinuousMoveProvider` (*Move Speed*, *Forward Source* = tête) |
| Rotation par crans | stick droit, 30° autour de la tête | `SnapTurnProvider` (*Turn Amount* = 30) |
| Téléportation | `computeArc` (parabole, 8 m/s, 16 m max) + anneau | `TeleportationProvider` + `TeleportationArea` ; interacteur de téléportation avec ligne *Projectile Curve* |
| Zone interdite | `FLOOR_HALF` (18 m) | Colliders / *Teleportation Anchor* / NavMesh |
| Vibration | `pulse()` (+ catch de la promesse) | `HapticImpulsePlayer.SendHapticImpulse(amplitude, durée)` |
| Entrées | `gamepad.axes[2/3]`, `buttons[4/5]` (mapping `xr-standard`) | **Input System** : `InputActionReference` (XRI Default Input Actions) |
| Panneau de journal sur la main | `XRHud` (canvas → texture) | `Canvas` en *World Space* + TextMeshPro, enfant du contrôleur |
| Bureau (clavier/souris) | `updateDesktop` | **XR Device Simulator** (dans l'éditeur) ou un rig FPS séparé |

Autre point commun important : **les deux mondes séparent ce qui est local** (rig, entrées, caméra, effets visuels) **de ce qui est partagé** (objets, couleurs, poses d'avatars).

OpenXR : sous Unity on active le plugin **OpenXR** (XR Plug-in Management), on ajoute le groupe de fonctionnalités Meta Quest ou PICO (le Pico 4 Ultra supporte OpenXR ; le SDK PICO Unity Integration reste une alternative) puis on construit pour **Android**.
En WebXR, rien de cela : le navigateur est l'« application OpenXR ».

---

## 10. Journalisation et monitoring

| Besoin | Chez nous | Unity |
|---|---|---|
| Journal d'un client | `logger.js` + panneau XR/HTML | `Debug.Log` ; `adb logcat -s Unity` sur casque ; console de l'éditeur |
| Remonter les erreurs au serveur | `window.onerror`, `unhandledrejection`, `console.error` → message `log` | `Application.logMessageReceived += …` → RPC vers le serveur |
| Panneau de log dans le casque | `XRHud` | *World Space Canvas* + `TextMeshPro` |
| Monitoring des joueurs, latence, FPS | `/monitor` (page web) | **Multiplayer Tools** : *Runtime Net Stats Monitor* (en jeu), *Network Profiler*, *Network Simulator* (latence/perte simulées) ; Profiler Unity |
| Lisibilité des messages | on lit le JSON | paquets binaires : on s'appuie sur les outils (ou sur des logs explicites dans les RPC) |
| Statistiques serveur | `stats.inPerSec/outPerSec` | compteurs du transport / profiler réseau |

Avantage de notre approche : un **moniteur web ouvrable sur n'importe quelle machine**, sans Unity. Avantage d'Unity : un profileur détaillé du trafic et un simulateur de mauvaise connexion déjà intégrés.

---

## 11. Atelier de développement et déploiement

| | WebXR (ce projet) | Unity |
|---|---|---|
| Cycle de modification | enregistrer → recharger la page (secondes) | modifier → *Play Mode* éditeur (secondes) ; sur casque : **build APK** (minutes) |
| Installer sur le casque | rien : ouvrir une URL | sideloading (SideQuest/`adb`) ou store |
| Tester à plusieurs sans casque | deux onglets de navigateur + monitoring | **Multiplayer Play Mode** (clones d'éditeur) ou ParrelSync ; XR Device Simulator |
| Itération à la manette | immédiate (rechargement) | *Quest Link / Air Link* ou *PICO Developer Center* pour jouer l'éditeur dans le casque |
| Dépendances | `three`, `ws`, `selfsigned` (~quelques Mo) | Unity + SDK Android + packages (Gigaoctets) |
| Performance graphique | limitée par le navigateur (WebGL) | accès natif complet (shaders, ASW/foveation, Vulkan) |
| Distribution | partager un lien | APK/Store, mises à jour à pousser |
| Réseau | TCP/WebSocket | UDP (Unity Transport) |
| Sécurité transport | HTTPS obligatoire (certificat) | DTLS possible avec UTP ; pas de contrainte « contexte sécurisé » |
| WebGL/WebXR avec Unity | non supporté officiellement (solutions communautaires) | — |

---

## 12. Sécurité et validation

Même principe dans les deux mondes : **le serveur ne croit jamais le client**.

| Risque | Chez nous | NGO |
|---|---|---|
| Message mal formé | `JSON.parse` en `try/catch`, `finiteArr`, `clean`, 64 Ko max | Désérialisation binaire typée (un RPC mal formé est rejeté), mais **valider les valeurs** (`NaN`, bornes) |
| Appel non autorisé | `if (!user) return` avant `hello`, vérifications `not-owner` | `[Rpc(SendTo.Server, InvokePermission = …)]` / `RequireOwnership`, vérifier `SenderClientId` |
| Flood | seau à jetons sur `log` | à écrire (compteur par client dans les RPC) |
| Usurpation d'identité | token = faible | Connection Approval + authentification (Unity Authentication) |
| Triche sur la position | confiance au client | idem avec autorité propriétaire (acceptable ici) ; sinon autorité serveur |

---

## 13. Bilan comparatif

| Critère | Notre WebXR | Unity + NGO |
|---|---|---|
| Courbe d'apprentissage réseau | on **comprend tout** (JSON lisible) mais on écrit tout | abstractions puissantes mais « magiques » ; il faut apprendre l'ordre d'initialisation, l'autorité, les tick |
| Quantité de code réseau | moyenne (~500 lignes) | faible pour le même résultat |
| Débogage réseau | lire les messages | profileur / simulateur |
| Scalabilité (beaucoup de joueurs) | modeste (JSON, un processus) | meilleure (binaire, UDP, visibilité, services cloud) |
| Rendu / performances casque | correctes pour une démo | supérieures (natif) |
| Déploiement | **un lien**, aucune installation | build + installation |
| Itération | **très rapide** | rapide en éditeur, lente sur casque |
| Écosystème XR | WebXR, three.js/Babylon/A-Frame | XRI, SDK Meta/PICO, Asset Store |
| Portabilité | tout navigateur WebXR (Quest, Pico, PC, Android AR) | une cible par plateforme |

**Quand choisir quoi ?** WebXR pour un **prototype rapide, une démo partagée par lien, un outil léger** ; Unity pour une **application complète**, performante,
avec contenu 3D lourd, voix, physique avancée ou distribution en store.

---

## 14. Les exercices du fichier 02, version Unity

| Exercice | Approche Unity |
|---|---|
| **1. Changer la forme à la sélection** | Dans `OnSelectedChanged`, activer un enfant « forme sélectionnée » ou changer le `Mesh` du `MeshFilter` / animer l'échelle avec `Mathf.Lerp` ou **DOTween**. 100 % local, comme chez nous. |
| **2. Couleurs additionnées** | Remplacer la `NetworkVariable<ulong>` par une **`NetworkList<ulong>`** ; `OnListChanged` recalcule la couleur (`Color` en additionnant/moyennant les couleurs des joueurs). Règle serveur : ajouter/retirer dans la liste dans le RPC. |
| **3. Menu de manette (couleur, nom, vitesse)** | UI **World Space Canvas** avec `TrackedDeviceGraphicRaycaster` + `XRUIInputModule` : les boutons Unity UI (`Button`, `Slider`) fonctionnent **tels quels** avec le rayon XRI — pas besoin de calculer les UV à la main. La vitesse : `ContinuousMoveProvider.moveSpeed`. La couleur/le nom : `[Rpc(SendTo.Server)] SetColorRpc(Color)` qui valide et écrit `PlayerColor`; le nom : `NetworkVariable<FixedString32Bytes>` écrite par le propriétaire. |
| **4. Menu 3D pour ajouter/retirer des objets** | Boutons = `XRSimpleInteractable` + collider ; `SpawnObjectRpc(shapeIndex, position)` côté serveur : `Instantiate(prefab)` + `GetComponent<NetworkObject>().Spawn()` ; retirer : `Despawn()`. Le « welcome » des arrivants est automatique. Penser à la liste **NetworkPrefabs** et à la limite d'objets. |

Cette comparaison montre bien ce que chaque approche *vous épargne* et ce qu'elle *vous cache* : en construisant d'abord la version « à la main »,
on comprend précisément ce que fait NGO pour nous — et pourquoi la règle « **on demande au serveur, il décide, tout le monde est informé** » est la même partout.
