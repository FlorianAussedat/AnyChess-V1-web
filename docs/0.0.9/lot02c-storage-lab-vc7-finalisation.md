# Storage Lab vc7 — Finalisation du laboratoire de recette native

## Identité

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storagelab` |
| versionCode | **7** |
| Entrée | `storageLab/entry.js` (inchangée) |
| Certificat | CN=AnyChess Storage Lab · `ea287e0c…6f07` (identique vc1–vc6) |
| SHA Git embarqué | `343eed9f1eb85f332a5df3f6a9dde9d32cca2aa3` |
| APK | [storage-lab-vc7](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc7) |
| SHA-256 APK | `14c510cdf82a2f7553710f341c30b9695bf72135bcfee6828413e771918f70f7` |

Acquis vc6 (Pixel 8 Pro, SHA `0b030c8…`) **conservés** — aucun mécanisme validé remis en cause.

## A · Sélection des volumes

- `resolveExactMatrixSizes(n) → [n]` pour les cinq tailles.
- Affichage explicite « Volume réellement testé ».
- Confirmation Alert pour n ≥ 1000.
- Préflight disque + sonde mémoire (`budgets.ts`) avant lancement.
- Progression réelle : phase / lot / curseur (`onProgress`).
- Tests de non-régression : `sizesBudgets.test.ts`.

## B · Recette après interruption physique

- Preuves durables avant hold (`ForcedCloseProof` en AsyncStorage).
- `shareReport` exporte le rapport **consolidé** (env + matrice + force-stop).
- Reprise : même `operation_id`, curseur durable, compteurs, digests, absence de duplication, intégrité après réouverture.
- Bouton « Reprendre + hold » pour interruptions successives.
- Distingué explicitement des pannes simulées (`disk_full`).

## C · Matrice native

Portés sur Android (moteur isolé + données synthétiques) :

- `incomplete_source`
- `owner_switch_aba`
- `consumer_suspended_under_lock`
- `synthetic_backup_roundtrip`

Libellés UI : **moteur isolé** ≠ intégration consommateurs produit AnyChess.

## D · Instrumentation mémoire / disque

- Module natif `storage-lab-memory` (`StorageLabMemory`) — PSS via `ActivityManager.getProcessMemoryInfo`.
- Échantillonnage pendant migration ; **pic observé ≠ max absolu garanti**.
- Avant / après : PSS, disque libre, tailles SQLite / WAL / SHM / journal.
- Détection textuelle CursorWindow.
- Budgets documentés ; sans sonde → mémoire **failed / not_run** (jamais présentée comme validée).

## E · Ergonomie

- Matrice automatisable sur la taille exacte sélectionnée.
- Historique AsyncStorage.
- Rapport consolidé + validations restantes.

## F · Validation hors Pixel

| Contrôle | Résultat |
| --- | --- |
| `test:storage-lab` | **49/49** |
| Typecheck | OK (fichiers lab) |
| Bundle | `StorageLabMemory`, `resolveExactMatrixSizes`, scénarios portés ; pas d’`expo-router/entry` ; pas de remap ≥1000 |
| Certificat | = vc6 |

**Limite :** pas de `/dev/kvm` — force-stop physique et gros volumes restent à valider sur Pixel.

## Hors scope

#230 / #231 brouillon · pas de migration réelle · pas de purge · pas de Supabase · Stable/Preview inchangés · pas de lot 03.
