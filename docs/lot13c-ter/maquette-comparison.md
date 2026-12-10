# Comparaison maquettes ↔ implémentation (Lot 13C ter)

Référence : `docs/lot13c-ter/AnyChess-13C-ter-Maquettes.png` (+ PDF).  
Captures : harness **web Chromium** (`docs/lot13c-ter/captures/`) — pas APK native.

| Maquette | Capture | Écarts notables |
|---|---|---|
| 01 Accueil | `01-accueil-ouvertures.png` | CTA dorée + 6 tuiles ; titres i18n réels (pas chiffres fictifs). |
| 02 Progression transition | `04-progression-connaissances.png` | Onglet Que travailler retiré ; donut/connaissances conservés. |
| 03 Intelligent | `02-reviser-intelligent.png` | 3 tuiles + 5/10/20 ; lignes planifiées. |
| 04 Manuel vide | `03-reviser-manuel-vide.png` | Message + démarrage bloqué. |
| 05–08 Arbre | `05`–`07` | Filtres en sheets/toolbar ; modes Standard/Connaissances/Difficultés. |
| 09–10 Clavier | (tests unitaires) | Harness web n’embarque pas Réciter ; couverture `moveKeypadAutoSubmit`. |
