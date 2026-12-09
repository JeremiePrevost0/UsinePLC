# Chapitre 6 — Étape 4 : Comptage de Production (`%QW0` / `%QW1`) & Recette Finale

Regardez la barre de statistiques juste sous le dessin de l'usine sur `http://localhost:3000` :
- **Sorties Conformes** affiche `Réel : X | PLC : 0` (`%QW0`)
- **Rejets Éjectés** affiche `Réel : Y | PLC : 0` (`%QW1`)

Dans cette dernière étape, votre automate va compter lui-même chaque boîte produite ou rejetée et transmettre ces nombres entiers (`INT`) à l'écran de supervision SCADA via les registres Modbus **`%QW0` (`CNT_GOOD`)** et **`%QW1` (`CNT_REJECT`)** !

---

## 1. Choisir le bon événement pour compter sans se tromper

Un compteur industriel n'est fiable que si l'événement qu'il écoute **prouve réellement** que la pièce est sortie ou a été éjectée !

Posez-vous la question pour chacun des deux compteurs :

### Compteur 1 — Boîtes Conformes (`CNT_GOOD` sur `%QW0`)
- Quel capteur de la ligne est traversé **uniquement** par les boîtes qui ont franchi le poste de tri sans être éjectées et qui arrivent au bout du convoyeur vers le bac `SORTIE OK` ?
- Regardez le schéma de la ligne : c'est le capteur de sortie **`SENS_EXIT` (`%IX0.7`)** !
- **Attention au piège du cycle de 20 ms** : Une boîte met environ `450 ms` à traverser le faisceau `SENS_EXIT`. Vous devez impérativement compter sur un **front montant** (`R_TRIG` ou bloc compteur `CTU`, revoyez la section 6 du Chapitre 2) pour n'ajouter `+1` qu'une seule fois par boîte !
- *(Question bonus de précision : que se passe-t-il si une panne de capteur force `SENS_EXIT` à `1` alors que le tapis est à l'arrêt ? Vous pouvez conditionner le comptage au fait que le tapis est bien en mouvement ou hors défaut !)*

### Compteur 2 — Boîtes Éjectées au Rejet (`CNT_REJECT` sur `%QW1`)
- Quel événement prouve qu'une boîte défectueuse vient réellement d'être poussée jusqu'au bout dans le bac de rejet (et non pas qu'une tentative d'éjection a échoué à cause d'un vérin bloqué à mi-course !) ?
- Comparez deux idées :
  - *Idée fragile* : compter dès que `SENS_DEFECT` s'allume &rarr; Si le vérin est bloqué en panne ou si un Arrêt d'Urgence survient avant l'éjection, votre compteur aurait compté un rejet qui n'a jamais eu lieu !
  - *Idée industrielle robuste* : compter sur le **front montant du capteur de fin de course `PUSHER_EXTENDED` (`%IX1.0`)** pendant un cycle d'éjection ! Car si la tige a touché `%IX1.0`, la boîte est physiquement tombée dans le bac de rejet !

---

## 2. Rappel de syntaxe sur un exemple analogue (Embouteillage)

Voici un exemple proche sur une machine d'embouteillage qui compte les bouteilles pleines et remet ses compteurs à zéro sur un appui long ou dédié :

```iecst
(* Variables internes déclarées dans la table sans Location :
   FrontBouteilleOk : R_TRIG
   MemoireNbOk      : INT
*)

FrontBouteilleOk(CLK := CelluleSortieBouteille AND TapisEnMouvement);

IF FrontBouteilleOk.Q THEN
    MemoireNbOk := MemoireNbOk + 1;
END_IF;

(* Envoi de la valeur entière vers le registre Modbus de sortie %QW *)
RegistreAfficheurOk := MemoireNbOk;
```

*(Vous pouvez utiliser au choix `R_TRIG` + une addition `+ 1`, ou directement deux blocs standards `CTU` dont vous recopiez la sortie `.CV` dans `CNT_GOOD` et `CNT_REJECT` !)*

