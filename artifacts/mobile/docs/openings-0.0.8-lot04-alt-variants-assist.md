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
3. Le coup doit figurer dans l’index `AlternateMoveIndex` (**tout le répertoire du même camp**, tous dossiers/fichiers).
4. Stockfish **ne décide jamais** de l’appartenance au répertoire.
5. Même nom ECO / famille ≠ acceptation.
6. Une seule continuation → poursuite auto ; plusieurs → priorité path / fichier / dossier / **éligible Lot 03** / préfixe commun.
7. Coup hors répertoire → traitement d’erreur existant (+ Stockfish possible).
8. Sortie du périmètre ciblé (autre dossier/fichier) → signalée, **pas** d’erreur.
9. Jamais d’écriture / modification automatique de PGN.
10. Identité composite **`fileId:pathId`** partout (dédup, sélection, historique, SRS, navigation).

### Lot 03 (activation + portes)

- Éligibilité = activation individuelle ∧ portes dossier/fichier (`effectiveReviewEligibility`).
- Tirage initial = périmètre révision éligible uniquement.
- Bifurcation vers ligne **éligible** → poursuite normale, pas d’erreur.
- Bifurcation vers ligne **désactivée / hors portes** → pas d’erreur ; bannière « hors programme » ; **bascule réelle en apprentissage** (contexte + stats + SRS) ; pas d’activation auto.
- Réponses adverses auto : jamais de rebind silencieux vers une ligne hors programme.

## 3. Règles d’attribution des statistiques / SRS

| Événement | Erreur ? | attemptId | Crédit SRS / mastery |
|-----------|----------|-----------|----------------------|
| Bifurcation valide (préfixe commun) | Non | Conservé | Ligne active terminée (`creditMode=full`) |
| Transposition / join partiel | Non | Conservé | `partial-from-join` — plies réellement joués seulement |
| Ligne de départ abandonnée | — | — | `withholdStartedPathCredit` |
| Hors programme | Non | Conservé | `withheld` — pas de succès révision / SRS |
| Aides L1–L3 | Compteurs inchangés (pas reset) | Conservé | Qualifiés via compteurs existants |
| Reveal ligne / cours | Catégories existantes | Conservé | Idem |

Ledger `BifurcationAttribution` **persisté** sur la session stats (`session.bifurcation`), pas seulement en ref volatile.  
Une tentative logique = un `attemptId` (y compris après parking « Voir le cours »).  
Réciter : identité complète (`fileId`/`folderId`/`pathId`/camp/nom/activation) rafraîchie **avant** bilan et écriture stats, y compris bifurcation sur dernier coup.

## 4. Matrice Jouer / Réciter / révision / apprentissage

| | Jouer | Réciter |
|--|-------|---------|
| L1 Indice | Pièce (pas de flèche destination) | Phrase pièce |
| L2 Précis | Nom pièce + case + flèche (**pas** le SAN) | Idem ; échiquier + flèche **à la demande** |
| L3 Révéler | SAN + commentaire PGN + flèche (board inchangé) | SAN + commentaire ; classé `revealed` (pas succès autonome) |
| Ligne complète | Action distincte | Action distincte |
| Bifurcation | Bannière soft, label variante | Feedback soft + identité complète |
| Transposition | Sticky FEN ; historique SAN joué conservé | Rebind sur hit ; pas de fallback silencieux |

## 5. Tests & perf

```text
typecheck OK
alternateContinuationsLot04.test.ts
alternateContinuationsReliabilityLot04.test.ts
alternateReciteLot04.test.ts
alternateIndexPerfBenchLot04.test.ts (1k / 5k)
assistanceAndNav / continueLine / lot03 activation / parkedResume / trainingPathsPerfBench
```

Perf : index par fichier + invalidation lot 01 ; `buildScopedExerciseRepertoire` réutilise le cache à la ligne suivante. Bench dédié : `artifacts/mobile/docs/openings-0.0.8-lot04-alternate-index-perf-bench.json`.

## 5bis. Passe de fiabilisation (#190)

Corrections : identité Réciter post-bifurcation ; recherche même camp repertoire-wide ; clés composites ; crédit SRS valide ; éligibilité Lot 03 + bascule apprentissage ; transposition Play sans fallback silencieux ; L2 sans SAN ; bench index ; tests e2e moteurs.

## 6. Captures / mock

- Spec produit : `docs/openings-lot04-alt-variants-assist.png`
- Recette Pixel : **différée → lot 13** (pas déclarée ici)

## 7. Passation Codex

Réutiliser composants existants (`OpeningExerciseEndActions`, `ExpectedMoveAssistBlock`, bannière texte soft). Pas de refonte Éclipse globale dans ce lot.
