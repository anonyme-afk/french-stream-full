# French-Stream-Full

Add-on Stremio modulaire pour rechercher des films, des séries et des anime, avec des résultats en VF/VOSTFR.

## À propos du projet

Ce projet a été réalisé par un développeur indépendant, sans commande, affiliation ni autorisation de French-Stream ou French-Manga. Il ne s’agit pas d’un produit officiel et ces noms ainsi que les marques associées restent ceux de leurs propriétaires respectifs.

Chaque partie a demandé un vrai travail de conception, de tests et de corrections : recherche, fiches, saisons et épisodes, anime, résolution des flux, intégration Stremio et hébergement. Le projet a avancé au fil de nombreux essais et difficultés rencontrées.

## Identité et manifeste

- Nom : `French-Stream-Full`
- Identifiant stable Stremio : `org.frenchstreamfull.addon`
- Version du manifeste et du projet : `2.4.10`
- Types Stremio : `movie`, `series` (les anime sont publiés comme séries)
- Catalogues : `fsf-movies` et `fsf-series`
- Logo : `public/logo.png` et `public/logo.svg`

Le manifeste partagé se trouve dans `src/manifest.js` et sert aux deux points d’entrée (`addon.js` et `stream-proxy.js`). Les anime gardent le type Stremio `series` pour que l’application puisse sélectionner une saison et un épisode.

Les épisodes spéciaux sont exposés comme saison 0 dans Stremio. Les clés `S00E01`, `OVA`, `OAV`, `bonus` et les titres de fiches marqués « Specials » sont reconnus pour que la sélection d’un spécial retrouve ses propres sources.

Les fiches de saison d’une même série sont regroupées sous une seule entrée Stremio, y compris les spéciaux en saison 0. Les posters et informations déjà trouvés sont conservés lorsqu’une autre saison complète la fiche. Une page de saison reste liée à ses épisodes : une demande S02E03 interroge la saison 2 au lieu de confondre l’épisode 3 d’une autre saison.

Quand un hébergeur expose un lien direct MP4 ou HLS, l’add-on le transmet à Stremio sans réencoder la vidéo. Pour HLS, il garde la playlist maître afin que le lecteur choisisse la qualité disponible. Certains lecteurs exigent des en-têtes ou refusent les requêtes provenant du serveur ; dans ce cas l’add-on propose aussi la page du lecteur en solution de repli. La lecture native dépend donc des capacités et protections de l’hébergeur. Il n’y a pas de conversion vidéo par Render, ce qui évite une copie du flux, une perte de qualité et le délai d’un transcodage.

Le domaine films/séries n’est pas figé dans `config/sites.json` : l’add-on suit au démarrage le lien publié par la page relais et garde la dernière adresse en mémoire pendant cinq minutes. Il ne dépend pas d’un fichier local pour retrouver le domaine. Sur Render gratuit, qui peut supprimer les fichiers lors d’un redémarrage, il refait donc la découverte depuis la page relais après chaque redémarrage. Si cette page est indisponible au démarrage, le catalogue films/séries ne peut pas être retrouvé jusqu’à ce qu’elle réponde.

## Lancer en local

```powershell
npm install
npm start
```

Le serveur Render utilise `stream-proxy.js` et la variable `PORT`. Pour lancer l’autre point d’entrée en mode développement :

```powershell
npm run dev
```

Installe dans Stremio l’adresse `/manifest.json` affichée au démarrage. En local, le serveur de développement écoute sur le port `7000` ; le serveur proxy utilise le port `3000` par défaut.

## Vérification

```powershell
npm test
```

Ce contrôle vérifie localement les identifiants d’épisodes et la déduplication des fiches, sans contacter les sites externes. Pour le parcours complet, lance `Verifier-les-flux.cmd` sous Windows : il vérifie 10 films, 10 séries et 10 anime, interroge le manifeste/catalogue/métadonnées/flux Render, compare avec les adaptateurs locaux, puis contrôle aussi les spéciaux de *One Punch Man* en saison 0. Le rapport masque les URL complètes. Une page de lecteur externe n’est pas comptée comme une lecture directe Stremio ; seule la lecture réelle dans Stremio confirme la compatibilité de bout en bout.

## Modules principaux

- `src/manifest.js` : identité, version, logo et catalogues communs aux deux serveurs.
- `src/adapters/dle.js` : fonctions communes aux sites de type DataLife Engine.
- `src/adapters/movies.js` : recherche de films et séries, fiches, épisodes et sources.
- `src/adapters/anime.js` : recherche anime, fiches, épisodes et sources.
- `src/streams.js` : extraction, résolution, contrôle et assemblage des flux Stremio.
- `src/indexer.js` et `src/store.js` : index de recherche et stockage/cache.
- `stream-proxy.js` : serveur utilisé par Render (`npm start`).
- `addon.js` : serveur de développement local (`npm run dev`).
- `config/sites.json` : configuration des sites utilisés par les adaptateurs.

## Déploiement Render

Le dépôt contient `render.yaml`, configuré pour la branche `main`, le déclenchement `On Commit`, `npm install` puis `node stream-proxy.js`. Pour un service Render déjà créé, vérifie dans **Settings** la branche `main` et **Auto-Deploy : On Commit**. Après un push, vérifie dans **Events** qu’un déploiement a bien été déclenché automatiquement ; si aucun événement n’apparaît, lance **Deploy latest commit**. Vérifie ensuite `/manifest.json` et `/health` : ils doivent afficher la même version que le dépôt. Render peut mettre le service gratuit en veille après une période sans requête.

Pour les étapes de raccordement GitHub et Render, voir [GUIDE-HEBERGEMENT.txt](GUIDE-HEBERGEMENT.txt).
