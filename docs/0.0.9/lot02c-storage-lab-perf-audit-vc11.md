# Lot 02C — Audit performances Storage Lab (post Pixel vc11)

**Statut** : rapport d’audit + plan — **aucune APK**, aucun affaiblissement d’intégrité, #230/#231 restent brouillon.

**Base de mesures Pixel 8 Pro (vc11)**

| Volume | Durée migration | PSS observé (pic) | Intégrité |
| --- | ---: | ---: | --- |
| 100 (historique) | 6,41 s | 166 974 KiB | OK |
| 1 000 (vc11) | 48,542 s | 185 286 KiB | OK |
| 10 000 (vc11) | 1 996,010 s (~33,3 min) | 355 681 KiB | OK |

À 10 000 : 10 005 enregistrements, 2 dossiers, integrity=ok, verify=ok, **3 877** échantillons PSS.  
Ratio **1 000 → 10 000** : volume ×10, temps **×41,1**, PSS ×1,92.

Récupération interruption vc10→vc11 : **validée** (hors scope perf, conservée).

---

## 1. Synthèse exécutive

La croissance non linéaire n’est **pas** un bug unique : c’est la somme de coûts **linéaires lourds** (double passe copie+verify, ~4 INSERT/partie, plusieurs SHA-256/partie, pont Expo sérialisé) et de coûts **superlinéaires** (maintenance de **6 index** sur `games` qui grossit, `PRAGMA integrity_check` sur une base plus grosse, pression GC/PSS, WAL).

Ordre de grandeur attendu pour **n = 10 000** (doc synthétique lab) :

| Poste | Ordre |
| --- | --- |
| Items `lengthOf` | ≈ 1 + 2 + 10 000 ≈ 10 003 |
| Lots (`batchSize=100`) | ≈ 101 |
| INSERT copie (meta+games+sources+annotations) | ≈ **40 000** appels `db.run` |
| SELECT verify (même boucle, `verify=true`) | ≈ **40 000** `getFirst` + canonical |
| SHA-256 / partie (copie) | ≥ **5–6** digests (archive canonical, moves, annotation, rawPgn, identity, digest de lot) |
| SHA-256 verify | **encore une fois** la même boucle |
| `PRAGMA integrity_check` | 1× en fin de verify (+ 1× post-harness) |

Le harness Storage Lab ajoute du coût (génération source monolithique, reset DB matrice, sampling PSS, `point` → UI) mais **ne explique pas à lui seul ×41** : le cœur est le **moteur partagé** `migrationRows` / `migrationCoordinator` / Expo SQLite.

---

## 2. Mesures Pixel — lecture critique

### 2.1 Temps

- **~0,049 s/partie** à 1 000 vs **~0,200 s/partie** à 10 000 → le coût **unitaire** augmente avec n (signature superlinéaire).
- À 100 : ~0,064 s/partie (base + overhead fixe plus visible).

### 2.2 PSS

- Pic 355 681 KiB ≈ **347 MiB** à 10 000 — cohérent avec : document source JSON entier en mémoire + projection SQLite + buffers WAL + heap Hermes.
- **3 877 échantillons** sur ~1 996 s ⇒ intervalle **effectif ≈ 515 ms** si le sampler a tourné toute la migration.  
  Le module natif accepte 50–5 000 ms (`StorageLabMemoryModule`) ; le runner démarre souvent à **250 ms**. Écart possible : coalescence sous charge JS, retards du thread sampler, ou fenêtre de sampling plus courte que `durationMs` wall (préflight / reopen hors fenêtre).  
  → Le pic est un **max observé**, pas un max absolu (déjà documenté) ; à 10 000 le sous-échantillonage relatif augmente le risque de manquer des pics courts.

### 2.3 Intégrité

Assertions vc11 **conservées** (integrity, verify, digests). Toute optimisation doit les **garder strictement**.

---

## 3. Cartographie des coûts (code exact)

### 3.1 Moteur partagé — `migrationRows.ts`

#### `batch()` (copie, `verify=false`)

Pour chaque item (surtout chaque partie) :

1. `JSON.stringify(value)` + `utf8ByteLength` (plafond 1 MiB/lot, 8 MiB/enregistrement).
2. `INSERT` dans `game_library_meta` (`archive.i`).
3. **`sha256Hex(canonical(JSON.parse(stored.value)))`** — parse + canonical récursif trié + SHA sur le document d’archive. Coût CPU JS dominant **et redondant** avec le stringify déjà fait (volontaire pour aligner copie/verify).
4. `fingerprintsForGame(g)` :
   - `annotationFingerprint` (rawPgn + moves + annotations + analysis + unknownFields) → SHA
   - `contentFingerprint` (sync)
   - `movesFingerprint` → SHA
   - `sha256Hex(rawPgn)`
   - `identity` → SHA sur agrégat (re-sérialise headers/moves)
