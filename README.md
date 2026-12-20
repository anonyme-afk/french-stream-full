# French-Stream-Full

Add-on Stremio pour rechercher des films, des séries et des anime, avec des résultats en VF/VOSTFR.

## À propos du projet

Ce projet a été réalisé par un développeur indépendant, sans commande, affiliation ni autorisation de French-Stream ou French-Manga. Il ne s’agit pas d’un produit officiel et ces noms ainsi que les marques associées restent ceux de leurs propriétaires respectifs.

## Identité et manifeste

- Nom : `French-Stream-Full`
- Identifiant stable Stremio : `org.frenchstreamfull.addon`
- Version du manifeste et du projet : `2.5.25`
- Types Stremio : `movie`, `series` (les anime sont publiés comme séries)
- Catalogues : `fsf-movies`, `fsf-series`, plus six catalogues Cinemeta (populaires, par année, mieux notés)
- Logo : `public/logo.png` et `public/logo.svg`

Le manifeste se trouve dans `src/manifest.js` et sert aux deux points d’entrée (`addon.js` et `stream-proxy.js`).


## Version 2.5.25

Recherche en profondeur des lecteurs : un de plus décodé, un confirmé en panne.

- **vidara.to (Filmoon) décodé** : le lecteur JW charge son flux par un POST `/api/stream` avec le code de l’URL. L’addon l’appelle et obtient le lien HLS (mesuré : playlist lue, HTTP 200).
- **État réel des lecteurs** (vérifié un par un) : uqload, moviez et vidara donnent un flux direct jouable ; vidzy répond mais sa variante renvoie 403 par moments ; fsvid est injoignable ; voe.sx refuse la connexion ; trakx (dood/voe) répond une erreur SQL 500.

## Version 2.5.24

Deux sources « lecteur externe » passent en lecture directe.

- **moviez.ac (MOV)** : la page porte un jeton `window.P2`, et un POST `/api/v2/stream { t }` renvoie le lien HLS (hébergé chez uqload, que le relais accepte déjà). L’addon ne décodait pas ce lecteur ; il le résout maintenant. Mesuré sur Inception : `MOV • HD (Direct)` via le relais, playlist HTTP 200.
- **Référent des pages lecteur** : le probe utilisait la page du site comme référent. uqload renvoyait alors une playlist jugée « courte » et le flux était jeté ; avec sa propre URL comme référent, la playlist est valide (8887 s). C’est désormais le cas pour tous les hébergeurs, pas seulement vidzy. Résultat mesuré sur Inception : 2 flux uqload directs au lieu de 0.
- moviez est aussi remonté dans l’ordre de priorité des sources (il était coupé par la limite de 8).

Bilan sur Inception : 8 flux, dont 3 directs (2 uqload + 1 moviez) contre 0 avant.

## Version 2.5.23

Jeu de test 1000 titres corrigé et outil de campagne utilisable depuis `src/tools/`.

- **Familles séparées** : `src/tools/campaign-1000-list.js` génère la liste avec des listes propres à chaque famille (films, séries, anime ne sont plus mélangés). L’ancienne version rangeait des films comme Suspiria ou Akira dans « séries niche », d’où des échecs comptés à tort.
- **Outil de campagne** : `node src/tools/campaign-1000.js 25000 40` reprend là où il s’est arrêté (rapport JSONL), avec les chemins corrigés pour son emplacement dans `src/tools/`.
- Bilan complet dans `data/campagne-1000.md`.

## Version 2.5.22

Campagne large sur 1000 titres lancée, bilan et outil rangés dans le dépôt.

- **Dédoublonnage des variantes** : une variante déjà interrogée n’est plus redemandée au site (moins de requêtes, moins de 403).
- **Variante « premier mot » bornée** : elle ne s’applique plus qu’aux titres anglais à article (« The Big Bang Theory »), au lieu de tous les titres.
- **Séries à plusieurs épisodes vérifiées** : Breaking Bad → 62 épisodes sur 5 saisons, flux sur le premier comme sur le dernier épisode.
- **Campagne 1000** : 254 cas passés avant que le site ne bloque (403 par vagues). 179/254 trouvés ; les échecs sont des 403 passagers (revérifiés en direct : Naruto, One Piece, Death Note répondent) ou des titres de films rangés par erreur dans la famille séries. Détail dans `data/campagne-1000.md`, outil dans `src/tools/campaign-1000.js`.

