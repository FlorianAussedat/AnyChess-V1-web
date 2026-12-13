# Storage Lab · Checklist de recette manuelle (Pixel)

**Prérequis :** APK Storage Lab installée (`com.anychess.storagelab`), AnyChess / Preview éventuellement présents à côté. Aucun compte réel. Mode avion recommandé.

## Avant de commencer

- [ ] Noter SHA Git embarqué / build date
- [ ] Confirmer le titre « AnyChess Storage Lab » (pas Preview)
- [ ] Confirmer qu’aucune requête réseau n’est requise au démarrage
- [ ] Espace libre téléphone relevé (ne jamais remplir physiquement)

## Matrice automatisée (dans l’app)

- [ ] Choisir taille 0 puis 100 (ou 1000 si le téléphone le permet)
- [ ] Lancer « matrice automatisée »
- [ ] Vérifier statuts : `passed` pour generate / migrate / integrity / disk_full / corrupt
- [ ] `resume_after_forced_close` reste `needs_manual`
- [ ] Exporter le rapport (texte + JSON) via partage système

## Interruption physique guidée

- [ ] Suivre les 5 étapes à l’écran (préparer 202 → after_commit → force-stop → relancer → vérifier)
- [ ] Distinguer clairement : panne **simulée** (disk_full injecté) ≠ **mort de process** (force-stop)
- [ ] Après reprise : backend `sqlite_v1`, effectif exact, `integrity_check=ok`

## Isolation

- [ ] Données AnyChess / Preview inchangées
- [ ] Désinstaller Storage Lab ne touche pas aux autres packages

## Refus

Tout écart de contenu, publication partielle, écriture historique, ou accès réseau inattendu → arrêter, conserver le rapport, ne pas activer 02C en production.
