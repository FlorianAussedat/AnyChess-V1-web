# Recette physique courte — AnyChess 0.1.0 lot 02 bis

Aucune APK n’est compilée dans ce lot. Cette recette s’exécute seulement après autorisation de compilation et installation des deux applications.

Les anciennes applications `com.anychess.preview` et `com.anychess.dev` peuvent rester installées. Les nouvelles identités s’installent à côté. Aucune migration de données n’est prévue.

## Préparation

1. Noter le SHA Git de la PR.
2. Vérifier les packages : Preview `com.anychess.next.preview`, Dev `com.anychess.next.dev`.
3. Vérifier les certificats publics : `signing/next-preview-release-cert.json` et `signing/next-dev-release-cert.json`.

## Preview — autonome, sans Metro

1. Installer uniquement l’APK Preview 0.1.0 autorisée.
2. Couper Metro. Ouvrir AnyChess Preview.
3. Vérifier le démarrage hors ligne, le diagnostic, une partie contre Stockfish, et la voix FR puis EN.
4. Créer une sauvegarde locale, la restaurer, puis rouvrir l’application.
5. Vérifier qu’aucun compte distant n’est demandé.

## Dev — Development Client et Metro

1. Installer uniquement l’APK Dev 0.1.0 autorisée.
2. Démarrer Metro avec `pnpm run dev` dans `artifacts/mobile`.
3. Connecter le Pixel comme décrit dans `docs/0.1.0/dev-metro-pixel.md`.
4. Vérifier le chargement via Metro, puis une modification JavaScript visible par Fast Refresh sans nouvelle APK.
5. Vérifier Stockfish, la voix, une sauvegarde locale et le diagnostic.

## Isolation

1. Les deux applications s’ouvrent séparément.
2. Une donnée créée dans Dev n’apparaît pas dans Preview, et inversement.
3. Les bases internes restent `sqlitepreview-guest.db`, `sqlitepreview-session.db` et `sqlitepreview-account-*.db`.
