# Lot D7 — préparation SQLite, sans activation

Les drapeaux `PREVIEW_LIBRARY_SQLITE_MIGRATE` et `PREVIEW_LIBRARY_SQLITE_SYNC` restent faux.

La préparation s’arrête ici tant que les fondations ne sont pas prouvées sur appareil :

- inventaire physique Android réel, WAL, SHM et bases Expo ;
- conservation des racines après interruption ;
- rétention bornée des copies internes, sans suppression de copie unique ;
- synchronisation de deux clients indépendants, déjà couverte en Node ;
- qualification vc31→vc32 avec contenus non vides.

Aucun moteur SQLite nouveau n’est armé. Aucune migration Supabase de production.
