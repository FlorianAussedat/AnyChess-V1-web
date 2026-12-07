# Algorithme intelligent — documentation Lot 05

Source de vérité : `artifacts/mobile/lib/openingRevision/*`  
Surface UI : `lib/openingTraining` (projection, **pas** un second moteur).

## Intervalles SRS

`OPENING_SRS_INTERVAL_DAYS = [1, 3, 7, 14, 30, 60, 90]`  
Avancement uniquement sur réussite indépendante (parfaite) avec écart ≥ `OPENING_SRS_INDEPENDENT_GAP_MS` (18 h) et jamais avant `nextDueAtIso`.

Les états SRS sont **propres à chaque mode** (`play` / `recite-line`).  
Les connaissances pédagogiques (acquise / en apprentissage / non travaillée) sont **partagées** entre modes et calculées aussi sur les lignes **désactivées**.

## Mix cible 25 % de nouveautés activées

Constantes (`OPENING_INTELLIGENT_MIX`) :

- `revisionShare = 0.75`
- `newShare = 0.25`

### Quand intervient-il ?

1. **Plan soft initial** (`buildOpeningSessionPlan`, stratégie `intelligent`)  
   - On calcule une taille cible (mode libre = toutes les dues/overdue/fragiles/near + une proportion de nouveautés).  
   - `revisionSlots ≈ target × 0.75`, `newSlots = target − revisionSlots`.  
   - Les « nouveautés » = lignes **activées** avec statut `new` / score null (**jamais** les lignes inconnues désactivées du répertoire d’apprentissage).

2. **Recalculs live** (`pickNextIntelligentLive`, après épuisement du plan soft)  
   - Tirage de Bernoulli ≈ 25 % nouveauté / 75 % révision à chaque coup.  
   - Diversité via `usedKeys` / `lastKey`.

### Réduction sous pression de retard

- **Plan soft** : si `overdue.length >= cappedTarget`, les nouveautés sont ramenées à **au plus 1** slot ; note `overdue-pressure`.  
- **Live** : si `overdue.length >= max(3, ceil(pool × 0.3))`, `newShare` est plafonné à **0,10**.

### Plan initial vs session libre entière

- Le mix 25 % structure le **plan soft** (première vague) et chaque **pick live** ensuite.  
- Ce n’est **pas** une garantie exacte sur toute la session libre (longueur libre = l’utilisateur s’arrête quand il veut).  
- Les recalculs live **ne réutilisent pas** un tirage plat hors périmètre : le pool reste celui du scope de session.

## Priorités (plan soft)

1. Overdue (`nextDue` avant le jour calendaire local courant, ou plus d’1 j de retard)  
2. Due (fenêtre due / status `due`)  
3. Fragile  
4. Near-due (≤ 2 j)  
5. Reste (`fallback`)  
6. Nouveautés activées (`new-line`) — mix 25 %

## Après le plan

`pickNextIntelligentLive` recalcule les buckets sur le **pool activé du périmètre** — **jamais** de bascule silencieuse en tirage plat hors scope.  
Un pool scoped vide **ne s’élargit pas** au répertoire entier.

## Périmètre de session

`OpeningSessionScope` (side + ids de dossiers récursifs) est conservé pour :

- la première ligne,  
- les recalculs live,  
- le passage à la ligne suivante (play / continue).

## Exemples chiffrés

| Situation | Effet |
|-----------|-------|
| 12 dues dont 4 en retard + 20 new activées | Plan priorise 4 overdue puis dues ; ~25 % new sauf `overdue-pressure` |
| 0 due, 8 fragiles | Note `no-due` ; recommandations fragile |
| 200 Maróczy + 5 autres, toutes dues | Intelligent : échéance/difficulté d’abord |
| Ligne désactivée Lot 03 | Absente du pool de révision ; peut apparaître en suggestion « connue, non activée » |

## Matrice recommandations → codes UI

| `OpeningSelectionReason` | `TrainingReasonCode` |
|--------------------------|----------------------|
| overdue | overdue-days |
| due | due-today |
| near-due | near-due |
| fragile | fragile |
| frequent-errors | frequent-errors |
| recent-reveal | recent-reveal |
| new-line | activated-never-evaluated |
| fallback | fallback (ou assisted / fragile / FE **si** preuves factuelles) |

Un `fallback` **n’est jamais** présenté comme « consolidation » sans donnée.

## Échéances (graphique 7 jours)

- Journées **calendaires locales** (`setDate`), pas une simple division par 86 400 000.  
- Retards : intégrés dans la barre d’**aujourd’hui** (`overdueCount`), jamais perdus.  
- Distinction : dépassée / plus tard aujourd’hui / future / sans échéance.  
- Le graphique montre les échéances **actuellement connues**, pas une prédiction certaine.

## Erreurs fréquentes

Seuil inchangé : **≥ 3** présentations distinctes.  
Filtrage : périmètre, lignes existantes activées, révision de contenu, mode.  
Unités séparées : **lignes** vs **positions** problématiques.

## Apprentissage

Suggestions `buildLearningSuggestions` : dossier réellement étudié (sessions `learn`), commencée non acquise, non travaillée (toutes variantes), connue non activée.  
**Aucune activation automatique.** Navigation : `pathId` exact ; dossier sans `fileId` inventé.
