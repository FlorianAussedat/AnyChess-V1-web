# Protocole Pixel 8 Pro — Storage Rehearsal vc9

**APK :** [téléchargement direct](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc9/AnyChess-Storage-Rehearsal-0.0.9-vc9.apk)  
**SHA-256 :** `034161f7da0d529d54b85554ca4a19086bbbe2d6d7eab1d0df8c310060ca7f99`  
**SHA embarqué :** `6b91eb45ce8b54782c3cca2fcb7302aa432c3fb7`  
**SHA-256 bundle Hermes :** `1da3ba8cab1f67a06649c34e12493480d5e2e36df41814dad06dc7dbfcdf7e1f`  
**Package :** `com.anychess.storage.rehearsal` · **versionCode 9** · arm64-v8a  
**Certificat :** identique vc1–vc8 (`20:18:EA:7F:…:85:7F`)

Objectif : prouver d’abord **quel binaire tourne**, puis créer / restaurer un `.anychess`. Distinguer identité, create, transfert, restore.

## Installation

1. Conserver l’app actuelle — **ne pas désinstaller**.
2. Installer vc9 **par-dessus**.
3. Ouvrir → console. Recopier **toutes** les lignes d’identité :
   - SHA
   - versionCode natif — attendu **9**
   - SHA build natif — attendu `6b91eb45ce8b54782c3cca2fcb7302aa432c3fb7`
   - SHA JS config — même valeur
   - SHA bundle JS — attendu `1da3ba8cab1f67a06649c34e12493480d5e2e36df41814dad06dc7dbfcdf7e1f`
   - Origine bundle — attendu `apk-embedded…`
   - Cohérence — attendu `natif = JS`
4. Si versionCode natif ≠ 9 **ou** SHA natif = `78fd1dfd…` / `3fdb770…` : l’APK vc9 n’est pas celle qui tourne. Arrêter la recette create. Joindre ces lignes.

## A. Création

Seulement si l’identité vc9 est confirmée.

1. Si besoin, déplacer une partie (mutation structurelle).
2. Console → **Sauvegardes personnelles** → **Créer une sauvegarde**.
3. Attendu : pas de `[unknown/unknown] library_page_required`. Un échec restant doit afficher une phase/code classés.
4. Noter nom, taille, transfert `ok` / `cancelled` / `failed`.

## B. Restauration

1. Drift : renommer une partie.
2. Restaurer le `.anychess` créé.
3. Attendu : drift annulé, console « Prêt », restore pending = non.

## Interdits

- Ne pas désinstaller.
- Ne pas installer Stable / Preview / Storage Lab sur les mêmes données.
- Ne pas activer SQLite produit, ne pas fusionner #233.
