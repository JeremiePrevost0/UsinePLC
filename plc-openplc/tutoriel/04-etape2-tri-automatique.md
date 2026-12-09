# Chapitre 4 — Étape 2 : Détection des Défauts & Pilotage du Vérin de Tri

Pour l'instant, votre tapis transporte toutes les boîtes jusqu'au bac **`SORTIE OK`** tout à droite — y compris les **boîtes oranges défectueuses** ! Vous avez sans doute remarqué l'alerte rouge sous le dessin : *« X boîte(s) défectueuse(s) non triée(s) ! »*.

Nous allons maintenant automatiser le **poste de tri** au milieu du convoyeur !

---

## 1. Observer la mécanique du poste de tri

Au centre du tapis se trouvent deux équipements alignés verticalement :
1. **Les deux capteurs d'inspection** :
   - `SENS_INSPECT` (`%IX0.5`) : passe à `TRUE` dès qu'une boîte (bonne ou mauvaise) est présente devant le vérin.
   - `SENS_DEFECT` (`%IX0.6`) : passe à `TRUE` **uniquement si la boîte présente au poste de tri est défectueuse**.
2. **Le vérin pneumatique pousseur à rappel par ressort** :
   - Quand vous mettez `ACT_PUSHER` (`%QX0.1`) à `TRUE`, la tige sort vers le bas et pousse la boîte hors du tapis dans le **Bac de Rejet**.
   - Quand la tige atteint le bout de sa course, le capteur de fin de course `PUSHER_EXTENDED` (`%IX1.0`) passe à `TRUE`.
   - Quand vous remettez `ACT_PUSHER` (`%QX0.1`) à `FALSE`, un ressort interne ramène automatiquement la tige en position haute (`PUSHER_EXTENDED` repasse alors à `FALSE`).

---

## 2. Cahier des charges de la séquence d'éjection

Que se passerait-il si vous écriviez simplement `ACT_PUSHER := SENS_DEFECT;` ?
Essayez mentalement de dérouler le film :
- Dès que le vérin commence à pousser la boîte hors du faisceau laser, `SENS_DEFECT` retombe aussitôt à `FALSE` alors que la boîte n'est poussée qu'à moitié ! Le vérin rentrerait trop tôt et laisserait la boîte en travers du tapis !
- De plus, si le tapis continue d'avancer à pleine vitesse pendant la sortie du vérin, la boîte risque de glisser à droite du sabot pousseur ou une nouvelle boîte pourrait percuter le flanc de la tige sortie !

La **vraie séquence industrielle propre** se déroule donc en **3 phases** :

```text
  [Marche Normale]
         │
         │  Condition : LigneEnMarche ET SENS_INSPECT ET SENS_DEFECT
         ▼
  [Éjection en cours]  ──►  1. On met le tapis en PAUSE (MOTOR_CONV = FALSE)
         │                  2. On commande la sortie du vérin (ACT_PUSHER = TRUE)
         │                  3. On peut allumer LIGHT_YELLOW pour signaler le tri !
         │
         │  Condition : Le vérin a touché sa fin de course (PUSHER_EXTENDED = TRUE)
         ▼
  [Retour du vérin]    ──►  On coupe ACT_PUSHER (FALSE) pour que le ressort rentre la tige,
                            et dès que la tige n'est plus en bas, le tapis repart !
```

---

## 3. Comment coder une séquence propre en Structured Text ?

En automatisme, il existe deux façons très élégantes de coder ce cycle d'éjection :

### Approche 1 — Une variable mémoire booléenne `EjectionEnCours` (`BOOL`)
C'est exactement le même principe d'auto-maintien qu'au Chapitre 3 !
- **Qu'est-ce qui déclenche (`Set`) `EjectionEnCours` à `TRUE` ?**
  Le fait que la ligne soit en service, et qu'une boîte défectueuse soit détectée au poste de tri (`SENS_INSPECT AND SENS_DEFECT`).
- **Qu'est-ce qui termine (`Reset`) `EjectionEnCours` à `FALSE` ?**
  Le fait que le vérin ait atteint sa fin de course basse (`PUSHER_EXTENDED`), **OU** que la ligne ne soit plus en marche (arrêt opérateur / urgence) !

Regardez un **exemple analogue sur un ascenseur de palettes** qui monte jusqu'à un capteur haut puis redescend tout seul par gravité :

