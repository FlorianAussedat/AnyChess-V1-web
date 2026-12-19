# Lot D2 — sauvegardes durables

## Défauts reproduits sur vc32

- L’écran écrivait les métadonnées après `create:ok` et avant l’export. Une erreur `SQLITE_FULL` sur cette écriture empêchait tout transfert.
- La lecture des métadonnées écrivait la clé historique vers la clé du compte.
- Le fichier interne avait un nom fixe. Une nouvelle création pouvait remplacer la dernière copie validée.

## Correctifs

- Le fichier validé est écrit d’abord dans un fichier de préparation, relu, puis publié. La copie courante précédente est conservée comme génération précédente avant publication.
- L’export et le partage partent dès que le fichier est validé. L’échec des métadonnées reste un avertissement.
- La lecture des métadonnées ne écrit plus. La clé historique n’est rendue que pour le même propriétaire.
- La récupération relit le fichier sans écriture AsyncStorage et refuse le fichier d’un autre compte.
- Le dossier du fichier est dérivé d’une empreinte du propriétaire, sans exposer l’identifiant dans le nom.

## Preuves

`artifacts/mobile/lib/personalBackup/__tests__/lotD2PersonalBackup.test.ts` couvre BAK-01 à BAK-09.

## Limites

- La restauration isolée est prouvée en mémoire, pas sur un Pixel.
- Aucune compilation APK, aucune fusion, aucune migration Supabase de production.
