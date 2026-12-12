# Recette HTTP staging 13D · preuves GHA

**Décision · NO GO production** jusqu’à sauvegarde production restaurable + contrôles bloquants restants.  
Périmètre : validation **HTTP Node** (Auth / PostgREST / RPC / SQLite en mémoire sur le runner). **Ce n’est pas** une recette Android / APK / appareil.

## Provenance exacte

| Élément | Valeur |
|---|---|
| SHA recette (checkout immuable) | `b6af7d15329f6184319342e5d4e6c899c4410bd9` |
| Workflow YAML (branche `main`) | merge allowlist `9ce652c06fbcf8b5a3e5abf4c3b7068540330c6e` |
| Projet staging | `ennjmfxmjqkxqmjazqqy` |
| Smoke seul | run [48958602698](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/48958602698) · `bench=0` · exit 0 |
| Smoke + bench | run [48959785225](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/48959785225) · `bench=1` · exit 0 · artifact `16610931315` |
| Script | `scripts/lot13d-supabase-smoke.mjs` avec `LOT13D_HOSTED_STAGING=ennjmfxmjqkxqmjazqqy` |
| Artifacts redactés annexés | `docs/lot13d/evidence/smoke-48958602698/` · `docs/lot13d/evidence/bench-48959785225/` |

Les `meta.txt` des artifacts confirment `recipe_sha=b6af7d…`, `approved_allowlist=b6af7d…`, `staging_project=ennjmfxmjqkxqmjazqqy`.

### Réconciliation ChatGPT · tableau `events` du banc

Au SHA exécuté, la boucle de seed est :

```text
const events = [];
const seed = (index) => { … insert.run(…); return event; };
for (let index = 0; index < count; index++) events.push(seed(index));
```

Donc `events` **est** alimenté (push du retour de `seed`). Les assertions du même run le confirment :

- `select count(*) from score_events` = `count` puis `count + 1` après incrément ;
- `decoded.envelope.scoreJournal.events.length === count` après export/sauvegarde HTTP ;
- métriques `exportAttachmentBytes` cohérentes avec ~233 octets/événement à 100k (`23347729`).

Aucune divergence entre code checkouté et artifact : le libellé stdout « Auth et PostgREST **locaux** » est un message historique du script ; le run est bien **hébergé** (`LOT13D_HOSTED_STAGING` + origine staging exclusive).

## Couverture réelle (HTTP Node)

Validé sur staging hébergé :

1. Auth signup / password grant (comptes `lot13d-*@example.test`)
2. RPC score `append` / `pull` (idempotence, pagination cursor, génération stale → 400)
3. Isolation inter-comptes score (append/pull → 403)
4. Mutations table `opening_score_events` filtrées (DELETE/PATCH owner + tiers) → refus SQL `401|403` + **`42501` obligatoire** ; journal intégral inchangé
5. Documents privés + sauvegardes privées (insert owner, lecture vide pour tiers)
6. Génération / remplacement workspace (409 stale, publication, replace with score, concurrence)
7. Communauté RPC + adapter applicatif via PostgREST (publish, catalogue, FEN, import partiel/complet, provenance, version, signalement, retrait)
8. CAS publication → 409
9. Banc transfert journal A/B + incrément + export backup gzip + POST/GET/DELETE `user_private_backups` (1k / 10k / 100k) — **uniquement** run `48959785225`

Non couvert :

- APK / Preview / parcours UI Android
- Perte de réponse après commit côté client mobile (A/B/C applicatifs sur appareil)
- Dump / restauration production
- Accès `service_role` / SQL direct production

## Métriques banc HTTP (run 48959785225)

| Journal | A (ms) | B (ms) | Incrément (ms) | Up incr. (o) | Down incr. (o) | RSS pic (Mio) | Export compressé (o) | Backup HTTP+valid. (ms) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 000 | 8 047 | 2 649 | 1 394 | 317 | 542 | 177,22 | 13 315 | 1 554 |
| 10 000 | 50 680 | 15 589 | 1 347 | 320 | 548 | 231,50 | 161 775 | 2 535 |
| 100 000 | 287 049 | 140 999 | 1 456 | 323 | 554 | 459,37 | 1 638 183 | 3 333 |

Pages RPC à 100k : 801. Upload A ≈ 23,4 Mio ; download B ≈ 46,7 Mio (JSON PostgREST).

## Stderr observé

| Message | Lecture |
|---|---|
| `MODULE_TYPELESS_PACKAGE_JSON` sur `documentEquality.ts` | Cosmétique Node 22 / package sans `"type":"module"` — sans impact fonctionnel |
| `ExperimentalWarning: SQLite` (`node:sqlite`) | Attendu sur le banc en mémoire |
| `[anychess] Supabase client is not configured…` (bench only) | Après le `finally` du parcours communauté, `EXPO_PUBLIC_*` n’est plus forcé ; le banc utilise `LOT13D_*` + remote injecté. Bruit de config, pas un échec du transfert |

## Optimisations à reporter en 0.0.9 (hors scope actuel)

1. Réduire le coût JSON PostgREST du pull 100k (pages, encoding, éventuelle compression applicative).
2. Plafond mémoire Node du banc / reconstruction SQLite (~459 Mio à 100k) — streaming ou fenêtrage côté client.
3. Libellé stdout « locaux » → distinguer hébergé / loopback pour éviter toute ambiguïté de rapport.
4. `"type": "module"` (ou chargement) pour supprimer l’avertissement MODULE_TYPELESS sur les `.ts` strip-types.
5. Aligner éventuellement la taille de page RPC score avec le profil réseau mobile réel (mesure Android séparée).

## Fixtures staging à inventarier / nettoyer

Uniquement projet `ennjmfxmjqkxqmjazqqy`. Motifs Auth :

- `lot13d-a-*@example.test` · `lot13d-b-*@example.test` (smoke ×2 runs + paires du bench)
- `lot13d-benchmark-1000-*@example.test`
- `lot13d-benchmark-10000-*@example.test`
- `lot13d-benchmark-100000-*@example.test`

Aussi : publications communautaires / `user_private_backups` / documents liés à ces `user_id` (le smoke retire publications et backups de banc en chemin heureux ; un run interrompu peut laisser des restes).

Procédure téléphone : Dashboard staging → **Authentication → Users** → filtre `lot13d-` / `example.test` → supprimer **uniquement** ces comptes synthétiques. Ne pas toucher d’autres utilisateurs. Puis **Table Editor** / SQL lecture seule si besoin pour vérifier absence de lignes orphelines sur ces UUID.

## Auth staging · restauration des réglages initiaux

À confirmer manuellement (Dashboard staging) après nettoyage :

1. Remettre la **confirmation e-mail** / autoconfirm dans l’état noté avant la recette.
2. Vérifier que les inscriptions e-mail/mdp ne restent ouvertes que selon la politique voulue hors recette.
3. Aucun changement Auth production.

## Suite bloquante

Voir `docs/lot13d/supabase-production-backup-phone.md` pour la sauvegarde réelle production + restauration isolée.  
**NO GO** tant que cette preuve n’existe pas.
