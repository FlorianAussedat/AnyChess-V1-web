> Mise à jour C04 — suivre en priorité [la procédure C04](lot05d2b-c04.md) pour les créneaux réservés et le contrôle des rapports.

# Passation C03 — qualification distante indépendante

Projet unique : `ovpjzkkqoecqrrvxpygf` / `https://ovpjzkkqoecqrrvxpygf.supabase.co`.

SHA applicatif à qualifier : `69837284d63faf092f090bf16b39464a5516749b`. Si la tête de PR a avancé seulement pour cette passation, qualifier la tête et noter les deux SHA.

Ne pas rejouer les migrations. Ne rien supprimer. Ne pas utiliser le projet principal ni le projet en pause. Ne coller aucun secret dans un rapport.

## Dépendances

- Node 22 ou 24, dépendances `pnpm` du dépôt.
- Comptes synthétiques A et B déjà confirmés.
- Clé publiable de staging uniquement.

## Variables

| Variable | Rôle |
| --- | --- |
| `ANYCHESS_REMOTE_SYNC_STAGING=1` | Déverrouille le banc |
| `ANYCHESS_STAGING_PROJECT_REF=ovpjzkkqoecqrrvxpygf` | Refuse tout autre projet |
| `ANYCHESS_STAGING_SUPABASE_URL=https://ovpjzkkqoecqrrvxpygf.supabase.co` | Origine unique |
| `ANYCHESS_STAGING_ANON_KEY` | Clé publiable |
| `ANYCHESS_STAGING_USER_A_EMAIL` / `_PASSWORD` | Compte A |
| `ANYCHESS_STAGING_USER_B_EMAIL` / `_PASSWORD` | Compte B |
| `ANYCHESS_STAGING_STATE_DIR` | Bases SQLite persistantes |
| `ANYCHESS_STAGING_REPORT_DIR` | Racine des campagnes, défaut `/tmp/anychess-lot05d2b` |
| `ANYCHESS_REMOTE_CAMPAIGN_ID` | Optionnel. Sinon le lanceur en crée un |
| `ANYCHESS_REMOTE_PERF_LEVEL` | `1` par défaut |
| `ANYCHESS_REMOTE_PERF_ALLOW_LARGE=1` | Obligatoire au-delà de 100 parties, après autorisation |

## Contrôles préalables

```sql
-- scripts/lot05d2b/verify-existing.sql
-- scripts/lot05d2b/inventory-installs.sql
```

Capacité du plan : A Preview 2, A Dev 1, B Preview 3, B Dev 1.

Si A Preview vaut 20 et que `ANYCHESS_STAGING_STATE_DIR` ne contient pas les bases déjà liées aux installations existantes, arrêter. Une base neuve demanderait une 21e installation. Ne pas augmenter le quota. Ne pas recopier un `install_id` dans une autre base.

Conserver ce répertoire d'état entre les campagnes. Le supprimer force de nouvelles installations.

## Ordre

```sh
bash scripts/lot05d2b/remote-staging.sh environment
bash scripts/lot05d2b/remote-staging.sh auth
bash scripts/lot05d2b/remote-staging.sh transport
bash scripts/lot05d2b/remote-staging.sh first-sync
bash scripts/lot05d2b/remote-staging.sh all
```

`all` exécute les groupes l'un après l'autre. Chaque campagne écrit `$ANYCHESS_STAGING_REPORT_DIR/<campaign>/` : `campaign.json`, `inventory-before.json`, `inventory-after.json`, `results.jsonl`, `summary.json`. Les campagnes précédentes restent dans la racine. `attempts.log` conserve les tentatives.

## Résultats attendus

- `passed` seulement si `remote: true` et les assertions ont réussi
- `failed`
- `blocked` si variable, quota, session ou droit manque
- `not_run` pour un palier non autorisé

Le premier `first-sync` sur une base absente doit montrer zéro opération avant armement, un consentement `pending`, un report sans publication, puis la récupération sur la seconde installation. Le commentaire du premier demi-coup reste, celui du second change.

Auth doit obtenir `renewed`. Storage doit refuser la liste utile et le téléchargement par B. Restore doit retrouver les entités d'avant sauvegarde. Cleanup doit inventorier sans supprimer.

## Diagnostic

| Symptôme | Conduite |
| --- | --- |
| code 2 | Verrou ou projet incorrect |
| code 3 et `blocked` quota | Réutiliser le répertoire d'état, ou décision séparée |
| `failed` first-sync | Lire le mode `virgin-local` ou `resume` dans `results.jsonl` |
| groupe absent du résumé | Ne pas conclure au succès |

## Consommation

Niveau 1 : 10 puis 100 parties sur B Preview, plus les entités déjà présentes. Au-delà de 100, et pour une sauvegarde segmentée de plus de 32 Mio, estimer d'abord le volume avec l'inventaire SQL puis demander une autorisation. Aucune dépense.

## Nettoyage proposé

Lecture seule uniquement. Comparer `inventory-before.json`, `inventory-after.json` et `inventory-installs.sql`. Ne supprimer que des données synthétiques identifiées, après une décision dédiée. Ne pas accorder DELETE au client.

## GO / NO-GO

GO de contre-audit seulement si chaque groupe requis a un scénario `passed` avec échange distant réel, si les inventaires avant/après sont conservés, et si aucun secret n'apparaît.

NO-GO si un groupe est `blocked`, `failed` ou absent, si une campagne recrée des installations jusqu'au quota, ou si A Preview saturé est contourné.

La fusion et l'activation produit restent NO-GO.
