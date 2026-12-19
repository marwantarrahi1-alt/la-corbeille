'use strict';
/*
 * La Corbeille — serveur de jeu
 * ------------------------------------------------------------------
 * Node.js + Express (pages) + Socket.IO (temps réel).
 *
 * RÈGLE D'OR : le serveur est la seule autorité.
 *   - il distribue les cartes, valide chaque offre et chaque deal,
 *     applique la limite de position, gère l'ordre de parole et calcule les gains ;
 *   - le navigateur ne fait qu'afficher ce que le serveur lui envoie.
 *
 * ANTI-TRICHE : avant la révélation, un joueur ne reçoit QUE sa propre carte.
 *   - les cartes sont rangées à part (salle.cartes) et ne sont lues que par
 *     etatPour() pour le destinataire lui-même ;
 *   - chaque message est contrôlé par verifierAucuneFuite() juste avant l'envoi :
 *     en cas de doute, le message n'est PAS envoyé ;
 *   - le test automatique (npm test) vérifie tous les messages reçus.
 */

const path = require('path');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

// ------------------------------------------------------------------
// Réglages du jeu
// ------------------------------------------------------------------
const CONFIG = {
  MIN_JOUEURS: 4,
  MAX_JOUEURS: 15,
  // Tours de table : pendant un tour (une même carte), chacun annonce une fois par tour de table,
  // toujours dans le même ordre. 3 tours de table, 4 si une news tombe pendant le tour.
  TABLES_PAR_TOUR: 3,
  TABLES_AVEC_NEWS: 4,
  // Limite de contrats par joueur et par tour (chaque deal compte pour 1, achat ou vente, sans compensation) :
  // c'est l'« effet de levier ». L'animateur choisit ; un conseil lui est donné selon le nombre de joueurs.
  CONTRATS: [4, 6, 8, 10, 12],
  CONTRATS_DEFAUT: 6,
  // Durée de la partie : un nombre de tours, ou une durée en minutes (clôture « couperet »).
  PARTIES: ['t3', 't5', 't10', 'd15', 'd30', 'd60'],
  PARTIE_DEFAUT: 't3',
  ZONE_CLOTURE_MS: 3 * 60 * 1000, // le couperet tombe à un moment aléatoire dans ces 3 dernières minutes
  // Extension « Flash info » : probabilité qu'une news tombe pendant un tour, et part de news rares.
  NEWS: { calme: { p: 0, rares: 0 }, agite: { p: 1 / 3, rares: 0.2 }, tempete: { p: 2 / 3, rares: 0.4 } },
  NEWS_DEFAUT: 'calme',
  PAUSE_NEWS_MS: 8000, // le temps de lire la news avant l'annonce suivante
  DELAIS: [10, 15, 20, 30], // secondes pour répondre (le double pour annoncer), au choix de l'animateur
  DELAI_DEFAUT: 15,
  NB_AVATARS: 12, // personnages au choix (dessinés dans public/avatars.js)
  PRIX_MIN: 1,
  PRIX_MAX: 9999, // pas de vrai plafond : seulement une borne contre les fautes de frappe
  SALLE_VIDE_MS: 2 * 60 * 60 * 1000, // salle vide supprimée après 2 h
  SALLE_MAX_MS: 24 * 60 * 60 * 1000, // sécurité : aucune salle ne vit plus de 24 h
  MAX_SALLES: 1000,
  NOM_MAX: 15,
  REGLE_MAX: 200,
  EVENEMENTS_PAR_SECONDE: 15, // anti-spam par connexion
};

const PORT = Number(process.env.PORT) || 3000;
const ALPHABET_CODE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // ni 0/O ni 1/I
// Noms des robots du mode test (15 caractères max, comme les pseudos).
const NOMS_ROBOTS = ['Tonton Krach', 'Bébert Bitcoin', 'Tata Dividende', 'Papy Boursier', 'Jojo le Trader',
  'Dédé la Baisse', 'Mimi la Hausse', 'Capitaine Cash', 'Loulou Liquide', 'Riri Risque', 'Fifi Fomo',
  'Toto Taux Zéro', 'Gégé Lingot', 'Bob la Bulle', 'Nono Panique', 'Kiki Krypto', 'Sissi Spread'];
const PHASES_REVELEES = new Set(['revelation', 'fin']);

/*
 * Catalogue des news (extension « Flash info »). Personnages inventés : le Taureau (hausse), l'Ours (baisse),
 * le Faucon et la Colombe de la Fed, les deux grandes puissances…
 * type : 'plus' / 'moins' (± X, X public), 'x2', 'd2' (÷ 2 arrondi au supérieur),
 *        'impairs0' (impaires = 0), 'pairs15' (paires × 1,5), 'impairsNeg' (impaires négatives), 'pairs2' (paires × 2).
 * L'effet des news qui touchent les cartes reste secret jusqu'à la révélation (il dépend des cartes de chacun).
 */
const NEWS_CATALOGUE = [
  { id: 'taureau', rare: false, perso: 'taureau', type: 'plus', titre: 'Le Président Taureau tweete : « Bullish ! »' },
  { id: 'ours', rare: false, perso: 'ours', type: 'moins', titre: 'L’Ours annonce une récession' },
  { id: 'faucon', rare: false, perso: 'faucon', type: 'moins', titre: 'Interview hawkish du Faucon de la Fed : les taux montent' },
  { id: 'colombe', rare: false, perso: 'colombe', type: 'plus', titre: 'Discours dovish de la Colombe de la Fed : les taux baissent' },
  { id: 'resultats', rare: false, perso: 'entreprise', type: 'plus', titre: 'Résultats record d’une grande entreprise' },
  { id: 'scandale', rare: false, perso: 'entreprise', type: 'moins', titre: 'Scandale comptable chez un géant de la cote' },
  { id: 'correction', rare: false, perso: 'ours', type: 'impairs0', titre: 'Doute sur le marché : correction' },
  { id: 'rally', rare: false, perso: 'taureau', type: 'pairs15', titre: 'Rally haussier' },
  { id: 'accord', rare: true, perso: 'monde', type: 'x2', titre: 'Accord surprise entre les deux grandes puissances' },
  { id: 'conflit', rare: true, perso: 'monde', type: 'd2', titre: 'Conflit armé déclaré' },
  { id: 'krach', rare: true, perso: 'ours', type: 'impairsNeg', titre: 'Krach boursier !' },
  { id: 'euphorie', rare: true, perso: 'taureau', type: 'pairs2', titre: 'Euphorie des marchés' },
];
const EFFETS_NEWS = {
  plus: (x) => `La Corbeille prend +${x}`,
  moins: (x) => `La Corbeille perd −${x}`,
  x2: () => 'La Corbeille vaut le double (× 2)',
  d2: () => 'La Corbeille est divisée par 2 (arrondi au supérieur)',
  impairs0: () => 'Les cartes impaires ne comptent plus (elles valent 0)',
  pairs15: () => 'Les cartes paires valent 1,5 fois plus',
  impairsNeg: () => 'Les cartes impaires deviennent négatives',
  pairs2: () => 'Les cartes paires valent double',
};
/** Valeur d'une carte après la news (pour la valeur finale de la Corbeille). */
function valeurApresNews(type, v) {
  const pair = v % 2 === 0;
  if (type === 'impairs0') return pair ? v : 0;
  if (type === 'impairsNeg') return pair ? v : -v;
  if (type === 'pairs15') return pair ? v * 1.5 : v;
  if (type === 'pairs2') return pair ? v * 2 : v;
  return v;
}
/** Valeur finale de la Corbeille : somme des cartes, puis effet de la news éventuelle. */
function valeurCorbeille(cartes, news) {
  const somme = cartes.reduce((s, v) => s + v, 0);
  if (!news) return somme;
  switch (news.type) {
    case 'plus': return somme + news.x;
    case 'moins': return Math.max(0, somme - news.x);
    case 'x2': return somme * 2;
    case 'd2': return Math.ceil(somme / 2);
    default: return cartes.reduce((s, v) => s + valeurApresNews(news.type, v), 0);
  }
}
/** Conseil de limite de contrats selon le nombre de joueurs (l'animateur suit ou non). */
function conseilContrats(n) {
  if (n <= 5) return 6;
  if (n <= 9) return 8;
  return 10;
}
/** « t3 » → { mode: 'tours', tours: 3 } ; « d30 » → { mode: 'duree', minutes: 30 } */
function lirePartie(code) {
  const n = Number(code.slice(1));
  return code[0] === 't' ? { mode: 'tours', tours: n, minutes: null } : { mode: 'duree', tours: null, minutes: n };
}

/** Toutes les salles, en mémoire : code -> salle */
const salles = new Map();
let io = null;

// ------------------------------------------------------------------
// Outils
// ------------------------------------------------------------------
function hasard(n) { return crypto.randomInt(n); }
function jeton() { return crypto.randomBytes(18).toString('hex'); }
function idAleatoire(prefixe) { return prefixe + crypto.randomBytes(5).toString('hex'); }

function memesJetons(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function melanger(tableau) {
  for (let i = tableau.length - 1; i > 0; i--) {
    const j = hasard(i + 1);
    [tableau[i], tableau[j]] = [tableau[j], tableau[i]];
  }
  return tableau;
}

const ENSEIGNES = ['coeur', 'carreau', 'trefle', 'pique'];

/** Paquet de 40 cartes : de l'As (1) au 10, dans les 4 couleurs. */
function nouveauPaquet() {
  const paquet = [];
  for (let v = 1; v <= 10; v++) for (const e of ENSEIGNES) paquet.push({ v, e });
  return melanger(paquet);
}

function genererCode() {
  let code;
  do {
    code = '';
    for (let i = 0; i < 5; i++) code += ALPHABET_CODE[hasard(ALPHABET_CODE.length)];
  } while (salles.has(code));
  return code;
}

function normaliserCode(valeur) {
  if (typeof valeur !== 'string') return null;
  const code = valeur.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 5) return null;
  for (const c of code) if (!ALPHABET_CODE.includes(c)) return null;
  return code;
}

