# AnyChess 0.1.0 — conservation des signatures Preview et Dev

Ce document ne contient aucune clé privée et aucun mot de passe.

Les keystores dédiés existent hors Git :

- Preview : `artifacts/mobile/.signing/anychess-next-preview-release.jks`, alias `anychess-next-preview`
- Dev : `artifacts/mobile/.signing/anychess-next-dev-release.jks`, alias `anychess-next-dev`

Les empreintes publiques sont `signing/next-preview-release-cert.json` et `signing/next-dev-release-cert.json`. Le keystore historique Preview et les anciennes clés restent inchangés.

## Pourquoi une sauvegarde est obligatoire

Les fichiers privés ne sont pas dans Git. Une copie qui n’existe que sur une machine de travail disparaît avec cette machine. Les secrets GitHub Actions, s’ils sont déposés plus tard, servent à compiler. Ils ne remplacent pas une sauvegarde indépendante.

## Sauvegarde chiffrée, sous votre contrôle

1. Sur la machine qui détient déjà les keystores, vérifier les empreintes publiques sans afficher les mots de passe.
2. Choisir vous-même une phrase de passe. Ne pas l’écrire dans Git, un rapport, un commentaire ou une conversation.
3. Créer une archive chiffrée contenant uniquement les deux keystores. Exemple avec `age` ou `gpg`, phrase saisie au clavier :

```bash
tar -C artifacts/mobile/.signing -cf - \
  anychess-next-preview-release.jks \
  anychess-next-dev-release.jks \
  | gpg --symmetric --cipher-algo AES256 --output anychess-0.1.0-android-keystores.tar.gpg
```

4. Conserver cette archive dans deux emplacements indépendants que vous contrôlez, par exemple un disque hors ligne et un coffre chiffré distinct.
5. Enregistrer séparément, dans votre gestionnaire de secrets, les mots de passe Preview et Dev, les alias, et la phrase de l’archive. Ne pas ranger la phrase dans la même archive.
6. Vérifier la restauration sur une machine de test : déchiffrer, rouvrir chaque keystore, comparer l’empreinte publique. Ne pas committer les fichiers restaurés.

## Restauration

1. Déchiffrer l’archive avec la phrase que vous seul détenez.
2. Replacer les keystores dans `artifacts/mobile/.signing/` avec le mode `0600`.
3. Ressaisir les mots de passe depuis le gestionnaire de secrets, jamais depuis Git.
4. Recalculer les empreintes et les comparer aux JSON publics.
5. Pour une compilation Preview autorisée, déposer ensuite les secrets GitHub `ANYCHESS_NEXT_PREVIEW_KEYSTORE_BASE64`, `ANYCHESS_NEXT_PREVIEW_STORE_PASSWORD`, `ANYCHESS_NEXT_PREVIEW_KEY_ALIAS` et `ANYCHESS_NEXT_PREVIEW_KEY_PASSWORD`.

## Actions manuelles

- Extraire les keystores et les mots de passe de la machine qui les détient encore, avant que cet environnement ne soit détruit.
- Créer l’archive chiffrée et les deux copies indépendantes.
- Ranger les mots de passe dans votre gestionnaire de secrets.
- Ne déposer les secrets GitHub qu’au moment d’une compilation autorisée.
