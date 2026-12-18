# Verdict — compilation d’une candidate Preview SQLite

**Date :** 2026-12-18  
**Branche :** `cursor/sqlite-lot1-atomicity-7282`  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)

Aucune fusion. Aucune activation effective. Aucun bump `versionCode`. Aucune APK. Aucune modif base serveur production.

---

## État des trois blocages

| Blocage | Livré | Verdict |
| --- | --- | --- |
| Sync SQLite paginée (conflits / interrupt / reprise / doublons) | Protocole client + `MemoryLibrarySyncRemote` + hook engine | **GO technique** / **NO GO** serveur prod |
| Migration Preview derrière activation contrôlée | Flags OFF + hook `_layout` no-op + `android_preview_isolated` | **GO mécanisme** / **NO GO** activation |
| Qualification upgrade Preview | Harnais Node interrupt → resume → writes → sync → backup | **GO technique** / **NO GO** Pixel réel |

Rapports : [lot06-paginated-sync](./lot06-paginated-sync-report.md) · [activation](./preview-sqlite-activation.md) · [upgrade](./preview-upgrade-qualification.md)

## Preuves Node (cette passe)

35/35 verts sur sync paginée, activation Preview, upgrade, startup 02A ; suites Lot 06 gate / real migration / previewCompatibility déjà vertes en non-régression.

## Ce qui manque encore pour compiler une candidate « activation SQLite »

1. **GO Florian** pour basculer `PREVIEW_LIBRARY_SQLITE_MIGRATE` (et éventuellement `SYNC`) à `true` dans un binaire Preview isolé.  
2. **GO serveur** si sync cloud réelle (RPC Supabase) — aujourd’hui Memory only.  
3. **Campagne upgrade** sur install Preview personnelle (digests, froid, `.anychess`) — hors Node.  
4. **Bump `versionCode`** + signature Preview — explicitement hors périmètre.

## Verdict argumenté — compilation candidate Preview

| Option | Verdict | Motif |
| --- | --- | --- |
| Candidate Preview avec **SQLite activé** (flags true) | **NO GO** | Activation interdite ; serveur sync prod absent ; pas de preuve Pixel upgrade |
| Candidate Preview embarquant le code SQLite avec **flags OFF** (comportement actuel Preview) | **GO conditionnel** — seulement après GO Florian de *compilation* (pas d’activation) | Aucun changement de comportement runtime tant que les constantes restent `false` ; utile pour intégrer le code sous gates |
| Fusion / bump `versionCode` / APK maintenant | **NO GO** | Arrêt obligatoire respecté |

**Verdict global pour une candidate Preview à activation SQLite : NO GO.**

**Verdict pour poursuivre sous gates fermés / préparer une future candidate désactivée : GO technique** — attendre le GO compilation de Florian.
