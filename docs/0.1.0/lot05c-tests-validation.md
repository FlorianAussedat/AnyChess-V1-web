# AnyChess 0.1.0 — Lot 05C : tests et validation

## Résultats

| Suite | Résultat |
| --- | --- |
| `sqlitePreviewLot05cRemoteContract.test.ts` | 77 / 77 |
| `npm run test:sqlite-preview` | 417 / 417 et 8 / 8 Metro |
| `npm run test:game-library-sqlite` | 287 / 287 |
| Authentification (`authFlow`, `authReliability`, `previewAuth`) | 46 / 46 |
| `npm run typecheck` | Réussi |
| `check:android-pipeline`, `check:android-autolinking` | Réussis |
| `syncSqlParity.probe.ts` sur PGlite | 59 étapes identiques au simulateur |

## Couverture

| Scénario demandé | Vérification |
| --- | --- |
| Rejeu identique | Même accusé, une seule révision |
| Même identifiant, autre contenu | `op_id_reused` |
| Accusé perdu après validation | Réglé par `lookup` après redémarrage, sans second changement |
| Interruption avant validation | Opération renvoyée à l’identique |
| Deux installations | Convergence et lecture du seul delta |
| Deux comptes | Aucune lecture croisée, session étrangère refusée |
| Preview et Dev | Espaces séparés, application incohérente refusée |
| Conflit de révision | Détecté à la lecture et à l’envoi, deux versions gardées |
| Pagination interrompue | Reprise au curseur durable ; échec d’application sans avance |
| Curseur expiré | Réconciliation |
| Suppression et modification concurrentes | Dans les deux sens, aucune perte silencieuse |
| Restauration d’une ancienne sauvegarde | Retour à l’état courant, aucune publication |
| Absence de plus de 180 jours | Pas de résurrection, opérations locales conservées en conflit |
| Première connexion avec données | Publication et fusion entité par entité |
| Base vide face à un compte rempli | Récupération seule, aucun envoi |

S’y ajoutent : édition pendant l’aller-retour, annulation d’un lot, suppression massive, rétention des accusés, versions inconnues, cycles concurrents, delta de 20 modifications, absence de branchement produit.

## Compatibilité 05B

- Aucune table ni colonne SQLite ajoutée. Seule la clé `remote_reconcile` est écrite temporairement dans `sync_meta`.
- Les transitions passent par les fonctions 05B.
- Chaque test se termine par `assertSyncFoundationScope`.
- La preuve d’accusé est celle de 05B.
- Une opération envoyée n’est jamais modifiée.
- Le code 05B n’est pas modifié.

## Portée des garanties

| Garantie | Simulateur | PGlite local | Vrai Supabase requis |
| --- | --- | --- | --- |
| Idempotence, conflits, curseurs | Oui | Oui | Confirmation |
| Reprise après interruption | Oui | Partielle | Oui, réseau réel |
| Isolation des comptes | Logique | Rôles et RLS simulés | Oui, JWT et PostgREST |
| Atomicité d’un lot | Oui | Oui | Confirmation |
| Concurrence réelle de deux connexions | Non | Non | Oui |
| Délais, quotas, limites de taille HTTP | Non | Non | Oui |
| Performances sur gros volumes | Non | Indicatif | Oui |
| Advisors Supabase | Non | Non | Oui |

Pour rejouer la sonde SQL :

```sh
cd artifacts/mobile
PGLITE_MODULE=/chemin/@electric-sql/pglite/dist/index.js \
  node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs \
  lib/sqlitePreview/__tests__/syncSqlParity.probe.ts
```

## Plan de validation sur environnement isolé

À exécuter seulement après autorisation explicite. Ordre proposé :

1. Supabase local avec la CLI, sans projet distant : appliquer la proposition, lancer `supabase db advisors`, vérifier les droits.
2. Rejouer le scénario de parité à travers PostgREST avec deux comptes de test.
3. Lancer deux clients concurrents sur le même espace et vérifier la continuité de `change_seq`.
4. Couper le réseau avant et après validation, expirer un jeton, provoquer un 429.
5. Mesurer durée, requêtes, octets et taille de base pour 100, 1 000, 5 000 et 10 000 parties.
6. Tester `disable`, la suppression de compte et `rollback`.
7. Ensuite seulement, sur un projet distant isolé distinct de `zqfxnzwtptepulmgpxhb`, refaire les étapes 2 à 5.
8. Compléter le volet 05C de la [recette consolidée](lot05-recette-consolidee.md).
