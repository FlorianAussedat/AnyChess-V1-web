# Qualification finale V0.0.9 — candidate Preview

**Date :** 2026-12-18  
**GO :** qualification depuis `9aa6bb43` (tip documentaire ensuite `0a7048c0`)  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**Branche :** `cursor/sqlite-lot1-atomicity-7282`

Aucune fusion. Aucune activation Preview. Aucune compilation / distribution d’APK. Production Supabase non modifiée.

**Addendum (même jour, après `4e3dbeca`) :** le chemin Preview réel n’exige plus `fixture.02c` et n’emprunte pas Rehearsal. Les sources candidate sont **0.0.9 / vc31**. Les flags restent OFF. Les sections ci-dessous décrivent l’état de la qualification `9aa6bb43` / `4e3dbeca`.

Les qualifications Rehearsal déjà acquises ne sont **pas** rejouées.

---

## 1. Dernière Preview réellement distribuée

Référence retenue : **Preview 0.0.8 vc30**, pas une APK Rehearsal.

| Champ | Valeur vérifiée le 2026-12-18 |
| --- | --- |
| Release | [`v0.0.8-preview-9ee178c`](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-9ee178c) publiée 2026-12-12T07:16:20Z |
| APK | `AnyChess-Preview-0.0.8-vc30-9ee178c.apk` |
| SHA-256 APK | `9f19686708932a20ca82e623e492516e81a13b2567b1cc827daa1d2c47539573` |
| Package | `com.anychess.preview` |
| versionName / versionCode | `0.0.8` / **30** |
| App SHA | `9ee178cb2eef3069c3692650988bf7215ace9035` |
| Certificat SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |
| Schémas | v2 + v3 |
| Classement | `preview_compatible` |
| Release Preview ultérieure | **aucune** (vc29 = `ba36842`, 2026-12-11) |

Pin : [v009-preview-vc30-reference.json](./v009-preview-vc30-reference.json).  
`aapt` / `apksigner` / `sha256sum` recoupés sur l’APK retéléchargée. Provenance workflow run `48944916502`.

Les releases 0.0.9 plus récentes sont **Rehearsal** (`com.anychess.storage.rehearsal`) : autre package, autre certificat. Elles ne peuvent pas mettre à jour la Preview du Pixel.

---

## 2. Candidate compatible package + certificat historique

Identité **cible** (non compilée) :

| Champ | Candidate requise | Sources actuelles |
| --- | --- | --- |
| Package | `com.anychess.preview` | OK |
| Certificat | historique `83:CB:…:31:2C` via EAS `iojq1fDJAw` | prévu par `eas.json` preview `credentialsSource: remote` |
| versionCode | **31** (> 30 installé) | **encore 30** |
| versionName | **0.0.9** | **encore 0.0.8** |
| Flags SQLite | OFF pour une première candidate d’install | OFF |
| Branche de compile | ancêtre de `main` ou `major-update/0.0.8` | PR hors refs trusted |

Sans bump 30 → 31, Android refuse l’overlay. Une APK Rehearsal ne convient pas.

La candidate n’est **pas** produite dans cette passe : compile, bump et distribution restent soumis à GO.

---

## 3. Migration SQLite sur une vraie mise à jour

Objectif : overlay vc30 → candidate, bibliothèque existante conservée, puis migration.

| Preuve | Résultat | Portée |
| --- | --- | --- |
| Identité vc30 `preview_compatible` | PASS | APK distribuée |
| Harnais Node upgrade (KV → sqlite, interrupt, reprise) | PASS (acquis, non rejoué en campagne Rehearsal) | fixture `fixture.02c` |
| `maybeMigratePreviewLibrary` flag OFF → skip, backend `async_v1` | PASS (relu) | Node |
| Preview-like **sans** `fixture.02c` | `synthetic_only` | Node |
| Campagne émulateur CI `9aa6bb43` | `simulation_rehearsal` | **pas** un upgrade Preview |
| Overlay réel vc30 → candidate sur appareil | **non exécuté** | pas d’APK candidate, pas de Pixel ici |
| Conservation données sur vraie mise à jour Preview | **non observée** | idem |

