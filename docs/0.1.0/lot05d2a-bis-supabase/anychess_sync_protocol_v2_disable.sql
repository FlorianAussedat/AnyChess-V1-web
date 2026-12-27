-- AnyChess 0.1.0 — Lot 05D.2A bis — Suspension du service sans perte de données.
-- FICHIER LOCAL NON APPLIQUÉ.
-- Les clients reçoivent anychess_sync:service_disabled et conservent leur outbox.
-- Réouverture : update anychess_sync.service set suspended = false;
update anychess_sync.service set suspended = true;
