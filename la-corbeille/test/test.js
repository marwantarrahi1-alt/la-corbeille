'use strict';
/*
 * Test automatique de La Corbeille : lance « npm test ».
 * Il démarre un serveur, simule un animateur et 5 joueurs, joue 2 tours et vérifie :
 *  - l'anti-triche : AUCUN message reçu avant une révélation ne contient la carte d'un autre ou la somme ;
 *  - la validation des entrées (prix, pseudos, HTML) ;
 *  - le tour de parole (chacun annonce à son tour, les autres répondent Deal ou Passe) ;
 *  - 3 deals au plus par annonce (jamais un 4e) ;
 *  - la limite de position ±3 ;
 *  - le calcul des gains ;
 *  - la reconnexion avec le même identifiant.
 */
const assert = require('assert');
const { io } = require('socket.io-client');
const { demarrerServeur } = require('../server');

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

  console.log('\n2) Tour 1 : distribution et anti-triche');
  ok(!(await emit(anim, 'reglages', { tours: 2, delai: 12 })).ok, 'temps de réponse non prévu (12 s) refusé');
  ok((await emit(anim, 'reglages', { tours: 2, delai: 30 })).ok, 'réglages : 2 tours, 30 s pour répondre');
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
  ok(!(await emit(anim, 'reveler')).ok, 'impossible de révéler avant la fin du tour');

  console.log('\n3) Tour de parole : annonce, validation, 3 deals au plus par annonce');
  ok(!(await emit(A, 'offre', { achat: 50, vente: 55 })).ok, 'annonce refusée tant que le tour n’est pas lancé');
  ok((await emit(anim, 'lancerTour')).ok, 'tour lancé');
  await pause(100);
  const p0 = A.etat.parole;
  ok(p0 && p0.total === 5 && p0.ordre.length === 5 && p0.index === 0 && p0.etape === 'annonce',
    `ordre de parole tiré au hasard (${p0.ordre.map((x) => x.nom).join(' → ')})`);
  ok(p0.duree === 60000 && p0.reste > 55000 && p0.reste <= 60000 && p0.essai === 1 && p0.essaisMax === 3,
    'minuteur : 60 s pour annoncer (2 × 30 s), essai 1/3');
  const parId = new Map(joueurs.map((s) => [s.id, s]));
  const ordre = p0.ordre.map((x) => parId.get(x.id));
  const [S1, S2, S3, S4, X] = ordre; // X parle en dernier
  ok(!(await emit(S2, 'offre', { achat: 40, vente: 45 })).ok, 'un joueur ne peut pas annoncer avant son tour');
  for (const mauvais of [0, 201, 3.5, 'abc', '12a', -4, null]) {
    const r = await emit(S1, 'offre', { achat: mauvais, vente: 50 });
    ok(!r.ok, `prix invalide refusé : ${JSON.stringify(mauvais)}`);
  }
  ok(!(await emit(S1, 'offre', { achat: 40 })).ok, 'il faut annoncer un prix d’achat ET un prix de vente');
  ok(!(await emit(S1, 'offre', { achat: 60, vente: 55 })).ok, 'fourchette incohérente refusée (achat ≥ vente)');
  ok((await emit(S1, 'passer')).ok === false, 'pas de « Passe » avant une annonce');
  ok((await emit(S1, 'offre', { achat: 40, vente: 45 })).ok, `${S1.nom} annonce 40 – 45`);
  await pause(100);
  ok(S2.etat.parole.etape === 'reponses', 'les autres peuvent maintenant répondre');
  ok(!(await emit(S1, 'offre', { achat: 41, vente: 46 })).ok, 'on n’annonce qu’une fois');
  const achatS1 = S2.etat.offres.find((o) => o.cote === 'achat');
  const venteS1 = S2.etat.offres.find((o) => o.cote === 'vente');
  ok(achatS1 && venteS1 && venteS1.nom === S1.nom, 'l’annonce est visible chez les autres avec le pseudo');
  ok(!(await emit(S1, 'accepter', { offreId: venteS1.id })).ok, 'on ne peut pas accepter sa propre annonce');
  ok(!(await emit(S1, 'annuler', { offreId: venteS1.id })).ok, 'une annonce ne peut pas être retirée');

  const [r1, r2] = await Promise.all([
    emit(S2, 'accepter', { offreId: achatS1.id }),
    emit(S3, 'accepter', { offreId: achatS1.id }),
  ]);
  ok(r1.ok && r2.ok, 'deux joueurs prennent le même prix : 2 deals (jusqu’à 3 par annonce)');
  await pause(60);
  ok(S4.etat.parole.dealsRecus === 2 && S4.etat.parole.dealsMax === 3, 'tout le monde voit « 2 deals sur 3 »');
  ok(!(await emit(S2, 'accepter', { offreId: venteS1.id })).ok, 'une seule réponse par joueur et par annonce');
  ok((await emit(X, 'accepter', { offreId: venteS1.id })).ok, `${X.nom} achète à ${S1.nom} (3e deal)`);
  const quatrieme = await emit(S4, 'accepter', { offreId: venteS1.id });
  ok(!quatrieme.ok, `4e deal refusé : 3 deals maximum par annonce (« ${quatrieme.erreur} »)`);
  await pause(80);
  ok(S1.etat.moi.position === 1 && S2.etat.moi.position === -1 && S3.etat.moi.position === -1 && X.etat.moi.position === 1,
    'positions mises à jour');
  ok(S1.etat.parole.index === 1 && S1.etat.parole.etape === 'annonce',
    `${S1.nom} a reçu 3 deals : la parole passe au joueur suivant`);

  console.log('\n4) Limite de position ±3');
  // X achète à S2 puis à S3 : il atteint +3.
  for (const [orateur, prix] of [[S2, 46], [S3, 47]]) {
    ok((await emit(orateur, 'offre', { achat: prix - 5, vente: prix })).ok, `${orateur.nom} annonce ${prix - 5} – ${prix}`);
    await pause(60);
    const v = X.etat.offres.find((o) => o.cote === 'vente');
    ok((await emit(X, 'accepter', { offreId: v.id })).ok, `${X.nom} achète à ${prix}`);
    for (const s of ordre) if (s !== orateur && s !== X) await emit(s, 'passer');
    await pause(60);
  }
  ok(X.etat.moi.position === 3, `${X.nom} est à +3`);
  ok((await emit(S4, 'offre', { achat: 43, vente: 48 })).ok, `${S4.nom} annonce 43 – 48`);
  await pause(60);
  const refus = await emit(X, 'accepter', { offreId: X.etat.offres.find((o) => o.cote === 'vente').id });
  ok(!refus.ok && /Limite/.test(refus.erreur), `${X.nom} à +3 ne peut plus acheter : « ${refus.erreur} »`);

  console.log('\n5) Reconnexion');
  const avant = X.etat.moi;
  X.disconnect();
  const X2 = await client(X.nom + ' (rechargé)');
  const rep = await emit(X2, 'reprendre', { role: 'joueur', code, jeton: X.jeton });
  await pause(100);
  ok(rep.ok && X2.etat.moi.id === avant.id && X2.etat.moi.carte === avant.carte && X2.etat.moi.position === 3 && X2.etat.mesDeals.length === 3,
    `${X.nom} revient avec sa carte, sa position et ses deals`);
  ok(!(await emit(X2, 'reprendre', { role: 'animateur', code, jeton: X.jeton })).ok, 'un joueur ne peut pas se faire passer pour l’animateur');
  for (const s of [S1, S2, S3, X2]) await emit(s, 'passer');
  await pause(60);
  const pe = S4.etat.parole;
  ok(pe.index === 3 && pe.etape === 'annonce' && pe.essai === 2 && pe.precedent && pe.precedent.achat === 43,
    `personne n’a pris : ${S4.nom} retente (essai 2/3, anciens prix gardés)`);
  ok(!(await emit(S1, 'renoncer')).ok, 'seul celui qui a la parole peut passer son tour');
  ok((await emit(S4, 'renoncer')).ok, `${S4.nom} passe son tour`);
  await pause(60);
  ok(X2.etat.parole.index === 4 && X2.etat.parole.id === X2.etat.moi.id && X2.etat.parole.essai === 1, `c’est à ${X.nom}`);
  const bloque = await emit(X2, 'offre', { achat: 40, vente: 50 });
  ok(!bloque.ok && /Limite/.test(bloque.erreur), `à +3, il ne peut annoncer qu’un prix de vente : « ${bloque.erreur} »`);
  ok((await emit(X2, 'offre', { vente: 50 })).ok, `${X.nom} annonce seulement « je vends à 50 »`);
  for (const s of [S1, S2, S3, S4]) await emit(s, 'passer');
  await pause(60);
  ok(X2.etat.parole.essai === 2, 'toujours personne : essai 2');
  ok((await emit(X2, 'offre', { vente: 48 })).ok, `${X.nom} baisse son prix à 48`);
  for (const s of [S1, S2, S3, S4]) await emit(s, 'passer');
  await pause(60);
  ok(X2.etat.parole.essai === 3, 'essai 3');
  ok((await emit(X2, 'offre', { vente: 47 })).ok, `${X.nom} baisse encore : 47`);
  for (const s of [S1, S2, S3, S4]) await emit(s, 'passer');
  await pause(100);
  ok(S1.etat.phase === 'stop', 'après 3 essais, la parole passe ; tout le monde a parlé : « Stop ! » automatique');

  console.log('\n6) Stop, révélation et calcul des gains');
  ok(!(await emit(S2, 'offre', { achat: 30, vente: 35 })).ok, 'plus aucune annonce après « Stop ! »');
  ok((await emit(anim, 'reveler')).ok, 'révélation');
  await pause(100);
  const hist = S2.etat.historique[0];
  const sommeAttendue = Object.values(cartes).reduce((s, v) => s + v, 0);
  ok(hist.somme === sommeAttendue, `la somme vaut bien la somme des cartes (${hist.somme})`);
  ok(hist.cartes.every((c) => ['coeur', 'carreau', 'trefle', 'pique'].includes(c.enseigne)), 'à la révélation, chaque carte a sa couleur');
  const deals = anim.etat.deals;
  const gainsAttendus = {};
  for (const d of deals) {
    gainsAttendus[d.acheteurId] = (gainsAttendus[d.acheteurId] || 0) + (hist.somme - d.prix);
    gainsAttendus[d.vendeurId] = (gainsAttendus[d.vendeurId] || 0) + (d.prix - hist.somme);
  }
  for (const g of hist.gains) assert.strictEqual(g.gain, gainsAttendus[g.id] || 0, 'gain de ' + g.nom);
  ok(true, `gains corrects pour les ${hist.gains.length} joueurs (achat = S − P, vente = P − S)`);
  ok(hist.gains.reduce((s, g) => s + g.gain, 0) === 0, 'la somme des gains est nulle (jeu à somme nulle)');

  console.log('\n7) Tour 2 et fin de partie');
  ok((await emit(anim, 'tourSuivant')).ok, 'tour suivant : nouvelles cartes');
  await pause(100);
  ok(X2.etat.moi.position === 0 && X2.etat.historique.length === 1, 'positions remises à zéro, tour 1 dans l’historique');
  await emit(anim, 'lancerTour');
  await pause(60);
  const actifs2 = [S1, S2, S3, S4, X2];
  const orateur2 = actifs2.find((s) => s.etat.moi.id === s.etat.parole.id);
  ok(!(await emit(orateur2, 'offre', { achat: 30, vente: 35, max: 4 })).ok, 'maximum de deals hors 1 à 3 refusé');
  ok((await emit(orateur2, 'offre', { achat: 30, vente: 35, max: 1 })).ok, `${orateur2.nom} annonce 30 – 35, 1 deal maximum`);
  await pause(60);
  ok(anim.etat.parole.dealsMax === 1, 'tout le monde voit « 1 deal maximum »');
  const [acheteur2, autre2] = actifs2.filter((s) => s !== orateur2);
  const offreV = acheteur2.etat.offres.find((o) => o.cote === 'vente');
  ok((await emit(acheteur2, 'accepter', { offreId: offreV.id })).ok, 'un deal au tour 2');
  ok(!(await emit(autre2, 'accepter', { offreId: offreV.id })).ok, 'un 2e deal est refusé : l’annonce ne voulait qu’1 deal');
  await pause(60);
  ok(anim.etat.parole.index === 1, 'annonce complète : la parole passe au joueur suivant');
  ok((await emit(anim, 'suivant')).ok, 'l’animateur peut passer au joueur suivant');
  await pause(60);
  ok(anim.etat.parole.index === 2, 'la parole est passée au joueur suivant');
  await emit(anim, 'arreter');
  await emit(anim, 'reveler');
  ok(!(await emit(anim, 'tourSuivant')).ok, 'pas de 3e tour quand la partie en compte 2');
  ok((await emit(anim, 'terminer')).ok, 'partie terminée');
  await pause(100);
  const f = anim.etat.final;
  const compte = {};
  for (const l of f.classement) compte[l.nom] = l.nbDeals;
  const maxDeals = Math.max(...Object.values(compte));
  const teneursAttendus = Object.keys(compte).filter((n) => compte[n] === maxDeals).sort();
  ok(f && f.classement.length === 5 && f.prix.trader.noms.length >= 1 &&
    JSON.stringify(f.prix.teneur.noms.slice().sort()) === JSON.stringify(teneursAttendus),
    `classement et prix calculés (Teneur de marché : ${f.prix.teneur.noms.join(', ')})`);
  // S1 reste connecté (X, lui, a été déconnecté au point 5) : sinon la réponse n'arriverait jamais.
  ok((await emit(S1, 'regle', { texte: 'Je coupe après 2 pertes <script>' })).ok, 'un joueur enregistre sa règle');
  await pause(100);
  ok(anim.etat.regles.some((r) => r.nom === S1.nom && !r.regle.includes('<')), 'l’animateur voit la règle (HTML retiré)');
  const exp = await emit(anim, 'exporter');
  ok(exp.ok && exp.deals.length === deals.length + 1, 'export : tous les deals sont présents');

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