5. `INSERT games` (gros payload JSON moves/headers/…).
6. `INSERT game_sources`.
7. `INSERT game_annotations` (1× sur la synthèse lab).
8. Fin de lot : `sha256Hex(JSON.stringify([start, end, hashes]))`.

**Pont Expo** : chaque `run` / `getFirst` passe la file sérialisée de `ExpoOpeningsSqlDatabase` (`schedule` → `runAsync`). Aucun batch SQL multi-VALUES. À 10 000 parties ≈ **4×10⁴** allers-retours natifs **rien que pour la copie**.

#### `verifyRows()` (validation)

- Rejoue **toute** la boucle `batch(..., verify=true)` :
  - `SELECT *` + `canonical(actual) === canonical(data)` par ligne ;
  - **recalcule** fingerprints + SHA archive (même chemin JS) ;
  - vérifie `batch.{cursor}` digests ;
  - chaînage `sha256Hex(digest + page.digest)`.
- Puis `COUNT(*)` par table, `PRAGMA foreign_key_check`, **`PRAGMA integrity_check`**.

⇒ La validation n’est pas un « spot check » : c’est une **seconde migration en lecture** + intégrité SQLite pleine.  
Estimation : **copie + verify ≈ 1,8–2,5×** le seul coût de copie, avant index/GC.

#### `canonical()`

Récursion sur objets/tableaux avec tri des clés. Appelée **très souvent** (chaque ligne en verify, chaque archive hash). Complexité totale ≈ O(N × taille_objet). Pas quadratique en N² sur les index, mais **superlinéaire en pratique** via GC quand N et la heap croissent.

### 3.2 Moteur partagé — `migrationCoordinator.ts`

- Boucle `for (;;)` : une transaction IMMEDIATE par lot (`batchSize=100`).
- Dans la TX : `load` (relecture journal + `JSON.parse` counters/digests) + `batch` + UPDATE journal + `guard`.
- `point('inside_batch')` **à l’intérieur** de la TX (safe tant que le callback ne touche pas le handle externe — matrix OK ; force-close déjà verrouillé vc8).
- Après copie : `close` → `reopen` → TX de publication contenant **`verifyRows`**.

Coût journal : O(nombre de lots) — linéaire, secondaire.

### 3.3 Index SQL (`schema.ts`)

Sur chaque `INSERT` dans `games` : mise à jour de **6 index secondaires**  
(`folder_imported`, `content_fp`, `moves_fp`, `annotation_fp`, `players`, `external`).

Coût d’insertion B-tree ≈ O(log n) **par index** → total inserts games ≈ O(n log n) **avant même** le pont JS. C’est un contributeur majeur au passage de ×10 volume → **> ×10 temps**.

### 3.4 SHA-256 (`personalBackup/integrity.ts`)

Sur appareil : WebCrypto si dispo, sinon **expo-crypto** (pont natif). Chaque `await sha256Hex` peut coûter cher sous Hermes.  
Par partie en copie seule : **≥ 5 SHA** + 1 SHA de lot / 100.  
Verify : **encore ×1**.  
Total ordre **~10⁵ digests** à n=10 000 — compatible avec des minutes de CPU si chaque digest traverse le bridge.

### 3.5 Source / décodage

- Lab matrice : `JSON.stringify(syntheticLibrary(n))` puis inject KV + `parseHistorical` / `historicalLibrary` dans le coordinateur (validation structurelle de **chaque** partie).
- Document monolithique : à 10 000, une seule string multi‑Mo résidente + parse → pic mémoire (PSS).
- **Pas** de streaming.

### 3.6 Harness Storage Lab (coût distinct)

| Poste | Impact |
| --- | --- |
| `openNativeStorageLab({ reset: true })` matrice | Wipe + recreate workspace — fixe / run |
| Génération `syntheticLibrary(n)` | O(n), en JS pur — notable à 10k mais << 2000 s |
| Sampling PSS 250 ms | Thread natif ; peu de CPU migration ; 3877 samples |
| `point` → `emit` → `setLiveStage` | ~101× `after_commit` + stages ; jank UI possible, faible vs SQLite |
| `integrityAfterReopen` / digests post | Coût additionnel **après** migrate (selon scénario) |
| Bases distinctes matrice / force-close (vc10) | Neutre perf migration |

**Conclusion** : optimiser d’abord le **moteur partagé** ; le lab doit surtout **mieux mesurer** et **mieux exporter**.

---

## 4. Causes classées de la non-linéarité (1k → 10k, ×41)

