# Protocole Pixel 8 Pro — Storage Rehearsal vc9

**Package :** `com.anychess.storage.rehearsal` · **versionCode 9** · arm64-v8a  
**Certificat :** identique vc1–vc8 (`20:18:EA:7F:…:85:7F`)

Les URL, SHA-256 APK et SHA git embarqué sont ceux de la release GitHub vc9, vérifiés sur le fichier retéléchargé.

Objectif : prouver d’abord **quel binaire tourne**, puis créer / restaurer un `.anychess`. Distinguer identité, create, transfert, restore.

## Installation

1. Conserver l’app actuelle — **ne pas désinstaller**.
2. Installer vc9 **par-dessus**.
3. Ouvrir → console. Recopier **toutes** les lignes d’identité :
   - SHA
   - versionCode natif — attendu **9**
   - SHA build natif
   - SHA JS config
   - SHA bundle JS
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
