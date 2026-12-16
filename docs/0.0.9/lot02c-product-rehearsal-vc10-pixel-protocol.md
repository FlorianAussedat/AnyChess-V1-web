# Protocole Pixel 8 Pro — Storage Rehearsal vc10

**APK :** [téléchargement direct](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc10/AnyChess-Storage-Rehearsal-0.0.9-vc10.apk)  
**SHA-256 :** `7a90538e025f2c687eb21b9dd95373089c7ced8d8eafe948fa81b2e3b9ec4291`  
**SHA embarqué :** `6e587308e503809bc928bcff43bd73cf51256fbf`  
**SHA-256 bundle Hermes :** `3bda974ea765d50ff258a5e2e47d009635958bbafb6a38265f907f999ec4969f`  
**Package :** `com.anychess.storage.rehearsal` · **versionCode 10** · arm64-v8a  
**Certificat :** identique vc1–vc9 (`20:18:EA:7F:…:85:7F`)

Objectif : distinguer **identité**, **création interne**, **export SAF**, **partage Android**. `transfer:ok` n’existe plus. Un partage fichier n’est pas un enregistrement Drive.

RCA vc9 : [lot02c-product-rehearsal-vc9-transfer-rca.md](./lot02c-product-rehearsal-vc9-transfer-rca.md).

## Installation

1. Conserver l’app actuelle — **ne pas désinstaller**.
2. Installer vc10 **par-dessus**.
3. Ouvrir → console. Recopier **toutes** les lignes d’identité :
   - SHA
   - versionCode natif — attendu **10**
   - SHA build natif — attendu `6e587308e503809bc928bcff43bd73cf51256fbf`
   - SHA JS config — même valeur
   - SHA bundle JS — attendu `3bda974ea765d50ff258a5e2e47d009635958bbafb6a38265f907f999ec4969f`
   - Origine bundle — attendu `apk-embedded…`
   - Cohérence — attendu `natif = JS`
4. Si versionCode natif ≠ 10 **ou** SHA natif = `6b91eb45…` / `3fdb770…` / `78fd1dfd…` : l’APK vc10 n’est pas celle qui tourne. Arrêter. Joindre ces lignes.

## A. Création interne

Seulement si l’identité vc10 est confirmée.

1. Console → **Sauvegardes personnelles** → **Créer une sauvegarde**.
2. Noter le nom `AnyChess-sauvegarde-….anychess` et la taille.
3. Attendu avant / pendant le transfert :
   - `create:ok`
   - plus de `{count}` `{size}` `{when}` `{filename}` bruts
4. `create:ok` signifie que l’artefact interne `anychess-last-create.anychess` a été écrit, relu, et revalidé. La taille affichée est celle relue, plus seulement la mémoire.

## B. Export SAF (dossier choisi)

Après `create:ok`, Android doit proposer un **dossier** (SAF), pas d’abord la feuille de partage.

1. Choisir un dossier visible (Téléchargements, ou Drive si le sélecteur le permet).
2. Attendu si l’écriture + relecture réussit :
   - `export:saved`
   - `share:skipped`
   - `transfer:saved`
   - dialogue « Fichier enregistré et relu dans le dossier choisi »
3. Ouvrir ce dossier. Le `.anychess` doit être présent, taille proche de celle affichée.
4. Si le sélecteur est annulé : `export:cancelled` `share:skipped` `transfer:cancelled`. Pas de partage automatique.

`export:saved` est la seule preuve d’écriture dans le dossier SAF.

## C. Partage Android

Seulement si SAF n’aboutit pas (`export:unavailable` ou `export:failed`). L’app propose alors le partage fichier.

1. La feuille **ne doit pas** titrer uniquement « Texte à partager » avec le nom seul.
2. Attendu :
   - `share:file`
   - `transfer:shared-file`
   - dialogue : le fichier est **proposé** au partage ; ce n’est **pas** une preuve Drive
3. Choisir **Drive** ou **Fichiers**. Attendu : un vrai `.anychess` (pas un `.txt` contenant seulement le nom).
4. Dans Drive / Fichiers, ouvrir ou télécharger le fichier. Il doit commencer par le texte de sauvegarde AnyChess, taille proche de l’écran.
5. Si la feuille est fermée sans cible : `share:cancelled`. La création interne reste `create:ok`.

## D. Restauration (optionnelle, après un fichier réellement obtenu)

1. Drift : renommer une partie.
2. Restaurer le `.anychess` **lu depuis le dossier SAF ou depuis Drive/Fichiers**, pas depuis un texte partagé.
3. Attendu : drift annulé, console « Prêt ».

## Interdits

- Ne pas désinstaller.
- Ne pas installer Stable / Preview / Storage Lab sur les mêmes données.
- Ne pas activer SQLite produit, ne pas fusionner #233.
- Ne pas traiter `transfer:shared-file` comme un enregistrement Drive.
