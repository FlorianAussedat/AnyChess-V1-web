# AnyChess 0.1.0 — Lot 03 : rapport final

SHA validé sur le Pixel : `5dcb901468549bb5cb1e2a4db66651872a9317ad`.
PR : #262, laissée ouverte. Aucune fusion.
Le commit qui contient ce rapport n’ajoute que la documentation de clôture.

Lecture seule côté distant. Aucun compte n’a été confirmé à la main. Aucun accès n’a été récupéré. Aucun compte de test n’a été supprimé. La synchronisation métier reste désactivée. L’isolation des comptes, déjà validée côté utilisateur, n’a pas été ré-auditée.

Les heures ci-dessous sont celles de Sydney (UTC+11), le 26 décembre 2026.

## Adresses Hotmail

`marie.beloeuvre@hotmail.fr` est l’adresse réelle. Le compte est confirmé depuis le 25 décembre 2026 à 14:20:04. La connexion fonctionne.

`marie.beloeuvre@hotmail.com` est une adresse incorrecte utilisée pendant les tests. L’utilisateur ne possède pas cette boîte et ne peut pas confirmer l’inscription. Le compte reste non confirmé. Les refus `email_not_confirmed` qui concernent `.com` sont attendus. Ils ne sont pas un bug.

Aucune confirmation manuelle de `.com` n’a été faite. Aucune récupération d’accès n’a été tentée. Le compte de test n’a pas été supprimé.

## Recette Pixel du SHA `5dcb901`

La recette Android sur Pixel 8 Pro est validée 6/6 par l’utilisateur :

1. Connexion à Marie : pseudo `MARIEE` et mascotte restaurés.
2. Statut de sauvegarde locale affiché et cohérent.
3. Synchronisation distante indiquée comme désactivée.
4. Aucune déconnexion spontanée pendant deux minutes.
5. Session et profil conservés après fermeture et réouverture.
6. Aucun message d’échec de sauvegarde locale.

## PR #262

La PR contient les 11 commits du lot, de `d3cf9299` à `5dcb9014`, sur la base `cursor/anychess-010-lot02bis-android-ef01`. Elle est ouverte, fusionnable, et sans conflit.

Le dernier commit fonctionnel, `5dcb9014`, ne touche que l’indicateur local, l’attente du profil, et les tests associés. Le diff du lot reste dans l’application mobile, les rapports `docs/0.1.0`, et le workflow Preview déjà présent. Aucun fichier hors de ce périmètre n’apparaît. `.env.development` ne contient que l’identité Dev, l’URL publique Supabase et l’URL de confirmation. Il ne contient pas de clé.

## CI du SHA `5dcb901`

Aucun check GitHub et aucun workflow n’ont été publiés pour ce SHA. Le statut combiné est `pending`, avec zéro statut. Les workflows du dépôt sont manuels, ou limités à d’autres branches. L’absence de résultat CI n’est pas un échec de check. Ce n’est pas non plus une CI verte.

Les vérifications locales déjà exécutées sur ce SHA restent :

- `pnpm test` : 3225 succès.
- `tsc -p tsconfig.json --noEmit` : succès.
- Première moitié de `test:sqlite-preview` : 206 succès et 5 échecs déjà relevés auparavant, couverture des consommateurs privés, contrat structurel, et trois délais de la file vc6.
- Tests Metro SQLite : 8 succès.

## Dernière recette, Auth et SQLite

Fenêtre relue : 08:50 à 09:05.

| Heure | Fait |
| --- | --- |
| 08:56:13 | Connexion réussie de `beloeuvre.marie@gmail.com`. Les lectures de profil répondent 200. Déconnexion à 08:58:34, après plus de deux minutes. |
| 08:59:13 | `POST /token` refusé, `email_not_confirmed`. Le journal de cette requête ne porte pas l’adresse. |
| 08:59:17 | Renvoi de confirmation pour `marie.beloeuvre@hotmail.com`. |
| 09:00:37 | Inscription répétée pour `marie.beloeuvre@hotmail.fr`, déjà confirmée. HTTP 200. |
| 09:00:49 | `POST /token` refusé, `invalid_credentials`. L’adresse n’est pas dans le journal. |
| 09:00:58 | Demande de récupération acceptée pour `marie.beloeuvre@hotmail.fr`. |
| 09:00:59 à 09:01:14 | Trois refus `429` de récupération, limite d’envoi. |
| 09:01:29 | Connexion réussie de `marie.beloeuvre@hotmail.fr`. Déconnexion à 09:01:49. |

Aucune lecture de profil de cette fenêtre n’a échoué. Aucune requête d’objet avatar n’apparaît. Les journaux Postgres ne contiennent aucune erreur. Le journal Metro de la session Dev ne contient aucune erreur SQLite ni aucun échec d’enregistrement local.

Le refus `email_not_confirmed` de 08:59:13 est cohérent avec l’adresse `.com` encore non confirmée. Il ne remet pas en cause la connexion de `hotmail.fr`.

## Incidents historiques non reproduits

Deux incidents du matin n’ont pas été reproduits pendant la recette 6/6.

Déconnexions. Le 26 décembre, `beloeuvre.marie@gmail.com` s’était connectée à 08:14:53, puis l’application avait envoyé la déconnexion à 08:14:58, après des lectures 200. D’autres sessions courtes s’étaient aussi fermées par un `POST /logout`. Les journaux n’avaient pas nommé l’appel. Aucun correctif de déconnexion n’avait été ajouté, faute de cause démontrée. Pendant la recette finale, la session de Marie est restée ouverte plus de deux minutes, et l’utilisateur n’a vu aucune déconnexion spontanée.

Sauvegarde locale. « La sauvegarde sur cet appareil a échoué. » restait produit par plusieurs chemins locaux. L’occurrence du matin n’avait pas été rattachée à un seul chemin. Pendant la recette finale, ce message n’est pas réapparu, et Metro n’a enregistré aucune erreur SQLite.

Ces deux incidents restent documentés comme historiques. Ils ne sont pas rouverts sans nouvelle reproduction.

## Verdict

**GO**, avec les réserves suivantes.

- La validation Pixel porte sur le SHA `5dcb901`, chargé dans AnyChess Dev par Metro. L’APK Preview installée n’a pas été reconstruite.
- GitHub n’a publié aucun résultat CI pour ce SHA.
- La suite SQLite locale conserve 5 échecs déjà présents avant ce lot.
- Les déconnexions et l’erreur de sauvegarde du matin ne se sont pas reproduites. Leur cause d’origine n’a pas été démontrée.
- `marie.beloeuvre@hotmail.com` reste non confirmé, volontairement.
- La PR #262 reste ouverte jusqu’à une décision de fusion. Cette décision n’est pas donnée ici.

## Chantier suivant

Le lot 04 prévu est la sauvegarde cloud. L’identité distante est `auth.uid()`. Une sauvegarde appartient à un seul compte. La restauration choisit l’application et le propriétaire local. Elle ne fusionne pas Preview et Dev. La synchronisation métier reste fermée tant que ce lot n’est pas ouvert.

Rien de ce chantier n’est commencé dans ce rapport.
