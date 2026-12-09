# Chapitre 5 — Étape 3 : Gestion des Pannes, Bourrages & Sécurités Industrielles

Dans la vraie vie industrielle, `80 %` du code d'un bon programme PLC ne sert pas à faire tourner la machine quand tout va bien… mais à **détecter les anomalies, protéger les opérateurs et éviter la casse mécanique quand quelque chose tourne mal** !

La carte **2. Injection de Pannes & Anomalies** de l'usine virtuelle vous permet de provoquer des pannes réalistes. Votre mission dans ce chapitre est de rendre votre programme PLC capable de toutes les détecter et de mettre la ligne en **Mise en Sécurité (État Défaut)**.

---

## 1. Les 4 familles de défauts à détecter

Analysons comment l'automate peut « deviner » chaque panne uniquement à partir de ses entrées `%IX` :

### Panne 1 — L'Arrêt d'Urgence (`ESTOP_OK` sur `%IX0.3`)
- **Câblage à sécurité positive** : Au repos normal, le bouton fermé envoie du 24V en permanence (`ESTOP_OK = TRUE`). Si un opérateur frappe le coup-de-poing **ou** si un rat ronge le câble électrique, le courant se coupe (`ESTOP_OK = FALSE`) !
- **Condition de défaut** : `NOT ESTOP_OK`.

### Panne 2 — La Surchauffe Moteur (`MOTOR_THERMAL_FAULT` sur `%IX1.1`)
- Lorsque le moteur force ou surchauffe, son relais thermique envoie `MOTOR_THERMAL_FAULT = TRUE` à l'automate.
- **Condition de défaut** : `MOTOR_THERMAL_FAULT`.

### Panne 3 — Le Bourrage Colis sur le Convoyeur (Surveillance par `TON`)
- **Que se passe-t-il physiquement lors d'un bourrage ?** Le moteur du tapis est commandé (`MOTOR_CONV = TRUE`), mais une boîte reste coincée indéfiniment sous un faisceau photoélectrique (`SENS_ENTRY`, `SENS_INSPECT` ou `SENS_EXIT`) !
- En fonctionnement normal, une boîte met **moins d'une demi-seconde (`~0,45 s`)** à traverser un faisceau laser lorsque le tapis tourne.
- **Indice de détection** : Si le moteur `MOTOR_CONV` tourne **ET** qu'au moins un des capteurs du tapis (`SENS_ENTRY OR SENS_INSPECT OR SENS_EXIT`) reste bloqué à `TRUE` sans interruption pendant plus de **`2,5 secondes`** (`T#2500ms`), c'est qu'il y a soit un **bourrage mécanique**, soit un **capteur encrassé bloqué à `1`** !

### Panne 4 — Le Blocage Mécanique du Vérin Pousseur (Surveillance par `TON`)
- En fonctionnement normal, lorsque l'automate commande `ACT_PUSHER = TRUE`, le vérin met environ **`0,35 seconde`** pour atteindre son capteur de fin de course `PUSHER_EXTENDED` (`%IX1.0`).
- **Indice de détection** : Si `ACT_PUSHER` est commandé à `TRUE` **ET** que `PUSHER_EXTENDED` n'est toujours pas atteint (`NOT PUSHER_EXTENDED`) au bout de **`1,5 seconde`** (`T#1500ms`), c'est que le vérin est bloqué mécaniquement (ou que le fil du capteur fin de course est coupé) !

---

## 2. Cahier des charges du comportement en cas de Défaut

1. **Mémorisation du défaut (`DefautActif : BOOL`)** :
   - Dès qu'une des 4 pannes ci-dessus survient, une mémoire interne `DefautActif` passe et **reste verrouillée à `TRUE`** !
   - Même si la cause physique disparaît (par exemple le moteur refroidit ou l'opérateur décoince le carton à la main), **`DefautActif` DOIT RESTER à `TRUE`** tant que l'opérateur n'a pas acquitté l'alarme !
2. **Mise en sécurité immédiate des actionneurs** :
   - Dès que `DefautActif` est `TRUE`, `LigneEnMarche` retombe immédiatement à `FALSE`, le moteur `MOTOR_CONV` se coupe (`FALSE`), et le vérin `ACT_PUSHER` rentre (`FALSE`).
3. **Signalisation lumineuse** :
   - `LIGHT_RED` (`%QX0.4`) s'allume dès que `DefautActif` est `TRUE` (et les voyants Vert et Orange s'éteignent).
4. **Procédure de Réarmement (`BTN_RESET` sur `%IX0.2`)** :
   - L'appui sur **RESET** (`BTN_RESET`) n'efface `DefautActif` (retour à `FALSE`) **QUE SI plus aucune cause immédiate n'est présente** (c'est-à-dire que `ESTOP_OK` est revenu à `TRUE` et `MOTOR_THERMAL_FAULT` est revenu à `FALSE`).
   - Après un `RESET` réussi, le voyant Rouge s'éteint, le voyant Orange se rallume, et la ligne **attend sagement un nouvel appui sur `MARCHE`** (jamais de redémarrage surprise après un Reset !).

---

## 3. Exemple analogue : Surveillance et Acquittement sur une Presse Industrielle

