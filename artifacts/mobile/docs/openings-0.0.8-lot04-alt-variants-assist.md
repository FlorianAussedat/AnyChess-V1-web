# Lot 04 — Variantes alternatives & assistance pédagogique unifiée (0.0.8)

Branche : `cursor/openings-alt-variants-assist-01-c3c4`  
Base : `major-update/0.0.8` (après merge #189 / lot 03, tip `a828a0c`)  
PR brouillon · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 05 **non démarré**.

## 0. Intégration lot 03

- HEAD validé : `5bcd029` sur #189
- Fusionné dans `major-update/0.0.8` → `a828a0c`
- Activation ligne SoT + pool vide si non migré conservés

## 1. Audit de l’existant (résumé)

| Zone | Constat avant lot 04 | Extension |
|------|----------------------|-----------|
| Play review/study | `repertoireFromSans` → livre linéaire | `buildScopedExerciseRepertoire` = PGN complet + fichiers sœurs même camp |
| `OpeningOpponent` | `includesMove` / `outOfTheory` | Bifurcation → `AlternateVariantSwitch`, pas d’erreur |
| `OpeningMoveProvider` | sticky path aléatoire | `setPreferredPath` + rebind après bifurcation |
| Réciter | `branchTail` strict | `setAlternateScope` + `tryAcceptAlternate` |
| Assistance | hint / reveal-move / reveal-line | L1 pièce, L2 précis, L3 révélation ; labels unifiés |
| Stats | `attemptId` + pathId | `BifurcationAttribution` : un attemptId, crédit = ligne parcourue |

## 2. Règles d’acceptation des variantes alternatives

1. Coup légal normalisé (UCI / chess.js), jamais comparaison SAN affichée seule.
2. Position = `positionKey` (placement + trait + roques + EP).
3. Le coup doit figurer dans l’index `AlternateMoveIndex` (mêmes PGN / fichiers / dossiers du camp).
4. Stockfish **ne décide jamais** de l’appartenance au répertoire.
5. Même nom ECO / famille ≠ acceptation.
6. Une seule continuation → poursuite auto ; plusieurs → priorité path / fichier / dossier / activée / préfixe commun.
7. Coup hors répertoire → traitement d’erreur existant (+ Stockfish possible).
8. Jamais d’écriture / modification automatique de PGN.

### Lot 03 (activation)

- Tirage initial = périmètre révision activé uniquement.
- Bifurcation vers ligne **activée** → poursuite normale, pas d’erreur.
- Bifurcation vers ligne **désactivée** → pas d’erreur ; bannière « hors programme » ; poursuite apprentissage ; **pas** de crédit révision de la ligne de départ ; pas d’activation auto.

## 3. Règles d’attribution des statistiques / SRS

| Événement | Erreur ? | attemptId | Crédit SRS / mastery |
|-----------|----------|-----------|----------------------|
| Bifurcation valide | Non | Conservé | Ligne **effectivement** terminée uniquement |
| Ligne de départ abandonnée | — | — | `withholdStartedPathCredit` |
| Hors programme | Non | Conservé | Pas de `commitOpeningReviewAttempt` succès |
| Aides L1–L3 | Compteurs inchangés (pas reset) | Conservé | Qualifiés via compteurs existants |
| Reveal ligne / cours | Catégories existantes | Conservé | Idem |

Une tentative logique = un `attemptId` (y compris après parking « Voir le cours »).

## 4. Matrice Jouer / Réciter / révision / apprentissage

| | Jouer | Réciter |
|--|-------|---------|
| L1 Indice | Pièce (pas de flèche destination) | Phrase pièce (board aveugle) |
| L2 Précis | Pièce + case + flèche | Texte pièce + case ; échiquier à la demande |
| L3 Révéler | SAN + commentaire PGN + flèche | SAN + commentaire ; apply move |
| Ligne complète | Action distincte | Action distincte, board non imposé |
| Bifurcation | Bannière soft, label variante | Feedback soft, rebind `branchTail` |

## 5. Tests & perf

```text
typecheck OK
alternateContinuationsLot04.test.ts OK (15)
assistanceAndNav / continueLine / lot03 activation / parkedResume / trainingPathsPerfBench OK
```

Perf : index construit une fois au chargement de l’exercice (chemins déjà cachés via `cachedTrainingPathsForPgn`) — pas de reparse PGN à chaque coup. Bench 1k–5k lignes inchangé (cache warm).

## 6. Captures / mock

- Spec produit : `docs/openings-lot04-alt-variants-assist.png`
- Recette Pixel : **différée → lot 13** (pas déclarée ici)

## 7. Passation Codex

Réutiliser composants existants (`OpeningExerciseEndActions`, `ExpectedMoveAssistBlock`, bannière texte soft). Pas de refonte Éclipse globale dans ce lot.
