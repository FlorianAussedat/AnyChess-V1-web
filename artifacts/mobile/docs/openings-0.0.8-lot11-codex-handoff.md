# Lot 11 → Codex / Lot 12 — passation visuelle

## État fonctionnel (lot 11 finalisé)

Le métier est **complet** côté agent : remote Supabase, consultation study complète, download partiel, compteur DEFINER, sanitization, signalement, i18n FR/EN.  
Le lot 12 est **uniquement** polish Éclipse / pixels — ne pas reporter de logique métier ici.

## Maquettes fournies

- `artifacts/mobile/docs/openings-lot11-community-catalog-mock.png` — catalogue (Section B).
- Écrans fonctionnels Éclipse déjà branchés (fonds `colors.background`, safe areas).

## Écrans à peaufiner (lot 12)

1. Catalogue communautaire (pills/cartes/icônes pièces vs maquette).
2. Fiche détaillée (hiérarchie typo, CTA, sélection d’items).
3. Consultation PGN/fiche (déjà sur moteur study — polish layout).
4. Publication + confirmation (wizard / densité).
5. Téléchargement (progression / succès).
6. Mes publications.
7. Bannière « Mis à jour depuis votre téléchargement ».
8. Formulaires de signalement.

## Contraintes

- Thème Éclipse uniquement ; contrôler fonds blancs/gris hérités et modales.
- Pas de refonte métier ; conserver isolation données et flux lot 11.
- i18n FR/EN déjà câblée (`community.*`).
- Ne pas démarrer le lot 12 avant validation staging Supabase (lots 10+11).

## Hors scope

Wiki, sync auto auteur, monétisation, APK/EAS/versionCode, migration prod.
