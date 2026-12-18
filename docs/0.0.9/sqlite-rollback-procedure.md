# Procédure de retour arrière SQLite (sûre)

**Date :** 2026-12-18  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)

Objectif : pouvoir rester sur KV / ne pas publier / récupérer via archives sans dual-write improvisé.

---

## Principes

1. **Ne pas activer** SQLite sur Preview/Stable tant que migration réelle + Lot 06 + compatibilité ne sont pas validés (GO Florian).  
2. **Conserver les sources** AsyncStorage après toute copie journalée — aucun nettoyage auto.  
3. **Pas de dual-write** permanent entre KV blob et SQLite.  
4. Après `sqlite_v1` publish, le blob KV n’est plus le chemin consommateur (`consumer_suspended`).

## Procédures

### A — Rester sur KV (défaut Preview aujourd’hui)

1. Ne pas appeler `migrateExistingLibrary` / `migrateSynthetic` depuis le démarrage produit.  
2. Gardes : `ANDROID_PRODUCT_REHEARSAL=false`, absence de `fixture.02c` hors Lab/Rehearsal → `synthetic_only`.  
3. Vérifier `probeLibrarySyncReadiness` → `ready: true` et `libraryRoute.backend === async_v1`.

**Preuve Node :** `realMigration.test.ts` — « rollback posture: async_v1 stays… ».

### B — Interrompre avant publication

1. Si le journal de migration est ouvert sans `publication_proof`, le backend actif reste `async_v1`.  
2. Conserver la source KV ; reprendre ou abandonner selon le coordinateur 02C.  
3. Ne pas ouvrir les écrans produit sur une génération préparée non publiée.

### C — Après publication (Rehearsal / futur Preview isolé)

1. **Ne pas** tenter de « repasser » `active_backend` à `async_v1` à la main.  
2. Récupération supportée : sauvegarde personnelle `.anychess` via **port workspace** (`workspaceBackup` / restore) — pas `createPersonalBackup` legacy.  
3. Archives immuables `archive.*` restent la preuve historique de l’import ; les éditions scellent des mutations sans réécrire l’archive.  
4. Cloud : blob `gameLibrary` suspendu (`library_sync_not_ready`) jusqu’au protocole Lot 06.

### D — Installation Preview non activée (candidate future)

1. Ship du code SQLite **avec gates fermés** = pas d’activation.  
2. En cas de doute : désinstaller n’est **pas** requis si SQLite n’a jamais publié ; sinon restaurer depuis `.anychess` / support.  
3. Tout bump `versionCode` / activation = GO explicite séparé.

## Checklist GO/NO GO avant activation

- [ ] Migration réelle prouvée sur copie isolée (digests, source intacte)  
- [ ] Lot 06 : soit protocole paginé prêt, soit décision d’activer **sans** sync bibliothèque cloud  
- [ ] Rollback A–C rejoués sur le binaire candidat  
- [ ] Matrice compatibilité verte  
- [ ] GO Florian explicite  

## Verdict étape

**GO** procédure documentée + preuves Node de posture « rester sur KV ».  
**NO GO** un-publish automatique post-`sqlite_v1` (volontairement absent).
