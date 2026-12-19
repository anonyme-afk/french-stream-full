# Campagne 1000 titres — bilan

## État du jeu de test

Le jeu `data/campagne-1000.json` est généré par `src/tools/campaign-1000-list.js`.
Chaque famille a ses propres listes : films, séries et anime ne sont plus
mélangés (la première version rangeait des films comme Suspiria ou Akira
dans « séries niche », ce qui faussait le comptage).

Répartition : films connus 248, séries connues 138, anime connus 100,
films niche 82, séries niche 80, anime niche 76, traduits 36, fautes 240.

## Ce que la campagne a montré (premier passage, 254 cas)

- 179/254 trouvés (70 %) avant que le site ne bloque (HTTP 403 par vagues).
- Les échecs « anime/connu » (Naruto, One Piece, Death Note…) étaient un
  blocage 403 passager : revérifiés en direct, ils répondent.
- Les échecs « séries niche » venaient du jeu de test (titres de films).
- Le site accepte 8 requêtes sur 8 espacées de 25 s, mais bloque par vagues
  dès une poignée de requêtes rapprochées : un tour complet de 1000 cas
  demande environ 7 heures et resterait bruité par ces blocages.

## Séries à plusieurs épisodes

Vérifié : Breaking Bad → 62 épisodes sur 5 saisons, flux sur le premier
(1x1) comme sur le dernier (5x16).

## Refaire la campagne

```powershell
node src/tools/campaign-1000-list.js      # régénère la liste (facultatif)
node src/tools/campaign-1000.js 25000 40  # 25000 ms de pause, 40 cas par lot
```

Le script reprend automatiquement où il s'est arrêté (rapport JSONL dans
`data/campagne-1000-rapport.jsonl`).
