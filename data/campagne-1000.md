# Campagne 1000 titres — bilan (v2.5.22, 14 décembre)

## Ce qui a été mesuré

Campagne interrompue à 254 cas sur 1000 : le site source limite le débit
(HTTP 403) dès une poignée de requêtes rapprochées. À 25 s d'intervalle
il accepte 8 requêtes sur 8, mais bloque par vagues. Un tour complet
demanderait environ 7 heures et resterait bruité par ces blocages.

Résultat brut : **179/254 trouvés (70 %)**.

| Famille | Trouvés |
|---|---|
| films connus | 69/73 |
| séries connues | 45/52 |
| anime connus | 35/50 |
| films niche | 25/46 |
| séries niche | 5/33 |

## Lecture honnête de ces chiffres

- **Les échecs « anime/connu »** (Naruto, One Piece, Death Note…) sont un
  blocage 403 passager : revérifiés en direct, ces titres répondent
  (Naruto 17 résultats, One Piece 20, Death Note 1).
- **Les échecs « séries niche »** viennent du jeu de test : mon générateur
  a classé des titres de films (Suspiria, Audition, Akira…) dans la
  famille séries. Le site les a en films.
- **Les échecs « films niche »** sont en partie des 403, en partie des
  titres que le site ne publie pas.

## Ce qui est vérifié solide

- Séries à plusieurs épisodes : **Breaking Bad → 62 épisodes, 5 saisons**,
  flux sur le premier (1x1) et le dernier (5x16).
- 109 tests automatiques, 0 échec.

## Refaire la campagne

```powershell
node src/tools/campaign-1000.js 25000 40
# 25000 = pause en ms entre requêtes, 40 = nombre de cas par lancement
# le script reprend automatiquement où il s'est arrêté
```
