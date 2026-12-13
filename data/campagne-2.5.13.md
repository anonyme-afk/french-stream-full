# Campagne de tests : 2.5.13 (13 décembre)

Lancée avec `npm run campaign -- --family=film|série|anime --delay=4000`, une famille à la fois
pour ne pas déclencher le 429 des sites sources.

| Famille | Trouvés | Pertinents | Temps moyen |
|---|---|---|---|
| Films | 25/31 | 24/31 | 1,9 s |
| Séries | 16/19 | 16/19 | 3,8 s |
| Anime | 14/17 | 14/17 | 2,2 s |

## Par difficulté

| | Films | Séries | Anime |
|---|---|---|---|
| Connus | 10/10 | 10/10 | 12/12 |
| Niche | 7/8 | 3/3 | 2/3 |
| Français | 4/5 | 3/4 | — |
| Récents | 3/3 | — | — |
| Inventés (doivent échouer) | 0/2 | 0/1 | 0/1 |
| Fautes de frappe | 1/3 | 0/1 | 0/1 |

## Ce que ça montre

- Les titres inventés ne renvoient rien : aucun faux positif.
- Les fautes de frappe ne sont pas corrigées (sauf une).
- Les échecs réels restants : « Plus belle la vie » (série), « Mushishi » (anime),
  « Tetsuo » et « Amélie Poulain » (films) : le site les publie sous un autre titre
  ou ne les renvoie pas sous ce terme.
- « Hereditary » est trouvé sous le titre traduit « Hérédité », mais le score (0.70)
  le classe juste sous le seuil de pertinence.
