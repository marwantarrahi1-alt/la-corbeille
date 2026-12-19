'use strict';
/*
 * Test automatique de La Corbeille : lance « npm test ».
 * Il démarre un serveur, simule un animateur et 5 joueurs, joue 2 tours et vérifie :
 *  - l'anti-triche : AUCUN message reçu avant une révélation ne contient la carte d'un autre ou la somme ;
 *  - la validation des entrées (prix, pseudos, HTML, réglages) ;
 *  - les tours de table (même ordre, pas de nouvel essai, historique des annonces) ;
 *  - les contrats : plusieurs « Deal ! » par annonce, jamais plus que ce qui est offert, limite par joueur ;
 *  - les news (Flash info), la valeur de la Corbeille avec chaque news et le calcul des gains ;
 *  - la partie à durée et sa cloche de clôture ;
 *  - la reconnexion avec le même identifiant, et une partie de robots.
 */
const assert = require('assert');
const { io } = require('socket.io-client');
const { demarrerServeur, valeurCorbeille, conseilContrats, _test } = require('../server');

let reussis = 0;
function ok(condition, message) {
  assert.ok(condition, message);
  reussis++;
  console.log('  ✔ ' + message);
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const { port, fermer } = await demarrerServeur(0);
  const url = `http://localhost:${port}`;
  const clients = [];

  function client(nom) {
    return new Promise((resolve) => {
      const s = io(url, { transports: ['websocket'], forceNew: true, reconnection: false });
      s.nom = nom;
      s.etats = [];
      s.on('etat', (e) => { s.etats.push(e); s.etat = e; });
      s.on('connect', () => resolve(s));
      clients.push(s);
    });
  }
  const emit = (s, evt, data) => new Promise((r) => s.emit(evt, data || {}, r));

  console.log('\n1) Création de salle et inscriptions');
  const anim = await client('animateur');
  const c = await emit(anim, 'creer', { demo: false });
  ok(c.ok && /^[A-HJ-NP-Z2-9]{5}$/.test(c.code), `salle créée avec un code lisible (${c.code})`);
  const code = c.code;

  const joueurs = [];
  for (const [k, nom] of ['Alice', 'Bruno', 'Chloé', 'David', 'Emma'].entries()) {
    const s = await client(nom);
    const r = await emit(s, 'rejoindre', { code, nom, avatar: k });
    assert.ok(r.ok, 'inscription ' + nom);
    s.jeton = r.jeton;
    s.id = r.id;
    joueurs.push(s);
  }
  ok(joueurs.length === 5, '5 joueurs inscrits');
  await pause(100);
  ok(anim.etat.joueurs.every((j, k) => j.avatar === k), 'chaque joueur garde le personnage choisi');
  const [A, B, C, D, E] = joueurs;

  const intrus = await client('intrus');
  ok(!(await emit(intrus, 'rejoindre', { code, nom: 'alice' })).ok, 'pseudo en double refusé (majuscules ignorées)');
  ok(!(await emit(intrus, 'rejoindre', { code, nom: 'UnPseudoBienTropLong' })).ok, 'pseudo de plus de 15 caractères refusé');
  const h = await emit(intrus, 'rejoindre', { code, nom: '<b>Zo</b>', avatar: 99 });
  ok(h.ok && !/[<>]/.test(h.nom), `HTML retiré du pseudo (« ${h.nom} »)`);
  await pause(100);
  const zo = anim.etat.joueurs.find((j) => j.id === h.id);
  ok(zo && Number.isInteger(zo.avatar) && zo.avatar >= 0 && zo.avatar < 12, 'personnage inconnu (99) remplacé par un personnage valide');
  ok((await emit(anim, 'exclure', { joueurId: h.id })).ok, 'l’animateur peut exclure un joueur');
  ok(!(await emit(intrus, 'demarrer')).ok, 'un joueur ne peut pas lancer la partie');
  ok(!(await emit(intrus, 'rejoindre', { code: 'ZZZZZ', nom: 'X' })).ok, 'code de salle inconnu refusé');

  console.log('\n2) Réglages, tour 1 : distribution et anti-triche');
  ok(anim.etat.partie === 't3' && anim.etat.nbTours === 3 && anim.etat.contrats === 6 && anim.etat.modeNews === 'calme',
    'réglages par défaut : 3 tours, 6 contrats, sans news');
  ok(anim.etat.conseilContrats === 6, 'conseil pour 5 joueurs : 6 contrats');
  ok(!(await emit(anim, 'reglages', { delai: 12 })).ok, 'temps de réponse non prévu (12 s) refusé');
  ok(!(await emit(anim, 'reglages', { partie: 't2' })).ok, 'durée de partie non prévue (2 tours) refusée');
  ok(!(await emit(anim, 'reglages', { contrats: 5 })).ok, 'limite de contrats non prévue (5) refusée');
  ok(!(await emit(anim, 'reglages', { news: '__proto__' })).ok, 'mode Flash info inconnu refusé');
  ok((await emit(anim, 'reglages', { partie: 't3', delai: 30, contrats: 4 })).ok, 'réglages : 3 tours, 30 s pour répondre, 4 contrats');
  ok((await emit(anim, 'demarrer')).ok, 'partie lancée');
  await pause(150);
  const cartes = {};
  for (const s of joueurs) {
    const e = s.etat;
    ok(e.phase === 'distribution' && Number.isInteger(e.moi.carte) && e.moi.carte >= 1 && e.moi.carte <= 10 &&
      ['coeur', 'carreau', 'trefle', 'pique'].includes(e.moi.enseigne),
      `${s.nom} voit sa carte (${e.moi.carte} de ${e.moi.enseigne})`);
    cartes[s.id] = e.moi.carte;
  }
  ok(anim.etat.moi === undefined && !JSON.stringify(anim.etat).includes('"carte"'), 'l’animateur (écran projeté) ne voit aucune carte');
  ok(anim.etat.chrono === null, 'partie au nombre de tours : pas de chrono de clôture');
  ok(!(await emit(anim, 'reveler')).ok, 'impossible de révéler avant la fin du tour');

  console.log('\n3) Tour de table 1 : annonce, contrats offerts, plusieurs « Deal ! »');
  ok(!(await emit(A, 'offre', { achat: 50, vente: 55 })).ok, 'annonce refusée tant que le tour n’est pas lancé');
  ok((await emit(anim, 'lancerTour')).ok, 'tour lancé');
  await pause(100);
  const p0 = A.etat.parole;
  ok(p0 && p0.total === 5 && p0.ordre.length === 5 && p0.index === 0 && p0.etape === 'annonce' && p0.table === 1 && p0.tables === 3,
    `ordre de parole tiré au hasard, tour de table 1/3 (${p0.ordre.map((x) => x.nom).join(' → ')})`);
  ok(p0.duree === 60000 && p0.reste > 55000 && p0.reste <= 60000, 'minuteur : 60 s pour annoncer (2 × 30 s)');
  const parId = new Map(joueurs.map((s) => [s.id, s]));
  const ordre = p0.ordre.map((x) => parId.get(x.id));
  const [S1, S2, S3, S4, X] = ordre; // X parle en dernier
  ok(!(await emit(S2, 'offre', { achat: 40, vente: 45 })).ok, 'un joueur ne peut pas annoncer avant son tour');
  for (const mauvais of [0, 10000, 3.5, 'abc', '12a', -4, null]) {
    const r = await emit(S1, 'offre', { achat: mauvais, vente: 50 });
    ok(!r.ok, `prix invalide refusé : ${JSON.stringify(mauvais)}`);
  }
  ok(!(await emit(S1, 'offre', { achat: 40 })).ok, 'il faut annoncer un prix d’achat ET un prix de vente');
  ok(!(await emit(S1, 'offre', { achat: 60, vente: 55 })).ok, 'fourchette incohérente refusée (achat ≥ vente)');
  ok((await emit(S1, 'passer')).ok === false, 'pas de « Passe » avant une annonce');
  const trop = await emit(S1, 'offre', { achat: 40, vente: 45, max: 5 });
  ok(!trop.ok, `on ne peut pas offrir plus de contrats que sa limite (« ${trop.erreur} »)`);
  ok((await emit(S1, 'offre', { achat: 40, vente: 45, max: 3 })).ok, `${S1.nom} annonce 40 – 45 et offre 3 contrats`);
  await pause(100);
  ok(S2.etat.parole.etape === 'reponses' && S2.etat.parole.dealsMax === 3, 'les autres voient « 3 contrats offerts »');
  ok(!(await emit(S1, 'offre', { achat: 41, vente: 46 })).ok, 'on n’annonce qu’une fois par tour de table');
  const achatS1 = S2.etat.offres.find((o) => o.cote === 'achat');
  const venteS1 = S2.etat.offres.find((o) => o.cote === 'vente');
  ok(achatS1 && venteS1 && venteS1.nom === S1.nom, 'l’annonce est visible chez les autres avec le pseudo');
  ok(!(await emit(S1, 'accepter', { offreId: venteS1.id })).ok, 'on ne peut pas accepter sa propre annonce');
  ok(!(await emit(S1, 'annuler', { offreId: venteS1.id })).ok, 'une annonce ne peut pas être retirée');
  const d1 = await emit(S2, 'accepter', { offreId: achatS1.id });
  const d2 = await emit(S2, 'accepter', { offreId: achatS1.id });
  ok(d1.ok && d2.ok, `${S2.nom} appuie 2 fois sur « Deal ! » : 2 contrats au même prix`);
  await pause(60);
  ok(S4.etat.parole.dealsRecus === 2 && S4.etat.parole.dealsMax === 3, 'tout le monde voit « 2 contrats pris sur 3 »');
  ok((await emit(S3, 'accepter', { offreId: venteS1.id })).ok, `${S3.nom} achète à ${S1.nom} (3e contrat)`);
  const quatrieme = await emit(S4, 'accepter', { offreId: venteS1.id });
  ok(!quatrieme.ok, `4e contrat refusé : l’annonce en offrait 3 (« ${quatrieme.erreur} »)`);
  await pause(80);
  ok(S1.etat.moi.dealsTour === 3 && S2.etat.moi.dealsTour === 2 && S3.etat.moi.dealsTour === 1,
    'contrats comptés pour l’annonceur comme pour ceux qui répondent (3, 2 et 1)');
  ok(S1.etat.moi.position === 1 && S2.etat.moi.position === -2 && S3.etat.moi.position === 1, 'positions mises à jour (pour information)');
  ok(S1.etat.parole.index === 1 && S1.etat.parole.etape === 'annonce', 'annonce remplie : la parole passe au joueur suivant');

  console.log('\n4) Limite de contrats (4 par joueur dans ce test)');
  const reste2 = await emit(S2, 'offre', { achat: 46, vente: 50, max: 3 });
  ok(!reste2.ok && /reste que 2/.test(reste2.erreur), `${S2.nom} n’a plus que 2 contrats : il ne peut pas en offrir 3`);
  ok((await emit(S2, 'offre', { achat: 46, vente: 50, max: 2 })).ok, `${S2.nom} annonce 46 – 50 et offre ses 2 derniers contrats`);
  await pause(60);
  const venteS2 = S1.etat.offres.find((o) => o.cote === 'vente');
  const achatS2 = S1.etat.offres.find((o) => o.cote === 'achat');
  ok((await emit(S1, 'accepter', { offreId: venteS2.id })).ok, `${S1.nom} achète à 50 : 4 contrats sur 4`);
  const bloque1 = await emit(S1, 'accepter', { offreId: venteS2.id });
  ok(!bloque1.ok && /Limite/.test(bloque1.erreur), `à 4 contrats, ${S1.nom} ne peut plus rien prendre (« ${bloque1.erreur} »)`);
  ok((await emit(X, 'accepter', { offreId: achatS2.id })).ok, `${X.nom} vend à 46 à ${S2.nom}`);
  await pause(80);
  const pubS = (s) => anim.etat.joueurs.find((j) => j.id === s.id);
  ok(pubS(S1).dealsTour === 4 && pubS(S2).dealsTour === 4, 'l’animateur voit les compteurs de contrats (4 / 4)');
  ok(S3.etat.parole.index === 2 && S3.etat.parole.id === S3.id, `c’est à ${S3.nom}`);
  ok((await emit(S3, 'offre', { achat: 44, vente: 49 })).ok, `${S3.nom} annonce 44 – 49 (1 contrat offert par défaut)`);
  await pause(60);
  ok(anim.etat.parole.dealsMax === 1, 'sans choix, l’annonce offre 1 contrat');
  for (const s of [S4, X]) await emit(s, 'passer');
  await pause(80);
  const pS4 = S4.etat.parole;
  ok(pS4.index === 3 && pS4.id === S4.id && pS4.table === 1 && pS4.etape === 'annonce',
    'personne ne prend : pas de nouvel essai, la parole passe (les joueurs à leur limite ne sont pas attendus)');
  ok(!(await emit(S1, 'renoncer')).ok, 'seul celui qui a la parole peut passer son tour');
  ok((await emit(S4, 'renoncer')).ok, `${S4.nom} passe son tour`);
  await pause(60);
  ok(X.etat.parole.index === 4 && X.etat.parole.id === X.id, `c’est à ${X.nom}`);
  ok((await emit(X, 'offre', { achat: 45, vente: 50 })).ok, `${X.nom} annonce 45 – 50`);
  for (const s of [S3, S4]) await emit(s, 'passer');
  await pause(100);
  const pT2 = S3.etat.parole;
  ok(pT2.table === 2 && pT2.tables === 3 && JSON.stringify(pT2.ordre.map((x) => x.id)) === JSON.stringify(p0.ordre.map((x) => x.id)),
    'tour de table 2 : même ordre de parole');
  ok(pT2.index === 2 && pT2.id === S3.id, `${S1.nom} et ${S2.nom} ont utilisé leurs 4 contrats : ils sont sautés`);
  const ann = S3.etat.annonces;
  ok(ann.length === 4 && ann[0].joueurId === S1.id && ann[0].achat === 40 && ann[0].deals === 3 && ann[0].max === 3 && ann[0].table === 1,
    'historique des annonces visible par tous (prix, contrats pris / offerts, tour de table)');

  console.log('\n5) Reconnexion');
  const avant = X.etat.moi;
  X.disconnect();
  const X2 = await client(X.nom + ' (rechargé)');
  const rep = await emit(X2, 'reprendre', { role: 'joueur', code, jeton: X.jeton });
  await pause(100);
  ok(rep.ok && X2.etat.moi.id === avant.id && X2.etat.moi.carte === avant.carte && X2.etat.moi.dealsTour === 1 && X2.etat.mesDeals.length === 1,
    `${X.nom} revient avec sa carte, ses contrats et ses deals`);
  ok(!(await emit(X2, 'reprendre', { role: 'animateur', code, jeton: X.jeton })).ok, 'un joueur ne peut pas se faire passer pour l’animateur');
  ok((await emit(anim, 'arreter')).ok, 'l’animateur arrête le tour (au tour de table 2)');
  await pause(60);
  ok(S1.etat.phase === 'stop', '« Stop ! »');

  console.log('\n6) Stop, révélation et calcul des gains');
  ok(!(await emit(S2, 'offre', { achat: 30, vente: 35 })).ok, 'plus aucune annonce après « Stop ! »');
  ok((await emit(anim, 'reveler')).ok, 'révélation');
  await pause(100);
  const hist = S2.etat.historique[0];
  const sommeAttendue = Object.values(cartes).reduce((s, v) => s + v, 0);
  ok(hist.somme === sommeAttendue && hist.sommeCartes === sommeAttendue && hist.news === null,
    `sans news, la Corbeille vaut la somme des cartes (${hist.somme})`);
  ok(hist.cartes.every((c) => ['coeur', 'carreau', 'trefle', 'pique'].includes(c.enseigne)), 'à la révélation, chaque carte a sa couleur');
  const deals = anim.etat.deals;
  function verifierGains(h, liste, message) {
    const attendus = {};
    for (const d of liste) {
      attendus[d.acheteurId] = (attendus[d.acheteurId] || 0) + (h.somme - d.prix);
      attendus[d.vendeurId] = (attendus[d.vendeurId] || 0) + (d.prix - h.somme);
    }
    for (const g of h.gains) assert.strictEqual(g.gain, attendus[g.id] || 0, 'gain de ' + g.nom);
    ok(true, message);
  }
  verifierGains(hist, deals, `gains corrects pour les ${hist.gains.length} joueurs (achat = Corbeille − P, vente = P − Corbeille)`);
  ok(hist.gains.reduce((s, g) => s + g.gain, 0) === 0, 'la somme des gains est nulle (jeu à somme nulle)');

  console.log('\n7) Tour 2 : une news tombe (Flash info)');
  _test.forcerNews(code, 'accord', 1); // « Accord surprise » (× 2) après la 1re prise de parole
  ok((await emit(anim, 'tourSuivant')).ok, 'tour suivant : nouvelles cartes');
  await pause(100);
  ok(X2.etat.moi.position === 0 && X2.etat.moi.dealsTour === 0 && X2.etat.historique.length === 1,
    'positions et contrats remis à zéro, tour 1 dans l’historique');
  const cartes2 = {};
  for (const s of [S1, S2, S3, S4, X2]) cartes2[s.etat.moi.id] = s.etat.moi.carte;
  await emit(anim, 'lancerTour');
  await pause(80);
  const actifs2 = [S1, S2, S3, S4, X2];
  const orateur2 = actifs2.find((s) => s.etat.moi.id === s.etat.parole.id);
  ok(anim.etat.news === null && !JSON.stringify(anim.etat).includes('accord'), 'la news prévue reste secrète tant qu’elle n’est pas tombée');
  ok((await emit(orateur2, 'offre', { achat: 30, vente: 35, max: 2 })).ok, `${orateur2.nom} annonce 30 – 35, 2 contrats offerts`);
  await pause(60);
  const [acheteur2, autre2] = actifs2.filter((s) => s !== orateur2);
  ok((await emit(acheteur2, 'accepter', { offreId: acheteur2.etat.offres.find((o) => o.cote === 'vente').id })).ok, 'un deal au tour 2');
  ok((await emit(acheteur2, 'passer')).ok, `${acheteur2.nom} appuie sur « J’ai fini »`);
  for (const s of actifs2) if (s !== orateur2 && s !== acheteur2) await emit(s, 'passer');
  await pause(100);
  const pn = anim.etat.parole;
  ok(pn.etape === 'news' && pn.tables === 4 && anim.etat.news && /Accord/.test(anim.etat.news.titre) && /double/.test(anim.etat.news.effet),
    `la news tombe entre deux annonces : « ${anim.etat.news && anim.etat.news.titre} » → 4 tours de table`);
  ok(pn.duree === 8000 && pn.id === null, 'pause de lecture de 8 s, personne n’a la parole');
  ok(!(await emit(autre2, 'offre', { achat: 30, vente: 40 })).ok, 'aucune annonce pendant la pause de la news');
  ok((await emit(anim, 'suivant')).ok, 'l’animateur peut abréger la pause');
  await pause(60);
  ok(anim.etat.parole.etape === 'annonce' && anim.etat.parole.index === 1, 'la parole reprend avec le joueur suivant');
  await emit(anim, 'arreter');
  await emit(anim, 'reveler');
  await pause(80);
  const h2 = anim.etat.historique[1];
  const base2 = Object.values(cartes2).reduce((s, v) => s + v, 0);
  ok(h2.sommeCartes === base2 && h2.somme === 2 * base2 && h2.news && h2.news.type === 'x2',
    `Corbeille doublée par la news : ${h2.sommeCartes} × 2 = ${h2.somme}`);
  verifierGains(h2, anim.etat.deals, 'gains du tour 2 calculés sur la Corbeille après la news');
  ok((await emit(anim, 'terminer')).ok, 'partie terminée avant le 3e tour');
  await pause(100);
  const f = anim.etat.final;
  const compte = {};
  for (const l of f.classement) compte[l.nom] = l.nbDeals;
  const maxDeals = Math.max(...Object.values(compte));
  const teneursAttendus = Object.keys(compte).filter((n) => compte[n] === maxDeals).sort();
  ok(f && f.classement.length === 5 && f.prix.trader.noms.length >= 1 &&
    JSON.stringify(f.prix.teneur.noms.slice().sort()) === JSON.stringify(teneursAttendus),
    `classement et prix calculés (Teneur de marché : ${f.prix.teneur.noms.join(', ')})`);
  ok(f.news.length === 1 && f.news[0].tour === 2 && f.contrats === 4, 'le débrief rappelle la news et la limite de contrats');
  ok(f.classement.find((l) => l.nom === S1.nom).limite === true, `${S1.nom} est marqué « limite de contrats atteinte »`);
  // S1 reste connecté (X, lui, a été déconnecté au point 5) : sinon la réponse n'arriverait jamais.
  ok((await emit(S1, 'regle', { texte: 'Je coupe après 2 pertes <script>' })).ok, 'un joueur enregistre sa règle');
  await pause(100);
  ok(anim.etat.regles.some((r) => r.nom === S1.nom && !r.regle.includes('<')), 'l’animateur voit la règle (HTML retiré)');
  const exp = await emit(anim, 'exporter');
  ok(exp.ok && exp.deals.length === deals.length + 1, 'export : tous les deals sont présents');

  console.log('\n7 bis) Valeur de la Corbeille avec chaque news');
  const main = [1, 2, 3, 4, 10]; // somme 20 ; impaires 1 + 3 = 4 ; paires 2 + 4 + 10 = 16
  const V = (type, x) => valeurCorbeille(main, { type, x });
  ok(V('plus', 5) === 25 && V('moins', 5) === 15 && V('moins', 50) === 0, '± X (jamais sous 0)');
  ok(V('x2') === 40 && valeurCorbeille([1, 2, 4], { type: 'd2' }) === 4, '× 2, et ÷ 2 arrondi au supérieur (7 → 4)');
  ok(V('impairs0') === 16 && V('impairsNeg') === 12, 'correction (impaires = 0) et krach (impaires négatives : 16 − 4)');
  ok(V('pairs15') === 28 && V('pairs2') === 36, 'rally (paires × 1,5 : 4 + 24) et euphorie (paires × 2 : 4 + 32)');
  ok(conseilContrats(4) === 6 && conseilContrats(8) === 8 && conseilContrats(15) === 10, 'conseil de contrats : 6, 8 ou 10 selon le groupe');

  console.log('\n7 ter) Partie à durée : la cloche de clôture (couperet)');
  const anim3 = await client('Animateur 3');
  const c3 = await emit(anim3, 'creer', { demo: false, partie: 'd15' });
  const js3 = [];
  for (const nom of ['Lea', 'Max', 'Noe', 'Oli']) {
    const s = await client(nom);
    const r = await emit(s, 'rejoindre', { code: c3.code, nom });
    s.id = r.id;
    js3.push(s);
  }
  ok(anim3.etat.partie === 'd15' && anim3.etat.minutes === 15 && anim3.etat.nbTours === null, 'partie de 15 minutes');
  await emit(anim3, 'demarrer');
  await pause(80);
  const ch = anim3.etat.chrono;
  ok(ch && ch.resteAvantZone > 11.9 * 60000 && ch.resteAvantZone <= 12 * 60000 && ch.zone === false && ch.cloturee === false,
    'chrono : 12 min avant la zone de clôture (les 3 dernières minutes)');
  ok(JSON.stringify(Object.keys(ch).sort()) === JSON.stringify(['cloturee', 'resteAvantZone', 'zone']),
    'l’heure exacte du couperet n’est jamais envoyée');
  await emit(anim3, 'lancerTour');
  await pause(60);
  const o3 = js3.find((s) => s.etat.parole.id === s.id);
  await emit(o3, 'offre', { achat: 20, vente: 24 });
  await pause(60);
  const pre3 = js3.find((s) => s !== o3);
  ok((await emit(pre3, 'accepter', { offreId: pre3.etat.offres[0].id })).ok, 'un deal avant la clôture');
  _test.forcerCouperet(c3.code);
  await pause(100);
  ok(anim3.etat.phase === 'revelation' && anim3.etat.chrono.cloturee === true && anim3.etat.historique.length === 1,
    'le couperet tombe en plein tour : plus de deal, la Corbeille est révélée');
  ok(!(await emit(anim3, 'tourSuivant')).ok, 'marché clôturé : pas de nouveau tour');
  ok((await emit(anim3, 'terminer')).ok && anim3.etat.final.cloturee === true, 'débrief : partie arrêtée par la cloche');

  console.log('\n7 quater) Robots : une partie agitée tourne toute seule');
  const anim4 = await client('Animateur 4');
  const c4 = await emit(anim4, 'creer', { demo: true, news: 'tempete' });
  await emit(anim4, 'robots', { n: 6 });
  await emit(anim4, 'reglages', { delai: 10 });
  _test.forcerNews(c4.code, 'krach', 2);
  await emit(anim4, 'demarrer');
  await emit(anim4, 'lancerTour');
  for (let k = 0; k < 60 && !(anim4.etat.news && anim4.etat.annonces.length >= 2); k++) await pause(250);
  const e4 = anim4.etat;
  ok(e4.annonces.length >= 2 && e4.news && e4.news.type === 'impairsNeg',
    `les robots annoncent et la news tombe (${e4.annonces.length} annonces, ${e4.deals.length} deals, « ${e4.news && e4.news.titre} »)`);
  ok(e4.joueurs.every((j) => j.dealsTour <= 6), 'aucun robot ne dépasse 6 contrats');
  await emit(anim4, 'arreter');
  ok((await emit(anim4, 'reveler')).ok, 'révélation après le krach');
  await pause(60);
  verifierGains(anim4.etat.historique[0], anim4.etat.deals, 'gains corrects après le krach');

  console.log('\n8) Le créateur joue aussi (« chef »)');
  const chef = await client('Chef');
  const cc = await emit(chef, 'creer', { demo: false, joue: true, nom: 'Zoé' });
  ok(cc.ok && cc.role === 'joueur', 'salle créée par un joueur qui joue aussi');
  ok(!(await emit(chef, 'creer', { joue: true, nom: '' })).ok, 'pseudo obligatoire pour jouer');
  const invites = [];
  for (const nom of ['Paul', 'Rita', 'Yann']) {
    const s = await client(nom);
    await emit(s, 'rejoindre', { code: cc.code, nom });
    invites.push(s);
  }
  ok(!(await emit(invites[0], 'demarrer')).ok, 'un joueur ordinaire ne peut pas lancer la partie');
  ok(!(await emit(chef, 'exclure', { joueurId: cc.id })).ok, 'le chef ne peut pas s’exclure');
  ok((await emit(chef, 'demarrer')).ok, 'le chef lance la partie (4 joueurs, lui compris)');
  await pause(100);
  ok(Number.isInteger(chef.etat.moi.carte) && chef.etat.moi.chef === true, `le chef reçoit sa carte (${chef.etat.moi.carte})`);
  ok(!JSON.stringify(chef.etat.joueurs).includes('position'), 'le chef ne voit pas les positions des autres');
  ok((await emit(chef, 'lancerTour')).ok, 'le chef lance le tour');
  await pause(80);
  ok(chef.etat.parole.total === 4 && chef.etat.parole.ordre.some((x) => x.id === cc.id), 'le chef est dans l’ordre de parole');
  ok((await emit(chef, 'arreter')).ok && (await emit(chef, 'reveler')).ok, 'le chef arrête et révèle');

  console.log('\n9) Audit anti-triche de TOUS les messages reçus');
  let messages = 0;
  for (const s of clients) {
    for (const e of s.etats) {
      messages++;
      const revele = e.phase === 'revelation' || e.phase === 'fin';
      (function parcourir(v, chemin) {
        if (v === null || typeof v !== 'object') return;
        for (const [k, val] of Object.entries(v)) {
          const p = chemin ? chemin + '.' + k : k;
          if (['carte', 'cartes', 'somme', 'enseigne'].includes(k)) {
            const autorise = p === 'moi.carte' || p === 'moi.enseigne' || /^historique\.\d+\./.test(p);
            assert.ok(autorise, `fuite possible : « ${p} » reçu par ${s.nom}`);
          }
          parcourir(val, p);
        }
      })(e, '');
      for (const hh of e.historique) {
        assert.ok(hh.tour < e.tour || (hh.tour === e.tour && revele), `somme du tour ${hh.tour} envoyée trop tôt à ${s.nom}`);
      }
      if (e.role === 'animateur') assert.ok(!('moi' in e), 'l’animateur ne reçoit pas de carte');
    }
  }
  ok(messages > 50, `${messages} messages contrôlés : aucune carte d’un autre joueur ni somme avant la révélation`);

  for (const s of clients) s.disconnect();
  await fermer();
  console.log(`\n✅ ${reussis} vérifications réussies.\n`);
  process.exit(0);
}

main().catch((e) => {
  console.error('\n❌ ÉCHEC :', e.message);
  process.exit(1);
});