| Rang | Cause | Nature | Preuve code |
| --- | --- | --- | --- |
| 1 | Double passe `batch` copie + `verifyRows` | ~×2 linéaire | `migrationRows.ts` |
| 2 | ~4 INSERT/partie + file Expo 1-op | linéaire × constante élevée | `ExpoOpeningsSqlDatabase.schedule` |
| 3 | 6 index sur `games` (O(n log n) inserts) | **superlinéaire** | `schema.ts` |
| 4 | 5+ SHA-256/partie ×2 (copie+verify), souvent via expo-crypto | linéaire lourd | `fingerprints.ts`, `batch` |
| 5 | `canonical`+`JSON.parse` sur chaque archive | linéaire lourd + GC | `batch` L90 |
| 6 | `PRAGMA integrity_check` fin verify (+ harness) | croît avec taille DB | `verifyRows` |
| 7 | WAL/heap/GC (PSS 185→356 MiB) | pauses, I/O | mesures Pixel |
| 8 | Source monolithique + parse historique | mémoire + CPU fixe×n | `nativeRunner` + `historicalLibrary` |
| 9 | Instrumentation UI / PSS | faible à moyen | `nativeRunner`, module memory |

**Pas observé** : algorithme N² explicite sur paires de parties.  
**Quadratique « soft »** : plutôt **n × (log n + bridge + hash + GC)**.

---

## 5. Séparation moteur vs lab — budget cible (hypothèse de travail)

À valider par instrumentation (section 6) sur Pixel **et** Node (même `batch`/`verifyRows`) :

| Segment | Hypothèse part 10k | Comment mesurer |
| --- | --- | --- |
| Génération + stringify source | 1–3 % | horloge hors `migrateSynthetic` |
| Décodage / `historicalLibrary` | 2–5 % | phase dédiée avant boucle |
| Copie (`inside_batch` agrégé) | **35–50 %** | somme timings `inside_batch` |
| SHA+canonical dans copie | (inclus ci-dessus) | compteurs digests + micro-horloge |
| Verify (`validating` → avant publish) | **35–50 %** | timing stage `validating` |
| `integrity_check` seul | 5–15 % ? | wrap chrono autour du PRAGMA |
| Reopen + publish | 1–3 % | stages `closed`…`published` |
| Lab UI / PSS | < 2 % wall | comparer run headless si un jour |

Si Node (sans pont Expo) est **beaucoup** plus rapide à n égal → le pont + indexes Android dominent.  
Si Node reste ×30+ entre 1k et 10k → SHA/canonical/verifyRows dominent même hors Expo.

---

## 6. Plan d’instrumentation (avant toute modif structurelle)

### 6.1 Phases à ventiler (durées cumulées + compteurs)

Exiger dans le rapport matrice (sans changer les assertions) :

1. `generate_library_ms`
2. `decode_source_ms` (parse + historicalLibrary)
3. `fingerprints_ms` / `canonical_ms` / `sha256_ms` (compteurs d’appels + ms)
4. `copy_ms` = Σ `inside_batch` (+ nombre d’INSERT)
5. `tx_commit_ms` (optionnel : autour COMMIT)
6. `verify_ms` (verifyRows hors integrity_check)
7. `integrity_check_ms`
8. `publish_ms`
9. `reopen_ms`
10. Totaux SQLite : `db/wal/shm` **avant**, **après copie**, **après verify**

Implémentation recommandée : horloges **locales** dans `migrationRows`/`fingerprints` derrière un flag lab-only (`perfProbe?: PerfSink`) — **zéro impact** produit si omit. Ne pas retirer de checks.

### 6.2 PSS

- Enregistrer `intervalMs` demandé vs `durationMs / sampleCount`.
- Logger `sampleCount`, `observedPeak`, first/last sample timestamps.
- Option lab : intervalle adaptatif (ex. 250 ms sous 2 min, 500–1000 ms au-delà) **sans** prétendre un max absolu.

### 6.3 Tailles fichiers

Déjà partiellement via `readLabSqliteFileBytes` — **systématiser** par volume dans le rapport matrice (db/wal/shm/journal + `nativeDirectory`).

### 6.4 Protocole benchmark (obligatoire avant patch)

1. **Node** `test:game-library-sqlite` / harness lab : n ∈ {100, 1000, 5000, 10000} — 3 runs, médiane ; phases 6.1.
2. **Pixel** matrice exacte n=1000 puis n=5000 (**pas 50k**) avec même build instrumenté.
3. Tableau : temps/partie, ms/INSERT estimé, % verify, taille DB, PSS, samples.
4. Une seule hypothèse testée par itération d’optimisation (section 7).
5. Non-régression : mêmes tests d’intégrité 02C + Storage Lab ; digests stables pour fixture donnée.

---

## 7. Optimisations proposées (chiffrage relatif, **sans** affaiblir l’intégrité)

Toutes les pistes **conservent** digests, journal, verrous, owner, reprise, `verifyRows` sémantique, `integrity_check`.

