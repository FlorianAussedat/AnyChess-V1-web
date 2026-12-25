# Lot 03 — page Netlify `/auth/confirm` pour AnyChess 0.1.0

Préparation uniquement. Aucune publication n’est faite tant que Florian n’autorise pas le déploiement.

## Site conservé

- Site : `sparkly-paprenjak-65f499`
- URL : `https://sparkly-paprenjak-65f499.netlify.app/auth/confirm`
- Identifiant : `6c0ba49a-ffc3-40a5-a5ab-eccc4b71bcb1`
- Déploiement actuellement en ligne : `6b1b5c9349074af65862d0a0`
- Date : 11 décembre 2026, commit `54af86a4` (fusion de la PR #216)
- Branche de production Netlify : `main`
- Dossier publié : `dist/confirm-site` uniquement (`auth/confirm/index.html` et `brand/anychess-logo.png`)

Le domaine, le logo, les redirections et les en-têtes restent ceux de `netlify.toml`. Aucune autre ressource web n’est ajoutée.

## Ce que la page ouvrira après publication

Les applications 0.1.0 envoient toujours `client=dev` ou `client=preview`. Seule la cible Android change.

| Paramètre | Android | Autre navigateur |
| --- | --- | --- |
| `client=dev` | `com.anychess.next.dev`, scheme `exp+anychessnextdev` | `exp+anychessnextdev://utilisateur` |
| `client=preview` | `com.anychess.next.preview`, scheme `anychessnextpreview` | `anychessnextpreview://utilisateur` |
| autre valeur, y compris `client=app` | `com.anychess.standalone` | `anychess://utilisateur` |

La vérification du jeton, les textes FR/EN, le formulaire de mot de passe, le logo et l’URL publique restent ceux de la page déjà en ligne.

La fonction Supabase déjà déployée conserve `client=preview` et `client=dev` vers cette même page. Ce lot ne modifie ni Supabase, ni les Redirect URLs, ni cette fonction.

## Retour arrière

Le déploiement `6b1b5c9349074af65862d0a0` reste dans l’historique Netlify.

1. Ouvrir [Deploys du site](https://app.netlify.com/projects/sparkly-paprenjak-65f499/deploys).
2. Ouvrir le déploiement du 11 décembre 2026, titre « Merge pull request #216 ».
3. Choisir **Publish deploy**.
4. Vérifier que `https://sparkly-paprenjak-65f499.netlify.app/auth/confirm` contient de nouveau `scheme=exp+mobile;package=com.anychess.app` et ne contient plus `com.anychess.next.dev`.

Ne pas supprimer ce déploiement historique.

## Publication manuelle, seulement après autorisation

Ne pas fusionner une autre branche pour publier. Deux voies restent possibles.

### Voie A — reconstruire depuis `main`

À utiliser seulement si cette préparation a déjà été fusionnée dans `main` après autorisation.

1. Dans Netlify, ouvrir le site `sparkly-paprenjak-65f499`.
2. Vérifier : branche `main`, commande `node --experimental-strip-types scripts/build-confirm-site.mjs`, dossier `dist/confirm-site`.
3. **Trigger deploy** → **Deploy site**.
4. Attendre l’état Published.

### Voie B — déposer uniquement la page et le logo

À utiliser si `main` ne doit pas bouger.

1. Construire l’artefact :
   `node --experimental-strip-types scripts/build-confirm-site.mjs`
2. Dans Netlify, **Deploys** → déposer le dossier `dist/confirm-site`.
3. Le dépôt manuel n’applique pas `netlify.toml`. Ajouter alors, à la racine du dossier déposé, les fichiers `_redirects` et `_headers` décrits ci-dessous, sinon `/` et `/auth/confirm.html` ne redirigent plus.
4. Publier ce déploiement, sans changer de site ni de domaine.

`_redirects` :

```
/                 /auth/confirm    302!
/auth/confirm.html  /auth/confirm  301!
```

`_headers` :

```
/auth/confirm
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Robots-Tag: noindex
  Cache-Control: no-store

/auth/confirm/
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Robots-Tag: noindex
  Cache-Control: no-store

/brand/*
  X-Content-Type-Options: nosniff
  Cache-Control: public, max-age=86400
```

## Contrôles après publication

- `GET /auth/confirm` répond `text/html`, `Cache-Control: no-store`.
- `GET /brand/anychess-logo.png` répond `image/png`.
- `/` redirige vers `/auth/confirm`.
- Le HTML contient `com.anychess.next.dev` et `com.anychess.next.preview`.
- Le HTML ne contient plus `scheme=exp+mobile;package=com.anychess.app`.
- Aucune autre URL du site n’apparaît : le dossier publié ne contient que la page et le logo.
