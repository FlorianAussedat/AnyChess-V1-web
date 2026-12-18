# Migration réelle — bibliothèques AsyncStorage non synthétiques

**Date :** 2026-12-18  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**SHA de référence Lot 03 :** `ef449ca0`  
**Ordre :** [sqlite-integration-order.md](./sqlite-integration-order.md)

Aucune activation Preview/production. Aucune fusion. Aucun bump `versionCode`. Aucune APK.

---

## Objectif

Prouver la copie journalée d’une bibliothèque **construite comme un produit** (via `GameLibraryStore` / PGN réels), pas seulement via le synthéteur `library(n)` du Lab, tout en conservant les sources KV et les gardes `synthetic_only`.

## Livrable code

| Élément | Rôle |
| --- | --- |
| `migrateExistingLibrary.ts` | Entrée nommée produit : `probeExistingLibrary` + `migrateExistingLibrary` → même moteur que `migrateSynthetic` |
| Gardes | Inchangées : Node + MemoryKV + `fixture.02c`, ou Storage Lab / Product Rehearsal. Preview/Dev/Stable → `synthetic_only` |

## Preuves automatisées (`realMigration.test.ts`)

| Cas | Résultat |
| --- | --- |
| Import PGN via `GameLibraryStore` puis migration | PASS — 2 parties publiées `sqlite_v1`, digests/ids préservés |
| Encodage shared-document | PASS — source KV intacte après publish |
| Absence de sceau fixture | PASS — refuse `synthetic_only` |
| Ne jamais publier (rollback posture) | PASS — reste `async_v1`, sync blob encore prêt |

## Ce qui n’est pas activé

- Aucun appel depuis le démarrage Preview/Dev/Stable.
- Aucun nettoyage automatique des sources.
- Espaces stationnés / archives disque : inventoriés, non migrés (protocole 02C inchangé).
- Remplacement de `synthetic_only` pour un profil Preview isolé : **design seulement** — exigerait un GO distinct avant tout branchement startup.

## Verdict étape

**GO technique** (harnais Node + gates fermés).  
**NO GO** activation / upgrade Preview en place.
