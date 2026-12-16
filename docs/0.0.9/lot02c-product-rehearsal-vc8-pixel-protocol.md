# Protocole Pixel 8 Pro — Storage Rehearsal vc8

**APK :** [téléchargement direct](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc8/AnyChess-Storage-Rehearsal-0.0.9-vc8.apk)  
**SHA-256 :** `daf6ead1f5364fd5a08590cb7b9dbf9fdef0383e413b947be8a05789b8663e63`  
**SHA embarqué :** `3fdb770cec2c3e60a596c7003fee56b36e28eac4`  
**Package :** `com.anychess.storage.rehearsal` · **versionCode 8** · arm64-v8a  
**Certificat :** identique vc1–vc7 (`20:18:EA:7F:…:85:7F`)

Objectif : **créer** puis **restaurer** une vraie sauvegarde personnelle `.anychess` après le NO GO vc7 (`[unknown/unknown] library_page_required`). Distinguer create / transfert Android / restore.

## Installation

1. Conserver vc7 — **ne pas désinstaller**.
2. Installer vc8 **par-dessus**. Attendu : succès sans wipe.
3. Ouvrir → bandeau recette → console. Noter : versionCode **8**, backend `sqlite_v1`, SHA, **nombre de parties** affiché, taille de fixture si connue.

## A. Création (écran Mes sauvegardes)

1. Si la bibliothèque n’a encore subi aucune édition structurelle : déplacer une partie (sinon l’export peut encore passer par l’archive scellée).
2. Console → **Sauvegardes personnelles**.
3. Tap **Créer une sauvegarde**.
4. **Attendu create :**
   - pas de bandeau `createFailed` ;
   - pas de `[unknown/unknown] library_page_required` ;
   - pas de `[admission/unknown] local_storage` ;
   - nom `AnyChess-sauvegarde-….anychess`, ligne artifact / taille, phase transfer (`ok` / `cancelled` / `failed`).
5. Si le sélecteur SAF ou le partage s’ouvre : c’est le **transfert**, pas la création. Enregistrer **ou** annuler.
6. **Attendu si transfert annulé :** create reste visible.
7. **Attendu si transfert OK :** dialogue succès + fichier `.anychess`. Noter taille et nom.
8. Si KO : copier **toute** la ligne d’erreur (`[phase/code] detail`).

## B. Restauration du fichier créé

1. Drift : renommer une partie (ex. `Vc8-Drift`).
2. **Restaurer** le `.anychess` créé à l’étape A.
3. Confirmer l’aperçu.
4. **Attendu :** le titre drift disparaît / revient à l’état exporté ; console « Prêt » ; pas `sqlite_handle_expired` ; Restore pending = non.
5. Console → **Vérifier après réouverture** → Intégrité ok.

## C. Contrôle console (optionnel)

Bouton console **Personal .anychess** : create → drift → restore → verify. Ne remplace **pas** le tap **Créer** de l’écran Sauvegardes.

## Preuves déjà acquises (avant Pixel vc8)

| Preuve | Source |
| --- | --- |
| RCA vc7 : fallback workspace OK ; `snapshot()` après mutation hors budget | code + reproduction Node lab 1001 / rehearsal 5000 |
| Create 1001 parties mutées, snapshot toujours refusé | test Node Pixel vc7 round-trip |
| Pagination dossiers > 25 | test Node folder pages |
| Diagnostic `library_page_required` | test `backupFailure` |
| Typecheck mobile | `pnpm typecheck` |

## Hypothèses (non validées Pixel vc8)

- Le Pixel a une bibliothèque mutée hors budget snapshot (fixture 5 000 ou corpus > 1 000 lignes / 8 Mio).
- L’export paginé tient en mémoire sur Pixel pour la taille actuelle.

## Validations restantes

- Create Pixel écran Sauvegardes (priorité 1), y compris si fixture 5 000.
- Transfert Android réel **ou** annulation documentée.
- Restore Pixel du fichier créé + intégrité.
- Mise à jour vc7 → vc8 sans wipe.

## Interdits

- Ne pas désinstaller (wipe).
- Ne pas installer Stable / Preview / Storage Lab sur les mêmes données.
- Ne pas activer SQLite produit, ne pas fusionner #233, pas de migration données réelles.

## Clôture

Noter OK/KO pour A (create), transfert, B (restore). Joindre SHA APK, photos, message d’erreur **complet** si KO. Noter aussi le nombre de parties affiché en console.
