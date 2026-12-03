# Ouvertures — audit stockage `local_quota` (Preview 0.0.8 vc16)

**Statut :** proposition d’architecture — **attendre validation** avant migration majeure.  
**Branche :** `cursor/openings-storage-quota-fix-4ccb` (base `major-update/0.0.8`)  
**Contexte Pixel :** création dossier « Italian » + import « Italienne blanc OZDA.pgn » (11 lignes → « À classer ») échouent ; message `cloud.errorLocalQuota` ; import sans bilan visible.

---

## 1. Cause racine (confirmée côté code)

### 1.1 Ce que signifie vraiment `local_quota`

Le message *« Le stockage local est plein… »* vient de `classifyCloudError` lorsque le backend AsyncStorage Android renvoie une erreur SQLite du type `SQLITE_FULL` / `database or disk is full` / `quota` (`lib/cloud/diagnostics.ts`).

Ce n’est **pas** un budget métier AnyChess arbitraire. Ce n’est **pas** non plus, en général, le disque du téléphone.

Sur Android, `@react-native-async-storage/async-storage@2.2.0` utilise une **base SQLite** dont la taille max est fixée au BuildConfig :

| Build | Plafond SQLite AsyncStorage |
|-------|-----------------------------|
| Défaut upstream | **6 MiB** |
| Preview / Dev (plugin `withAsyncStorageCapacity`) | **32 MiB** |
| Stable | **6 MiB** (plugin non appliqué) |

Preuve historique Pixel (0.0.7) : ~6 046 Kio de valeurs physiques, **11 sauvegardes cloud** dominant le budget (`artifacts/mobile/docs/0.0.7-native-storage-capacity.md`). Soft-shards #174 corrigent surtout la limite **par ligne** (~CursorWindow / ~2 MiB), pas la saturation **globale** de la DB.

### 1.2 Pourquoi dossier + import échouent ensemble

Les deux chemins appellent `RepertoireService.persist()` → écriture index (+ bodies soft-shards si seuil) → éventuellement backup syncable cloud.

| Opération | Effet stockage |
|-----------|----------------|
| Créer dossier | Réécrit l’index répertoire (pool partagé) ; les anciens blocs ne sont pas purgés immédiatement |
| Import 11 lignes | Ajoute corps PGN (+ éventuels body keys) + réécrit index ; pic temporaire plus élevé |

Même cause classificateur : **refus d’écriture SQLite AsyncStorage** (`local_quota` ou parfois `local_size_limit` si une seule valeur est trop grosse).

### 1.3 Pourquoi l’import semblait « silencieux »

Sur `app/openings/import.tsx`, l’échec de `persistPlan` fait `setFormError(...)`, mais `OpeningImportConfirmModal` **n’affichait pas** `error`. Le spinner s’arrête, la modale reste ouverte, **aucun bilan** — le parsing a réussi ; la persistance a échoué sans feedback visible.

### 1.4 Soft-shards #174 : apport et limite

- Externalisent les PGN hors du JSON index (`anychess.repertoire.body.{fileId}.v1`).
- Ordre d’écriture sûr : bodies → index → purge orphelins.
- **Ne libèrent pas** l’espace occupé par sauvegardes / workspaces / blocs hérités.
- Première migration inline→shards peut **augmenter** le pic (copie additive) si la DB est déjà proche du plafond → échec avant fin de migration.

### 1.5 Hypothèses classées (appareil)

Sans inspection `PRAGMA` sur le Pixel du reporter, ordre de vraisemblance :

1. **DB AsyncStorage proche du plafond 32 MiB** (données actives + backups + shards stats + soft bodies).
2. **Pic de migration soft-shard** sur répertoire déjà volumineux (~1006 lignes).
3. Amplification **backup cloud** après mutation d’index.
4. Ligne unique trop grosse (`local_size_limit`) — moins probable pour un dossier vide / 11 lignes si shards OK.
5. Disque téléphone réellement plein — à exclure via diagnostic OS, pas via le message app.

---

## 2. Limites réelles du stockage actuel

| Limite | Valeur | Où |
|--------|--------|-----|
| SQLite AsyncStorage Preview | 32 MiB | `plugins/withAsyncStorageCapacity.js` |
| CursorWindow / ligne | ~2 MiB pratique | natif Android + docs 0.0.7 |
| Soft max JSON répertoire | 1,5 MB → externalisation | `repertoireBodyShards.ts` |
| Soft max ledger stats | 1,5 MB / 8k events | `openingStats/softLimits.ts` |
| Pool partagé logique | 64 MiB chars | `sharedDocuments.ts` (plafond logique, pas la DB) |
| Import PGN | 4 MB fichier / 500 games / 5k lines | `openingPgnLimits.ts` |

Le diagnostic existant (`inspectStorage`) mesure des **bytes de valeurs** uniquement : pas pages SQLite, pas WAL, pas free space OS. D’où l’extension « cause hypothesis » de cette PR (agrégats anonymes).

---

## 3. Comparaison des options durables

| Option | Capacité long terme | Risque données | Effort | Verdict |
|--------|---------------------|----------------|--------|---------|
| **A.** Monter encore AsyncStorage (ex. 64–128 MiB) | Temporaire | Faible si rebuild natif | Faible | Palliatif seulement — même modèle KV |
| **B.** Expo SQLite / op-sqlite pour corpus PGN + ledger | Milliers de lignes / années de stats | Moyen (migration) | Élevé | **Recommandé** |
| **C.** Fichiers locaux indexés (FileSystem) pour PGN | Très bon pour blobs | Moyen (sync, atomicité) | Élevé | Viable pour blobs ; SQLite préférable pour requêtes / transactions |

