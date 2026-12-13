# Storage Lab vc4 — Cause racine `unreadable` (migration native)

## Symptôme (Pixel 8 Pro, vc3, git `d77da59…`)

Trois rapports (0 / 100 / 100) identiques :

- `migrate_happy` → `Error: unreadable` (~120 ms)
- `disk_full_preflight` → `unreadable` (jamais `disk_full`)
- `corrupt_source` → marqué **passed** avec détail `unreadable` (faux positif)
- aucun digest / integrity / durée de migration

Le démarrage indépendant (`storageLab/entry`) est validé — hors scope de cette correction.

## Cause démontrée

1. `sha256Hex` (`personalBackup/integrity.ts`) utilisait `crypto.subtle` puis `import('node:crypto')`.
2. Sous Hermes (RN 0.81 / Expo 54) : **TextEncoder présent**, **`crypto.subtle` absent**, **`node:crypto` absent**.
3. Échec → `throw new Error('sha256_unavailable')`.
4. `safeFailure` ne liste pas ce code → **`unreadable`**.
5. Preuve croisée : une source `{bad` devrait produire `corrupt` après hash ; sur Pixel elle produisait `unreadable` **avant** le parse JSON → le hash plantait en premier.
6. Bundle vc3 : **aucun** `expo-crypto` ; chemin `node:crypto` / subtle non utilisable sur appareil.

Autres pistes (transactions SQLite, identité guest, KV mémoire) : non retenues — l’échec est immédiat, indépendant de la taille, et `corrupt_source` ne peut pas atteindre `corrupt`.

## Correctif vc4

- Adaptateur **Expo Crypto** (`lib/personalBackup/sha256Expo.ts`) + ordre WebCrypto → Expo → `node:crypto`.
- Empreintes UTF-8 identiques (vecteurs empty / ASCII / accents / emoji / unicode / 4k).
- Diagnostics lab (`labCapture`) : phase, fonction, message/stack anonymisés, autotest SHA, APIs, durée, curseur.
- Matrice : `corrupt` strict ; résultats par taille ; `generate_library` vérifié ; `session.db` via getter après `reopen` ; integrity recalculée depuis données relues ; prévol disque natif (64 octets réservés à la saturation) ; libellés android / node_only / manual.
- Bouton **Vérifier l’environnement Android** (rapport exportable sans migration).
- `versionCode` **4**, même package / certificat.

## Validation

| Contrôle | Résultat |
| --- | --- |
| Tests Node Storage Lab | voir livraison |
| Typecheck mobile | OK |
| Inspection bundle vc4 | `expo-crypto` / `sha256Expo` présents ; entry lab inchangée |
| Émulateur / Pixel dans cet env | **non** (pas de KVM) — revalidation Pixel requise |

## Hors scope

#230/#231 brouillon · pas d’activation · pas de Supabase · Stable/Preview inchangés · pas de lot 03.
