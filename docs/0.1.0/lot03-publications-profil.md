# AnyChess 0.1.0 — Lot 03 : fiabilisation finale des publications du profil

SHA de départ : `b6214e3a8cc514a525ce6e3206385685a5b0edd0`.
PR : #262.
Le SHA de cette fiabilisation est le commit qui contient ce rapport.

Les 19 tests de régression déjà validés restent en place. Aucune table Supabase nouvelle, aucune refonte SQLite, aucune APK, aucune fusion, aucune activation de la synchronisation métier. Dev reste testable par Metro.

## Anomalies reproduites sur le SHA de départ

Les commentaires de la PR ne listaient pas les sept scénarios. Ils sont reconstitués à partir de la demande et des défauts encore présents sur `b6214e3a` :

1. Une confirmation ancienne effaçait toute l’intention en attente, y compris une modification plus récente.
2. La confirmation d’un champ supprimait aussi une modification non confirmée d’un autre champ.
3. Deux modifications successives du même champ pouvaient laisser la valeur distante la plus ancienne si les publications se croisaient.
4. Une intention en attente devait survivre à une erreur, une interruption, une fermeture et un changement de compte.
5. Le brouillon d’inscription avait deux sources, la base de session et le stockage clé-valeur, et des copies résiduelles pouvaient rester après application.
6. Un retour au premier plan ou au réseau pouvait ignorer l’échéance `HTTP 429` et relancer un renouvellement trop tôt.
7. Des modifications concurrentes Dev et Preview n’avaient pas de règle de conflit documentée.

## Corrections

### Gestionnaire unique de publication

Chaque propriétaire a un journal durable. Sur SQLite Preview et Dev, ce journal vit dans `profile_publications` de la base de session déjà ouverte. Hors de ce runtime, le même journal reste dans le stockage clé-valeur de test. Aucune table métier SQLite n’a été redessinée.

Le journal distingue :

- l’état demandé par l’utilisateur ;
- l’état envoyé à Supabase ;
- le dernier état confirmé ;
- les modifications encore en attente.

Chaque intention porte une révision. La confirmation n’efface un champ que si la révision encore en attente est exactement celle qui a été envoyée. Une réponse ancienne ne peut donc pas effacer une intention plus récente, et la confirmation d’un champ laisse intacte une modification non confirmée d’un autre champ.

L’intention est écrite avant l’envoi. Elle reste en place après une erreur, une interruption, une fermeture ou un changement de compte. Au retour du même propriétaire, la reprise relit ce journal.

### Concurrence

Dans une même application, les publications explicites et les reprises automatiques passent par une file sérialisée. Deux modifications successives du même champ conservent la dernière intention. Un changement de compte ouvre une nouvelle file pour que la connexion du compte suivant ne reste pas bloquée derrière une publication encore en cours de l’ancien compte. Cette publication ancienne ne confirme rien pour le nouveau compte.

Dev et Preview n’ont pas d’horloge de révision commune. Règle de conflit entre appareils :

- une relecture applique la valeur distante seulement pour un champ sans intention locale en attente ;
- si les deux appareils publient, la dernière écriture réussie dans Supabase est la valeur distante confirmée ;
- l’autre appareil adopte cette valeur à la relecture suivante seulement s’il n’a pas d’intention locale plus récente pour ce champ ;
- s’il a encore une intention locale, il la republie, et la dernière écriture réussie redevient la référence.

### Brouillons d’inscription

Sur SQLite, la base de session est la seule source durable du brouillon. Après application confirmée au bon compte, le brouillon durable et la copie clé-valeur résiduelle de ce compte sont retirés. Un avatar en attente n’est retiré que si le compte correspondant confirme déjà la même photo ou la même mascotte. Une photo encore non confirmée reste en attente pour l’envoi. Aucune donnée métier de l’invité n’est supprimée.

### HTTP 429

L’échéance de prochaine tentative est un instant absolu, commun à la lecture de session, au renouvellement, à la revalidation, à la lecture du profil et à la publication. Tant que cette échéance n’est pas atteinte, ces chemins ne relancent pas le réseau. Un nouvel événement de reprise ne raccourcit pas une échéance déjà plus lointaine. Le propriétaire local et la session restent en place.

## Modifications distantes

Aucune modification Supabase ou Netlify n’a été appliquée. Le mécanisme existant suffit : `PUT /auth/v1/user` met à jour les métadonnées, et le bucket privé `avatars` reste la source de la photo. Aucune table, politique RLS, Site URL ou bucket n’a été changé. Aucun compte n’a été supprimé.

Les Redirect URLs et la page Netlify de confirmation restent celles déjà documentées, en attente d’autorisation.

## Vérifications

- `sqlitePreviewLot03Corrections` : 9/9.
- `sqlitePreviewLot03SharedProfile` : 10/10.
- `sqlitePreviewLot03ProfilePublish` : 10/10, dont les sept scénarios, l’interruption, la concurrence, plusieurs champs non confirmés, le brouillon SQLite, l’échéance `429`, et les consommateurs `publishExplicitSharedProfile`, `hydrateSharedProfile` et `revalidateAuth`.
- Suites rejouées : `sqlitePreviewRemoteAuth`, `authReliability`, `previewAuth`, `authFlow`, isolation des comptes, `accountLifecycle`, `deleteFunction`, `avatarCommit`, écran profil, `sqlitePreviewGraph`.
- `tsc -p tsconfig.json --noEmit` : succès.
- `tsc -p tsconfig.tests.json` reste bloqué par `navigation.test.tsx`, déjà présent.
- `test:sqlite-preview` : 196 succès, 5 échecs déjà présents (couverture du store privé, contrat structurel, 3 timeouts de file vc6). Les tests Metro associés passent.

L’interface appareil n’a pas été rejouée ici. Dev peut charger ce JavaScript par Metro après un redémarrage de Metro. L’APK Preview installée ne prend pas ces corrections avant une reconstruction autorisée.
