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
   * Intro au lancement : le logo, trois cartes distribuées, « Le jeu de La Corbeille »
   * lettre par lettre, et une courbe de prix qui monte. Une fois par visite ; un toucher la passe.
   */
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
      lettre.style.animationDelay = (1050 + k * 45) + 'ms';
      nom.appendChild(lettre);
    });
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
    clearTimeout(minuteurAnnonce);
    finAnnonce = 0;
    $('annonce').classList.remove('visible');
    $('tampon').classList.add('cache');
    document.querySelectorAll('.confettis').forEach((z) => z.remove());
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
    minuteurAnnonce = setTimeout(() => a.classList.remove('visible'), duree || 2200);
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
  const PARAMETRES_DEFAUT = { tours: 3, vibration: true, demo: false, sombre: false };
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
    rendre();
  });

  socket.on('annonce', (a) => {
    if (a.type === 'stop') {
      vibrer([120, 60, 120]);
      return annonceRiche('Fin du tour', 'STOP\u202F!', 'Plus aucun deal possible', 'stop', 2300);
    }
    if (a.type === 'alerte') vibrer(250);
    annonce(a.texte, a.type);
  });

  socket.on('atoi', () => {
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
    socket.emit('creer', { demo: modeTest(), tours: parametres.tours, joue, nom }, (rep) => {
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

  for (let t = 1; t <= 5; t++) {
    const o = el('option', null, t + (t === 1 ? ' tour' : ' tours'));
    o.value = String(t);
    $('par-tours').appendChild(o);
  }
  $('btn-parametres').addEventListener('click', () => {
    $('par-tours').value = String(parametres.tours);
    $('par-vibration').checked = parametres.vibration;
    $('par-demo').checked = parametres.demo;
    $('par-sombre').checked = parametres.sombre === true;
    afficher('v-parametres');
  });
  $('btn-enregistrer-parametres').addEventListener('click', () => {
    parametres = {
      tours: Number($('par-tours').value),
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
    socket.emit('rejoindre', { code, nom }, (rep) => {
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
    const valide = (x) => /^\d{1,3}$/.test(x) && Number(x) >= 1 && Number(x) <= 200;
    if (a !== null && !valide(a)) return toast("Prix d'achat : un nombre entier de 1 à 200.", 'erreur');
    if (v !== null && !valide(v)) return toast('Prix de vente : un nombre entier de 1 à 200.', 'erreur');
    if (a !== null && v !== null && Number(a) >= Number(v)) return toast("Ton prix d'achat doit être plus bas que ton prix de vente.", 'erreur');
    socket.emit('offre', { achat: a, vente: v }, (rep) => {
      if (!rep || !rep.ok) return toast((rep && rep.erreur) || 'Erreur', 'erreur');
      $('in-achat').value = '';
      $('in-vente').value = '';
      vibrer(30); // l'annonce s'affiche en grand dans « Annonce en cours »
    });
  }
  $('btn-deux').addEventListener('click', annoncerPrix);
  $('btn-passer').addEventListener('click', () => {
    $('btn-passer').disabled = true;
    socket.emit('passer', {}, (rep) => {
      $('btn-passer').disabled = false;
      if (!rep || !rep.ok) return toast((rep && rep.erreur) || 'Erreur', 'erreur');
      tampon('PASSE', 'Tu ne prends rien', 'passe');
      vibrer(30);
    });
  });

  // --- Clics dans les listes (accepter, annuler, exclure) ---
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-accepter], button[data-annuler], button[data-exclure]');
    if (!b || b.disabled) return;
    if (b.dataset.accepter) {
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
    const dernier = etat && etat.tour >= etat.nbTours;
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
    const dernier = etat && etat.tour >= etat.nbTours;
    actionAnimateur('terminer', {}, dernier ? null : 'Terminer la partie maintenant (avant le dernier tour) ?');
  });
  $('sel-c-tours').addEventListener('change', () => actionAnimateur('reglages', { tours: Number($('sel-c-tours').value) }));
  $('btn-robot4').addEventListener('click', () => actionAnimateur('robots', { n: 4 }));

  for (let t = 1; t <= 5; t++) {
    const o = el('option', null, t + (t === 1 ? ' tour' : ' tours'));
    o.value = String(t);
    $('sel-tours').appendChild(o);
    $('sel-c-tours').appendChild(o.cloneNode(true));
  }
  function envoyerReglages() {
    actionAnimateur('reglages', { tours: Number($('sel-tours').value) });
  }
  $('sel-tours').addEventListener('change', envoyerReglages);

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
        annonceRiche('Tour', `${etat.tour} / ${etat.nbTours}`, 'Nouvelles cartes !', 'tour', 2000);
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
      li.appendChild(el('span', 'point' + (j.connecte ? ' en-ligne' : '')));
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
  const dureeRevelation = (n) => 700 + Math.max(0, n - 1) * pasRevelation(n) + 600 + SUSPENSE + 500;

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
    if (dejaAnime) {
      if (!elSomme.dataset.anime) elSomme.textContent = h.somme;
      return;
    }
    animations.add(cleSomme);
    elSomme.classList.remove('pop', 'tombe', 'suspense');
    elSomme.dataset.anime = '1';
    elSomme.textContent = '?';
    const cartesDom = [...elCartes.children];
    const pas = pasRevelation(cartesDom.length);
    const reduit = mouvementReduit();
    // Si le « STOP ! » est encore à l'écran, la révélation attend qu'il soit parti.
    const decal = resteAnnonce();
    decalRevelation = decal;
    // 1) Les cartes se retournent une à une, la somme reste un « ? »
    cartesDom.forEach((d, i) => {
      setTimeout(() => {
        d.classList.add('revelee');
        if (!reduit) vibrer(15);
      }, decal + (reduit ? 0 : 700) + i * (reduit ? 0 : pas));
    });
    // 2) Toutes les cartes sont visibles : le « ? » tremble…
    const finCartes = reduit ? 0 : 700 + Math.max(0, cartesDom.length - 1) * pas + 600;
    setTimeout(() => { if (!reduit) elSomme.classList.add('suspense'); }, decal + finCartes);
    // 3) … et la valeur de la Corbeille tombe d'un coup.
    setTimeout(() => {
      elSomme.classList.remove('suspense');
      elSomme.textContent = h.somme;
      elSomme.dataset.anime = '';
      void elSomme.offsetWidth;
      elSomme.classList.add('tombe');
      if (elSomme.id === 'a-somme') $('a-gains').classList.remove('cache');
      vibrer([90, 40, 160]);
    }, decal + (reduit ? 0 : finCartes + SUSPENSE));
  }

  // ---------- Salle d'attente (joueur) ----------
  function rendreAttente() {
    const actifs = etat.joueurs.filter((j) => !j.exclu);
    $('att-moi').textContent = etat.moi.nom;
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
      if (document.activeElement !== $('sel-c-tours')) $('sel-c-tours').value = String(etat.nbTours);
      const manque = etat.minJoueurs - actifs.length;
      $('btn-c-demarrer').disabled = manque > 0;
      $('att-min').textContent = manque > 0
        ? `Il faut au moins ${etat.minJoueurs} joueurs, toi compris (encore ${manque}).${etat.demo ? ' Ajoute des robots ci-dessus.' : ''}`
        : `Prêt : ${actifs.length} joueurs, ${etat.nbTours} tour${etat.nbTours > 1 ? 's' : ''}.`;
    }
  }

  // ---------- Écran du joueur ----------
  function rendreJoueur() {
    const e = etat;
    const moi = e.moi;
    const L = e.limite;
    const n = e.nbJoueursTour;
    $('j-tour').textContent = e.tour + ' / ' + e.nbTours;
    // Commandes de la partie (créateur qui joue aussi)
    $('j-chef').classList.toggle('cache', !moi.chef);
    if (moi.chef) {
      const voir = (id, oui) => $(id).classList.toggle('cache', !oui);
      voir('btn-c-lancer', e.phase === 'distribution');
      voir('btn-c-suivant-joueur', e.phase === 'trading');
      voir('btn-c-arreter', e.phase === 'trading');
      voir('btn-c-reveler', e.phase === 'stop');
      voir('btn-c-tour-suivant', e.phase === 'revelation' && e.tour < e.nbTours);
      voir('btn-c-terminer', e.phase === 'revelation');
      $('btn-c-terminer').textContent = e.tour >= e.nbTours ? 'Voir le débrief' : 'Terminer la partie';
      const visibles = [...$('j-chef').querySelectorAll('.boutons-chef .btn')].filter((b) => !b.classList.contains('cache'));
      visibles.forEach((b) => b.classList.toggle('seul', visibles.length === 1));
    }
    // Qui a la parole ?
    const p = e.parole;
    const aMoi = !!(p && p.id === moi.id);
    const peutRepondre = !!(p && p.etape === 'reponses' && !aMoi && moi.participe && !p.repondus.includes(moi.id));
    $('j-chrono').textContent = p ? `${p.index + 1} / ${p.total}` : '—';
    $('j-chrono').classList.toggle('urgent', aMoi || peutRepondre);
    afficherOrdre($('j-ordre'), p, moi.id);

    // Bandeau d'état
    const b = $('j-bandeau');
    let texte = '';
    let classe = '';
    if (!moi.participe) { texte = 'Tu ne participes pas à ce tour.'; classe = 'ferme'; }
    else if (e.phase === 'distribution') texte = 'Nouvelle carte ! Touche-la pour la voir. Le tour va bientôt commencer.';
    else if (e.phase === 'trading' && p) {
      if (aMoi && p.etape === 'annonce') { texte = 'C’est à toi ! Annonce ton prix d’achat et ton prix de vente.'; classe = 'alerte'; }
      else if (aMoi) { texte = 'Les autres répondent à ton annonce…'; classe = 'ouvert'; }
      else if (p.etape === 'annonce') { texte = `Au tour de ${p.nom} d’annoncer ses prix…`; classe = 'ouvert'; }
      else if (peutRepondre) { texte = `${p.nom} a annoncé : Deal ou Passe ?`; classe = 'alerte'; }
      else { texte = 'Réponse envoyée. On attend les autres joueurs…'; classe = 'ouvert'; }
    } else if (e.phase === 'stop') { texte = 'Stop ! Tout le monde a parlé. Attends la révélation…'; classe = 'ferme'; }
    else if (e.phase === 'revelation') { texte = e.tour < e.nbTours ? 'Révélation ! Prochain tour dans un instant.' : 'Révélation du dernier tour !'; classe = 'alerte'; }
    b.textContent = texte;
    b.className = 'bandeau ' + classe;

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

    // Position, deals, gains
    const pos = moi.position;
    const elPos = $('j-position');
    elPos.textContent = fmtSigne(pos);
    elPos.classList.toggle('limite', Math.abs(pos) >= L);
    $('j-position-max').textContent = Math.abs(pos) >= L ? 'limite atteinte !' : '/ max ' + L;
    const mesDealsTour = e.mesDeals.filter((d) => d.tour === e.tour);
    $('j-nbdeals').textContent = mesDealsTour.length;
    const total = e.mesGains.reduce((s, g) => s + (g || 0), 0);
    const elGains = $('j-gains');
    elGains.textContent = fmtSigne(total);
    elGains.className = classeSigne(total);

    // Zone d'offre
    const monTour = aMoi && p.etape === 'annonce';
    $('j-zone-offre').classList.toggle('actif', monTour);
    $('j-zone-offre').classList.toggle('cache', !monTour);
    $('in-achat').disabled = !monTour || pos >= L;
    $('in-vente').disabled = !monTour || pos <= -L;
    $('btn-deux').disabled = !monTour;
    let aide = '';
    if (e.phase === 'distribution') aide = moi.chef ? 'Regarde ta carte, puis appuie sur « Lancer le tour » en haut.' : 'Le tour commence quand l’animateur le lance.';
    else if (e.phase !== 'trading') aide = 'Le tour est terminé.';
    else if (!monTour) aide = aMoi ? 'Annonce envoyée.' : `Tu annonceras quand ce sera ton tour (${p ? p.nom : '?'} parle).`;
    else if (pos >= L) aide = `Position +${L} : limite atteinte, annonce seulement un prix de vente.`;
    else if (pos <= -L) aide = `Position −${L} : limite atteinte, annonce seulement un prix d’achat.`;
    else aide = 'Les autres joueurs pourront te vendre à ton prix d’achat ou t’acheter à ton prix de vente.';
    $('j-offre-aide').textContent = aide;

    // Carnet d'offres
    const bids = e.offres.filter((o) => o.cote === 'achat').sort((a, c) => c.prix - a.prix || a.t - c.t);
    const asks = e.offres.filter((o) => o.cote === 'vente').sort((a, c) => a.prix - c.prix || a.t - c.t);
    const voirAnnonce = e.phase === 'trading' && !!p && !monTour;
    const zoneAnnonce = $('j-annonce-cours');
    zoneAnnonce.classList.toggle('cache', !voirAnnonce);
    zoneAnnonce.classList.toggle('a-repondre', peutRepondre);
    if (voirAnnonce) {
      $('j-qui-annonce').textContent = aMoi ? 'Ton annonce' : p.nom;
      $('j-num-parole').textContent = `${p.index + 1} / ${p.total}`;
      const enAttente = p.etape === 'annonce';
      $('j-annonce-vide').classList.toggle('cache', !enAttente);
      $('j-annonce-vide').textContent = enAttente ? `${p.nom} réfléchit à ses prix…` : '';
      $('j-annonce-prix').classList.toggle('cache', enAttente);
      const places = $('j-places');
      places.classList.toggle('cache', enAttente);
      if (!enAttente) {
        const max = p.dealsMax || 3;
        const recus = Math.min(max, p.dealsRecus || 0);
        vider(places);
        for (let k = 0; k < max; k++) places.appendChild(el('i', k < recus ? 'pris' : ''));
        places.appendChild(el('span', null, recus >= max ? 'Annonce complète'
          : `${max - recus} deal${max - recus > 1 ? 's' : ''} possible${max - recus > 1 ? 's' : ''} sur cette annonce`));
      }
    }
    remplirOffres($('j-bids'), bids, 'Plus disponible', peutRepondre, pos, L, moi.id);
    remplirOffres($('j-asks'), asks, 'Plus disponible', peutRepondre, pos, L, moi.id);
    $('btn-passer').classList.toggle('cache', !peutRepondre);

    // Feuille de score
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
    }
  }

  /*
   * Liste d'offres « stable » : une ligne déjà affichée est conservée tant que l'offre existe.
   * Si on reconstruisait tout à chaque mise à jour, un doigt posé sur « Deal ! » pendant
   * qu'un autre deal arrive perdrait son appui.
   */
  function remplirOffres(ul, offres, texteVide, ouvert, pos, L, moiId) {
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
        bouton.disabled = !ouvert || (o.cote === 'achat' ? pos <= -L : pos >= L);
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
    if (document.activeElement !== $('sel-tours')) $('sel-tours').value = String(e.nbTours);
    const manque = e.minJoueurs - actifs.length;
    $('btn-demarrer').disabled = manque > 0;
    $('a-min').textContent = manque > 0
      ? `Il faut au moins ${e.minJoueurs} joueurs pour lancer (encore ${manque}).`
      : `Prêt : ${actifs.length} joueurs, ${e.nbTours} tour${e.nbTours > 1 ? 's' : ''}.`;
  }

  function rendreJeuAnimateur(actifs) {
    const e = etat;
    $('a-tour').textContent = `Tour ${e.tour} / ${e.nbTours}`;
    const p = e.parole;
    let textePhase = '';
    if (e.phase === 'distribution') textePhase = 'Cartes distribuées : lance le tour quand tout le monde a vu sa carte.';
    else if (e.phase === 'trading' && p) {
      textePhase = p.etape === 'annonce'
        ? `${p.nom} annonce ses prix…`
        : `Les autres répondent : ${p.repondus.length} / ${Math.max(0, e.nbJoueursTour - 1)}`;
    } else if (e.phase === 'stop') textePhase = 'Stop ! Tout le monde a parlé.';
    else if (e.phase === 'revelation') textePhase = 'Révélation';
    const phase = $('a-phase');
    phase.textContent = textePhase;
    phase.className = 'phase ' + (e.phase === 'trading' ? 'vert' : '');
    $('a-chrono').textContent = e.phase === 'trading' && p ? p.nom : e.phase === 'stop' ? 'Stop' : '—';
    afficherOrdre($('a-ordre'), p, null);
    $('btn-joueur-suivant').classList.toggle('cache', e.phase !== 'trading');

    $('btn-lancer').classList.toggle('cache', e.phase !== 'distribution');
    $('btn-arreter').classList.toggle('cache', e.phase !== 'trading');
    $('btn-reveler').classList.toggle('cache', e.phase !== 'stop');
    $('btn-suivant').classList.toggle('cache', !(e.phase === 'revelation' && e.tour < e.nbTours));
    $('btn-terminer').classList.toggle('cache', e.phase !== 'revelation');
    $('btn-terminer').textContent = e.tour >= e.nbTours ? 'Terminer : voir le débrief' : 'Terminer la partie maintenant';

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
      vider(ul);
      h.gains.slice().sort((a, b) => b.gain - a.gain).forEach((g) => {
        const li = el('li');
        li.appendChild(el('span', null, g.nom));
        li.appendChild(el('span', classeSigne(g.gain), fmtSigne(g.gain)));
        ul.appendChild(li);
      });
    }

    // Joueurs
    const totaux = new Map();
    e.historique.forEach((r) => r.gains.forEach((g) => totaux.set(g.id, (totaux.get(g.id) || 0) + g.gain)));
    const corps = $('a-joueurs');
    vider(corps);
    e.joueurs.forEach((j) => {
      const tr = el('tr');
      tr.appendChild(el('td', null, j.nom + (j.robot ? ' (robot)' : '')));
      tr.appendChild(el('td', j.exclu ? 'rouge' : j.connecte ? 'vert' : 'doux', j.exclu ? 'exclu' : j.connecte ? 'en ligne' : 'hors ligne'));
      tr.appendChild(el('td', 'num' + (Math.abs(j.position) >= e.limite ? ' rouge' : ''), j.exclu ? '—' : fmtSigne(j.position)));
      tr.appendChild(el('td', 'num', j.nbDeals));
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
      et.appendChild(el('div', 'podium-avatar', initiales(l.nom)));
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
    etape(400, () => dire('3e place'));
    etape(900, () => { sortir(3); vibrer(40); });
    etape(2300, () => dire('2e place'));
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
    $('f-sommes').textContent = f.sommes.length
      ? 'La Corbeille valait : ' + f.sommes.map((v, i) => `tour ${i + 1} = ${v}`).join(' · ')
      : '';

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
      const corps = el('div', 'cl-corps');
      const nom = el('div', 'cl-nom', l.nom + (l.id === moiId ? ' (toi)' : ''));
      if (l.robot) nom.appendChild(el('span', 'tag', 'robot'));
      if (l.exclu) nom.appendChild(el('span', 'tag', 'exclu'));
      corps.appendChild(nom);
      const det = el('div', 'cl-details');
      l.gainsParTour.forEach((g, t) => det.appendChild(el('span', classeSigne(g), `T${t + 1} ${g === null ? '—' : fmtSigne(g)}`)));
      det.appendChild(el('span', null, `${l.nbDeals} deal${l.nbDeals > 1 ? 's' : ''}`));
      det.appendChild(el('span', null, `position max ${l.posMax}`));
      det.appendChild(el('span', l.limite ? 'rouge' : null, l.limite ? 'limite touchée' : 'limite jamais touchée'));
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
      entete.push('Nombre de deals', 'Position max', 'Limite touchée', 'Robot', 'Exclu', 'Sa règle pour la prochaine session');
      L.push(ligne(entete));
      rep.classement.forEach((l) => {
        L.push(ligne([l.rang, l.nom, l.total, ...l.gainsParTour, l.nbDeals, l.posMax,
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