```iecst
(* Exemple analogue : cycle aller-retour d'un élévateur jusqu'à son capteur haut *)
IF (NOT SystemeEnService) THEN
    MonteeEnCours := FALSE;
ELSIF CapteurPalettePrete THEN
    MonteeEnCours := TRUE;          (* Démarre la montée et la mémorise *)
ELSIF CapteurFinCourseHaut THEN
    MonteeEnCours := FALSE;         (* Arrivé en haut -> relâche le vérin *)
END_IF;

VerinElevateur := MonteeEnCours;
```

### Approche 2 (Bonus encore plus robuste) — Attendre que la tige ait commencé à remonter avant de relancer le tapis !
Réfléchissez un instant à la commande de votre moteur `MOTOR_CONV` :
- À l'Étape 1, vous aviez écrit que le moteur tourne quand `LigneEnMarche` est vraie.
- Maintenant, pendant l'éjection, vous voulez **mettre le moteur en pause** pour que la boîte reste bien en face du vérin, et éviter qu'un colis suivant ne fonce dans la tige sortie !
- Donc le moteur doit tourner quand :
  `LigneEnMarche` est vraie, **ET PAS** `EjectionEnCours`, **ET PAS** `PUSHER_EXTENDED` !

*(Petite astuce supplémentaire : si vous voulez laisser encore 300 ms au ressort pour finir de remonter complètement sa tige avant que le tapis ne reparte, vous pouvez même utiliser un petit `TOF` — Timer Off-Delay — ou une étape d'état `INT` `EtapeTri` valant `0 = Repos`, `1 = Sortie vérin`, `2 = Attente retour de 300ms` avec un `TON` !)*

```iecst
(* Exemple analogue de machine à états avec un entier Etape (CASE ... OF) sur une poinçonneuse *)
CASE EtapePoincon OF
    0: (* Attente d'une pièce à marquer *)
        IF PieceDetectee THEN
            EtapePoincon := 10;
        END_IF;

    10: (* Descente du poinçon jusqu'au capteur bas *)
        IF FinCourseBas THEN
            EtapePoincon := 20;
        END_IF;

    20: (* Remontée pendant 400 ms avant de libérer le tapis *)
        (* Le timer TimerRemontee est appelé en dehors du CASE avec IN := (EtapePoincon = 20) *)
        IF TimerRemontee.Q THEN
            EtapePoincon := 0;
        END_IF;
END_CASE;
```

> **Conseil d'automaticien :** Si vous utilisez un timer `TON` avec un `CASE` ou un `IF`, appelez **toujours** l'instance `MonTimer(IN := ..., PT := ...);` **en dehors** des `IF`/`CASE` (pour qu'il soit mis à jour à chaque cycle de 20 ms, même quand sa condition `IN` retombe à `FALSE` !).

---

## 4. Banc d'essai dans l'usine virtuelle (`http://localhost:3000`)

Compilez, téléversez vers OpenPLC Runtime v4 et vérifiez ces **4 scénarios** :

1. **Passage d'une boîte conforme (bleue)** : Cliquez sur `+ Boîte Conforme` avec la ligne en marche &rarr; Elle traverse le poste de tri **sans arrêter le tapis ni déclencher le vérin** et tombe dans le bac `SORTIE OK`.
2. **Tri d'une boîte défectueuse (orange)** : Cliquez sur `+ Boîte Défectueuse` &rarr; Dès qu'elle coupe le poste de tri (`%IX0.5 = 1` et `%IX0.6 = 1`), le tapis marque une courte pause, le vérin sort jusqu'à allumer `%IX1.0`, pousse la boîte dans le **`BAC DE REJET`**, puis rentre et le tapis repart automatiquement !
3. **Rafale mixte** : Cochez *« Arrivée automatique quand le tapis tourne »*, réglez le taux de défauts sur `50%` et l'intervalle sur `2.0 s`. Laissez passer une dizaine de boîtes :
   - **0 défaut non trié** en sortie conforme !
   - **0 boîte conforme éjectée par erreur** dans le bac de rejet !
4. **Interruption en plein tri** : Appuyez sur **ARRÊT** ou **ARRÊT D'URGENCE** exactement au moment où le vérin est en train de sortir &rarr; Le vérin doit immédiatement rentrer (`%QX0.1 = 0`) et le moteur rester coupé !

Une fois le tri maîtrisé, passez au **Chapitre 5** : nous allons malmener votre usine avec des pannes mécaniques et électriques !
