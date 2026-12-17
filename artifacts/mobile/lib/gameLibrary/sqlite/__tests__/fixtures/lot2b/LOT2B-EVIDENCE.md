# Lot 2B — Reprise après redémarrage

Branche : `cursor/sqlite-lot1-atomicity-7282`.
PR : #236.
SHA de départ : `3857c8157c5deea6b1425a5b71aeb98dd46fcd6f`.
Commit de reproduction, avant modification produit : `b4bef38f4270ef35b7b8df30ed953ce5bfaaa492`.
SHA de la correction : `6d1fc9a385f3838fce10ebf6327a0284fe3a0eba`.
SHA de livraison : HEAD de cette branche après le commit qui ajoute ce rapport. Ce HEAD est reporté dans le corps de la PR.

Les corrections de continuité du lot 2 restent en place.
Aucune fusion, aucune APK, aucune activation SQLite, aucune intervention Pixel.

Les deux défauts corrigés sont ceux qui empêchaient la reprise après un redémarrage complet, avant toute qualification Android.

## 1. Reproduction avant correction

Journal : [`logs/reproduce-before.log`](logs/reproduce-before.log).
Script : [`scripts/lot2b-reproduce.mjs`](../../../../../../scripts/lot2b-reproduce.mjs).

Sur `3857c815`, après une coupure au curseur 8/9 et une réouverture de la base :
- `ensureProductRehearsalSession()` lève `import_pending`.
- Aucune clé `import.payload.*` n'est écrite.
- La reprise sans les parties d'origine ne termine pas le journal.

## 2. Corrections

Le journal d'import écrit aussi `import.payload.<generation>.<digest>` avec les parties de l'intention, dans la même transaction.
`resumeInterruptedImport()` lit ce payload et reprend le même digest. Un payload absent lève `import_payload_missing`. Le journal et l'admission fermée restent.

`ensureProductRehearsalSession()` ne lève plus `import_pending` à l'ouverture du bundle.
Elle retourne `attached: false`, `skippedReason: import_pending`, le digest, le curseur et le total.
Le port de récupération reste disponible. L'admission consommateur reste fermée.
Après reprise ou abandon, une nouvelle session peut s'attacher.

L'abandon conserve le payload et l'intention. Les lignes déjà importées restent.

## 3. Preuves après correction

Journal : [`logs/reproduce-after.log`](logs/reproduce-after.log).
La session retourne `import_pending` sans lever d'erreur. Le payload est présent. Le journal reste au curseur 8 tant que la reprise n'est pas appelée.

Tests : [`lot2bRegression.test.ts`](../../lot2bRegression.test.ts), [`logs/lot2b-tests.log`](logs/lot2b-tests.log), 3/3.

| Preuve | Résultat |
| --- | --- |
| Redémarrage | Session non attachée, `import_pending`, digest et curseur 8. Store consommateur refusé. |
| Reprise depuis le payload | 9 parties, journal clos, session attachée ensuite. |
| Abandon après redémarrage | Préfixe 8 conservé. Intention et payload conservés. Session attachée ensuite. |
| Payload absent | `import_payload_missing`. Curseur 8. Admission fermée. |

## 4. Non-régression

- Typecheck : code 0. [`logs/typecheck.log`](logs/typecheck.log).
- Suite SQLite, passe 1 : 240/240. [`logs/sqlite-pass-1.log`](logs/sqlite-pass-1.log).
- Suite SQLite, passe 2 : 240/240. [`logs/sqlite-pass-2.log`](logs/sqlite-pass-2.log).
- Les 237 tests précédents restent dans cette suite.
- Contrôles négatifs du lot 0, deux passes : code 0. [`logs/negative-pass-1.log`](logs/negative-pass-1.log), [`logs/negative-pass-2.log`](logs/negative-pass-2.log).
- Rouges antérieurs inchangés : `authReliability` 25/27, `openingRevisionPlanNote` 3/4, `openingPr02Hardening` 12/13. [`logs/prior-reds.log`](logs/prior-reds.log).

## 5. Limites

- Le boot produit reste dans l'état bloqué tant que la session n'est pas attachée. La récupération utilise le port conservé et `resumeInterruptedImport()` ou `abandonInterruptedImport()`.
- La qualification Android n'est pas faite.
- Les tests Node utilisent l'enveloppe Expo au-dessus de `node:sqlite`.
