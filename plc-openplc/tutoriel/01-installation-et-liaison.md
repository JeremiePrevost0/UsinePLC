# Chapitre 1 — Installation, Lancement & Liaison Modbus (Mode A)

Dans ce chapitre, vous allez mettre en route les deux parties du projet, explorer l'usine en mode manuel, puis connecter **OpenPLC Editor v4** et **OpenPLC Runtime v4** à l'usine virtuelle.

---

## Étape 1 — Démarrer la Mini-Usine Virtuelle (Partie 1)

Ouvrez un terminal PowerShell dans le dossier du projet `PLCUsine` et lancez :

```powershell
cd factory-web
npm install
npm start
```

Ouvrez ensuite votre navigateur sur **`http://localhost:3000`**.

### Découverte rapide en Mode Test Manuel
Avant même de toucher au PLC :
1. En haut à droite de la page web, cliquez sur le bouton **`Test Manuel`** (à côté de `Piloté par PLC`).
2. Dans la carte **1. Pupitre Opérateur**, un encadré jaune **Forçage Manuel des Actionneurs** apparaît.
3. Cliquez sur `%QX0.0 MOTOR_CONV` pour mettre le tapis en marche : observez les boîtes bleues (*Conformes*) et oranges (*Défectueuses*) avancer et couper les faisceaux lasers `%IX0.4`, `%IX0.5`, `%IX0.6` et `%IX0.7` dans l'**Inspecteur d'Entrées / Sorties** (carte 3) !
4. Testez `%QX0.1 ACT_PUSHER` quand une boîte passe devant le poste de tri pour voir le vérin l'éjecter dans le bac de rejet et allumer sa fin de course `%IX1.0`.
5. Une fois la mécanique comprise, **repassez le sélecteur en haut à droite sur `Piloté par PLC`** et cliquez sur **`Réinitialiser l'Usine`**.

---

## Étape 2 — Démarrer OpenPLC Runtime v4 avec Docker (Partie 2)

Assurez-vous que **Docker Desktop** est lancé sur Windows. Ouvrez un second terminal PowerShell dans le dossier `PLCUsine` :

```powershell
cd plc-openplc
docker compose up -d
```

Vérifiez que le conteneur tourne :

```powershell
docker ps
```

Vous devez voir le conteneur **`openplc-runtime-v4`** actif avec le port `8443` exposé.

> **Remarque importante sur OpenPLC v4 :** Contrairement à l'ancienne v3, le Runtime v4 est *headless* (sans page web sur le navigateur). Le port `8443` est une API sécurisée réservée à **OpenPLC Editor v4**.

---

## Étape 3 — Installer OpenPLC Editor v4 et créer votre projet

1. Téléchargez et installez **OpenPLC Editor v4** pour Windows depuis le site officiel d'Autonomy Logic (`https://autonomylogic.com/`).
2. Lancez **OpenPLC Editor v4** et cliquez sur **Create a new project** :
   - Créez un dossier vide (par exemple sur votre Bureau ou dans un dossier personnel hors du conteneur) pour enregistrer votre projet PLC.
   - Nom du POU principal : `main` (ou `ProgramaPrincipal`).
   - **Language** : choisissez impérativement **`ST` (Structured Text)** !
   - **Target / Runtime** : vérifiez que la cible du projet est bien **OpenPLC Runtime v4**.

---

## Étape 4 — Configurer la Liaison Modbus TCP Mode A (*Remote Device*)

Nous allons déclarer la mini-usine virtuelle comme module d'entrées/sorties distant de l'automate :

1. Dans la barre latérale gauche d'OpenPLC Editor v4 (explorateur du projet), cliquez sur le bouton **`+`** en haut &rarr; sélectionnez **`Remote Device`**.
2. Renseignez :
   - **Name** : `UsineVirtuelle`
   - **Protocol** : `Modbus`
   - Cliquez sur **Create**.
3. Cliquez sur `UsineVirtuelle` dans l'arbre du projet pour ouvrir sa configuration réseau (**Transport**) :
   - **Transport** : `TCP/IP`
   - **IP Address** : `host.docker.internal` *(cette adresse spéciale permet au conteneur Docker OpenPLC de joindre le port `5020` de votre Windows !)*
   - **Port** : `5020`
   - **Slave ID / Unit ID** : `1`
   - **Timeout** : `1000` ms

### Ajouter les 3 *I/O Groups* (Groupes d'Entrées/Sorties)

Juste en dessous des réglages réseau, dans la section **I/O Groups / Tag Mapping**, ajoutez **dans cet ordre précis** les 3 groupes suivants :

| Ordre | Nom du groupe | Function Code Modbus | Offset | Length | Cycle Time | Adresses IEC allouées |
| :---: | :--- | :--- | :---: | :---: | :---: | :--- |
| **1** | `EntreesCapteurs` | **Read Discrete Inputs (FC 02)** | `0` | `10` | `50` ms | `%IX0.0` à `%IX1.1` |
| **2** | `SortiesActionneurs` | **Write Multiple Coils (FC 15)** | `0` | `5` | `50` ms | `%QX0.0` à `%QX0.4` |
| **3** | `CompteursIHM` | **Write Multiple Registers (FC 16)** | `0` | `2` | `100` ms | `%QW0` à `%QW1` |

