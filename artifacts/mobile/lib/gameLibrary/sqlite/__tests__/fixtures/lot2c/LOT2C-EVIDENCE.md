# Lot 2 — finalisation et restauration après abandon

Branche : `cursor/sqlite-lot1-atomicity-7282`.
PR : #236.
SHA de départ : `557dd239ba57805cef31891e18fea27b6ff11008`.
Commit de reproduction, avant modification produit : `cfa87c5849f5e11cd575c9ed0fa330dc7e581bc4`.
SHA de livraison : HEAD de cette branche après le commit qui ajoute ce rapport. Ce HEAD est reporté dans le corps de la PR.

Les corrections de reprise après redémarrage restent en place.
Aucune fusion, aucune APK, aucune activation SQLite.

Les deux points livrés ensemble sont la frontière de finalisation et la restauration suivante après abandon d'une cible non publiée.

## 1. Reproduction avant correction

Journal : [`logs/reproduce-before.log`](logs/reproduce-before.log).
Script : [`scripts/lot2c-reproduce.mjs`](../../../../../../scripts/lot2c-reproduce.mjs).

Sur `557dd239` :

- `before_finalize` est atteint alors que `restore_intent` est déjà vide et que `completed.<id>` est présent. La coupure nommée avant finalisation intervient après le commit.
- Un abandon après copie laisse 24 lignes et le journal `validating` de la génération 2. La restauration suivante lève `journal_conflict`.

## 2. Corrections

`before_finalize` est appelé après la réouverture et avant la transaction qui écrit `completed.<id>` et retire `restore_intent`. `after_finalize` reste après ce commit.
Une coupure à `before_finalize` conserve l'intention. La reprise termine ensuite le même commit.

L'abandon relit dans sa transaction l'intention, le propriétaire, l'époque, les générations, le verrou et le journal. Il écrit `restore.abandoned.<generation>.<operation>`. Il ne supprime ni les lignes ni le journal de la cible.
Un nouveau plan choisit la plus petite génération libre au-dessus de la génération active, et enregistre `targetGeneration`. Un plan ancien sans ce champ reste sur G+1.

## 3. Preuves après correction

Journal : [`logs/reproduce-after.log`](logs/reproduce-after.log).
L'oracle antérieur sort en code 1. `before_finalize` laisse l'intention et `completed` absent. La restauration suivante aboutit en génération 3. Le journal et les 24 lignes de la génération 2 restent.

Tests : [`lot2cRegression.test.ts`](../../lot2cRegression.test.ts), [`logs/lot2c-tests.log`](logs/lot2c-tests.log), 3/3.

| Preuve | Résultat |
| --- | --- |
| `before_finalize` | Intention conservée. `completed` absent. Génération 2 déjà publiée. |
| Reprise après cette coupure | Intention retirée. `completed` présent. Digest de la cible. |
| `after_finalize` | Intention retirée. `completed` présent. Récupération `idle`. |
| Abandon après copie | 24 lignes et journal de génération 2 conservés. Identité abandonnée écrite. |
| Deux restaurations suivantes | Générations 3 puis 4. Digests attendus. Génération 2 inchangée. |

Aucune assertion existante n'est devenue obsolète. La première restauration d'une bibliothèque sans cible abandonnée reste sur G+1.

## 4. Non-régression

- Typecheck : code 0. [`logs/typecheck.log`](logs/typecheck.log).
- Suite SQLite, passe 1 : 243/243. [`logs/sqlite-pass-1.log`](logs/sqlite-pass-1.log).
- Suite SQLite, passe 2 : 243/243. [`logs/sqlite-pass-2.log`](logs/sqlite-pass-2.log).
- Les 240 tests précédents restent dans cette suite.
- Contrôles négatifs du lot 0, deux passes : code 0. [`logs/negative-pass-1.log`](logs/negative-pass-1.log), [`logs/negative-pass-2.log`](logs/negative-pass-2.log).
- Rouges antérieurs inchangés : `authReliability` 25/27, `openingRevisionPlanNote` 3/4, `openingPr02Hardening` 12/13. [`logs/prior-reds.log`](logs/prior-reds.log).

## 5. Limites

- La qualification Android n'est pas faite.
- Les tests Node utilisent l'enveloppe Expo au-dessus de `node:sqlite`.
- La session native reste au lot 3.
