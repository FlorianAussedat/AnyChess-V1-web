# Lancer la recette staging depuis le téléphone

Workflow : **Supabase Staging Recipe** (`.github/workflows/supabase-staging-recipe.yml` sur **main**)  
Projet staging uniquement : `ennjmfxmjqkxqmjazqqy`  
Production interdite : `zqfxnzwtptepulmgpxhb`  
Secret unique : `LOT13D_STAGING_ANON_KEY` (clé **anon JWT** ou **sb_publishable_*** du staging — jamais `service_role`, jamais `sb_secret_`, jamais production)

Aucun connecteur Supabase MCP. Aucune migration. Aucun APK.  
La PR #224 (préparation déploiement) reste indépendante et **ne doit pas** être fusionnée pour ce lancement.

## 0. Préalable · workflow sur main

`workflow_dispatch` n’apparaît dans l’onglet Actions que si ce fichier est présent sur la **branche par défaut** (`main`).

1. Fusionner d’abord la PR qui n’ajoute que ce workflow (+ ce guide) vers `main`.
2. Ensuite seulement : **Actions** → **Supabase Staging Recipe** → **Run workflow**.

Le job checkout un **SHA de recette approuvé** (sources smoke/bench), pas le tip de `main`.

## 1. Créer le secret (une fois)

Sur le téléphone (navigateur ou app GitHub) :

1. Ouvre le dépôt **FlorianAussedat/AnyChess-V1-web**.
2. **Settings** → **Secrets and variables** → **Actions** → **New repository secret**.
3. Name exact : `LOT13D_STAGING_ANON_KEY`
4. Value : clé cliente **publique** du staging Singapour seulement :
   - Dashboard Supabase → projet `ennjmfxmjqkxqmjazqqy` → **Project Settings** → **API**
   - accepter **anon** (JWT `role=anon`) **ou** **publishable** (`sb_publishable_…`)
5. Enregistre. Ne colle jamais cette valeur dans une issue, un commentaire PR, un chat ou une capture d’écran.

Contrôle rapide avant d’enregistrer :

- le projet Dashboard affiché est bien `ennjmfxmjqkxqmjazqqy` ;
- tu n’as **pas** ouvert le projet production `zqfxnzwtptepulmgpxhb` ;
- tu n’as **pas** copié `service_role` ni une clé `sb_secret_…`.

Le workflow refuse `service_role` / `sb_secret_` et vérifie, pour un JWT, que `ref` (s’il est présent) est le staging.

## 2. Préparer Auth staging (si besoin)

La recette crée des comptes `lot13d-*-…@example.test` via signup immédiat.

Sur le **staging uniquement** :

1. Autoriser e-mail / mot de passe.
2. Pour la durée du test : confirmation e-mail désactivée **ou** autoconfirm (sinon pas d’`access_token`).
3. Noter les réglages initiaux pour les restaurer après.

## 3. SHA de recette approuvé

Le job n’accepte **pas** n’importe quel SHA recopié deux fois. Le SHA doit figurer dans la liste `APPROVED_RECIPE_SHAS` du workflow sur `main`.

SHA actuellement approuvé (correctif `pg_safeupdate` + `42501` obligatoire + journal intégral, tip PR #224) :

```
b6af7d15329f6184319342e5d4e6c899c4410bd9
```

Copie ce SHA **deux fois** dans le formulaire (`recipe_sha` et `expected_recipe_sha`).  
Ce SHA n’est utilisable qu’après fusion de la PR d’allowlist sur `main`.

## 4. Lancer le workflow (après fusion sur main)

1. GitHub → **Actions** → **Supabase Staging Recipe**.
2. **Run workflow**.
3. Branche du workflow : **`main`** (défaut). Le code exécuté reste le SHA approuvé ci-dessus.
4. Remplir exactement :

| Champ | Valeur |
|---|---|
| `recipe_sha` | `b6af7d15329f6184319342e5d4e6c899c4410bd9` |
| `expected_recipe_sha` | **identique** |
| `run_bench` | `true` pour 1k / 10k / 100k ; `false` pour smoke seul |
| `confirm_staging_only` | `ennjmfxmjqkxqmjazqqy` |

5. Lancer. Suivre le run jusqu’au vert / rouge.
6. Télécharger l’artifact `lot13d-staging-recipe-<sha>` (stdout / stderr / meta **redactés**).

Échecs fréquents côté saisie ou secret :

- `confirm_staging_only` ≠ staging → refus ;
- SHA hors allowlist (même si recopié deux fois) → refus ;
- secret `service_role` / `sb_secret_` / JWT `ref` production → refus ;
- Auth staging avec confirmation e-mail obligatoire → smoke sans session.

## 5. Après la recette

1. Auth staging → inventaire des utilisateurs `lot13d-…@example.test` → les supprimer (l’anon/publishable ne peut pas le faire seule).
2. Vérifier qu’aucune publication / sauvegarde privée de fixture ne reste si le run a été interrompu.
3. Restaurer les paramètres Auth notés au §2.
4. Annexer les métriques bench (si `run_bench=true`) au rapport hors secrets (hors dépôt public si besoin).
5. **Ne pas** lancer ce workflow contre la production.

## 6. Ce que ce workflow ne fait pas

- Aucune migration SQL
- Aucun accès `service_role` / `sb_secret_` / Postgres production
- Aucun build APK / versionCode
- Aucun connecteur Supabase MCP Cursor
- Aucune écriture sur `zqfxnzwtptepulmgpxhb`
- Aucune fusion de la PR #224
