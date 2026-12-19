/*
 * La Corbeille — code du navigateur.
 * Ce fichier ne décide de RIEN : il envoie les actions au serveur et affiche
 * l'état que le serveur renvoie (événement « etat »).
 * Tous les textes venant des joueurs sont affichés avec textContent : aucun HTML ne peut être injecté.
 */
(function () {
  'use strict';

  // ================================================================
  // Outils
  // ================================================================
  const $ = (id) => document.getElementById(id);
  function el(tag, classe, texte) {
    const n = document.createElement(tag);
    if (classe) n.className = classe;
    if (texte !== undefined && texte !== null) n.textContent = String(texte);
    return n;
  }
  function vider(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function fmtDecimal(n) { return Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 1 }); }
  function fmtSigne(n) {
    if (n === null || n === undefined) return '—';
    if (n > 0) return '+' + n;
    if (n < 0) return '−' + Math.abs(n);
    return '0';
  }
  function classeSigne(n) { return n > 0 ? 'pos' : n < 0 ? 'neg' : ''; }
  function fmtHeure(t) {
    return new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }
  function normCode(v) { return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); }
  function vibrer(motif) {
    if (!parametres.vibration) return;
    try { if (navigator.vibrate) navigator.vibrate(motif); } catch (e) { /* pas de vibration */ }
  }

  function toast(texte, type) {
    const t = el('div', 'toast ' + (type || ''), texte);
    $('toasts').appendChild(t);
    // En partie, une seule notification à la fois : la nouvelle remplace l'ancienne.
    const max = (typeof vueCourante === 'string' && /^v-(joueur|animateur)$/.test(vueCourante)) ? 1 : 2;
    while ($('toasts').children.length > max) $('toasts').firstChild.remove();
    setTimeout(() => t.classList.add('sortie'), 2800);
    setTimeout(() => t.remove(), 3200);
  }

  // ---------- Animations ----------
  const mouvementReduit = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /*
   * Intro au lancement : trois bougies de bourse poussent puis se retournent en cartes,
   * puis le logo et « Le jeu de La Corbeille » lettre par lettre. Un toucher la passe.
   */
  /** Graphique en bougies (fond de l'intro) : toujours le même, une baisse puis une forte remontée. */
  function dessinerFondBougies(svg) {
    if (!svg) return;
    const NS = 'http://www.w3.org/2000/svg';
    let graine = 3;
    const hasard = () => { graine = (graine * 16807) % 2147483647; return (graine - 1) / 2147483646; };
    const n = 30, bougies = [];
    let p = 78;
    for (let k = 0; k < n; k++) {
      const f = k / n;
      const derive = f < .35 ? -0.6 : f < .45 ? -3.2 : f < .8 ? 1.4 : 2.4;
      const o = p, c = o + derive + (hasard() - 0.5) * 5;
      bougies.push({ o, c, h: Math.max(o, c) + hasard() * 2.6, l: Math.min(o, c) - hasard() * 2.6 });
      p = c;
    }
    const min = Math.min(...bougies.map((b) => b.l)), max = Math.max(...bougies.map((b) => b.h));
    const y = (v) => 700 - (v - min) / (max - min) * 610;
    const pas = 330 / n;
    bougies.forEach((b, k) => {
      const x = 14 + k * pas + pas / 2;
      const coul = b.c >= b.o ? '#2fb35a' : '#e0313b';
      const meche = document.createElementNS(NS, 'line');
      [['x1', x], ['x2', x], ['y1', y(b.h)], ['y2', y(b.l)], ['stroke', coul], ['stroke-width', 1.6]].forEach(([a, v]) => meche.setAttribute(a, v));
      const corps = document.createElementNS(NS, 'rect');
      const haut = y(Math.max(b.o, b.c));
      [['x', x - pas * 0.31], ['y', haut], ['width', pas * 0.62], ['height', Math.max(1.5, y(Math.min(b.o, b.c)) - haut)], ['fill', coul]].forEach(([a, v]) => corps.setAttribute(a, v));
      svg.append(meche, corps);
    });
  }

  (function intro() {
    const i = $('intro');
    if (!i) return;
    // On saute l'intro seulement si la page va directement dans une salle (lien, rechargement en partie).
    const q = new URLSearchParams(location.search);
    let enPartie = q.has('salle') || q.has('anim');
    try {
      const sess = JSON.parse(localStorage.getItem('corbeille-session-v1') || '{}');
      if (sess && sess.dernier && sess[sess.dernier]) enPartie = true;
    } catch (e) { /* navigation privée */ }
    if (enPartie || mouvementReduit()) { i.remove(); return; }
    // L'accueil attend la fin de l'intro pour faire sa propre entrée.
    document.documentElement.classList.add('intro-joue');
    const nom = i.querySelector('.intro-nom');
    const texte = nom.textContent;
    vider(nom);
    [...texte].forEach((c, k) => {
      const lettre = el('span', 'lettre', c === ' ' ? ' ' : c);
      lettre.style.animationDelay = (2750 + k * 45) + 'ms';
      nom.appendChild(lettre);
    });
    dessinerFondBougies($('intro-fond'));
    let partie = false;
    const partir = () => {
      if (partie) return;
      partie = true;
      i.classList.add('part');
      document.documentElement.classList.remove('intro-joue');
      setTimeout(() => i.remove(), 560);
    };
    i.addEventListener('click', partir); // on entre dans le jeu en touchant l'écran
  })();

  /** Tampon « DEAL ! » au centre de l'écran. */
  let minuteurTampon = null;
  function tamponDeal(d) {
    tampon('DEAL\u202F!', d.sens === 'achat' ? `Tu achètes à ${d.prix}` : `Tu vends à ${d.prix}`, d.sens === 'vente' ? 'vente' : 'achat');
  }
  function tampon(titre, detail, classe) {
    const t = $('tampon');
    t.querySelector('.tampon-titre').textContent = titre;
    $('tampon-detail').textContent = detail;
    t.className = 'tampon ' + classe;
    void t.offsetWidth; // relance l'animation même si un deal suit de près
    t.classList.add('joue');
    clearTimeout(minuteurTampon);
    minuteurTampon = setTimeout(() => t.classList.add('cache'), 1600);
  }

  /** Pluie de confettis rouges, bleus et noirs. */
  function confettis(n) {
    if (mouvementReduit()) return;
    const couleurs = ['#1c6fae', '#c0392b', '#f4bf26', '#5bb8e0', '#0b0d10'];
    const zone = el('div', 'confettis');
    for (let i = 0; i < n; i++) {
      const c = document.createElement('i');
      c.style.left = (Math.random() * 100) + '%';
      c.style.background = couleurs[i % couleurs.length];
      c.style.setProperty('--dx', Math.round((Math.random() * 2 - 1) * 140) + 'px');
      c.style.setProperty('--r', Math.round(360 + Math.random() * 720) + 'deg');
      c.style.animationDelay = (Math.random() * 0.4).toFixed(2) + 's';
      c.style.animationDuration = (1.8 + Math.random() * 1.4).toFixed(2) + 's';
      if (i % 3 === 0) { c.style.width = '10px'; c.style.height = '10px'; c.style.borderRadius = '50%'; }
      zone.appendChild(c);
    }
    document.body.appendChild(zone);
    setTimeout(() => zone.remove(), 4000);
  }

  /** Pluie de billets et de pièces : l'annonce a reçu tous ses deals. */
  function pluieArgent(n, titre, sous) {
    document.querySelectorAll('.argent').forEach((z) => z.remove());
    const zone = el('div', 'argent');
    const bandeau = el('div', 'argent-titre');
    bandeau.appendChild(el('strong', null, titre));
    bandeau.appendChild(el('span', null, sous));
    zone.appendChild(bandeau);
    if (!mouvementReduit()) {
      for (let i = 0; i < n; i++) {
        const piece = i % 4 === 3;
        const chute = el('i', piece ? 'piece' : 'billet');
        const papier = el('span', 'papier');
        if (!piece) papier.appendChild(el('b', null, '100'));
        chute.appendChild(papier);
        chute.style.left = (Math.random() * 96).toFixed(1) + '%';
        chute.style.setProperty('--dx', Math.round((Math.random() * 2 - 1) * 90) + 'px');
        chute.style.setProperty('--r', Math.round((Math.random() * 2 - 1) * 200) + 'deg');
        chute.style.animationDelay = (Math.random() * 1.1).toFixed(2) + 's';
        chute.style.animationDuration = (1.9 + Math.random() * 1.3).toFixed(2) + 's';
        papier.style.animationDelay = (-Math.random()).toFixed(2) + 's';
        zone.appendChild(chute);
      }
    }
    document.body.appendChild(zone);
    setTimeout(() => zone.remove(), 4300);
  }

  /** Compte de 0 jusqu'à « cible » (ease-out), puis appelle fin(). */
  function compter(elNombre, cible, duree, format, fin) {
    const debut = performance.now();
    (function pas(t) {
      const p = Math.min(1, (t - debut) / duree);
      elNombre.textContent = format(Math.round(cible * (1 - Math.pow(1 - p, 3))));
      if (p < 1) requestAnimationFrame(pas); else if (fin) fin();
    })(debut);
  }

  /** Fait « battre » un nombre (dernier prix quand un deal tombe). */
  function battre(elNombre) {
    elNombre.classList.remove('battement');
    void elNombre.offsetWidth;
    elNombre.classList.add('battement');
  }
  const dealsComptes = {}; // nombre de deals déjà affichés, par écran

  let minuteurAnnonce = null;
  let finAnnonce = 0; // heure (ms) à laquelle la grande annonce en cours disparaît
  /** Temps restant avant la fin de la grande annonce (STOP, Tour…) : les animations suivantes attendent. */
  const resteAnnonce = () => Math.max(0, finAnnonce - Date.now());
  function effacerEffets() {
    document.querySelectorAll('.cb-volant').forEach((x) => x.remove());
    clearTimeout(minuteurAnnonce);
    finAnnonce = 0;
    delete document.documentElement.dataset.annonce;
    $('annonce').classList.remove('visible');
    $('tampon').classList.add('cache');
    document.querySelectorAll('.confettis, .argent').forEach((z) => z.remove());
  }
  /** Grande annonce plein écran : un petit sur-titre, un énorme titre, une ligne dessous. */
  function annonceRiche(sur, titre, sous, type, duree) {
    const a = $('annonce');
    vider(a);
    const boite = el('div', 'annonce-boite');
    if (sur) boite.appendChild(el('div', 'annonce-sur', sur));
    boite.appendChild(el('div', 'annonce-titre', titre));
    if (sous) boite.appendChild(el('div', 'annonce-sous', sous));
    a.appendChild(boite);
    a.className = 'annonce riche ' + (type || '');
    void a.offsetWidth;
    a.classList.add('visible');
    clearTimeout(minuteurAnnonce);
    // Tant que l'annonce est là, l'écran derrière reste caché (le CSS lit html[data-annonce]) :
    // rien ne se mélange, puis l'écran suivant apparaît quand l'annonce s'en va.
    if (type) document.documentElement.dataset.annonce = type;
    minuteurAnnonce = setTimeout(() => {
      a.classList.remove('visible');
      delete document.documentElement.dataset.annonce;
    }, duree || 2200);
    finAnnonce = Date.now() + (duree || 2200) + 250;
    if (type === 'stop' && !mouvementReduit()) {
      const app = $('app');
      app.classList.remove('secousse');
      void app.offsetWidth;
      app.classList.add('secousse');
    }
  }
  function annonce(texte, type) {
    const a = $('annonce');
    a.textContent = texte;
    a.className = 'annonce ' + (type || '');
    void a.offsetWidth; // relance la transition
    a.classList.add('visible');
    clearTimeout(minuteurAnnonce);
    minuteurAnnonce = setTimeout(() => a.classList.remove('visible'), 2400);
    finAnnonce = Date.now() + 2650;
  }

  // ================================================================
  // Session (localStorage) : permet de revenir dans sa salle après un rechargement
  // ================================================================
  const CLE_SESSION = 'corbeille-session-v1';
  function lireSession() {
    try { return JSON.parse(localStorage.getItem(CLE_SESSION)) || {}; } catch (e) { return {}; }
  }
  function sauverSession() {
    try { localStorage.setItem(CLE_SESSION, JSON.stringify(session)); } catch (e) { /* navigation privée */ }
  }

  const params = new URLSearchParams(location.search);
  const DEMO_URL = params.get('demo') === '1';

  // Paramètres de l'accueil, gardés sur l'appareil.
  const CLE_PARAMETRES = 'corbeille-parametres-v1';
  const PARAMETRES_DEFAUT = { partie: 't3', news: 'calme', vibration: true, demo: false, sombre: false };
  // Libellés des réglages de partie (les valeurs sont vérifiées par le serveur).
  const LIB_PARTIE = { t3: '3 tours', t5: '5 tours', t10: '10 tours', d15: '15 minutes', d30: '30 minutes', d60: '1 heure' };
  const LIB_NEWS = { calme: 'Calme (sans news)', agite: 'Agité (Flash info)', tempete: 'Tempête (beaucoup de news)' };
  const CHOIX_CONTRATS = [4, 6, 8, 10, 12];
  /** Remplit une liste déroulante : [[valeur, libellé], …] */
  function remplirChoix(select, choix) {
    vider(select);
    for (const [v, lib] of choix) {
      const o = el('option', null, lib);
      o.value = String(v);
      select.appendChild(o);
    }
  }
  const choixPartie = () => Object.entries(LIB_PARTIE);
  const choixNews = () => Object.entries(LIB_NEWS);
  const choixContrats = () => CHOIX_CONTRATS.map((n) => [n, n + ' contrats' + (n === 6 ? ' (par défaut)' : '')]);
  /** « 2 / 5 » pour une partie en 5 tours, « 2 » pour une partie à durée. */
  const fmtTour = (e) => (e.nbTours ? `${e.tour} / ${e.nbTours}` : String(e.tour));
  /** Plus de tour après celui-ci ? (dernier tour prévu, ou marché clôturé par le couperet) */
  const dernierTour = (e) => (e.nbTours ? e.tour >= e.nbTours : !!(e.chrono && e.chrono.cloturee));
  function lireParametres() {
    try { return Object.assign({}, PARAMETRES_DEFAUT, JSON.parse(localStorage.getItem(CLE_PARAMETRES)) || {}); }
    catch (e) { return Object.assign({}, PARAMETRES_DEFAUT); }
  }
  let parametres = lireParametres();
  function appliquerTheme() {
    document.documentElement.classList.toggle('sombre', parametres.sombre === true);
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', parametres.sombre ? '#0e1319' : '#ffffff');
  }
  appliquerTheme();
  function modeTest() { return DEMO_URL || parametres.demo === true; }
  let session = lireSession(); // { joueur: {code, jeton}, animateur: {code, jeton}, dernier: 'joueur'|'animateur' }
  let etat = null;
  let vueCourante = 'v-accueil';
  let lienCharge = null;
  const animations = new Set(); // révélations déjà animées
  let dealsVus = null; // pour faire clignoter les nouveaux deals au tableau
  let derniereCarte = null;
  let cleVu = null; // carte déjà signalée « vue » au serveur
  let carteRetournee = false; // le joueur a-t-il retourné sa carte ?
  let carteDejaVue = false; // l'a-t-il déjà découverte ce tour-ci ? (sinon elle s'affiche en grand)
  let minuteurEffet = null;
  let ongletFin = 'f-o-classement';

  function majUrl(role, code) {
    const u = new URL(location.href);
    u.search = '';
    if (role === 'animateur') u.searchParams.set('anim', code);
    if (role === 'joueur') u.searchParams.set('salle', code);
    if (DEMO_URL) u.searchParams.set('demo', '1');
    history.replaceState(history.state, '', u.pathname + u.search);
  }

  // --- Bouton « retour » du téléphone ou du navigateur ---
  // Dès qu'on quitte l'accueil, on ajoute une étape dans l'historique : le geste « retour »
  // revient alors dans le jeu au lieu de faire quitter le site.
  let retourEnCours = false;
  function etapeAjoutee() { return !!(history.state && history.state.corbeille); }

  function afficher(vue) {
    if (vue === vueCourante) return;
    if (vue !== 'v-accueil' && !etapeAjoutee()) history.pushState({ corbeille: 1 }, '', location.href);
    document.querySelectorAll('.vue').forEach((v) => v.classList.toggle('cache', v.id !== vue));
    vueCourante = vue;
    window.scrollTo(0, 0);
  }

  function allerAccueil() {
    etat = null;
    $('resultat').classList.add('cache');
    majUrl(null, null);
    afficher('v-accueil');
    if (etapeAjoutee()) { retourEnCours = true; history.back(); }
  }

  window.addEventListener('popstate', () => {
    if (retourEnCours) { retourEnCours = false; majUrl(null, null); return; }
    const garder = () => history.pushState({ corbeille: 1 }, '', location.href);
    switch (vueCourante) {
      case 'v-regles':
      case 'v-parametres':
      case 'v-rejoindre':
      case 'v-creer':
        allerAccueil();
        break;
      case 'v-fin':
        quitter();
        break;
      case 'v-attente':
        if (confirm('Quitter la salle ?')) quitter(); else garder();
        break;
      case 'v-anim':
        if (etat && etat.phase === 'attente') {
          if (confirm('Fermer la salle ? Les joueurs déjà connectés seront renvoyés à l’accueil.')) quitter(); else garder();
        } else {
          garder();
          toast('Partie en cours : utilise « Terminer la partie » pour arrêter.', 'erreur');
        }
        break;
      case 'v-joueur':
        garder();
        toast('Partie en cours : reste dans la salle jusqu’à la fin.', 'erreur');
        break;
      default:
        break;
    }
  });

  function afficherRejoindre(code) {
    etat = null;
    $('in-code').value = normCode(code);
    majTuilesCode();
    afficher('v-rejoindre');
    (code ? $('in-nom') : $('in-code')).focus();
  }

  // ================================================================
  // Connexion au serveur
  // ================================================================
  // Page ouverte sans le serveur (double-clic sur index.html, ou serveur arrêté) : on le dit clairement.
  if (typeof io === 'undefined') {
    const b = $('hors-ligne');
    b.textContent = 'Serveur introuvable : lance « npm start » puis ouvre http://localhost:3000 (pas le fichier index.html directement).';
    b.classList.remove('cache');
    document.querySelectorAll('#v-accueil .btn').forEach((x) => { x.disabled = true; });
    return;
  }
  const socket = io();
  let premiereConnexion = true;
  let minuteurHorsLigne = null;

  function signalerHorsLigne() {
    const b = $('hors-ligne');
    if (!b.classList.contains('cache')) return;
    b.textContent = 'Connexion au serveur perdue… reconnexion en cours';
    b.classList.remove('cache');
    clearTimeout(minuteurHorsLigne);
    minuteurHorsLigne = setTimeout(() => {
      b.textContent = 'Le serveur ne répond pas. Vérifie ta connexion internet, ou que le serveur est bien lancé (npm start).';
    }, 15000);
  }

  socket.on('connect', () => {
    clearTimeout(minuteurHorsLigne);
    $('hors-ligne').classList.add('cache');
    if (premiereConnexion) {
      premiereConnexion = false;
      demarrage();
    } else if (etat) {
      reprendre(etat.role, true); // retour après coupure réseau
    }
  });
  socket.on('disconnect', signalerHorsLigne);
  socket.on('connect_error', signalerHorsLigne);

  socket.on('etat', (e) => {
    etat = e;
    if (e.chrono) chronoRecu = { t: Date.now(), reste: e.chrono.resteAvantZone };
    const p = e.parole;
    finEtape = p && p.reste !== null && p.reste !== undefined ? Date.now() + p.reste : 0;
    dureeEtape = p && p.duree ? p.duree : 0;
    rendre();
    majMinuteurs();
  });

  // ---------- Minuteur (temps pour annoncer / répondre) ----------
  let finEtape = 0;
  let dureeEtape = 0;
  function majMinuteurs() {
    const reste = finEtape ? Math.max(0, finEtape - Date.now()) : 0;
    const sec = Math.ceil(reste / 1000);
    for (const id of ['j-minuteur', 'j-minuteur-offre', 'a-minuteur']) {
      const m = $(id);
      if (!m) continue;
      m.classList.toggle('cache', !finEtape);
      if (!finEtape) continue;
      m.querySelector('i').style.transform = `scaleX(${dureeEtape ? Math.min(1, reste / dureeEtape) : 0})`;
      m.querySelector('.minuteur-sec').textContent = sec + ' s';
      m.classList.toggle('urgent', sec <= 5);
    }
  }
  setInterval(majMinuteurs, 250);

  socket.on('annonce', (a) => {
    if (a.type === 'complete') {
      const pourMoi = !!(etat && etat.moi && etat.moi.id === a.auteurId);
      vibrer(pourMoi ? [60, 40, 60, 40, 140] : 40);
      return pluieArgent(pourMoi ? 56 : 36, pourMoi ? 'OBJECTIF REMPLI !' : 'ANNONCE COMPLÈTE !', a.texte);
    }
    if (a.type === 'stop') {
      document.documentElement.dataset.annonce = 'stop'; // l'écran « STOP » attend la fin de l'annonce
      const stop = () => {
        document.querySelectorAll('.argent').forEach((z) => z.remove()); // le STOP passe devant
        vibrer([120, 60, 120]);
        annonceRiche('Fin du tour', 'STOP\u202F!', 'Plus aucun deal possible', 'stop', 2300);
      };
      // La derni\u00E8re annonce vient d'\u00EAtre compl\u00E9t\u00E9e : on laisse tomber les billets 1,5 s avant le STOP.
      if (document.querySelector('.argent')) {
        const attente = 1500;
        finAnnonce = Date.now() + attente + 2300; // la r\u00E9v\u00E9lation attend aussi
        clearTimeout(minuteurAnnonce);
        minuteurAnnonce = setTimeout(stop, attente); // annul\u00E9 par effacerEffets() si le d\u00E9brief arrive
        return;
      }
      return stop();
    }
    if (a.type === 'news' && a.news) {
      // Flash info : la news s'affiche en grand chez tout le monde, puis reste rappelée à l'écran.
      vibrer([120, 60, 120, 60, 240]);
      document.querySelectorAll('.argent').forEach((z) => z.remove());
      return annonceRiche('Flash info' + (a.news.rare ? ' · rare' : ''), a.news.titre, a.news.effet, 'news ' + a.news.perso, 5500);
    }
    if (a.type === 'couperet') {
      document.querySelectorAll('.argent').forEach((z) => z.remove());
      vibrer([200, 80, 200, 80, 400]);
      return annonceRiche('Cloche de clôture', 'CLÔTURE', 'Le marché ferme : plus aucun deal', 'stop', 2600);
    }
    if (a.type === 'zone') {
      vibrer([150, 80, 150]);
      return annonceRiche('Attention', '3 min', 'Clôture du marché à tout moment…', 'tour', 2600);
    }
    if (a.type === 'table') {
      vibrer(40);
      return annonceRiche('Tour de table', `${a.table} / ${a.tables}`, 'Ajuste tes prix !', 'tour', 1500);
    }
    if (a.type === 'alerte') vibrer(250);
    annonce(a.texte, a.type);
  });

  socket.on('atoi', (d) => {
    vibrer([200, 80, 200]); // le bandeau et le cadre vert disent déjà « c'est à toi »
  });

  socket.on('mondeal', (d) => {
    vibrer([60, 40, 60]);
    if (d.sens) tamponDeal(d); // le tampon suffit, pas de notification en plus
    else toast(d.texte, 'deal');
  });

  socket.on('exclu', (d) => {
    delete session.joueur;
    if (session.dernier === 'joueur') delete session.dernier;
    sauverSession();
    allerAccueil();
    toast(d.texte, 'erreur');
  });

  function demarrage() {
    $('demo-note').classList.toggle('cache', !modeTest());
    const salle = normCode(params.get('salle'));
    const anim = normCode(params.get('anim'));
    if (anim && session.animateur && session.animateur.code === anim) return reprendre('animateur');
    if (salle) {
      if (session.joueur && session.joueur.code === salle) return reprendre('joueur');
      return afficherRejoindre(salle);
    }
    if (!anim && session.dernier && session[session.dernier]) return reprendre(session.dernier);
    allerAccueil();
  }

  function reprendre(role, silencieux) {
    const s = session[role];
    if (!s) { allerAccueil(); return; }
    socket.emit('reprendre', { role, code: s.code, jeton: s.jeton }, (rep) => {
      if (rep && rep.ok) {
        session.dernier = role;
        sauverSession();
        majUrl(role, s.code);
        chargerLien(s.code);
        return;
      }
      delete session[role];
      if (session.dernier === role) delete session.dernier;
      sauverSession();
      if (!silencieux) toast((rep && rep.erreur) || 'Impossible de revenir dans la salle.', 'erreur');
      if (role === 'joueur') afficherRejoindre(s.code); else allerAccueil();
    });
  }

  function chargerLien(code) {
    if (lienCharge === code) return;
    lienCharge = code;
    fetch('/api/lien?salle=' + encodeURIComponent(code))
      .then((r) => r.json())
      .then((d) => {
        if (!d.svg) return;
        $('a-qr').innerHTML = d.svg; // SVG généré par notre serveur (bibliothèque qrcode)
        $('a-lien').textContent = d.url;
        $('att-qr').innerHTML = d.svg;
        $('att-lien').textContent = d.url;
      })
      .catch(() => { lienCharge = null; });
  }

  // ================================================================
  // Actions
  // ================================================================
  const CLE_PSEUDO = 'corbeille-pseudo-v1';

  // --- Personnages (photo de profil), dessinés dans avatars.js ---
  const CLE_AVATAR = 'corbeille-avatar-v1';
  const NB_AVATARS = window.AVATARS.length;
  let monAvatar = Math.floor(Math.random() * NB_AVATARS);
  try {
    const v = localStorage.getItem(CLE_AVATAR);
    if (v !== null && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) < NB_AVATARS) monAvatar = Number(v);
  } catch (e) { /* navigation privée */ }
  /** Met (ou garde) le dessin du personnage n dans l'élément cible. */
  function poserAvatar(cible, n) {
    const cle = String(n);
    if (cible.dataset.av === cle) return;
    cible.dataset.av = cle;
    cible.innerHTML = window.avatarSVG(n); // dessin fixe de avatars.js, aucune donnée de joueur
  }
  function avatarEl(n, classe) {
    const s = el('span', 'avatar' + (classe ? ' ' + classe : ''));
    poserAvatar(s, n);
    return s;
  }
  const avatarDe = (id) => {
    const j = etat && etat.joueurs.find((x) => x.id === id);
    return j && Number.isInteger(j.avatar) ? j.avatar : 0;
  };
  function construireChoixAvatar(box) {
    vider(box);
    const tete = el('div', 'ca-tete');
    const apercu = el('div', 'ca-apercu');
    const infos = el('div', 'ca-infos');
    infos.appendChild(el('div', 'ca-nom'));
    infos.appendChild(el('div', 'ca-devise'));
    const hasard = el('button', 'btn btn-contour btn-petit ca-hasard', 'Au hasard');
    hasard.type = 'button';
    hasard.addEventListener('click', () => {
      let n = monAvatar;
      while (n === monAvatar) n = Math.floor(Math.random() * NB_AVATARS);
      choisirAvatar(n);
    });
    infos.appendChild(hasard);
    tete.appendChild(apercu);
    tete.appendChild(infos);
    box.appendChild(tete);
    const grille = el('div', 'ca-grille');
    grille.setAttribute('role', 'radiogroup');
    grille.setAttribute('aria-label', 'Choisis ton personnage');
    window.AVATARS.forEach((a, i) => {
      const b = el('button', 'ca-choix');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', a.nom);
      b.innerHTML = window.avatarSVG(i);
      b.addEventListener('click', () => choisirAvatar(i));
      grille.appendChild(b);
    });
    box.appendChild(grille);
  }
  function majChoixAvatar(anime) {
    document.querySelectorAll('[data-avatar-picker]').forEach((box) => {
      const apercu = box.querySelector('.ca-apercu');
      poserAvatar(apercu, monAvatar);
      if (anime && !mouvementReduit()) { apercu.classList.remove('pop'); void apercu.offsetWidth; apercu.classList.add('pop'); }
      box.querySelector('.ca-nom').textContent = window.AVATARS[monAvatar].nom;
      box.querySelector('.ca-devise').textContent = window.AVATARS[monAvatar].devise || '';
      box.querySelectorAll('.ca-choix').forEach((b, i) => {
        b.classList.toggle('actif', i === monAvatar);
        b.setAttribute('aria-checked', i === monAvatar ? 'true' : 'false');
      });
    });
  }
  function choisirAvatar(n) {
    monAvatar = n;
    try { localStorage.setItem(CLE_AVATAR, String(n)); } catch (e) { /* navigation privée */ }
    majChoixAvatar(true);
    vibrer(15);
  }
  document.querySelectorAll('[data-avatar-picker]').forEach(construireChoixAvatar);
  majChoixAvatar(false);
  function majFormCreer() {
    const joue = $('in-joue').checked;
    $('zone-nom-chef').classList.toggle('cache', !joue);
    $('creer-aide').classList.toggle('cache', joue);
  }
  $('btn-creer').addEventListener('click', () => {
    try { $('in-nom-chef').value = localStorage.getItem(CLE_PSEUDO) || ''; } catch (e) { /* navigation privée */ }
    majFormCreer();
    majApercuCreer();
    afficher('v-creer');
    if ($('in-joue').checked && !$('in-nom-chef').value) $('in-nom-chef').focus();
  });
  $('in-joue').addEventListener('change', majFormCreer);
  $('form-creer').addEventListener('submit', (e) => {
    e.preventDefault();
    const joue = $('in-joue').checked;
    const nom = $('in-nom-chef').value.trim();
    if (joue && !nom) return toast('Choisis un pseudo.', 'erreur');
    socket.emit('creer', { demo: modeTest(), partie: parametres.partie, news: parametres.news, joue, nom, avatar: monAvatar }, (rep) => {
      if (!rep || !rep.ok) return toast((rep && rep.erreur) || 'Erreur', 'erreur');
      if (rep.role === 'joueur') {
        try { localStorage.setItem(CLE_PSEUDO, nom); } catch (err) { /* navigation privée */ }
        session.joueur = { code: rep.code, jeton: rep.jeton };
        session.dernier = 'joueur';
        sauverSession();
        majUrl('joueur', rep.code);
      } else {
        session.animateur = { code: rep.code, jeton: rep.jeton };
        session.dernier = 'animateur';
        sauverSession();
        majUrl('animateur', rep.code);
      }
      chargerLien(rep.code);
    });
  });

  $('btn-aller-rejoindre').addEventListener('click', () => afficherRejoindre(''));
  document.querySelectorAll('[data-retour]').forEach((b) => b.addEventListener('click', allerAccueil));

  // --- Règles et Paramètres (accueil) ---
  $('btn-regles').addEventListener('click', () => afficher('v-regles'));

  remplirChoix($('par-tours'), choixPartie());
  remplirChoix($('par-news'), choixNews());
  $('btn-parametres').addEventListener('click', () => {
    $('par-tours').value = LIB_PARTIE[parametres.partie] ? parametres.partie : 't3';
    $('par-news').value = LIB_NEWS[parametres.news] ? parametres.news : 'calme';
    $('par-vibration').checked = parametres.vibration;
    $('par-demo').checked = parametres.demo;
    $('par-sombre').checked = parametres.sombre === true;
    afficher('v-parametres');
  });
  $('btn-enregistrer-parametres').addEventListener('click', () => {
    parametres = {
      partie: $('par-tours').value,
      news: $('par-news').value,
      vibration: $('par-vibration').checked,
      demo: $('par-demo').checked,
      sombre: $('par-sombre').checked,
    };
    appliquerTheme();
    try { localStorage.setItem(CLE_PARAMETRES, JSON.stringify(parametres)); } catch (e) { /* navigation privée */ }
    $('demo-note').classList.toggle('cache', !modeTest());
    if (parametres.vibration) vibrer(60);
    toast('Paramètres enregistrés ✔');
    allerAccueil();
  });
  $('in-code').addEventListener('input', (e) => { e.target.value = normCode(e.target.value); majTuilesCode(); });
  /** Les 5 tuiles du code au-dessus du formulaire « Rejoindre » se remplissent pendant la saisie. */
  function majTuilesCode() {
    const code = normCode($('in-code').value);
    const tuiles = [...$('sp-code').children];
    tuiles.forEach((t, k) => {
      const c = code[k] || '';
      if (t.dataset.c === c) return;
      t.dataset.c = c;
      t.textContent = c || '?';
      t.classList.toggle('remplie', !!c);
      if (c && !mouvementReduit()) { t.classList.remove('pose'); void t.offsetWidth; t.classList.add('pose'); }
    });
    $('sp-code').classList.toggle('complet', code.length === 5);
  }
  $('in-nom-chef').addEventListener('input', majApercuCreer);
  $('in-joue').addEventListener('change', majApercuCreer);
  function majApercuCreer() {
    const nom = $('in-nom-chef').value.trim();
    $('creer-apercu').textContent = !$('in-joue').checked ? 'Tu animes, les autres jouent.'
      : nom ? `La salle de ${nom}` : 'Invite tes amis avec un code ou un QR code.';
  }

  $('form-rejoindre').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = normCode($('in-code').value);
    const nom = $('in-nom').value.trim();
    if (code.length !== 5) return toast('Le code fait 5 caractères.', 'erreur');
    if (!nom) return toast('Choisis un pseudo.', 'erreur');
    socket.emit('rejoindre', { code, nom, avatar: monAvatar }, (rep) => {
      if (!rep || !rep.ok) return toast((rep && rep.erreur) || 'Erreur', 'erreur');
      session.joueur = { code: rep.code, jeton: rep.jeton };
      session.dernier = 'joueur';
      sauverSession();
      majUrl('joueur', rep.code);
    });
  });

  function quitter() {
    socket.emit('quitter', {}, () => {});
    if (etat && etat.role === 'animateur') delete session.animateur; else delete session.joueur;
    delete session.dernier;
    sauverSession();
    allerAccueil();
  }
  $('btn-quitter').addEventListener('click', quitter);
  // Bouton « Quitter » en haut à gauche de l'écran de jeu (joueur et animateur).
  function sortieEnJeu() {
    if (!etat) return quitter();
    const mene = etat.role === 'animateur' || !!(etat.moi && etat.moi.chef);
    let question = '';
    if (mene && etat.phase !== 'fin') question = 'Quitter et arrêter la partie pour tout le monde ?';
    else if (etat.phase !== 'fin') question = 'Quitter la partie ? Tu ne pourras plus annoncer ni faire de deals.';
    if (question && !confirm(question)) return;
    quitter();
  }
  document.querySelectorAll('[data-sortie]').forEach((b) => b.addEventListener('click', sortieEnJeu));
  $('j-carte-bouton').addEventListener('click', () => {
    if (!etat || !etat.moi || etat.moi.carte === null || etat.phase === 'revelation') return;
    carteRetournee = !carteRetournee;
    const b = $('j-carte-bouton');
    if (carteRetournee && !mouvementReduit()) {
      b.classList.remove('distribuee', 'saute');
      void b.offsetWidth;
      b.classList.add('saute');
    }
    rendre();
    if (carteRetournee && !carteDejaVue) {
      effetCarte(etat.moi.carte);
      // La carte reste en grand le temps de l'effet, puis reprend sa place à côté des stats.
      const cle = derniereCarte;
      setTimeout(() => { if (derniereCarte === cle) { carteDejaVue = true; rendre(); } }, mouvementReduit() ? 0 : 2600);
    }
  });

  /** Petite mise en scène quand on découvre sa carte : grosse carte, petite carte… */
  function effetCarte(v) {
    const z = $('j-carte-effet');
    const scene = $('j-carte-scene');
    const type = v >= 8 ? 'forte' : v <= 3 ? 'faible' : 'moyenne';
    const textes = {
      forte: v === 10 ? 'Un 10 ! Énorme carte !' : 'Grosse carte !',
      faible: v === 1 ? 'Un As… toute petite carte' : 'Petite carte…',
      moyenne: 'Carte moyenne',
    };
    setTimeout(() => {
      z.textContent = textes[type];
      z.className = 'carte-effet montre ' + type;
      scene.classList.remove('forte', 'faible');
      void scene.offsetWidth;
      if (type !== 'moyenne') scene.classList.add(type);
      if (type === 'forte') { confettis(v === 10 ? 70 : 35); vibrer([30, 40, 30, 40, 90]); }
      else if (type === 'faible') vibrer(180);
      clearTimeout(minuteurEffet);
      minuteurEffet = setTimeout(() => { z.className = 'carte-effet'; scene.classList.remove('forte', 'faible'); }, 1700);
    }, mouvementReduit() ? 0 : 540);
  }
  // Une fois l'animation d'arrivée ou de saut finie, la carte peut « inviter » à être touchée.
  $('j-carte-bouton').addEventListener('animationend', (ev) => {
    if (ev.target === ev.currentTarget) ev.currentTarget.classList.remove('distribuee', 'saute');
  });
  $('btn-fermer-salle').addEventListener('click', () => {
    if (confirm('Fermer la salle ? Les joueurs déjà connectés seront renvoyés à l’accueil.')) quitter();
  });
  $('btn-accueil-fin').addEventListener('click', quitter);
  $('btn-fin-quitter').addEventListener('click', quitter);
  // Onglets du débrief
  document.querySelectorAll('#v-fin .onglet').forEach((b) => b.addEventListener('click', () => {
    ongletFin = b.dataset.onglet;
    choisirOnglet();
    window.scrollTo({ top: $('f-podium').offsetTop - 60, behavior: 'smooth' });
  }));
  function choisirOnglet() {
    document.querySelectorAll('#v-fin .onglet').forEach((b) => {
      const actif = b.dataset.onglet === ongletFin;
      b.classList.toggle('actif', actif);
      b.setAttribute('aria-selected', actif ? 'true' : 'false');
    });
    document.querySelectorAll('#v-fin .onglet-contenu').forEach((c) => c.classList.toggle('cache', c.id !== ongletFin));
  }

  // --- Joueur : annoncer ses prix (quand c'est son tour) ---
  function annoncerPrix() {
    const a = $('in-achat').disabled ? null : String($('in-achat').value).trim();
    const v = $('in-vente').disabled ? null : String($('in-vente').value).trim();
    const valide = (x) => /^\d{1,4}$/.test(x) && Number(x) >= 1;
    if (a !== null && !valide(a)) return toast("Prix d'achat : un nombre entier, 1 au minimum.", 'erreur');
    if (v !== null && !valide(v)) return toast('Prix de vente : un nombre entier, 1 au minimum.', 'erreur');
    if (a !== null && v !== null && Number(a) >= Number(v)) return toast("Ton prix d'achat doit être plus bas que ton prix de vente.", 'erreur');
    socket.emit('offre', { achat: a, vente: v, max: maxChoisi }, (rep) => {
      if (!rep || !rep.ok) return toast((rep && rep.erreur) || 'Erreur', 'erreur');
      vibrer(30); // l'annonce s'affiche en grand dans « Annonce en cours »
    });
  }
  $('btn-deux').addEventListener('click', annoncerPrix);
  // Contrats offerts sur l'annonce : 1 par défaut, jusqu'à ce qu'il reste au joueur (son effet de levier).
  let maxChoisi = 1;
  let derniereSaisie = '';
  /** Boutons 1 … limite ; ceux au-delà des contrats restants sont grisés. */
  function construireMax(lim, restants) {
    const box = $('j-max');
    if (box.dataset.lim !== String(lim)) {
      box.dataset.lim = String(lim);
      vider(box);
      for (let k = 1; k <= lim; k++) {
        const b = el('button', null, String(k));
        b.type = 'button';
        b.setAttribute('role', 'radio');
        b.dataset.max = String(k);
        box.appendChild(b);
      }
    }
    if (maxChoisi > restants) maxChoisi = Math.max(1, restants);
    box.querySelectorAll('button').forEach((b) => {
      const k = Number(b.dataset.max);
      const actif = k === maxChoisi;
      b.disabled = k > restants;
      b.classList.toggle('actif', actif);
      b.setAttribute('aria-checked', actif ? 'true' : 'false');
    });
  }
  $('j-max').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-max]');
    if (!b || b.disabled) return;
    maxChoisi = Number(b.dataset.max);
    if (etat && etat.moi) construireMax(etat.contrats, Math.max(0, etat.contrats - etat.moi.dealsTour));
  });
  $('btn-renoncer').addEventListener('click', () => {
    $('btn-renoncer').disabled = true;
    socket.emit('renoncer', {}, (rep) => {
      $('btn-renoncer').disabled = false;
      if (!rep || !rep.ok) return toast((rep && rep.erreur) || 'Erreur', 'erreur');
      tampon('PASSE', 'Tu passes ton tour', 'passe');
    });
  });
  $('btn-passer').addEventListener('click', () => {
    const fini = $('btn-passer').textContent !== 'Passe (je ne prends rien)'; // « J'ai fini »
    $('btn-passer').disabled = true;
    socket.emit('passer', {}, (rep) => {
      $('btn-passer').disabled = false;
      if (!rep || !rep.ok) return toast((rep && rep.erreur) || 'Erreur', 'erreur');
      if (!fini) tampon('PASSE', 'Tu ne prends rien', 'passe');
      vibrer(30);
    });
  });

  // --- Clics dans les listes (accepter, annuler, exclure) ---
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-accepter], button[data-annuler], button[data-exclure]');
    if (!b || b.disabled) return;
    if (b.dataset.accepter) {
      // Filtre anti-double appui : un 2e appui moins de 0,3 s après le précédent est ignoré
      // (un vrai 2e « Deal ! » pour un 2e contrat reste possible juste après).
      const maintenant = Date.now();
      if (maintenant - (Number(b.dataset.dernierAppui) || 0) < 300) return;
      b.dataset.dernierAppui = String(maintenant);
      b.disabled = true;
      b.dataset.attente = '1';
      socket.emit('accepter', { offreId: b.dataset.accepter }, (rep) => {
        b.disabled = false;
        b.dataset.attente = '';
        if (!rep || !rep.ok) toast((rep && rep.erreur) || 'Erreur', 'erreur');
      });
    } else if (b.dataset.annuler) {
      socket.emit('annuler', { offreId: b.dataset.annuler }, (rep) => {
        if (!rep || !rep.ok) toast((rep && rep.erreur) || 'Erreur', 'erreur');
      });
    } else if (b.dataset.exclure) {
      if (!confirm(`Exclure ${b.dataset.nom} de la salle ?`)) return;
      socket.emit('exclure', { joueurId: b.dataset.exclure }, (rep) => {
        if (!rep || !rep.ok) toast((rep && rep.erreur) || 'Erreur', 'erreur');
      });
    }
  });

  // --- Animateur ---
  function actionAnimateur(nom, donnees, question) {
    if (question && !confirm(question)) return;
    socket.emit(nom, donnees || {}, (rep) => {
      if (!rep || !rep.ok) toast((rep && rep.erreur) || 'Erreur', 'erreur');
    });
  }
  $('btn-demarrer').addEventListener('click', () => actionAnimateur('demarrer'));
  $('btn-lancer').addEventListener('click', () => actionAnimateur('lancerTour'));
  $('btn-arreter').addEventListener('click', () => actionAnimateur('arreter', {}, 'Arrêter le tour maintenant ? Ceux qui n’ont pas encore parlé n’annonceront pas.'));
  $('btn-joueur-suivant').addEventListener('click', () => actionAnimateur('suivant', {}, 'Passer au joueur suivant ?'));
  $('btn-reveler').addEventListener('click', () => actionAnimateur('reveler'));
  $('btn-suivant').addEventListener('click', () => actionAnimateur('tourSuivant'));
  $('btn-terminer').addEventListener('click', () => {
    const dernier = etat && dernierTour(etat);
    actionAnimateur('terminer', {}, dernier ? null : 'Terminer la partie maintenant (avant le dernier tour) ?');
  });
  $('btn-robot1').addEventListener('click', () => actionAnimateur('robots', { n: 1 }));
  // Le créateur qui joue aussi : mêmes actions, depuis son écran de joueur.
  $('btn-c-robot1').addEventListener('click', () => actionAnimateur('robots', { n: 1 }));
  $('btn-c-robot4').addEventListener('click', () => actionAnimateur('robots', { n: 4 }));
  $('btn-c-demarrer').addEventListener('click', () => actionAnimateur('demarrer'));
  $('btn-c-lancer').addEventListener('click', () => actionAnimateur('lancerTour'));
  $('btn-c-suivant-joueur').addEventListener('click', () => actionAnimateur('suivant', {}, 'Passer au joueur suivant ?'));
  $('btn-c-arreter').addEventListener('click', () => actionAnimateur('arreter', {}, 'Arrêter le tour maintenant ? Ceux qui n’ont pas encore parlé n’annonceront pas.'));
  $('btn-c-reveler').addEventListener('click', () => actionAnimateur('reveler'));
  $('btn-c-tour-suivant').addEventListener('click', () => actionAnimateur('tourSuivant'));
  $('btn-c-terminer').addEventListener('click', () => {
    const dernier = etat && dernierTour(etat);
    actionAnimateur('terminer', {}, dernier ? null : 'Terminer la partie maintenant (avant le dernier tour) ?');
  });
  // Réglages de la salle d'attente (écran animateur et créateur qui joue) : mêmes listes, mêmes messages.
  for (const pre of ['sel-', 'sel-c-']) {
    remplirChoix($(pre + 'tours'), choixPartie());
    remplirChoix($(pre + 'contrats'), choixContrats());
    remplirChoix($(pre + 'news'), choixNews());
    $(pre + 'tours').addEventListener('change', (ev) => actionAnimateur('reglages', { partie: ev.target.value }));
    $(pre + 'contrats').addEventListener('change', (ev) => actionAnimateur('reglages', { contrats: Number(ev.target.value) }));
    $(pre + 'news').addEventListener('change', (ev) => actionAnimateur('reglages', { news: ev.target.value }));
  }
  for (const s of [10, 15, 20, 30]) {
    const o = el('option', null, s + ' secondes' + (s === 15 ? ' (conseillé)' : ''));
    o.value = String(s);
    $('sel-delai').appendChild(o);
    $('sel-c-delai').appendChild(o.cloneNode(true));
  }
  $('sel-delai').addEventListener('change', () => actionAnimateur('reglages', { delai: Number($('sel-delai').value) }));
  $('sel-c-delai').addEventListener('change', () => actionAnimateur('reglages', { delai: Number($('sel-c-delai').value) }));
  $('btn-robot4').addEventListener('click', () => actionAnimateur('robots', { n: 4 }));


  // --- Débrief ---
  $('btn-regle').addEventListener('click', () => {
    socket.emit('regle', { texte: $('in-regle').value }, (rep) => {
      if (!rep || !rep.ok) return toast((rep && rep.erreur) || 'Erreur', 'erreur');
      $('f-regle-ok').textContent = 'Règle envoyée à l’animateur ✔';
    });
  });
  $('btn-export').addEventListener('click', exporterCsv);

  // ================================================================
  // Affichage
  // ================================================================
  function rendre() {
    if (!etat) return;
    if (etat.phase === 'distribution') {
      const k = etat.code + '-annonce-tour-' + etat.tour;
      if (!animations.has(k)) {
        animations.add(k);
        annonceRiche('Tour', fmtTour(etat), 'Nouvelles cartes !', 'tour', 2000);
      }
    }
    document.querySelectorAll('.code-salle').forEach((n) => { n.textContent = etat.code; });
    if (etat.phase === 'fin') { afficher('v-fin'); rendreFin(); }
    else if (etat.role === 'animateur') { afficher('v-anim'); rendreAnimateur(); }
    else if (etat.phase === 'attente') { afficher('v-attente'); rendreAttente(); }
    else { afficher('v-joueur'); rendreJoueur(); }
  }

  function remplirListeJoueurs(ul, joueurs, options) {
    vider(ul);
    if (!joueurs.length) { ul.appendChild(el('li', 'doux', 'Personne pour l’instant…')); return; }
    for (const j of joueurs) {
      const li = el('li');
      li.appendChild(avatarEl(j.avatar, 'avatar-liste' + (j.connecte ? ' en-ligne' : '')));
      li.appendChild(el('span', 'nom', j.nom));
      if (j.robot) li.appendChild(el('span', 'etiquette', 'robot'));
      if (options.moiId === j.id) li.appendChild(el('span', 'etiquette toi', 'toi'));
      else if (j.chef) li.appendChild(el('span', 'etiquette', 'chef'));
      if (options.exclure && !j.chef) {
        const b = el('button', 'btn btn-gris btn-petit', 'Exclure');
        b.type = 'button';
        b.dataset.exclure = j.id;
        b.dataset.nom = j.nom;
        li.appendChild(b);
      }
      ul.appendChild(li);
    }
  }

  function dessinerCourbe(svg, bornes, prix) {
    vider(svg);
    if (!prix.length) { bornes.textContent = 'Pas encore de deal ce tour-ci.'; return; }
    const min = Math.min(...prix);
    const max = Math.max(...prix);
    const marge = Math.max(2, (max - min) * 0.15);
    const bas = min - marge;
    const haut = max + marge;
    const y = (p) => 28 - ((p - bas) / (haut - bas)) * 26;
    const ns = 'http://www.w3.org/2000/svg';
    const pts = prix.length === 1 ? [[0, y(prix[0])], [100, y(prix[0])]]
      : prix.map((p, i) => [(i / (prix.length - 1)) * 100, y(p)]);
    const ligne = document.createElementNS(ns, 'polyline');
    ligne.setAttribute('points', pts.map((p) => p[0].toFixed(2) + ',' + p[1].toFixed(2)).join(' '));
    svg.appendChild(ligne);
    bornes.textContent = `Plus bas : ${min} · Plus haut : ${max} · ${prix.length} deal${prix.length > 1 ? 's' : ''}`;
  }

  // Images des cartes (dossier public/cartes, jeu du domaine public de Wikimedia Commons).
  const ENSEIGNES = { coeur: 'cœur', carreau: 'carreau', trefle: 'trèfle', pique: 'pique' };
  const imagesManquantes = new Set(); // si une image ne charge pas, on affiche le chiffre à la place
  function imageCarte(valeur, enseigne) {
    if (!Number.isInteger(valeur) || valeur < 1 || valeur > 10 || !ENSEIGNES[enseigne]) return null;
    const src = `cartes/${valeur}-${enseigne}.svg`;
    return imagesManquantes.has(src) ? null : src;
  }
  function surErreurImage(img, repli) {
    img.addEventListener('error', () => {
      imagesManquantes.add(img.getAttribute('src'));
      repli();
    });
  }
  /*
   * Une vraie carte, dessinée : valeur et couleur dans deux coins,
   * et les symboles disposés au centre comme sur un jeu de cartes classique.
   */
  const SYMBOLES = { coeur: '♥', carreau: '♦', trefle: '♣', pique: '♠' };
  const PIPS = {
    1: [[50, 50]],
    2: [[50, 20], [50, 80]],
    3: [[50, 20], [50, 50], [50, 80]],
    4: [[30, 20], [70, 20], [30, 80], [70, 80]],
    5: [[30, 20], [70, 20], [50, 50], [30, 80], [70, 80]],
    6: [[30, 20], [70, 20], [30, 50], [70, 50], [30, 80], [70, 80]],
    7: [[30, 20], [70, 20], [50, 35], [30, 50], [70, 50], [30, 80], [70, 80]],
    8: [[30, 20], [70, 20], [50, 35], [30, 50], [70, 50], [50, 65], [30, 80], [70, 80]],
    9: [[30, 18], [70, 18], [30, 39], [70, 39], [50, 50], [30, 61], [70, 61], [30, 82], [70, 82]],
    10: [[30, 18], [70, 18], [50, 29], [30, 39], [70, 39], [30, 61], [70, 61], [50, 71], [30, 82], [70, 82]],
  };
  function dessinerCarte(valeur, enseigne) {
    const sym = SYMBOLES[enseigne] || '♦';
    const rouge = enseigne === 'coeur' || enseigne === 'carreau' || !SYMBOLES[enseigne];
    const c = el('div', 'carte-dessin' + (rouge ? ' rouge' : '') + (valeur === 1 ? ' as' : ''));
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', nomCarte(valeur, enseigne));
    const texte = valeur === 1 ? 'A' : String(valeur);
    for (const pos of ['haut', 'bas']) {
      const coin = el('div', 'coin ' + pos);
      coin.appendChild(el('span', 'coin-val', texte));
      coin.appendChild(el('span', 'coin-sym', sym));
      c.appendChild(coin);
    }
    const centre = el('div', 'pips');
    (PIPS[valeur] || []).forEach(([x, y]) => {
      const p = el('span', 'pip' + (y > 50 ? ' inverse' : ''), sym);
      p.style.left = x + '%';
      p.style.top = y + '%';
      centre.appendChild(p);
    });
    c.appendChild(centre);
    return c;
  }
  function nomCarte(valeur, enseigne) {
    return (valeur === 1 ? 'As' : String(valeur)) + ' de ' + (ENSEIGNES[enseigne] || '?');
  }

  /** Révélation : la somme qui défile, puis les cartes qui se retournent une à une. */
  /*
   * Révélation : les cartes arrivent face cachée, puis se retournent une par une.
   * À chaque carte retournée, sa valeur s'ajoute à la somme : la Corbeille se remplit sous les yeux.
   */
  const pasRevelation = (n) => Math.round(Math.min(420, Math.max(170, 3400 / Math.max(1, n))));
  const SUSPENSE = 1500; // « ? » qui tremble avant que la somme tombe
  let decalRevelation = 0;
  const DEPART_VOL = 420; // la carte se retourne sur la table, puis s'envole vers la corbeille
  const FIN_CARTES = 1400; // après la dernière carte retournée : son vol + l'atterrissage
  const dureeRevelation = (n) => 700 + Math.max(0, n - 1) * pasRevelation(n) + FIN_CARTES + SUSPENSE + 500;

  /*
   * La Corbeille : un panier en osier avec couvercle. Les cartes tombent dedans une à une,
   * le couvercle se ferme, la corbeille se secoue… puis s'ouvre et la valeur totale sort.
   */
  // La corbeille en osier tressé (dessin fixe, couleurs pleines : pas de dégradé à identifiant).
  const DESSIN_CORBEILLE = (() => {
    const BRUN = '#6b4214';
    // Le tressage : des rangées de brins arrondis, décalées d'une rangée à l'autre.
    let tresse = '';
    for (let r = 0; r < 4; r++) {
      const y = 19 + r * 21;
      const retrait = (y - 10) * 0.2 + 5;
      const g = 10 + retrait;
      const d = 190 - retrait;
      let x = g + (r % 2 ? -13 : 0);
      while (x < d) {
        const x0 = Math.max(x, g);
        const x1 = Math.min(x + 24, d);
        if (x1 - x0 > 6) {
          tresse += `<rect x="${x0.toFixed(1)}" y="${y}" width="${(x1 - x0).toFixed(1)}" height="17" rx="6" fill="#d9a050"/>` +
            `<rect x="${(x0 + 3).toFixed(1)}" y="${y + 2}" width="${Math.max(2, x1 - x0 - 6).toFixed(1)}" height="4" rx="2" fill="#efc47c"/>`;
        }
        x += 27;
      }
    }
    let natte = '';
    for (let x = 8; x < 192; x += 9) natte += `<path d="M${x} 4.5 l6 9" stroke="#b8792f" stroke-width="3" stroke-linecap="round"/>`;
    let natteCouvercle = '';
    for (let x = 12; x < 188; x += 9) natteCouvercle += `<path d="M${x} 33 l5 7" stroke="#b8792f" stroke-width="2.6" stroke-linecap="round"/>`;
    return '<div class="cb-rayons"></div><div class="cb-vols"></div><div class="cb-eclats"></div><div class="cb-panier">' +
      '<svg class="cb-corps" viewBox="0 0 200 110">' +
      `<path d="M10 9 H190 L172 99 Q170 106 163 106 H37 Q30 106 28 99 Z" fill="#9a6224" stroke="${BRUN}" stroke-width="4" stroke-linejoin="round"/>` +
      tresse +
      `<path d="M30 104 H170" stroke="${BRUN}" stroke-width="3" opacity=".5"/>` +
      `<rect x="2" y="2" width="196" height="14" rx="7" fill="#8a5418" stroke="${BRUN}" stroke-width="3"/>` + natte +
      '<rect x="57" y="45" width="86" height="25" rx="5" fill="#fbf2dd" stroke="#c99a3c" stroke-width="3"/>' +
      '<rect x="61" y="49" width="78" height="17" rx="3" fill="none" stroke="#e5c77f" stroke-width="1.2"/>' +
      `<text x="100" y="62" text-anchor="middle" font-family="system-ui,sans-serif" font-size="12" font-weight="900" letter-spacing="1.8" fill="${BRUN}">CORBEILLE</text></svg>` +
      '<svg class="cb-couvercle" viewBox="0 0 200 44">' +
      `<path d="M8 38 Q100 -2 192 38 Z" fill="#b0712a" stroke="${BRUN}" stroke-width="4" stroke-linejoin="round"/>` +
      '<path d="M34 30 Q100 10 166 30" fill="none" stroke="#d9a050" stroke-width="5" stroke-linecap="round"/>' +
      '<path d="M60 22 Q100 12 140 22" fill="none" stroke="#efc47c" stroke-width="3" stroke-linecap="round"/>' +
      `<rect x="5" y="32" width="190" height="9" rx="4.5" fill="#8a5418" stroke="${BRUN}" stroke-width="2.5"/>` + natteCouvercle +
      `<ellipse cx="100" cy="9" rx="15" ry="6" fill="${BRUN}"/><ellipse cx="96" cy="7" rx="6" ry="2" fill="#a26a2b"/></svg>` +
      '</div>';
  })();
  function sceneCorbeille(elSomme) {
    let s = elSomme.previousElementSibling;
    if (!s || !s.classList.contains('corbeille-scene')) {
      s = el('div', 'corbeille-scene');
      s.setAttribute('aria-hidden', 'true');
      s.innerHTML = DESSIN_CORBEILLE; // dessin fixe, aucune donnée de joueur
      elSomme.parentNode.insertBefore(s, elSomme);
    }
    return s;
  }
  /** Une petite carte (valeur + couleur), en vol ou posée dans la corbeille. */
  function petiteCarte(c, classe) {
    const rouge = c.enseigne === 'coeur' || c.enseigne === 'carreau';
    const v = el('div', classe + (rouge ? ' rouge' : ''));
    v.appendChild(el('b', null, c.carte === 1 ? 'A' : String(c.carte)));
    v.appendChild(el('span', null, SYMBOLES[c.enseigne] || ''));
    return v;
  }
  /** La carte atterrit dans la corbeille (tombe d'en haut si elle n'a pas volé depuis la table). */
  function jeterCarte(scene, c, i, aVole) {
    const v = petiteCarte(c, 'cb-vol' + (aVole ? ' pose' : ''));
    v.style.setProperty('--x', (((i % 5) - 2) * 15 + Math.round(Math.random() * 10 - 5)) + 'px');
    v.style.setProperty('--r', Math.round(Math.random() * 36 - 18) + 'deg');
    scene.querySelector('.cb-vols').appendChild(v);
    const panier = scene.querySelector('.cb-panier');
    panier.classList.remove('recoit');
    void panier.offsetWidth;
    panier.classList.add('recoit');
  }
  /**
   * La carte retournée sur la table s'envole en arc jusqu'à la corbeille.
   * Si la carte n'est pas à l'écran (ou pas d'animation), elle tombe simplement d'en haut.
   */
  const VOL_MS = 680;
  function volerVersCorbeille(depuis, scene, c, i) {
    const a = depuis.getBoundingClientRect();
    const s = scene.getBoundingClientRect();
    const visible = a.width > 0 && a.bottom > 0 && a.top < window.innerHeight && typeof document.body.animate === 'function';
    if (!visible) { jeterCarte(scene, c, i, false); return; }
    const v = petiteCarte(c, 'cb-volant');
    // Coordonnées de la page (et non de l'écran) : si on défile pendant le vol, la carte suit.
    v.style.left = (a.left + window.scrollX) + 'px';
    v.style.top = (a.top + window.scrollY) + 'px';
    v.style.width = a.width + 'px';
    v.style.height = a.height + 'px';
    v.style.fontSize = Math.round(a.width * 0.42) + 'px';
    document.body.appendChild(v);
    const k = s.width / 190; // la scène est agrandie sur l'écran de l'animateur
    const ech = (34 * k) / a.width;
    const dx = s.left + s.width / 2 - 17 * k - a.left;
    const dy = s.top + 52 * k - a.top;
    const haut = Math.min(dy, 0) - 70;
    const r = Math.round(Math.random() * 40 - 20);
    const anim = v.animate([
      { transform: 'translate(0, 0) rotate(0) scale(1)' },
      { transform: `translate(${dx * 0.55}px, ${haut}px) rotate(${r * 2}deg) scale(${(1 + ech) / 2})`, offset: 0.55 },
      { transform: `translate(${dx}px, ${dy}px) rotate(${r}deg) scale(${ech})` },
    ], { duration: VOL_MS, easing: 'cubic-bezier(.45, 0, .55, 1)', fill: 'forwards' });
    // Fin du vol : à la fin de l'animation, ou par minuteur si le navigateur la met en pause (onglet en fond).
    let pose = false;
    const atterrir = () => {
      if (pose) return;
      pose = true;
      v.remove();
      if (scene.isConnected) jeterCarte(scene, c, i, true);
    };
    anim.onfinish = atterrir;
    anim.oncancel = () => v.remove();
    setTimeout(atterrir, VOL_MS + 120);
  }
  /** L'ouverture : rayons de lumière et étincelles qui jaillissent de la corbeille. */
  function eclatCorbeille(scene) {
    const box = scene.querySelector('.cb-eclats');
    vider(box);
    const couleurs = ['#f4bf26', '#1c6fae', '#c0392b', '#1f8a3c', '#ffffff'];
    for (let k = 0; k < 16; k++) {
      const e = el('i');
      const ang = (-160 + (140 * k) / 15 + (Math.random() * 10 - 5)) * Math.PI / 180;
      const dist = 70 + Math.random() * 60;
      e.style.setProperty('--dx', Math.round(Math.cos(ang) * dist) + 'px');
      e.style.setProperty('--dy', Math.round(Math.sin(ang) * dist) + 'px');
      e.style.background = couleurs[k % couleurs.length];
      e.style.animationDelay = Math.round(Math.random() * 90) + 'ms';
      box.appendChild(e);
    }
  }

  function rendreRevelation(h, elSomme, elCartes, moiId) {
    const cle = etat.code + '-' + h.tour;
    const cleSomme = cle + elSomme.id;
    const dejaAnime = animations.has(cleSomme);
    if (elCartes.dataset.cle !== cle) {
      elCartes.dataset.cle = cle;
      vider(elCartes);
      h.cartes.forEach((c, i) => {
        const d = el('div', 'carte-mini' + (c.id === moiId ? ' moi' : '') + (dejaAnime ? ' revelee' : ''));
        d.style.animationDelay = (i * 0.04) + 's';
        const flip = el('div', 'mini-flip');
        flip.appendChild(el('div', 'mini-dos'));
        const face = el('div', 'mini-face');
        face.appendChild(dessinerCarte(c.carte, c.enseigne));
        flip.appendChild(face);
        d.appendChild(flip);
        d.appendChild(el('span', 'qui', c.id === moiId ? 'Toi' : c.nom));
        elCartes.appendChild(d);
      });
    }
    const scene = sceneCorbeille(elSomme);
    if (dejaAnime) {
      if (!elSomme.dataset.anime) {
        elSomme.textContent = h.somme;
        scene.className = 'corbeille-scene ferme ouvre';
      }
      return;
    }
    animations.add(cleSomme);
    scene.className = 'corbeille-scene';
    vider(scene.querySelector('.cb-vols'));
    vider(scene.querySelector('.cb-eclats'));
    document.querySelectorAll('.cb-volant').forEach((x) => x.remove());
    elSomme.classList.remove('pop', 'tombe', 'suspense');
    elSomme.dataset.anime = '1';
    elSomme.textContent = '?';
    const cartesDom = [...elCartes.children];
    const pas = pasRevelation(cartesDom.length);
    const reduit = mouvementReduit();
    // Si le « STOP ! » est encore à l'écran, la révélation attend qu'il soit parti.
    const decal = resteAnnonce();
    decalRevelation = decal;
    // 1) Les cartes se retournent une à une et tombent dans la corbeille ; la somme reste un « ? »
    cartesDom.forEach((d, i) => {
      setTimeout(() => {
        d.classList.add('revelee');
        if (!reduit && h.cartes[i]) {
          vibrer(15);
          const depuis = d.querySelector('.mini-flip') || d;
          setTimeout(() => { if (scene.isConnected) volerVersCorbeille(depuis, scene, h.cartes[i], i); }, DEPART_VOL);
        }
      }, decal + (reduit ? 0 : 700) + i * (reduit ? 0 : pas));
    });
    // 2) Toutes les cartes sont dedans : le couvercle se ferme, puis la corbeille se secoue…
    const finCartes = reduit ? 0 : 700 + Math.max(0, cartesDom.length - 1) * pas + FIN_CARTES;
    setTimeout(() => {
      if (reduit) return;
      scene.classList.add('ferme');
      vibrer(30);
      setTimeout(() => scene.classList.add('secoue'), 380);
    }, decal + finCartes);
    // 3) … elle s'ouvre d'un coup et la valeur de la Corbeille sort.
    setTimeout(() => {
      scene.classList.remove('secoue');
      scene.classList.add('ferme', 'ouvre');
      if (!reduit) eclatCorbeille(scene);
      elSomme.classList.remove('suspense');
      elSomme.textContent = h.somme;
      elSomme.dataset.anime = '';
      void elSomme.offsetWidth;
      elSomme.classList.add('tombe');
      if (elSomme.id === 'a-somme') $('a-gains').classList.remove('cache');
      if (elSomme.id === 'a-somme') poserDetailNews($('a-somme-news'), h, false);
      vibrer([90, 40, 160]);
    }, decal + (reduit ? 0 : finCartes + SUSPENSE));
  }

  /** Les réglages de la salle d'attente suivent l'état du serveur, avec le conseil de contrats. */
  function majReglagesLobby(pre, elConseil, nbJoueurs) {
    const e = etat;
    const poser = (id, v) => { if (document.activeElement !== $(id)) $(id).value = String(v); };
    poser(pre + 'tours', e.partie);
    poser(pre + 'delai', e.delai);
    poser(pre + 'contrats', e.contrats);
    poser(pre + 'news', e.modeNews);
    const c = e.conseilContrats;
    elConseil.textContent = c === e.contrats
      ? `Conseil pour ${nbJoueurs} joueur${nbJoueurs > 1 ? 's' : ''} : ${c} contrats. C’est le réglage actuel.`
      : `Conseil pour ${nbJoueurs} joueur${nbJoueurs > 1 ? 's' : ''} : ${c} contrats par joueur et par tour (à toi de voir).`;
  }

  // ---------- Salle d'attente (joueur) ----------
  function rendreAttente() {
    const actifs = etat.joueurs.filter((j) => !j.exclu);
    $('att-moi').textContent = etat.moi.nom;
    poserAvatar($('att-avatar'), avatarDe(etat.moi.id));
    $('att-nb').textContent = actifs.length;
    const chef = !!etat.moi.chef;
    remplirListeJoueurs($('att-liste'), actifs, { moiId: etat.moi.id, exclure: chef });
    $('att-chef').classList.toggle('cache', !chef);
    $('att-points').classList.toggle('cache', chef);
    $('att-texte').textContent = chef ? 'Tu as créé la salle : invite les joueurs, puis lance la partie.' : 'En attente du lancement par l’animateur…';
    $('btn-quitter').textContent = chef ? '← Retour (fermer la salle)' : '← Quitter la salle';
    if (chef) {
      chargerLien(etat.code);
      $('att-demo').classList.toggle('cache', !etat.demo);
      majReglagesLobby('sel-c-', $('att-conseil'), actifs.length);
      const manque = etat.minJoueurs - actifs.length;
      $('btn-c-demarrer').disabled = manque > 0;
      $('att-min').textContent = manque > 0
        ? `Il faut au moins ${etat.minJoueurs} joueurs, toi compris (encore ${manque}).${etat.demo ? ' Ajoute des robots ci-dessus.' : ''}`
        : `Prêt : ${actifs.length} joueurs, ${LIB_PARTIE[etat.partie]}.`;
    }
  }

  // ---------- Écran du joueur ----------
  function rendreJoueur() {
    const e = etat;
    const moi = e.moi;
    const lim = e.contrats;
    $('j-tour').textContent = fmtTour(e);
    // Les tours en petits traits : faits, en cours, à venir (partie à durée : seulement le n° du tour)
    const tp = $('j-tours-points');
    const cleTp = e.tour + '/' + (e.nbTours || '∞');
    if (tp.dataset.cle !== cleTp) {
      tp.dataset.cle = cleTp;
      vider(tp);
      if (e.nbTours) for (let k = 1; k <= e.nbTours; k++) tp.appendChild(el('i', k < e.tour ? 'fait' : k === e.tour ? 'ici' : ''));
      else tp.appendChild(el('b', 'tour-num', 'Tour ' + e.tour));
    }
    majChronoPartie();
    // Avant le tour et au STOP, un écran dédié porte le bouton du meneur.
    const ecranDedie = moi.participe && (e.phase === 'distribution' || e.phase === 'stop');
    // Commandes de la partie (créateur qui joue aussi)
    $('j-chef').classList.toggle('cache', !moi.chef || ecranDedie);
    if (moi.chef) {
      const voir = (id, oui) => $(id).classList.toggle('cache', !oui);
      voir('btn-c-lancer', e.phase === 'distribution');
      voir('btn-c-suivant-joueur', e.phase === 'trading');
      voir('btn-c-arreter', e.phase === 'trading');
      voir('btn-c-reveler', e.phase === 'stop');
      voir('btn-c-tour-suivant', e.phase === 'revelation' && !dernierTour(e));
      voir('btn-c-terminer', e.phase === 'revelation');
      $('btn-c-terminer').textContent = dernierTour(e) ? 'Voir le débrief' : 'Terminer la partie';
      const visibles = [...$('j-chef').querySelectorAll('.boutons-chef .btn')].filter((b) => !b.classList.contains('cache'));
      visibles.forEach((b) => b.classList.toggle('seul', visibles.length === 1));
    }
    // Qui a la parole ?
    const p = e.parole;
    const enNews = !!(p && p.etape === 'news');
    const aMoi = !!(p && p.id === moi.id);
    const mesContrats = moi.dealsTour;
    const restants = Math.max(0, lim - mesContrats);
    const peutRepondre = !!(p && p.etape === 'reponses' && !aMoi && moi.participe && restants > 0 && !p.repondus.includes(moi.id));
    // Contrats déjà pris sur l'annonce en cours (pour « J'ai fini » au lieu de « Passe »)
    const debutAnnonce = e.offres.length ? Math.min(...e.offres.map((o) => o.t)) : Infinity;
    const prisIci = p && p.etape === 'reponses'
      ? e.mesDeals.filter((d) => d.tour === e.tour && d.t >= debutAnnonce && d.contrepartie === p.nom).length : 0;
    $('j-chrono').textContent = p && !enNews ? `Table ${p.table}/${p.tables}` : enNews ? 'News' : '—';
    $('j-chrono').classList.toggle('urgent', aMoi || peutRepondre);
    $('j-chrono').classList.toggle('cache', !(e.phase === 'trading' && p));
    afficherOrdre($('j-ordre'), p, moi.id);
    afficherParleurs($('j-parleurs'), p, moi.id, e.phase === 'trading');

    // Bandeau d'état
    const b = $('j-bandeau');
    let texte = '';
    let classe = '';
    if (!moi.participe) { texte = 'Tu ne participes pas à ce tour.'; classe = 'ferme'; }
    else if (e.phase === 'distribution') texte = 'Nouvelle carte ! Touche-la pour la voir. Le tour va bientôt commencer.';
    else if (e.phase === 'trading' && p) {
      if (enNews) { texte = 'Flash info ! Lis la news : la parole reprend dans un instant.'; classe = 'alerte'; }
      else if (aMoi && p.etape === 'annonce') { texte = `C’est à toi ! Annonce ton prix d’achat et ton prix de vente (tour de table ${p.table}/${p.tables}).`; classe = 'alerte'; }
      else if (aMoi) { texte = 'Les autres répondent à ton annonce…'; classe = 'ouvert'; }
      else if (restants <= 0) { texte = `Tu as utilisé tes ${lim} contrats : tu regardes la fin du tour.`; classe = 'ferme'; }
      else if (p.etape === 'annonce') { texte = `Au tour de ${p.nom} d’annoncer ses prix…`; classe = 'ouvert'; }
      else if (peutRepondre) {
        texte = prisIci ? `Tu as pris ${prisIci} contrat${prisIci > 1 ? 's' : ''} : encore Deal, ou « J’ai fini » ?` : `${p.nom} a annoncé : Deal ou Passe ?`;
        classe = 'alerte';
      } else { texte = 'Réponse envoyée. On attend les autres joueurs…'; classe = 'ouvert'; }
    } else if (e.phase === 'stop') { texte = 'Stop ! Les tours de table sont terminés. Attends la révélation…'; classe = 'ferme'; }
    else if (e.phase === 'revelation') { texte = dernierTour(e) ? 'Révélation du dernier tour !' : 'Révélation ! Prochain tour dans un instant.'; classe = 'alerte'; }
    b.textContent = texte;
    b.className = 'bandeau ' + classe + (ecranDedie ? ' cache' : '');

    // Carte
    const carte = moi.carte;
    const elCarte = $('j-carte');
    const cleDessin = carte === null ? '' : carte + ':' + moi.enseigne;
    if (elCarte.dataset.dessin !== cleDessin) {
      elCarte.dataset.dessin = cleDessin;
      vider(elCarte);
      if (carte !== null) elCarte.appendChild(dessinerCarte(carte, moi.enseigne));
    }
    elCarte.classList.toggle('vide', carte === null);
    // Nouvelle carte : elle arrive face cachée, le joueur la touche pour la retourner.
    const bouton = $('j-carte-bouton');
    const cleCarte = e.code + ':' + e.tour + ':' + carte;
    if (carte !== null && derniereCarte !== cleCarte) {
      derniereCarte = cleCarte;
      carteRetournee = false;
      carteDejaVue = false;
      bouton.classList.remove('distribuee');
      void bouton.offsetWidth;
      bouton.classList.add('distribuee');
    }
    if (e.phase === 'revelation') carteRetournee = true; // tout est dévoilé à la révélation
    const visible = carte !== null && carteRetournee;
    bouton.classList.toggle('retournee', visible);
    bouton.disabled = carte === null;
    // Au début du tour, la carte s'affiche en grand : on la touche pour la découvrir.
    const grande = carte !== null && !carteDejaVue && (e.phase === 'distribution' || e.phase === 'trading');
    $('j-zone-carte').classList.toggle('grande', grande);
    $('j-carte-dos-texte').textContent = carte === null ? '' : grande ? 'Touche pour découvrir ta carte' : 'Touche pour voir ta carte';
    bouton.setAttribute('aria-label', visible ? 'Cacher ta carte' : 'Retourner ta carte');
    $('j-carte-titre').textContent = carte === null ? 'Pas encore de carte'
      : visible ? 'Ta carte (touche-la pour la cacher)' : 'Ta carte est face cachée';
    // Carte regardée : on prévient le serveur (« prêt »). Seul ce fait est partagé, jamais la carte.
    if (visible && e.phase === 'distribution' && moi.participe && cleVu !== cleCarte) {
      const moiPub = e.joueurs.find((j) => j.id === moi.id);
      if (!moiPub || !moiPub.pret) socket.emit('vu', {}, () => {});
      cleVu = cleCarte;
    }
    // Au STOP, la carte est dans les pastilles : la grande zone est rangée.
    $('j-zone-carte').classList.toggle('cache', e.phase === 'stop' && moi.participe);

    // Contrats, position (pour information), gains
    const elC = $('j-nbdeals');
    elC.textContent = `${mesContrats}/${lim}`;
    elC.classList.toggle('limite', mesContrats >= lim);
    $('j-position').textContent = fmtSigne(moi.position);
    const mesDealsTour = e.mesDeals.filter((d) => d.tour === e.tour);
    const total = e.mesGains.reduce((s, g) => s + (g || 0), 0);
    const elGains = $('j-gains');
    elGains.textContent = fmtSigne(total);
    elGains.className = classeSigne(total);

    // Flash info du tour (rappel permanent)
    rendreNews($('j-news'), e.phase === 'trading' || e.phase === 'stop' ? e.news : null);

    // Zone d'offre
    const monTour = aMoi && p.etape === 'annonce';
    $('j-zone-offre').classList.toggle('actif', monTour);
    $('j-zone-offre').classList.toggle('cache', !monTour);
    $('in-achat').disabled = !monTour;
    $('in-vente').disabled = !monTour;
    $('btn-deux').disabled = !monTour;
    $('j-essai-offre').classList.toggle('cache', !monTour);
    $('j-essai-offre').textContent = monTour ? `Tour de table ${p.table}/${p.tables}` : '';
    $('btn-renoncer').classList.toggle('cache', !monTour);
    // Ma dernière annonce de ce tour : je la retrouve dans les cases, à ajuster.
    const mesAnnonces = e.annonces.filter((a) => a.joueurId === moi.id);
    const derniere = mesAnnonces[mesAnnonces.length - 1] || null;
    const cleSaisie = monTour ? `${e.code}:${e.tour}:${p.table}:${p.index}` : '';
    if (cleSaisie && cleSaisie !== derniereSaisie) {
      derniereSaisie = cleSaisie;
      $('in-achat').value = derniere ? derniere.achat : '';
      $('in-vente').value = derniere ? derniere.vente : '';
      maxChoisi = 1; // 1 contrat par défaut, à chaque annonce
    }
    construireMax(lim, restants);
    let aide = '';
    if (e.phase === 'distribution') aide = moi.chef ? 'Regarde ta carte, puis appuie sur « Lancer le tour » en haut.' : 'Le tour commence quand l’animateur le lance.';
    else if (e.phase !== 'trading') aide = 'Le tour est terminé.';
    else if (!monTour) aide = aMoi ? 'Annonce envoyée.' : `Tu annonceras quand ce sera ton tour (${p && p.nom ? p.nom : '?'} parle).`;
    else if (derniere) aide = `Tu étais à ${derniere.achat} – ${derniere.vente} (tour de table ${derniere.table}). Il te reste ${restants} contrat${restants > 1 ? 's' : ''} sur ${lim}.`;
    else aide = `Les autres pourront te vendre à ton prix d’achat ou t’acheter à ton prix de vente. Il te reste ${restants} contrat${restants > 1 ? 's' : ''} sur ${lim}.`;
    $('j-offre-aide').textContent = aide;

    // L'annonce en cours
    const bids = e.offres.filter((o) => o.cote === 'achat').sort((a, c) => c.prix - a.prix || a.t - c.t);
    const asks = e.offres.filter((o) => o.cote === 'vente').sort((a, c) => a.prix - c.prix || a.t - c.t);
    const voirAnnonce = e.phase === 'trading' && !!p && !monTour && !enNews;
    const zoneAnnonce = $('j-annonce-cours');
    zoneAnnonce.classList.toggle('cache', !voirAnnonce);
    zoneAnnonce.classList.toggle('a-repondre', peutRepondre);
    if (voirAnnonce) {
      $('j-qui-annonce').textContent = aMoi ? 'Ton annonce' : p.nom;
      poserAvatar($('j-avatar-annonce'), avatarDe(p.id));
      $('j-num-parole').textContent = `${p.index + 1} / ${p.total}`;
      $('j-essai').classList.remove('cache');
      $('j-essai').textContent = `Tour de table ${p.table}/${p.tables}`;
      const enAttente = p.etape === 'annonce';
      $('j-annonce-vide').classList.toggle('cache', !enAttente);
      $('j-annonce-vide').textContent = enAttente ? `${p.nom} réfléchit à ses prix…` : '';
      $('j-annonce-prix').classList.toggle('cache', enAttente);
      // Avant / maintenant : les annonces précédentes de ce joueur pendant ce tour
      const siennes = e.annonces.filter((a) => a.joueurId === p.id);
      const avant = enAttente ? siennes : siennes.slice(0, -1);
      $('j-annonce-avant').textContent = avant.length
        ? 'Avant : ' + avant.map((a) => `${a.achat}–${a.vente}`).join(' → ') + (enAttente ? '' : ' · maintenant :')
        : '';
      $('j-annonce-avant').classList.toggle('cache', !avant.length);
      const places = $('j-places');
      places.classList.toggle('cache', enAttente);
      if (!enAttente) {
        const max = p.dealsMax || 1;
        const recus = Math.min(max, p.dealsRecus || 0);
        vider(places);
        for (let k = 0; k < max; k++) places.appendChild(el('i', k < recus ? 'pris' : ''));
        places.appendChild(el('span', null, recus >= max ? 'Annonce remplie'
          : `${recus} contrat${recus > 1 ? 's' : ''} pris sur ${max}`));
      }
    }
    remplirOffres($('j-bids'), bids, 'Plus disponible', peutRepondre, moi.id);
    remplirOffres($('j-asks'), asks, 'Plus disponible', peutRepondre, moi.id);
    $('btn-passer').classList.toggle('cache', !peutRepondre);
    $('btn-passer').textContent = prisIci ? 'J’ai fini' : 'Passe (je ne prends rien)';

    // Historique des annonces du tour (par joueur)
    rendreAnnonces($('j-annonces'), $('j-annonces-panneau'), e, moi.id);

    // Écrans « Prêts ? » (avant le tour) et STOP (avant la révélation)
    rendrePrets(e, moi, grande);
    rendreStop(e, moi, mesDealsTour);

    // Feuille de score : cachée tant qu'il n'y a aucun deal (elle n'encombre pas l'écran)
    $('j-feuille-panneau').classList.toggle('cache', !e.mesDeals.length);
    const gt = $('j-gains-tours');
    vider(gt);
    e.mesGains.forEach((g, i) => {
      const s = el('span', classeSigne(g), `Tour ${i + 1} : ${fmtSigne(g)}`);
      gt.appendChild(s);
    });
    if (e.mesGains.length) gt.appendChild(el('span', classeSigne(total), `Total : ${fmtSigne(total)}`));
    const corps = $('j-feuille');
    vider(corps);
    if (!e.mesDeals.length) {
      const tr = el('tr');
      const td = el('td', 'doux', 'Aucun deal pour l’instant.');
      td.colSpan = 6;
      tr.appendChild(td);
      corps.appendChild(tr);
    }
    e.mesDeals.slice().reverse().forEach((d) => {
      const tr = el('tr');
      tr.appendChild(el('td', 'num', d.tour));
      tr.appendChild(el('td', 'num', fmtHeure(d.t)));
      tr.appendChild(el('td', d.sens === 'achat' ? 'vert' : 'rouge', d.sens === 'achat' ? 'Achat' : 'Vente'));
      tr.appendChild(el('td', 'num', d.prix));
      tr.appendChild(el('td', null, d.contrepartie));
      tr.appendChild(el('td', 'num ' + classeSigne(d.gain), d.gain === null ? 'à révéler' : fmtSigne(d.gain)));
      corps.appendChild(tr);
    });

    // Révélation
    const h = e.phase === 'revelation' ? e.historique.find((x) => x.tour === e.tour) : null;
    $('j-revelation').classList.toggle('cache', !h);
    if (h) {
      rendreRevelation(h, $('j-somme'), $('j-cartes'), moi.id);
      const g = h.gains.find((x) => x.id === moi.id);
      const gain = g ? g.gain : 0;
      const mg = $('j-mon-gain');
      const msg = $('j-gain-msg');
      const cleGain = e.code + '-' + h.tour + '-gain';
      const texteGain = (v) => 'Ton gain ce tour : ' + fmtSigne(v);
      const messageGain = gain > 0 ? 'Bien joué !' : gain < 0 ? 'Aïe… la Corbeille ne t’a pas souri.' : 'Ni gagné, ni perdu.';
      if (!animations.has(cleGain)) {
        animations.add(cleGain);
        mg.dataset.anime = '1';
        mg.className = 'mon-gain attente';
        mg.textContent = texteGain(0);
        msg.textContent = '';
        msg.className = 'gain-msg';
        // On attend que la somme ait fini de défiler (2,2 s), puis le gain compte à son tour.
        setTimeout(() => {
          if (!etat || etat.phase !== 'revelation') return; // partie déjà terminée : pas de confettis par-dessus le podium
          mg.className = 'mon-gain ' + classeSigne(gain);
          $('j-detail-gains').classList.remove('cache');
          poserDetailNews($('j-somme-news'), h, false);
          compter(mg, gain, 900, texteGain, () => {
            mg.dataset.anime = '';
            mg.classList.add(gain < 0 ? 'perd' : 'gagne');
            msg.textContent = messageGain;
            msg.className = 'gain-msg montre ' + classeSigne(gain);
            if (gain > 0) { confettis(Math.min(80, 30 + gain * 3)); vibrer([40, 30, 40, 30, 120]); }
            else if (gain < 0) vibrer(200);
          });
        }, decalRevelation + dureeRevelation(h.cartes.length) + 200);
      } else if (mg.dataset.anime !== '1') {
        mg.textContent = texteGain(gain);
        mg.className = 'mon-gain ' + classeSigne(gain);
        msg.textContent = messageGain;
        msg.className = 'gain-msg ' + classeSigne(gain);
      }
      const det = $('j-detail-gains');
      // Le détail contient la somme : caché tant que la valeur de la Corbeille n'est pas tombée.
      det.classList.toggle('cache', mg.dataset.anime === '1' && mg.classList.contains('attente'));
      vider(det);
      mesDealsTour.forEach((d) => {
        det.appendChild(el('li', null, d.sens === 'achat'
          ? `Achat à ${d.prix} : ${h.somme} − ${d.prix} = ${fmtSigne(h.somme - d.prix)}`
          : `Vente à ${d.prix} : ${d.prix} − ${h.somme} = ${fmtSigne(d.prix - h.somme)}`));
      });
      if (!mesDealsTour.length) det.appendChild(el('li', null, 'Aucun deal ce tour-ci : gain nul.'));
      poserDetailNews($('j-somme-news'), h, det.classList.contains('cache'));
    } else $('j-somme-news').classList.add('cache');
    rendreClassementTour($('j-classement'), $('j-classement-liste'), $('j-classement-sur'), h, moi.id);
  }

  /* ---------- Avant le tour : « Prêts ? » ---------- */
  function rendrePrets(e, moi, carteEnGrand) {
    const box = $('j-prets');
    const voir = e.phase === 'distribution' && moi.participe && !carteEnGrand;
    box.classList.toggle('cache', !voir);
    if (!voir) return;
    const nouveau = box.dataset.tour !== e.code + ':' + e.tour;
    if (nouveau) {
      box.dataset.tour = e.code + ':' + e.tour;
      box.classList.remove('entre');
      void box.offsetWidth;
      if (!mouvementReduit()) box.classList.add('entre');
    }
    $('j-prets-num').textContent = e.tour;
    $('j-prets-total').textContent = e.nbTours || '';
    document.querySelector('#j-prets .ep-sur').classList.toggle('cache', !e.nbTours);
    const joueurs = e.joueurs.filter((j) => !j.exclu);
    // Moi d'abord, puis les autres dans l'ordre d'arrivée
    joueurs.sort((a, b) => (a.id === moi.id ? -1 : b.id === moi.id ? 1 : 0));
    const grille = $('j-prets-grille');
    if (nouveau || grille.dataset.cle !== joueurs.map((j) => j.id).join(',')) {
      grille.dataset.cle = joueurs.map((j) => j.id).join(',');
      vider(grille);
      joueurs.forEach((j, i) => {
        const d = el('div', 'ep-joueur' + (j.id === moi.id ? ' moi' : ''));
        d.dataset.id = j.id;
        d.style.setProperty('--d', (120 + i * 60) + 'ms');
        const a = el('span', 'avatar');
        poserAvatar(a, Number.isInteger(j.avatar) ? j.avatar : 0);
        d.appendChild(a);
        d.appendChild(el('span', 'ep-nom', j.id === moi.id ? 'Toi' : j.nom.split(' ')[0]));
        grille.appendChild(d);
      });
    }
    let prets = 0;
    joueurs.forEach((j) => {
      const d = grille.querySelector(`[data-id="${CSS.escape(j.id)}"]`);
      if (!d) return;
      if (j.pret) prets++;
      if (j.pret && !d.classList.contains('pret') && !nouveau && !mouvementReduit()) {
        d.classList.add('vient'); // le ✓ « pop » quand le joueur vient de regarder sa carte
        setTimeout(() => d.classList.remove('vient'), 600);
      }
      d.classList.toggle('pret', !!j.pret);
    });
    const total = joueurs.length;
    const tous = prets >= total;
    $('j-prets-jauge').style.transform = `scaleX(${total ? prets / total : 0})`;
    $('j-prets-compte').textContent = tous ? 'Tout le monde est prêt !' : `${prets} joueur${prets > 1 ? 's' : ''} prêt${prets > 1 ? 's' : ''} sur ${total}`;
    $('j-prets-texte').textContent = tous ? 'On peut y aller.' : 'Regardez vos cartes…';
    box.classList.toggle('tous', tous);
    const btn = $('btn-p-lancer');
    btn.classList.toggle('cache', !moi.chef);
    btn.textContent = tous ? 'Lancer le tour' : `Lancer quand même (${prets}/${total})`;
    $('j-prets-attente').classList.toggle('cache', !!moi.chef);
  }
  $('btn-p-lancer').addEventListener('click', () => $('btn-c-lancer').click());

  /* ---------- STOP : la Corbeille attend d'être révélée ---------- */
  function rendreStop(e, moi, mesDealsTour) {
    const box = $('j-stop');
    const voir = e.phase === 'stop' && moi.participe;
    box.classList.toggle('cache', !voir);
    if (!voir) return;
    const scene = $('j-stop-scene');
    if (!scene.firstChild) scene.innerHTML = DESSIN_CORBEILLE; // dessin fixe, aucune donnée de joueur
    const chips = $('j-stop-chips');
    vider(chips);
    const chip = (texte, valeur, classe) => {
      const c = el('span', 'es-chip');
      c.appendChild(document.createTextNode(texte + ' '));
      c.appendChild(el('b', classe || null, valeur));
      chips.appendChild(c);
    };
    mesDealsTour.forEach((d) => chip(d.sens === 'achat' ? 'Achat' : 'Vente', String(d.prix), d.sens === 'achat' ? 'bleu' : 'rouge'));
    if (!mesDealsTour.length) chip('Deals', '0');
    chip('Contrats', `${moi.dealsTour}/${e.contrats}`);
    chip('Position', fmtSigne(moi.position), classeSigne(moi.position));
    if (moi.carte !== null) {
      const rouge = moi.enseigne === 'coeur' || moi.enseigne === 'carreau';
      chip('Ta carte', (moi.carte === 1 ? 'A' : moi.carte) + (SYMBOLES[moi.enseigne] || ''), rouge ? 'rouge' : null);
    }
    $('btn-s-reveler').classList.toggle('cache', !moi.chef);
    $('j-stop-attente').classList.toggle('cache', !!moi.chef);
  }
  $('btn-s-reveler').addEventListener('click', () => $('btn-c-reveler').click());

  /* ---------- Classement après chaque tour, façon jeu télé ---------- */
  const HAUTEUR_LIGNE = 62;
  function rendreClassementTour(box, liste, elSur, h, moiId) {
    const e = etat;
    box.classList.toggle('cache', !h);
    if (!h) { box.classList.remove('plein', 'termine'); return; }
    elSur.textContent = e.nbTours ? `Après le tour ${h.tour} sur ${e.nbTours}` : `Après le tour ${h.tour}`;
    // Totaux avant ce tour et après ce tour, à partir des tours déjà révélés
    const totaux = new Map();
    for (const r of e.historique) {
      if (r.tour > h.tour) continue;
      for (const g of r.gains) {
        const t = totaux.get(g.id) || { id: g.id, nom: g.nom, avant: 0, gain: 0 };
        if (r.tour < h.tour) t.avant += g.gain; else t.gain += g.gain;
        totaux.set(g.id, t);
      }
    }
    const lignes = [...totaux.values()];
    const avant = [...lignes].sort((a, b) => b.avant - a.avant || a.nom.localeCompare(b.nom));
    const apres = [...lignes].sort((a, b) => (b.avant + b.gain) - (a.avant + a.gain) || a.nom.localeCompare(b.nom));
    liste.style.height = (lignes.length * HAUTEUR_LIGNE) + 'px';
    const cle = e.code + '-' + h.tour + '-classement-' + box.id;
    const dejaFait = animations.has(cle);
    if (liste.dataset.cle === cle) return; // déjà construit pour ce tour
    liste.dataset.cle = cle;
    vider(liste);
    box.classList.remove('attente', 'arrivee', 'plein', 'termine'); // l'encadré sert d'un tour à l'autre
    const elems = lignes.map((l) => {
      const ia = avant.indexOf(l);
      const ib = apres.indexOf(l);
      const d = el('div', 'ct-ligne' + (l.id === moiId ? ' moi' : ''));
      d.appendChild(el('b', 'ct-rang', String(ia + 1)));
      const a = el('span', 'avatar');
      poserAvatar(a, avatarDe(l.id));
      d.appendChild(a);
      d.appendChild(el('span', 'ct-nom', l.id === moiId ? l.nom + ' (toi)' : l.nom));
      d.appendChild(el('span', 'ct-gain ' + classeSigne(l.gain), fmtSigne(l.gain)));
      d.appendChild(el('span', 'ct-fleche'));
      d.appendChild(el('b', 'ct-total ' + classeSigne(l.avant), fmtSigne(l.avant)));
      liste.appendChild(d);
      return { l, d, ia, ib };
    });
    const placer = (x, i) => {
      x.d.style.transform = `translateY(${i * HAUTEUR_LIGNE}px)`;
      x.d.classList.toggle('premier', i === 0);
      x.d.querySelector('.ct-rang').textContent = String(i + 1);
    };
    const finir = (anime) => {
      elems.forEach((x) => {
        placer(x, x.ib);
        const t = x.d.querySelector('.ct-total');
        const v = x.l.avant + x.l.gain;
        if (!anime) { t.textContent = fmtSigne(v); t.className = 'ct-total ' + classeSigne(v); }
        const f = x.d.querySelector('.ct-fleche');
        f.textContent = x.ib < x.ia ? '▲' + (x.ia - x.ib) : x.ib > x.ia ? '▼' + (x.ib - x.ia) : '=';
        f.className = 'ct-fleche ' + (x.ib < x.ia ? 'monte' : x.ib > x.ia ? 'descend' : '');
        x.d.classList.add('fini');
        x.d.classList.remove('montre');
      });
    };
    const depart = decalRevelation + dureeRevelation(h.cartes.length) + 2300;
    /** Le classement prend tout l'écran ; les lignes entrent par la gauche, l'une après l'autre. */
    const ouvrir = () => {
      box.classList.remove('attente');
      box.classList.add('plein', 'arrivee');
      elems.forEach((x, k) => setTimeout(() => x.d.classList.add('arrive'), 250 + k * 90));
      return 250 + elems.length * 90 + 450; // fin de l'entrée des lignes
    };
    const termine = (ms) => setTimeout(() => box.classList.add('termine'), ms); // le bouton « Continuer » arrive
    if (dejaFait || mouvementReduit() || h.tour === 1) {
      // Au 1er tour, il n'y a pas d'« avant » : on affiche directement le classement.
      elems.forEach((x) => placer(x, x.ib));
      if (h.tour === 1 && !dejaFait && !mouvementReduit()) {
        animations.add(cle);
        box.classList.add('attente');
        elems.forEach((x) => { x.d.querySelector('.ct-total').textContent = fmtSigne(0); });
        setTimeout(() => {
          if (!box.isConnected || liste.dataset.cle !== cle) return;
          const entree = ouvrir();
          elems.forEach((x, k) => setTimeout(() => {
            compter(x.d.querySelector('.ct-total'), x.l.gain, 700, fmtSigne, () => {});
            x.d.querySelector('.ct-total').className = 'ct-total ' + classeSigne(x.l.gain);
          }, 250 + k * 90));
          termine(entree + 400);
        }, depart);
      } else finir(false);
      return;
    }
    animations.add(cle);
    elems.forEach((x) => placer(x, x.ia));
    box.classList.add('attente');
    setTimeout(() => {
      if (!box.isConnected || liste.dataset.cle !== cle) return;
      const entree = ouvrir();
      // 1) le gain du tour de chacun s'affiche
      elems.forEach((x, k) => setTimeout(() => x.d.classList.add('montre'), entree + k * 120));
      // 2) les totaux comptent jusqu'au nouveau score
      const compte = entree + 200 + elems.length * 120;
      setTimeout(() => elems.forEach((x) => {
        const t = x.d.querySelector('.ct-total');
        const v = x.l.avant + x.l.gain;
        compterDe(t, x.l.avant, v, 700, fmtSigne);
        t.className = 'ct-total ' + classeSigne(v);
      }), compte);
      // 3) les lignes glissent à leur nouvelle place
      setTimeout(() => { finir(true); vibrer(30); }, compte + 1000);
      termine(compte + 2100);
    }, depart);
  }
  // « Continuer » : le classement quitte le plein écran et reste dans la page, sous la révélation.
  document.querySelectorAll('[data-ct-fermer]').forEach((b) => b.addEventListener('click', () => {
    b.closest('.classement-tour').classList.remove('plein');
  }));
  /** Compte d'une valeur à une autre (le total passe de l'ancien score au nouveau). */
  function compterDe(elt, de, a, ms, format) {
    if (mouvementReduit()) { elt.textContent = format(a); return; }
    const debut = performance.now();
    const pas = (now) => {
      const p = Math.min(1, (now - debut) / ms);
      elt.textContent = format(Math.round(de + (a - de) * (1 - Math.pow(1 - p, 3))));
      if (p < 1) requestAnimationFrame(pas);
    };
    requestAnimationFrame(pas);
  }

  /*
   * Liste d'offres « stable » : une ligne déjà affichée est conservée tant que l'offre existe.
   * Si on reconstruisait tout à chaque mise à jour, un doigt posé sur « Deal ! » pendant
   * qu'un autre deal arrive perdrait son appui.
   */
  function remplirOffres(ul, offres, texteVide, ouvert, moiId) {
    const existantes = new Map();
    for (const li of [...ul.children]) {
      if (li.dataset.id) existantes.set(li.dataset.id, li); else li.remove();
    }
    const voulues = new Set(offres.map((o) => o.id));
    for (const [id, li] of existantes) if (!voulues.has(id)) { li.remove(); existantes.delete(id); }

    offres.forEach((o, i) => {
      const mienne = o.joueurId === moiId;
      let li = existantes.get(o.id);
      if (!li) {
        li = el('li', o.cote + (mienne ? ' mienne' : ''));
        li.dataset.id = o.id;
        const info = el('div', 'offre-info');
        info.appendChild(el('span', 'offre-prix', o.prix));
        info.appendChild(el('span', 'offre-qui', (mienne ? 'Toi' : o.nom) + (o.cote === 'achat' ? ' achète' : ' vend')));
        li.appendChild(info);
        let bouton;
        if (mienne) {
          bouton = el('button', 'btn btn-gris', 'Ton annonce');
          bouton.disabled = true;
        } else if (o.cote === 'achat') {
          // Il achète → moi je lui vends
          bouton = el('button', 'btn btn-deal', 'DEAL\u202F!');
          bouton.setAttribute('aria-label', `Deal : je lui vends à ${o.prix}`);
          bouton.dataset.accepter = o.id;
        } else {
          bouton = el('button', 'btn btn-deal', 'DEAL\u202F!');
          bouton.setAttribute('aria-label', `Deal : je lui achète à ${o.prix}`);
          bouton.dataset.accepter = o.id;
        }
        bouton.type = 'button';
        li.appendChild(bouton);
      }
      const bouton = li.querySelector('button');
      if (bouton.dataset.accepter && bouton.dataset.attente !== '1') {
        bouton.disabled = !ouvert;
      }
      if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] || null); // ne bouge que si l'ordre change
    });

    if (!offres.length) ul.appendChild(el('li', 'vide', texteVide));
  }

  // ---------- Écran de l'animateur ----------
  function rendreAnimateur() {
    const e = etat;
    const actifs = e.joueurs.filter((j) => !j.exclu);
    $('a-nb-entete').textContent = actifs.length;
    $('a-badge-demo').classList.toggle('cache', !e.demo);
    chargerLien(e.code);
    const lobby = e.phase === 'attente';
    $('a-lobby').classList.toggle('cache', !lobby);
    $('btn-fermer-salle').classList.toggle('cache', !lobby);
    $('a-jeu').classList.toggle('cache', lobby);
    if (lobby) rendreLobbyAnimateur(actifs); else rendreJeuAnimateur(actifs);
  }

  function rendreLobbyAnimateur(actifs) {
    const e = etat;
    $('a-nb').textContent = actifs.length;
    remplirListeJoueurs($('a-liste-lobby'), actifs, { exclure: true });
    $('a-demo').classList.toggle('cache', !e.demo);
    majReglagesLobby('sel-', $('a-conseil'), actifs.length);
    const manque = e.minJoueurs - actifs.length;
    $('btn-demarrer').disabled = manque > 0;
    $('a-min').textContent = manque > 0
      ? `Il faut au moins ${e.minJoueurs} joueurs pour lancer (encore ${manque}).`
      : `Prêt : ${actifs.length} joueurs, ${LIB_PARTIE[e.partie]}.`;
  }

  function rendreJeuAnimateur(actifs) {
    const e = etat;
    const p = e.parole;
    $('a-tour').textContent = `Tour ${fmtTour(e)}` + (e.phase === 'trading' && p ? ` · tour de table ${p.table}/${p.tables}` : '');
    majChronoPartie();
    rendreNews($('a-news'), e.phase === 'trading' || e.phase === 'stop' ? e.news : null);
    rendreAnnonces($('a-annonces'), $('a-annonces-panneau'), e, null);
    let textePhase = '';
    if (e.phase === 'distribution') {
      const actifs = e.joueurs.filter((j) => !j.exclu);
      const prets = actifs.filter((j) => j.pret).length;
      textePhase = prets >= actifs.length
        ? `Tout le monde a vu sa carte (${prets}/${actifs.length}) : lance le tour !`
        : `Cartes distribuées : ${prets}/${actifs.length} joueurs ont vu leur carte.`;
    }
    else if (e.phase === 'trading' && p) {
      textePhase = p.etape === 'news' ? 'Flash info ! La parole reprend dans un instant…'
        : p.etape === 'annonce' ? `${p.nom} annonce ses prix…`
          : `${p.dealsRecus} contrat${p.dealsRecus > 1 ? 's' : ''} pris sur ${p.dealsMax} · ${p.repondus.length} joueur${p.repondus.length > 1 ? 's ont' : ' a'} fini`;
    } else if (e.phase === 'stop') textePhase = 'Stop ! Les tours de table sont terminés.';
    else if (e.phase === 'revelation') textePhase = 'Révélation';
    const phase = $('a-phase');
    phase.textContent = textePhase;
    phase.className = 'phase ' + (e.phase === 'trading' ? 'vert' : '');
    const parle = e.phase === 'trading' && p && p.etape !== 'news';
    $('a-chrono').textContent = parle ? p.nom : e.phase === 'trading' ? 'Flash info' : e.phase === 'stop' ? 'Stop' : '—';
    $('a-avatar').classList.toggle('cache', !parle);
    if (parle) poserAvatar($('a-avatar'), avatarDe(p.id));
    afficherOrdre($('a-ordre'), p, null);
    $('btn-joueur-suivant').classList.toggle('cache', e.phase !== 'trading');

    $('btn-lancer').classList.toggle('cache', e.phase !== 'distribution');
    $('btn-arreter').classList.toggle('cache', e.phase !== 'trading');
    $('btn-reveler').classList.toggle('cache', e.phase !== 'stop');
    $('btn-suivant').classList.toggle('cache', !(e.phase === 'revelation' && !dernierTour(e)));
    $('btn-terminer').classList.toggle('cache', e.phase !== 'revelation');
    $('btn-terminer').textContent = dernierTour(e) ? 'Terminer : voir le débrief' : 'Terminer la partie maintenant';

    const prix = e.deals.map((d) => d.prix);
    $('a-nbdeals').textContent = e.deals.length;
    $('a-dernier').textContent = prix.length ? prix[prix.length - 1] : '—';
    const cleA = e.code + ':' + e.tour;
    if (dealsComptes.a && dealsComptes.a.cle === cleA && prix.length > dealsComptes.a.n) battre($('a-dernier'));
    dealsComptes.a = { cle: cleA, n: prix.length };
    dessinerCourbe($('a-courbe'), $('a-courbe-bornes'), prix);

    // Le tableau des deals
    const tab = $('a-tableau');
    const premierRendu = dealsVus === null;
    if (premierRendu) dealsVus = new Set();
    vider(tab);
    if (!e.deals.length) tab.appendChild(el('li', 'vide', 'Aucun deal pour l’instant.'));
    e.deals.slice().reverse().forEach((d) => {
      const nouveau = !premierRendu && !dealsVus.has(d.id);
      const li = el('li', nouveau ? 'nouveau' : '');
      li.appendChild(el('span', 'prix', d.prix));
      li.appendChild(el('span', 'heure', fmtHeure(d.t)));
      li.appendChild(el('span', 'qui', `${d.acheteurNom} achète à ${d.vendeurNom}`));
      tab.appendChild(li);
      dealsVus.add(d.id);
    });

    // Offres actives
    const off = $('a-offres');
    vider(off);
    if (!e.offres.length) off.appendChild(el('li', 'vide', e.phase === 'trading' ? 'En attente de l’annonce…' : '—'));
    e.offres.slice().sort((a, b) => (a.cote === b.cote ? (a.cote === 'achat' ? b.prix - a.prix : a.prix - b.prix) : a.cote === 'achat' ? -1 : 1))
      .forEach((o) => {
        const li = el('li', o.cote);
        li.appendChild(el('span', null, o.nom + (o.cote === 'achat' ? ' achète' : ' vend')));
        li.appendChild(el('span', null, o.prix));
        off.appendChild(li);
      });

    // Révélation
    const h = e.phase === 'revelation' ? e.historique.find((x) => x.tour === e.tour) : null;
    $('a-revelation').classList.toggle('cache', !h);
    if (h) {
      $('a-rev-tour').textContent = h.tour;
      rendreRevelation(h, $('a-somme'), $('a-cartes'), null);
      const ul = $('a-gains');
      ul.classList.toggle('cache', $('a-somme').dataset.anime === '1'); // gains montrés après la somme
      poserDetailNews($('a-somme-news'), h, $('a-somme').dataset.anime === '1');
      vider(ul);
      h.gains.slice().sort((a, b) => b.gain - a.gain).forEach((g) => {
        const li = el('li');
        li.appendChild(el('span', null, g.nom));
        li.appendChild(el('span', classeSigne(g.gain), fmtSigne(g.gain)));
        ul.appendChild(li);
      });
    }
    rendreClassementTour($('a-classement'), $('a-classement-liste'), $('a-classement-sur'), h, null);

    // Joueurs
    const totaux = new Map();
    e.historique.forEach((r) => r.gains.forEach((g) => totaux.set(g.id, (totaux.get(g.id) || 0) + g.gain)));
    const corps = $('a-joueurs');
    vider(corps);
    e.joueurs.forEach((j) => {
      const tr = el('tr');
      tr.appendChild(el('td', null, j.nom + (j.robot ? ' (robot)' : '')));
      tr.appendChild(el('td', j.exclu ? 'rouge' : j.connecte ? 'vert' : 'doux', j.exclu ? 'exclu' : j.connecte ? 'en ligne' : 'hors ligne'));
      tr.appendChild(el('td', 'num', j.exclu ? '—' : fmtSigne(j.position)));
      tr.appendChild(el('td', 'num' + (j.dealsTour >= e.contrats ? ' rouge' : ''), `${j.dealsTour} / ${e.contrats}`));
      const tot = totaux.has(j.id) ? totaux.get(j.id) : null;
      tr.appendChild(el('td', 'num ' + classeSigne(tot), fmtSigne(tot)));
      const td = el('td');
      if (!j.exclu) {
        const b = el('button', 'btn btn-gris btn-petit', 'Exclure');
        b.type = 'button';
        b.dataset.exclure = j.id;
        b.dataset.nom = j.nom;
        td.appendChild(b);
      }
      tr.appendChild(td);
      corps.appendChild(tr);
    });
  }

  // ---------- Débrief de fin de partie ----------
  /** Les 3 premiers sur un podium : 2e à gauche, 1er au centre, 3e à droite. */
  const initiales = (nom) => String(nom).split(/\s+/).filter(Boolean).slice(0, 2).map((m) => m[0]).join('').toUpperCase();
  function construirePodium(cont, classement, moiId) {
    vider(cont);
    const top = classement.slice(0, 3);
    [1, 0, 2].forEach((i) => {
      const l = top[i];
      if (!l) return;
      const col = el('div', 'podium-col p' + (i + 1) + (l.id === moiId ? ' moi' : ''));
      const et = el('div', 'podium-etiquette');
      if (i === 0) {
        const couronne = el('div', 'podium-couronne');
        couronne.innerHTML = '<svg viewBox="0 0 40 26" aria-hidden="true"><path d="M3 24 L6 6 L14 15 L20 2 L26 15 L34 6 L37 24 Z" fill="#ffd54a" stroke="#b8860b" stroke-width="2" stroke-linejoin="round"/><circle cx="20" cy="17" r="2.6" fill="#c0392b"/><circle cx="11" cy="19" r="1.8" fill="#1c6fae"/><circle cx="29" cy="19" r="1.8" fill="#1c6fae"/></svg>';
        et.appendChild(couronne);
      }
      const av = el('div', 'podium-avatar');
      poserAvatar(av, Number.isInteger(l.avatar) ? l.avatar : 0);
      et.appendChild(av);
      et.appendChild(el('div', 'podium-nom', l.nom + (l.id === moiId ? ' (toi)' : '')));
      et.appendChild(el('div', 'podium-score ' + classeSigne(l.total), fmtSigne(l.total)));
      col.appendChild(et);
      const m = el('div', 'podium-marche');
      m.appendChild(el('span', 'podium-rang', l.rang));
      col.appendChild(m);
      cont.appendChild(col);
    });
  }

  /*
   * Fin de partie, façon jeu télé : le 3e monte sur le podium, puis le 2e,
   * puis roulement de tambour… et le 1er. Ensuite, le résultat du joueur.
   */
  let minuteursPodium = [];
  let finalePodium = null;
  function montrerResultat(e, f, moiId) {
    effacerEffets(); // ni STOP, ni tampon, ni confettis du dernier tour par-dessus le podium
    const scene = $('res-podium');
    construirePodium(scene, f.classement, moiId);
    // Les suivants (4e, 5e…) sous le podium, révélés après le 1er
    const suite = $('res-suite');
    vider(suite);
    suite.classList.remove('montre');
    f.classement.slice(3).forEach((l, i) => {
      const li = el('li', l.id === moiId ? 'moi' : null);
      li.style.setProperty('--d', (i * 70) + 'ms');
      li.appendChild(el('b', 'res-suite-rang', l.rang));
      const a = el('span', 'avatar');
      poserAvatar(a, Number.isInteger(l.avatar) ? l.avatar : 0);
      li.appendChild(a);
      li.appendChild(el('span', 'res-suite-nom', l.nom + (l.id === moiId ? ' (toi)' : '')));
      li.appendChild(el('b', 'res-suite-score ' + classeSigne(l.total), fmtSigne(l.total)));
      suite.appendChild(li);
    });
    const annonce = $('res-annonce');
    const zoneMoi = $('res-moi');
    zoneMoi.classList.remove('montre');
    annonce.className = 'res-annonce';
    annonce.textContent = '';
    $('btn-res-passer').classList.remove('cache');
    $('resultat').classList.remove('cache');
    minuteursPodium.forEach(clearTimeout);
    minuteursPodium = [];

    const col = (n) => scene.querySelector('.p' + n);
    const dire = (texte, classe) => {
      annonce.className = 'res-annonce';
      void annonce.offsetWidth;
      annonce.textContent = texte;
      annonce.className = 'res-annonce dit' + (classe ? ' ' + classe : '');
    };
    const sortir = (n) => { const c = col(n); if (c) c.classList.add('sort'); };

    // Ce que le joueur voit à la fin : son rang, son score qui compte, ses prix.
    const prixDe = (nom) => [
      ['Trader du jour', f.prix.trader], ['Gestionnaire de risque', f.prix.risque], ['Teneur de marché', f.prix.teneur],
    ].filter(([, p]) => p.noms.includes(nom)).map(([t]) => t);
    const ul = $('res-prix');
    vider(ul);
    let total;
    if (moiId) {
      const moi = f.classement.find((l) => l.id === moiId);
      total = moi ? moi.total : 0;
      const n = f.classement.length;
      $('res-sur').textContent = 'Ton résultat';
      $('res-titre').textContent = !moi ? '' : moi.rang === 1 ? 'Tu gagnes la partie !' : `Tu finis ${moi.rang}e sur ${n}`;
      $('res-message').textContent = !moi ? '' : moi.rang === 1 ? 'Le meilleur trader de la salle, c’est toi.'
        : total > 0 ? 'Partie gagnante : tu repars avec plus que tu n’es venu.'
        : total < 0 ? 'Partie perdante… Garde ta règle pour la prochaine fois.' : 'Pile à l’équilibre.';
      if (moi) prixDe(moi.nom).forEach((t, i) => {
        const li = el('li', null, 'Prix : ' + t);
        li.style.animationDelay = (0.9 + i * 0.15) + 's';
        ul.appendChild(li);
      });
    } else {
      total = f.prix.trader.valeur || 0;
      $('res-sur').textContent = 'Trader du jour';
      $('res-titre').textContent = f.prix.trader.noms.length ? f.prix.trader.noms.join(' & ') : 'Personne';
      $('res-message').textContent = 'Meilleur total de la partie';
    }
    const sc = $('res-score');
    sc.className = 'res-score ' + classeSigne(total);
    sc.textContent = fmtSigne(0);

    let fini = false;
    finalePodium = () => {
      if (fini) return;
      fini = true;
      minuteursPodium.forEach(clearTimeout);
      [3, 2, 1].forEach(sortir);
      suite.classList.add('montre');
      $('btn-res-passer').classList.add('cache');
      dire(f.prix.trader.noms.length > 1 ? 'Égalité au sommet !' : 'Bravo ' + (f.classement[0] ? f.classement[0].nom : '') + ' !', 'or');
      zoneMoi.classList.add('montre');
      setTimeout(() => compter(sc, total, 1100, fmtSigne, () => {
        sc.classList.add('fini');
        if (moiId && total > 0) vibrer([40, 30, 40]);
      }), 300);
      $('btn-res-fermer').focus({ preventScroll: true });
    };

    if (mouvementReduit()) { finalePodium(); return; }
    const etape = (ms, fn) => minuteursPodium.push(setTimeout(fn, ms));
    // On annonce le vrai rang : en cas d'égalité, deux joueurs peuvent être « 2e ex æquo ».
    const place = (i) => {
      const l = f.classement[i];
      if (!l) return '';
      const exAequo = f.classement.filter((x) => x.rang === l.rang).length > 1;
      return (l.rang === 1 ? '1re place' : l.rang + 'e place') + (exAequo ? ' ex æquo' : '');
    };
    etape(400, () => dire(place(2)));
    etape(900, () => { sortir(3); vibrer(40); });
    etape(2300, () => dire(place(1)));
    etape(2800, () => { sortir(2); vibrer(40); });
    etape(4200, () => dire('Et la 1re place revient à…', 'suspense'));
    etape(6200, () => { sortir(1); dire('Trader du jour !', 'or'); confettis(150); vibrer([60, 40, 60, 40, 220]); });
    etape(8200, () => finalePodium());
  }
  $('btn-res-passer').addEventListener('click', () => { if (finalePodium) finalePodium(); });
  $('btn-res-fermer').addEventListener('click', () => $('resultat').classList.add('cache'));

  function rendreFin() {
    const e = etat;
    const f = e.final;
    if (!f) return;
    const moiId = e.moi ? e.moi.id : null;
    const estAnimateur = e.role === 'animateur';
    const chef = !estAnimateur && !!e.moi.chef;
    const premiereFois = !animations.has(e.code + '-fin');
    const n = f.classement.length;

    // En-tête : mon résultat
    const moiL = moiId ? f.classement.find((l) => l.id === moiId) : null;
    const fm = $('f-moi');
    if (moiL) {
      fm.textContent = moiL.rang === 1 ? `Tu as gagné ! ${fmtSigne(moiL.total)}` : `Tu finis ${moiL.rang}e sur ${n} · ${fmtSigne(moiL.total)}`;
      fm.className = 'fin-moi ' + classeSigne(moiL.total);
    } else {
      fm.textContent = `${n} joueurs · ${f.toursJoues} tour${f.toursJoues > 1 ? 's' : ''}`;
      fm.className = 'fin-moi';
    }
    $('f-sommes').textContent = (f.sommes.length
      ? 'La Corbeille valait : ' + f.sommes.map((v, i) => `tour ${i + 1} = ${v}`).join(' · ')
      : '') + (f.news && f.news.length ? ' — Flash info : ' + f.news.map((n) => `tour ${n.tour}, ${n.titre} (${n.effet})`).join(' · ') : '')
      + (f.cloturee ? ' — Partie arrêtée par la cloche de clôture.' : '');

    // Podium : 2e, 1er, 3e
    const podium = $('f-podium');
    construirePodium(podium, f.classement, moiId);
    podium.querySelectorAll('.podium-col').forEach((c) => c.classList.add('sort'));

    // Les 3 prix
    const prix = $('f-prix');
    vider(prix);
    const cartesPrix = [
      { titre: 'Trader du jour', p: f.prix.trader, detail: (v) => `Meilleur total : ${fmtSigne(v)}` },
      { titre: 'Gestionnaire de risque', p: f.prix.risque, detail: (v) => `Pire tour : ${fmtSigne(v)} (le moins mauvais)` },
      { titre: 'Teneur de marché', p: f.prix.teneur, detail: (v) => `${v} deal${v > 1 ? 's' : ''} conclus` },
    ];
    cartesPrix.forEach((c, i) => {
      const dv = el('div', 'carte-prix' + (premiereFois ? ' apparition' : ''));
      if (premiereFois) dv.style.animationDelay = (1.1 + i * 0.1) + 's';
      const txt = el('div', 'prix-texte');
      txt.appendChild(el('div', 'titre', c.titre));
      txt.appendChild(el('div', 'petit', c.p.noms.length ? c.detail(c.p.valeur) : ''));
      dv.appendChild(txt);
      dv.appendChild(el('div', 'gagnant', c.p.noms.length ? c.p.noms.join(' & ') : 'Personne'));
      prix.appendChild(dv);
    });

    // Tous les joueurs : rang, score et stats sur une ligne
    const cl = $('f-classement');
    vider(cl);
    f.classement.forEach((l, i) => {
      const li = el('li', 'ligne-cl' + (l.id === moiId ? ' moi' : '') + (premiereFois ? ' apparition' : ''));
      if (premiereFois) li.style.animationDelay = (1.3 + i * 0.06) + 's';
      li.appendChild(el('span', 'cl-rang', l.rang));
      li.appendChild(avatarEl(Number.isInteger(l.avatar) ? l.avatar : 0, 'cl-avatar'));
      const corps = el('div', 'cl-corps');
      const nom = el('div', 'cl-nom', l.nom + (l.id === moiId ? ' (toi)' : ''));
      if (l.robot) nom.appendChild(el('span', 'tag', 'robot'));
      if (l.exclu) nom.appendChild(el('span', 'tag', 'exclu'));
      corps.appendChild(nom);
      const det = el('div', 'cl-details');
      l.gainsParTour.forEach((g, t) => det.appendChild(el('span', classeSigne(g), `T${t + 1} ${g === null ? '—' : fmtSigne(g)}`)));
      det.appendChild(el('span', null, `${l.nbDeals} deal${l.nbDeals > 1 ? 's' : ''}`));
      det.appendChild(el('span', l.limite ? 'rouge' : null, l.limite ? `${f.contrats} contrats atteints` : 'limite de contrats jamais atteinte'));
      corps.appendChild(det);
      li.appendChild(corps);
      li.appendChild(el('strong', 'cl-score ' + classeSigne(l.total), fmtSigne(l.total)));
      cl.appendChild(li);
    });

    if (premiereFois) {
      animations.add(e.code + '-fin');
      ongletFin = 'f-o-classement';
      montrerResultat(e, f, moiId);
    }

    // Onglet « règle » : écrire la sienne (joueur), lire celles des autres (animateur, chef)
    $('onglet-regle').textContent = estAnimateur ? 'Règles des joueurs' : chef ? 'Les règles' : 'Ma règle';
    $('f-regle-joueur').classList.toggle('cache', estAnimateur);
    $('f-regles-anim').classList.toggle('cache', !estAnimateur && !chef);
    $('btn-export').classList.toggle('cache', !estAnimateur && !chef);
    $('btn-accueil-fin').textContent = estAnimateur ? '← Fermer la salle et revenir à l’accueil' : '← Retour à l’accueil';
    $('btn-fin-quitter').textContent = estAnimateur ? 'Fermer' : 'Accueil';
    if (!estAnimateur) {
      const zone = $('in-regle');
      if (document.activeElement !== zone && !zone.value && e.moi.regle) zone.value = e.moi.regle;
    }
    if (estAnimateur || chef) {
      const ul = $('f-regles');
      vider(ul);
      if (!e.regles.length) ul.appendChild(el('li', 'doux', 'Les règles des joueurs apparaîtront ici dès qu’ils les envoient.'));
      e.regles.forEach((rg) => {
        const li = el('li');
        li.appendChild(el('strong', null, rg.nom + ' :'));
        li.appendChild(document.createTextNode(rg.regle));
        ul.appendChild(li);
      });
    }
    choisirOnglet();
  }

  // ---------- Export CSV (animateur) ----------
  function exporterCsv() {
    socket.emit('exporter', {}, (rep) => {
      if (!rep || !rep.ok) return toast((rep && rep.erreur) || 'Erreur', 'erreur');
      const q = (v) => {
        if (v === null || v === undefined) return '';
        if (typeof v === 'number') return String(v); // nombres bruts : Excel peut calculer dessus
        let s = String(v);
        if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // évite les formules dans Excel
        return '"' + s.replace(/"/g, '""') + '"';
      };
      const ligne = (cols) => cols.map(q).join(';');
      const L = [];
      L.push(ligne(['La Corbeille — salle ' + rep.code, 'Export du ' + new Date().toLocaleString('fr-FR')]));
      L.push('');
      L.push(ligne(['DEALS']));
      L.push(ligne(['Tour', 'Heure', 'Prix', 'Acheteur', 'Vendeur', 'Valeur de la Corbeille', 'Gain acheteur', 'Gain vendeur']));
      rep.deals.forEach((d) => {
        const ga = d.somme === null ? null : d.somme - d.prix;
        const gv = d.somme === null ? null : d.prix - d.somme;
        L.push(ligne([d.tour, fmtHeure(d.t), d.prix, d.acheteur, d.vendeur, d.somme, ga, gv]));
      });
      L.push('');
      L.push(ligne(['CLASSEMENT']));
      const entete = ['Rang', 'Joueur', 'Score final'];
      for (let i = 1; i <= rep.toursJoues; i++) entete.push('Gain tour ' + i);
      entete.push('Nombre de contrats', 'Limite de contrats atteinte', 'Robot', 'Exclu', 'Sa règle pour la prochaine session');
      L.push(ligne(entete));
      rep.classement.forEach((l) => {
        L.push(ligne([l.rang, l.nom, l.total, ...l.gainsParTour, l.nbDeals,
          l.limite ? 'oui' : 'non', l.robot ? 'oui' : 'non', l.exclu ? 'oui' : 'non', l.regle]));
      });
      const blob = new Blob([String.fromCharCode(0xfeff) + L.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `corbeille-${rep.code}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast('Fichier CSV téléchargé.');
    });
  }

  // ================================================================
  // Ordre de parole : « Ada → Bob → Toi → … », celui qui parle en gras
  // ================================================================
  /** La bande des joueurs : avatars dans l'ordre de parole, celui qui parle en grand. */
  function afficherParleurs(box, p, moiId, actif) {
    box.classList.toggle('cache', !(actif && p));
    if (!actif || !p) return;
    const cle = p.ordre.map((x) => x.id + ':' + avatarDe(x.id)).join(',');
    if (box.dataset.cle !== cle) {
      box.dataset.cle = cle;
      vider(box);
      p.ordre.forEach((x) => {
        const d = el('div', 'parleur');
        d.dataset.id = x.id;
        const a = el('span', 'avatar');
        poserAvatar(a, avatarDe(x.id));
        d.appendChild(a);
        d.appendChild(el('span', 'parleur-nom', x.id === moiId ? 'Toi' : x.nom.split(' ')[0]));
        box.appendChild(d);
      });
    }
    const repondus = p.etape === 'reponses' ? p.repondus : [];
    [...box.children].forEach((d, i) => {
      d.classList.toggle('parle', i === p.index);
      d.classList.toggle('fini', i < p.index);
      d.classList.toggle('moi', d.dataset.id === moiId);
      d.classList.toggle('repondu', i !== p.index && repondus.includes(d.dataset.id));
    });
    const actuel = box.children[p.index];
    if (actuel && box.scrollWidth > box.clientWidth) {
      box.scrollTo({ left: actuel.offsetLeft - box.clientWidth / 2 + actuel.offsetWidth / 2, behavior: mouvementReduit() ? 'auto' : 'smooth' });
    }
  }

  /** « Cartes : 54 · Flash info × 2 → 108 », montré seulement une fois la valeur tombée. */
  function poserDetailNews(elt, h, cacher) {
    const voir = !!(h && h.news) && !cacher;
    elt.classList.toggle('cache', !voir);
    if (voir) elt.textContent = `Cartes : ${h.sommeCartes} · Flash info « ${h.news.titre} » : ${h.news.effet} → ${h.somme}`;
  }

  /** Rappel de la news tombée pendant le tour (elle reste à l'écran jusqu'à la révélation). */
  function rendreNews(box, news) {
    box.classList.toggle('cache', !news);
    if (!news) return;
    const cle = news.id + ':' + news.titre + ':' + news.effet;
    if (box.dataset.cle === cle) return;
    box.dataset.cle = cle;
    box.className = 'news-rappel ' + news.perso + (news.rare ? ' rare' : '');
    vider(box);
    box.appendChild(el('span', 'news-sur', news.rare ? 'Flash info · rare' : 'Flash info'));
    box.appendChild(el('strong', 'news-titre', news.titre));
    box.appendChild(el('span', 'news-effet', news.effet));
  }

  /**
   * Historique des annonces du tour, joueur par joueur dans l'ordre de parole :
   * « Alice  48–54 → 50–56 → 52–57 », avec les contrats pris sur chaque annonce.
   */
  function rendreAnnonces(ul, panneau, e, moiId) {
    const voir = (e.phase === 'trading' || e.phase === 'stop') && e.annonces.length > 0;
    panneau.classList.toggle('cache', !voir);
    if (!voir) return;
    const ordre = e.parole ? e.parole.ordre.map((x) => x.id) : [];
    const parJoueur = new Map();
    for (const a of e.annonces) {
      if (!parJoueur.has(a.joueurId)) parJoueur.set(a.joueurId, { nom: a.nom, liste: [] });
      parJoueur.get(a.joueurId).liste.push(a);
    }
    const ids = [...parJoueur.keys()].sort((x, y) => {
      const ix = ordre.indexOf(x);
      const iy = ordre.indexOf(y);
      return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy);
    });
    vider(ul);
    for (const id of ids) {
      const { nom, liste } = parJoueur.get(id);
      const li = el('li', id === moiId ? 'moi' : '');
      const qui = el('span', 'ha-qui');
      const av = el('span', 'avatar');
      poserAvatar(av, avatarDe(id));
      qui.appendChild(av);
      qui.appendChild(el('b', null, id === moiId ? 'Toi' : nom));
      li.appendChild(qui);
      const prix = el('span', 'ha-prix');
      liste.forEach((a, k) => {
        if (k > 0) prix.appendChild(el('span', 'ha-fleche', '→'));
        const c = el('span', 'ha-annonce' + (a.apresNews && !(liste[k - 1] && liste[k - 1].apresNews) ? ' apres-news' : ''));
        c.title = `Tour de table ${a.table}`;
        c.appendChild(el('span', 'bleu', String(a.achat)));
        c.appendChild(document.createTextNode('–'));
        c.appendChild(el('span', 'rouge', String(a.vente)));
        c.appendChild(el('small', null, ` ${a.deals}/${a.max}`));
        prix.appendChild(c);
      });
      li.appendChild(prix);
      ul.appendChild(li);
    }
  }

  /** Chrono d'une partie à durée : temps avant la zone de clôture, puis « Clôture imminente ». */
  let chronoRecu = { t: 0, reste: 0 };
  function majChronoPartie() {
    const c = etat && etat.chrono;
    for (const id of ['j-chrono-partie', 'a-chrono-partie']) {
      const elt = $(id);
      if (!elt) continue;
      elt.classList.toggle('cache', !c || etat.phase === 'fin');
      if (!c) continue;
      if (c.cloturee) { elt.textContent = 'Marché clôturé'; elt.className = 'chrono-partie clos'; continue; }
      const reste = Math.max(0, chronoRecu.reste - (Date.now() - chronoRecu.t));
      if (c.zone || reste <= 0) { elt.textContent = 'Clôture imminente !'; elt.className = 'chrono-partie zone'; continue; }
      const sec = Math.ceil(reste / 1000);
      const mm = Math.floor(sec / 60);
      const ss = String(sec % 60).padStart(2, '0');
      elt.textContent = `Clôture dans ${mm}:${ss} + 3 min`;
      elt.title = 'Le couperet tombe à un moment imprévisible dans les 3 dernières minutes.';
      elt.className = 'chrono-partie';
    }
  }
  setInterval(majChronoPartie, 1000);

  function afficherOrdre(elOrdre, p, moiId) {
    vider(elOrdre);
    if (!p) return;
    p.ordre.forEach((x, i) => {
      if (i > 0) elOrdre.appendChild(document.createTextNode(' → '));
      const cls = i === p.index ? 'parle' : i < p.index ? 'fini' : '';
      elOrdre.appendChild(el('span', cls, x.id === moiId ? 'Toi' : x.nom));
    });
  }
})();
