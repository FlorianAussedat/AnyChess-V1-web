# AnyChess — règles permanentes pour les agents

## AnyChess 0.1.0 — identités Android

Les variantes actives de la lignée 0.1.0 sont :

- AnyChess Preview : `com.anychess.next.preview`, scheme `anychessnextpreview`, version `0.1.0`, versionCode initial `1`. APK autonome, sans Metro.
- AnyChess Dev : `com.anychess.next.dev`, scheme `anychessnextdev`, Metro `exp+anychessnextdev`, version `0.1.0`, versionCode `1`. Expo Development Client.

Metro Dev : `pnpm run dev` dans `artifacts/mobile`. Voir `docs/0.1.0/dev-metro-pixel.md`.

Les anciens packages `com.anychess.preview` et `com.anychess.dev` restent historiques. Ne pas les réintroduire. Ne pas modifier le keystore Preview historique ni les anciennes clés.

## Branche d’intégration

`major-update/0.0.8` est la **branche unique d’intégration** pour AnyChess Dev et Preview pendant le cycle 0.0.8.

- Toute livraison Dev / Preview part de cette branche (pointe distante à jour).
- Ne jamais traiter la « dernière PR » comme cumulative sans vérifier l’ascendance Git (`git merge-base --is-ancestor`, log).
- Ne jamais fusionner vers `main` ni publier Stable sans autorisation explicite de Florian.

La branche `major-update/0.0.7` reste réservée à son propre cycle et à ses éventuels correctifs. Ne pas y fusionner les PR 0.0.8. Ne pas réintégrer automatiquement les PR historiques 0.0.7 ; vérifier leur ascendance.

## Développement

- Une PR distincte par fonctionnalité ou correctif.
- Brancher depuis la dernière `major-update/0.0.8` (`git fetch` puis `git checkout -b cursor/<sujet>-252d`).
- Plusieurs PR peuvent avancer en parallèle.
- Préfixe de branche : `cursor/<descriptive-name>-252d` (minuscules).

## Intégration et tests (quand on demande de mettre à jour Dev ou Preview)

1. Recenser les PR ouvertes 0.0.8 (`gh pr list` / GitHub).
2. Identifier dépendances, doublons et conflits.
3. Fusionner les PR concernées dans `major-update/0.0.8` sans perdre l’historique utile.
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
- `versionCode` initial `1` ; ne jamais le baisser ensuite.
- Lien de téléchargement durable (GitHub Release).
- Aucune compilation avant autorisation.

## Protection Stable / main

- Pas de merge `main`, pas de build/publication Stable, sans ordre explicite.
