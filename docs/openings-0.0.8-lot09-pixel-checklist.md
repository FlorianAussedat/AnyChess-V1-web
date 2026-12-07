# Lot 09 — Checklist Pixel (différée → lot 13)

Ne **pas** cocher comme exécutée avant APK lot 13.  
PR brouillon lot 09 · branche `cursor/backup-restore-01-c3c4` · pas d’EAS / APK / versionCode.  
Cumulative avec lots 01–08. Suite lot 10 : `docs/openings-0.0.8-lot10-pixel-checklist.md`.

## À vérifier sur Pixel 8 Pro (après APK lot 13)

- [ ] Entrée Paramètres → Sauvegardes et restauration
- [ ] Création fichier `.anychess` (SAF) + partage
- [ ] Statut « dernière sauvegarde » seulement après succès
- [ ] Restauration avec aperçu et confirmation
- [ ] Annulation avant confirmation : aucune écriture
- [ ] Échec simulé / interruption : données antérieures intactes
- [ ] Changement de compte pendant opération : refus / pas de mélange
- [ ] Sync cloud bloquée après restore jusqu’à reprise explicite
- [ ] Perf / mémoire sur 1 000 et 5 000 lignes
- [ ] Thème Éclipse ; safe areas ; FR/EN
- [ ] Non-régression lots 01–08 (stats, Mon entraînement, arbre)

### Docs

- `artifacts/mobile/docs/openings-0.0.8-lot09-personal-backup.md`
- `artifacts/mobile/docs/openings-0.0.8-lot09-audit.md`
- `artifacts/mobile/docs/openings-0.0.8-lot09-codex-handoff.md`
- `docs/openings-lot09-mes-sauvegardes-mock.png`
