# Chapitre 2 — Initiation au Langage Structured Text (IEC 61131-3)

Le **Structured Text (ST)** est le langage textuel de référence des automates industriels modernes. Sa syntaxe rappelle le Pascal ou le Python typé, mais pensée pour s'exécuter dans le **cycle de scrutation** de 20 ms vu au Chapitre 0.

Ce chapitre vous présente **toutes les briques syntaxiques** dont vous aurez besoin, illustrées sur des **exemples industriels analogues** (pompe de bassin, porte de garage, barrière de parking). Vous aurez ensuite toutes les cartes en main pour assembler vous-même le programme de notre usine !

---

## 1. Règles de base de la syntaxe ST

1. **Chaque instruction se termine obligatoirement par un point-virgule `;`**.
2. **Les commentaires** s'écrivent entre `(*` et `*)` :
   ```iecst
   (* Ceci est un commentaire en Structured Text *)
   ```
3. **Affectation `:=` vs Comparaison `=`** (piège n°1 des débutants !) :
   - Pour **donner une valeur** à une variable, on utilise **` := `** (deux-points suivi de égal).
   - Pour **tester une égalité** dans un `IF`, on utilise **` = `** (un seul égal), et **` <> `** pour « différent de ».
   - Les booléens valent `TRUE` ou `FALSE`.

```iecst
(* Exemple sur une pompe d'arrosage *)
PompeActive := TRUE;              (* Affectation : on met PompeActive à 1 *)
CompteurLitres := CompteurLitres + 1;

IF CompteurLitres = 100 THEN      (* Comparaison : égal à 100 ? *)
    PompeActive := FALSE;
END_IF;
```

---

## 2. Les opérateurs logiques (`AND`, `OR`, `NOT`)

En automatisme, beaucoup de sorties peuvent s'écrire directement sous forme d'équations booléennes claires et lisibles (exécutées à chaque cycle !) :

- `AND` : ET logique (les deux conditions doivent être vraies)
- `OR` : OU logique (au moins une condition vraie)
- `NOT` : NON logique (inverse `TRUE` et `FALSE`)
- Utilisez toujours des **parenthèses `(...)`** dès que vous mélangez `AND` et `OR` !

```iecst
(* Exemple : un ventilateur tourne si le mode Auto est actif ET qu'il fait chaud,
   mais uniquement s'il n'y a PAS de panne électrique *)
Ventilateur := (ModeAuto AND CapteurChaleur) AND (NOT PanneElectrique);
```

---

## 3. Les structures conditionnelles (`IF / ELSIF / ELSE / END_IF`)

```iecst
IF NiveauEauHaut THEN
    VanneRemplissage := FALSE;
    VoyantPlein := TRUE;
ELSIF BoutonRemplir THEN
    VanneRemplissage := TRUE;
    VoyantPlein := FALSE;
ELSE
    VoyantPlein := FALSE;
END_IF;
```

> **Attention à l'effet mémoire en PLC !**
> Dans un PLC, si vous mettez `Sortie := TRUE;` à l'intérieur d'un `IF`, cette variable **restera à `TRUE` aux cycles suivants** tant qu'aucune autre ligne ne la remet explicitement à `FALSE` ! Assurez-vous toujours de prévoir le cas qui éteint vos actionneurs.

---

## 4. Le patron fondamental : l'Auto-Maintien (*Latch / Set-Reset*)

Imaginez une **pompe de bassin** commandée par deux boutons poussoirs momentanés `BpMarche` et `BpArret` :
- Quand l'opérateur clique sur `BpMarche`, le signal vaut `TRUE` pendant une fraction de seconde, puis retombe à `FALSE` dès qu'il lâche le bouton !
- Si vous écriviez naïvement `Pompe := BpMarche;`, la pompe s'arrêterait dès que l'opérateur enlève son doigt du bouton !

Il faut donc créer une variable mémoire interne (ex. `MemoirePompe : BOOL`) qui **s'auto-maintient** :

```iecst
(* Patron d'auto-maintien à priorité Arrêt sur une pompe *)
MemoirePompe := (BpMarche OR MemoirePompe) AND (NOT BpArret) AND SecuriteOk;
```

Relisez bien cette ligne magique :
1. Au repos, `MemoirePompe` vaut `FALSE`.
2. L'opérateur appuie un bref instant sur `BpMarche` (`TRUE`) : `(TRUE OR FALSE)` devient `TRUE`. Si `BpArret` n'est pas appuyé (`NOT FALSE` = `TRUE`) et que `SecuriteOk` est `TRUE`, `MemoirePompe` passe à `TRUE` !
3. Au cycle suivant (20 ms plus tard), l'opérateur a lâché `BpMarche` (`FALSE`), mais comme `MemoirePompe` vaut maintenant `TRUE`, `(FALSE OR MemoirePompe)` **reste `TRUE`** ! La mémoire se maintient toute seule !
4. Dès que l'opérateur appuie sur `BpArret` (ou que `SecuriteOk` tombe à `FALSE`), le `AND` coupe immédiatement `MemoirePompe` à `FALSE`.