Voici comment on structure proprement deux chiens de garde `TON` et un verrouillage de défaut acquittable sur une presse hydraulique :

```iecst
(* Variables internes déclarées sans Location :
   TimerDescentePresse : TON
   TimerTapisAlimentation : TON
   AlarmePresse : BOOL
*)

(* 1. Surveillance du temps de descente de la presse (max 2 s) *)
TimerDescentePresse(
    IN := ElectrovannePresse AND (NOT FinCoursePresseBasse),
    PT := T#2s
);

(* 2. Surveillance de blocage pièce devant cellule optique (max 3 s) *)
TimerTapisAlimentation(
    IN := MoteurAmenage AND CelluleOptiquePiece,
    PT := T#3s
);

(* 3. Verrouillage (Set) et Acquittement (Reset) du défaut global *)
IF (NOT ArretUrgenceOk) OR SurchauffeHydraulique OR TimerDescentePresse.Q OR TimerTapisAlimentation.Q THEN
    AlarmePresse := TRUE;
ELSIF BoutonAcquittement AND ArretUrgenceOk AND (NOT SurchauffeHydraulique) THEN
    AlarmePresse := FALSE;
END_IF;
```

### Question de réflexion avant de coder votre propre version :
Que se passe-t-il dans votre code au cycle précis où `DefautActif` passe à `TRUE` suite à un bourrage ?
1. `DefautActif` coupe `LigneEnMarche` et `MOTOR_CONV` (`FALSE`).
2. Du coup, au cycle suivant, `IN` du timer de bourrage repasse à `FALSE` (puisque `MOTOR_CONV` s'est arrêté !), donc `.Q` du timer repasse à `FALSE`.
3. Mais grâce au `IF ... ELSIF` ci-dessus, **`DefautActif` reste mémorisé à `TRUE`** jusqu'à ce que l'opérateur répare le bourrage dans l'interface web, clique sur **RESET**, puis clique sur **MARCHE** ! Tout s'emboîte à la perfection.

---

## 4. Bonus esthétique : Faire clignoter le Voyant Rouge en cas de panne !

Dans beaucoup d'usines, un voyant rouge fixe indique un arrêt d'urgence, tandis qu'un **voyant rouge clignotant** attire l'œil à travers tout l'atelier lors d'une panne machine !
Si vous avez envie d'essayer (totalement optionnel), deux petits timers `TON` qui se relancent mutuellement toutes les `500 ms` permettent de fabriquer un clignoteur universel `Clignotant500ms : BOOL` en 4 lignes !

---

## 5. Banc d'essai des Pannes dans l'usine virtuelle (`http://localhost:3000`)

Lancez la ligne en marche normale, puis passez votre programme au crash-test sur la carte **2. Injection de Pannes & Anomalies** :

1. **Test Bourrage Colis** : Cliquez sur **Bourrage mécanique colis** &rarr; Une boîte se fige sous un capteur pendant que les rouleaux patinent. Au bout de ~2,5 s, votre PLC doit **couper le moteur tout seul** et allumer le **Voyant Rouge** !
   - Cliquez sur `RESET` *avant* d'avoir enlevé le bourrage, puis sur `MARCHE` : le bourrage étant toujours là, la ligne retombera en sécurité au bout de 2,5 s.
   - Désactivez le bourrage, cliquez sur `RESET` (le Rouge s'éteint, l'Orange s'allume, le tapis ne repart pas tout seul), puis cliquez sur `MARCHE` : la production reprend !
2. **Test Surchauffe Moteur** : Cliquez sur **Surchauffe moteur** (`%IX1.1 = 1`) &rarr; Coupure immédiate de `%QX0.0` et Voyant Rouge allumé. Tant que la surchauffe est active, cliquer sur `RESET` ne doit pas éteindre le Voyant Rouge ! Désactivez la surchauffe, cliquez sur `RESET`, puis `MARCHE`.
3. **Test Vérin Bloqué** : Cliquez sur **Blocage mécanique du vérin pousseur**, puis envoyez une `+ Boîte Défectueuse` &rarr; Le vérin sort à moitié et se coince (`⚙️ VÉRIN BLOQUÉ !`). Au bout de ~1,5 s sans toucher `%IX1.0`, votre PLC doit détecter la panne, **relâcher le vérin (`%QX0.1 = 0`)** et allumer le **Voyant Rouge** !
4. **Test Capteur Encrassé / Coupé** :
   - Sélectionnez `%IX0.4 — Capteur Entrée` en mode **`Bloqué à 1 (Encrassé)`** avec le tapis en marche &rarr; Votre sécurité anti-bourrage détecte qu'un capteur reste anormalement à `1` plus de 2,5 s et arrête la ligne en sécurité !
   - Sélectionnez `%IX1.0 — Fin de Course Vérin` en mode **`Bloqué à 0 (Câble coupé)`** et envoyez une boîte défectueuse &rarr; Votre sécurité vérin détecte que le capteur fin de course ne répond jamais au bout de 1,5 s et met la ligne en sécurité !

Votre usine survit à toutes ces pannes ? Vous programmez déjà comme un vrai automaticien industriel ! Direction le **Chapitre 6** pour l'étape finale : les compteurs de production `%QW0` et `%QW1`.
