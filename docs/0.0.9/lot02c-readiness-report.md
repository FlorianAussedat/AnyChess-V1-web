# 02C · décision après la cinquième passe de #233

Base de départ vérifiée sur GitHub avant écriture : `2a72153b3bd3f7ee6594008bd8a7d742b5af8522`, branche `cursor/library-product-02c-252d`. PR brouillon. Aucun changement de schéma incompatible, de version distribuée, de Supabase ou de politique d’activation. SHA final consigné sur la PR.

**Décision — B · ENCORE BLOQUÉ AVANT APK DE RECETTE.** Les fondations critiques (coordination, mutations ciblées, diagnostic de démarrage, préparation Android) sont implémentées et testées sous Node. Il manque encore le branchement natif des écrans, le package isolé Expo, la démonstration physique Android et le verrouillage exhaustif de tous les écrivains score/préférences sur le chemin distribué. L’activation sur installations existantes reste refusée.

## Maturité (passe 5)

| Fonctionnalité | Implémentée | Testée Node | Testée Storage Lab | Raccordée services produit | Raccordée écrans | Testée Android physique | Suspendue | Restant | Bloquante avant APK recette | Bloquante avant activation |
|---|---|---|---|---|---|---|---|---|---|---|
| Coordination exclusive multi-moteurs | Oui | Oui | Non (Lab inchangé) | Partiel (fabrique + boot) | Non | Non | Activation | Couverture score/prefs distribués | Oui | Oui |
| Diagnostic démarrage FR/EN | Oui | Oui | Non | `runStorageMigrations` | Message existant | Non | Reprise auto | Écran reprise workspace | Partiel | Oui |
| Mutations ciblées bibliothèque | Oui | Oui | Non | Store rehearsal | Non | Non | Client distribué | Injection UI | Oui | Oui |
| Archives migration immuables + sceaux | Oui | Oui | Non | Backup live projeté | Non | Non | — | Preuve native | Non | Oui |
| Fabrique `ProductStorageBundle` | Oui | Oui | Non | Services isolés | Non | Non | Singleton historique | Écrans | Oui | Oui |
| Comptes / invité / CloudSync isolé | Oui (passe 4) | Oui | Non | Branche isolée | Non | Non | Sync SQLite | Caches natifs | Oui | Oui |
| Restauration multi-documents | Oui (passe 4) | Oui | Non | Services | Non | Non | UI produit | Reprise boot explicite UI | Oui | Oui |
| Préparation recette Android isolée | Checklist + constantes | Oui | Lab distinct | Non | Non | Non | Flag false | Package Expo / APK | Oui | n/a |
| Imports lot 03 | Non | — | — | — | — | — | Oui | Lot 03 | Non | Maintenir suspension |
| Sync bibliothèque SQLite | Refus | Oui | Non | Garde | — | Non | Oui | Lot 06 | Non pour local | Oui cloud |

## Corrections de cette passe

1. `storageCoordination.ts` — hold exclusif, diagnostic durable, classification FR/EN.
2. `rehearsalEdits.ts` — mutations SQL ciblées ; plus de génération complète par édition ordinaire.
3. `publishedStore` / `libraryAccess` — consommateur `mutate`.
4. `publishedArchive.sealMutation` + backup live via projection SQL tout en préservant `archive.*`.
5. Boot : inspection barrière avant bascule legacy ; `StartupBlocked.diagnosis`.
6. `productStorageServices.ts` + `androidRehearsalPrep.ts`.
7. Docs : coordination, mutation-performance, android-rehearsal ; maturité ci-dessus.

## Garanties de conservation

- Aucune migration automatique, aucun reset, aucune purge de sources.
- Archives `archive.*` non réécrites par les éditions post-migration.
- Édition ordinaire : même `active_generation`.
- Restauration partielle : diagnostic récupérable, jamais état normal synchronisable.
- `ANDROID_PRODUCT_REHEARSAL=false` ; surfaces publiques d’activation documentées comme interdites.

## Résultats de tests (passe 5)

| Contrôle | Résultat |
|---|---|
| `npm run test:game-library-sqlite` | 114/114 (incl. recovery04, pass5MutationPerf, androidRehearsalPrep) |
| `storageCoordination.test.ts` | 2/2 |
| TypeScript | à consigner sur le SHA final |
| Metro Android / suite générale | à rejouer sur SHA final dans conditions identiques |
| Storage Lab | non modifié ; suite Lab hors périmètre de code |

## Performances comparatives (Node)

Voir [lot02c-mutation-performance.md](lot02c-mutation-performance.md). Création / renommage / déplacement bornés &lt; 2 s jusqu’à 5 000 parties sans nouvelle génération. Pas de conclusion Android.

## Échecs préexistants (suite générale, héritage passe 4)

Toujours hors périmètre de correction forcée sauf défaut 02C avéré :

- Cloud : `authReliability`, `conditionalRemote`, `largeRestore`, `syncResilience`, `pixelSignOut`, `storageQuota`, `authHost.integration` (EPERM environnement).
- Répertoires : `openingFolderTree`, `openingPr02Hardening`, `uniformReviewDraw`.
- UI / moteur : navigation copy, revision notes, `whitePerspective.engine`, `postGameGrade.engine`.

Aucun de ces fichiers n’a été « verdifié » par assouplissement d’assertions dans cette passe.

## Risques résiduels et blocages avant APK de recette (priorisés)

1. Package / data dir / DB / KV isolés non branchés dans Expo.
2. Écrans produit encore sur singleton AsyncStorage.
3. Score et préférences distribués pas tous gateés par `assertStorageWritable`.
4. Pas de reprise workspace UI au boot (diagnostic seulement).
5. Aucune preuve physique Android / SIGKILL appareil.

## Conditions avant clôture du lot 02C

Matrice native des consommateurs, arrêt physique aux frontières, relecture exhaustive des familles documentaires, maîtrise des coûts, décision sur les échecs restants, puis décision séparée d’activation.

## Verdict

**B — ENCORE BLOQUÉ AVANT APK DE RECETTE ANDROID ISOLÉE.**