## Version 2.5.21

Une variante de recherche en échec n’empêche plus la suivante.

- **Constat réel** : « The Super Mario » ne renvoyait rien alors que « Super Mario » donne quatre fiches. La première variante échouait (403 du site) et le disjoncteur bloquait la seconde, pourtant valide.
- **Correction** : chaque variante est tentée indépendamment ; l’échec de l’une n’empêche pas la suivante. Vérifié en direct : « The Super Mario » renvoie 4 résultats, « The Matrix » 4.
- **Variante sans article** : « The Super Mario » est aussi envoyé au site sous la forme « Super Mario », le site publiant souvent le titre sans article.

## Version 2.5.20

La recherche du site est de nouveau utilisée, via sa vraie barre de recherche.

- **Le formulaire HTML du site fonctionne là où l'AJAX est fermé.** `/engine/ajax/search.php` répond 403, mais le formulaire de recherche poste `do=search&subaction=search&story=…` sur `/index.php` et renvoie de vrais résultats. L’addon essaie l’AJAX, puis ce formulaire, et ne parcourt le listing qu’en dernier recours.
- **Plus besoin de parcourir le catalogue.** Le parcours du listing (borné à 4 pages) ne sert plus que si tout le reste échoue : mesuré après correctif, 0 page de listing lue pour « Dune » et « Interstellar ».
- Mesuré : « Dune » 14 résultats, « Inception » 1, « Mario Galaxy » 1, « Sherlock » 18, en 1 à 2,5 s.

## Version 2.5.19

- Le selftest (`npm run selftest`) vérifie maintenant le manifeste actuel : les deux catalogues maison existent toujours, et les catalogues Cinemeta sont bien déclarés. Il échouait depuis leur ajout.
- Vérification complète passée : 108 tests, selftest, démarrage du serveur local, campagnes ciblées 4/4 (Dune, Naruto, Amélie Poulain, Hereditary).

## Version 2.5.18

uqload passe aussi par le relais HLS, donc ses flux se lisent dans le lecteur intégré de Stremio.

- Une playlist uqload (strm*.uqload.vc) exige le Referer de sa page lecteur, ce que Stremio n’envoie pas : sans relais elle retombait en lecteur externe. Le relais accepte maintenant ces hôtes et reçoit le bon Referer (celui de la page d’embed).
- Vérifié en direct sur Breaking Bad : les deux flux UQLOAD sortent en « Direct » via `/stream-hls`, et la playlist répond en HTTP 200.
- Les garde-fous restent en place : hôte inconnu refusé, signature falsifiée en 403.

## Version 2.5.17

Efficacité mesurée et vitesse multipliée par deux sur le chemin Stremio réel.

- **Efficacité.** Banc sur 31 titres réels (films connus, séries, anime, niche) : **31/31 trouvés et pertinents**. Banc sur 14 fiches Cinemeta (`tt…`) : **13/14 avec flux**.
- **Vitesse.** Le chemin réel Stremio (ouverture d'une fiche Cinemata) passe de **24,6 s à 13,7 s en moyenne** : pas de nouvel essai sur une page muette, délai de page ramené à 6 s (Vidzy répond en 2-4 s), et un hôte média qui vient de refuser une connexion est mis de côté quelques minutes au lieu de faire attendre ses quatre lecteurs.
- **Faux flux natifs éliminés.** Un `.m3u8` cru n'était jamais vérifié (le probe lui prêtait un 200) : une page d'erreur servie avec l'extension m3u8 devenait un « flux natif » qui échouait à la lecture. Le probe tente maintenant une vraie lecture et refuse toute réponse HTML ; vérifié : les natifs annoncés sont jouables (4/4 sur l'échantillon).

## Version 2.5.16

Un titre publié sous son nom français est retrouvé.

