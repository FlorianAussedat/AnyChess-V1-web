# Lancer la recette staging depuis le téléphone

Workflow : **Supabase Staging Recipe** (`.github/workflows/supabase-staging-recipe.yml`)  
Projet staging uniquement : `ennjmfxmjqkxqmjazqqy`  
Production interdite : `zqfxnzwtptepulmgpxhb`  
Secret unique : `LOT13D_STAGING_ANON_KEY` (clé **anon / publishable** du staging — jamais `service_role`, jamais production)

Aucun connecteur Supabase MCP. Aucune migration. Aucun APK.

## 1. Créer le secret (une fois)

Sur le téléphone (navigateur ou app GitHub) :

1. Ouvre le dépôt **FlorianAussedat/AnyChess-V1-web**.
2. **Settings** → **Secrets and variables** → **Actions** → **New repository secret**.
3. Name exact : `LOT13D_STAGING_ANON_KEY`
4. Value : clé **anon** (ou publishable) du projet staging Singapour seulement.  
   Dashboard Supabase → projet `ennjmfxmjqkxqmjazqqy` → **Project Settings** → **API** → `anon` `public`.
5. Enregistre. Ne colle jamais cette valeur dans une issue, un commentaire PR, un chat ou une capture d’écran.

Contrôle rapide avant d’enregistrer :

- le projet Dashboard affiché est bien `ennjmfxmjqkxqmjazqqy` ;
- tu n’as **pas** ouvert le projet production `zqfxnzwtptepulmgpxhb` ;
- tu n’as **pas** copié `service_role`.

## 2. Préparer Auth staging (si besoin)

La recette crée des comptes `lot13d-*-…@example.test` via signup immédiat.

Sur le **staging uniquement** :

1. Autoriser e-mail / mot de passe.
2. Pour la durée du test : confirmation e-mail désactivée **ou** autoconfirm (sinon pas d’`access_token`).
3. Noter les réglages initiaux pour les restaurer après.

## 3. Récupérer le SHA à lancer

1. Ouvre la PR **#224** (brouillon) : branche `cursor/supabase-production-readiness-252d`.
2. Copie le **SHA complet** (40 caractères) du dernier commit de la PR (onglet Commits) — celui qui contient déjà ce workflow. Ne pas tronquer.
3. Garde ce SHA dans le presse-papiers : tu le colleras **deux fois** (`recipe_sha` et `expected_recipe_sha`).

## 4. Lancer le workflow (Actions → Run workflow)

1. GitHub → **Actions**.
2. Dans la liste des workflows, ouvre **Supabase Staging Recipe**.  
   Si le workflow n’apparaît pas encore : le fichier n’existe que sur la branche de la PR — dans **Run workflow**, ouvre le sélecteur de branche et choisis `cursor/supabase-production-readiness-252d`. Ne fusionne pas la PR.
3. Bouton **Run workflow**.
4. Branche sélectionnée : `cursor/supabase-production-readiness-252d`  
   (le job **ignore** le tip de branche pour le code et checkout uniquement le SHA saisi).
5. Remplir exactement :

| Champ | Valeur |
|---|---|
| `recipe_sha` | SHA complet 40 caractères (tip de la PR après push du workflow) |
| `expected_recipe_sha` | **Le même** SHA, recopié (garde anti-faute de frappe) |
| `run_bench` | `true` pour 1k / 10k / 100k ; `false` pour smoke seul |
| `confirm_staging_only` | `ennjmfxmjqkxqmjazqqy` (copie caractère par caractère) |

6. Lancer. Suivre le run jusqu’au vert / rouge.
7. Télécharger l’artifact `lot13d-staging-recipe-<sha>` (stdout / stderr **redactés**, `meta.txt`).

Échecs fréquents côté saisie :

- `confirm_staging_only` ≠ staging → refus immédiat ;
- les deux SHA diffèrent ou ne font pas 40 hex → refus ;
- secret absent / trop court → refus avant tout appel réseau ;
- Auth staging avec confirmation e-mail obligatoire → smoke sans session.

## 5. Après la recette

1. Auth staging → inventaire `lot13d-a-*`, `lot13d-b-*`, `lot13d-benchmark-*@example.test` → supprimer **uniquement** ces comptes (l’anon key ne peut pas le faire seule).
2. Vérifier qu’aucune publication / sauvegarde privée de fixture ne reste si le run a été interrompu.
3. Restaurer les paramètres Auth notés au §2 (confirmation e-mail / autoconfirm).
4. Preuves consolidées : `docs/lot13d/supabase-staging-http-evidence.md` (runs `48958602698` / `48959785225`).
5. Sauvegarde production (bloquant GO) : `docs/lot13d/supabase-production-backup-phone.md`.
6. **Ne pas** lancer ce workflow contre la production (le job refuse toute confirmation ≠ staging).

## 6. Ce que ce workflow ne fait pas

- Aucune migration SQL
- Aucun accès `service_role` / Postgres production
- Aucun build APK / versionCode / recette Android
- Aucun connecteur Supabase MCP Cursor
- Aucune écriture sur `zqfxnzwtptepulmgpxhb`
