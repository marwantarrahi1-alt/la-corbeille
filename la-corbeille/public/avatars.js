/*
 * Les personnages de La Corbeille (photo de profil des joueurs et des robots).
 * Style « emblème » : animaux géométriques à facettes sur un médaillon sombre,
 * comme un logo d'équipe. Dessins SVG faits à la main, sans image externe.
 * Le serveur ne connaît que leur numéro (0 à 11).
 */
(function () {
  'use strict';
  const ENCRE = '#14202d';

  /** Un polygone plein. */
  const poly = (pts, c) => `<path d="M${pts.map((p) => p.join(' ')).join('L')}Z" fill="${c}"/>`;
  /** Le symétrique d'un polygone par rapport à l'axe vertical du médaillon. */
  const miroir = (pts) => pts.map(([x, y]) => [100 - x, y]);
  /**
   * Facettes symétriques : chaque facette est dessinée à gauche avec sa couleur
   * claire, et à droite (en miroir) avec sa couleur sombre : effet taillé.
   */
  const sym = (facettes) => facettes.map(([pts, g, d]) => poly(pts, g) + poly(miroir(pts), d || g)).join('');
  /** Deux yeux en fente ; dur = coin intérieur plus bas (regard déterminé). */
  function yeux(x, y, c, dur) {
    const g = dur
      ? [[x - 5, y - 2], [x + 5, y + 1], [x + 4, y + 3], [x - 4, y + 1]]
      : [[x - 5, y - 1], [x + 4, y - 1.5], [x + 5, y + 1.5], [x - 4, y + 2]];
    return poly(g, c) + poly(miroir(g), c);
  }

  const PERSOS = [
    { nom: 'Le Taureau', devise: 'Joue la hausse', ton: '#d64535', corps:
      sym([
        [[[34, 32], [22, 30], [10, 14], [16, 30], [30, 39]], '#ece0c4', '#c9b893'],
        [[[30, 40], [14, 41], [20, 49], [31, 47]], '#a8301f', '#862515'],
        [[[50, 29], [32, 33], [29, 52], [50, 56]], '#d64535', '#a8301f'],
        [[[29, 52], [37, 70], [50, 72], [50, 56]], '#bd3a2a', '#93281a'],
        [[[50, 64], [37, 66], [39, 79], [50, 82]], '#e7a89c', '#cf8d80'],
        [[[45, 70], [42, 71], [43, 76], [46, 75]], '#5a1a12'],
      ]) + yeux(40, 47, '#fff4e6', true) },
    { nom: 'L’Ours', devise: 'Joue la baisse', ton: '#9a6a44', corps:
      sym([
        [[[20, 27], [28, 17], [39, 24], [34, 35]], '#7b5233', '#5f3e25'],
        [[[25, 27], [29, 22], [34, 26], [32, 31]], '#c9a07a', '#ad835e'],
        [[[50, 25], [34, 28], [21, 44], [26, 62], [50, 66]], '#9a6a44', '#77502f'],
        [[[26, 62], [38, 78], [50, 82], [50, 66]], '#87593a', '#684429'],
        [[[50, 59], [40, 62], [41, 74], [50, 78]], '#cfa47c', '#b38860'],
        [[[50, 59], [44, 60], [46, 66], [50, 67]], '#1d140e'],
      ]) + yeux(37, 46, '#1d140e') },
    { nom: 'Le Requin', devise: 'Chasse les erreurs', ton: '#7f9bb0', corps:
      sym([
        [[[50, 8], [42, 30], [50, 30]], '#5d778b', '#465d6e'],
        [[[50, 26], [30, 33], [15, 53], [30, 63], [50, 61]], '#7f9bb0', '#5d778b'],
        [[[15, 53], [30, 72], [50, 79], [50, 61], [30, 63]], '#e1e8ed', '#c3cfd8'],
        [[[30, 65], [50, 73], [50, 69], [33, 63]], '#1d2730'],
        [[[34, 64.5], [38, 65.5], [35.5, 69]], '#ffffff'],
        [[[41, 67], [45, 68], [42.5, 71.5]], '#ffffff'],
      ]) + yeux(32, 46, '#0e141a', true) },
    { nom: 'Le Loup', devise: 'Attaque sans prévenir', ton: '#9aa3b2', corps:
      sym([
        [[[20, 40], [24, 9], [42, 27]], '#737c8c', '#5a6271'],
        [[[25, 34], [27, 18], [37, 27]], '#3b414d'],
        [[[50, 25], [42, 27], [20, 40], [24, 58], [50, 60]], '#9aa3b2', '#737c8c'],
        [[[24, 58], [17, 65], [36, 71], [40, 62]], '#d9dde3', '#b9bfc8'],
        [[[50, 51], [40, 55], [42, 76], [50, 82]], '#e4e6ea', '#c7cbd2'],
        [[[50, 73], [45, 73], [47, 78], [50, 79]], '#1b1f26'],
      ]) + yeux(35, 45, '#f2b233', true) },
    { nom: 'Le Renard', devise: 'Rusé et patient', ton: '#e57a2c', corps:
      sym([
        [[[18, 44], [20, 9], [42, 29]], '#e57a2c', '#bf5e19'],
        [[[23, 36], [24, 19], [36, 29]], '#3a2416'],
        [[[50, 27], [42, 29], [18, 44], [30, 62], [50, 64]], '#e57a2c', '#bf5e19'],
        [[[18, 44], [13, 52], [33, 67], [30, 62]], '#f1e6da', '#d9cbbb'],
        [[[30, 62], [43, 78], [50, 85], [50, 64]], '#f1e6da', '#d9cbbb'],
        [[[50, 79], [46, 79], [48, 84], [50, 85]], '#24170e'],
      ]) + yeux(36, 50, '#24170e', true) },
    { nom: 'Le Hibou', devise: 'Analyse tout', ton: '#8a6cc4', corps:
      sym([
        [[[27, 34], [17, 11], [40, 28]], '#6a4fa0', '#533c82'],
        [[[50, 25], [40, 28], [22, 36], [18, 60], [30, 82], [50, 86]], '#8a6cc4', '#6a4fa0'],
        [[[50, 38], [30, 35], [23, 50], [32, 64], [50, 62]], '#b8a3e0', '#9f88cc'],
        [[[37, 41], [29, 45], [29, 55], [37, 59], [45, 55], [45, 45]], '#f2b233', '#d9991a'],
        [[[50, 57], [46, 59], [50, 69]], '#f2b233', '#d9991a'],
        [[[36, 72], [42, 75], [48, 72], [48, 75], [42, 78], [36, 75]], '#6a4fa0', '#533c82'],
      ]) + '<circle cx="37" cy="50" r="3.6" fill="#1a1226"/><circle cx="63" cy="50" r="3.6" fill="#1a1226"/>' },
    { nom: 'L’Aigle', devise: 'Voit loin', ton: '#f2b733', corps:
      sym([
        [[[26, 58], [19, 74], [33, 81], [50, 87], [50, 62]], '#6b4a32', '#523622'],
        [[[50, 19], [34, 23], [22, 40], [26, 58], [50, 62]], '#f2efe8', '#d6d1c6'],
        [[[23, 40], [44, 37], [46, 43], [28, 45]], '#cdc6b8', '#b3ab9b'],
        [[[50, 45], [42, 51], [44, 61], [50, 74]], '#f2b733', '#d49718'],
      ]) + yeux(35, 48, '#3a2a12', true) },
    { nom: 'Le Lion', devise: 'Domine le marché', ton: '#e8a93a', corps:
      sym([
        [[[50, 9], [30, 13], [12, 31], [10, 56], [20, 76], [38, 90], [50, 92]], '#a8561c', '#85420f'],
        [[[50, 9], [40, 10], [30, 22], [50, 26]], '#bd6a2a', '#9a5219'],
        [[[29, 31], [24, 22], [35, 27]], '#c98a22', '#a8721a'],
        [[[50, 25], [34, 29], [24, 44], [28, 64], [40, 78], [50, 80]], '#e8a93a', '#c98a22'],
        [[[50, 57], [40, 59], [40, 72], [50, 76]], '#f6d7a0', '#e3bf80'],
        [[[50, 55], [44, 55], [50, 62]], '#4a240a'],
      ]) + yeux(37, 45, '#4a240a', true) },
    { nom: 'Le Rhino', devise: 'Fonce sans freiner', ton: '#8d95a0', corps:
      sym([
        [[[24, 31], [19, 15], [33, 26]], '#6c7480', '#565d68'],
        [[[50, 29], [32, 29], [21, 46], [28, 68], [50, 72]], '#8d95a0', '#6c7480'],
        [[[28, 68], [36, 84], [50, 88], [50, 72]], '#a5acb6', '#8a929d'],
        [[[50, 33], [43, 64], [50, 64]], '#efe7d6', '#cfc4ad'],
        [[[50, 66], [46, 70], [50, 74]], '#e2d8c3', '#c2b69c'],
      ]) + yeux(33, 50, '#1d2128') },
    { nom: 'Le Cobra', devise: 'Frappe au bon moment', ton: '#3fa66b', corps:
      sym([
        [[[50, 13], [34, 19], [16, 39], [14, 62], [26, 82], [42, 90], [50, 90]], '#3fa66b', '#2c8152'],
        [[[50, 40], [38, 46], [40, 60], [50, 64]], '#9bd6a8', '#7fc08e'],
        [[[44, 50], [47, 50], [47, 55], [44, 55]], '#1f5c3a'],
        [[[50, 17], [40, 21], [36, 33], [42, 43], [50, 45]], '#2c8152', '#226b43'],
      ]) + yeux(43, 30, '#f2d23a', true) +
      '<path d="M50 45 V53 M50 53 L47 57 M50 53 L53 57" stroke="#d64535" stroke-width="1.8" stroke-linecap="round" fill="none"/>' },
    { nom: 'La Licorne', devise: 'Vise le jackpot', ton: '#5bb8e0', corps:
      sym([
        [[[28, 37], [26, 17], [40, 28]], '#f2f0f5', '#d4d0dd'],
        [[[50, 25], [38, 27], [26, 40], [30, 66], [50, 72]], '#f2f0f5', '#d4d0dd'],
        [[[30, 66], [40, 82], [50, 86], [50, 72]], '#e4e0ea', '#c7c2d1'],
        [[[50, 3], [46, 28], [50, 28]], '#f2c94c', '#d4a72a'],
        [[[45, 76], [43, 77], [44, 80], [46, 79]], '#6a5a7e'],
      ]) +
      poly([[38, 27], [24, 25], [11, 44], [15, 67], [25, 52], [30, 40]], '#8a6cc4') +
      poly([[24, 25], [30, 14], [45, 20], [38, 27]], '#5bb8e0') +
      yeux(38, 50, '#3b2a52') },
    { nom: 'La Panthère', devise: 'Discrète et rapide', ton: '#b8e24a', fond: '#24384d', corps:
      sym([
        [[[20, 35], [22, 15], [38, 26]], '#2a2e37', '#1e2128'],
        [[[24, 31], [25, 21], [33, 26]], '#5a4a52'],
        [[[50, 23], [38, 26], [20, 35], [18, 54], [30, 70], [50, 74]], '#4a5060', '#363b47'],
        [[[50, 57], [40, 60], [42, 72], [50, 78]], '#5a6172', '#454b58'],
        [[[50, 59], [45, 59], [50, 64]], '#8a7a82'],
      ]) + yeux(34, 46, '#b8e24a', true) },
  ];

  /** Le SVG complet d'un personnage (numéro 0 à 11 ; un numéro inconnu donne le premier). */
  function avatarSVG(i) {
    const p = PERSOS[Number.isInteger(i) && i >= 0 && i < PERSOS.length ? i : 0];
    return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">` +
      `<circle cx="50" cy="50" r="50" fill="${p.fond || ENCRE}"/>` +
      `<circle cx="50" cy="50" r="46.5" fill="none" stroke="${p.ton}" stroke-width="1.6" opacity=".7"/>` +
      `${p.corps}</svg>`;
  }

  window.AVATARS = PERSOS.map((p) => ({ nom: p.nom, devise: p.devise, fond: p.fond || ENCRE, ton: p.ton }));
  window.avatarSVG = avatarSVG;
})();