- **Le nom français du site ne bloquait plus la recherche.** Dawson’s Creek est publié sur le site sous le simple nom « Dawson », ce qui ne ressemblait à rien. La recherche essaie maintenant le possessif retiré (« Dawson Creek ») et le premier mot d’un titre anglais, et le seuil de correspondance décide ensuite.
- **Une même fiche ne revient plus en double** quand plusieurs variantes de la requête la trouvent.
- Vérifié en direct : « Dawson’s Creek » remonte la série avec ses 104 épisodes.

## Version 2.5.15

Les titres longs, traduits ou mal orthographiés sont de nouveau trouvés.

- **Un titre plus long que la recherche ne la perd plus.** Le site publie souvent le titre complet (« Le Fabuleux Destin d’Amélie Poulain », « Super Mario Galaxy, le film ») alors que Stremio envoie le titre court (« Amélie Poulain »). La couverture des mots du titre est maintenant prise en compte, avec des règles distinctes selon la longueur de la requête.
- **Un titre publié dans une autre langue est reconnu** quand son début ressemble à la recherche : « Hereditary » trouve « Hérédité ».
- **Les faux amis restent refusés** : « The Matrix » ne correspond pas à « A Glitch in the Matrix », ni « Matrix » à « Animatrix », ni « Bad Day » à « Bad Director ».
- Vérifié sur les sites : « Amélie Poulain », « Hereditary », « Mario Galaxy » et « Plus belle la vie » sont trouvés. Cette dernière est publiée par le site comme un film (pas de saison), donc elle n’apparaît que dans le catalogue des films.

## Version 2.5.14

Campagne de tests large sur les trois familles, une à la fois (les sites limitent
le débit) et documentée dans `data/campagne-2.5.13.md`.

| Famille | Trouvés | Pertinents |
|---|---|---|
| Films | 25/31 | 24/31 |
| Séries | 16/19 | 16/19 |
| Anime | 14/17 | 14/17 |

Les titres connus passent tous (10/10 films, 10/10 séries, 12/12 anime), les titres
inventés ne renvoient rien (aucun faux positif), et les échecs restants sont des
titres que le site publie sous un autre nom ou ne renvoie pas sous ce terme.

## Version 2.5.13

Les catalogues Cinemeta s'ajoutent aux nôtres.

- **Navigation dans les fiches officielles.** Le manifeste déclare maintenant, en plus de `fsf-movies` et `fsf-series`, six catalogues Cinemeta (films et séries : populaires, par année, mieux notés). L'utilisateur parcourt ces fiches `tt…` et l'addon ne fait que résoudre leurs flux, comme Torrentio. Nos catalogues maison restent en complément, pour le contenu des sites sources.
- `src/cinemeta.js` suit la redirection de Cinemeta et ne garde que les champs utiles ; un catalogue tiers en panne renvoie une liste vide sans casser la grille.
- « Streaming Catalogs » n'a pas pu être branché : aucune adresse publique vivante n'a été trouvée au moment du contrôle, et une source morte aurait cassé la grille.

## Version 2.5.12

Les flux natifs ne sont plus perdus à cause d'une lenteur passagère.

- **Un hébergeur lent n'est plus pris pour un flux mort.** La sonde HLS rejetait un flux quand la playlist dépassait son délai, ou quand un segment ne répondait pas (HTTP 0). Le flux était alors remplacé par un simple lecteur externe, alors qu'il était valide : mesuré sur Vidzy, qui répond en 2 à 11 s selon les requêtes. La playlist reste maintenant proposée à Stremio, qui réessaie lui-même, et le délai de playlist passe à 20 s.
- **Budget par source relevé à 25 s**, et les lecteurs connus pour donner un flux direct sont traités en premier.
- **Un timeout n'est plus réessayé** : réattendre sur une source muette ne donnait rien.

Choix assumé : une fiche peut prendre une trentaine de secondes, mais elle sort un flux natif au lieu d'un lecteur externe.

## Version 2.5.11

Recherche plus souple et résolution de flux plus rapide.