### Recommandation

**Architecture cible : SQLite native transactionnelle** pour :

- corps PGN (et métadonnées fichiers) ;
- ledger / batches de statistiques ;
- éventuellement mastery pédagogique (lecture seule projetée — **sans changer les règles**).

Conserver dans le KV syncable léger :

- index dossiers (ids, noms, côtés, favoris, tags) ;
- préférences, session, pointeurs de sync.

Cloud : sync par documents / blobs versionnés, pas une unique méga-valeur JSON.

**Ne pas** se contenter d’augmenter le plafond AsyncStorage sans ce plan : le plafond a déjà été relevé 6→32 MiB ; le plafond ne résout pas CursorWindow, ni la dette des backups, ni l’échelle multi-années.

Palliatifs **immédiatement après validation** (sans migration majeure) :

1. UX erreur import (cette PR).
2. Diagnostic de cause (cette PR).
3. Hygiène **consentie** : ne conserver que sauvegardes **vérifiées** ; jamais supprimer l’unique copie.
4. Corriger `docsEqual` pour inclure body/stats keys avant de réutiliser une sauvegarde « identique ».
5. Éventuel bump AsyncStorage **temporaire** uniquement si l’audit appareil confirme un fill ratio proche de 32 MiB **et** qu’une marge est requise pour migrer sans duplication massive.

---

## 4. Stratégie de migration non destructive (après validation)

Principes :

1. **Reclaim-first** : si DB déjà `SQLITE_FULL`, aucune duplication massive n’est possible. Ordre : diagnostic → export PGN utilisateur → pause sync auto → reclaim copies **prouvé jetables** (candidats non référencés / backups vérifiés en trop) **avec consentement** → puis migration.
2. **Dual-read** : lecture SQLite si présent, sinon AsyncStorage ; écriture nouvelle → SQLite + marqueur de génération.
3. **Transactions** : un batch import = une transaction ; rollback natif.
4. **Pas de delete AsyncStorage** tant que checksum / compteurs / spot-checks PGN ne passent pas.
5. **Reprise après kill** : journal de migration (`phase`, `generation`, compteurs) ; idempotent.
6. **Identifiants stables** : `fileId` / `folderId` inchangés ; cloud keys body mappées 1:1 au début.
7. **Pédagogie / SRS** : hors scope — aucune règle changée ; seules les adresses de persistance peuvent bouger.

Schéma cible (indicatif) :

```
folders(id, parent_id, name, side, …)
files(id, folder_id, filename, display_name, …)
file_pgn(file_id PK, pgn_text, updated_at)
stats_events(…) / stats_months(…)
migration_state(phase, generation, checksum)
```

---

## 5. Risques pour les données existantes

| Risque | Mitigation |
|--------|------------|
| Pic d’écriture pendant migration sur DB pleine | Reclaim-first ; migration streaming fichier→SQLite sans retenir tout le JSON |
| Perte si delete prématuré KV | Garder KV jusqu’à validation multi-redémarrages |
| Backup cloud incomplet (`docsEqual` aveugle aux bodies) | Étendre l’égalité / payload avant tout reclaim backup |
| Import partiel multi-sous-dossiers | Bilan fidèle + rollback mémoire déjà présent sur batch atomique |
| Sync pendant migration | Pause auto-sync ; reprise manuelle après OK |

---

## 6. Plan de tests Android natifs (obligatoire avant merge migration)

Environnement : émulateur API 34+ **ou** Pixel ; AsyncStorage SQLite réel (pas MemoryKeyValueStorage).

### 6.1 Scénarios de régression utilisateur (priorité)

1. Installer Preview **vc15** (ou build antérieur saturant).
2. Charger / synchroniser un répertoire ~1 000 lignes + stats.
3. Installer **par-dessus** le build de fix (même package / même cert).
4. Lancer diagnostic stockage → noter fill ratio, backups, body shards, lastFailure.
5. Créer dossier Blancs « Italian » → doit réussir **ou** afficher erreur explicite (jamais silence).
6. Import `Italienne blanc OZDA.pgn`, 1 partie, 11 lignes, destination « À classer » → bilan fidèle (0 écrit si rollback).
7. Redémarrage froid → données intactes.
8. Mode avion → lecture / import local.
9. Reconnexion + Synchroniser → pas de perte.

### 6.2 Volume

| Lignes | Stats | Attendu |
|--------|-------|---------|
| 1 000 | dense 90 j | create folder + import OK post-fix |
| 5 000 | dense | OK sous architecture cible |
| 10 000 | dense multi-années | OK sous architecture cible ; stress migration |

### 6.3 Automatisation locale (complément, non substitut)

- Suite mobile + tests soft-shard / quota existants.
- Nouveaux tests : cause hypothesis sans PII ; modal import affiche `error`.
- Harness Android (Detox / Maestro / script instrumentation) à brancher pour les scénarios 6.1.

---

## 7. Contenu de cette PR (avant validation migration)

- Document d’architecture (ce fichier).
- Diagnostic de cause anonymisé (compte / octets par famille + hypothèse).
- Affichage d’erreur + bilan sur échec d’import dans la modale de confirmation.
- Tests unitaires associés.
- **Pas** de migration SQLite encore ; **pas** de merge `main` ; **pas** de changement pédagogie/SRS.