| ID | Levier | Gain estimé (10k) | Risque | Prérequis mesure |
| --- | --- | --- | --- | --- |
| O1 | Compter SHA/canonical ; **hasher l’archive avant write** en copie en gardant verify SELECT+canonical strict | 5–15 % copie | Faible si digest archive inchangé | Compteurs sha |
| O2 | **Prepared statements / multi-row** côté Expo si API le permet ; sinon réduire round-trips (moins de SELECT inutiles dans `load`) | 10–25 % pont | Moyen | Benchmark Node vs Android |
| O3 | Pendant **migration uniquement**, désactiver index secondaires non requis au write, **recréer après** copie + avant/pendant verify (verify a besoin des COUNT/PK ; FP indexes optionnels pour verify) | 15–30 % inserts | Moyen (fenêtre sans index produit) — **lab d’abord**, produit plus tard avec revue | Timing inserts |
| O4 | Ne pas recalculer `fingerprintsForGame` en verify si les colonnes FP sont relues et re-hashées depuis la projection stockée de façon **équivalente** aux digests attendus — *seulement* si preuve formelle d’équivalence | 20–40 % verify | Élevé — exiger golden digests | Preuve équivalence |
| O5 | `integrity_check` : garder **obligatoire**, mais chronométrer ; éventuellement `PRAGMA integrity_check(N)` **interdit** si cela affaiblit — donc **garder full check**, optimiser le reste | — | — | integrity_check_ms |
| O6 | Décodage source : éviter double stringify/parse lab (garder objet + digest indépendant déjà calculé) | 1–5 % + mémoire | Faible lab-only | decode_ms |
| O7 | `batchSize` expérimental (50 vs 100 vs 200) — trade WAL vs nombre de TX | ±10 % | Faible | copy_ms |
| O8 | SHA : s’assurer WebCrypto/subtle sur Hermes si dispo pour éviter expo-crypto bridge | 10–30 % hash | Faible | backend probe déjà là |

**Interdit** : skip verifyRows, skip integrity_check, skip journal, digests partiels, « trust insert ».

**50 000 parties** : **ne pas lancer** sur Pixel avant O1–O3 mesurés ; projection naïve ×5 sur 10k ≈ **plusieurs heures** + PSS > 500 MiB plausible.

---

## 8. Export Android & bannière after_commit (constat + plan, pas d’APK ici)

### 8.1 Partage JSON consolidé

`Share.share({ message: hugeString })` échoue / tronque sur Pixel pour payloads volumineux (limites Intent / binder ~1 Mo ordre de grandeur).

**Plan vc12+ (lab only)** :

1. Écrire fichier via `expo-file-system` :  
   - `storage-lab-summary-vc{N}.txt` (synthèse courte : volumes, durationMs, PSS, integrity, digests courts)  
   - `storage-lab-volume-{n}.json` (un rapport / volume)  
   - `storage-lab-proofs.json` (preuves + failedAttempts historiques)
2. Partager **URI fichier** (`Share.share` avec `url` / intent fichier) plutôt que le corps entier.
3. Conserver l’historique AsyncStorage ; export explicite « preuves historiques » sans écraser l’opération active (déjà priorisé durable vc11).

### 8.2 Bannière after_commit

Bug UX : `holdProof` reste affiché avec invitation à forcer l’arrêt alors que `armed=false` et migration terminée (hold écoulé sans force-stop, ou reprise publiée).

**Correction prévue** : n’afficher la bannière « forcer l’arrêt MAINTENANT » que si  
`holdProof.postCommitVerified && forced.armed && forced.lastStage === 'after_commit'`  
(et clear `holdProof` / basculer libellé « preuve historique » quand `!armed` ou `backend === sqlite_v1` publié).

---

## 9. Livrables de cette étape

| Livrable | État |
| --- | --- |
| Rapport d’audit détaillé | **ce document** |
| Plan d’instrumentation + benchmark | §6 |
| Plan d’optimisation chiffré | §7 |
| Plan export / bannière | §8 |
| Nouvelle APK | **non** (demande explicite) |
| Modif moteur / intégrité | **non** |
| Lancer 50k Pixel | **non** |

---

## 10. Prochaines étapes recommandées (après validation Florian)

1. Brancher `perfProbe` lab-only + export fichiers (vc12 instrumentation) — **sans** changer l’algo de copie/verify.
2. Benchmark Node + Pixel n=1000/5000 ; publier tableau des %.
3. Appliquer **une** optimisation (ex. O1 ou O3 lab-only) ; re-mesurer ; garder assertions.
4. Seulement alors envisager n=10000 re-baseline, puis discussion 50k.

## Hors scope (rappel)

#230 / #231 brouillon · pas migration réelle · pas purge · pas Supabase · pas Stable/Preview · pas lot 03.