/** Supprime tout ce qui pourrait servir à injecter du HTML ou à brouiller l'affichage. */
// Caractères de contrôle et caractères invisibles (zéro-largeur, changement de sens d'écriture…)
const INVISIBLES = new RegExp('[' + String.fromCharCode(0) + '-' + String.fromCharCode(0x1f) +
  String.fromCharCode(0x7f) + '-' + String.fromCharCode(0x9f) +
  String.fromCharCode(0x200b) + '-' + String.fromCharCode(0x200f) +
  String.fromCharCode(0x2028) + '-' + String.fromCharCode(0x202e) +
  String.fromCharCode(0x2066) + '-' + String.fromCharCode(0x2069) +
  String.fromCharCode(0xfeff) + ']', 'g');

function nettoyerTexte(valeur) {
  if (typeof valeur !== 'string') return '';
  return valeur
    .normalize('NFC')
    .replace(INVISIBLES, '')
    .replace(/[<>&"'`\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
function longueur(texte) { return Array.from(texte).length; }
function couper(texte, max) { return Array.from(texte).slice(0, max).join(''); }

/** Un prix valide est un entier de 1 à 9999. Renvoie le nombre ou null. */
function prixValide(valeur) {
  if (typeof valeur !== 'number' && typeof valeur !== 'string') return null;
  if (typeof valeur === 'string' && !/^\s*\d{1,4}\s*$/.test(valeur)) return null;
  const n = Number(valeur);
  if (!Number.isInteger(n) || n < CONFIG.PRIX_MIN || n > CONFIG.PRIX_MAX) return null;
  return n;
}

function erreur(message) { return { ok: false, erreur: message }; }
const OK = { ok: true };

function fmtSigne(n) { return n > 0 ? '+' + n : String(n); }

// ------------------------------------------------------------------
// Salles et joueurs
// ------------------------------------------------------------------
function creerSalle(demo) {
  const salle = {
    code: genererCode(),
    jetonAnimateur: jeton(),
    socketsAnimateur: new Set(),
    demo: !!demo,
    creeLe: Date.now(),
    videDepuis: Date.now(),
    reglages: {
      partie: CONFIG.PARTIE_DEFAUT, // 't3', 't5', 't10' (nombre de tours) ou 'd15', 'd30', 'd60' (minutes)
      delai: CONFIG.DELAI_DEFAUT,
      contrats: CONFIG.CONTRATS_DEFAUT, // limite de contrats par joueur et par tour
      news: CONFIG.NEWS_DEFAUT, // 'calme', 'agite' ou 'tempete'
    },
    // Partie à durée : heure de début de la zone de clôture, heure (SECRÈTE) du couperet.
    debutPartie: 0,
    zoneCloture: 0,
    couperet: 0,
    cloturee: false, // le couperet est tombé : plus de nouveau tour
    minuteurCloture: [],
    phase: 'attente', // attente → distribution → trading → stop → revelation → (distribution …) → fin
    // Pendant « trading », chacun parle à son tour (pas de chrono) :
    ordre: [], // ids des joueurs, dans l'ordre de parole (tiré au hasard à chaque tour, le même pour ses tours de table)
    parole: 0, // index dans ordre : qui a la parole
    table: 0, // tour de table en cours (1 à tables)
    tables: CONFIG.TABLES_PAR_TOUR, // nombre de tours de table de ce tour (4 si une news est tombée)
    etape: null, // 'annonce' (il donne ses prix), 'reponses' (les autres : Deal ou J'ai fini), 'news' (pause de lecture)
    reponses: new Set(), // ids des joueurs qui ont fini de répondre à l'annonce en cours (« Passe » / « J'ai fini »)
    dealsAnnonce: 0, // contrats déjà pris sur l'annonce en cours
    dealsMax: 1, // contrats offerts par l'annonceur
    newsPrevue: null, // SECRET : { apres: n° de prise de parole, def } si une news doit tomber ce tour-ci
    paroles: 0, // nombre de prises de parole terminées dans le tour (pour placer la news)
    news: null, // news tombée pendant le tour en cours (publique) : { id, perso, type, x, titre, effet, table }
    annonces: [], // annonces publiques du tour en cours : { table, joueurId, nom, achat, vente, max, deals }
    finEtape: 0, // heure (ms, serveur) à laquelle l'étape en cours expire
    minuteurEtape: null,
    tour: 0,
    joueurs: new Map(), // id -> joueur
    parJeton: new Map(), // jeton secret -> id
    cartes: new Map(), // SECRET : id -> carte du tour en cours (valeur 1 à 10)
    enseignes: new Map(), // SECRET : id -> couleur de cette carte (coeur, carreau, trefle, pique)
    distribues: [], // ids des joueurs qui ont reçu une carte ce tour-ci
    offres: new Map(), // id -> { id, joueurId, cote: 'achat'|'vente', prix, t }
    compteurOffres: 0,
    deals: [], // { id, tour, prix, t, acheteurId, vendeurId, acheteurNom, vendeurNom }
    resultats: [], // tours révélés : { tour, somme, nbJoueurs, cartes:[…], gains:[…] }
    minuteurs: [],
    minuteurRobots: null,
    final: null,
  };
  salles.set(salle.code, salle);
  return salle;
}

const avatarValide = (a) => Number.isInteger(a) && a >= 0 && a < CONFIG.NB_AVATARS;

function creerJoueur(salle, nom, robot, chef, avatar) {
  const j = {
    id: idAleatoire('j'),
    jeton: jeton(),
    nom,
    avatar: avatarValide(avatar) ? avatar : hasard(CONFIG.NB_AVATARS), // personnage (photo de profil)
    robot: !!robot,
    chef: !!chef, // a créé la salle en jouant aussi : il a les commandes de l'animateur
    exclu: false,
    sockets: new Set(),
    position: 0, // achats − ventes, pour le tour en cours
    limiteAtteinte: false, // a utilisé tous ses contrats pendant au moins un tour
    regle: '',
  };
  salle.joueurs.set(j.id, j);
  salle.parJeton.set(j.jeton, j.id);
  return j;
}

function joueursActifs(salle) { return [...salle.joueurs.values()].filter((j) => !j.exclu); }
function participe(salle, joueur) { return salle.distribues.includes(joueur.id); }
/** Nombre de deals du joueur pendant le tour en cours (achats + ventes). */
function dealsDuTour(salle, id) {
  let n = 0;
  for (const d of salle.deals) if (d.tour === salle.tour && (d.acheteurId === id || d.vendeurId === id)) n++;
  return n;
}
/** Contrats qu'il peut encore faire ce tour-ci. */
function dealsRestants(salle, id) {
  return Math.max(0, salle.reglages.contrats - dealsDuTour(salle, id));
}
function nomExiste(salle, nom) {
  const cle = nom.toLocaleLowerCase('fr');
  return [...salle.joueurs.values()].some((j) => j.nom.toLocaleLowerCase('fr') === cle);
}

function humainsConnectes(salle) {
  let n = salle.socketsAnimateur.size;
  for (const j of salle.joueurs.values()) n += j.sockets.size;
  return n;
}

function majPresence(salle) {
  if (humainsConnectes(salle) === 0) {
    if (!salle.videDepuis) salle.videDepuis = Date.now();
  } else {
    salle.videDepuis = null;
  }
}

function arreterMinuteurs(salle) {
  for (const m of salle.minuteurs) clearTimeout(m);
  salle.minuteurs = [];
  if (salle.minuteurEtape) clearTimeout(salle.minuteurEtape);
  salle.minuteurEtape = null;
  salle.finEtape = 0;
  if (salle.minuteurRobots) clearInterval(salle.minuteurRobots);
  salle.minuteurRobots = null;
}

function supprimerSalle(salle) {
  arreterMinuteurs(salle);
  arreterCloture(salle);
  salles.delete(salle.code);
}

// ------------------------------------------------------------------
// Ce que chaque écran reçoit (et la vérification anti-triche)
// ------------------------------------------------------------------
function etatPour(salle, joueur) {
  const nbDeals = new Map();
  for (const d of salle.deals) {
    nbDeals.set(d.acheteurId, (nbDeals.get(d.acheteurId) || 0) + 1);
    nbDeals.set(d.vendeurId, (nbDeals.get(d.vendeurId) || 0) + 1);
  }
  const nomDe = (id) => (salle.joueurs.get(id) || {}).nom || '?';

  const etat = {
    code: salle.code,
    role: joueur ? 'joueur' : 'animateur',
    demo: salle.demo,
    phase: salle.phase,
    tour: salle.tour,
    partie: salle.reglages.partie,
    parties: CONFIG.PARTIES,
    nbTours: lirePartie(salle.reglages.partie).tours, // null pour une partie à durée
    minutes: lirePartie(salle.reglages.partie).minutes, // null pour une partie au nombre de tours
    chrono: infoChrono(salle),
    delai: salle.reglages.delai,
    delais: CONFIG.DELAIS,
    contrats: salle.reglages.contrats,
    contratsChoix: CONFIG.CONTRATS,
    conseilContrats: conseilContrats(salle.tour > 0 ? salle.distribues.length : joueursActifs(salle).length),
    modeNews: salle.reglages.news,
    news: salle.news ? { ...salle.news } : null,
    parole: infoParole(salle),
    nbJoueursTour: salle.tour > 0 ? salle.distribues.length : joueursActifs(salle).length,
    minJoueurs: CONFIG.MIN_JOUEURS,
    maxJoueurs: CONFIG.MAX_JOUEURS,
    joueurs: [...salle.joueurs.values()].map((j) => {
      const pub = {
        id: j.id,
        nom: j.nom,
        robot: j.robot,
        chef: j.chef,
        avatar: j.avatar,
        exclu: j.exclu,
        connecte: j.robot || j.sockets.size > 0,
        nbDeals: nbDeals.get(j.id) || 0,
        dealsTour: dealsDuTour(salle, j.id),
        pret: !!(salle.vus && salle.vus.has(j.id)), // a regardé sa carte (pas sa valeur !)
      };
      if (!joueur) pub.position = j.position; // l'animateur voit les positions
      return pub;
    }),
    offres: [...salle.offres.values()].map((o) => ({
      id: o.id, joueurId: o.joueurId, nom: nomDe(o.joueurId), cote: o.cote, prix: o.prix, t: o.t,
    })),
    deals: salle.deals.filter((d) => d.tour === salle.tour).map((d) => ({
      id: d.id, prix: d.prix, t: d.t,
      acheteurId: d.acheteurId, vendeurId: d.vendeurId,
      acheteurNom: d.acheteurNom, vendeurNom: d.vendeurNom,
    })),
    nbDealsTotal: salle.deals.length,
    // Toutes les annonces du tour en cours (prix publics, aucune carte) : de quoi deviner la valeur.
    annonces: salle.annonces.map((a) => ({
      table: a.table, joueurId: a.joueurId, nom: a.nom, achat: a.achat, vente: a.vente, max: a.max, deals: a.deals,
      apresNews: a.apresNews,
    })),
    // Uniquement les tours DÉJÀ révélés (resultats n'est rempli qu'au moment de la révélation).
    historique: salle.resultats.map((r) => ({
      tour: r.tour,
      somme: r.somme,
      sommeCartes: r.sommeCartes,
      news: r.news,
      nbJoueurs: r.nbJoueurs,
      cartes: r.cartes.map((c) => ({ id: c.id, nom: c.nom, carte: c.carte, enseigne: c.enseigne })),
      gains: r.gains.map((g) => ({ id: g.id, nom: g.nom, gain: g.gain })),
    })),
  };

  if (joueur) {
    etat.moi = {
      id: joueur.id,
      nom: joueur.nom,
      // SA carte, et seulement la sienne.
      carte: salle.cartes.has(joueur.id) ? salle.cartes.get(joueur.id) : null,
      enseigne: salle.enseignes.has(joueur.id) ? salle.enseignes.get(joueur.id) : null,
      participe: participe(salle, joueur),
      position: joueur.position,
      dealsTour: dealsDuTour(salle, joueur.id),
      regle: joueur.regle,
      chef: joueur.chef,
    };
    etat.mesDeals = salle.deals
      .filter((d) => d.acheteurId === joueur.id || d.vendeurId === joueur.id)
      .map((d) => {
        const achat = d.acheteurId === joueur.id;
        const r = salle.resultats.find((x) => x.tour === d.tour);
        return {
          id: d.id, tour: d.tour, t: d.t, prix: d.prix,
          sens: achat ? 'achat' : 'vente',
          contrepartie: achat ? d.vendeurNom : d.acheteurNom,
          gain: r ? (achat ? r.somme - d.prix : d.prix - r.somme) : null,
        };
      });
    etat.mesGains = salle.resultats.map((r) => {
      const g = r.gains.find((x) => x.id === joueur.id);
      return g ? g.gain : null;
    });
  }

  if (salle.phase === 'fin') {
    etat.final = salle.final;
    if (!joueur || joueur.chef) {
      etat.regles = [...salle.joueurs.values()]
        .filter((j) => j.regle)
        .map((j) => ({ nom: j.nom, regle: j.regle }));
    }
  }
  return etat;
}

const CLES_SENSIBLES = new Set(['carte', 'cartes', 'somme', 'enseigne']);
const CHEMINS_AUTORISES = new Set(['moi.carte', 'moi.enseigne']);

/**
 * Contrôle anti-triche exécuté sur CHAQUE message avant envoi.
 * Renvoie false si le message pourrait dévoiler une information secrète.
 */
function verifierAucuneFuite(salle, joueur, etat) {
  // 1) Les mots « carte », « cartes », « somme » n'apparaissent qu'à deux endroits autorisés :
  //    moi.carte (sa propre carte) et historique.* (tours déjà révélés).
  let ok = true;
  (function parcourir(valeur, chemin) {
    if (!ok || valeur === null || typeof valeur !== 'object') return;
    for (const [cle, v] of Object.entries(valeur)) {
      const p = chemin ? chemin + '.' + cle : cle;
      if (CLES_SENSIBLES.has(cle) && !CHEMINS_AUTORISES.has(p) && !/^historique\.\d+\./.test(p)) {
        ok = false;
        return;
      }
      parcourir(v, p);
    }
  })(etat, '');
  if (!ok) return false;

  // 2) La carte envoyée est bien celle du destinataire. L'animateur n'en reçoit aucune.
  if (joueur) {
    const sienne = salle.cartes.has(joueur.id) ? salle.cartes.get(joueur.id) : null;
    if (!etat.moi || etat.moi.carte !== sienne) return false;
    const couleur = salle.enseignes.has(joueur.id) ? salle.enseignes.get(joueur.id) : null;
    if (etat.moi.enseigne !== couleur) return false;
  } else if ('moi' in etat) {
    return false;
  }

  // 3) L'historique ne contient que des tours révélés : le tour en cours
  //    n'y figure que si la révélation a eu lieu.
  for (const h of etat.historique) {
    if (h.tour > salle.tour) return false;
    if (h.tour === salle.tour && !PHASES_REVELEES.has(salle.phase)) return false;
  }
  return true;
}

function envoyerEtat(salle, socketId, joueur) {
  const etat = etatPour(salle, joueur);
  if (!verifierAucuneFuite(salle, joueur, etat)) {
    console.error(`[ANTI-TRICHE] Envoi bloqué (salle ${salle.code}). Rien n'a été envoyé.`);
    return;
  }
  io.to(socketId).emit('etat', etat);
}

/** Envoie à chaque écran connecté son état personnalisé. */
function diffuser(salle) {
  for (const sid of salle.socketsAnimateur) envoyerEtat(salle, sid, null);
  for (const j of salle.joueurs.values()) {
    for (const sid of j.sockets) envoyerEtat(salle, sid, j);
  }
}

function annoncer(salle, type, texte, extra) {
  const ids = [...salle.socketsAnimateur];
  for (const j of salle.joueurs.values()) ids.push(...j.sockets);
  for (const sid of ids) io.to(sid).emit('annonce', Object.assign({ type, texte }, extra || {}));
}

function envoyerAuJoueur(joueur, evenement, donnees) {
  for (const sid of joueur.sockets) io.to(sid).emit(evenement, donnees);
}

// ------------------------------------------------------------------
// Déroulement d'une partie
// ------------------------------------------------------------------
function distribuer(salle) {
  arreterMinuteurs(salle);
  salle.phase = 'distribution';
  salle.offres.clear();
  salle.cartes.clear();
  salle.enseignes.clear();
  salle.ordre = [];
  salle.parole = 0;
  salle.table = 0;
  salle.tables = CONFIG.TABLES_PAR_TOUR;
  salle.annonces = [];
  salle.etape = null;
  salle.reponses = new Set();
  salle.news = null;
  salle.newsPrevue = null;
  salle.paroles = 0;
  const paquet = nouveauPaquet();
  salle.distribues = [];
  salle.vus = new Set(); // qui a déjà regardé sa carte (écran « Prêts ? »)
  for (const j of joueursActifs(salle)) {
    const c = paquet.pop(); // 1 carte par joueur, sans remise
    salle.cartes.set(j.id, c.v);
    salle.enseignes.set(j.id, c.e);
    salle.distribues.push(j.id);
    j.position = 0; // nouvelle Corbeille = positions remises à zéro
    if (j.robot) salle.vus.add(j.id); // les robots sont prêts tout de suite
  }
}

// ---------- Partie à durée : la clôture « couperet » ----------
// L'heure de fin est connue, mais le couperet tombe à un moment tiré au hasard dans les 3 dernières minutes
// (comme la clôture d'une vraie bourse) : laisser filer le temps ne sert à rien.

/** Ce que tout le monde voit du chrono de la partie (jamais l'heure exacte du couperet). */
function infoChrono(salle) {
  const p = lirePartie(salle.reglages.partie);
  if (p.mode !== 'duree' || !salle.debutPartie) return null;
  const t = Date.now();
  return {
    resteAvantZone: Math.max(0, salle.zoneCloture - t), // ms avant l'entrée dans la zone de clôture
    zone: !salle.cloturee && t >= salle.zoneCloture,
    cloturee: salle.cloturee,
  };
}

function arreterCloture(salle) {
  for (const m of salle.minuteurCloture) clearTimeout(m);
  salle.minuteurCloture = [];
}

function lancerChronoPartie(salle) {
  const p = lirePartie(salle.reglages.partie);
  if (p.mode !== 'duree') return;
  const t = Date.now();
  salle.debutPartie = t;
  salle.zoneCloture = t + p.minutes * 60 * 1000 - CONFIG.ZONE_CLOTURE_MS;
  salle.couperet = salle.zoneCloture + hasard(CONFIG.ZONE_CLOTURE_MS); // SECRET
  arreterCloture(salle);
  salle.minuteurCloture.push(setTimeout(() => {
    if (!salles.has(salle.code) || salle.cloturee || salle.phase === 'fin') return;
    annoncer(salle, 'zone', 'Clôture du marché dans les 3 prochaines minutes !');
    diffuser(salle);
  }, salle.zoneCloture - t));
  salle.minuteurCloture.push(setTimeout(() => tomberCouperet(salle), salle.couperet - t));
}

function terminerPartie(salle) {
  arreterMinuteurs(salle);
  arreterCloture(salle);
  salle.final = calculerFinal(salle);
  salle.phase = 'fin';
}

/** Le couperet tombe : plus aucun deal, la Corbeille du tour en cours règle tous les contrats. */
function tomberCouperet(salle) {
  if (!salles.has(salle.code) || salle.cloturee || salle.phase === 'fin' || salle.phase === 'attente') return;
  salle.cloturee = true;
  arreterCloture(salle);
  const dealsCeTour = salle.deals.some((d) => d.tour === salle.tour);
  annoncer(salle, 'couperet', 'Clôture du marché ! Plus aucun deal.');
  if (salle.phase === 'trading' || salle.phase === 'stop' || salle.phase === 'distribution') {
    arreterMinuteurs(salle);
    salle.offres.clear();
    salle.etape = null;
    if (dealsCeTour) reveler(salle); // le tour compte : on révèle la Corbeille
    else terminerPartie(salle); // aucun deal dans ce tour : il ne compte pas, on passe au débrief
  }
  diffuser(salle);
}

// ---------- Tour de parole ----------
// Un tour (une carte par joueur) se joue en 3 TOURS DE TABLE, toujours dans le même ordre (tiré au hasard
// au début du tour). À chaque tour de table, chaque joueur annonce une fois « J'achète à X – Je vends à Y »
// et choisit combien de contrats il offre. Les autres prennent autant de contrats qu'ils veulent
// (chaque « Deal ! » = 1 contrat), puis « J'ai fini » (ou « Passe »).
// Si personne ne prend, la parole passe au suivant : on ajustera son prix au tour de table d'après.
// Une news (extension « Flash info ») peut tomber entre deux annonces : ce tour passe alors à 4 tours de table.
// Après le dernier tour de table : « Stop ! ».

function orateur(salle) {
  if (salle.phase !== 'trading' || salle.etape === 'news') return null;
  return salle.joueurs.get(salle.ordre[salle.parole]) || null;
}

/** Ce que tout le monde voit de l'ordre de parole (aucune carte ici). */
function infoParole(salle) {
  if (salle.phase !== 'trading') return null;
  const o = orateur(salle);
  return {
    id: o ? o.id : null,
    nom: o ? o.nom : '',
    index: salle.parole,
    total: salle.ordre.length,
    table: salle.table,
    tables: salle.tables,
    etape: salle.etape,
    ordre: salle.ordre.map((id) => ({ id, nom: (salle.joueurs.get(id) || {}).nom || '?' })),
    repondus: [...salle.reponses],
    dealsRecus: salle.dealsAnnonce || 0,
    dealsMax: salle.dealsMax || 1,
    // Temps restant (ms) : chaque écran recalcule l'heure de fin avec sa propre horloge.
    reste: salle.finEtape ? Math.max(0, salle.finEtape - Date.now()) : null,
    duree: salle.finEtape ? salle.dureeEtape : null,
  };
}

/** Un joueur peut-il encore jouer ce tour-ci ? (pas exclu, et des contrats en réserve) */
function peutJouer(salle, id) {
  const j = salle.joueurs.get(id);
  return !!j && !j.exclu && dealsRestants(salle, id) > 0;
}

/** Joueurs qui peuvent répondre à l'annonce en cours (tous sauf l'annonceur et ceux qui n'ont plus de contrats). */
function repondants(salle) {
  const o = orateur(salle);
  return salle.distribues.filter((id) => (!o || id !== o.id) && peutJouer(salle, id));
}

function armerMinuteurDe(salle, ms, rappel) {
  if (salle.minuteurEtape) clearTimeout(salle.minuteurEtape);
  salle.dureeEtape = ms;
  salle.finEtape = Date.now() + ms;
  salle.minuteurEtape = setTimeout(() => {
    salle.minuteurEtape = null;
    if (salle.phase !== 'trading') return;
    rappel();
    if (salles.has(salle.code)) diffuser(salle);
  }, ms);
}

/** Minuteur de l'étape : 2 × délai pour annoncer, 1 × délai pour répondre. */
function armerMinuteur(salle) {
  if (salle.phase !== 'trading') return;
  const ms = (salle.etape === 'annonce' ? 2 : 1) * salle.reglages.delai * 1000;
  // Temps écoulé : l'annonceur muet perd la parole ; ceux qui n'ont pas fini de répondre passent.
  armerMinuteurDe(salle, ms, () => passerLaParole(salle));
}

/** Donne la parole à l'orateur courant. */
function ouvrirAnnonce(salle) {
  salle.etape = 'annonce';
  salle.offres.clear();
  salle.reponses = new Set();
  salle.dealsAnnonce = 0;
  salle.dealsMax = 1;
  armerMinuteur(salle);
  const o = orateur(salle);
  if (o) {
    envoyerAuJoueur(o, 'atoi', {
      table: salle.table,
      tables: salle.tables,
      texte: `C’est à toi d’annoncer tes prix ! (tour de table ${salle.table}/${salle.tables})`,
    });
  }
}

/** Cherche le prochain joueur qui peut parler, en passant au tour de table suivant si besoin (même ordre). */
function trouverOrateur(salle) {
  for (;;) {
    while (salle.parole < salle.ordre.length && !peutJouer(salle, salle.ordre[salle.parole])) salle.parole += 1;
    if (salle.parole < salle.ordre.length) return true;
    if (salle.table >= salle.tables || !salle.ordre.some((id) => peutJouer(salle, id))) return false;
    salle.table += 1;
    salle.parole = 0;
    annoncer(salle, 'table', `Tour de table ${salle.table}/${salle.tables} : ajuste tes prix !`,
      { table: salle.table, tables: salle.tables });
  }
}

/** Tire au sort, pour ce tour, la news éventuelle et le moment où elle tombera (secret). */
function preparerNews(salle) {
  salle.newsPrevue = null;
  if (salle.newsForcee) { // test automatique uniquement
    salle.newsPrevue = salle.newsForcee;
    salle.newsForcee = null;
    return;
  }
  const mode = CONFIG.NEWS[salle.reglages.news];
  if (!mode || !mode.p) return;
  if (crypto.randomInt(1000000) >= mode.p * 1000000) return;
  const rares = crypto.randomInt(1000000) < mode.rares * 1000000;
  const choix = NEWS_CATALOGUE.filter((n) => n.rare === rares);
  const def = choix[hasard(choix.length)];
  // Elle tombe après une prise de parole tirée au hasard parmi celles des 3 tours de table.
  const apres = 1 + hasard(Math.max(1, CONFIG.TABLES_PAR_TOUR * salle.ordre.length));
  salle.newsPrevue = { apres, def };
}

/** Une news tombe : tout le monde la lit (pause), et le tour passe à 4 tours de table. */
function tomberNews(salle) {
  const { def } = salle.newsPrevue;
  salle.newsPrevue = null;
  const n = salle.distribues.length;
  // ± X : de 10 % à 25 % de la valeur moyenne attendue (nombre de joueurs × 5,5).
  const x = (def.type === 'plus' || def.type === 'moins')
    ? Math.max(1, Math.round((0.10 + hasard(16) / 100) * n * 5.5)) : null;
  salle.news = {
    id: def.id, perso: def.perso, type: def.type, rare: def.rare, x,
    titre: def.titre, effet: EFFETS_NEWS[def.type](x), table: salle.table,
  };
  salle.tables = CONFIG.TABLES_AVEC_NEWS;
  salle.etape = 'news';
  salle.offres.clear();
  annoncer(salle, 'news', def.titre, { news: { ...salle.news } });
  armerMinuteurDe(salle, CONFIG.PAUSE_NEWS_MS, () => continuerParole(salle));
}

function lancerTrading(salle) {
  salle.phase = 'trading';
  salle.ordre = melanger(salle.distribues.filter((id) => !(salle.joueurs.get(id) || {}).exclu));
  salle.table = 1;
  salle.tables = CONFIG.TABLES_PAR_TOUR;
  salle.parole = 0;
  salle.paroles = 0;
  salle.annonces = [];
  salle.news = null;
  preparerNews(salle);
  if (!trouverOrateur(salle)) { finirTrading(salle); return; }
  ouvrirAnnonce(salle);
  if (salle.distribues.some((id) => (salle.joueurs.get(id) || {}).robot)) {
    salle.minuteurRobots = setInterval(() => tourDesRobots(salle), 700);
  }
}

function continuerParole(salle) {
  if (salle.phase !== 'trading') return;
  if (!trouverOrateur(salle)) {
    finirTrading(salle);
    return;
  }
  ouvrirAnnonce(salle);
}

/** Fin d'une prise de parole : la news tombe si c'est le moment, sinon la parole passe au suivant. */
function passerLaParole(salle) {
  if (salle.phase !== 'trading') return;
  if (salle.etape === 'news') { // l'animateur abrège la pause de lecture
    continuerParole(salle);
    return;
  }
  salle.offres.clear();
  salle.reponses = new Set();
  salle.dealsAnnonce = 0;
  salle.paroles += 1;
  salle.parole += 1;
  if (salle.newsPrevue && salle.paroles >= salle.newsPrevue.apres && salle.ordre.some((id) => peutJouer(salle, id))) {
    tomberNews(salle);
    return;
  }
  continuerParole(salle);
}

/** Après chaque réponse : si tout le monde a fini ou si l'annonce est remplie, la parole passe. */
function verifierFinAnnonce(salle) {
  if (salle.phase !== 'trading' || salle.etape !== 'reponses') return;
  const reste = repondants(salle).filter((id) => !salle.reponses.has(id));
  if (reste.length === 0 || salle.offres.size === 0) passerLaParole(salle);
}

/** L'annonceur passe son tour (pour ce tour de table) : la parole passe au suivant. */
function renoncer(salle, joueur) {
  if (salle.phase !== 'trading' || salle.etape !== 'annonce') return erreur('Il n’y a rien à passer maintenant.');
  const o = orateur(salle);
  if (!o || o.id !== joueur.id) return erreur('Ce n’est pas ton tour.');
  passerLaParole(salle);
  return OK;
}

function finirTrading(salle) {
  if (salle.phase !== 'trading') return;
  arreterMinuteurs(salle);
  salle.phase = 'stop';
  salle.etape = null;
  salle.offres.clear();
  annoncer(salle, 'stop', 'Stop ! Les tours de table sont terminés.');
  diffuser(salle);
}

function reveler(salle) {
  const cartes = salle.distribues.map((id) => salle.cartes.get(id));
  const sommeCartes = cartes.reduce((s, v) => s + v, 0);
  const somme = valeurCorbeille(cartes, salle.news); // valeur finale, après la news éventuelle
  const gains = new Map(salle.distribues.map((id) => [id, 0]));
  for (const d of salle.deals) {
    if (d.tour !== salle.tour) continue;
    gains.set(d.acheteurId, (gains.get(d.acheteurId) || 0) + (somme - d.prix)); // achat : Corbeille − P
    gains.set(d.vendeurId, (gains.get(d.vendeurId) || 0) + (d.prix - somme)); // vente : P − Corbeille
  }
  const nom = (id) => (salle.joueurs.get(id) || {}).nom || '?';
  salle.resultats.push({
    tour: salle.tour,
    somme,
    sommeCartes,
    news: salle.news ? { ...salle.news } : null,
    nbJoueurs: salle.distribues.length,
    cartes: salle.distribues.map((id) => ({ id, nom: nom(id), carte: salle.cartes.get(id), enseigne: salle.enseignes.get(id) })),
    gains: salle.distribues.map((id) => ({ id, nom: nom(id), gain: gains.get(id) })),
  });
  salle.phase = 'revelation';
}

function calculerFinal(salle) {
  const lignes = [];
  for (const j of salle.joueurs.values()) {
    const gainsParTour = salle.resultats.map((r) => {
      const g = r.gains.find((x) => x.id === j.id);
      return g ? g.gain : null;
    });
    const joues = gainsParTour.filter((g) => g !== null);
    if (joues.length === 0) continue;
    const toursRevel = new Set(salle.resultats.map((r) => r.tour));
    lignes.push({
      id: j.id,
      nom: j.nom,
      avatar: j.avatar,
      robot: j.robot,
      exclu: j.exclu,
      gainsParTour,
      total: joues.reduce((s, g) => s + g, 0),
      pireTour: Math.min(...joues),
      nbDeals: salle.deals.filter((d) => toursRevel.has(d.tour) && (d.acheteurId === j.id || d.vendeurId === j.id)).length,
      limite: j.limiteAtteinte,
    });
  }
  lignes.sort((a, b) => b.total - a.total || a.nom.localeCompare(b.nom, 'fr'));
  let rang = 0;
  lignes.forEach((l, i) => {
    if (i === 0 || l.total !== lignes[i - 1].total) rang = i + 1;
    l.rang = rang;
  });

  function meilleurs(cle) {
    if (lignes.length === 0) return { noms: [], valeur: null };
    const max = Math.max(...lignes.map((l) => l[cle]));
    return { noms: lignes.filter((l) => l[cle] === max).map((l) => l.nom), valeur: max };
  }
  const teneur = meilleurs('nbDeals');
  if (teneur.valeur === 0) teneur.noms = [];

  return {
    toursJoues: salle.resultats.length,
    sommes: salle.resultats.map((r) => r.somme),
    news: salle.resultats.filter((r) => r.news).map((r) => ({ tour: r.tour, titre: r.news.titre, effet: r.news.effet })),
    contrats: salle.reglages.contrats,
    cloturee: salle.cloturee,
    classement: lignes,
    prix: {
      trader: meilleurs('total'), // meilleur total
      risque: meilleurs('pireTour'), // pire tour le moins mauvais
      teneur, // plus grand nombre de deals
    },
  };
}

/** Annoncer ses prix : seulement le joueur qui a la parole, une fois par tour de table. */
function publierOffre(salle, joueur, achatBrut, venteBrut, maxBrut) {
  if (salle.phase !== 'trading') return erreur('Le marché est fermé.');
  if (joueur.exclu || !participe(salle, joueur)) return erreur('Tu ne participes pas à ce tour.');
  if (salle.etape === 'news') return erreur('Une news vient de tomber : attends la reprise.');
  const o = orateur(salle);
  if (!o || o.id !== joueur.id) return erreur(`Ce n’est pas ton tour : c’est à ${o ? o.nom : '?'} d’annoncer.`);
  if (salle.etape !== 'annonce') return erreur('Tu as déjà annoncé tes prix.');
  const restants = dealsRestants(salle, joueur.id);
  if (restants <= 0) return erreur(`Tu as utilisé tes ${salle.reglages.contrats} contrats ce tour-ci : passe ton tour.`);
  const vide = (v) => v === null || v === undefined || v === '';
  if (vide(achatBrut)) return erreur("Indique ton prix d'achat.");
  if (vide(venteBrut)) return erreur('Indique ton prix de vente.');
  const achat = prixValide(achatBrut);
  if (achat === null) return erreur(`Prix d'achat invalide : un nombre entier de 1 à ${CONFIG.PRIX_MAX}.`);
  const vente = prixValide(venteBrut);
  if (vente === null) return erreur(`Prix de vente invalide : un nombre entier de 1 à ${CONFIG.PRIX_MAX}.`);
  if (achat >= vente) return erreur("Ton prix d'achat doit être plus bas que ton prix de vente.");
  // Contrats offerts : 1 par défaut, jusqu'à ce qu'il lui reste (c'est lui qui gère son effet de levier).
  let max = 1;
  if (!vide(maxBrut)) {
    max = Number(maxBrut);
    if (!Number.isInteger(max) || max < 1) return erreur('Nombre de contrats offerts : au moins 1.');
    if (max > restants) {
      return erreur(`Il ne te reste que ${restants} contrat${restants > 1 ? 's' : ''} ce tour-ci (limite ${salle.reglages.contrats}).`);
    }
  }

  salle.offres.clear();
  const ajouter = (cote, prix) => {
    const id = 'o' + (++salle.compteurOffres);
    salle.offres.set(id, { id, joueurId: joueur.id, cote, prix, t: Date.now() });
  };
  ajouter('achat', achat);
  ajouter('vente', vente);
  salle.etape = 'reponses';
  salle.reponses = new Set();
  salle.dealsAnnonce = 0;
  salle.dealsMax = max;
  salle.annonces.push({ table: salle.table, joueurId: joueur.id, nom: joueur.nom, achat, vente, max, deals: 0, apresNews: !!salle.news });
  armerMinuteur(salle);
  verifierFinAnnonce(salle); // personne ne peut répondre (tous à leur limite) : la parole passe
  return OK;
}

function annulerOffre() {
  return erreur('Une annonce ne peut pas être retirée : les autres joueurs y répondent.');
}

/** « Passe » / « J'ai fini » : le joueur ne prend plus rien sur l'annonce en cours. */
function passer(salle, joueur) {
  if (salle.phase !== 'trading' || salle.etape !== 'reponses') return erreur('Il n’y a pas d’annonce en cours.');
  if (joueur.exclu || !participe(salle, joueur)) return erreur('Tu ne participes pas à ce tour.');
  const o = orateur(salle);
  if (o && o.id === joueur.id) return erreur('C’est ton annonce : attends les réponses des autres.');
  if (salle.reponses.has(joueur.id)) return erreur('Tu as déjà fini de répondre à cette annonce.');
  salle.reponses.add(joueur.id);
  verifierFinAnnonce(salle);
  return OK;
}

/**
 * Accepter une offre = « Deal ! » = 1 contrat, pour celui qui répond comme pour l'annonceur.
 * On peut appuyer plusieurs fois (plusieurs contrats au même prix), tant qu'il reste des contrats
 * sur l'annonce et dans sa propre limite. Node.js traite les messages un par un :
 * l'annonce ne peut jamais recevoir plus de contrats que ce qu'elle offre.
 */
function executerDeal(salle, accepteur, offreId) {
  if (salle.phase !== 'trading' || salle.etape !== 'reponses') return erreur('Il n’y a pas d’annonce à accepter.');
  if (accepteur.exclu || !participe(salle, accepteur)) return erreur('Tu ne participes pas à ce tour.');
  if (salle.reponses.has(accepteur.id)) return erreur('Tu as déjà fini de répondre à cette annonce.');
  const offre = salle.offres.get(offreId);
  const maxAnnonce = salle.dealsMax || 1;
  if (!offre || (salle.dealsAnnonce || 0) >= maxAnnonce) {
    return erreur(`Trop tard : les ${maxAnnonce} contrat${maxAnnonce > 1 ? 's' : ''} de cette annonce sont pris.`);
  }
  if (offre.joueurId === accepteur.id) return erreur('Tu ne peux pas accepter ta propre offre.');
  const auteur = salle.joueurs.get(offre.joueurId);
  if (!auteur || auteur.exclu) {
    salle.offres.delete(offreId);
    return erreur('Cette offre n’est plus disponible.');
  }
  const lim = salle.reglages.contrats;
  if (dealsRestants(salle, accepteur.id) <= 0) return erreur(`Limite atteinte : tu as utilisé tes ${lim} contrats ce tour-ci.`);
  if (dealsRestants(salle, auteur.id) <= 0) return erreur(`Deal impossible : ${auteur.nom} a utilisé ses ${lim} contrats.`);

  const acheteur = offre.cote === 'achat' ? auteur : accepteur;
  const vendeur = offre.cote === 'achat' ? accepteur : auteur;
  salle.dealsAnnonce = (salle.dealsAnnonce || 0) + 1;
  const complete = salle.dealsAnnonce >= maxAnnonce;
  if (complete) salle.offres.clear(); // tous les contrats offerts sont pris : l'annonce est remplie
  acheteur.position += 1; // position = achats − ventes (pour information)
  vendeur.position -= 1;
  const deal = {
    id: salle.deals.length + 1,
    tour: salle.tour,
    prix: offre.prix,
    t: Date.now(),
    acheteurId: acheteur.id,
    vendeurId: vendeur.id,
    acheteurNom: acheteur.nom,
    vendeurNom: vendeur.nom,
  };
  salle.deals.push(deal);
  for (const j of [acheteur, vendeur]) if (dealsRestants(salle, j.id) <= 0) j.limiteAtteinte = true;
  const derniere = salle.annonces[salle.annonces.length - 1];
  if (derniere && derniere.joueurId === auteur.id) derniere.deals += 1;

  const compte = (j) => `Contrats : ${dealsDuTour(salle, j.id)}/${lim}`;
  envoyerAuJoueur(acheteur, 'mondeal', {
    sens: 'achat', prix: deal.prix, avec: vendeur.nom,
    texte: `Deal ! Tu as acheté à ${deal.prix} à ${vendeur.nom}. ${compte(acheteur)}`,
  });
  envoyerAuJoueur(vendeur, 'mondeal', {
    sens: 'vente', prix: deal.prix, avec: acheteur.nom,
    texte: `Deal ! Tu as vendu à ${deal.prix} à ${acheteur.nom}. ${compte(vendeur)}`,
  });
  if (complete) {
    // Annonce remplie : pluie de billets chez tout le monde.
    annoncer(salle, 'complete', `${auteur.nom} a rempli son annonce : ${maxAnnonce} contrat${maxAnnonce > 1 ? 's' : ''} sur ${maxAnnonce} !`,
      { auteurId: auteur.id, n: maxAnnonce });
  }
  verifierFinAnnonce(salle);
  return { ok: true, deal: { id: deal.id, prix: deal.prix } };
}

// ------------------------------------------------------------------
// Robots (mode test ?demo=1)
// ------------------------------------------------------------------
function ajouterRobot(salle) {
  const libres = NOMS_ROBOTS.filter((n) => !nomExiste(salle, n));
  if (libres.length === 0) return null;
  // Un personnage pas encore pris, si possible.
  const pris = new Set([...salle.joueurs.values()].map((j) => j.avatar));
  const persos = [...Array(CONFIG.NB_AVATARS).keys()].filter((a) => !pris.has(a));
  const avatar = persos.length ? persos[hasard(persos.length)] : hasard(CONFIG.NB_AVATARS);
  return creerJoueur(salle, libres[Math.floor(Math.random() * libres.length)], true, false, avatar);
}

/** Valeur moyenne d'une carte inconnue après la news (1 à 10, 4 exemplaires de chaque). */
function moyenneCarte(type) {
  let t = 0;
  for (let v = 1; v <= 10; v++) t += valeurApresNews(type, v);
  return t / 10;
}

/**
 * Estimation d'un robot : sa carte + la moyenne des autres, corrigée par le milieu des prix annoncés
 * par les autres (depuis la news s'il y en a une), puis l'effet de la news.
 */
function estimationRobot(salle, id) {
  const n = salle.distribues.length;
  const news = salle.news;
  const carte = salle.cartes.get(id);
  const parCarte = news && !['plus', 'moins', 'x2', 'd2'].includes(news.type);
  let base = parCarte ? valeurApresNews(news.type, carte) + (n - 1) * moyenneCarte(news.type) : carte + (n - 1) * 5.5;
  if (news && !parCarte) {
    base = news.type === 'plus' ? base + news.x : news.type === 'moins' ? Math.max(0, base - news.x)
      : news.type === 'x2' ? base * 2 : base / 2;
  }
  // Annonces des autres (seulement celles faites après la news : les précédentes ne la connaissaient pas)
  const depuis = news ? salle.annonces.findIndex((a) => a.apresNews) : 0;
  const recentes = (depuis < 0 ? [] : salle.annonces.slice(depuis)).filter((a) => a.joueurId !== id);
  const dernieres = new Map();
  for (const a of recentes) dernieres.set(a.joueurId, (a.achat + a.vente) / 2);
  if (!dernieres.size) return base;
  const moy = [...dernieres.values()].reduce((x, y) => x + y, 0) / dernieres.size;
  const w = Math.min(0.6, dernieres.size / (2 * n));
  return base * (1 - w) + moy * w;
}

/** Les robots suivent les mêmes règles : ils annoncent quand c'est leur tour, puis prennent des contrats ou passent. */
function tourDesRobots(salle) {
  if (salle.phase !== 'trading' || salle.etape === 'news') return;
  const borne = (v) => Math.min(CONFIG.PRIX_MAX, Math.max(CONFIG.PRIX_MIN, Math.round(v)));
  let changement = false;
  const o = orateur(salle);

  if (salle.etape === 'annonce' && o && o.robot && !o.exclu) {
    if (Math.random() < 0.6) {
      const est = estimationRobot(salle, o.id) + (Math.random() * 6 - 3);
      const ecart = 2 + Math.floor(Math.random() * 4);
      const achat = borne(est - ecart);
      const vente = Math.max(achat + 1, borne(est + ecart));
      const reste = dealsRestants(salle, o.id);
      const max = Math.max(1, Math.min(reste, 1 + Math.floor(Math.random() * 3)));
      if (publierOffre(salle, o, achat, vente, max).ok) changement = true;
      else if (renoncer(salle, o).ok) changement = true; // ne reste jamais bloqué
    }
  } else if (salle.etape === 'reponses') {
    for (const id of repondants(salle)) {
      if (salle.phase !== 'trading' || salle.etape !== 'reponses' || salle.reponses.has(id)) continue;
      const bot = salle.joueurs.get(id);
      if (!bot || !bot.robot || Math.random() > 0.6) continue;
      const est = estimationRobot(salle, id) + (Math.random() * 8 - 4);
      const offres = [...salle.offres.values()];
      const vente = offres.find((x) => x.cote === 'vente' && x.prix < est - 1);
      const achat = offres.find((x) => x.cote === 'achat' && x.prix > est + 1);
      const choix = vente || achat;
      if (choix) {
        // Plus l'écart est grand, plus il prend de contrats (un par « Deal ! »), puis « J'ai fini ».
        const ecart = choix.cote === 'vente' ? est - choix.prix : choix.prix - est;
        const n = 1 + Math.floor(ecart / 4);
        for (let k = 0; k < n; k++) {
          if (!salle.offres.has(choix.id) || !executerDeal(salle, bot, choix.id).ok) break;
          changement = true;
        }
      }
      if (salle.phase === 'trading' && salle.etape === 'reponses' && passer(salle, bot).ok) changement = true;
    }
  }
  if (changement) diffuser(salle);
}
// ------------------------------------------------------------------
// Adresse publique (pour le lien et le QR code)
// ------------------------------------------------------------------
function ipLocale() {
  const candidates = [];
  for (const liste of Object.values(os.networkInterfaces())) {
    for (const a of liste || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) candidates.push(a.address);
    }
  }
  const prefere = candidates.find((ip) => /^192\.168\./.test(ip)) ||
    candidates.find((ip) => /^10\./.test(ip)) ||
    candidates.find((ip) => /^172\.(1[6-9]|2\d|3[01])\./.test(ip));
  return prefere || candidates[0] || null;
}

function urlPublique(req) {
  if (process.env.URL_PUBLIQUE) return process.env.URL_PUBLIQUE.replace(/\/+$/, '');
  const hote = req.hostname;
  if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(hote)) {
    // En local, « localhost » ne marche pas sur un téléphone : on donne l'adresse Wi-Fi de l'ordinateur.
    const ip = ipLocale();
    if (ip) return `http://${ip}:${req.socket.localPort}`;
  }
  return `${req.protocol}://${req.get('host')}`;
}

// ------------------------------------------------------------------
// Serveur HTTP + Socket.IO
// ------------------------------------------------------------------
function creerApplication() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render, Railway, Nginx : on est derrière un proxy HTTPS

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
        "script-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    next();
  });

  app.use(express.static(path.join(__dirname, 'public')));

  app.get('/api/lien', async (req, res) => {
    const code = normaliserCode(req.query.salle);
    if (!code) return res.status(400).json({ erreur: 'Code invalide' });
    const url = `${urlPublique(req)}/?salle=${code}`;
    try {
      const svg = await QRCode.toString(url, {
        type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' },
      });
      res.json({ url, svg });
    } catch (e) {
      res.status(500).json({ erreur: 'QR code indisponible' });
    }
  });

  app.get('/sante', (req, res) => res.json({ ok: true, salles: salles.size }));
  return app;
}

