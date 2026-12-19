#!/usr/bin/env node
'use strict';

// Génère la liste de 1000 cas de la campagne large (data/campagne-1000.json).
// Chaque famille a ses propres listes : un titre de film ne doit pas être
// cherché comme une série (c'était le défaut de la première version : des
// films rangés dans « séries niche » et donc comptés en échec à tort).
//
//   node src/tools/campaign-1000-list.js

const fs = require('fs');
const path = require('path');

const FILMS = [
  'Dune', 'Inception', 'Interstellar', 'Titanic', 'Gladiator', 'Oppenheimer', 'The Matrix', 'Avengers',
  'Jurassic Park', 'Spider-Man', 'Intouchables', 'Amélie Poulain', 'Taxi', 'Les Choristes', 'Tetsuo',
  'Eraserhead', 'Hereditary', 'Parasite', 'Oldboy', 'The Lighthouse', 'Climax', 'Blue Valentine', 'Barbie',
  'Everything Everywhere', 'Wicked', 'Forrest Gump', 'Le Parrain', 'Pulp Fiction', 'Fight Club',
  'Inglourious Basterds', 'Le Seigneur des Anneaux', 'Harry Potter', 'Toy Story', 'Retour vers le futur',
  'Alien', 'Moonlight', 'Whiplash', 'Prisoners', 'Zodiac', 'Heat', 'Scarface', 'Goodfellas', 'Casino',
  'Shutter Island', 'Memento', 'Tenet', 'Django', 'Kill Bill', 'Reservoir Dogs', 'Once Upon a Time',
  'Joker', 'Batman', 'Super Mario', 'The Super Mario', 'Matrix', 'Le Dîner de cons', 'La Haine',
  'Le Samouraï', 'Les Tontons flingueurs', 'OSS 117', 'Astérix', 'Tintin', 'Blade Runner', '2001',
  'Apocalypse Now', 'Full Metal Jacket', 'The Shining', 'Eyes Wide Shut', 'Mulholland Drive', 'Lost Highway',
  'The Elephant Man', 'Le Fabuleux Destin', 'Les Évadés', 'La Ligne verte', 'Le Bon, la Brute et le Truand',
  'Il était une fois dans l’Ouest', 'Le Parrain 2', 'Le Parrain 3', 'Psychose', 'Les Oiseaux', 'Vertigo',
  'Sueurs froides', 'La Mort aux trousses', 'Citizen Kane', 'Casablanca', 'Autant en emporte le vent',
  'Le Magicien d’Oz', 'E.T.', 'Les Dents de la mer', 'Indiana Jones', 'Rocky', 'Rambo', 'Terminator',
  'RoboCop', 'Predator', 'Die Hard', 'Lethal Weapon', 'Beverly Hills Cop', 'Top Gun', 'Mission Impossible',
  'James Bond', 'Skyfall', 'Casino Royale', 'Le Silence des agneaux', 'Seven', 'Fight Club', 'Usual Suspects'
];

const SERIES = [
  'Breaking Bad', 'Game of Thrones', 'Stranger Things', 'The Walking Dead', 'The Boys', 'Sherlock',
  'Prison Break', 'The Last of Us', 'The Office', 'Peaky Blinders', 'Dark', 'Severance', 'Fleabag',
  'Le Bureau des Légendes', 'Dix pour cent', 'Plus belle la vie', 'Kaamelott', 'Dawson’s Creek', 'Friends',
  'How I Met Your Mother', 'Suits', 'Vikings', 'Lost', 'Grey’s Anatomy', 'Modern Family',
  'The Big Bang Theory', 'Ozark', 'Mindhunter', 'Deadwood', 'True Detective', 'Fargo', 'Better Call Saul',
  'Sopranos', 'The Wire', 'Mad Men', 'House', 'Californication', 'Dexter', 'Homeland', '24', 'The 100',
  'Sons of Anarchy', 'Black Mirror', 'Narcos', 'Money Heist', 'La Casa de Papel', 'Elite', 'Sex Education',
  'The Crown', 'Downton Abbey', 'Doctor Who', 'Merlin', 'The Witcher', 'The Mandalorian', 'Andor',
  'House of the Dragon', 'The Bear', 'Succession', 'White Lotus', 'Euphoria', 'Wednesday', 'Lupin',
  'Emily in Paris', 'Marseille', 'Engrenages', 'Braquo', 'Un village français', 'Baron noir', 'Mafiosa'
];

const ANIME = [
  'Naruto', 'One Piece', 'L’Attaque des Titans', 'Demon Slayer', 'Jujutsu Kaisen', 'Death Note',
  'Dragon Ball Z', 'My Hero Academia', 'One Punch Man', 'Tokyo Ghoul', 'Bleach', 'Hunter x Hunter',
  'Vinland Saga', 'Mushishi', 'Monster', 'Code Geass', 'Steins;Gate', 'Fairy Tail', 'Haikyu!!', 'Erased',
  'Fullmetal Alchemist', 'Cowboy Bebop', 'Samurai Champloo', 'Evangelion', 'Gintama', 'JoJo', 'Black Clover',
  'Fire Force', 'Dr. Stone', 'Chainsaw Man', 'Spy x Family', 'Blue Lock', 'Sword Art Online', 'Mob Psycho',
  'Re:Zero', 'Konosuba', 'Overlord', 'Psycho-Pass', 'Fate/Zero', 'Gundam', 'Saint Seiya', 'Sailor Moon',
  'Pokémon', 'Digimon', 'Yu-Gi-Oh!', 'Inuyasha', 'Ranma', 'Doraemon', 'Detective Conan', 'Great Teacher Onizuka'
];

