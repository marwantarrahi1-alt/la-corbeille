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
  LIMITE_POSITION: 3,
  DEALS_PAR_ANNONCE: 3, // une annonce peut être prise par 3 joueurs au plus
  PRIX_MIN: 1,
  PRIX_MAX: 200,
  TOURS_MIN: 1,
  TOURS_MAX: 5,
  TOURS_DEFAUT: 3,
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

/** Un prix valide est un entier de 1 à 200. Renvoie le nombre ou null. */
function prixValide(valeur) {
  if (typeof valeur !== 'number' && typeof valeur !== 'string') return null;
  if (typeof valeur === 'string' && !/^\s*\d{1,3}\s*$/.test(valeur)) return null;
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
    reglages: { tours: CONFIG.TOURS_DEFAUT },
    phase: 'attente', // attente → distribution → trading → stop → revelation → (distribution …) → fin
    // Pendant « trading », chacun parle à son tour (pas de chrono) :
    ordre: [], // ids des joueurs, dans l'ordre de parole du tour
    parole: 0, // index dans ordre : qui a la parole
    etape: null, // 'annonce' (il donne ses prix) puis 'reponses' (les autres : Deal ou Passe)
    reponses: new Set(), // ids des joueurs qui ont déjà répondu à l'annonce en cours
    dealsAnnonce: 0, // deals déjà reçus par l'annonce en cours (3 au plus)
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

function creerJoueur(salle, nom, robot, chef) {
  const j = {
    id: idAleatoire('j'),
    jeton: jeton(),
    nom,
    robot: !!robot,
    chef: !!chef, // a créé la salle en jouant aussi : il a les commandes de l'animateur
    exclu: false,
    sockets: new Set(),
    position: 0, // achats − ventes, pour le tour en cours
    posMax: 0, // plus grande position (en valeur absolue) atteinte dans la partie
    limiteAtteinte: false,
    regle: '',
  };
  salle.joueurs.set(j.id, j);
  salle.parJeton.set(j.jeton, j.id);
  return j;
}

function joueursActifs(salle) { return [...salle.joueurs.values()].filter((j) => !j.exclu); }
function participe(salle, joueur) { return salle.distribues.includes(joueur.id); }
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
  if (salle.minuteurRobots) clearInterval(salle.minuteurRobots);
  salle.minuteurRobots = null;
}

