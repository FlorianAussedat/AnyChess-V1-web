# Storage Lab vc5 — `workspace_changed` à la réouverture

## Symptôme (Pixel 8 Pro, vc4, git `bdf53be…`)

Autodiagnostic :

- `sha256_utf8` **passed** (expo-crypto, 6 vecteurs) — correctif SHA validé
- `sqlite_tx_reopen` **failed** — `workspace_changed`
- Matrice de migration non lancée

## Cause démontrée

`openNativeStorageLab()` appelait **toujours** `recordWorkspace(db, null, owner, null)`.

`recordWorkspace` avec `expected === null` n’accepte qu’un contrôle absent. Après une première ouverture (ou un `reset` suivi d’une réouverture `reset: false`), le contrôle existe → `workspace_changed`.

Preuve croisée : `envProbe` fait `reset: true` puis `reset: false` via le même helper — exactement le scénario Pixel.

`deleteDatabaseAsync` était aussi avalé silencieusement (`.catch(() => {})`), masquant un reset incomplet.

## Correctif

- `labWorkspace.ts` : `createLabWorkspace` / `reopenLabWorkspace` / `switchLabWorkspace`
- Création uniquement si le contrôle est absent ; réouverture = vérification owner / pending / epoch / sceau **sans** `recordWorkspace` (pas d’incrément d’époque)
- Reset : échec explicite si suppression impossible ou contrôle encore présent
- `session.reopen()` : réouverture physique + re-vérification, sans ré-init
- Autodiagnostic granulaire + `kv_asyncstorage` distinct de `kv_memory`
- `recordWorkspace` produit / A→B→A **inchangés**

## Livraison

versionCode **5**, même package / certificat / entrée JS. Voir livraison APK.
