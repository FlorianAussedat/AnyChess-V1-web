# Protocole Pixel 8 Pro — Storage Rehearsal vc7

**APK :** [téléchargement direct](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc7/AnyChess-Storage-Rehearsal-0.0.9-vc7.apk)  
**SHA-256 :** `a62a60580fe1618cc59327b5261c71e633dc64e37c62ed0d8df3e930f693d7cb`  
**SHA embarqué :** `78fd1dfd69881b86c850498b8efe093a1d99e010`  
**Package :** `com.anychess.storage.rehearsal` · **versionCode 7** · arm64-v8a  
**Certificat :** identique vc1–vc6 (`20:18:EA:7F:…:85:7F`)

Objectif de cette recette : **créer** puis **restaurer** une vraie sauvegarde personnelle `.anychess`. Distinguer create / transfert Android / restore.

## Installation

1. Conserver vc6 — **ne pas désinstaller**.
2. Installer vc7 **par-dessus**. Attendu : succès sans wipe.
3. Ouvrir → bandeau recette → console. Noter : versionCode **7**, backend `sqlite_v1`, SHA, parties synthétiques.

---

## A. Création (écran Mes sauvegardes)

1. Console → ouvrir **Sauvegardes personnelles**.
2. Tap **Créer une sauvegarde**.
3. **Attendu create :**
   - pas de bandeau `createFailed` ;
   - pas de `[admission/unknown] local_storage` ;
   - pas de `consumer_suspended` brut ;
   - apparaît : nom `AnyChess-sauvegarde-….anychess`, ligne artifact / taille, phase transfer (`ok` / `cancelled` / `failed`).
4. Si le sélecteur de dossier Android (SAF) ou le partage s’ouvre : c’est le **transfert**, pas la création. Tu peux enregistrer le fichier **ou** annuler.
5. **Attendu si transfert annulé :** create reste visible ; meta « dernière sauvegarde fichier » peut rester « aucune » tant que le transfert n’est pas un enregistrement vérifié.
6. **Attendu si transfert OK :** dialogue succès + fichier `.anychess` sur le stockage choisi. Ouvrir / noter taille et nom.
7. Si KO : copier **toute** la ligne d’erreur (`[phase/code] detail`). Ne pas se contenter du message utilisateur.

## B. Restauration du fichier créé

1. Introduire un drift : renommer une partie (ex. `Vc7-Drift`).
2. **Restaurer** le `.anychess` créé à l’étape A (fichier enregistré, ou le même fichier si tu l’as sauvegardé).
3. Confirmer l’aperçu.
4. **Attendu :** le titre drift disparaît / revient à l’état exporté ; console « Prêt » ; **pas** `sqlite_handle_expired` ; Restore pending = non ; écriture OK.
5. Console → **Vérifier après réouverture** → Intégrité ok.

## C. Contrôle console (optionnel, distinct de A/B)

1. Bouton console **Personal .anychess** : create → drift → restore → verify (chemin interne, **sans** picker Android).
2. Sert à recouper A/B ; ne remplace **pas** le tap **Créer** de l’écran Sauvegardes.

---

## Preuves déjà acquises (avant Pixel vc7)

| Preuve | Source |
| --- | --- |
| RCA vc6 : `local_storage` masquait `consumer_suspended` | code + tests Node wrap/cause |
| Create écran Sauvegardes sur émulateur | Maestro E `a82e34c` / `fbd48a0` : UI `AnyChess-sauvegarde-….anychess` · `8.8 Ko` · `transfer:cancelled` · pas `local_storage` |
| Round-trip `.anychess` publié | tests Node `publishedPersonalBackupRoundTrip` |
| Typecheck mobile | `pnpm typecheck` vert après annotations |

## Hypothèses (non validées Pixel vc7)

- Le fallback `workspaceBackup` s’exécute sur Pixel après le correctif d’admission (plus de wrap `local_storage`).
- `refresh()` ne réécrit plus l’erreur de create.
- Le transfert SAF/Share Pixel peut être annulé **sans** infirmer la création.

## Validations restantes (cette recette)

- Create Pixel écran Sauvegardes (priorité 1).
- Transfert Android réel (fichier `.anychess` lisible) **ou** annulation documentée.
- Restore Pixel du fichier créé + intégrité.
- Mise à jour vc6 → vc7 sans wipe.

Maestro A–E complet : **jalon de stabilisation**, pas bloquant pour ce retour Pixel.

## Interdits

- Ne pas désinstaller (wipe).
- Ne pas installer Stable / Preview / Storage Lab sur les mêmes données.
- Ne pas activer SQLite produit, ne pas fusionner #233, pas de migration données réelles.

## Clôture

Noter OK/KO pour A (create), transfert, B (restore). Joindre SHA APK, photos, message d’erreur **complet** si KO.
