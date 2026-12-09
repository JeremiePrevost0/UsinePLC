# Mini-Usine Virtuelle & Automate OpenPLC v4 (Structured Text)

Ce projet pédagogique reproduit une **ligne industrielle de convoyage et de tri automatisé** divisée en deux systèmes indépendants reliés en temps réel par le protocole industriel **Modbus TCP (Mode A)** :

1. **`factory-web/` (Partie 1 — L'Usine Virtuelle en `localhost:3000`)** : simulation physique 2D dans le navigateur (convoyeur motorisé, boîtes conformes et défectueuses, capteurs photoélectriques, vérin pneumatique pousseur, colonne lumineuse, pupitre opérateur, injection de 5 types de pannes et inspecteur d'entrées/sorties en direct), couplée à un serveur esclave Modbus TCP sur le port **`5020`**.
2. **`plc-openplc/` (Partie 2 — L'Automate Virtuel OpenPLC v4 & Tutoriel Débutant)** : infrastructure Docker pour **OpenPLC Runtime v4** et parcours pédagogique complet en **7 chapitres** apprenant à un débutant comment programmer lui-même le PLC en **Structured Text** dans **OpenPLC Editor v4** (sans aucun programme solution pré-codé).

---

## Structure du Projet

```text
PLCUsine/
├── README.md                              # Ce guide de démarrage rapide
├── factory-web/                           # PARTIE 1 : Mini-usine web + Esclave Modbus TCP (:5020)
│   ├── package.json
│   ├── src/
│   │   ├── server.js                      # Serveur HTTP (:3000) + WebSocket + pont temps réel
│   │   ├── simulation.js                  # Moteur physique 2D (20 Hz), capteurs, vérin & pannes
│   │   └── modbus-slave.js                # Serveur Esclave Modbus TCP Mode A (FC02, FC15, FC16)
│   ├── public/
│   │   ├── index.html                     # Interface SCADA 2D, pupitre, pannes, aide I/O & lecteur tuto
│   │   ├── styles.css
│   │   └── app.js
│   └── test/
│       └── verify-factory.js              # Tests d'intégration physique + trames Modbus TCP
└── plc-openplc/                           # PARTIE 2 : OpenPLC Runtime v4 & Tutoriel Structured Text
    ├── docker-compose.yml                 # Conteneur officiel OpenPLC Runtime v4 (:8443)
    └── tutoriel/
        ├── 00-comprendre-un-plc.md        # Cycle de scrutation (Scan Cycle), %IX/%QX/%QW & Modbus
        ├── 01-installation-et-liaison.md  # Connecter OpenPLC Editor v4, Runtime Docker & Usine (:5020)
        ├── 02-initiation-structured-text.md # Syntaxe ST par l'exemple (:=, IF, auto-maintien, TON, R_TRIG, CTU)
        ├── 03-etape1-marche-arret.md      # TP 1 : Auto-maintien Marche/Arrêt & colonne lumineuse
        ├── 04-etape2-tri-automatique.md   # TP 2 : Détection boîte défectueuse & cycle du vérin pousseur
        ├── 05-etape3-securites-pannes.md  # TP 3 : Arrêt d'Urgence, surchauffe, bourrage colis & vérin bloqué
        └── 06-etape4-comptage-recette.md  # TP 4 : Compteurs de production (%QW0/%QW1) & recette finale
```

---

## Démarrage Rapide

### 1. Lancer la Mini-Usine Virtuelle (Partie 1)

Prérequis : **Node.js** (v18+).

```powershell
cd factory-web
npm install
npm start
```

Ouvrez ensuite **`http://localhost:3000`** dans votre navigateur :
- Vous pouvez basculer temporairement sur **`Test Manuel`** (en haut à droite) pour actionner le moteur et le vérin à la souris et observer la réaction des capteurs `%IX`.
- Vous pouvez également lire les 7 chapitres du tutoriel directement dans l'onglet **`Tutoriel Débutant Étape par Étape`** de l'interface web !

### 2. Lancer OpenPLC Runtime v4 (Partie 2)

Prérequis : **Docker Desktop** lancé + **OpenPLC Editor v4** installé sur Windows (`https://autonomylogic.com/`).

```powershell
cd plc-openplc
docker compose up -d
```

Le Runtime écoute sur **`localhost:8443`** (pour recevoir vos programmes depuis OpenPLC Editor v4) et peut joindre le serveur Modbus de l'usine via **`host.docker.internal:5020`**.

### 3. Suivre le Tutoriel Pas à Pas

Commencez par ouvrir **[plc-openplc/tutoriel/00-comprendre-un-plc.md](plc-openplc/tutoriel/00-comprendre-un-plc.md)** (ou l'onglet **Tutoriel** sur `http://localhost:3000`) et suivez les étapes dans l'ordre jusqu'au cahier de recette finale !

---

## Récapitulatif Express des Adresses Modbus Mode A (`host.docker.internal:5020`)

| I/O Group OpenPLC v4 | Function Code | Offset | Length | Adresses IEC | Rôle |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `EntreesCapteurs` | `Read Discrete Inputs (FC 02)` | `0` | `10` | `%IX0.0` .. `%IX1.1` | Pupitre (`START`, `STOP`, `RESET`, `ESTOP_OK`), 4 capteurs tapis, fin de course vérin, défaut thermique |
| `SortiesActionneurs` | `Write Multiple Coils (FC 15)` | `0` | `5` | `%QX0.0` .. `%QX0.4` | Moteur convoyeur, vérin pousseur, voyants Vert / Orange / Rouge |
| `CompteursIHM` | `Write Multiple Registers (FC 16)` | `0` | `2` | `%QW0` .. `%QW1` | Compteurs de boîtes conformes et boîtes rejetées |

---

## Lancer les Tests Automatisés de l'Usine

```powershell
cd factory-web
npm test
```