function brancherSocket(socket) {
  socket.data = { code: null, role: null, joueurId: null };

  // Petite limite anti-spam : seau de jetons par connexion.
  let reserve = CONFIG.EVENEMENTS_PAR_SECONDE;
  let derniereRecharge = Date.now();

  function ecouter(nom, gestionnaire) {
    socket.on(nom, (donnees, ack) => {
      const repondre = typeof ack === 'function' ? ack : () => {};
      const maintenant = Date.now();
      reserve = Math.min(CONFIG.EVENEMENTS_PAR_SECONDE,
        reserve + ((maintenant - derniereRecharge) / 1000) * CONFIG.EVENEMENTS_PAR_SECONDE);
      derniereRecharge = maintenant;
      if (reserve < 1) return repondre(erreur('Doucement ! Trop d’actions en même temps.'));
      reserve -= 1;
      try {
        const resultat = gestionnaire(donnees && typeof donnees === 'object' ? donnees : {});
        repondre(resultat || OK);
      } catch (e) {
        console.error(`Erreur sur « ${nom} » :`, e);
        repondre(erreur('Erreur interne du serveur.'));
      }
    });
  }

  function salleCourante() { return socket.data.code ? salles.get(socket.data.code) : null; }

  function detacher() {
    const salle = salleCourante();
    if (salle) {
      salle.socketsAnimateur.delete(socket.id);
      const j = salle.joueurs.get(socket.data.joueurId);
      if (j) j.sockets.delete(socket.id);
      majPresence(salle);
    }
    socket.data = { code: null, role: null, joueurId: null };
    return salle;
  }

  function attacherAnimateur(salle) {
    const ancienne = detacher();
    if (ancienne && ancienne !== salle) diffuser(ancienne);
    socket.data = { code: salle.code, role: 'animateur', joueurId: null };
    salle.socketsAnimateur.add(socket.id);
    majPresence(salle);
  }

  function attacherJoueur(salle, joueur) {
    const ancienne = detacher();
    if (ancienne && ancienne !== salle) diffuser(ancienne);
    socket.data = { code: salle.code, role: 'joueur', joueurId: joueur.id };
    joueur.sockets.add(socket.id);
    majPresence(salle);
  }

  /** Renvoie la salle si cette connexion est bien celle de l'animateur (ou du joueur qui a créé la salle). */
  function commeAnimateur() {
    const salle = salleCourante();
    if (!salle) return null;
    if (socket.data.role === 'animateur') return salle;
    const j = socket.data.role === 'joueur' && salle.joueurs.get(socket.data.joueurId);
    return j && j.chef && !j.exclu ? salle : null;
  }

  /** Ferme la salle (avant ou pendant la partie) : les joueurs sont renvoyés à l'accueil. */
  function fermerSalle(salle) {
    for (const j of salle.joueurs.values()) {
      for (const sid of j.sockets) {
        if (sid !== socket.id) io.to(sid).emit('exclu', { texte: 'L’animateur a fermé la salle.' });
        const s = io.sockets.sockets.get(sid);
        if (s) s.data = { code: null, role: null, joueurId: null };
      }
    }
    for (const sid of salle.socketsAnimateur) {
      const s = io.sockets.sockets.get(sid);
      if (s) s.data = { code: null, role: null, joueurId: null };
    }
    supprimerSalle(salle);
  }

  /** Renvoie { salle, joueur } si cette connexion est bien celle d'un joueur non exclu. */
  function commeJoueur() {
    const salle = salleCourante();
    if (!salle || socket.data.role !== 'joueur') return null;
    const joueur = salle.joueurs.get(socket.data.joueurId);
    if (!joueur || joueur.exclu) return null;
    return { salle, joueur };
  }

  // ---------- Entrée dans une salle ----------
  ecouter('creer', (d) => {
    if (salles.size >= CONFIG.MAX_SALLES) return erreur('Trop de salles ouvertes, réessaie plus tard.');
    const salle = creerSalle(d.demo === true);
    // Réglages par défaut choisis dans « Paramètres » (ignorés s'ils sont invalides).
    if (CONFIG.PARTIES.includes(d.partie)) salle.reglages.partie = d.partie;
    if (CONFIG.NEWS[d.news] && Object.prototype.hasOwnProperty.call(CONFIG.NEWS, d.news)) salle.reglages.news = d.news;
    if (d.joue === true) {
      // Le créateur joue aussi : il a une carte comme les autres, plus les commandes de la partie.
      const nom = nettoyerTexte(typeof d.nom === 'string' ? d.nom : '');
      if (longueur(nom) < 1 || longueur(nom) > CONFIG.NOM_MAX) {
        supprimerSalle(salle);
        return erreur(longueur(nom) < 1 ? 'Choisis un pseudo (lettres et chiffres).' : `Pseudo trop long : ${CONFIG.NOM_MAX} caractères maximum.`);
      }
      const joueur = creerJoueur(salle, nom, false, true, Number(d.avatar));
      attacherJoueur(salle, joueur);
      diffuser(salle);
      return { ok: true, role: 'joueur', code: salle.code, jeton: joueur.jeton, id: joueur.id, nom: joueur.nom };
    }
    attacherAnimateur(salle);
    diffuser(salle);
    return { ok: true, code: salle.code, jeton: salle.jetonAnimateur };
  });

  ecouter('rejoindre', (d) => {
    const code = normaliserCode(d.code);
    const salle = code && salles.get(code);
    if (!salle) return erreur('Aucune salle avec ce code. Vérifie les 5 caractères.');
    if (salle.phase !== 'attente') return erreur('La partie a déjà commencé dans cette salle.');
    if (joueursActifs(salle).length >= CONFIG.MAX_JOUEURS) return erreur(`La salle est pleine (${CONFIG.MAX_JOUEURS} joueurs maximum).`);
    const brut = typeof d.nom === 'string' ? d.nom : '';
    const nom = nettoyerTexte(brut);
    if (longueur(nom) < 1) return erreur('Choisis un pseudo (lettres et chiffres).');
    if (longueur(nom) > CONFIG.NOM_MAX) return erreur(`Pseudo trop long : ${CONFIG.NOM_MAX} caractères maximum.`);
    if (nomExiste(salle, nom)) return erreur('Ce pseudo est déjà pris dans la salle, choisis-en un autre.');
    const joueur = creerJoueur(salle, nom, false, false, Number(d.avatar));
    attacherJoueur(salle, joueur);
    diffuser(salle);
    return { ok: true, code: salle.code, jeton: joueur.jeton, id: joueur.id, nom: joueur.nom };
  });

  // Reconnexion après un rechargement de page ou une coupure réseau.
  ecouter('reprendre', (d) => {
    const code = normaliserCode(d.code);
    const salle = code && salles.get(code);
    if (!salle) return erreur('Cette salle n’existe plus.');
    if (typeof d.jeton !== 'string') return erreur('Identifiant manquant.');
    if (d.role === 'animateur') {
      if (!memesJetons(d.jeton, salle.jetonAnimateur)) return erreur('Tu n’es pas l’animateur de cette salle.');
      attacherAnimateur(salle);
      diffuser(salle);
      return { ok: true, role: 'animateur', code };
    }
    const id = salle.parJeton.get(d.jeton);
    const joueur = id && salle.joueurs.get(id);
    if (!joueur || joueur.exclu) return erreur('Tu ne fais plus partie de cette salle.');
    attacherJoueur(salle, joueur);
    diffuser(salle);
    return { ok: true, role: 'joueur', code, id: joueur.id, nom: joueur.nom };
  });

  ecouter('quitter', () => {
    const salle = salleCourante();
    // L'animateur (ou le créateur qui joue) quitte avant la fin : la salle est fermée pour tout le monde,
    // sinon la partie resterait bloquée sans personne pour la mener.
    if (salle && salle.phase !== 'fin' && commeAnimateur()) {
      fermerSalle(salle);
      return OK;
    }
    if (salle && socket.data.role === 'joueur' && salle.phase === 'attente') {
      const joueur = salle.joueurs.get(socket.data.joueurId);
      if (joueur) {
        salle.joueurs.delete(joueur.id);
        salle.parJeton.delete(joueur.jeton);
      }
    }
    detacher();
    if (salle) diffuser(salle);
    return OK;
  });

  // ---------- Actions de l'animateur ----------
  ecouter('reglages', (d) => {
    const salle = commeAnimateur();
    if (!salle) return erreur('Action réservée à l’animateur.');
    if (salle.phase !== 'attente') return erreur('Les réglages se font avant le début de la partie.');
    const r = salle.reglages;
    const partie = d.partie === undefined ? r.partie : d.partie;
    if (!CONFIG.PARTIES.includes(partie)) return erreur('Durée de la partie : 3, 5 ou 10 tours, ou 15 min, 30 min ou 1 h.');
    const delai = d.delai === undefined ? r.delai : Number(d.delai);
    if (!CONFIG.DELAIS.includes(delai)) return erreur(`Temps de réponse : ${CONFIG.DELAIS.join(', ')} secondes.`);
    const contrats = d.contrats === undefined ? r.contrats : Number(d.contrats);
    if (!CONFIG.CONTRATS.includes(contrats)) return erreur(`Contrats par joueur : ${CONFIG.CONTRATS.join(', ')}.`);
    const news = d.news === undefined ? r.news : d.news;
    if (typeof news !== 'string' || !Object.prototype.hasOwnProperty.call(CONFIG.NEWS, news)) return erreur('Flash info : calme, agité ou tempête.');
    salle.reglages = { partie, delai, contrats, news };
    diffuser(salle);
    return OK;
  });

  ecouter('demarrer', () => {
    const salle = commeAnimateur();
    if (!salle) return erreur('Action réservée à l’animateur.');
    if (salle.phase !== 'attente') return erreur('La partie a déjà commencé.');
    const n = joueursActifs(salle).length;
    if (n < CONFIG.MIN_JOUEURS) return erreur(`Il faut au moins ${CONFIG.MIN_JOUEURS} joueurs (il y en a ${n}).`);
    salle.tour = 1;
    distribuer(salle);
    lancerChronoPartie(salle);
    diffuser(salle);
    return OK;
  });

  ecouter('lancerTour', () => {
    const salle = commeAnimateur();
    if (!salle) return erreur('Action réservée à l’animateur.');
    if (salle.phase !== 'distribution') return erreur('Le tour ne peut pas être lancé maintenant.');
    lancerTrading(salle);
    diffuser(salle);
    return OK;
  });

  ecouter('arreter', () => {
    const salle = commeAnimateur();
    if (!salle) return erreur('Action réservée à l’animateur.');
    if (salle.phase !== 'trading') return erreur('Le marché n’est pas ouvert.');
    finirTrading(salle);
    return OK;
  });

  // Passer au joueur suivant (si quelqu'un tarde à annoncer ou à répondre).
  ecouter('suivant', () => {
    const salle = commeAnimateur();
    if (!salle) return erreur('Action réservée à l’animateur.');
    if (salle.phase !== 'trading') return erreur('Le tour n’est pas en cours.');
    passerLaParole(salle);
    diffuser(salle);
    return OK;
  });

  ecouter('reveler', () => {
    const salle = commeAnimateur();
    if (!salle) return erreur('Action réservée à l’animateur.');
    if (salle.phase !== 'stop') return erreur('Arrête d’abord le marché.');
    reveler(salle);
    diffuser(salle);
    return OK;
  });

  ecouter('tourSuivant', () => {
    const salle = commeAnimateur();
    if (!salle) return erreur('Action réservée à l’animateur.');
    if (salle.phase !== 'revelation') return erreur('Révèle d’abord le tour en cours.');
    const p = lirePartie(salle.reglages.partie);
    if (p.mode === 'tours' && salle.tour >= p.tours) return erreur('C’était le dernier tour : termine la partie.');
    if (salle.cloturee) return erreur('Le marché est clôturé : termine la partie.');
    if (joueursActifs(salle).length < 2) return erreur('Il ne reste pas assez de joueurs.');
    salle.tour += 1;
    distribuer(salle);
    diffuser(salle);
    return OK;
  });

  ecouter('terminer', () => {
    const salle = commeAnimateur();
    if (!salle) return erreur('Action réservée à l’animateur.');
    if (salle.phase !== 'revelation') return erreur('Révèle d’abord le tour en cours.');
    terminerPartie(salle);
    diffuser(salle);
    return OK;
  });

  ecouter('exclure', (d) => {
    const salle = commeAnimateur();
    if (!salle) return erreur('Action réservée à l’animateur.');
    const joueur = typeof d.joueurId === 'string' && salle.joueurs.get(d.joueurId);
    if (!joueur || joueur.exclu) return erreur('Joueur introuvable.');
    if (joueur.chef) return erreur('Tu ne peux pas t’exclure toi-même.');
    for (const sid of joueur.sockets) {
      io.to(sid).emit('exclu', { texte: 'L’animateur t’a retiré de la salle.' });
      const s = io.sockets.sockets.get(sid);
      if (s) s.data = { code: null, role: null, joueurId: null };
    }
    joueur.sockets.clear();
    salle.parJeton.delete(joueur.jeton);
    for (const o of [...salle.offres.values()]) if (o.joueurId === joueur.id) salle.offres.delete(o.id);
    if (salle.phase === 'attente') {
      salle.joueurs.delete(joueur.id); // avant la partie : il disparaît complètement
    } else {
      joueur.exclu = true; // pendant la partie : ses deals et sa carte restent comptés
      if (salle.phase === 'trading') {
        const o = orateur(salle);
        if (o && o.id === joueur.id) passerLaParole(salle); else verifierFinAnnonce(salle);
      }
    }
    majPresence(salle);
    diffuser(salle);
    return OK;
  });

  ecouter('robots', (d) => {
    const salle = commeAnimateur();
    if (!salle) return erreur('Action réservée à l’animateur.');
    if (!salle.demo) return erreur('Les robots ne sont disponibles qu’en mode test (?demo=1).');
    if (salle.phase !== 'attente') return erreur('Ajoute les robots avant de lancer la partie.');
    const n = Math.min(Math.max(Number(d.n) || 1, 1), CONFIG.MAX_JOUEURS);
    let ajoutes = 0;
    for (let i = 0; i < n && joueursActifs(salle).length < CONFIG.MAX_JOUEURS; i++) {
      if (ajouterRobot(salle)) ajoutes++;
    }
    diffuser(salle);
    return ajoutes ? OK : erreur('Impossible d’ajouter un robot (salle pleine).');
  });

  ecouter('exporter', () => {
    const salle = commeAnimateur();
    if (!salle) return erreur('Action réservée à l’animateur.');
    if (salle.phase !== 'fin') return erreur('L’export est disponible à la fin de la partie.');
    const sommes = new Map(salle.resultats.map((r) => [r.tour, r.somme]));
    return {
      ok: true,
      code: salle.code,
      toursJoues: salle.resultats.length,
      deals: salle.deals.map((d) => ({
        tour: d.tour, t: d.t, prix: d.prix, acheteur: d.acheteurNom, vendeur: d.vendeurNom,
        somme: sommes.has(d.tour) ? sommes.get(d.tour) : null,
      })),
      classement: salle.final.classement.map((l) => ({
        ...l, regle: (salle.joueurs.get(l.id) || {}).regle || '',
      })),
    };
  });

  // ---------- Actions des joueurs ----------
  ecouter('offre', (d) => {
    const ctx = commeJoueur();
    if (!ctx) return erreur('Tu n’es pas dans une salle.');
    const r = publierOffre(ctx.salle, ctx.joueur, d.achat, d.vente, d.max);
    if (r.ok) diffuser(ctx.salle);
    return r;
  });

  ecouter('annuler', (d) => {
    const ctx = commeJoueur();
    if (!ctx) return erreur('Tu n’es pas dans une salle.');
    const r = annulerOffre(ctx.salle, ctx.joueur, typeof d.offreId === 'string' ? d.offreId : '');
    if (r.ok) diffuser(ctx.salle);
    return r;
  });

  // Le joueur a regardé sa carte : il est « prêt » (seul le fait est partagé, jamais la carte).
  ecouter('vu', () => {
    const ctx = commeJoueur();
    if (!ctx) return erreur('Tu n’es pas dans une salle.');
    const { salle, joueur } = ctx;
    if (!salle.cartes.has(joueur.id) || !salle.vus || salle.vus.has(joueur.id)) return OK;
    salle.vus.add(joueur.id);
    diffuser(salle);
    return OK;
  });

  ecouter('renoncer', () => {
    const ctx = commeJoueur();
    if (!ctx) return erreur('Tu n’es pas dans une salle.');
    const r = renoncer(ctx.salle, ctx.joueur);
    if (r.ok) diffuser(ctx.salle);
    return r;
  });

  ecouter('passer', () => {
    const ctx = commeJoueur();
    if (!ctx) return erreur('Tu n’es pas dans une salle.');
    const r = passer(ctx.salle, ctx.joueur);
    if (r.ok) diffuser(ctx.salle);
    return r;
  });

  ecouter('accepter', (d) => {
    const ctx = commeJoueur();
    if (!ctx) return erreur('Tu n’es pas dans une salle.');
    const r = executerDeal(ctx.salle, ctx.joueur, typeof d.offreId === 'string' ? d.offreId : '');
    if (r.ok) diffuser(ctx.salle);
    return r;
  });

  ecouter('regle', (d) => {
    const ctx = commeJoueur();
    if (!ctx) return erreur('Tu n’es pas dans une salle.');
    if (ctx.salle.phase !== 'fin') return erreur('Tu pourras écrire ta règle à la fin de la partie.');
    ctx.joueur.regle = couper(nettoyerTexte(typeof d.texte === 'string' ? d.texte : ''), CONFIG.REGLE_MAX);
    diffuser(ctx.salle);
    return { ok: true, regle: ctx.joueur.regle };
  });

  socket.on('disconnect', () => {
    const salle = detacher();
    if (salle) diffuser(salle);
  });
}