- **Les préfixes courts et les suffixes de type ne font plus perdre l’œuvre.** Une recherche « Mario Galaxy » trouvait « Super Mario Galaxy, le film » sur le site, mais le score tombait à 0.67 (sous le seuil 0.72) à cause du préfixe « Super » et du suffixe « le film ». Le score accepte maintenant les préfixes courts (deux mots au plus) et retire les suffixes de type avant comparaison. Les vrais faux amis restent refusés (« The Matrix » ne correspond pas à « A Glitch in the Matrix »).
- **Résolution plus rapide.** Le plafond de requêtes sortantes passe de 8 à 16 pour éviter l’embouteillage quand les sources d’une fiche sont résolues en même temps, et un timeout n’est plus réessayé : réattendre 10 s sur une source muette ne donnait rien.

## Version 2.5.10

Le catalogue entier devient accessible, et la lecture native ne dépend plus du bon vouloir de Stremio.

- **Le listing était figé sur la page 1.** `browse` ignorait `extra.skip`, alors que le catalogue des films compte 1344 pages de 18 fiches : Stremio recevait toujours les mêmes 18 titres. La pagination du site (`cstart`) est maintenant suivie, une page Stremio correspondant à une page du site.
- **Toutes les fiches de recherche étaient étiquetées « série »**, films compris, donc écartées avant même d’être vérifiées. Et l’anime n’avait aucune vérification de type. La page elle-même décide désormais, pour toutes les sources.
- **Le relais HLS couvre maintenant tout flux qui exige un Referer**, et accepte aussi les hôtes fsvid. Stremio n’envoie pas ce Referer : la playlist s’ouvrait, mais chaque segment échouait en 403. Les garde-fous restent en place (hôte étranger → 400, signature falsifiée → 403).

## Version 2.5.9

Les cartes de série du site sont enfin lues.

- **Un format de réponse ignoré.** La recherche du site renvoie deux formes de cartes : un lien simple (`onclick="location.href=…"`), et une carte de série qui n’a **aucun href** : ses saisons vivent dans un attribut `data-seasons`. Seule la première était lue, les autres étaient jetées sans trace. « Sherlock » et « Breaking Bad » répondaient donc sur le site mais n’apparaissaient jamais dans Stremio.
- Une carte peut désormais produire plusieurs entrées (une par saison, avec son poster), et les liens sont acceptés sous toutes leurs formes : `onclick`, `<a href>`, `data-href`, `data-url`.
- Le suffixe de type affiché par le site (« Sherlock - série ») est retiré du titre : gardé, il empêchait le rapprochement avec la requête Stremio.

Vérifié en direct : « Sherlock » passe de 0 à 2 fiches (12 épisodes), « Breaking Bad » de 0 à 1 fiche (62 épisodes), et un épisode résout 8 flux dont 3 natifs.

## Version 2.5.8

La lecture native revenait par défaut, et une recherche coûtait trop de requêtes.

- **Le décodeur P.A.C.K.E.R. ne décodait plus les vraies pages.** Le bloc obfusqué est maintenant délimité par sa vraie parenthèse fermante (les chaînes qu’il contient comportent des `))`), au lieu d’une expression non gloutonne qui le coupait au milieu. Les pages de lecteurs comme fsvid étaient donc indécodables et finissaient en « lecteur externe ».
- **Playlist HLS déclarée inaccessible alors qu’elle était juste lente.** Les playlists maîtres mettent parfois 5 à 6 s à répondre ; le délai est passé de 5 s à 10 s.
- **Délai de page porté à 10 s** (au lieu de 4,5 s) : les sources d’une même fiche sont interrogées en parallèle et se gênaient entre elles.
- **Moins de requêtes par recherche**, pour limiter le 429 des sites : la détection de type est séquentielle, plafonnée à 5 candidats (au lieu de 8 en parallèle) et mémorisée par page. Une recherche passe de 8-9 requêtes au même site à 7, et une recherche répétée n’en envoie plus aucune.
- **Le seuil de correspondance s’applique aussi à l’affichage.** Un candidat écarté pour son score trop bas (0.40) réapparaissait quand même dans le catalogue.
- **Nouvel outil de campagne** : `npm run campaign` teste l’add-on sur une liste large (films, séries et anime ; connus, niche, français, récents, titres inventés et fautes de frappe) et sépare « introuvable » de « source bloquée ».

