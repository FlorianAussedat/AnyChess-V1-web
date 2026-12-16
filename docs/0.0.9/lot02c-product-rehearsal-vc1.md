# 02C · Storage Rehearsal vc1 — livraison APK isolée

Autorisation explicite Florian : construire uniquement l’APK de recette produit isolée. Aucune migration réelle, aucun merge, aucune Preview, aucun bump Stable/Preview/Lab, Storage Lab vc13 inchangé.

## Artefact

| Champ | Valeur |
| --- | --- |
| Nom | AnyChess Storage Rehearsal |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | `1` |
| Architecture | `arm64-v8a` (Pixel 8 Pro) |
| Fichier | `AnyChess-Storage-Rehearsal-0.0.9-vc1.apk` |
| SHA-256 APK | `3034c02fec8460b91072636183e0e1d916cae1260547ba64775c57b2ae5ca5d5` |
| Certificat SHA-256 | `20:18:EA:7F:58:52:F3:CD:D1:A0:1A:23:39:6A:E4:F1:CB:4B:BE:34:B5:09:B0:1B:A0:81:FB:7B:8B:D1:85:7F` |
| Alias | `anychess-rehearsal` |
| Git SHA embarqué | `da2bb4fcfdeb75384ffc49d879c8a38d0ab4608b` (ancêtre de départ `47d8f248573fedac9d6e3ee9de2120925684a19d`) |
| Profil | `eas.json` → `rehearsal` (build local `assembleRelease`, équivalent profil : APK, arm64-v8a, `withoutCredentials`, sans Dev Client) |
| Tag prérelease | `v0.0.9-storage-rehearsal-vc1` |
| Lien release | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.9-storage-rehearsal-vc1 |
| Lien APK direct | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc1/AnyChess-Storage-Rehearsal-0.0.9-vc1.apk |
| Protocole Pixel | [lot02c-product-rehearsal-pixel-protocol.md](lot02c-product-rehearsal-pixel-protocol.md) |
| PR | [#233](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/233) (brouillon conservé) |

## Preuves d’isolation (APK réelle)

| Contrôle | Résultat |
| --- | --- |
| applicationId | `com.anychess.storage.rehearsal` |
| allowBackup | `false` |
| updates | `enabled: false` |
| Dev Client | exclu (`autolinking.exclude` + plugins sans expo-dev-client) |
| Bundle JS autonome | `assets/index.android.bundle` présent (~8,7 Mo) |
| Hosts / anon Supabase produit | absents du bundle (scan `strings`) |
| `extra.productRehearsal` / `supabaseDisabled` / `cloudSyncDisabled` | `true` |
| Hydrate cloud au boot | court-circuité si runtime rehearsal |
| Metro rehearsal | n’injecte / ne récupère plus les `EXPO_PUBLIC_SUPABASE_*` |
| Signature | keystore dédié rehearsal (stable pour futures vc) |
| Lab / Stable / Preview | packages et versionCodes non touchés |

## Tests rejoués avant build

| Contrôle | Résultat |
| --- | --- |
| `tsc --noEmit` | OK |
| `test:game-library-sqlite` | 120/120 |
| variants + pass6 rehearsal | 13/13 |
| coordination / score / prefs / startup+guest ciblés | 107/107 |
| `test:storage-lab` | 92/92 (env propre ; 2 faux positifs si `ANYCHESS_VARIANT=rehearsal` pollue le shell) |
| Metro Android rehearsal | export OK, sans host produit |
| Metro Android principal | export OK (~9,64 Mo) |

## Fonctionnalités accessibles dans l’APK

- Écrans produit : bibliothèque, dossiers, recherche, lecteur, analyseur, ouvertures/score, préférences, sauvegardes.
- Console `/rehearsal` : fixtures 100/1000/5000, frontiers physiques, verify, rapport anonymisé, disque libre, SHA/package.
- Session synthétique invité, SQLite publié via parcours restore réel.

## Limitations vc1

- Reprise workspace depuis l’écran de démarrage produit : **absente** (documentée ; pas de reset silencieux).
- Validation physique Android : **en attente de Florian**.
- Build EAS cloud : non exécuté ; artefact produit en local selon le profil `rehearsal` (même cible APK arm64).
- Permission `INTERNET` encore déclarée par le template Expo ; les clients distants réels sont coupés runtime + bundle sans credentials produit.

## Verdict

- Construction APK isolée : **réalisée**.
- Validation physique Android : **en attente de Florian**.
- Activation réelle : **interdite**.
- Lot 02C : **ouvert**.
