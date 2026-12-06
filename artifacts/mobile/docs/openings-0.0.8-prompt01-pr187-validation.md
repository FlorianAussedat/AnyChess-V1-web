# Rapport final de validation — PR #187 (Prompt 01)

**Date :** 2026-12-06  
**Branche :** `cursor/openings-audit-perf-01-c3c4`  
**HEAD :** `90840540b65cdd894872ae5e45a5a72c59f083e6`  
**Base :** `major-update/0.0.8` @ `0c14c61` (Preview vc21 / #185)  
**Lot 02 :** non démarré

Légende des statuts par critère :

| Statut | Signification |
|--------|----------------|
| **Déjà fonctionnel** | Présent sur la base vc21 / #185 avant ce lot |
| **Corrigé** | Écart constaté puis corrigé dans #186 cherry-pick et/ou commits Prompt 01 |
| **Testé auto** | Couvert par typecheck / tests unitaires ou contrats source |
| **Reste Pixel** | Comportement UI/natif non prouvable sans appareil Android |

---

## Verdict

**PR #187 est techniquement prête pour revue produit.**  
Aucun **bloquant code** détecté sur le périmètre Prompt 01.

**Bloquants process avant claim APK Preview :**

1. Validation humaine / Pixel 8 Pro des critères marqués « Reste Pixel » (recette native **non déclarée** ici).
2. Décision sur #186 (cette PR l’inclut déjà) pour éviter un double merge.
3. Pas de bump `versionCode` / EAS tant que le lot n’est pas validé explicitement (prompt 13).

---

## Contrôle exhaustif des critères demandés

### 1. « Lire la suite » / « Réduire » (commentaires courts inclus)

| | |
|--|--|
| **État** | **Corrigé** (#186) + logique courte déjà correcte |
| **Preuve code** | `ExpectedMoveAssistBlock.AssistComment` : sonde de hauteur → `needsToggle` seulement si `h > 3×19+1` ; sinon **aucun** bouton ; si long : `maxHeight` + `overflow:hidden`, expansion retire le clamp |
| **Court** | Commentaire ≤ ~3 lignes → pas de toggle (comportement attendu, pas un bug) |
| **Long** | Toggle `openings.commentExpand` / `commentCollapse` (`Lire la suite` / `Réduire`) |
| **Testé auto** | Contrat source `vc21RecipeFixes` (clamp / labels) — **pas** de test layout RN mesurant hauteurs Pixel |
| **Reste Pixel** | Oui — vérifier qu’un long commentaire change bien la hauteur visible ; qu’un court n’affiche pas le bouton |

### 2. Navigation échiquier en cliquant chaque coup de la ligne révélée

| | |
|--|--|
| **État** | **Corrigé** (#186) en mode **Jouer** ; **partiel** en **Réciter** |
| **Preuve code** | `reveal-line` + `lineSans` + `onSeekPly` → `GameReaderMoveList` ; Play : `lineSeekPly` → `presentationFen` / `presentationBoard` / dernier coup |
| **Réciter** | Seek met à jour la liste ; l’échiquier reste **aveugle** par contrat (`boardVisible: false` dans les actions) — pas de wiring `presentationFen` dans `continue.tsx` |
| **Testé auto** | Contrats `vc21RecipeFixes` (`GameReaderMoveList` / `onSeekPly` / `expectedPly`) ; pas de test d’intégration RN du seek board |
| **Reste Pixel** | Oui — Play : chaque coup oriente l’échiquier ; Réciter : liste cliquable sans révéler le board |

### 3. Cohérence position / coup attendu / flèche / commentaire PGN après erreur

| | |
|--|--|
| **État** | **Corrigé** (#186) |
| **Preuve code** | `showExpectedMove` : `assistBoardFen` = undo de `player-deviation` ; flèche `assistArrow` reveal-move ; commentaire via `resolvedCommentOnReviewedLinePly` ; `continueVsEngine` efface l’override (déviation réelle pour SF) ; en seek reveal-line, flèche attendue seulement au ply d’erreur |
| **Testé auto** | Contrats `vc21RecipeFixes` + `openingTrainingTheory` / `assistanceAndNav` (révélation) |
| **Reste Pixel** | Oui — scénario erreur → révéler coup → flèche sur case d’origine théorie + commentaire du coup attendu ; puis SF depuis la mauvaise case |

### 4. Horloge uniquement côté utilisateur (Partie classique vs Stockfish)

| | |
|--|--|
| **État** | **Corrigé** (#186) |
| **Preuve code** | `ClassicGameScreen` : une seule `PlayerClockBadge` humaine ; SF sans horloge ; `afterHumanMovePause` / `pause` pendant pensée SF / `resumeHuman` |
| **Testé auto** | `humanOnlyClock.test.ts`, `clockEngine`, contrat `vc21RecipeFixes` |
| **Reste Pixel** | Oui — Blancs et Noirs : temps humain figé pendant réflexion SF |

### 5. Absence de chevauchement barres système Android

| | |
|--|--|
| **État** | **Corrigé** (#186 + follow-up #187) |
| **Preuve code** | `useAppSafeInsets` : `top = max(inset, StatusBar.currentHeight)`, `bottom = max(inset, 16)` Android ; écrans openings + `OpeningTreeNodeSheet` branchés |
| **Testé auto** | Contrats insets / tree sheet |
| **Reste Pixel** | Oui — edge-to-edge Pixel 8 Pro (encoche + nav gesture) |

### 6. Fonds blancs / gris non Éclipse (hérités, modales, loading, transitions)

| | |
|--|--|
| **État** | **Déjà fonctionnel** (stack #185) + **corrigé** tree modals (#187) |
| **Preuve code** | Palette dark-only (`useColors` ignore schéma système) ; `openings/_layout` `contentStyle: colors.background` ; modales openings `transparent` + `colors.card` ; tree fullscreen/détails `transparent` |
| **Hors module** | Modales héritées hors openings (ex. `AnalysisOverlay`, overlays review) hors périmètre strict ouvertures — risque résiduel si navigation mid-exercice vers analyseur |
| **Testé auto** | Contrats layout / tree transparent |
| **Reste Pixel** | Oui — transitions stack, loading hub/play, theme système clair, aller-retour analyseur |

### 7. Performances mesurables avant/après (≥ 1 000 lignes)

| | |
|--|--|
| **État** | **Corrigé** (cache #186 + hot paths + index O(lines) #187) |
| **Mesures Node** (Xeon VM, `openings-0.0.8-prompt01-perf-bench.json`) | |

| Lignes distinctes | Cold parse | Warm cache | Rebuild |
|-------------------|------------|------------|---------|
| 200 | ~71 ms | ~0 ms | ~55 ms |
| **1000** | **~257 ms** | **~0 ms** | **~249 ms** |
| **5000** | **~1278 ms** | **~0 ms** | **~1278 ms** |

| | |
|--|--|
| **Interprétation** | Avant = rebuild systématique ; après = warm ≪ 1 ms (navigation hub→révision/stats/learn) |
| **Testé auto** | `trainingPathsPerfBench`, `trainingPathsCache`, `openingsHubLoadPerf` |
| **Reste Pixel** | Oui — cibles produit hub &lt;1 s / nav &lt;300 ms / ligne suivante &lt;500 ms **non mesurées sur device** |

### 8. Non-régression : stats, reprise exercices, lecteur PGN, sélection intelligente

| Domaine | État | Testé auto (lot validation 2026-12-06) |
|---------|------|----------------------------------------|
| Stats dashboard / pédagogie | Préservé + index plus rapide | `openingStatsPr05`, `openingStatsDashboardPr07`, `statsContractConsistency` |
| Reprise parked / pas double tentative | Déjà #185 | `parkedResume` |
| Lecteur PGN / seek cours | Déjà #185 | `gameReader`, `seekStudyPosition` |
| Sélection intelligente + family-balanced | Préservé | `openingRevisionPr06`, `balancedTraining`, `assistanceAndNav`, `uniformReviewDraw` |
| Assistance / théorie | Préservé | `openingTrainingTheory`, `assistanceAndNav` |

**Suite agrégée :** **218** tests ciblés pass / **0** fail · `npm run typecheck` OK.

---

## Autres critères Prompt 01 (rappel)

| Critère | Statut |
|---------|--------|
| Terminologie répertoire FR/EN | Corrigé #186 · testé auto · reste Pixel |
| SQLite / PGN / ids / historique / hors-ligne préservés | Déjà fonctionnel · pas de migration schema dans #187 |
| Pas de versionCode / EAS / merge | Respecté |
| Inventaire post-vc21 (#185/#186) | Documenté dans audit report |

---

## Points non bloquants (limites connues)

1. **Réciter + ligne révélée** : coups cliquables sur la notation, pas de seek échiquier (mode aveugle). À confirmer produit si le board est révélé manuellement.
2. **Perf** = bench unitaire Node, pas UI Pixel.
3. **Commentaire court/long** : logique prouvée en code ; rendu hauteur = Pixel.
4. **#186 ouverte** : doublon potentiel si merge indépendant.

---

## Checklist avant fusion + prochaine APK

- [ ] Revue produit de ce rapport  
- [ ] Recette Pixel 8 Pro (`docs/openings-0.0.8-prompt01-pixel-checklist.md`)  
- [ ] Fermer ou abandonner #186 pour éviter double intégration  
- [ ] Merge #187 → `major-update/0.0.8` **seulement après validation explicite**  
- [ ] APK Preview via **prompt 13** (incrément `versionCode`, jamais ici)

**Lot 02 non commencé.**