Résultats mesurés d’une famille à la fois, pour ne pas saturer les sites : films 25/31, anime 14/17 (12/12 des anime connus), séries 5/19. Les titres inventés ne renvoient rien (pas de faux positif), et les fautes de frappe échouent presque toutes.

Deux limites restent hors de portée du code : les serveurs `r*.fsvid.lol` étaient injoignables au moment du contrôle (r1 à r4 refusent la connexion), et les sites sources limitent le débit (429) quand on enchaîne les recherches.

## Version 2.5.6

Une fiche trouvée n’donnait aucun flux. Deux causes indépendantes, mesurées sur des pages réelles.

- **Le trailer était pris pour le film.** La page d’un lecteur Vidzy publie d’abord une variable `_fsvHls` qui contient un extrait de quelques secondes, puis le vrai flux dans `sources:[{src:…}]`. Le motif de clé acceptait `hls` sans frontière de mot : `_fsvHls` passait pour la clé `hls`, donc l’extracteur renvoyait le trailer. Le filtre « HLS court » le rejetait ensuite et la fiche finissait à **zéro flux**, alors que le vrai lecteur était sur la même page. Le motif exige désormais une frontière de mot.
- **L’User-Agent tronqué était refusé.** La sonde, le constructeur de flux et le relais HLS portaient une variante courte (`…Chrome/126 Safari/537.36`), sans `(KHTML, like Gecko)` ni version complète. Elle reçoit **403** de l’hébergeur de playlist, alors que la forme complète de `src/http.js` obtient **200** — vérifié trois fois de suite, en alternance. Les quatre modules partagent maintenant un seul User-Agent, exposé en `OUTBOUND_UA` et couvert par un test.

Mesuré en local après correctif : *You Can See Everything* passe de 0 à 1 flux direct, *Inception* de 5 à 8 (dont 3 directs), *The Matrix* à 8, *Interstellar* à 8, *The Office* à 8. Le flux produit est lu de bout en bout (playlist maître, variante, segment : 200).

Le dépôt compte 97 tests, dont 3 nouveaux dans `test-extract.js`.

## Version 2.5.5

La recherche catalogue retrouvait les titres traduits, mais pas encore côté catalogue.

- **Le chemin catalogue n’avait aucune année.** Une recherche catalogue Stremio ne transporte que du texte, alors que le handler `stream` reçoit la fiche Cinemeta avec son année. La reconnaissance d’un titre entièrement traduit reposait sur cette année : elle ne pouvait donc jamais s’activer depuis le catalogue. Un appel unique à Cinemeta est maintenant fait **seulement quand la recherche directe est vide**, ce qui n’ajoute aucune requête dans le cas normal.

Mesuré : *Attack on Titan* de 0 à 5 fiches, *The Shawshank Redemption* et *The Matrix* à 1.

## Version 2.5.4

La recherche restait vide pour une catégorie entière de titres, alors que le site les a.

- **L'article du titre faisait perdre l'œuvre.** Stremio envoie le titre Cinemeta (« The Matrix », « The Witcher », « The Godfather »), le site source publie souvent le titre sans article (« Matrix », « Witcher », « Godfather »). Le score tombait à 0,60 pour un seuil à 0,72 : le candidat était rejeté alors que la page existait. La comparaison ignore maintenant l'article de tête. Mesuré sur le parcours « clic sur une fiche Stremio » : *Shawshank* passe de 0 à 5 flux, *The Matrix* de 0 à 5, *The Godfather* de 0 à 3.
- **Un titre entièrement traduit n'était jamais reconnu.** Le site est francophone : il publie « Les Évadés » pour *The Shawshank Redemption*, « La Liste de Schindler » pour *Schindler's List*. Aucun rapprochement de texte n'y mène. Ce cas n'est accepté que sous deux conditions strictes, parce que deviner serait pire que ne rien trouver : le site ne doit renvoyer **qu'un seul** candidat, et son année doit concorder à un an près (les bases divergent parfois d'un an : 1994 chez Stremio, 1993 sur le site). Deux candidats sans mot commun, ou une année éloignée, restent un refus.
- Le garde-fou compte autant que le correctif : « The Office » ne doit pas se réduire à « office » pour aller chercher « Office Romance ». Un article retiré ne vaut que pour une **égalité**, jamais pour un préfixe.