> **Vérification immédiate :** Dépliez chaque groupe dans OpenPLC Editor v4 pour vérifier les adresses IEC affichées par l'éditeur (`%IX0.0`..`%IX1.1`, `%QX0.0`..`%QX0.4`, `%QW0`..`%QW1`). Veillez bien à laisser **`Offset = 0`** sur les trois groupes !

---

## Étape 5 — Déclarer la Table des Variables dans votre programme `main`

Ouvrez votre programme Structured Text `main`. En haut de l'éditeur se trouve la **table de déclaration des variables** (au-dessus de la zone de texte du code).

Ajoutez-y les entrées/sorties matérielles en renseignant exactement leur colonne **Location** (adresse IEC) et leur **Type** :

### 1. Les 10 Entrées (`BOOL`)
| Name | Class | Type | Location | Rôle dans l'usine |
| :--- | :---: | :---: | :---: | :--- |
| `BTN_START` | Local | `BOOL` | `%IX0.0` | Bouton Marche (`TRUE` quand appuyé) |
| `BTN_STOP` | Local | `BOOL` | `%IX0.1` | Bouton Arrêt (`TRUE` quand appuyé) |
| `BTN_RESET` | Local | `BOOL` | `%IX0.2` | Bouton Réarmement défauts (`TRUE` quand appuyé) |
| `ESTOP_OK` | Local | `BOOL` | `%IX0.3` | Arrêt d'Urgence (`TRUE` = normal/armé, `FALSE` = urgence !) |
| `SENS_ENTRY` | Local | `BOOL` | `%IX0.4` | Capteur laser d'entrée du tapis |
| `SENS_INSPECT` | Local | `BOOL` | `%IX0.5` | Capteur laser de présence au poste de tri |
| `SENS_DEFECT` | Local | `BOOL` | `%IX0.6` | Capteur identifiant une boîte défectueuse au poste de tri |
| `SENS_EXIT` | Local | `BOOL` | `%IX0.7` | Capteur laser de sortie du tapis |
| `PUSHER_EXTENDED` | Local | `BOOL` | `%IX1.0` | Fin de course : vérin complètement sorti |
| `MOTOR_THERMAL_FAULT` | Local | `BOOL` | `%IX1.1` | Surchauffe du moteur convoyeur |

### 2. Les 5 Sorties Actionneurs (`BOOL`) et 2 Compteurs (`INT`)
| Name | Class | Type | Location | Rôle dans l'usine |
| :--- | :---: | :---: | :---: | :--- |
| `MOTOR_CONV` | Local | `BOOL` | `%QX0.0` | Moteur du convoyeur principal |
| `ACT_PUSHER` | Local | `BOOL` | `%QX0.1` | Électrovanne du vérin pousseur (`TRUE` = sortir, `FALSE` = rentrer) |
| `LIGHT_GREEN` | Local | `BOOL` | `%QX0.2` | Voyant Vert de la colonne lumineuse |
| `LIGHT_YELLOW` | Local | `BOOL` | `%QX0.3` | Voyant Orange de la colonne lumineuse |
| `LIGHT_RED` | Local | `BOOL` | `%QX0.4` | Voyant Rouge de la colonne lumineuse |
| `CNT_GOOD` | Local | `INT` | `%QW0` | Compteur de boîtes conformes affiché sur l'usine |
| `CNT_REJECT` | Local | `INT` | `%QW1` | Compteur de boîtes rejetées affiché sur l'usine |

> **Astuce Variables Internes :** Lorsque vous aurez besoin de variables de travail internes (mémoires d'état, temporisateurs `TON`, compteurs `CTU`), vous les ajouterez dans cette même table **en laissant la colonne `Location` complètement vide** !

---

## Étape 6 — Premier test de connexion entre OpenPLC et l'Usine

Avant de coder toute l'usine, vérifions que la liaison réseau fonctionne :
1. Dans la zone de code Structured Text de `main`, écrivez une seule instruction minimale valide (par exemple un simple commentaire `(* Test de liaison *)` ou allumez uniquement le voyant orange).
2. Dans OpenPLC Editor v4, configurez la connexion à l'automate cible :
   - **Host / IP** : `localhost` (ou `127.0.0.1`)
   - **Port** : `8443`
   - À la toute première connexion au conteneur Docker neuf, l'éditeur vous proposera de **créer votre compte administrateur** (choisissez par exemple `admin` et un mot de passe dont vous vous souviendrez). Acceptez le certificat TLS local auto-signé si demandé.
3. Cliquez sur **Compile / Upload** puis démarrez le PLC (**Start / Play**).
4. Regardez en haut à droite de votre navigateur sur `http://localhost:3000` :
   - La pastille jaune doit passer au **vert** : **`OpenPLC Connecté (:5020 • Polling actif)`** !
   - Le compteur **Trames** en bas du dessin de l'usine doit grimper rapidement (`FC02`, `FC15`, `FC16`).

Si la pastille est verte, votre automate virtuel communique en temps réel avec l'usine ! Passez au **Chapitre 2** pour apprendre les briques essentielles du langage **Structured Text**.