function supprimerSalle(salle) {
  arreterMinuteurs(salle);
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
    nbTours: salle.reglages.tours,
    parole: infoParole(salle),
    nbJoueursTour: salle.tour > 0 ? salle.distribues.length : joueursActifs(salle).length,
    limite: CONFIG.LIMITE_POSITION,
    minJoueurs: CONFIG.MIN_JOUEURS,
    maxJoueurs: CONFIG.MAX_JOUEURS,
    joueurs: [...salle.joueurs.values()].map((j) => {
      const pub = {
        id: j.id,
        nom: j.nom,
        robot: j.robot,
        chef: j.chef,
        exclu: j.exclu,
        connecte: j.robot || j.sockets.size > 0,
        nbDeals: nbDeals.get(j.id) || 0,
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
    // Uniquement les tours DÉJÀ révélés (resultats n'est rempli qu'au moment de la révélation).
    historique: salle.resultats.map((r) => ({
      tour: r.tour,
      somme: r.somme,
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

function annoncer(salle, type, texte) {
  const ids = [...salle.socketsAnimateur];
  for (const j of salle.joueurs.values()) ids.push(...j.sockets);
  for (const sid of ids) io.to(sid).emit('annonce', { type, texte });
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
  salle.etape = null;
  salle.reponses = new Set();
  const paquet = nouveauPaquet();
  salle.distribues = [];
  for (const j of joueursActifs(salle)) {
    const c = paquet.pop(); // 1 carte par joueur, sans remise
    salle.cartes.set(j.id, c.v);
    salle.enseignes.set(j.id, c.e);
    salle.distribues.push(j.id);
    j.position = 0; // nouvelle Corbeille = positions remises à zéro
  }
}

// ---------- Tour de parole ----------
// Chaque joueur, à son tour, annonce « J'achète à X – Je vends à Y ».
// Les autres répondent chacun une fois : « Deal ! » sur l'achat ou la vente, ou « Passe ».
// Quand tout le monde a répondu (ou que les deux prix ont été pris), la parole passe au suivant.
// Le tour s'arrête quand tout le monde a annoncé une fois.

function orateur(salle) {
  if (salle.phase !== 'trading') return null;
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
    etape: salle.etape,
    ordre: salle.ordre.map((id) => ({ id, nom: (salle.joueurs.get(id) || {}).nom || '?' })),
    repondus: [...salle.reponses],
    dealsRecus: salle.dealsAnnonce || 0,
    dealsMax: CONFIG.DEALS_PAR_ANNONCE,
  };
}

/** Joueurs qui doivent répondre à l'annonce en cours (tous sauf celui qui annonce). */
function repondants(salle) {
  const o = orateur(salle);
  return salle.distribues.filter((id) => {
    const j = salle.joueurs.get(id);
    return j && !j.exclu && (!o || id !== o.id);
  });
}

function lancerTrading(salle) {
  salle.phase = 'trading';
  salle.ordre = melanger(salle.distribues.filter((id) => !(salle.joueurs.get(id) || {}).exclu));
  salle.parole = 0;
  salle.etape = 'annonce';
  salle.reponses = new Set();
  salle.offres.clear();
  const o = orateur(salle);
  if (o) envoyerAuJoueur(o, 'atoi', { texte: 'C’est à toi d’annoncer tes prix !' });
  if (salle.distribues.some((id) => (salle.joueurs.get(id) || {}).robot)) {
    salle.minuteurRobots = setInterval(() => tourDesRobots(salle), 700);
  }
}

/** Passe la parole au joueur suivant (ou arrête le tour si tout le monde a parlé). */
function passerLaParole(salle) {
  salle.offres.clear();
  salle.reponses = new Set();
  salle.dealsAnnonce = 0;
  salle.parole += 1;
  while (salle.parole < salle.ordre.length && (salle.joueurs.get(salle.ordre[salle.parole]) || {}).exclu) {
    salle.parole += 1;
  }
  if (salle.parole >= salle.ordre.length) {
    finirTrading(salle);
    return;
  }
  salle.etape = 'annonce';
  const o = orateur(salle);
  if (o) envoyerAuJoueur(o, 'atoi', { texte: 'C’est à toi d’annoncer tes prix !' });
}

/** Après chaque réponse : si tout le monde a répondu ou si plus rien n'est à prendre, on passe au suivant. */
function verifierFinAnnonce(salle) {
  if (salle.phase !== 'trading' || salle.etape !== 'reponses') return;
  const reste = repondants(salle).filter((id) => !salle.reponses.has(id));
  if (reste.length === 0 || salle.offres.size === 0) passerLaParole(salle);
}

function finirTrading(salle) {
  if (salle.phase !== 'trading') return;
  arreterMinuteurs(salle);
  salle.phase = 'stop';
  salle.etape = null;
  salle.offres.clear();
  annoncer(salle, 'stop', 'Stop ! Tout le monde a parlé.');
  diffuser(salle);
}
function reveler(salle) {
  const somme = salle.distribues.reduce((s, id) => s + salle.cartes.get(id), 0);
  const gains = new Map(salle.distribues.map((id) => [id, 0]));
  for (const d of salle.deals) {
    if (d.tour !== salle.tour) continue;
    gains.set(d.acheteurId, (gains.get(d.acheteurId) || 0) + (somme - d.prix)); // achat : Somme − P
    gains.set(d.vendeurId, (gains.get(d.vendeurId) || 0) + (d.prix - somme)); // vente : P − Somme
  }
  const nom = (id) => (salle.joueurs.get(id) || {}).nom || '?';
  salle.resultats.push({
    tour: salle.tour,
    somme,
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
    lignes.push({
      id: j.id,
      nom: j.nom,
      robot: j.robot,
      exclu: j.exclu,
      gainsParTour,
      total: joues.reduce((s, g) => s + g, 0),
      pireTour: Math.min(...joues),
      nbDeals: salle.deals.filter((d) => d.acheteurId === j.id || d.vendeurId === j.id).length,
      posMax: j.posMax,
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
    classement: lignes,
    prix: {
      trader: meilleurs('total'), // meilleur total
      risque: meilleurs('pireTour'), // pire tour le moins mauvais
      teneur, // plus grand nombre de deals
    },
  };
}

/** Annoncer ses prix : seulement le joueur qui a la parole, une fois. */
function publierOffre(salle, joueur, achatBrut, venteBrut) {
  if (salle.phase !== 'trading') return erreur('Le marché est fermé.');
  if (joueur.exclu || !participe(salle, joueur)) return erreur('Tu ne participes pas à ce tour.');
  const o = orateur(salle);
  if (!o || o.id !== joueur.id) return erreur(`Ce n’est pas ton tour : c’est à ${o ? o.nom : '?'} d’annoncer.`);
  if (salle.etape !== 'annonce') return erreur('Tu as déjà annoncé tes prix.');
  const vide = (v) => v === null || v === undefined || v === '';
  const L = CONFIG.LIMITE_POSITION;
  const peutAcheter = joueur.position < L;
  const peutVendre = joueur.position > -L;
  if (peutAcheter && vide(achatBrut)) return erreur("Indique ton prix d'achat.");
  if (peutVendre && vide(venteBrut)) return erreur('Indique ton prix de vente.');

  let achat = null;
  let vente = null;
  if (peutAcheter) {
    achat = prixValide(achatBrut);
    if (achat === null) return erreur("Prix d'achat invalide : un nombre entier de 1 à 200.");
  } else if (!vide(achatBrut)) {
    return erreur(`Limite atteinte : ta position est +${L}, tu ne peux plus acheter ce tour-ci.`);
  }
  if (peutVendre) {
    vente = prixValide(venteBrut);
    if (vente === null) return erreur('Prix de vente invalide : un nombre entier de 1 à 200.');
  } else if (!vide(venteBrut)) {
    return erreur(`Limite atteinte : ta position est −${L}, tu ne peux plus vendre ce tour-ci.`);
  }
  if (achat !== null && vente !== null && achat >= vente) {
    return erreur("Ton prix d'achat doit être plus bas que ton prix de vente.");
  }

  salle.offres.clear();
  const ajouter = (cote, prix) => {
    const id = 'o' + (++salle.compteurOffres);
    salle.offres.set(id, { id, joueurId: joueur.id, cote, prix, t: Date.now() });
  };
  if (achat !== null) ajouter('achat', achat);
  if (vente !== null) ajouter('vente', vente);
  salle.etape = 'reponses';
  salle.reponses = new Set();
  salle.dealsAnnonce = 0;
  return OK;
}

function annulerOffre() {
  return erreur('Une annonce ne peut pas être retirée : les autres joueurs y répondent.');
}

/** « Passe » : le joueur ne prend ni l'achat ni la vente de l'annonce en cours. */
function passer(salle, joueur) {
  if (salle.phase !== 'trading' || salle.etape !== 'reponses') return erreur('Il n’y a pas d’annonce en cours.');
  if (joueur.exclu || !participe(salle, joueur)) return erreur('Tu ne participes pas à ce tour.');
  const o = orateur(salle);
  if (o && o.id === joueur.id) return erreur('C’est ton annonce : attends les réponses des autres.');
  if (salle.reponses.has(joueur.id)) return erreur('Tu as déjà répondu à cette annonce.');
  salle.reponses.add(joueur.id);
  verifierFinAnnonce(salle);
  return OK;
}
/** Retire les offres qu'un joueur ne pourrait plus honorer (limite de position atteinte). */
function retirerOffresBloquees(salle, joueur) {
  const L = CONFIG.LIMITE_POSITION;
  for (const o of [...salle.offres.values()]) {
    if (o.joueurId !== joueur.id) continue;
    if ((o.cote === 'achat' && joueur.position >= L) || (o.cote === 'vente' && joueur.position <= -L)) {
      salle.offres.delete(o.id);
    }
  }
}

/**
 * Accepter une offre = « Deal ! » (1 contrat).
 * Une annonce peut recevoir 3 deals au plus (3 joueurs différents, chacun 1 contrat).
 * Node.js traite les messages un par un : les 3 premiers arrivés l'emportent,
 * il ne peut jamais y en avoir un 4e.
 */
function executerDeal(salle, accepteur, offreId) {
  if (salle.phase !== 'trading' || salle.etape !== 'reponses') return erreur('Il n’y a pas d’annonce à accepter.');
  if (accepteur.exclu || !participe(salle, accepteur)) return erreur('Tu ne participes pas à ce tour.');
  if (salle.reponses.has(accepteur.id)) return erreur('Tu as déjà répondu à cette annonce.');
  const offre = salle.offres.get(offreId);
  if (!offre || (salle.dealsAnnonce || 0) >= CONFIG.DEALS_PAR_ANNONCE) {
    return erreur(`Trop tard : cette annonce a déjà reçu ${CONFIG.DEALS_PAR_ANNONCE} deals.`);
  }
  if (offre.joueurId === accepteur.id) return erreur('Tu ne peux pas accepter ta propre offre.');
  const auteur = salle.joueurs.get(offre.joueurId);
  if (!auteur || auteur.exclu) {
    salle.offres.delete(offreId);
    return erreur('Cette offre n’est plus disponible.');
  }

  const acheteur = offre.cote === 'achat' ? auteur : accepteur;
  const vendeur = offre.cote === 'achat' ? accepteur : auteur;
  const L = CONFIG.LIMITE_POSITION;
  if (acheteur.position + 1 > L) {
    return erreur(acheteur === accepteur
      ? `Limite atteinte : ta position est +${L}, tu ne peux plus acheter ce tour-ci.`
      : `Deal impossible : ${acheteur.nom} a atteint sa limite de position.`);
  }
  if (vendeur.position - 1 < -L) {
    return erreur(vendeur === accepteur
      ? `Limite atteinte : ta position est −${L}, tu ne peux plus vendre ce tour-ci.`
      : `Deal impossible : ${vendeur.nom} a atteint sa limite de position.`);
  }

  salle.dealsAnnonce = (salle.dealsAnnonce || 0) + 1;
  if (salle.dealsAnnonce >= CONFIG.DEALS_PAR_ANNONCE) salle.offres.clear(); // 3 deals : l'annonce est complète
  acheteur.position += 1;
  vendeur.position -= 1;
  for (const j of [acheteur, vendeur]) {
    j.posMax = Math.max(j.posMax, Math.abs(j.position));
    if (Math.abs(j.position) >= L) j.limiteAtteinte = true;
  }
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
  retirerOffresBloquees(salle, acheteur);
  retirerOffresBloquees(salle, vendeur);
  salle.reponses.add(accepteur.id); // une seule réponse par joueur et par annonce

  envoyerAuJoueur(acheteur, 'mondeal', {
    sens: 'achat', prix: deal.prix, avec: vendeur.nom,
    texte: `Deal ! Tu as acheté à ${deal.prix} à ${vendeur.nom}. Position : ${fmtSigne(acheteur.position)}`,
  });
  envoyerAuJoueur(vendeur, 'mondeal', {
    sens: 'vente', prix: deal.prix, avec: acheteur.nom,
    texte: `Deal ! Tu as vendu à ${deal.prix} à ${acheteur.nom}. Position : ${fmtSigne(vendeur.position)}`,
  });
  verifierFinAnnonce(salle);
  return { ok: true, deal: { id: deal.id, prix: deal.prix } };
}

// ------------------------------------------------------------------
// Robots (mode test ?demo=1)
// ------------------------------------------------------------------
function ajouterRobot(salle) {
  const libres = NOMS_ROBOTS.filter((n) => !nomExiste(salle, n));
  if (libres.length === 0) return null;
  return creerJoueur(salle, libres[Math.floor(Math.random() * libres.length)], true);
}

/** Les robots suivent les mêmes règles : ils annoncent quand c'est leur tour, puis répondent « Deal » ou « Passe ». */
function tourDesRobots(salle) {
  if (salle.phase !== 'trading') return;
  const n = salle.distribues.length;
  const L = CONFIG.LIMITE_POSITION;
  const estimer = (id) => salle.cartes.get(id) + (n - 1) * 5.5 + (Math.random() * 12 - 6);
  const borne = (v) => Math.min(CONFIG.PRIX_MAX, Math.max(CONFIG.PRIX_MIN, Math.round(v)));
  let changement = false;
  const o = orateur(salle);

  if (salle.etape === 'annonce' && o && o.robot && !o.exclu) {
    if (Math.random() < 0.6) {
      const est = estimer(o.id);
      const ecart = 2 + Math.floor(Math.random() * 4);
      const achat = o.position < L ? borne(est - ecart) : null;
      const vente = o.position > -L ? borne(est + ecart) : null;
      if (publierOffre(salle, o, achat, vente).ok) changement = true;
    }
  } else if (salle.etape === 'reponses') {
    for (const id of repondants(salle)) {
      if (salle.phase !== 'trading' || salle.etape !== 'reponses' || salle.reponses.has(id)) continue;
      const bot = salle.joueurs.get(id);
      if (!bot || !bot.robot || Math.random() > 0.35) continue;
      const est = estimer(id);
      const offres = [...salle.offres.values()];
      const vente = offres.find((x) => x.cote === 'vente' && x.prix < est && bot.position < L);
      const achat = offres.find((x) => x.cote === 'achat' && x.prix > est && bot.position > -L);
      const choix = vente || achat;
      if (choix && executerDeal(salle, bot, choix.id).ok) changement = true;
      else if (passer(salle, bot).ok) changement = true;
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

  /** Ferme la salle avant le début : les joueurs sont renvoyés à l'accueil. */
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
    const tours = Number(d.tours);
    if (Number.isInteger(tours) && tours >= CONFIG.TOURS_MIN && tours <= CONFIG.TOURS_MAX) salle.reglages.tours = tours;
    if (d.joue === true) {
      // Le créateur joue aussi : il a une carte comme les autres, plus les commandes de la partie.
      const nom = nettoyerTexte(typeof d.nom === 'string' ? d.nom : '');
      if (longueur(nom) < 1 || longueur(nom) > CONFIG.NOM_MAX) {
        supprimerSalle(salle);
        return erreur(longueur(nom) < 1 ? 'Choisis un pseudo (lettres et chiffres).' : `Pseudo trop long : ${CONFIG.NOM_MAX} caractères maximum.`);
      }
      const joueur = creerJoueur(salle, nom, false, true);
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
    const joueur = creerJoueur(salle, nom, false);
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
    // L'animateur ferme sa salle avant le début : on prévient les joueurs, puis on la supprime.
    if (salle && salle.phase === 'attente' && commeAnimateur()) {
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
    const tours = Number(d.tours);
    if (!Number.isInteger(tours) || tours < CONFIG.TOURS_MIN || tours > CONFIG.TOURS_MAX) return erreur('Nombre de tours : de 1 à 5.');
    salle.reglages = { tours };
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
    if (salle.tour >= salle.reglages.tours) return erreur('C’était le dernier tour : termine la partie.');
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
    arreterMinuteurs(salle);
    salle.final = calculerFinal(salle);
    salle.phase = 'fin';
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
    const r = publierOffre(ctx.salle, ctx.joueur, d.achat, d.vente);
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
          for (const s of salles.values()) arreterMinuteurs(s);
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

module.exports = { demarrerServeur, CONFIG, _interne: { salles, prixValide, nettoyerTexte, normaliserCode } };