/** Démarre le serveur. Renvoie { server, port, fermer }. */
function demarrerServeur(port = PORT) {
  const app = creerApplication();
  const server = http.createServer(app);
  io = new Server(server, { maxHttpBufferSize: 10000, pingInterval: 20000, pingTimeout: 20000 });
  io.on('connection', brancherSocket);

  // Ménage : salle vide depuis plus de 2 h (ou ouverte depuis plus de 24 h) → supprimée.
  const menage = setInterval(() => {
    const t = Date.now();
    for (const salle of [...salles.values()]) {
      const videTropLongtemps = humainsConnectes(salle) === 0 && salle.videDepuis && t - salle.videDepuis > CONFIG.SALLE_VIDE_MS;
      if (videTropLongtemps || t - salle.creeLe > CONFIG.SALLE_MAX_MS) supprimerSalle(salle);
    }
  }, 60 * 1000);
  menage.unref();

  return new Promise((resolve) => {
    server.listen(port, () => {
      const vraiPort = server.address().port;
      resolve({
        server,
        port: vraiPort,
        fermer: () => new Promise((ok) => {
          clearInterval(menage);
          for (const s of salles.values()) { arreterMinuteurs(s); arreterCloture(s); }
          io.close();
          server.close(() => ok());
        }),
      });
    });
  });
}

