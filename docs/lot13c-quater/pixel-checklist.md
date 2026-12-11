# Checklist Pixel — Lot 13C quater (préparation vc29)

La recette Android native n’est **pas** validée tant que la vc29 n’est pas construite et installée. Ne pas lancer le build dans ce lot.

## Backend et stockage

- [ ] Journal SQLite Expo natif par compte
- [ ] Mode avion : écriture, lecture hub, reprise d’épisode
- [ ] Refus réel d’écriture AsyncStorage hors corpus ; score « non confirmé »
- [ ] Crash forcé pendant panne d’écriture : perte limitée aux événements non flushés

## Jouer

- [ ] Ouverture Analyse puis retour : moteur adversaire intact
- [ ] `withheld` / `partial-from-join` : pas de bonus injustifié
- [ ] Indices / révélation / erreurs / réessai
- [ ] Ligne acquise due vs anticipée (bonus +1 vs 0)
- [ ] Farming immédiat : un seul bonus learning

## Réciter

- [ ] Compteur d’erreurs pédagogique
- [ ] Mode à l’aveugle : bilan non bloquant, commentaires non bloquants
- [ ] Parked → reprise avec même `scoreEpisodeId`
- [ ] Safe areas Android

## UI vs maquettes

- [ ] Hub Ouvertures + carte score
- [ ] Page Score 7/30/90/Tout, courbe négative
- [ ] Qualité, indices, score par ouverture, historique, bilan
- [ ] Comparer aux huit maquettes 13C quater fournies

## Preview

- [ ] Package `com.anychess.preview`, certificat historique, signature v2+v3
- [ ] `versionCode` > vc28, chaîne GitHub Actions inchangée
