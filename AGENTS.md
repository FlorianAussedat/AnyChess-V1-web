# AnyChess — règles permanentes pour les agents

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

- Démarrer Metro depuis `major-update/0.0.8` actualisée :
  `ANYCHESS_VARIANT=development EXPO_PUBLIC_APP_CLIENT=dev pnpm exec expo start --dev-client --tunnel`
- Fournir un lien Expo (`exp+anychessdev://…`) et vérifier qu’il sert le bon commit.
- Si une modification **native** (Kotlin/Gradle/assets embarqués) n’est pas dans l’APK installé : reconstruire Dev `assembleDebug`, **même signature** debug Expo, `versionCode` 1, lien GitHub durable.
- Ne jamais demander de désinstaller l’app Dev.

## Livraison Preview

Uniquement sur demande explicite :

- APK autonome depuis `major-update/0.0.8`.
- Package `com.anychess.preview` + signature Preview EAS existante.
- Incrémenter `versionCode` (ne jamais le baisser).
- Lien de téléchargement durable (GitHub Release).
- Vérifier la compatibilité de mise à jour (même certificat, versionCode supérieur).

## Protection Stable / main

- Pas de merge `main`, pas de build/publication Stable, sans ordre explicite.
