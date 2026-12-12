# 02A · Protection du démarrage et des données existantes

## Décision proposée à Florian

Le chemin de démarrage historique ne peut plus appeler la remise à zéro du corpus. Une ancienne installation non qualifiée s’arrête sur un écran de protection. Ce choix peut limiter l’accès à des données encore présentes. Le bouton Réessayer ne force aucune conversion. Ne pas distribuer avant la recette Android sur installation synthétique isolée.

Base vérifiée de la PR #227, 73041e23ffb2ee36b200c312ef38a4caed0b6d3a, cinq documents ajoutés uniquement. Fusion dans major-update/0.0.9 au commit d6b6054a99fa96664f7ed42c28242396b354a183. Branche cursor/startup-safety-02a-252d. Aucune intervention sur 0.0.8, main, #224 ou Supabase. Aucun APK ni changement de version. La bibliothèque reste dans gameLibrary.v1.

## Causes confirmées et corrections

|Avant|Modification 02A|Preuve ou limite|
|---|---|---|
|Une erreur devenait 0. parseInt acceptait des préfixes numériques. La transition 1 → 2 vidait les deux moteurs avant le tampon final.|schemaVersion.ts distingue null, entier canonique et erreur. Registre automatique vide, retrait du module de purge. Initialisation réservée au cas vierge.|Comparaisons des deux moteurs avant/après refus répétés. Les anciennes données restent en attente de récupération.|
|Le layout absorbait l’erreur et le bouton relançait directement la restauration.|Point d’entrée commun, contrôle physique avant stores, écran de protection, chargement initial des préférences sans écriture.|Tests d’ordre, d’arrêt et de reprise. Rendu Android à vérifier.|
|Une ouverture rejetée restait mémorisée. La simple présence des tables suffisait.|Réessai du singleton, contrôle de version, moteur, tables attendues et FK. Inspection du répertoire natif avant création.|Tests SQL et simulation de panne. Le contrat actuel accepte user_version 0 et engine sqlite_v1 uniquement.|
|La connexion de transaction remplaçait temporairement la connexion partagée.|Connexion Expo privée, file ordonnée et adaptateur limité à la transaction. Appels du score et du corpus adaptés ensemble.|Deux écrivains et rollback sur SQLite Node. Le moteur mémoire simplifié ne prouve pas les garanties Android.|
|Une erreur de mise à jour du PGN laissait une projection seule. Des énumérations en erreur pouvaient renvoyer une liste vide.|Écriture du corps et projection dans une transaction. Exceptions propagées. Contrôle des deux représentations au démarrage et refus d’une découverte incomplète des documents.|Déclencheur SQL provoquant un échec après écriture KV. La réception multi-document reste séquentielle.|
|Le propriétaire des lignes SQL reposait sur l’état applicatif du moment.|Liaison et intention de bascule en SQL, double contrôle des sauvegardes de répertoire, vérification avant synchronisation. Retrait du recours à un espace vide lors d’un double échec de déconnexion.|La liaison identifie un espace actif, sans transformer les anciennes tables en tables multi-comptes.|
|Des erreurs de capacité partageaient le même message.|Codes de récupération sans contenu privé. Les symptômes indécidables restent explicitement indéterminés.|SQLITE_FULL seul ne distingue pas la limite logique de l’espace physique.|

## Invariants et risques résiduels

- Ne pas effacer les sources historiques, générer de suppression distante ou publier une bibliothèque vide sur erreur de lecture. Les opérations explicites existantes de restauration et de changement de compte conservent leurs propres règles de remplacement. Le contrôle de démarrage n’est pas un verrou universel sur tous les modules.
- Une v2 lisible et attribuée peut être contrôlée sans écrire dans AsyncStorage. Le contrôle durable dans SQLite sert de fondation à la reprise. Un disque réellement plein ou une base verrouillée peut bloquer cette étape. Le premier marquage d’une installation vierge reste une écriture distincte.
- Aucun rapprochement automatique des deux corpus. Les écritures validées d’un moteur ne peuvent pas être annulées atomiquement avec celles de l’autre. Un état pending persistant exige une investigation explicite. Aucune restauration depuis un ancien binaire.
- Une session concordante et le marqueur actif v2 sont des preuves applicatives locales, sans authentification réseau. Ils ne permettent pas de certifier l’origine de chaque ligne ancienne. En présence d’une anomalie détectée, le lot bloque tout l’espace. Aucune visionneuse de secours séparée n’est ajoutée.
- La vérification lit les projections une à une et décompresse les documents partagés. Un grand nombre de passages natifs et un gros document logique peuvent ralentir le démarrage. Mesurer avant toute diffusion. Les coûts de mémoire, les délais et les erreurs du système de fichiers Expo restent à éprouver sur Pixel.
- Les lecteurs d’archives et le format des parties restent inchangés. Les opérations de restauration v1/v2 continuent de passer par le coordinateur existant. Le support web du corpus demeure en mémoire.

## Avant décision sur 02B

1. Examiner le [contrat](lot02a-startup-contract.md), en particulier les blocages préventifs des versions historiques et du changement d’espace.
2. Exécuter la [recette native](lot02a-recovery-tests.md) sur données synthétiques. Confirmer le chemin de stockage Expo, la compatibilité d’une v2 existante, le temps d’ouverture et l’accès hors ligne.
3. Qualifier les échecs de la suite générale également observés sur la base, particulièrement ceux du cloud et des répertoires. Exiger une preuve de non-régression sur les parcours de changement d’espace.
4. Valider la politique de récupération assistée et le budget disque. Obtenir l’accord de passage avant tout travail sur les tables de parties. 02C reste distinct pour la copie, la publication et la récupération.
