# Protocole Pixel 8 Pro — Storage Rehearsal vc5

**APK :** [téléchargement direct](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc5/AnyChess-Storage-Rehearsal-0.0.9-vc5.apk)  
**SHA-256 :** `e59780c6a829f10745b3f0d4505b65b326e4c1c7eff7dce019cd39c245f840d7`  
**SHA embarqué :** `c6badb4b4b96d3fb4f09af1073ba5d776d47e90f`  
**Package :** `com.anychess.storage.rehearsal` · **versionCode 5** · arm64-v8a

## Avant de commencer

1. Conserver l’install **vc4** si présente — **ne pas désinstaller**.
2. Installer vc5 **par-dessus** (mise à jour). Attendu : succès sans wipe.
3. Ouvrir l’app → bandeau recette rouge visible → console via bandeau / deep link.
4. Dans la console, noter : Backend `sqlite_v1`, Parties / Dossiers, SHA = `c6badb4…`, Intégrité.

---

## Scénarios A–E (attendu)

### 1. A — Premier boot / accueil
1. Depuis un état cold (ou après clear uniquement si install neuve — **éviter** sur appareil déjà en recette).
2. Lancer l’app.
3. **Attendu :** écran d’accueil produit (`home`), bandeau rehearsal, **pas** « Stockage protégé », **pas** écran recovery permanent.

### 2. B — Second lancement
1. Quitter l’app (Home), relancer.
2. Ouvrir la console.
3. **Attendu :** même package, génération présente, parties synthétiques toujours là (pas de reset silencieux).

### 3. C — Bibliothèque / rename / prefs / openings
1. Console → **Bibliothèque / dossiers** → `root` → `child` → ouvrir une partie haute (ex. Rehearsal 99).
2. **Attendu :** lecteur / workspace avec coups visibles (pas plateau vide / erreur import).
3. Revenir, **renommer** une partie → titre mis à jour.
4. Console → **Préférences** : écran paramètres visible ; lien sauvegardes présent.
5. Console → **Ouvertures / score** : hub openings visible.
6. **Attendu :** parcours sans crash ; données synthétiques seulement.

### 4. D — Persistance après arrêt forcé
1. Bibliothèque → renommer une partie en marqueur unique (ex. `D-Persist-98`).
2. Noter le PID si possible (`adb shell pidof com.anychess.storage.rehearsal`).
3. Paramètres Android → Applications → Storage Rehearsal → **Forcer l’arrêt**.
4. Relancer l’app → bibliothèque → même dossier.
5. **Attendu :** le titre renommé **persiste** ; console → **Vérifier après réouverture** → Intégrité ok / message Verify OK.

### 5. E — Sauvegarde / restauration
1. Console → **Sauvegardes personnelles** : écran statut + boutons Créer / Restaurer visibles.
2. Console → **Sauvegarde personnelle (méta)** → OK.
3. Console → fixture **20** puis **100** (restauration réelle via chemin workspace).
4. Console → **Restauration (même fixture)** → OK ; parties = 100.
5. **Restauration fichier réelle (Pixel) :**
   1. Depuis un autre appareil / export précédent, ou Créer une sauvegarde `.anychess` via l’écran Sauvegardes (si le partage fichier aboutit).
   2. Sur Pixel : Sauvegardes → **Restaurer** → choisir le fichier → confirmer l’aperçu.
   3. **Attendu :** inventaire cohérent ; pas de sync cloud ; pas d’écriture hors sandbox rehearsal.
6. Console → **Exporter / partager le rapport** → JSON consolidé anonymisé (console + verify + frontiers).

---

## Stockfish (moteur)

1. Ouvrir une partie → onglet **Analyse** (AnyLyseur).
2. Lancer une analyse courte.
3. **Attendu :** moteur natif répond (pas message « indisponible » lié à ABI) ; eval / lignes apparaissent.  
   *Note CI x86 : Stockfish absent — ici ARM64, opérationnel.*

## Vosk (dictée)

1. **Préférences** → activer voix si besoin → **Tester la voix** / parcours dictée d’un coup.
2. Diagnostic Vosk (Paramètres) si disponible.
3. **Attendu :** modèles fr/en chargés ; pas de crash mic ; dictée offline possible.

---

## Rapport consolidé

1. Console → enchaîner Verify puis **Exporter / partager le rapport**.
2. **Attendu :** fichier JSON `anychess.product-rehearsal.report.v1` avec `console` (SHA, versionCode 5, backend, counts, integrity) + `lastVerify` + frontiers ; **sans** PGN / emails / tokens.
3. Conserver ce fichier avec photos des étapes A–E.

## Interdits pendant la recette

- Ne pas installer Stable / Preview / Storage Lab pour « comparer » sur les mêmes données.
- Ne pas activer SQLite sur un compte / package produit.
- Ne pas fusionner PR #233.
- Ne pas lancer lot 03 / sync Supabase (cloud déjà off).

## Clôture

Noter : OK / KO par numéro ; joindre SHA APK, photos, rapport JSON. Toute KO bloquante → ne pas demander activation.
