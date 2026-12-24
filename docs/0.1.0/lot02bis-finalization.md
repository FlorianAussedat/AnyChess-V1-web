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

## Expo, lecture seule

Jeton lu : compte `anychess`, propriétaire du compte `anychess`.

| Élément | Valeur distante | Valeur locale |
| --- | --- | --- |
| Projet | `@anychess/anychess` | projectId `f42b44f4-73ce-4752-82d9-38d12f094d55` |
| Slug Preview | `anychess` | `anychessnextpreview` |
| Slug Dev | aucun projet | `anychessnextdev` |

`@anychess/anychessnextpreview` et `@anychess/anychessnextdev` n’existent pas. Aucun projet distant n’a été créé ni renommé.

Corrections possibles, toutes soumises à votre autorisation :

1. Créer les projets Expo des nouveaux slugs, puis renseigner leurs projectId.
2. Renommer le slug du projet existant `anychess` vers `anychessnextpreview`.
3. Rétablir le slug local Preview à `anychess` pour réutiliser le projet existant, sans changer le package ni le scheme.

Tant qu’un de ces choix n’est pas fait, `eas build` refusera la Preview pour écart de slug.

## Signatures

Les deux keystores privés sont présents et correspondent aux empreintes publiques. Le certificat historique Preview est inchangé.

La procédure de sauvegarde chiffrée et de restauration est dans `docs/0.1.0/lot02bis-signing-custody.md`. Elle doit être faite sous votre contrôle, avant destruction de l’environnement qui détient encore les fichiers privés.

## Autoriser plus tard un SHA de compilation

Voir `docs/preview-github-actions.md`. Le SHA de ce lot n’est pas ajouté à `TRUSTED_SHAS`.
