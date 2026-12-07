# Lot 11 → Codex / Lot 12 — passation visuelle

## Maquettes fournies

- `artifacts/mobile/docs/openings-lot11-community-catalog-mock.png` — catalogue (Section B).
- Écrans fonctionnels Éclipse déjà branchés (fonds `colors.background`, safe areas, pas de flash blanc via `_layout`).

## Écrans à peaufiner (lot 12)

1. Catalogue communautaire (aligner pills/cartes/icônes pièces sur la maquette).
2. Fiche détaillée (hiérarchie typographique, CTA).
3. Consultation arbre / PGN (réutiliser study/tree view-only plus profondément).
4. Publication + confirmation (wizard).
5. Téléchargement (progression / succès).
6. Mes publications.
7. Bannière « Mis à jour depuis votre téléchargement ».

## Contraintes

- Thème Éclipse uniquement ; contrôler fonds blancs/gris hérités et modales.
- Pas de refonte métier ; conserver isolation données et flux lot 11.
- i18n FR/EN déjà câblée (`community.*`).

## Hors scope lot 12 démarrage

Wiki, sync auto auteur, monétisation, APK/EAS/versionCode.
