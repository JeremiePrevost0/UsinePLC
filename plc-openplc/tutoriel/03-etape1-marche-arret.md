# Chapitre 3 — Étape 1 : Démarrer et Arrêter le Convoyeur (Auto-Maintien & Voyants)

Maintenant que votre automate OpenPLC v4 est connecté à l'usine (pastille verte en haut à droite sur `http://localhost:3000`), il est temps de lui donner vie !

> **Règle du jeu :** Dans les chapitres 3 à 6, nous vous guidons pas à pas sur la logique exacte à construire et nous vous donnons des exemples proches pour la syntaxe, mais **c'est à vous d'écrire les lignes en Structured Text** dans OpenPLC Editor v4 !

---

## 1. Cahier des charges de l'Étape 1

Nous voulons piloter la mise en service de base de la ligne :

1. **Mise en marche** : Lorsque l'opérateur clique sur le bouton **MARCHE** (`BTN_START` sur `%IX0.0`), la ligne passe en état « En Service » et continue de tourner même quand l'opérateur relâche le bouton.
2. **Arrêt normal** : Lorsque l'opérateur clique sur le bouton **ARRÊT** (`BTN_STOP` sur `%IX0.1`), la ligne s'arrête immédiatement. *(Priorité à l'arrêt : si quelqu'un appuie sur Marche et Arrêt en même temps, la ligne doit s'arrêter !)*
3. **Sécurité de base Arrêt d'Urgence** : Si le coup-de-poing d'urgence n'est pas armé (`ESTOP_OK` sur `%IX0.3` vaut `FALSE`), la ligne ne doit ni démarrer ni rester en marche.
4. **Pilotage du moteur et des voyants** :
   - Tant que la ligne est « En Service », le moteur du tapis (`MOTOR_CONV` sur `%QX0.0`) tourne et le **Voyant Vert** (`LIGHT_GREEN` sur `%QX0.2`) est allumé.
   - Lorsque la ligne est à l'arrêt (et que l'Arrêt d'Urgence est normal/armé), le **Voyant Orange** (`LIGHT_YELLOW` sur `%QX0.3`) s'allume pour indiquer « Machine sous tension en attente ».

---

## 2. Les variables dont vous avez besoin

Vérifiez dans votre table des variables d'OpenPLC Editor v4 que vous avez bien :
- Les entrées : `BTN_START` (`%IX0.0`), `BTN_STOP` (`%IX0.1`), `ESTOP_OK` (`%IX0.3`)
- Les sorties : `MOTOR_CONV` (`%QX0.0`), `LIGHT_GREEN` (`%QX0.2`), `LIGHT_YELLOW` (`%QX0.3`)
- **Ajoutez 1 variable interne** (colonne `Location` **vide**, type `BOOL`) :
  - Par exemple `LigneEnMarche` (type `BOOL`, valeur initiale `FALSE`) qui mémorisera si l'opérateur a lancé la production.

*(Pourquoi ne pas commander `MOTOR_CONV` directement sans variable interne `LigneEnMarche` ? Parce qu'à l'Étape 2, vous aurez besoin de mettre le tapis en pause 1 seconde pendant que le bras pousse une boîte défectueuse, tout en gardant en mémoire que la ligne est toujours « En Service » ! Séparer l'**état de la ligne** et la **commande physique du moteur** est une excellente habitude d'automaticien.)*

---

## 3. Comment structurer votre réflexion

Décomposez votre programme en **3 petits blocs logiques** écrits l'un sous l'autre :

### Bloc A — Calculer la mémoire `LigneEnMarche` (Auto-maintien)
Inspirez-vous de l'auto-maintien de la pompe vu au Chapitre 2 :

```iecst
(* Rappel sur l'exemple analogue d'un ventilateur d'atelier :
   Il démarre sur BpOn, se maintient grâce à sa propre mémoire,
   et coupe dès que BpOff est appuyé OU que le disjoncteur saute. *)
AtelierActif := (BpOn OR AtelierActif) AND (NOT BpOff) AND DisjoncteurOk;
```

Transposition à faire par vous-même :
- Qu'est-ce qui remplace `BpOn` dans notre usine ?
- Qu'est-ce qui remplace `BpOff` ?
- Qu'est-ce qui remplace `DisjoncteurOk` ? *(Attention au sens de `ESTOP_OK` : relisez bien dans l'inspecteur I/O s'il vaut `1` ou `0` quand tout va bien !)*

### Bloc B — Piloter le moteur `MOTOR_CONV`
Pour cette Étape 1, c'est très direct : le moteur tourne tout simplement quand votre mémoire `LigneEnMarche` est vraie !

### Bloc C — Piloter la colonne lumineuse (`LIGHT_GREEN` et `LIGHT_YELLOW`)
Posez-vous deux questions simples :
1. Quand `LIGHT_GREEN` doit-il valoir `TRUE` ? &rarr; Quand la ligne est en marche.
2. Quand `LIGHT_YELLOW` doit-il valoir `TRUE` ? &rarr; Quand la ligne **n'est pas** en marche (`NOT ...`) **ET** que l'arrêt d'urgence est OK.

---

## 4. Pièges fréquents à vérifier avant de compiler

- Avez-vous bien écrit **` := `** (et non `=`) pour chaque affectation ?
- Chaque ligne se termine-t-elle bien par un **point-virgule `;`** ?
- Avez-vous laissé la colonne **`Location` vide** sur votre variable interne `LigneEnMarche` ? (Si vous lui donnez par erreur l'adresse `%QX0.0`, elle entrerait en conflit avec `MOTOR_CONV` !)

---

## 5. Banc d'essai dans l'usine virtuelle (`http://localhost:3000`)

Compilez et envoyez votre programme vers OpenPLC Runtime v4, puis testez ces **4 vérifications** dans le navigateur :

1. **État initial au repos** : Le tapis est immobile et le **Voyant Orange (`%QX0.3`)** est allumé sur la colonne lumineuse.
2. **Impulsion Marche** : Cliquez brièvement sur **MARCHE** (`%IX0.0`) puis relâchez la souris &rarr; Le moteur `%QX0.0` démarre et **reste allumé** ! Les boîtes commencent à défiler sur le tapis, le voyant Vert s'allume et l'Orange s'éteint.
3. **Impulsion Arrêt** : Cliquez sur **ARRÊT** (`%IX0.1`) &rarr; Le tapis s'immobilise net, le voyant Vert s'éteint et l'Orange se rallume.
4. **Test Coup-de-poing** : Relancez la marche, puis cliquez sur **ARRÊT D'URGENCE** (`%IX0.3` passe à `0`) &rarr; Le moteur doit couper instantanément ! Et lorsque vous recliquez sur l'Arrêt d'Urgence pour le réarmer (`%IX0.3` revient à `1`), **le tapis NE DOIT PAS redémarrer tout seul** tant que vous n'avez pas réappuyé sur MARCHE ! *(Grâce à l'auto-maintien retombé à `FALSE`, cette sécurité fonctionne naturellement !)*

Tout fonctionne ? Bravo, vous venez de coder votre premier auto-maintien industriel ! Passez au **Chapitre 4** pour trier automatiquement les boîtes défectueuses.