if (require.main === module) {
  demarrerServeur().then(({ port }) => {
    const ip = ipLocale();
    console.log('');
    console.log('  La Corbeille est en ligne !');
    console.log(`  Sur cet ordinateur :           http://localhost:${port}`);
    if (ip) console.log(`  Sur un téléphone (même Wi-Fi) : http://${ip}:${port}`);
    console.log(`  Mode test avec robots :        http://localhost:${port}/?demo=1`);
    console.log('  (Ctrl + C pour arrêter)');
    console.log('');
  });
}

/*
 * Pour le test automatique seulement : forcer la prochaine news ou faire tomber le couperet tout de suite
 * (sinon il faudrait attendre le hasard ou 15 minutes). Ces fonctions ne sont reliées à aucun message des joueurs.
 */
const _test = {
  forcerNews(code, id, apres) {
    const salle = salles.get(code);
    const def = NEWS_CATALOGUE.find((n) => n.id === id);
    if (salle && def) salle.newsForcee = { apres, def };
  },
  forcerCouperet(code) {
    const salle = salles.get(code);
    if (salle) tomberCouperet(salle);
  },
};

module.exports = {
  demarrerServeur, CONFIG, NEWS_CATALOGUE, valeurCorbeille, conseilContrats,
  _interne: { salles, prixValide, nettoyerTexte, normaliserCode }, _test,
};
