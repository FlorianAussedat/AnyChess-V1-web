# AnyChess 0.1.0 — Lot 03 : échec d’inscription sur Pixel 8 Pro

SHA de départ : `2abcfcca4c8dd4808a46b653c2b1e2f91a22f3c3`.
PR : #262.
Le SHA de cette correction est le commit qui contient ce rapport.

## Constat physique

Deux tentatives le 25 décembre 2026, 13h02 et 13h05 heure de Sydney, ont affiché « La sauvegarde sur cet appareil a échoué. ». Aucun e-mail de confirmation n’a été reçu. Le diagnostic local est resté invité, avec SQLite intègre.

Ce message est `cloud.localSaveFailed`. L’écran d’inscription n’affiche `cloud.signupDraftFailed` que lorsque le brouillon durable échoue après une identité distante déjà créée.

## Cause

L’inscription passe par `CloudSyncEngine.authenticate`, qui enveloppe la requête dans `withLibraryDocuments(..., true)`. Sur AnyChess Dev, ce stockage ouvre la base invitée publiée. Cette base a `library.active_backend = sqlite_v1`. Le contrôle historique `hasLibrarySchema` n’accepte que `async_v1` et lève `library_schema_invalid`. Le `catch` de `authenticate` transforme cette exception en `local_save_failed`, avant l’appel d’authentification.

La reproduction sur une base invitée `sqlite_v1` a donné : `signupCalls = 0`, résultat `local_save_failed`.

L’écriture durable du brouillon dans `sqlitepreview-session.db` n’a pas été atteinte. Le diagnostic physique, bases et WAL présents, intégrité correcte, est cohérent avec cet arrêt antérieur.

## Supabase, lecture seule

Entre 12h50 et 13h30 heure de Sydney, les journaux Auth et edge ne contiennent aucune requête `/auth/v1/signup`. Les quatre comptes `auth.users` datent d’octobre 2026. Aucun compte distant n’a été créé par ces deux tentatives.

## Pourquoi les tests ne l’ont pas vu

Les tests Lot 03 appellent `submitCreateAccount` avec un `signUp` injecté, ou un moteur dont le stockage est en mémoire et n’expose pas `withLibraryDocuments`. Ils n’ouvrent pas la base invitée publiée `sqlite_v1` derrière la façade `OpeningsCorpusKeyValueStorage`.

## Correction

Sur le runtime SQLite, l’authentification n’entre plus dans le verrou documentaire historique. Ce verrou protège le remplacement de documents KV. L’inscription SQLite ne parque pas et ne remplace pas la bibliothèque invitée. L’admission du propriétaire, l’écriture durable du brouillon et la synchronisation métier désactivée restent inchangées.

Le test `sqlitePreviewLot03SignupAdmission` crée une base invitée `sqlite_v1`, envoie une inscription avec mascotte, vérifie que la requête d’authentification part, que le brouillon de session est enregistré, et que les données invitées restent en place.
