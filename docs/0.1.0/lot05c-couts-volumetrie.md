# AnyChess 0.1.0 — Lot 05C : coûts et volumétrie

Tarifs relevés le 27 décembre 2026 sur les sources officielles : [pricing](https://supabase.com/pricing), [taille de base et disque](https://supabase.com/docs/guides/platform/manage-your-usage/database-size), [egress](https://supabase.com/docs/guides/platform/manage-your-usage/egress). Aucun projet Supabase n’a été interrogé ni modifié pour ce lot.

## Orientation

Le forfait gratuit n’est pas une contrainte d’architecture. Une offre payante sera envisagée lorsque l’usage réel le justifiera. Aucun abonnement ni changement d’offre n’est engagé.

Priorités, dans l’ordre :

1. Fiabilité et intégrité des données.
2. Sécurité et isolation des utilisateurs.
3. Performances.
4. Maintenabilité et évolutivité.
5. Maîtrise des coûts.

Les choix d’économie retenus servent aussi la fiabilité ou les performances : lecture incrémentale, une seule ligne par entité, encodage compact des parties. La rétention de 180 jours, les accusés durables et l’isolation RLS ne sont pas réduits pour tenir dans un quota.

## Tarifs et quotas

| Ressource | Gratuit | Pro, 25 USD / mois |
| --- | --- | --- |
| Base | 500 Mo par projet, 500 Mo de RAM partagée | 8 Go de disque par projet, puis 0,125 USD / Go |
| Egress | 5 Go | 250 Go, puis 0,09 USD / Go |
| Egress en cache | 5 Go | 250 Go, puis 0,03 USD / Go |
| Stockage fichier | 1 Go, 50 Mo par fichier | 100 Go, puis 0,0213 USD / Go |
| Utilisateurs actifs mensuels | 50 000 | 100 000, puis 0,00325 USD |
| Requêtes API | Illimitées | Illimitées |
| Journaux ingérés | 1 Go | 20 Go, puis 0,50 USD / Go |
| Sauvegardes de la base | Aucune | Quotidiennes, 7 jours |
| Inactivité | Pause après une semaine | Aucune pause |
| Projets | 2 actifs | 10 USD par projet supplémentaire en Micro |

Compute : Micro 10 USD (1 Go), Small 15 USD (2 Go), Medium 60 USD (4 Go), Large 110 USD (8 Go), XL 210 USD (16 Go), 2XL 410 USD (32 Go). Pro inclut 10 USD de crédit compute. Le plafond de dépense est actif par défaut sur Pro : au-delà des quotas inclus, le service est restreint tant qu’il n’est pas désactivé.

Le disque facturé comprend la base, le journal WAL et les fichiers système. L’egress et le stockage fichier se comptent pour toute l’organisation.

## Mesures réelles

Mesures locales sur PostgreSQL embarqué (PGlite), avec le schéma proposé et 1 000 parties légales générées de 50 à 120 demi-coups, importées par l’importeur PGN de l’application. Ce sont des parties synthétiques sans commentaires.

| Encodage d’une partie | Charge | Stockage Postgres, index compris | Réponse JSON | Réponse gzip |
| --- | --- | --- | --- | --- |
| Compact : métadonnées et PGN | 1 338 o | 1 925 o | 1 694 o | 374 o |
| Complet : `moves_json` avec FEN et PGN | 9 534 o | 4 432 o | 10 714 o | 1 593 o |

Un accusé occupe 337 octets, index compris. Le projet existant occupait 13 Mo lors de l’audit 05A.

Le modèle retient l’encodage compact. 05D doit transmettre le PGN ou les coups SAN et recalculer les FEN localement.

## Hypothèses

- Majoration de 25 % du stockage pour dossiers, annotations et fragmentation.
- Modifications par mois : 30 + 5 % de la bibliothèque.
- 60 cycles par mois et par appareil, 1,3 appareil par compte.
- 0,1 récupération complète par compte et par mois.
- Accusés conservés 180 jours ; 10 % des modifications sont des suppressions.
- Egress compté sans compression, donc prudent.
- Une sauvegarde SQLite par compte, 12 Ko par partie, plafonnée à 32 Mio.
- Disque facturé = base × 1,3. Compute choisi selon la taille du disque.
- Coexistence : 13 Mo existants ajoutés.

## Par bibliothèque

| Parties | Base par compte | Première récupération | Requêtes initiales envoi / lecture | Egress incrémental mensuel | Sauvegarde SQLite estimée |
| --- | --- | --- | --- | --- | --- |
| 100 | 325 Ko | 186 Ko | 2 / 1 | 203 Ko | 1,2 Mo |
| 1 000 | 2,6 Mo | 1,9 Mo | 20 / 5 | 313 Ko | 12,0 Mo |
| 5 000 | 12,7 Mo | 9,3 Mo | 100 / 25 | 804 Ko | 60,0 Mo, au-delà de 32 Mio |
| 10 000 | 25,3 Mo | 18,6 Mo | 200 / 50 | 1,4 Mo | 120,0 Mo, au-delà de 32 Mio |
| 50 000 | 126,0 Mo | 93,2 Mo | 1 000 / 250 | 6,3 Mo | 600,0 Mo, au-delà de 32 Mio |

## Simulations croisées

Tous les comptes ont la même taille de bibliothèque. Estimations mensuelles.

| Parties par compte | Utilisateurs actifs | Base | Egress mensuel | Requêtes mensuelles | Sauvegardes | Coût mensuel estimé |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 10 | 16,2 Mo | 2,2 Mo | 1 400 | 12,0 Mo | Gratuit (0 $) |
| 100 | 100 | 45,5 Mo | 22,1 Mo | 13 700 | 120,0 Mo | Gratuit (0 $) |
| 100 | 1 000 | 337,8 Mo | 221,5 Mo | 136 600 | 1,2 Go | 25 $ |
| 100 | 10 000 | 3,3 Go | 2,2 Go | 1 365 700 | 12,0 Go | 25 $ |
| 1 000 | 10 | 38,9 Mo | 5,0 Mo | 1 500 | 120,0 Mo | Gratuit (0 $) |
| 1 000 | 100 | 272,2 Mo | 50,0 Mo | 15 200 | 1,2 Go | 25 $ |
| 1 000 | 1 000 | 2,6 Go | 499,5 Mo | 152 000 | 12,0 Go | 25 $ |
| 1 000 | 10 000 | 25,9 Go | 5,0 Go | 1 519 700 | 120,0 Go | 79 $ |
| 5 000 | 10 | 139,7 Mo | 17,4 Mo | 2 200 | 335,5 Mo | Gratuit (0 $) |
| 5 000 | 100 | 1,3 Go | 173,5 Mo | 22 100 | 3,4 Go | 25 $ |
| 5 000 | 1 000 | 12,7 Go | 1,7 Go | 220 600 | 33,6 Go | 31 $ |
| 5 000 | 10 000 | 126,7 Go | 17,4 Go | 2 206 300 | 335,5 Go | 150 $ |
| 10 000 | 10 | 265,7 Mo | 32,8 Mo | 3 100 | 335,5 Mo | Gratuit (0 $) |
| 10 000 | 100 | 2,5 Go | 328,0 Mo | 30 600 | 3,4 Go | 25 $ |
| 10 000 | 1 000 | 25,3 Go | 3,3 Go | 306 500 | 33,6 Go | 78 $ |
| 10 000 | 10 000 | 252,7 Go | 32,8 Go | 3 064 700 | 335,5 Go | 270 $ |
| 50 000 | 10 | 1,3 Go | 156,4 Mo | 9 900 | 335,5 Mo | 25 $ |
| 50 000 | 100 | 12,6 Go | 1,6 Go | 99 300 | 3,4 Go | 31 $ |
| 50 000 | 1 000 | 126,1 Go | 15,6 Go | 993 100 | 33,6 Go | 144 $ |
| 50 000 | 10 000 | 1260,4 Go | 156,4 Go | 9 931 300 | 335,5 Go | 1 184 $ |

## Mélange de référence

60 % à 100 parties, 30 % à 1 000, 8 % à 5 000, 1,8 % à 10 000, 0,2 % à 50 000, soit environ 1 040 parties en moyenne. Un compte moyen occupe 2,7 Mo en base, consomme 0,5 Mo d’egress et environ 150 requêtes par mois.

| Utilisateurs actifs | Base | Egress mensuel | Requêtes mensuelles | Sauvegardes | Coût mensuel estimé |
| --- | --- | --- | --- | --- | --- |
| 10 | 39,9 Mo | 5,1 Mo | 1 500 | 76,8 Mo | Gratuit (0 $) |
| 100 | 282,3 Mo | 51,2 Mo | 15 300 | 767,5 Mo | Gratuit (0 $) |
| 1 000 | 2,7 Go | 511,9 Mo | 152 700 | 7,7 Go | 25 $ |
| 10 000 | 26,9 Go | 5,1 Go | 1 526 800 | 76,8 Go | 78 $ |

## Seuils

| Seuil | Utilisateurs estimés, mélange de référence |
| --- | --- |
| Stockage fichier gratuit, 1 Go | environ 130 |
| Base gratuite, 500 Mo | environ 180 |
| Egress gratuit, 5 Go | plusieurs milliers |
| Disque inclus dans Pro, 8 Go | environ 2 300 |
| Stockage fichier inclus dans Pro, 100 Go | environ 13 000 |

Le passage au payant est probable entre 100 et 200 utilisateurs actifs. Avec l’encodage complet, le seuil de base tomberait vers 80 utilisateurs. Une bibliothèque fortement annotée ou riche en variantes peut multiplier ces volumes.

## Lecture des postes

- **Stockage PostgreSQL** : poste dominant. Une ligne par entité, aucune copie dans un journal.
- **Sauvegardes** : premier plafond gratuit. Au-delà d’environ 2 800 parties, une sauvegarde SQLite brute dépasserait 32 Mio selon l’hypothèse. À mesurer en 05J.
- **Egress** : faible grâce au curseur. L’envoi vers le serveur n’est pas facturé comme egress.
- **Requêtes** : un cycle sans changement coûte une requête. 20 modifications coûtent deux requêtes à l’émetteur et deux au récepteur. 10 000 comptes représentent moins d’une requête par seconde en moyenne.
- **Initial et incrémental** : pour 1 000 parties, la récupération initiale pèse 1,9 Mo, contre 0,3 Mo par mois ensuite.
- **Rétention** : les accusés de 180 jours ajoutent environ 7 % à l’état d’un compte de 1 000 parties. La première publication ajoute un accusé par partie pendant 180 jours, non inclus dans les tableaux, soit environ 0,3 Mo pour 1 000 parties.
- **Utilisateurs inactifs** : ils ne génèrent plus de trafic, mais leur état reste en base. Après 180 jours, accusés et tombstones sont purgés. Un parc de 1 000 actifs avec 3 000 inactifs occuperait environ 10 Go.
- **Anciens services** : `user_documents`, avatars et fonctions Edge partagent les mêmes quotas. Leur poids actuel est négligeable. Il ne faut pas écrire les mêmes données dans les deux systèmes.
- **Second projet** : l’organisation compte déjà deux projets. Sur Pro, garder le second coûterait 10 USD de plus par mois.

## Transition vers une offre payante

Le changement d’offre se fait au niveau de l’organisation Supabase. Le projet, son URL, ses clés, les comptes et le schéma restent les mêmes. Aucune migration de données ni nouvelle version de l’application n’est nécessaire.

1. Suivre chaque mois la taille de base, le stockage fichier, l’egress et la charge du compute.
2. Préparer la décision vers 70 % d’un quota gratuit, ou plus tôt si l’absence de sauvegarde automatique de la base ou le risque de pause devient inacceptable.
3. Passer l’organisation à Pro après accord du propriétaire. Décider alors du sort du second projet, facturé 10 USD de plus par mois.
4. Garder le plafond de dépense actif au départ et le réévaluer selon l’usage.
5. Augmenter le compute seulement sur mesure de charge.

Les limites propres à AnyChess sont indépendantes de l’offre. `quota_bytes` se règle par espace en base, sans changement de protocole. Il protège contre un abus et ne vise pas à rester sous 500 Mo.

## Croissance des coûts

Le coût croît à peu près linéairement avec le nombre de parties stockées. Le contrat n’utilise ni Realtime, ni fonction Edge, ni interrogation périodique en arrière-plan. Les points à surveiller à grande échelle sont le compactage, à découper par tranches, et l’accumulation des comptes inactifs.