*(On peut bien sûr obtenir le même résultat avec un bloc `IF / ELSIF` en testant toujours les conditions d'arrêt/sécurité en priorité absolue !)*

---

## 5. Temporiser sans jamais bloquer : le bloc `TON` (*Timer On-Delay*)

Pour mesurer une durée dans un PLC (par exemple : *« la porte de garage met plus de 4 secondes à se fermer, donc elle est coincée ! »*), on déclare dans la table des variables une instance de bloc fonctionnel de type **`TON`** (sans adresse `Location`), par exemple `TimerPorte` de type `TON`.

À chaque cycle de scrutation, on **appelle** ce timer en lui passant :
- `IN` : la condition booléenne à surveiller (tant que `IN` reste à `TRUE`, le chronomètre avance ; dès que `IN` repasse à `FALSE`, le chronomètre retombe immédiatement à `0` !).
- `PT` (*Preset Time*) : la durée cible au format `T#3s` (3 secondes) ou `T#500ms` (500 millisecondes).

Et on lit sa sortie :
- `TimerPorte.Q` : passe à `TRUE` uniquement lorsque `IN` est resté continuellement vrai pendant toute la durée `PT` !

```iecst
(* Exemple analogue : détecter si une porte motorisée met trop de temps à atteindre sa fin de course *)
(* Dans la table des variables : TimerBlocagePorte de type TON *)

TimerBlocagePorte(
    IN := MoteurPorteActif AND (NOT CapteurPorteFermee),
    PT := T#4s
);

IF TimerBlocagePorte.Q THEN
    DefautPorteCoincee := TRUE;
END_IF;
```

Regardez l'élégance de ce code :
- Si la porte fonctionne bien, elle atteint `CapteurPorteFermee` en 1,5 seconde &rarr; `IN` repasse à `FALSE`, le timer se remet à zéro, `Q` ne s'active jamais.
- Si un objet bloque la porte, au bout de 4,0 secondes `TimerBlocagePorte.Q` passe à `TRUE` et mémorise le défaut `DefautPorteCoincee` !

---

## 6. Compter un événement une seule fois : Front Montant `R_TRIG` et Compteur `CTU`

Imaginez un capteur laser à l'entrée d'un parking : une voiture met **1 seconde** à traverser le faisceau.
Pendant cette seconde, l'automate exécute **50 cycles de 20 ms** où `CapteurVoiture = TRUE` !

> **Piège classique :** Si vous écrivez `NbVoitures := NbVoitures + 1;` dans un `IF CapteurVoiture THEN`, l'automate comptera **50 voitures** pour une seule voiture !

Il faut détecter uniquement **l'instant précis où le signal passe de `FALSE` à `TRUE`** : c'est ce qu'on appelle un **Front Montant** (*Rising Edge*).

### Option A — Avec le détecteur de front montant `R_TRIG`
Déclarez `FrontVoiture` de type **`R_TRIG`** dans la table des variables :

```iecst
(* FrontVoiture.Q ne vaut TRUE que pendant UN SEUL cycle de 20 ms à l'arrivée de la voiture ! *)
FrontVoiture(CLK := CapteurVoiture);

IF FrontVoiture.Q THEN
    NbVoitures := NbVoitures + 1;
END_IF;

IF BoutonRemiseAZero THEN
    NbVoitures := 0;
END_IF;
```

### Option B — Avec le compteur standard `CTU` (*Count Up*)
Le bloc **`CTU`** intègre déjà son propre détecteur de front montant sur son entrée `CU` ! Déclarez `CompteurParking` de type `CTU` :

```iecst
CompteurParking(
    CU := CapteurVoiture,      (* Incrémente de +1 uniquement sur front montant 0 -> 1 *)
    R  := BoutonRemiseAZero,   (* Remet le compteur à 0 quand R = TRUE *)
    PV := 1000                 (* Seuil optionnel *)
);

(* On copie la valeur courante CV (Current Value) vers notre registre d'affichage *)
AffichageParking := CompteurParking.CV;
```

---

Vous connaissez maintenant **100 % des outils du langage Structured Text** nécessaires pour piloter une ligne industrielle !
Rendez-vous au **Chapitre 3** pour votre premier défi pratique sur la mini-usine : démarrer et arrêter le convoyeur principal.