> **Note sur la remise à zéro :** Réfléchissez si vous voulez que `BTN_RESET` remette uniquement les alarmes à zéro (pour ne pas perdre le compteur de production de la journée lors d'un simple bourrage — c'est l'usage industriel standard !), ou par exemple ne remettre les compteurs à zéro que si l'opérateur appuie sur `BTN_RESET` alors qu'aucun défaut n'est actif et que la ligne est à l'arrêt ! C'est un excellent petit détail métier à décider vous-même.

---

## 3. Cahier de Recette Finale de votre Mini-Usine

Une fois votre programme complet compilé et démarré dans OpenPLC Runtime v4, cliquez sur **`Réinitialiser l'Usine`** sur `http://localhost:3000` et validez les **8 points de recette industrielle** suivants :

| # | Test à effectuer | Résultat attendu |
| :---: | :--- | :--- |
| **1** | Usine sous tension à l'arrêt | `MOTOR_CONV = 0`, `ACT_PUSHER = 0`, seul le voyant **Orange** est allumé. |
| **2** | Clic court sur **MARCHE** | Le tapis démarre et se maintient en marche, le voyant **Vert** s'allume. |
| **3** | Laisser passer **5 boîtes conformes** | Les 5 boîtes tombent dans `SORTIE OK` et le compteur **`PLC : 5`** (`%QW0`) correspond exactement à **`Réel : 5`** ! |
| **4** | Envoyer **3 boîtes défectueuses** | Chacune est arrêtée devant le poste de tri, poussée dans le `BAC DE REJET`, le vérin rentre, le tapis repart, et **`PLC : 3`** (`%QW1`) correspond exactement à **`Réel : 3`** ! |
| **5** | Frapper l'**ARRÊT D'URGENCE** en marche | Coupure immédiate du moteur/vérin + voyant **Rouge** allumé. Réarmer l'urgence + cliquer sur `RESET` éteint le Rouge sans relancer le tapis tout seul. |
| **6** | Simuler une **Surchauffe Moteur** | Passage immédiat en sécurité (voyant **Rouge**). Impossible d'acquitter avec `RESET` tant que la surchauffe n'est pas réparée. |
| **7** | Simuler un **Bourrage Colis** | Le tapis patine sous la boîte coincée puis le PLC coupe le moteur en moins de 3 s et allume le voyant **Rouge**. |
| **8** | Simuler un **Blocage Vérin** sur boîte défectueuse | Le vérin bloque à mi-course ; en moins de 2 s, le PLC coupe la pression du vérin (`%QX0.1 = 0`), allume le voyant **Rouge** et **n'incrémente pas** `%QW1` à tort ! |

---

## Pour aller encore plus loin (Défis Bonus d'Automaticien)

Si vous avez validé les 8 points ci-dessus, félicitations : vous avez conçu de A à Z le programme complet d'un système automatisé industriel en **Structured Text** ! Voici trois défis supplémentaires si vous souhaitez perfectionner votre code :

1. **Économie d'énergie (Auto-Sleep)** : Si la ligne est en marche (`LigneEnMarche = TRUE`), mais qu'aucune boîte n'a coupé `SENS_ENTRY` depuis plus de **15 secondes**, mettez le moteur `MOTOR_CONV` en veille (tout en faisant clignoter le voyant Vert/Orange), et réveillez le tapis automatiquement dès qu'une nouvelle boîte est posée sur `SENS_ENTRY` ou qu'on appuie sur `START` !
2. **Détection de boîte fantôme / vol sur tapis** : Si une boîte coupe `SENS_ENTRY` (`%IX0.4`), elle doit obligatoirement atteindre `SENS_INSPECT` (`%IX0.5`) dans les **5 secondes** de marche tapis qui suivent. Si elle n'arrive jamais (colis tombé du tapis ou capteur `SENS_INSPECT` coupé à `0`), déclenchez une alarme !
3. **Arrêt de fin de lot automatique** : Arrêtez automatiquement la ligne en fin de lot dès que `CNT_GOOD` atteint un objectif de production de **20 boîtes conformes**, en faisant clignoter le voyant Vert pour prévenir l'opérateur que la palette est pleine !
