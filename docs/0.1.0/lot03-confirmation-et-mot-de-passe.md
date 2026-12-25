# AnyChess 0.1.0 — Lot 03 : confirmation d’adresse et mot de passe

SHA de départ : `cb42c5b388afef6ec90c83f3d7c986051ffa6d61`.
PR : #262.
Le SHA de cette correction est le commit qui contient ce rapport.

Lecture seule côté distant. Aucun compte n’a été confirmé à la main. Aucun compte de test n’a été créé. Aucun modèle, SMTP, secret ou objet distant n’a été modifié. La synchronisation métier reste désactivée. Les fondations SQLite déjà validées n’ont pas été rouvertes.

Les heures ci-dessous sont celles de Sydney (UTC+11), le 25 décembre 2026.

## Priorité — adresse confirmée, application encore « non confirmée »

### État serveur relu

| Adresse | Inscription | `confirmation_sent_at` | `email_confirmed_at` | Jeton de confirmation |
| --- | --- | --- | --- | --- |
| `marie.beloeuvre@gmail.com` | 13:13:49 | 13:13:50 | vide | encore présent |
| `marie.beloeuvre@hotmail.fr` | 13:57:39 | 13:57:39 | 14:20:04 | consommé |
| `marie.beloeuvre@hotmail.com` | 14:18:53 | 14:18:53 | vide | encore présent |

`GET /auth/v1/verify` de type inscription, HTTP 303, a confirmé `marie.beloeuvre@hotmail.fr` à 14:20:04, avec la redirection `client=dev&lang=fr`. Aucune autre ouverture de lien d’inscription n’apparaît dans la fenêtre.

À 14:23:42 et 14:25:28, le Pixel a envoyé `POST /auth/v1/token?grant_type=password`. Les deux réponses sont HTTP 400 `email_not_confirmed`. Les journaux Auth ne portent pas l’adresse de ces deux connexions. Aucune connexion par mot de passe réussie n’apparaît après 14:20. `last_sign_in_at` de `hotmail.fr` reste l’heure de la vérification, 14:20:04.

GoTrue ne renvoie `email_not_confirmed` que pour une adresse encore non confirmée. `hotmail.fr` est confirmée. Les deux refus concernent donc une autre identité, encore non confirmée. Les candidates encore ouvertes sont `gmail.com` et `hotmail.com`. Le panneau affiché ne nommait pas l’adresse en attente.

Chaque adresse n’a qu’une identité e-mail. Le projet appelé par l’application Dev reste `zqfxnzwtptepulmgpxhb`. La page de confirmation en ligne ouvre `com.anychess.next.dev` lorsque `client=dev`.

### État local

La confirmation se termine dans le navigateur. L’application ne reçoit pas cette session. Tant que personne n’est connecté, le retour au premier plan ne relisait pas l’état d’authentification. Le drapeau `pendingConfirmationEmail`, gardé en mémoire, restait affiché et masquait le formulaire de connexion. Le texte cité, « Ton adresse n’est pas encore confirmée », est celui du refus de connexion, pas celui de l’inscription.

Correctif :

- le panneau nomme l’adresse en attente ;
- au retour de l’application, ce drapeau est retiré et le formulaire de connexion revient, avec l’adresse préremplie ;
- une adresse confirmée peut alors se connecter, et une nouvelle ouverture restaure la session ;
- une autre adresse encore non confirmée reste refusée.

Le test `sqlitePreviewLot03ConfirmationSignIn` et le test de parcours `authFlow` couvrent ce scénario. Aucun compte distant n’a été modifié pour les faire passer.

La validation Pixel de ce correctif n’est pas encore faite. Le lot reste NO-GO.

## Confirmation du mot de passe

L’écran d’inscription a un second champ, « Confirmer le mot de passe », sous le mot de passe. Chaque champ peut être affiché ou masqué.

Avant tout appel à Supabase, l’inscription refuse deux valeurs différentes avec le message « Les deux mots de passe ne correspondent pas. » Les règles déjà en place restent premières : pseudo obligatoire, adresse valide, mot de passe d’au moins 6 caractères. Un mot de passe trop court est encore refusé comme mot de passe faible, même si les deux champs diffèrent.

## Délai des e-mails

Mesure faite sur les inscriptions déjà présentes. Aucun nouveau compte.

| Adresse | Demande acceptée par Supabase | Durée de la requête | `confirmation_sent_at` | Ouverture du lien | Réception Gmail ou Hotmail | Brevo |
| --- | --- | --- | --- | --- | --- | --- |
| `gmail.com` | 13:13:51 | 1,57 s | 13:13:50 | lien non ouvert | non observée ici | non relu |
| `hotmail.fr` | 13:57:39 | 1,02 s | 13:57:39 | 14:20:04, soit 22 min 25 s après l’envoi | non observée ici | non relu |
| `hotmail.com` | 14:18:54 | 0,91 s | 14:18:53 | lien non ouvert | non observée ici | non relu |

L’acceptation serveur des trois nouvelles inscriptions tient en environ une seconde. `confirmation_sent_at` est posé dans la même seconde. Cela prouve que GoTrue a traité la demande d’envoi comme un succès. Cela ne prouve pas l’heure d’arrivée dans la boîte.

L’ouverture du lien `hotmail.fr` à 14:20:04 mesure le moment où le message a été ouvert, pas l’heure de réception. Les 22 minutes peuvent contenir le délai de boîte et le délai avant lecture.

L’API de gestion a répondu HTTP 401. Aucune clé Brevo n’est disponible dans cet environnement. Les heures de traitement et de livraison Brevo, les rebonds et les suppressions n’ont pas pu être relus. Les heures réelles de réception Gmail et Hotmail n’ont pas été relevées. Sans ces deux sources, un délai anormal de distribution ne peut pas être affirmé ni écarté. Les liens `gmail.com` et `hotmail.com` n’ont pas été ouverts, et ces deux comptes restent non confirmés.

## Vérifications

- `accountLifecycle` : deux mots de passe différents sont refusés avant tout appel d’inscription ; un mot de passe trop court reste refusé comme mot de passe faible ; l’écran d’inscription contient le second champ.
- `authFlow` et `sqlitePreviewLot03ConfirmationSignIn` : connexion refusée tant que l’adresse n’est pas confirmée ; après confirmation, le retour de l’application retire le panneau, la connexion réussit, et une nouvelle ouverture restaure la session. Une autre adresse non confirmée reste refusée.
- Couverture i18n du message d’écart et de l’adresse en attente.
- `tsc -p tsconfig.json --noEmit` : succès.
- `pnpm test` : 3224 succès.
- Suite Metro SQLite : 8 succès.
- Première moitié de `test:sqlite-preview` : 202 succès et 6 échecs. Cinq sont les échecs déjà vus sur `cb42c5b3` : couverture des consommateurs privés, contrat structurel, trois délais de la file vc6. Le sixième est l’assertion `Retry-After`, qui a lu 1999 ms au lieu de 2000 ms pendant la suite complète, puis 10 succès sur 10 au second passage isolé. Le nouveau test de confirmation a réussi dans cette suite.

Le lot 03 reste NO-GO jusqu’à la validation complète sur le Pixel : retour après le lien de confirmation, connexion de l’adresse confirmée, refus d’une adresse encore non confirmée, fermeture et réouverture, et inscription avec les deux champs de mot de passe.

Aucune fusion, aucune APK, aucune suppression de données, aucune modification distante.
