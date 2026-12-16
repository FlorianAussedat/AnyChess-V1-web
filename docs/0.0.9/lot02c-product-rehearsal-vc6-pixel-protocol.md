# Protocole Pixel 8 Pro — Storage Rehearsal vc6

**APK :** [téléchargement direct](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc6/AnyChess-Storage-Rehearsal-0.0.9-vc6.apk)  
**SHA-256 :** `402ff241682c1ad46b686019176d9766aa005f35e6c9813703a98b7195f5c507`  
**SHA embarqué :** `1db80c095f15b48ee363afc755a273e7e2e67ec7`  
**Package :** `com.anychess.storage.rehearsal` · **versionCode 6** · arm64-v8a

## Avant de commencer

1. Conserver l’install **vc5** si présente — **ne pas désinstaller**.
2. Installer vc6 **par-dessus** (mise à jour). Attendu : succès sans wipe.
3. Ouvrir l’app → bandeau recette rouge visible → console via bandeau / deep link.
4. Dans la console, noter : Backend `sqlite_v1`, Parties / Dossiers, SHA = `1db80c0…`, Intégrité, versionCode **6**.

---

## NO GO vc6 (Pixel) — `[admission/unknown] local_storage`

Recette physique : création sur **Mes sauvegardes** échoue encore. RCA + correctifs architecturaux : [lot02c-product-rehearsal-vc6-local-storage-rca.md](./lot02c-product-rehearsal-vc6-local-storage-rca.md). **Pas de vc7** avant preuves (Maestro `sauvegardes-create` + artifact `.anychess` + tests wrap).

## Priorité — sauvegarde personnelle `.anychess`

Régression Pixel vc5 : `consumer_suspended`. vc6 a masqué le diagnostic en `local_storage` via `cloudStep` + `refresh()` finally.

1. Console → **Sauvegardes personnelles** : statut + Créer / Restaurer visibles.
2. **Créer** une sauvegarde (écran Sauvegardes ou console **Sauvegarde personnelle**).
3. **Attendu :** succès (fichier `.anychess` / partage) — **pas** `createFailed` / `consumer_suspended`.
4. Noter le message / code d’échec **complet** si KO (diagnostics enrichis).
5. Introduire un drift léger (renommer une partie).
6. **Restaurer** le fichier `.anychess` créé → confirmer l’aperçu.
7. **Attendu :** inventaire cohérent ; console « Prêt » ; **pas** `sqlite_handle_expired` ; Restore pending = non ; écriture OK.
8. Console → **Vérifier après réouverture** → Intégrité ok.
9. Optionnel : 2ᵉ create + restore pour valider les handles live après plusieurs cycles.
10. Console → bouton **Personal .anychess** (si visible) : create → drift → restore → verify.

---

## Scénarios A–E (attendu)

### 1. A — Premier boot / accueil
1. Cold start après mise à jour (éviter clear data).
2. **Attendu :** accueil produit (`home`), bandeau rehearsal, **pas** « Stockage protégé », **pas** recovery permanent.

### 2. B — Second lancement
1. Home → relancer → console.
2. **Attendu :** même package / génération ; parties synthétiques présentes.

### 3. C — Bibliothèque / rename / prefs / openings
1. Console → **Bibliothèque / dossiers** → `root` → `child` → ouvrir une partie haute.
2. **Attendu :** lecteur / workspace avec coups visibles.
3. Renommer une partie → titre mis à jour.
4. Console → **Préférences** + lien sauvegardes ; **Ouvertures / score**.
5. **Attendu :** parcours sans crash ; données synthétiques seulement.

### 4. D — Persistance après arrêt forcé
1. Renommer une partie en marqueur unique (ex. `D-Persist-98`).
2. Forcer l’arrêt → relancer → bibliothèque.
3. **Attendu :** titre persiste ; **Vérifier après réouverture** → Intégrité ok.

### 5. E — Fixtures + rapport
1. Console → **Sauvegarde personnelle (méta)** → OK.
2. Fixtures **20** puis **100** → restauration ; parties = 100.
3. Console → **Exporter / partager le rapport** → JSON consolidé.

---

## Stockfish (moteur)

1. Partie → **Analyse** → analyse courte.
2. **Attendu :** moteur natif répond (ARM64) ; eval / lignes.

## Vosk (dictée)

1. Préférences → tester voix / dictée.
2. **Attendu :** modèles fr/en ; pas de crash mic ; offline possible.

---

## Rapport consolidé

1. Console → Verify puis **Exporter / partager le rapport**.
2. **Attendu :** JSON `anychess.product-rehearsal.report.v1` avec `console` (SHA, versionCode **6**, backend, counts, integrity) + `lastVerify` + `liveLocks` / frontiers ; **sans** PGN / emails / tokens.
3. Joindre ce fichier + photos A–E + résultat create/restore `.anychess`.

## Interdits pendant la recette

- Ne pas installer Stable / Preview / Storage Lab pour « comparer » sur les mêmes données.
- Ne pas activer SQLite sur un compte / package produit.
- Ne pas fusionner PR #233.
- Ne pas lancer lot 03 / sync Supabase (cloud déjà off).

## Clôture

Noter : OK / KO par numéro ; joindre SHA APK, photos, rapport JSON. Priorité KO : create/restore `.anychess`. Toute KO bloquante → ne pas demander activation.