Blocages code pour une migration réelle, même flags ON :

1. `migrationCoordinator` `android_preview_isolated` exige `PREVIEW_LIBRARY_SQLITE_MIGRATE` **et** `fixture.02c=isolated`.
2. `publishedStore` exige aussi le sceau `fixture.02c`.
3. `runStorageMigrations` : si `fixture.02c` est présent hors runtime Rehearsal → `StartupBlocked('interrupted')`.

Une install Preview Pixel vc30 n’a **pas** ce sceau. Tamponner le sceau bloquerait le démarrage. Donc **même une candidate compilée flags ON ne migrerait pas** la bibliothèque réelle.

Avec flags OFF (état actuel), un overlay futur conserverait le chemin KV : c’est la posture rollback « rester sur KV », **pas** une preuve de migration SQLite.

**Migration SQLite sur vraie mise à jour Preview : NO GO.** Conservation des données : seulement inférable si flags restent OFF et overlay identité-compatible ; non mesurée.

---

## 4. RPC Supabase production

Runbook : [library-sync-production-runbook.md](./library-sync-production-runbook.md).  
Sonde lecture seule : [v009-production-rpc-readonly.json](./v009-production-rpc-readonly.json).

- Production joignable ; aucune écriture.
- RPC / table bibliothèque **absentes**.
- RPC / tables score 13D **absentes** (écart déjà documenté pour vc30).
- Tables Lot 10/11 (`user_private_backups`, communauté) **absentes du cache** ; `user_documents` présente.
- Isolated CI auth réelle : acquis, non rejoué.

Compatibilité anciens clients : le DDL bibliothèque est additif. vc30 n’appelle pas ces RPC. Une candidate flags OFF non plus. Les clients déjà distribués restent sur le blob KV.

**Déploiement production : préparé, NO GO d’application.**

---

## 5. Autorisations compile / test Pixel

Liste complète : [v009-preview-pixel-authorizations.md](./v009-preview-pixel-authorizations.md).

Minimum pour **compiler** : GO bump vc31 + versionName 0.0.9 + SHA trusted + `EXPO_TOKEN` + keystore EAS `iojq1fDJAw` + dispatch Preview APK `publish_release=false`.

Minimum pour **tester sur Pixel** : GO install overlay **sans uninstall**, recette conservation, flags encore OFF.

Minimum pour **qualifier la migration SQLite** : en plus, correctif du sceau `fixture.02c` pour bibliothèque réelle, puis GO flags, puis backup + digests.

---

## 6. Peut-on produire la candidate Preview V0.0.9 ?

| Question | Verdict |
| --- | --- |
| Référence distribuée vc30 identifiée et revérifiée | **GO** |
| Identité candidate (package + cert) définie | **GO** documentaire |
| Sources prêtes à overlay vc30 (vc31 + 0.0.9) | **NO GO** — encore 30 / 0.0.8 |
| Compiler maintenant | **NO GO** — SHA non trusted, pas de GO bump/compile |
| Migration SQLite sur vraie mise à jour + conservation mesurée | **NO GO** |
| RPC production appliquées | **NO GO** (préparé seulement) |
| Produire / distribuer la candidate | **NO GO** |

**Verdict global : NO GO pour produire la candidate Preview V0.0.9.**

Ce qui manque avant un GO de production de candidate **d’install** (flags OFF, SQLite non activé) :

1. GO bump `versionCode` 31 et `versionName` 0.0.9  
2. Intégration du SHA sur une ref trusted **ou** GO d’élargir `TRUSTED_BRANCHES`  
3. GO compile Preview (sans publish)  
4. Verify APK `preview_compatible` vc31  

Ce qui manque **en plus** avant une candidate qui **active** SQLite :

5. Chemin de migration Preview **sans** sceau fixture, sans bloquer le startup  
6. Overlay réel + conservation mesurée  
7. GO flags  
8. GO RPC production si la sync paginée doit fonctionner hors isolé  

Arrêt pour validation. Aucune fusion, activation, compile ou distribution.
