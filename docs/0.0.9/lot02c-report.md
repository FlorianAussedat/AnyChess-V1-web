# 02C · Décision de migration et limites

## Synthèse pour Florian

**Conserver le brouillon #230 et l’ancien backend sur les installations distribuées.** Le laboratoire démontre la copie, la reprise et la bascule sur un fichier réel SQLite contenant exclusivement des données fictives. Aucune installation n’a été migrée. Ce résultat ne valide pas une activation Android.

**#229 est fusionnée** dans `major-update/0.0.9` par merge commit `6761a35ee01140b7fbeb7cde0c82b44c88d7fa91` (HEAD 02B `c60d8005dce71dea24449b9ee1e5892ae25ac908`, ascendance conservée). #230 est rebasée sur ce merge ; le diff ne contient plus que 02C.

## Passe de fiabilisation (cette livraison)

|Zone|Correction / preuve|
|---|---|
|Intégrité|Reprise idempotente : le `detail_json` scellé (ressources + premier échantillon mémoire) est réutilisé ; un journal d’une autre époque / preuve / remote est refusé (`journal_conflict`). Sources historiques intactes (`kv.writes === 0`).|
|Interruptions|SIGKILL ×10 phases, interruptions successives mid-copy, A→B→A, concurrence de réservation. Reprises sans duplication de lignes ni second journal.|
|Ressources|`estimateMigrationResources` + `assertMigrationDiskBudget` refusent un `freeBytes` insuffisant avant écriture. Pic decode journalisé (`decodeMemory.heapDelta` / `rssDelta`). Parse monolithique toujours dominant ; streaming reporté si budgets Pixel échouent.|
|Consommateurs|KV bibliothèque : lectures et écritures suspendues dès `migration_lock` ; lectures aussi après publication. `bindLibrary` / dépôt retraité inchangés.|
|Suite générale|Mêmes **18 échecs** feuille qu’en 02B (hors stockage SQLite). Voir [recovery](lot02c-recovery-tests.md).|

## Ce qui est démontré

- La bibliothèque active v1 ou v2 reste intacte avec les écritures KV interdites. Les originaux, espaces stationnés et secours ne sont ni supprimés ni compactés. Une source absente, illisible, corrompue ou modifiée ne publie pas une bibliothèque vide.
- La génération de préparation est séparée de la génération visible. Le journal et les données avancent ensemble. La validation relit les enregistrements après fermeture physique, contrôle les projections, leurs relations, les digests et les contraintes SQLite.
- Les deux anciens moyens de publication directe ont été fermés. Le coordinateur est le seul chemin métier vers la bascule.
- Une époque durable invalide un dépôt ou une présentation différée après A → B → A.
- À 50 000 parties, copie + contrôle ~22,46 s sur Node ; croissance SQLite ~179 Mo pour ~66 Mo de JSON logique. Ces mesures ne libèrent aucun quota.

## Risques résiduels

|Priorité|Point|Condition de levée|
|---|---|---|
|Bloquante|Pas de preuve native Pixel ni gel de tous les écrivains réels|[Recette Pixel](lot02c-pixel-checklist.md) isolée. Automatisation Android après 0.0.9.|
|Bloquante|Consommateurs app encore sur l’ancien store|Imports, sync, restore, backup et changement d’espace restent suspendus pour une bibliothèque publiée en labo.|
|Élevée|Décodage JSON monolithique|Budgets PSS / CursorWindow natifs ; parse incrémental si échec.|
|Élevée|Suite générale rouge (18/18)|Échecs préexistants (copy hub, sync/quota, tirage études). Aucune assertion affaiblie.|

## Conditions d’un nettoyage ultérieur

Aucun nettoyage n’est fourni. Avant une éventuelle proposition séparée : accord produit, période de conservation, sauvegarde indépendante restaurée et comparée, preuve des modifications postérieures, inventaire des espaces inactifs, plan de reprise. L’ancienne clé seule ne permet plus de revenir en arrière après une édition SQL.

Voir le [protocole](lot02c-migration-protocol.md). **Lot 03 non engagé.** Aucune activation réelle, aucune suppression utilisateur, aucune intervention Supabase, aucun APK, aucun versionCode.
