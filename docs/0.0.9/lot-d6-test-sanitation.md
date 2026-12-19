# Lot D6 — assainissement des tests

Les 18 échecs applicatifs et les 18 annulations du contre-audit #240 ont été rejoués sur l’arbre courant. Les annulations venaient du verrou de synchronisation global, corrigé au lot D5. Les textes d’accueil restent comparés par égalité exacte. Le pool de dossiers exige les deux identifiants de fichiers et au moins un chemin chacun, puis vérifie que les deux études sortent au tirage.

## Traitement

- Textes d’accueil : le test suit la formulation produit actuelle, avec égalité exacte.
- Déconnexion Pixel : l’inventaire attend aussi `anychess.cloud.workspaceGeneration.v1`. Une ligne historique trop grande peut être remplacée sans lecture préalable.
- Réglages : le test attend la file de persistance. Les assertions restent exactes.
- Revue et ouvertures : les identifiants d’écran suivent l’interface actuelle. Le tirage rejoue une ligne complète.
- Dossiers : un import reste hors révision tant qu’il n’est pas activé. Après activation, déplacement réel et relecture, le pool revoit les deux études.
- `Alert.alert` du laboratoire est remplacé par le dialogue applicatif.
- Le comparateur d’overlay refuse deux listes d’identifiants vides.

## Suite courante

`pnpm test` dans `artifacts/mobile` : 3171 tests, 3171 réussites, 0 échec, 0 annulation. `pnpm typecheck` passe.

## Non qualifié

Cette machine n’a ni ADB, ni Pixel, ni `/dev/kvm`. Aucune installation vc31→vc32, aucune mesure de saturation, aucune compilation. Les tests Node ne valent pas qualification Android.