Mesuré sur 26 titres, production contre correctif : **3 corrigés, 0 régression**. Les 3 autres cas restés vides (*Schindler's List*, *The Office*, *Breaking Bad*, *Game of Thrones*) le sont parce que le site ne publie pas l'œuvre demandée, pas parce que l'add-on la rate : vérifié en interrogeant directement le site.

Le dépôt compte 94 tests, dont 2 nouveaux cas sur les titres traduits dans `test-normalize.js`.

## Version 2.5.3

La recherche ne revenait plus vide. Deux causes distinctes, mesurées sur les sites réels.

- **Le défi anti-robot des pages de détail était ignoré.** Une page demandée sans le cookie `fsschal` répond « Verification de votre navigateur… », pas la fiche. Aucun extracteur n'y trouvait `#film-data` ni `#serie-config`, donc `detectContentType` renvoyait `null` et **chaque candidat était jeté** : la recherche affichait zéro résultat alors que le site avait répondu normalement. `fetchText` pose maintenant le cookie du défi et rejoue la requête une seule fois ; le cookie reste dans le bocal par hôte. Vérifié : la même page passe de 1 893 octets (défi) à 107 585 octets (fiche).
- **`cacheSearchMinutes` n'était appliqué nulle part.** La configuration annonçait 60 minutes depuis toujours, mais chaque recherche Stremio relançait une dizaine de requêtes (une par site, puis une détection de type **par candidat**). Les sites répondent `HTTP 429` à ce rythme, ce qui produisait des recherches vides puis entretenait le blocage. `src/search-cache.js` mémorise les recherches et regroupe les appels simultanés ; une panne sert le dernier résultat connu au lieu d'un écran vide, et une liste vide n'est jamais conservée.
- **Disjoncteur par source.** Une source qui répond 429 est mise de côté de 1 à 10 minutes (`src/breaker.js`) : les recherches suivantes sont servies immédiatement par l'autre source, au lieu d'attendre un délai qui n'aboutit pas. C'est ce qui fait la différence entre « les anime ne marchent plus » et « les films continuent de marcher pendant que l'anime se calme ».
- **Une source épuisée n'efface plus l'autre.** Une erreur sur une source ne fait plus échouer la recherche entière : les résultats de la source saine sont bien renvoyés. Et une découverte de domaine en échec n'annule les résultats films que si l'adaptateur n'a réellement aucune adresse.

Mesuré après correctif : une rafale de 20 recherches passe de 5,9 s (majoritairement des 429) à 35 ms en cache, avec un seul 429 sur trois tours complets.

Le dépôt compte désormais 94 tests. Nouvelles suites : `test-search-cache.js` (5 cas), `test-challenge.js` (5 cas), `test-breaker.js` (6 cas), et 3 cas de contrat dans `test-addon-core.js`.

## Version 2.5.2

Creusage de la chaîne d’extraction des liens et de la lecture native Stremio.

- **Les URL relatives sont enfin reconnues.** `extractDirectVideoUrl` acceptait un paramètre `baseUrl` que personne ne lui transmettait jamais. Résultat : un lecteur qui publie `player.file = "/hls/vid/master.m3u8"` (cas très courant) n’était pas détecté du tout, alors que la majorité des embeds ne donnent pas d’URL absolue. La page d’origine est maintenant passée au décodeur, avec repli sur l’origine de l’hôte.
- **Motifs d’extraction élargis** : `<iframe src>`, `video_url`, `playlist`, `source=`, `player.src(`, objets `{"file": …}` et chemins relatifs à la racine.
- **Décodeur P.A.C.K.E.R.** : accepte les signatures à 6 ou 7 paramètres, les noms de variables renommés, les appels sans `eval(`, et les tables de plus de 10 000 entrées. La borne de 200 Ko sur la taille du bloc est levée : les pages réelles la dépassent, et le bloc était coupé au milieu de la chaîne encodée. Un bloc de 500 Ko est décodé en moins d’une seconde.
- **Le relais HLS ne coupe plus les fichiers longs.** Il appliquait un délai global de 30 s : un fichier de 700 Mo à 3 Mo/s (plus de 3 minutes) était tronqué en plein téléchargement. C’est désormais un délai d’inactivité, remis à zéro à chaque bloc reçu : un transfert qui progresse peut durer, une connexion figée est coupée.
- `decodePackedVideo` et `resolveDirectStream` ne retéléchargent plus une page déjà en main.
- Nouvelle suite `test-extract.js` (12 cas) et `test-relay.js` (7 cas, dont deux transferts réels). `npm test` reste rapide ; `npm run test:relay` lance les tests de transfert longs.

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
npm run test:relay   # transferts longs du relais HLS (plusieurs dizaines de secondes)
```

Ce contrôle exécute 105 tests locaux : manifeste, normalisation et scoring, store et indexeur, extraction et décodage PACKER, résolution d’embeds, pipeline de flux, relais HLS, adaptateurs et handlers Stremio. Aucun site externe n’est contacté.

`npm test` lance la suite rapide ; `npm run test:relay` ajoute les deux transferts réels qui vérifient qu’un fichier long n’est pas coupé.

Pour une campagne large (titres connus, niche, français, inconnus et fautes de frappe) :

```powershell
npm run campaign          # films, séries et anime
npm run campaign:streams  # + résolution des flux
npm run campaign -- --family=anime --delay=5000   # une famille, avec pauses
```

Les sites sources limitent le débit : une campagne trop rapide se bloque elle-même en 429, et l’outil marque alors ces cas « non testables » au lieu de les compter comme introuvables.

Pour le parcours complet, lance `Verifier-les-flux.cmd` sous Windows : il vérifie 10 films, 10 séries et 10 anime, interroge le manifeste/catalogue/métadonnées/flux Render, compare avec les adaptateurs locaux, puis contrôle aussi les spéciaux de *One Punch Man* en saison 0. Les résultats restent dans la console et les URL complètes sont masquées.

## Modules principaux

- `src/manifest.js` : identité, version, logo et catalogues communs aux deux serveurs.
- `src/config.js` : chargement de `config/sites.json` et résolution de `BASE_URL`.
- `src/addon-core.js` : handlers `catalog`, `meta` et `stream`, partagés par les deux points d’entrée.
- `src/search-cache.js` : cache des recherches (respecte `cacheSearchMinutes`) et regroupement des appels simultanés.
- `src/breaker.js` : disjoncteur par source, pour ne plus harceler un site qui répond 429.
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
- `src/utils/video-extract.js` : extraction des URL vidéo et décodage P.A.C.K.E.R.
- `src/stream-packer.js` : décodeur P.A.C.K.E.R. (sans exécution de JS distant).
- `src/indexer.js` et `src/store.js` : liens temporaires entre les réponses Stremio et les fiches trouvées en direct, en mémoire seulement.
- `stream-proxy.js` : serveur utilisé par Render (`npm start`).
- `addon.js` : serveur de développement local (`npm run dev`).
- `config/sites.json` : configuration des sites utilisés par les adaptateurs.

## Données et vie privée

Aucun catalogue, épisode ou lien n’est écrit sur le disque. Les fiches et les pages nécessaires aux échanges Stremio vivent en mémoire, avec des plafonds, et disparaissent au redémarrage du service. Le domaine films/séries n’est pas figé dans `config/sites.json` : il est découvert depuis la page relais puis conservé cinq minutes en mémoire.

## Déploiement Render

Le dépôt contient `render.yaml`, configuré pour la branche `main`, le déclenchement `On Commit`, `npm install` puis `node stream-proxy.js`. Pour un service Render déjà créé, vérifie dans **Settings** la branche `main` et **Auto-Deploy : On Commit**. Après un push, vérifie dans **Events** qu’un déploiement a bien été déclenché : la version servie par `/manifest.json` et `/health` doit afficher `2.5.25`. Render peut mettre le service gratuit en veille après une période sans requête.

Pour les étapes de raccordement GitHub et Render, voir [GUIDE-HEBERGEMENT.txt](GUIDE-HEBERGEMENT.txt).
