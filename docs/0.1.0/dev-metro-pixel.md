# AnyChess Dev 0.1.0 — Metro et connexion Pixel

AnyChess Dev est un Expo Development Client. Une modification JavaScript ou TypeScript se charge par Metro et Fast Refresh. Elle ne demande pas une nouvelle APK.

Identité verrouillée au démarrage :

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.next.dev` |
| Scheme applicatif | `anychessnextdev` |
| Scheme Metro | `exp+anychessnextdev` |
| Version | `0.1.0` |
| versionCode | `1` |

Preview (`com.anychess.next.preview`) n’utilise pas Metro. Son APK embarque son propre bundle.

## Démarrer le serveur

Depuis `artifacts/mobile`, après installation des dépendances :

```bash
pnpm run dev
```

Équivalent : `node scripts/start-dev.mjs`.

Ce lancement :

- force `ANYCHESS_VARIANT=development` et `EXPO_PUBLIC_APP_CLIENT=dev` ;
- refuse un environnement Preview encore présent dans le shell ;
- active `--dev-client` ;
- active le tunnel Expo par défaut, y compris lorsque Cursor travaille dans un environnement distant.

Pour un Metro local sans tunnel, uniquement si le téléphone atteint directement la machine :

```bash
ANYCHESS_METRO_TUNNEL=0 pnpm run dev
```

Le terminal affiche le QR code et l’URL `exp+anychessnextdev://expo-development-client/?url=...`. Ne pas réutiliser une ancienne URL `exp+anychessdev` ni une URL `exp.direct` d’une session précédente.

## Connecter le Pixel

1. Installer AnyChess Dev 0.1.0 lorsque la compilation aura été autorisée. Cette recette ne compile aucune APK.
2. Le Pixel et le serveur n’ont pas besoin d’être sur le même réseau local si le tunnel est actif.
3. Ouvrir AnyChess Dev.
4. Scanner le QR code affiché par Metro, ou coller l’URL `exp+anychessnextdev://...` dans le Development Client.
5. Attendre le chargement du bundle. Modifier ensuite un fichier JavaScript ou TypeScript : Fast Refresh doit mettre à jour l’écran sans nouvelle APK.

Si le client affiche l’ancienne identité `com.anychess.dev`, c’est l’ancienne application. Elle ne se connecte pas à cette lignée.

## Ce que Metro ne fait pas

- Il ne sert pas AnyChess Preview.
- Il n’embarque pas de clé Supabase. Le cloud reste désactivé jusqu’au lot 03.
- Une modification native (plugin, Gradle, asset embarqué, module) demandera une nouvelle APK Dev, après autorisation, avec la signature dédiée `anychess-next-dev`.
