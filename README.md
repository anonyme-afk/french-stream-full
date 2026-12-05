# French-Stream-Full

Add-on Stremio pour rechercher des films, des séries et des anime, avec des résultats en VF/VOSTFR.

## À propos du projet

Ce projet a été réalisé par un développeur indépendant, sans commande, affiliation ni autorisation de French-Stream ou French-Manga. Il ne s’agit pas d’un produit officiel et ces noms ainsi que les marques associées restent ceux de leurs propriétaires respectifs.

## Identité et manifeste

- Nom : `French-Stream-Full`
- Identifiant stable Stremio : `org.frenchstreamfull.addon`
- Version du manifeste et du projet : `2.5.1`
- Types Stremio : `movie`, `series` (les anime sont publiés comme séries)
- Catalogues : `fsf-movies` et `fsf-series`
- Logo : `public/logo.png` et `public/logo.svg`

Le manifeste se trouve dans `src/manifest.js` et sert aux deux points d’entrée (`addon.js` et `stream-proxy.js`).

## Version 2.5.1

Correction de fond : `addon.js` et `stream-proxy.js` étaient deux copies divergentes des mêmes handlers Stremio, et divergeaient déjà (gestion des erreurs, cache de résolution, relais HLS). La logique est désormais dans `src/addon-core.js`, partagée par les deux.

- Le relais HLS vit dans `src/stream-relay.js` et existe maintenant aussi en local. Avant, une lecture HLS Vidzy lancée depuis `npm run dev` renvoyait vers l’instance Render.
- Toute variante de playlist passe par une signature obligatoire. Avant, la première playlist maître était acceptée sans signature, ce qui ouvrait un proxy vers n’importe quel hôte.
- Une panne des sites sources renvoie `metas: []` au lieu d’une erreur 500 côté Stremio.
- La redécouverte du domaine films/séries ne se bloque plus définitivement : le verrou est relâché dans tous les cas, et le cache de 5 minutes est consulté avant la file d’attente.
- Les réponses de flux sont mises en cache 10 minutes (2 minutes si vides), et un identifiant natif inconnu n’est pas mis en cache.
- Le client HTTP n’envoie plus de cookie maison aux services tiers (Cinemeta, TMDB).
- Le `store` mémoire est borné (fiches, pages, épisodes) et indexe les épisodes : il ne grossit plus indéfiniment sur un process Render qui tourne des heures.
- Les tests ne s’exécutaient pas tous : la seconde suite de `test-http-adapters.js` était inatteignable après un premier `return`, et `npm test` lançait un auto-test au lieu des 61 cas.

## Lancer en local

```powershell
npm install
npm start
```

Le serveur Render utilise `stream-proxy.js` et la variable `PORT` (3000 par défaut). Pour lancer l’autre point d’entrée en mode développement :

```powershell
npm run dev
```

`addon.js` écoute sur le port `7000` par défaut. Installe dans Stremio l’adresse `/manifest.json` affichée au démarrage.

Définis `BASE_URL` (par exemple `http://127.0.0.1:7000`) pour que le logo et les liens du relais HLS pointent vers le serveur courant plutôt que vers Render.

## Vérification

```powershell
npm test
```

Ce contrôle exécute 61 tests locaux : manifeste, normalisation et scoring, store et indexeur, extraction PACKER, résolution d’embeds, pipeline de flux, relais HLS, adaptateurs et handlers Stremio. Aucun site externe n’est contacté.

Pour le parcours complet, lance `Verifier-les-flux.cmd` sous Windows : il vérifie 10 films, 10 séries et 10 anime, interroge le manifeste/catalogue/métadonnées/flux Render, compare avec les adaptateurs locaux, puis contrôle aussi les spéciaux de *One Punch Man* en saison 0. Les résultats restent dans la console et les URL complètes sont masquées.

## Modules principaux

- `src/manifest.js` : identité, version, logo et catalogues communs aux deux serveurs.
- `src/config.js` : chargement de `config/sites.json` et résolution de `BASE_URL`.
- `src/addon-core.js` : handlers `catalog`, `meta` et `stream`, partagés par les deux points d’entrée.
- `src/stream-relay.js` : relais HLS signé (`/stream-hls`).
- `src/hls.js` : réécriture de playlists et signature des liens.
- `src/http.js` : client HTTP (délais, concurrence bornée, cookies par hôte).
- `src/site-discovery.js` : découverte et cache du domaine films/séries.
- `src/adapters/dle.js` : fonctions communes aux sites de type DataLife Engine.
- `src/adapters/movies.js` : recherche de films et séries, fiches, épisodes et sources.
- `src/adapters/anime.js` : recherche anime, fiches, épisodes et sources.
- `src/stream-builder.js` : construction des objets de flux Stremio.
- `src/streams.js` : point d’entrée du pipeline de flux (ré-exports).
- `src/stream-resolver.js` et `src/embed-resolver.js` : extraction des liens directs.
- `src/probe.js` : contrôle du type, de la taille et de la durée réelle d’un média.
- `src/utils/normalize.js` : normalisation FR et score de correspondance des titres.
- `src/indexer.js` et `src/store.js` : liens temporaires entre les réponses Stremio et les fiches trouvées en direct, en mémoire seulement.
- `stream-proxy.js` : serveur utilisé par Render (`npm start`).
- `addon.js` : serveur de développement local (`npm run dev`).
- `config/sites.json` : configuration des sites utilisés par les adaptateurs.

## Données et vie privée

Aucun catalogue, épisode ou lien n’est écrit sur le disque. Les fiches et les pages nécessaires aux échanges Stremio vivent en mémoire, avec des plafonds, et disparaissent au redémarrage du service. Le domaine films/séries n’est pas figé dans `config/sites.json` : il est découvert depuis la page relais puis conservé cinq minutes en mémoire.

## Déploiement Render

Le dépôt contient `render.yaml`, configuré pour la branche `main`, le déclenchement `On Commit`, `npm install` puis `node stream-proxy.js`. Pour un service Render déjà créé, vérifie dans **Settings** la branche `main` et **Auto-Deploy : On Commit**. Après un push, vérifie dans **Events** qu’un déploiement a bien été déclenché : la version servie par `/manifest.json` et `/health` doit afficher `2.5.1`. Render peut mettre le service gratuit en veille après une période sans requête.

Pour les étapes de raccordement GitHub et Render, voir [GUIDE-HEBERGEMENT.txt](GUIDE-HEBERGEMENT.txt).
