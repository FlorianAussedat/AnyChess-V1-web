# AnyChess 0.1.0 — Lot 05A : Supabase et coûts

Audit en lecture seule du 27 décembre 2026. Aucune migration, aucune écriture, aucun projet créé, aucune offre souscrite.

Les tarifs ci-dessous viennent des pages officielles consultées ce jour : [pricing](https://supabase.com/pricing), [billing](https://supabase.com/docs/guides/platform/billing-on-supabase), [pause des projets gratuits](https://supabase.com/docs/guides/platform/free-project-pausing). Ils peuvent changer. Les volumes d’usage sont des hypothèses, pas des mesures d’un parc.

## Projet observé

| Élément | Constat |
| --- | --- |
| Organisation | `Anychess`, plan `free` |
| Projet utilisé | `zqfxnzwtptepulmgpxhb`, `AnyChess's Project`, `ap-south-1`, `ACTIVE_HEALTHY`, Postgres 17 |
| Second projet | `ennjmfxmjqkxqmjazqqy`, non utilisé par la lignée 0.1.0 |
| Taille de base | 13 Mo |
| Utilisateurs Auth | 8 |
| `user_documents` | 27 lignes |
| `sqlite_cloud_backups` | 5 lignes, application `preview` seulement |
| Stockage | 5 sauvegardes, 1 040 384 octets ; 1 avatar, 59 279 octets |
| Buckets | `avatars` privé, 5 Mio ; `sqlite-cloud-backups` privé, 32 Mio |
| Fonctions Edge | `auth-confirm` v6, `delete-account` v1, `pgn-translate` v1 |
| Fonctions SQL publiques AnyChess | Aucune. Les RPC préparées ne sont pas en place |
| Migrations appliquées | `anychess_private_avatar_bucket_owner_access`, `sqlite_cloud_backups_lot04`, `sqlite_cloud_backups_lot04_revoke_extra` |

Tables publiques présentes : `user_documents`, `sqlite_cloud_backups`. Pas de `library_sync_events`, pas de `user_private_backups`, pas de tables communauté, pas de journal de score.

### Politiques

- `sqlite_cloud_backups` : lecture et insertion du seul `auth.uid()`. Pas de mise à jour ni de suppression. C’est le contrat du lot 04.
- Objets de sauvegarde : lecture et insertion dans le dossier `{uid}/`.
- `user_documents` : politique `ALL` pour le propriétaire. L’advisor de performance signale que `auth.uid()` est réévalué pour chaque ligne. Cette table historique n’est pas le contrat du lot 05.
- Advisor de sécurité : protection contre les mots de passe fuités désactivée. Hors périmètre d’implémentation de ce lot, à traiter séparément.

### Index

`user_documents` n’a que sa clé primaire. `sqlite_cloud_backups` a la clé primaire, l’unicité du chemin, l’unicité `(user_id, app_id, content_sha256)` et l’index de liste par propriétaire, application et date.

## Offre actuelle

Plan gratuit, limites publiées :

| Ressource | Gratuit | Pro, à partir de 25 USD / mois |
| --- | --- | --- |
| Projets actifs | 2 | Selon l’organisation |
| Base | 500 Mo par projet | 8 Go inclus |
| Egress | 5 Go | 250 Go inclus, puis 0,09 USD / Go |
| Egress cache | 5 Go | 250 Go inclus |
| Stockage fichier | 1 Go | 100 Go inclus |
| Utilisateurs actifs mensuels | 50 000 | 100 000 inclus |
| Requêtes API | Illimitées sur la page tarifaire | Illimitées |
| Pause | Après une semaine de faible activité | Jamais |
| Sauvegardes automatiques de la base Supabase | Non | Quotidiennes, 7 jours |

L’organisation a déjà deux projets. Le quota gratuit de stockage et d’egress est celui de l’organisation. Un second projet actif consomme le même plafond d’organisation pour l’egress et le stockage.

Le plan gratuit ne facture pas un dépassement de la même façon qu’un plan payant : le risque immédiat est le blocage, la pause, ou l’impossibilité de grandir, pas une facture. Toute offre payante demande une autorisation distincte.

## Ce qu’il faudrait ajouter plus tard

Non appliqué ici.

- Tables d’état, d’opérations et de tombstones, séparées par `user_id` et `app_id`.
- Index `(user_id, app_id, cursor)` et unicité de `op_id`.
- RPC de publication et de lecture, idempotentes.
- RLS propriétaire, écriture par RPC seulement.
- Pagination déjà prévue à 50 événements.
- Realtime : inutile au premier prototype. Un pull au premier plan suffit. Realtime ajouterait des connexions et des messages facturables plus tard.
- Le stockage fichier reste réservé aux sauvegardes et aux avatars. La synchronisation métier doit passer par la base, pas par un envoi du fichier SQLite.

`user_documents` peut rester en place pour l’historique. Le lot 05 ne doit pas y écrire l’état 0.1.0.

## Hypothèses de volume

Ces hypothèses servent aux formules. Elles ne sont pas des mesures.

| Profil | Parties | Taille d’état compte | Sync / mois | Charge utile moyenne d’une sync |
| --- | --- | --- | --- | --- |
| Occasionnel | 80 | 2 Mo | 12 | 40 Ko |
| Régulier | 600 | 8 Mo | 40 | 80 Ko |
| Intensif | 5 000 | 30 Mo, parfois plus | 80 | 150 Ko |

Première récupération : environ la taille de l’état, une fois par nouvel appareil.
Sauvegarde fichier, si elle reste manuelle : la taille du fichier, aujourd’hui plafonnée à 32 Mio. Les 5 copies actuelles font 0,15 à 0,28 Mo, ce qui correspond à de petites bases de recette, pas à une bibliothèque intensive.

Formules :

- Egress mensuel ≈ utilisateurs × (récupérations × taille d’état + syncs × charge utile × appareils qui tirent).
- Stockage sauvegardes ≈ utilisateurs × copies retenues × taille de fichier.
- Base de sync ≈ utilisateurs × état courant × facteur d’index, plus le journal non encore compacté.

Facteur d’index retenu pour l’ordre de grandeur : 1,4. Journal : 30 jours d’opérations, puis compactage vers l’état courant.

## Estimations

Hypothèse de mélange : 70 % occasionnels, 25 % réguliers, 5 % intensifs. Un appareil principal, plus 0,3 récupération initiale par utilisateur et par mois pour le renouvellement d’appareils.

### 10 utilisateurs actifs

- État cumulé : environ 10 × 4,5 Mo ≈ 45 Mo avant index.
- Base de sync estimée : moins de 100 Mo.
- Egress mensuel : quelques centaines de Mo.
- Sauvegardes, 3 copies de 8 Mo en moyenne hypothétique : environ 240 Mo.
- Verdict : tient dans le gratuit, si les sauvegardes restent peu nombreuses.

### 100 utilisateurs actifs

- État cumulé : environ 450 Mo. Avec index et journal, la base peut approcher ou dépasser 500 Mo si les intensifs sont plus lourds que l’hypothèse.
- Egress : de l’ordre de 2 à 4 Go selon les récupérations.
- Sauvegardes : 100 × 3 × 8 Mo ≈ 2,4 Go, au-dessus de 1 Go de stockage gratuit.
- Verdict : la synchronisation par entités peut encore tenir. Les sauvegardes fichier multipliées sont le premier dépassement probable. Il faut limiter les copies, pas synchroniser par fichier.

### 1 000 utilisateurs actifs

- Base : plusieurs Go. Hors gratuit.
- Egress : plusieurs dizaines de Go si chaque sync tire trop, moins si le curseur ne ramène que le delta.
- Stockage : dizaines de Go si chaque appareil garde plusieurs fichiers.
- Verdict : Pro nécessaire. Le coût dominant devient le disque et les sauvegardes, pas le nombre de requêtes.

### 10 000 utilisateurs actifs

- Base : dizaines de Go. Pro, et probablement un compute au-dessus de Micro.
- Egress : à surveiller si les récupérations initiales se répètent.
- Verdict : hors gratuit. Le compute Micro inclus dans Pro ne suffit probablement pas. Aucun passage à une offre payante n’est proposé ici.

## Seuils probables

| Seuil | Cause la plus probable |
| --- | --- |
| Stockage 1 Go | Sauvegardes fichier, dès quelques dizaines d’utilisateurs avec plusieurs copies |
| Base 500 Mo | État synchronisé + index, vers une centaine d’utilisateurs selon la taille réelle des PGN |
| Egress 5 Go | Récupérations initiales répétées ou sauvegardes téléchargées souvent |
| Pause gratuite | Projet peu utilisé pendant une semaine |

La synchronisation par entités réduit l’egress par rapport à l’envoi du fichier entier. Elle ne supprime pas le besoin de borner les sauvegardes.

## Sauvegardes automatiques et coût

Générer la sauvegarde sur l’appareil réutilise le lot 04 et n’ajoute pas de fonction serveur. Générer côté serveur demanderait un accès privilégié et un nouveau traitement. Ce n’est pas justifié.

Risque : deux appareils du même compte créent chacun une copie quotidienne. Parade : empreinte logique déjà introduite au lot 04, une copie par contenu distinct, rétention courte, et pas de copie si le contenu n’a pas changé.

Rétention proposée, à confirmer : 7 quotidiennes, 4 hebdomadaires, conservation des copies manuelles. Le quota se gère par refus d’une nouvelle copie automatique, jamais par suppression silencieuse d’une copie manuelle.

## Realtime, authentification, isolation

Realtime n’est pas nécessaire pour le parcours décrit. L’authentification actuelle suffit. L’isolation doit rester `auth.uid()` plus `app_id`. Preview et Dev ne doivent pas lire le même espace de synchronisation tant que le produit n’a pas décidé le contraire.

## Limite de 32 Mio

La limite actuelle n’est pas modifiée. Avant généralisation, des mesures réelles devront couvrir 100, 1 000, 5 000, 10 000 et 50 000 parties : taille SQLite, PGN, annotations, statistiques, mémoire et transfert binaire. Si une bibliothèque dépasse ce plafond, la synchronisation par entités peut continuer alors que la sauvegarde fichier devra être revue. Cette revue n’autorise pas une hausse arbitraire.

## Ce qui n’a pas été mesuré

- Taille réelle d’une bibliothèque utilisateur 0.1.0 hors recettes.
- Egress réel du projet. Les journaux n’ont pas été agrégés en volume.
- Taille exacte des 27 documents historiques, hors somme des clés déjà relevée : les traductions pèsent à elles seules environ 0,87 Mo de charge utile textuelle.
- Comportement du plan gratuit en cas de dépassement de base. La documentation publique insiste sur la pause d’inactivité et sur les quotas ; le mode exact de refus au-delà de 500 Mo n’a pas été reproduit ici.
