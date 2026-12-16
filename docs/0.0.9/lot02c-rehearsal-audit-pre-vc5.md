# ANYCHESS — LOT 02C — Audit exhaustif avant vc5

**Statut :** audit + correctifs critiques en code. **Aucune APK vc5** construite ni publiée à Florian.  
**Branche :** `cursor/library-product-02c-252d` (PR #233, rester en brouillon).  
**Dernier SHA embarqué testé physiquement (vc4) :** `a5917933df4cf449cd04959d973f1a326762d1d2`  
**SHA de travail audit (après correctifs) :** voir tip de branche après merge de ce document.

## 0. Décision de livraison

**Ne pas construire ni publier vc5** tant que Florian n’a pas donné une autorisation explicite après lecture de ce rapport.

Raisons :

1. Correctif critique `openPublishedStore` validé en tests d’intégration représentatifs (AsyncLike ≠ MemoryKV), **pas** en natif Android.
2. Validation native **impossible** dans cet environnement cloud (détail §5).
3. La priorité Florian est une application utilisable et testée, pas une succession vc5–vc9.

---

## 1. Inventaire des défauts vc1 → vc4 (et suite)

| Version | Symptôme Pixel | Cause | Correctif | Couverture test antérieure |
| --- | --- | --- | --- | --- |
| vc1 | `marker_missing` / stockage protégé | Boot / détection rehearsal + marqueur | Stamp + classification | Partielle (MemoryKV) |
| vc2 | Idem + résidus préférences | Préférences hors allow-list / format | Allow-list + assess | MemoryKV |
| vc3 | Splash / boot | Ordre détection, prefs Pixel | Classification vc2 prefs | MemoryKV |
| vc4 | Splash indéfini | Réentrée SQLite via façade corpus dans TX | `resolveMigrationKeyValueStorage` | Deadlock test + MemoryKV |
| **post-vc4 (audit)** | Accès écrans produit impossible après publish | **`openPublishedStore` refuse Rehearsal Android** (`synthetic_only`) | Autoriser `isProductRehearsalRuntime()` | **Nouveaux tests AsyncLike** |

### Chaîne de démarrage auditée (lancement → écrans produit)

1. `_layout` détecte Rehearsal → `bootstrapProductRehearsalWorkspace`
2. Inspect / classify / stamp marker+owner (vc1–vc3)
3. `ensureProductRehearsalSession` (KV **raw**, pas façade)
4. Migration synthétique si pas encore `sqlite_v1` (vc4 unwrap)
5. **`createPublishedStorageBundle` → `GameLibraryStore.forWorkspaceRehearsal` → `openPublishedStore`**
6. Injection store actif → préférences → montage UI produit

Le pas 5 était **bloqué sur Android** même quand 1–4 réussissaient (état Pixel vc4 : marker 2, guest, publié, 100 parties, sceau `isolated`).

---

## 2. Défaut prioritaire : `openPublishedStore()`

### Avant

```ts
check(
  isStorageLabRuntime() ||
    (kv instanceof MemoryKeyValueStorage && process.release?.name === 'node'),
  'synthetic_only',
);
```

- Storage Lab : OK  
- Node + MemoryKV : OK → **tous les tests CI verts**  
- Rehearsal Android (`AsyncStorage`, Hermes) : **toujours `synthetic_only`**

### Après

Autorisation supplémentaire : `isProductRehearsalRuntime()` (package `com.anychess.storage.rehearsal` / flag baked).  
Stable / Preview / Dev ne sont **pas** des runtimes rehearsal → restent refusés.

### Pourquoi `reason: unknown` / `technicalCause: null`

1. `synthetic_only` ne matchait aucun motif de `startupFailure` → fallback **`unknown`**.  
2. `StartupBlocked` ne conservait **pas** le message d’origine.  
3. L’exception remontait hors de `bootstrap` **après** `stage: 'session'` sans mise à jour de `technicalCause` dans `lastBootReport`.

Correctifs diagnostics :

- `startupFailure` mappe `synthetic_only` / `consumer_suspended` / `stale_library` / `storage_busy` → `interrupted` + **`technicalCause` = message original**
- `StartupBlocked` expose `technicalCause` / `technicalFunction` / `technicalStep`
- Bootstrap catch autour de `ensureProductRehearsalSession` remplit le rapport
- `recordRehearsalBootFailure` depuis le catch `_layout`
- Diagnostics copiables (écran protégé + boot progress) incluent cause, fonction, sous-étape, timeline

---

## 3. Autres pistes recherchées (non bloquantes une fois la gate corrigée, ou déjà traitées)

| Piste | Résultat |
| --- | --- |
| Restrictions Node / Storage Lab seules | **Confirmé** sur `openPublishedStore` ; Lab-only ailleurs (`nativeRunner`, etc.) hors chemin produit |
| Autorisations manquantes Rehearsal | Gate published store ; `rehearsalKind` OK si runtime rehearsal |
| Interblocages SQLite / TX imbriquées | Traité vc4 (façade) ; `identity(kv)` dans guard published utilise KV raw → AsyncStorage, pas réentrée SQLite |
| Promesses non résolues | Watchdog 15 s + RehearsalBootScreen (vc4) |
| Références SQLite périmées / singletons | `reopen` + retire published ; pas de nouveau défaut trouvé sur le chemin published |
| AsyncStorage après publication | Identité / prefs sur raw ; corpus façade pour clés corpus seulement |
| Exceptions masquées `unknown` | Corrigé (ci-dessus) |
| Effets de bord démarrage | Session clear avant attach ; pas de cloud hydrate en Rehearsal |
| Récupération après interruption | Tests vc3/vc4 recovery conservés |

---

## 4. Stratégie de tests (révisée)

### Problème

Les tests Node utilisaient `MemoryKeyValueStorage` (souvent via `lab()` / `Saturated extends Memory…`) → **privilège Node** sur `openPublishedStore` → faux verts.

### Nouveau

`rehearsalBootPixelPublished.test.ts` :

- `AsyncLikeKeyValueStorage` **n’est pas** `instanceof MemoryKeyValueStorage`
- Refuse sans runtime rehearsal (sécurité Stable)
- Accepte avec runtime rehearsal
- État Pixel : marker 2, guest, sceau `isolated`, prefs valides, **100 parties**, 2 dossiers, browse paginé jusqu’à 100, search page, `getGame`, bootstrap 1er + 2e boot → `ready`

### Résultats (cet environnement)

```
rehearsalBootPixelPublished + vc2 + vc3 + vc4 recovery/deadlock + pass6 + product02c
→ 44 tests, 0 fail
tsc mobile --noEmit → OK
```

**Nature :** intégration **simulée** (Node SQLite + adaptateur AsyncLike). **Pas** validation native Android.

---

## 5. Émulation / natif — limitation explicite

Étude réalisée dans le pod cloud :

| Élément | Constat |
| --- | --- |
| `adb` / `emulator` / `avdmanager` / `sdkmanager` | Présents |
| AVD configuré | **Aucun** |
| Image installée | `android-35;google_apis;arm64-v8a` seulement |
| Host | `x86_64` |
| `/dev/kvm` | **Absent** ; CPU sans vmx/svm |
| Accélération | Hardware **obligatoire** ; `-accel off` (TCG) non supporté sauf `ANDROID_I_WANT_MY_TCG` (non viable ici) |
| Images x86_64 listables | Oui via sdkmanager, **non installées** ; sans KVM le démarrage reste refusé |
| Appareil distant / Maestro / Firebase Test Lab | Non disponibles dans ce pod |

**Conclusion :** validation native Android **non réalisée** et **non réalisable** de façon fiable dans cet environnement. Ne pas prétendre le contraire.  
Alternative avant vc5 : build interne local sur machine avec KVM/appareil, ou autorisation Florian pour un cycle Pixel **unique** après relecture de ce rapport — pas une série d’APK.

Builds internes autorisés par Florian ; **aucune** publication APK effectuée dans cet audit.

---

## 6. Recette autonome — couverture actuelle

| Parcours | Natif | Simulé (AsyncLike / Node) |
| --- | --- | --- |
| Installation vierge / 1er & 2e démarrage | Non | Oui (bootstrap tests) |
| État équivalent vc4 publié | Non | Oui (Pixel published test) |
| Accueil / UI montage | Non | Partiel (stage `ready` + inject store) |
| Bibliothèque 100 parties / dossiers / recherche | Non | Oui (browse + searchPage) |
| Lecteur / analyseur / annotations / rename-move | Non | Non (hors scope immédiat ; store published expose les APIs) |
| Persistance process kill | Non | Partiel (2e boot published) |
| Préférences / score / backup-restore / console diag | Non | Prefs seed + diagnostic export enrichi |

Les parcours UI natifs restent **à valider sur appareil** après autorisation.

---

## 7. Protections respectées

- Pas de merge / reset / désinstallation / perte de données  
- Pas d’intervention Supabase  
- Pas de modification Stable / Preview / Storage Lab  
- Pas d’activation réelle / pas de lot 03  
- PR #233 reste **brouillon**  
- **Pas d’APK vc5** sans nouvelle autorisation Florian  

---

## 8. Fichiers touchés (correctifs audit)

- `artifacts/mobile/lib/gameLibrary/sqlite/publishedStore.ts` — autorise product rehearsal  
- `artifacts/mobile/lib/storage/runStorageMigrations.ts` — cause technique préservée  
- `artifacts/mobile/lib/gameLibrary/sqlite/productRehearsalBootstrap.ts` — catch session + diagnostic  
- `artifacts/mobile/lib/gameLibrary/sqlite/productRehearsalBootProgress.ts` — export cause/timeline  
- `artifacts/mobile/app/_layout.tsx` — `recordRehearsalBootFailure`  
- `artifacts/mobile/lib/gameLibrary/sqlite/__tests__/rehearsalBootPixelPublished.test.ts` — **nouveau**

---

## 9. Demande à Florian (quand il lira)

Autoriser **un seul** cycle de build/publication vc5 **seulement si** :

1. Ce rapport est accepté  
2. Les correctifs ci-dessus sont sur la branche brouillon  
3. Florian accepte soit (a) un test Pixel unique, soit (b) une validation sur un environnement natif hors de ce pod  

Sans cela : **pas de vc5**.
