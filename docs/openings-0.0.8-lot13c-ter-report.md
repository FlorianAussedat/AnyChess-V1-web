# Lot 13C ter — rapport

Branche : `cursor/lot13c-ter-openings-ux-c3c4`  
Base : `major-update/0.0.8` @ `22342fd` (docs vc27) · Preview de référence vc27 @ `79100f4`  
**Pas de merge. Pas d’APK / EAS.** Importations Android / `local_quota` reportées à 0.0.9. Score → 13C quater.

## 1. Modifications

1. Accueil Ouvertures : CTA dorée **Réviser le répertoire** + grille 6 tuiles ; suppression Mon entraînement / compteurs.
2. `/openings/training` → redirect `/openings/review` (moteur Intelligent conservé dans `openingRevision`).
3. Progression : suppression **Que travailler maintenant ?** ; lien vers révision.
4. Réviser : 3 stratégies (Intelligent / Manuel / Aléatoire) ; 5/10/20 ; lignes ouvertes ; garde manuelle vide.
5. Arbre : filtres compacts (camp / mode / périmètre / exploration / dossier) ; indicateurs Standard / Connaissances / Difficultés séparés.
6. Clavier : auto-submit positionnel non ambigu (Réciter inclus) ; O-O / O-O-O atomiques ; promotions gardées.

## 2. Menus / surfaces retirés

| Retiré | Remplacement |
|---|---|
| Mon entraînement | CTA Réviser le répertoire |
| Programme / Entraînement du jour | Mode Intelligent |
| Compteurs dossiers/fichiers hub | — |
| Que travailler maintenant ? | Intelligent + onglets Connaissances / Performances / Difficultés |
| Stratégie UI « Erreurs fréquentes » | Priorisation dans Intelligent + stats Difficultés |

## 3. Dépendances pédagogiques conservées

- `lib/openingRevision` (SRS, mix intelligent, frequent-errors engine reason, 5/10/20).
- `lib/openingTraining/*` (lib intacte ; plus consommée par le hub).
- Activations manuelles, Jouer/Réciter, commentaires finaux, analyze-from-course, imports + diagnostic Preview.
- Soft-caps arbre 450/120, cull, LOD, vue branche/globale.

## 4. Contrat des filtres arbre

Périmètre filtre les **lignes pédagogiques** (`filterForestByPedagogicalPerimeter`) puis reconstruit la forêt (ancêtres gardés). Ne mute jamais SRS / activations / connaissances. Périmètre vide → message + reset « Toutes les lignes ».

## 5. Formules indicateurs arbre

| Mode | Indicateur | Formule |
|---|---|---|
| Standard | structure uniquement | aucun % maîtrise sur nœuds |
| Connaissances | `acquired/total` | lignes du périmètre passant par le nœud ; segments proportionnels |
| Difficultés | taux d’erreur 1er essai | `firstTryErrors / firstTryEvaluable` ; 0 % vert · (0,25) % doré · ≥25 % corail · indispo gris |

## 6. Clavier — auto-validation

`moveKeypadAutoSubmit` : buffer form-complet **et** `parseChessVoice(..., strict)` résout **un** coup légal pour le FEN courant. Jamais le coup attendu pédagogique. Préfixes de `O-O-O` non soumis ; touches `O-O` / `O-O-O` atomiques. Promotion bloquée jusqu’à la pièce. Verrou anti double-submit.

## 7. Tests

- `lot13cTerUx`, `openingTreeLot13cTer` (+ perf), `moveKeypadAutoSubmit`, contracts 12B/13C bis / PR06 / stats UX, i18n coverage, typecheck — verts.
- Perf périmètre (VM) : ~4.5 ms / 31 ms / 151 ms pour 100 / 1 000 / 5 000 lignes.

## 8. Captures

Plateforme : **harness web Chromium headless** (`scripts/stats-preview`, 412×860) — **pas** des captures Android natives Pixel.  
Dossier : `docs/lot13c-ter/captures/`.

## 9. Hors périmètre (respecté)

Score 13C quater · stockage 0.0.9 / `local_quota` · SQLite bibliothèque · 13D/13E · Supabase prod · merge · EAS/APK.
