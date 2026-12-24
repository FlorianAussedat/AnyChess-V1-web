# AnyChess 0.1.0 — Finalisation du lot 02 bis

PR : #261  
SHA de départ : `bbe962422aea3e0da51f152b47a6cd3eaf996093`  
SHA livré : voir le commit de tête de cette PR après publication.

Aucune APK. Aucune fusion. Aucune intervention Supabase. Packages, fonctionnalités, SQLite et Metro inchangés.

## Compilation Preview

EAS CLI 28.2.0 avec `credentialsSource: local` lit `credentials.json` à la racine du projet, puis injecte le keystore dans le worker. L’archive EAS exclut `.signing/`, et le plugin Gradle ne doit plus écrire une seconde configuration de signature.

Mécanisme unique retenu :

- le workflow écrit `credentials.json` et le keystore temporaire, sans journaliser les secrets ;
- EAS CLI 28.2.0 résout ces credentials et les transmet au worker ;
- `withPreviewSigning` conserve uniquement le garde de certificat ;
- les contrôles de certificat, SHA Git, SHA-256 et provenance restent en place ;
- `credentials.json`, le keystore temporaire et `.env` sont effacés après le job.

Les tests `scripts/__tests__/previewEasCredentials.test.mjs` appellent le lecteur réel d’EAS CLI 28.2.0.

## Expo, projet conservé

Le projet Expo existant `@anychess/anychess` est conservé.

| Élément | Valeur |
| --- | --- |
| Projet | `@anychess/anychess` |
| projectId | `f42b44f4-73ce-4752-82d9-38d12f094d55` |
| owner | `anychess` |
| Slug Preview | `anychess` |
| Package Preview | `com.anychess.next.preview` |
| Scheme Preview | `anychessnextpreview` |
| Slug Dev | `anychessnextdev` |
| Package Dev | `com.anychess.next.dev` |
| Scheme Dev | `anychessnextdev` |

Le contrôle en lecture seule confirme que le slug local Preview, le projectId et l’owner correspondent au projet distant. Aucun projet Expo n’a été créé ni renommé.

AnyChess Dev reste sur le parcours local Metro. Aucun projet Expo supplémentaire n’est créé. Les liens d’authentification restent liés aux schemes dédiés, pas au slug.

## Signatures

Les deux keystores privés sont présents et correspondent aux empreintes publiques. Le certificat historique Preview est inchangé.

Une sauvegarde chiffrée AES-256 a été créée hors Git. L’archive contient les deux keystores et leurs fichiers d’environnement. La phrase de passe n’est pas dans le dépôt, ni dans le rapport, ni dans la conversation. La restauration de cette archive retrouve les empreintes publiques.

Procédure et empreinte de l’archive : `docs/0.1.0/lot02bis-signing-custody.md`.

## Secrets GitHub et autorisation du SHA

Les secrets Preview à déposer, uniquement dans GitHub Settings :

- `EXPO_TOKEN`
- `ANYCHESS_NEXT_PREVIEW_KEYSTORE_BASE64`
- `ANYCHESS_NEXT_PREVIEW_STORE_PASSWORD`
- `ANYCHESS_NEXT_PREVIEW_KEY_ALIAS`
- `ANYCHESS_NEXT_PREVIEW_KEY_PASSWORD`

Cet agent ne peut ni lister ni écrire ces secrets. Aucune valeur n’est publiée.

Parcours d’autorisation, après votre copie personnelle de la sauvegarde :

1. Confirmer que l’archive se déchiffre et que les empreintes publiques correspondent.
2. Déposer les secrets GitHub, sans coller leur valeur dans un commentaire, une issue ou cette conversation.
3. Autoriser explicitement la compilation du SHA de tête de cette PR.
4. Seulement après cette autorisation, ajouter ce SHA seul dans `TRUSTED_SHAS`.
5. Déclencher le workflow Preview avec `git_ref` égal à ce SHA exact.

Tant que la compilation n’est pas autorisée, le SHA n’est pas ajouté à `TRUSTED_SHAS`. Voir `docs/preview-github-actions.md`.
