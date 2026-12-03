# Ouvertures — architecture SQLite native (0.0.8)

**Branche :** `cursor/openings-sqlite-storage-4ccb` → `major-update/0.0.8`  
**Statut :** validation code + suite mobile ; SQLite natif à confirmer sur Pixel (Preview vc17).

## Décision produit

L’utilisateur Preview accepte explicitement de **perdre les données locales** d’ouvertures / stats / maîtrise de la Preview 0.0.8 au profit d’une architecture saine.  
Pas de dual-read, pas de migration progressive des anciens blobs AsyncStorage.

## Architecture

| Couche | Rôle |
|--------|------|
| **SQLite** (`anychess_openings_v1.db`) | Source de vérité : dossiers, fichiers PGN, projections sync, docs stats |
| **`SqliteRepertoireStorage`** | `RepertoireService` load/save transactionnels |
| **`OpeningsCorpusKeyValueStorage`** | Façade KV : clés corpus → SQLite ; reste → AsyncStorage |
| **AsyncStorage** | Préférences, session cloud, non-corpus ; **plus** le corpus ouvertures |

Schéma : `folders`, `files` (PGN inclus), `sync_deleted`, `kv_docs` (index stub + bodies + stats), `meta`.

Après chaque save répertoire, projection sync :
- `anychess.repertoire.v2` stub (sans PGN inline)
- `anychess.repertoire.body.{id}.v1` enveloppes

La sync cloud continue de lire/écrire via KV ; la façade redirige vers SQLite. **Aucune suppression distante** dans cette PR.

## Reset local (schema v1 → v2)

Au premier lancement :

1. Suppression des clés AsyncStorage locales : repertoire (+ bodies), openingStats, mastery, enrichments.
2. SQLite corpus vide.
3. Conservés : Vosk embarqué, préférences appareil, session cloud, backups locaux non listés comme corpus (et données **distantes**).

## Tests automatisés

- Volume 1 000 / 5 000 / 10 000 lignes (Memory SQL driver)
- Rollback transactionnel (`SQLITE_FULL` simulé)
- Création dossier + import batch
- Stats meta via façade SQLite
- Migration schema v2 wipe ciblé

## Tests Android natifs (checklist)

1. Installer Preview antérieure → update par-dessus build SQLite (même package/cert).
2. Au premier lancement : répertoire ouvertures vide (attendu).
3. Créer dossier Blancs « Italian » → OK.
4. Import PGN 11+ lignes → bilan affiché ; données présentes après cold start.
5. Mode avion : créer / importer / lire.
6. Compte → Synchroniser : pas d’effacement distant ; push éventuel depuis SQLite.
7. Stress import volumineux (si possible).

## Risques restants (signalés)

| Risque | Mitigation |
|--------|------------|
| Anciennes données locales Preview perdues | Accepté explicitement |
| Sync cloud historique vs local vide | Local repart de zéro ; remote intact |
| Memory SQL ≠ SQLite natif | Validation obligatoire sur Pixel 8 Pro (vc17) |
| Autres volumes AsyncStorage (parties, traductions, workspaces cloud) | Hors corpus ouvertures ; surveiller via diagnostic Compte |

## AsyncStorage restant (hors corpus ouvertures)

Toujours en AsyncStorage (volontairement) :

- préférences appareil, session cloud, workspaces / backups cloud
- bibliothèque de parties / analyses
- traductions de commentaires PGN + file d’attente
- avatars / clés non corpus

Le diagnostic Compte (cause anonymisée #178) reste utile pour ces volumes. Le corpus ouvertures (répertoire, bodies, stats, mastery, enrichments) ne doit plus y grossir.

## Non-objectifs

- Pas de merge `main`
- Pas de modification Dev packaging
- Pas de changement des règles pédagogie / SRS (seule la persistence locale du corpus change)
