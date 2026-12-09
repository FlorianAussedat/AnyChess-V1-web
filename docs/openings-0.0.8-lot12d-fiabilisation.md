# Ouvertures 0.0.8 · Lot 12D — Fiabilisation indépendante

Passe d’audit sur la PR #199 (`cursor/lot12d-openings-unified-252d`), base `major-update/0.0.8`. Aucune fusion, aucun EAS, aucun changement de `versionCode`, aucune migration Supabase production.

## Anomalies détectées et corrigées

| # | Zone | Anomalie | Correction |
| --- | --- | --- | --- |
| A/B | `reconstruct.ts` | Les réussites parfaites multiligne avec preuves par coup étaient systématiquement reclassées en `incomplete` sur la projection partagée. | Suppression du remap ; conservation du skip sans événements et du `sessionSliceForLine`. Les perfects démontrés créditent désormais le SRS commun. |
| C | `mergeOpeningStatsBatches` | Un interrupted/abandoned plus récent pouvait écraser un completed plus ancien (ordre non commutatif). | Sélecteur unique `pickOpeningSessionCopy` / `pickOpeningEventCopy` partagé avec `deduplicateOpeningLedger` : rang de statut d’abord, puis horodatage, puis `stableJson`. |
| D1 | `reciteEndMenuUi` / `reciteLineUi` | Assertions obsolètes (absence totale de `ChessBoard`) alors que le Lot 04 autorise l’échiquier d’assistance. | Assertions sur le gating `assistBoardVisible` pendant la récitation. |
| D2 | `openingStatsLayoutUx` | Clés `statsMyRepertoire` / « Maîtrise actuelle » remplacées par la V2 connaissances / performances. | Assertions alignées sur `statsKnowledgeTitle` / `statsPerformancesTitle`. |
| D3 | `openingTreeCorrective` | Prefs Lot 07 incluent `readingMode` ; le test omettait le champ. | Attendu `readingMode: 'standard'`. |
| D4 | `openingsLearnRestructure` | Faux positif `folderName=` (prop React) ; `repertoireFromSans` remplacé par `resolveNextReviewPickLive`. | Assertions mises à jour. |
| D5 | `openingFolderSheetsLot02` + activation Lot 03 | Compteur syncable figé à 22 après Lot 11 (24 clés). | Attendu 24. |
| E1 | Apprentissage | Filtres comptaient des **fichiers PGN** « À découvrir » alors que la carte partitionne des **lignes pédagogiques** (hors activation). | Compteurs et filtres connaissance/activation en unités de chemins de formation (même partition exclusive). |
| E2 | Mes PGN | `linesShort` affichait `branchCount` (arêtes position→coup). | Affichage via `cachedTrainingPathsForPgn` ; sous-arbres idem. |
| E4 | Activation vs connaissances | Carte sans rappel de l’indépendance. | Libellé d’unités + hint `statsActivationVsKnowledge`. |
| E5/E6/E7 | Graphisme | Troncatures hub, cadrage arbre (padding 58, caméra sans alternatives), chrome communauté haut. | Plus de lignes sur tuiles ; padding 80 + voisins latéraux dans la caméra ; filtres/lead/search plus compacts. |

## Diagnostic des six suites précédemment en échec

| Suite | Cause | Décision |
| --- | --- | --- |
| `reciteEndMenuUi.test.ts` | Contrat obsolète vs assistance Lot 04 | Adapter assertions (comportement produit validé) |
| `reciteLineUi.test.ts` | Idem | Adapter assertions |
| `openingStatsLayoutUx.test.ts` | Renommage V2 des titres stats | Adapter assertions |
| `openingTreeCorrective.test.ts` | Champ `readingMode` Lot 07 | Adapter assertion (pas de régression) |
| `openingsLearnRestructure.test.ts` | Prop `folderName` + resolver Live | Adapter assertions |
| `openingFolderSheetsLot02.test.ts` | 24 syncable keys Lot 11 | Adapter assertion |

Aucune suite n’a été ignorée, désactivée ou affaiblie artificiellement.

## Consolidation pédagogique (B)

Scénarios multiligne Jouer/Réciter → projection `review` commune :

| Cas | Avant | Après |
| --- | --- | --- |
| Multiligne avec plies parfaits par ligne | `incomplete`, indep=0, score −14, échéance +1j | `perfect`, indep++, score +30, échelle SRS |
| Multiligne sans événements de ligne | Skip (pas de crédit) | Inchangé |
| Interruption sans coups | `empty` | Inchangé |
| Interruption avec coups corrects | `incomplete` (re-surface, pas de succès) | Inchangé — pas d’invention de crédit |
| Reveal / assist | Outcomes dédiés | Inchangé |

Pertes de crédit justifiées : uniquement les sessions sans preuve de complétude par ligne. Les perfects démontrés ne sont plus pénalisés.

## Performance (calcul pur Node, historique inclus dans le scénario de volume)

| Volume | Projection + 2 plans |
| --- | --- |
| 1 000 lignes | ~18 ms |
| 5 000 lignes | ~40 ms |

Hors lecture stockage / reconstruction d’index UI / rendu.

## Résultats de tests (cette passe)

| Vérification | Résultat |
| --- | --- |
| Typecheck mobile | Réussi |
| `test:openings-lot12d` | 10/10 |
| Six suites précédemment en échec | 54/54 |
| PR05 validation (dont merge interrupted≠completed) | Réussi |
| Activation Lot 03, pédagogie, révision, training, communauté, backup, sync Lot 10, parties, i18n | 329/329 après correction syncable 24 |

## Risques résiduels

- Interruptions avec travail correct restent `incomplete` (pas de succès, due rapprochée) — volontaire faute de preuve de complétion.
- Journal disque peut conserver le même id sur plusieurs mois ; la projection lit la copie dédupliquée.
- Catalogue communauté / Lichess / Chess.com : dépendances réseau et Supabase hors migration prod.
- Recette Pixel native toujours requise (checklist ci-dessous).
- `applyTombstones: false` expose encore des copies non dédupliquées aux appelants qui ne doivent pas alimenter le SRS.

## Checklist Pixel (ajouts fiabilisation)

Voir aussi `openings-0.0.8-cumulative-android-recipe.md` § Lot 12D.

- [ ] Apprentissage : compteur « À découvrir » de la carte = chip filtre (mêmes unités ligne / même règle d’activation).
- [ ] Mes PGN : libellé « lignes » = chemins pédagogiques, pas le `branchCount` du détail « Branches ».
- [ ] Multiligne perfect avec plies : échéance / indep / historique cohérents entre Jouer et Réciter.
- [ ] Sync deux appareils : completed gagne face à un interrupted plus tardif.
- [ ] Arbre : alternatives latérales visibles après sélection ; safe areas FR/EN texte agrandi.
- [ ] Communauté : chrome filtres compact ; pas de 2ᵉ login si session valide.


## Complément — expected multiligne (`sessionSliceForLine`)

Une ligne de 10 coups avec seulement 2 plies présentés/réussis **ne reçoit plus** de crédit SRS parfait : `expectedUserMoves` n’est plus égalisé sur le seul `presented`. Les sessions multiligne équilibrées (somme des plies = expected session) et les lignes courtes corroborées restent créditées. Tests dans `openingsLot12d.test.ts` (partial 2/10, balanced, variant switch, early SRS). SHA `aa309e2`.
