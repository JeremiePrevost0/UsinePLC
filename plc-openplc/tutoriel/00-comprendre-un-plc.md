# Chapitre 0 — Comprendre le Fonctionnement d'un PLC (Automate Programmable)

Bienvenue dans ce parcours pratique ! Avant d'écrire votre première ligne de **Structured Text**, il est essentiel de comprendre en quoi un **PLC** (*Programmable Logic Controller*, ou Automate Programmable Industriel — API) diffère d'un programme informatique classique.

---

## 1. Le rôle d'un PLC dans une usine

Dans une vraie usine, les machines (tapis roulants, vérins pneumatiques, vannes, sirènes) ne sont pas branchées directement sur les capteurs. Tout converge vers une armoire électrique contenant un **PLC** :

1. **Les Entrées (Capteurs & Boutons)** envoient des signaux électriques **vers** le PLC pour décrire l'état du monde réel (*« un opérateur appuie sur Marche »*, *« un carton coupe le faisceau laser »*, *« le moteur chauffe trop »*).
2. **Le Programme PLC** applique vos règles logiques et de sécurité.
3. **Les Sorties (Actionneurs & Voyants)** reçoivent les ordres électriques **depuis** le PLC (*« alimenter le moteur du tapis »*, *« ouvrir l'électrovanne du vérin »*, *« allumer le gyrophare rouge »*).

Dans notre projet :
- **Partie 1 (`factory-web` sur `http://localhost:3000`)** joue le rôle de la **mécanique physique de l'usine**, des capteurs et des actionneurs.
- **Partie 2 (`OpenPLC Runtime v4` sous Docker)** joue le rôle de l'**automate industriel** qui pilote cette usine à distance via le protocole industriel **Modbus TCP**.

---

## 2. La règle d'or d'un automate : le Cycle de Scrutation (*Scan Cycle*)

C'est la différence n°1 avec un script Python, C ou JavaScript classique !

Un programme PLC **ne s'exécute pas une seule fois du début à la fin avant de s'arrêter**. Au contraire, l'automate répète indéfiniment une boucle ultra-rapide appelée **Cycle de Scrutation** (typiquement toutes les **20 millisecondes**, soit 50 fois par seconde) :

```text
   ┌──────────────────────────────────────────────────────────┐
   │  1. LECTURE DES ENTRÉES (%IX)                            │
   │     L'automate photographie l'état de tous les capteurs  │
   └───────────────────────────┬──────────────────────────────┘
                               ▼
   ┌──────────────────────────────────────────────────────────┐
   │  2. EXÉCUTION DE VOTRE CODE STRUCTURED TEXT              │
   │     Votre code est lu de la 1re à la dernière ligne      │
   │     et calcule le nouvel état des variables              │
   └───────────────────────────┬──────────────────────────────┘
                               ▼
   ┌──────────────────────────────────────────────────────────┐
   │  3. ÉCRITURE DES SORTIES (%QX, %QW)                      │
   │     L'automate envoie les nouveaux ordres aux moteurs,   │
   │     vérins et voyants de l'usine                         │
   └───────────────────────────┬──────────────────────────────┘
                               │
                               └──► Recommence 20 ms plus tard !
```

> **Conséquence capitale pour coder en Structured Text :**
> **N'écrivez JAMAIS de boucle bloquante (`WHILE` infini ou fonction `sleep/wait`) pour attendre un capteur !**
> Si vous bloquez le programme dans une boucle en attendant qu'une boîte arrive, l'automate ne termine plus son cycle : il ne lit plus les entrées (donc il ne verra jamais l'Arrêt d'Urgence !) et son chien de garde (*Watchdog*) mettra l'automate en erreur fatale.
> À la place, votre programme doit simplement dire : *« À cet instant précis (ce cycle de 20 ms), au vu des capteurs actuels et de ma mémoire, que doivent faire mes sorties ? »*.

---

## 3. Comprendre les adresses normalisées IEC 61131-3 (`%IX`, `%QX`, `%QW`)

Tous les automates industriels respectant la norme internationale **IEC 61131-3** (Siemens, Schneider, Beckhoff, Codesys, OpenPLC…) utilisent une notation standardisée commençant par `%` pour désigner les bornes d'entrées/sorties :

| Préfixe | Signification | Type de donnée | Exemple dans notre usine |
| :---: | :--- | :---: | :--- |
| **`%IX`** | **I**nput (Entrée) • **X** = 1 bit (`0` ou `1`) | `BOOL` (`FALSE` / `TRUE`) | `%IX0.0` = Bouton Marche (`BTN_START`) |
| **`%QX`** | **Q** (Output / Sortie) • **X** = 1 bit (`0` ou `1`) | `BOOL` (`FALSE` / `TRUE`) | `%QX0.0` = Moteur du convoyeur (`MOTOR_CONV`) |
| **`%QW`** | **Q** (Output / Sortie) • **W** = Word (Mot 16 bits) | `INT` ou `UINT` (nombre entier) | `%QW0` = Compteur de boîtes conformes (`CNT_GOOD`) |

*(Pourquoi la lettre `Q` pour les sorties ? Parce que la lettre `O` ressemble trop au chiffre `0` sur les schémas électriques industriels !)*

Comment lire `%IX0.7` puis `%IX1.0` ?
- Les bits sont groupés par **octets de 8 bits** (numérotés de `.0` à `.7`).
- Après `%IX0.7` (8e entrée), la 9e entrée s'appelle donc naturellement **`%IX1.0`**, puis **`%IX1.1`**.

---

## 4. Comment l'usine et OpenPLC discutent-ils ? (Modbus TCP Mode A)

Dans une usine moderne, plutôt que de tirer 50 câbles de cuivre individuels entre l'automate et la machine, on utilise un bus réseau industriel appelé **Modbus TCP** :

- Notre mini-usine web ouvre un **serveur esclave Modbus TCP sur le port `5020`** (elle se comporte comme un îlot déporté de capteurs/actionneurs).
- **OpenPLC Runtime v4** agit comme **Maître Modbus** (*Remote Device*) : toutes les 50 ms, il interroge l'usine pour lire les 10 capteurs (`%IX0.0` à `%IX1.1`) et lui envoie l'état des 5 actionneurs (`%QX0.0` à `%QX0.4`) ainsi que les 2 compteurs (`%QW0` et `%QW1`).

Passons maintenant au **Chapitre 1** pour démarrer l'usine, lancer OpenPLC Runtime v4 dans Docker et établir la liaison entre les deux !
