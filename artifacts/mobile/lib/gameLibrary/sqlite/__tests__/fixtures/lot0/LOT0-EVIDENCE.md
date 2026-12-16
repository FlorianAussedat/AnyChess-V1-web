# Lot 0 — passe complémentaire 0A et 0B

La levée des réserves du deuxième contre-audit est dans [`LOT0-RESERVES.md`](LOT0-RESERVES.md).

Branche de consolidation : `cursor/sqlite-lot0-test-reliability-7282`.
Point de départ de cette passe : `5bd69577e32bff8fad33280a6a29d0c59fa61c52`.
Parent et HEAD de #234 : `b54566b69f0160d0c59d9df5a8a01b0a1a347427`.
Arbre propre au relevé, `git diff --check` sans résultat.
Les lots 1 et 2 ne sont pas commencés. Aucune APK, aucune compilation Android, aucune fusion, aucune activation SQLite, aucune intervention Pixel.

## Relevés avant modification

| Référence | SHA |
| --- | --- |
| HEAD candidat | `5bd69577e32bff8fad33280a6a29d0c59fa61c52` |
| Parent / #234 | `b54566b69f0160d0c59d9df5a8a01b0a1a347427` |
| `origin/cursor/sqlite-lot0-test-reliability-7282` | `5bd69577e32bff8fad33280a6a29d0c59fa61c52` |
| `origin/cursor/rehearsal-session-recovery-trace-7282` | `b54566b69f0160d0c59d9df5a8a01b0a1a347427` |

Node de cette exécution : `v22.24.0`. Le contre-audit avait utilisé Node 24.19.0.

## Reproduction avant la fabrique

Recovery, base #234 : 11/11. Le test `published restore entry point restores a mutated real .anychess file` réussit encore par le contrat antérieur, qui accepte l'échec et reconstruit le bundle.

Recovery, candidat #235 avant 0A : 10/11. Le même test échoue avec `sqlite_handle_expired` dans `ExpoOpeningsSqlDatabase.ts`.

Trace des handles sur le candidat, avant la fabrique (`logs/handle-trace-before-0a.log`) :

- handle injecté 1, utilisable, publié dans `memoryOverride`
- première réouverture : handle 1 fermé, handle 2 utilisable, override toujours le handle 1 fermé
- seconde réouverture : handle 2 fermé, handle 3 utilisable, override toujours le handle 1 fermé
- `getOpeningsSqliteDb()` lève `sqlite_handle_expired`
- génération `2`, intention vide, titre de génération 2 `Synth 0`, port produit absent
- le sélecteur observé est `memoryOverride`. Node n'est pas `ReactNative`, le chemin natif Expo n'est pas pris

## 0A

Le témoin `a closed Node override stays expired and is not the native open path` ferme le handle, conserve l'override, et exige `sqlite_handle_expired`.

Le parcours positif installe `followLabConnections` avant `restorePersonalBackup`. Chaque `reopen` du laboratoire publie le handle vivant dans l'override. Le test n'attrape pas l'échec, ne réinjecte pas après coup et ne reconstruit pas le bundle.

Après restauration, le test vérifie le port, `hasInjectedGameLibraryStore()`, le store injecté distinct du singleton historique, la route `sqlite_v1`, la génération 2, le titre restauré, l'absence de ce titre dans le store historique, le digest de bibliothèque et le digest métier. Un second processus, `scripts/lot0-cold-reopen.ts`, rouvre le même fichier sans l'override du parent et relit génération, intention, titre, nombre de parties et digest métier.

Recovery après 0A : 12/12. Le parcours produit réussit avec la fabrique installée avant exécution.

## 0B

Les contrôles négatifs appellent les mêmes assertions que les parcours positifs. Le script sort 0 seulement si chaque faute produit l'`AssertionError` attendue. Une erreur SQL étrangère fait échouer le contrôle.

Messages observés :

- rename : `field=display_name value=Lot0-Drift-Title expected=Lot0-Target-Title`
- progress : `phase=copying field=after_commit value=none initial=500`
- reattachment : `field=session_port value=absent`
- score : `field=score_digest` avec un compteur inchangé

La faute précommit injectée est `precommit_rollback`. Le produit la rapporte `unreadable`. Le curseur durable reste `500`. Une reprise ultérieure termine la génération 8.

La progression retenue est un `after_commit` de la même opération, confirmé par relecture du journal. `inside_batch` et `before_commit` ne comptent pas.

Les diagnostics sans port sont comptés pendant la copie et après réouverture : vingt demandes, une lecture sous-jacente, rejet, libération.

Le score garde un chemin par propriétaire. Après fermeture, la réouverture du même fichier rend les mêmes événements et le même digest.

Le watchdog est simulé : clair à 14 999 ms, expiré à 15 000 ms. Une répétition identique ne réarme pas. Un curseur vérifié réarme. Une promesse jamais terminée est bornée par `external_timeout`, distincte du délai du poller.

Le générateur refuse un HEAD inattendu. Les fixtures ont été régénérées depuis les arbres vc10 et vc11, statut Git vide. `PRAGMA integrity_check` vaut `ok` pour les six bases. vc11 a 497 lignes de génération 8 avant reprise. vc10 publiée et vc10 scellée sont séparées.

`tsconfig.json` exclut `types`. La liste applicative ne contient plus `artifacts/mobile/types/test-globals.d.ts` ni `artifacts/mobile/types/react-test-renderer.d.ts`. La liste des tests les contient.

## Conversions conservées

Ces conversions restent dans le montage Node. Elles ne changent pas une protection produit.

- `as unknown as ExpoOpeningsSqlDatabase` : le handle `node:sqlite` est présenté à l'ouvreur Expo mocké.
- `as never` sur `setOpeningsSqliteForTests` : le handle du laboratoire est un `ExpoOpeningsSqlDatabase.connect`, pas le type du singleton.
- `as never` sur l'édition inconnue : le test envoie un `kind` hors union pour exiger `unknown_edit`.
- `as unknown as { rehearsal?: RecoveryPort }` dans le test de mutation : le store publié expose le port par un champ privé.

## Commandes

```bash
cd artifacts/mobile
pnpm typecheck
pnpm test:lot0-negative-controls
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test lib/gameLibrary/sqlite/__tests__/*.test.ts
```

## Résultats

`pnpm typecheck` : code 0.

Suite SQLite, deux passages indépendants : 207 tests, 207 réussis, 0 échec, 0 ignoré.

Recovery candidat après 0A : 12/12.

Les quatre rouges antérieurs restent rouges :

- `authReliability.test.ts` : 25/27. `false !== true` après abandon. `signed_out` au lieu de `synced` après synchronisation manuelle.
- `openingRevisionPlanNote.test.ts` : 3/4. `/strategyDescIntelligent/` absent de `review.tsx`.
- `openingPr02Hardening.test.ts` : 12/13. pool `0 !== 2`.

Journaux : `logs/`.

## Limites

- Le chemin natif Expo SQLite, Hermes, SAF et l'état actuel du Pixel ne sont pas exercés.
- Le boot Node injecte encore `openDb` et `reopen`, parce que le chargeur Node n'ouvre pas Expo SQLite.
- Le poller du boot fournit encore le port au diagnostic. Le comptage sans port est fait avant le boot, pendant la copie et après réouverture.
- Le store historique, sur ce shim Node, lève `read_failed`. Le titre restauré n'y est pas lu.
- La certification du cycle de vie natif reste au lot 3. La frontière de finalisation reste au lot 2.
- Point de contrôle A : le lot 0 attend un contre-audit indépendant avant toute modification des transactions.
