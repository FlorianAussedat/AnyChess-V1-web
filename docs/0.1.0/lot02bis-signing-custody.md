# AnyChess 0.1.0 — conservation des signatures Preview et Dev

Ce document ne contient aucune clé privée, aucun mot de passe et aucune phrase de passe.

Les keystores dédiés existent hors Git :

- Preview : `artifacts/mobile/.signing/anychess-next-preview-release.jks`, alias `anychess-next-preview`
- Dev : `artifacts/mobile/.signing/anychess-next-dev-release.jks`, alias `anychess-next-dev`

Les empreintes publiques sont `signing/next-preview-release-cert.json` et `signing/next-dev-release-cert.json`. Le keystore historique Preview et les anciennes clés restent inchangés.

## Sauvegarde chiffrée

Une archive AES-256 a été créée hors dépôt :

- fichier : `anychess-0.1.0-next-signing.tar.gz.gpg`
- SHA-256 de l’archive : `c4a5d9e45229ff78183c722cd9c5107e4169eec50d303bee166d1a9d2255f02e`
- contenu : les deux keystores et les deux fichiers d’environnement
- phrase de passe : fichier séparé, hors archive, hors Git, hors conversation

La restauration de cette archive a été vérifiée : les deux keystores se rouvrent et retrouvent les empreintes publiques.

Empreintes attendues :

- Preview : `93:68:95:39:C5:DF:31:60:47:0B:C5:A0:BC:D0:EF:3A:6B:E2:FA:5B:8D:29:30:36:E1:E0:E1:2E:74:35:A3:4B`
- Dev : `E8:AD:84:86:E7:CD:21:56:E8:73:32:A3:2A:F5:D2:BE:BD:45:9A:40:9A:0C:EF:89:1A:5A:2A:06:62:56:D4:56`

## Récupérer votre copie personnelle

1. Télécharger l’archive chiffrée fournie avec cette préparation. Vérifier son SHA-256.
2. Copier la phrase de passe depuis le canal sécurisé de votre espace personnel Cursor, dossier `anychess-next-010-signing`, fichier `recovery.passphrase`. Ne pas la coller dans une conversation, un commentaire ou GitHub.
3. Ranger l’archive et la phrase dans deux emplacements que vous contrôlez, par exemple un disque hors ligne et un gestionnaire de secrets. Ne pas les laisser uniquement dans l’environnement Cursor.
4. Déchiffrer une fois sur votre machine :

```bash
gpg --decrypt --output payload.tar.gz anychess-0.1.0-next-signing.tar.gz.gpg
tar -xzf payload.tar.gz
```

5. Rouvrir chaque keystore avec `keytool -list -v` et comparer l’empreinte SHA-256 aux valeurs publiques ci-dessus. Ne pas afficher ni conserver les mots de passe dans un fichier suivi par Git.
6. Effacer `payload.tar.gz` et les fichiers extraits de la machine de test une fois la copie personnelle rangée, ou les replacer uniquement dans `artifacts/mobile/.signing/` avec le mode `0600`.

## Restauration

1. Déchiffrer l’archive avec la phrase que vous seul détenez.
2. Replacer les keystores et les fichiers d’environnement dans `artifacts/mobile/.signing/` avec le mode `0600`.
3. Recalculer les empreintes et les comparer aux JSON publics.
4. Pour une compilation Preview autorisée, déposer ensuite les secrets GitHub listés ci-dessous. Les secrets GitHub servent à compiler. Ils ne remplacent pas votre sauvegarde indépendante.

## Secrets GitHub Preview

Noms uniquement :

- `EXPO_TOKEN`
- `ANYCHESS_NEXT_PREVIEW_KEYSTORE_BASE64`
- `ANYCHESS_NEXT_PREVIEW_STORE_PASSWORD`
- `ANYCHESS_NEXT_PREVIEW_KEY_ALIAS` = `anychess-next-preview`
- `ANYCHESS_NEXT_PREVIEW_KEY_PASSWORD`

Déposer ces valeurs dans GitHub → Settings → Secrets and variables → Actions. Ne jamais les coller dans une issue, une PR, un log ou cette conversation.

## Actions manuelles

- Copier l’archive chiffrée et la phrase de passe hors de l’environnement Cursor.
- Vérifier la restauration et les empreintes publiques.
- Déposer les secrets GitHub seulement après cette copie, et seulement lorsque vous le décidez.
- Ne pas compiler tant que vous n’avez pas autorisé le SHA exact.
