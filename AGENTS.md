# AnyChess — règles permanentes pour les agents

## AnyChess 0.1.0 — identités Android

Les variantes actives de la lignée 0.1.0 sont :

- AnyChess Preview : `com.anychess.next.preview`, scheme `anychessnextpreview`, version `0.1.0`, versionCode initial `1`. APK autonome, sans Metro.
- AnyChess Dev : `com.anychess.next.dev`, scheme `anychessnextdev`, Metro `exp+anychessnextdev`, version `0.1.0`, versionCode `1`. Expo Development Client.

Metro Dev : `pnpm run dev` dans `artifacts/mobile`. Voir `docs/0.1.0/dev-metro-pixel.md`.

Les anciens packages `com.anychess.preview` et `com.anychess.dev` restent historiques. Ne pas les réintroduire. Ne pas modifier le keystore Preview historique ni les anciennes clés.

## Branche officielle et stockage

Partir de la pointe distante de `major-update/0.1.0` et cibler cette même branche pour chaque lot validé. Vérifier les ancêtres avec `git merge-base --is-ancestor` avant toute intégration. Voir la [feuille de route](docs/audit-sante-architecture/trajectoire-0.1.0.md).

- SQLite est l’autorité métier locale. Les façades de compatibilité doivent rester liées au propriétaire et à la session SQLite. Aucun repli vers AsyncStorage natif.
- Préserver les données de la lignée 0.1.0. Toute évolution du schéma doit classer tables et colonnes dans le digest, justifier les exclusions et tester les anciennes copies.
- Le moteur historique de synchronisation reste désactivé. Une sauvegarde cloud ne vaut pas synchronisation.
- Ne pas réintégrer automatiquement les anciennes branches 0.0.7, 0.0.8 et 0.0.9. Elles restent rattachées à leurs cycles.
- Une fusion dans `main` ne sera envisagée qu’après le lot 06 complet, une nouvelle validation physique globale et une autorisation explicite du propriétaire. Aucune fusion automatique.

## Développement

- Une PR distincte par fonctionnalité ou correctif.
- Brancher depuis la dernière `major-update/0.1.0` (`git fetch origin major-update/0.1.0` puis `git switch -c cursor/<sujet>-252d FETCH_HEAD`).
- Plusieurs PR peuvent avancer en parallèle.
- Préfixe de branche : `cursor/<descriptive-name>-252d` (minuscules).

## Intégration et tests (quand on demande de mettre à jour Dev ou Preview)

1. Recenser les PR ouvertes 0.1.0 (`gh pr list` / GitHub).
2. Identifier dépendances, doublons et conflits.
3. Après autorisation, intégrer les PR concernées dans `major-update/0.1.0` sans perdre l’historique utile.
4. Vérifier la présence réelle des fonctionnalités attendues (marqueurs code + ascendance).
5. Exécuter typecheck et tests automatisés mobile.
6. Fournir la liste des PR intégrées et le **SHA exact** testé.

### PR à ne pas réintégrer aveuglément

- Anciennes PR Preview (ex. versionCode bas) qui **régresseraient** le `versionCode` Preview ou les credentials EAS.
- Docs Metro / tunnels obsolètes (URLs exp.direct périmées).
- Ne pas réintroduire d’anciennes configs Preview (keystore, package, projectId).

## Livraison Dev

- Démarrer Metro avec `pnpm run dev` dans `artifacts/mobile`.
- Fournir un lien `exp+anychessnextdev://…` et vérifier qu’il sert le bon commit.
- Si une modification **native** n’est pas dans l’APK installé : reconstruire Dev seulement après autorisation, avec la signature dédiée `anychess-next-dev`, `versionCode` 1 tant que la lignée 0.1.0 n’a pas encore d’APK publiée.
- Ne pas réutiliser le certificat debug Expo historique.

## Livraison Preview

Uniquement sur demande explicite :

- APK autonome 0.1.0, package `com.anychess.next.preview`.
- Signature dédiée `anychess-next-preview`, jamais le keystore EAS historique `iojq1fDJAw`.
- `versionCode` initial `1`, vc5 qualifiée sur Pixel. Ne jamais le baisser.
- Lien de téléchargement durable (GitHub Release).
- Aucune compilation avant autorisation.

## Protection Stable / main

- Pas de merge `main`, pas de build/publication Stable, sans ordre explicite.