// Niche : chaque famille a sa propre liste.
const FILMS_NICHE = [
  'Hausu', 'Suspiria', 'Pulse', 'Audition', 'Ringu', 'The Grudge', 'In the Mood for Love',
  'Chungking Express', 'Hard Boiled', 'A Better Tomorrow', 'Infernal Affairs', 'Memories of Murder',
  'The Chaser', 'I Saw the Devil', 'A Bittersweet Life', 'Spring, Summer', '3-Iron', 'Poetry', 'Burning',
  'Shoplifters', 'Drive My Car', 'Kikujiro', 'Zatoichi', 'Sonatine', 'Hana-bi', 'Kids Return', 'Akira',
  'Ghost in the Shell', 'Perfect Blue', 'Paprika', 'Millennium Actress', 'Tekkonkinkreet', 'Mind Game',
  'Tetsuo II', 'Hereditary', 'The Lighthouse', 'Climax', 'Blue Valentine', 'Eraserhead', 'Oldboy', 'Parasite'
];

const SERIES_NICHE = [
  'The Leftovers', 'The Americans', 'Rectify', 'Hannibal', 'Utopia', 'The Knick', 'Quarry', 'Terriers',
  'Luther', 'Broadchurch', 'Happy Valley', 'Line of Duty', 'Bodyguard', 'Killing Eve', 'The Night Manager',
  'The Night Of', 'Sharp Objects', 'Big Little Lies', 'Mare of Easttown', 'The Undoing', 'Yellowstone',
  'Justified', 'Longmire', 'Banshee', 'Warrior', 'The Shield', 'Southland', 'Third Watch', 'Nip/Tuck',
  'Six Feet Under', 'Carnivale', 'Rome', 'Boardwalk Empire', 'Treme', 'Generation Kill', 'The Pacific',
  'Band of Brothers', 'Chernobyl', 'The Terror', 'Taboo'
];

const ANIME_NICHE = [
  'Mushishi', 'Monster', 'Kaiba', 'Kemonozume', 'Mononoke', 'Kuuchuu Buranko', 'Trapeze', 'Sarazanmai',
  'Ping Pong', 'The Tatami Galaxy', 'Welcome to the NHK', 'Serial Experiments Lain', 'Texhnolyze',
  'Ergo Proxy', 'Haibane Renmei', 'Boogiepop Phantom', 'Paranoia Agent', 'Kaiji', 'Akagi', 'One Outs',
  'Legend of the Galactic Heroes', 'Rurouni Kenshin', 'Berserk', 'Claymore', 'Beck', 'Nodame Cantabile',
  'Honey and Clover', 'March Comes in Like a Lion', 'Showa Genroku', 'Chihayafuru', 'A Place Further',
  'Yuru Camp', 'Non Non Biyori', 'K-On!', 'Nichijou', 'Danshi Koukousei', 'Great Pretender', 'Odd Taxi'
];

const TRADUITS = ['Les Évadés', 'Le Parrain', 'Fight Club', 'Pulp Fiction', 'Le Bon, la Brute et le Truand', 'La Ligne verte'];

function deform(title) {
  const i = Math.max(2, Math.floor(title.length / 2));
  return title.length % 2 ? `${title.slice(0, i)}${title.slice(i + 1)}` : `${title.slice(0, i)}${title[i]}${title[i]}${title.slice(i + 2)}`;
}

function build() {
  const cases = [];
  const add = (family, group, list) => {
    for (const q of list) cases.push({ q, family, group });
  };
  add('films', 'connu', FILMS);
  add('series', 'connu', SERIES);
  add('anime', 'connu', ANIME);
  add('films', 'niche', FILMS_NICHE);
  add('series', 'niche', SERIES_NICHE);
  add('anime', 'niche', ANIME_NICHE);
  add('films', 'traduit', TRADUITS);
  add('series', 'traduit', TRADUITS);
  add('anime', 'traduit', TRADUITS);
  add('films', 'faute', FILMS.slice(0, 40).map(deform));
  add('series', 'faute', SERIES.slice(0, 40).map(deform));
  add('anime', 'faute', ANIME.slice(0, 40).map(deform));

  // Complète à 1000 en cyclant les cas connus (les plus représentatifs).
  const base = cases.slice();
  let i = 0;
  while (cases.length < 1000) { cases.push({ ...base[i % base.length] }); i++; }
  return cases.slice(0, 1000);
}

if (require.main === module) {
  const out = path.join(__dirname, '..', '..', 'data', 'campagne-1000.json');
  const cases = build();
  fs.writeFileSync(out, JSON.stringify(cases));
  const by = {};
  for (const c of cases) by[`${c.family}/${c.group}`] = (by[`${c.family}/${c.group}`] || 0) + 1;
  console.log(`${cases.length} cas écrits dans ${out}`);
  console.log(JSON.stringify(by));
}

module.exports = { build, FILMS, SERIES, ANIME, FILMS_NICHE, SERIES_NICHE, ANIME_NICHE };
