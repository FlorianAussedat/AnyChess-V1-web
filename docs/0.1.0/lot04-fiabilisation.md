# AnyChess 0.1.0 — Lot 04 : fiabilisation avant Preview vc3

Le rapport de fiabilisation du lot 04 est accepté. Ce document conserve les preuves de reproduction et de correction. Il n’autorise pas la validation finale du lot 04. Le cycle réel sur Pixel 8 Pro reste à démontrer.

La branche locale `cursor/lot04-audit-252d` n’était ni sur GitHub ni sur cette machine au moment de la préparation de la vc3. Les corrections ci-dessous ont été rétablies sur la PR #264 à partir des défauts reproduits. Les PR #262 et #264 restent ouvertes. Aucune fusion.

## Défaut 1 — la remise en place supprimait la base active trop tôt

Fichier : `artifacts/mobile/lib/sqlitePreview/sqliteCloudRestoreProtocol.ts`.

Reproduction, avant correction, journal `swapped`, originale dans `.cloud-pre-restore`, candidat déjà à la place active :

1. La remise en place appelait `removeFamily` sur la base active.
2. Le `rename` de l’originale vers le chemin actif échouait ensuite (`simulated-rename-failure`).
3. Résultat observé : chemin actif absent, originale encore présente seulement sous `.cloud-pre-restore`, journal conservé.

Une mort de processus après le déplacement de l’originale était récupérable tant que la remise en place allait au bout. L’ancien test « rolls back an interrupted restore » ne couvrait que l’exception rattrapée dans le même processus. Il ne laissait pas le journal en place.

Correction : la base active est d’abord déplacée de côté. L’originale n’est retirée de `.cloud-pre-restore` qu’après avoir repris le chemin actif et passé la validation. Si cette remise échoue, la copie écartée revient. Le journal n’est effacé que si le fichier actif existe de nouveau.

## Défaut 2 — une restauration échouée rouvrait une base de remplacement

Fichier : `artifacts/mobile/lib/sqlitePreview/sqliteCloudBackupSession.ts`.

Reproduction, avant correction :

1. Le candidat ne peut pas prendre la place active.
2. La remise de l’originale échoue.
3. Le `catch` de `restoreSqliteCloudBackup` appelait `reopen()` même si le chemin actif était vide.
4. La réouverture créait une base de remplacement, dossier `Dossier Reouvert`. L’originale, dossier `Dossier Original`, restait seulement dans `.cloud-pre-restore`. Le journal restait en place.

Correction : en cas d’échec, la session reprend d’abord le journal interrompu. Elle ne rouvre la base que si le fichier actif existe. Une nouvelle restauration reprend aussi un journal resté en place, au lieu de laisser une base de remplacement occuper le chemin actif.

## Tests permanents

Dans `artifacts/mobile/lib/sqlitePreview/__tests__/sqlitePreviewLot04CloudBackup.test.ts` :

- `restores the original database after a restore interrupted by process death`
- `keeps the original database when putting it back fails`
- `does not reopen a replacement database over a displaced original`

Le test historique de retour arrière dans le même processus est conservé. L’ordre de démarrage vérifie que la reprise cloud précède la reprise de sauvegarde locale, puis l’ouverture du compte.

## Hors lot, documenté sans élargir le chantier

- `pnpm typecheck` à la racine s’arrête sur `artifacts/api-server` : 12 erreurs `TS5097`, imports terminés par `.ts` sans `allowImportingTsExtensions`. Ces fichiers ne font pas partie du lot 04.
- `artifacts/mockup-sandbox` : 2 erreurs `TS2322` dans `src/components/ui/calendar.tsx` et `src/components/ui/spinner.tsx`, incompatibilité de `ref` React. Hors lot 04.
- `tsc -p tsconfig.json --noEmit` et `tsc -p tsconfig.tests.json --noEmit` dans `artifacts/mobile` réussissent.
- La suite SQLite Node de ce passage : 224 succès. Les 5 échecs déjà documentés auparavant, couverture du store privé, contrat structurel et trois délais de la file vc6, n’ont pas été reproduits. Le test de temporisation `Retry-After` a déjà été vu instable pendant une suite complète du lot 03 (1999 ms au lieu de 2000 ms), puis stable au passage isolé.
- `pnpm test` de ce passage : 3223 succès et 2 échecs hors lot, reproduits isolément. `openingStatsPr05Validation` échoue sur `r10.writeMs < 15_000`. `postGameGrade.engine` échoue à la reprise avec `engine-no-mate`. Ces tests ne sont pas modifiés ici.

## Non-régression lot 03

Les tests Lot 03 de confirmation, corrections, publication de profil, maintien de session, profil partagé et admission d’inscription ont été relancés sur cette branche. Le détail chiffré est dans la section Vérifications de `docs/0.1.0/lot04-sauvegarde-cloud.md`.

## SHA de compilation

La Preview vc3 est construite depuis `38c6a26c6cd786a5eb0fb9dbd5bfa6e181c26ee7`. Le commit suivant n’ajoute que la recette.

## Verdict

GO pour compiler la Preview 0.1.0 vc3 et lancer la recette Pixel.
NO-GO pour la validation finale du lot 04 tant que le cycle réel n’est pas démontré.
