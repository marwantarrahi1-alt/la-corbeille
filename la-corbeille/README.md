# La Corbeille — guide de mise en route

Jeu de simulation de marché joué au téléphone, dans des salles privées.
Un seul serveur Node.js sert les pages et gère le temps réel (Socket.IO).

```
la-corbeille/
├── package.json        ← liste des bibliothèques et commandes (npm start, npm test)
├── package-lock.json   ← versions exactes des bibliothèques (créé par npm install)
├── server.js           ← le serveur : règles du jeu, salles, tour de parole, anti-triche, robots
├── README.md           ← ce guide
├── .gitignore          ← fichiers à ne pas envoyer sur GitHub
├── public/             ← ce que voit le navigateur
│   ├── index.html      ← toutes les pages (accueil, joueur, animateur, débrief)
│   ├── style.css       ← le design sombre « salle de marché »
│   ├── app.js          ← l'affichage et les boutons (aucune règle de jeu ici)
│   └── logo.png        ← le logo Dvesti Trading (accueil, en-têtes, icône d'onglet)
└── test/
    └── test.js         ← test automatique (anti-triche, limite, gains, reconnexion…)
```

---

## A. Tester sur ton ordinateur

### 1. Installer Node.js (une seule fois)
1. Va sur **https://nodejs.org** et télécharge la version **LTS** (bouton de gauche).
2. Lance l'installateur, clique sur « Suivant » jusqu'au bout (garde les options par défaut).
3. Vérifie : ouvre **PowerShell** (touche Windows, tape « PowerShell », Entrée) et tape :
   ```
   node --version
   ```
   Tu dois voir un numéro comme `v24.x.x`.

### 2. Installer les bibliothèques du jeu (une seule fois)
1. Ouvre le dossier `la-corbeille` dans l'Explorateur Windows.
2. Clique dans la barre d'adresse en haut, tape `powershell` et appuie sur Entrée :
   une fenêtre PowerShell s'ouvre directement dans le bon dossier.
3. Tape :
   ```
   npm install
   ```
   Attends la fin (un dossier `node_modules` apparaît, c'est normal).

### 3. Lancer le jeu
```
npm start
```
Le terminal affiche :
```
  La Corbeille est en ligne !
  Sur cet ordinateur :           http://localhost:3000
  Sur un téléphone (même Wi-Fi) : http://192.168.1.23:3000
  Mode test avec robots :        http://localhost:3000/?demo=1
```
- Ouvre `http://localhost:3000` dans ton navigateur.
- **Laisse cette fenêtre PowerShell ouverte** pendant que tu joues. `Ctrl + C` pour arrêter.

### 4. Jouer depuis ton téléphone (même Wi-Fi)
1. Ton téléphone doit être sur **le même Wi-Fi** que l'ordinateur.
2. Au premier lancement, Windows demande d'autoriser Node.js dans le pare-feu :
   coche **« Réseaux privés »** et clique **« Autoriser »**.
3. Sur l'ordinateur, crée une salle : le QR code affiché pointe automatiquement vers
   l'adresse Wi-Fi de l'ordinateur (`http://192.168.x.x:3000/?salle=XXXXX`). Scanne-le avec le téléphone.

Si le téléphone n'arrive pas à ouvrir la page :
- vérifie que le Wi-Fi de Windows est en profil **« Privé »** (Paramètres → Réseau et Internet → Wi-Fi → ton réseau) ;
- les Wi-Fi « invités », d'hôtel ou d'entreprise isolent souvent les appareils : utilise alors la mise en ligne (partie B) ou le partage de connexion de ton téléphone.

### 5. Le mode test (jouer seul avec des robots)
1. Sur l'accueil, ouvre **« Paramètres »**, active **« Mode test »** et enregistre
   (ou ouvre directement **`http://localhost:3000/?demo=1`**). Clique ensuite sur **« Créer une salle »**,
   laisse **« Je joue aussi »** activé et choisis ton pseudo : tu auras ta carte, comme les autres.
2. Dans la salle d'attente, clique sur **« +4 robots »** (bouton visible uniquement en mode test).
3. Clique sur **« Lancer la partie »**, puis **« Lancer le tour »** (boutons en haut de ton écran de jeu).
4. Chacun parle à son tour (ordre tiré au hasard), et on fait **3 tours de table dans le même ordre**
   (4 si un Flash info tombe pendant le tour) :
   quand c'est à un robot, il annonce « j'achète à X – je vends à Y » en tenant compte des annonces des autres ;
   quand c'est à toi, tu annonces tes deux prix et le nombre de contrats que tu proposes (1 par défaut,
   jusqu'à ce qu'il te reste). Les autres touchent **Deal !** (1 contrat par appui, plusieurs appuis possibles)
   puis **J'ai fini**, ou **Passe**, avant la fin du minuteur (15 s par défaut,
   réglable dans la salle d'attente : 10, 15, 20 ou 30 s ; le double pour annoncer).
   Si personne ne prend, la parole passe au suivant. On peut aussi passer son tour.
   Après le dernier tour de table, c'est « Stop ! » et l'animateur peut révéler.
   L'animateur peut aussi cliquer **« Joueur suivant »** pour aller plus vite.

Pour un grand groupe, désactive « Je joue aussi » : tu obtiens l'écran animateur à projeter (sans carte).
Astuce : sur un même navigateur, un onglet animateur + un onglet joueur fonctionnent.
Pour deux joueurs humains sur le même ordinateur, utilise une fenêtre privée ou un autre navigateur.

### 6. Le test automatique
```
npm test
```
Il simule un animateur et 5 joueurs, joue plusieurs tours et vérifie 129 points :
aucune carte d'un autre joueur ni la somme n'est envoyée avant la révélation
(chaque message reçu est inspecté), tours de table dans le même ordre, plusieurs deals
sur une même annonce, limite de contrats par tour, minuteur, prix invalides refusés,
calcul des gains, Flash info (chaque effet), partie en durée avec clôture surprise,
robots, personnages, reconnexion. Il doit finir par
`✅ 129 vérifications réussies.`

---

## B. Mettre en ligne (Render, gratuit ou presque)

Render accepte les WebSockets sans réglage particulier.

> **Et Netlify ?** Non : Netlify (comme GitHub Pages ou Vercel) n'héberge que des pages
> fixes. Il ne peut pas faire tourner `server.js` en continu ni garder les connexions
> temps réel ouvertes. Le site s'afficherait, mais on ne pourrait ni créer ni rejoindre
> une salle (« Connexion au serveur perdue »). Utilise Render, Railway ou un VPS.

### 1. Mettre le code sur GitHub
1. Crée un compte sur **https://github.com** (gratuit).
2. En haut à droite : **+ → New repository**. Nom : `la-corbeille`. Coche **Private** si tu veux. **Create repository**.
3. Sur la page du dépôt vide, clique **« uploading an existing file »**.
4. Glisse-dépose le **contenu** du dossier `la-corbeille` :
   `server.js`, `package.json`, `package-lock.json`, `README.md`, `.gitignore`, et les dossiers `public` et `test`.
   ⚠️ **N'envoie pas** le dossier `node_modules` (il est énorme et inutile : Render le recrée).
5. Clique **Commit changes**.

### 2. Créer le service sur Render
1. Crée un compte sur **https://render.com** (« Sign in with GitHub » est le plus simple).
2. **New + → Web Service**, choisis ton dépôt `la-corbeille` (autorise Render à le lire si demandé).
3. Remplis :
   - **Language / Runtime** : `Node`
   - **Build Command** : `npm install`
   - **Start Command** : `npm start`
   - **Instance Type** : `Free`
4. **Create Web Service**. Après 2-3 minutes, Render affiche une adresse du type
   `https://la-corbeille-xxxx.onrender.com`. C'est ton site, en HTTPS.
5. Vérifie : `https://la-corbeille-xxxx.onrender.com/sante` doit afficher `{"ok":true,...}`.

**À savoir sur l'offre gratuite** (les conditions peuvent changer, vérifie sur render.com) :
- le serveur **s'endort après environ 15 minutes sans visite** ; le réveil prend jusqu'à une minute.
  → **Ouvre le site 10 minutes avant ta session.**
- un redémarrage efface les salles en cours (elles sont en mémoire). Pour un usage régulier
  devant un groupe, l'offre payante la moins chère évite la mise en veille.
- **Garde une seule instance** (ne pas activer plusieurs instances / autoscaling) : les salles vivent dans la mémoire d'un seul serveur.

Pour mettre à jour le site : modifie le fichier sur GitHub (icône crayon → Commit) ;
Render redéploie automatiquement. Ne le fais pas pendant une partie.

### Variante : Railway
1. **https://railway.com** → connexion avec GitHub.
2. **New Project → Deploy from GitHub repo** → choisis `la-corbeille`. Railway détecte Node.js et lance `npm start`.
3. Ouvre le service → **Settings → Networking → Generate Domain** pour obtenir une adresse publique.
4. Railway n'a pas de formule gratuite permanente : un crédit d'essai, puis un petit abonnement mensuel (vérifie les tarifs actuels).

---

## C. Option : ton propre serveur (VPS) avec PM2, Nginx et HTTPS

Exemple pour un VPS **Ubuntu 24.04** et un nom de domaine `corbeille.mondomaine.fr`
dont l'enregistrement DNS **A** pointe vers l'adresse IP du VPS.

### 1. Installer les outils
```
sudo apt update && sudo apt install -y nginx git
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm install -g pm2
```

### 2. Récupérer le code et le lancer avec PM2
```
git clone https://github.com/TON-COMPTE/la-corbeille.git
cd la-corbeille
npm install --omit=dev
PORT=3000 pm2 start server.js --name corbeille
pm2 save
pm2 startup
```
`pm2 startup` affiche une commande commençant par `sudo env PATH=…` : copie-la et exécute-la
(le jeu redémarrera tout seul si le serveur redémarre).

Commandes utiles : `pm2 status`, `pm2 logs corbeille`, `pm2 restart corbeille`.

### 3. Configurer Nginx (avec le WebSocket)
```
sudo nano /etc/nginx/sites-available/corbeille
```
Colle :
```nginx
server {
    listen 80;
    server_name corbeille.mondomaine.fr;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
    }
}
```
Enregistre (`Ctrl + O`, Entrée, `Ctrl + X`), puis :
```
sudo ln -s /etc/nginx/sites-available/corbeille /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
```
(Le pare-feu bloque l'accès direct au port 3000 : tout passe par Nginx.)

### 4. Activer le HTTPS (gratuit, Let's Encrypt)
```
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d corbeille.mondomaine.fr
```
Réponds aux questions (adresse e-mail, accepter les conditions). Certbot modifie Nginx
et renouvelle le certificat automatiquement. Ton site est sur `https://corbeille.mondomaine.fr`.

### 5. Mettre à jour plus tard
```
cd ~/la-corbeille
git pull
npm install --omit=dev
pm2 restart corbeille
```
(Le redémarrage efface les salles en cours : fais-le en dehors des sessions.)

**Option** : si le QR code doit toujours afficher une adresse précise, définis la variable
d'environnement `URL_PUBLIQUE` (ex. `URL_PUBLIQUE=https://corbeille.mondomaine.fr`).
Ce n'est normalement pas nécessaire.

---

## D. Vérifications avant de jouer avec un vrai groupe

- [ ] `npm test` affiche `✅ 129 vérifications réussies.`
- [ ] Une partie complète en mode test (`?demo=1`) avec ton téléphone + 4 robots : retourner sa carte, annoncer à son tour sur 3 tours de table, Deal (plusieurs fois) / J'ai fini / Passe, limite de contrats, Flash info (mode Agité), Stop, révélation, débrief, export CSV.
- [ ] Une partie en durée (15 min) : l'alerte « 3 minutes » apparaît, puis la clôture tombe et le débrief s'affiche.
- [ ] Le site en ligne s'ouvre en **HTTPS** sur un iPhone ET un Android, en Wi-Fi ET en 4G/5G.
- [ ] Sur Render gratuit : site ouvert **10 minutes avant**, `/sante` répond.
- [ ] Reconnexion : en pleine partie, passe un téléphone en mode avion 10 secondes puis reviens, et recharge la page : la carte, la position et les deals reviennent.
- [ ] Écran projeté : le nom de celui qui parle et le tableau sont lisibles du fond de la salle (sinon `Ctrl` + `+` pour zoomer). Mise en veille de l'ordinateur désactivée.
- [ ] Le QR code projeté se scanne depuis le fond de la salle.
- [ ] Tout le monde a rejoint **avant** « Lancer la partie » (aucune arrivée possible ensuite). 4 joueurs minimum, 15 maximum, pseudos uniques.
- [ ] Demande aux joueurs de garder l'écran allumé et la luminosité suffisante. S'il se verrouille : rouvrir la page, ils reviennent dans la partie.
- [ ] Vibration : fonctionne sur la plupart des Android ; **les iPhone ne vibrent pas** (Safari ne le permet pas). Sans gravité.
- [ ] Le Wi-Fi de la salle tient 15 téléphones (sinon, la 4G suffit : le jeu consomme très peu).
- [ ] Ne redéploie pas et ne redémarre pas le serveur pendant une session.
- [ ] Exporte le CSV **avant** de fermer l'écran animateur (la salle est supprimée 2 h après le départ de tout le monde).
- [ ] Prépare l'animation du débrief : les questions et le tableau des biais s'affichent sur tous les écrans à la fin.

---

## Règles appliquées par le serveur (résumé technique)

- Paquet de 40 cartes (4 × 1 à 10), mélangé avec un générateur cryptographique, 1 carte par joueur sans remise, nouveau paquet à chaque tour.
- Une offre d'achat et une offre de vente maximum par joueur : une nouvelle offre remplace l'ancienne du même côté. Achat < vente obligatoire.
- Tour de table : ordre tiré au hasard à chaque tour, puis 3 tours de table dans le même ordre (4 si un Flash info tombe). L'annonce de chacun est gardée dans un historique visible de tous (prix successifs, contrats pris / offerts).
- « Deal ! » = 1 contrat. L'annonceur propose 1 contrat par défaut, jusqu'à ce qu'il lui reste. Un même joueur peut toucher Deal plusieurs fois au même prix (filtre anti double appui de 0,3 s), puis « J'ai fini ». Les premiers messages arrivés au serveur l'emportent, les suivants sont refusés. L'annonce se ferme quand elle est complète, quand tout le monde a fini ou à la fin du minuteur.
- Minuteur réglable par l'animateur (10, 15, 20 ou 30 s pour répondre, le double pour annoncer) : à zéro, ceux qui n'ont pas répondu passent ; un annonceur muet perd la parole.
- Si une annonce ne reçoit aucun deal, la parole passe au joueur suivant (pas de nouvel essai).
- Limite de contrats par joueur et par tour : 6 par défaut (4, 6, 8, 10 ou 12 au choix de l'animateur ; conseil affiché : 6 pour 4-5 joueurs, 8 pour 6-9, 10 pour 10-15). Chaque deal compte 1 contrat pour l'acheteur ET pour le vendeur, sans compensation entre achats et ventes. À la limite, le bouton Deal est grisé et le joueur ne prend plus la parole.
- Durée de la partie : 3, 5 ou 10 tours, ou 15 min, 30 min, 1 h. En durée, une alerte s'affiche 3 minutes avant la fin, puis la clôture tombe à un moment secret dans ces 3 minutes : la Corbeille du tour en cours est révélée et règle les contrats, puis débrief. Si aucun deal n'a eu lieu dans ce tour, il ne compte pas.
- Flash info (extension) : Calme (aucune news), Agité (environ 1 tour sur 3), Tempête (environ 2 tours sur 3, news rares plus fréquentes). Une news au plus par tour, tirée au hasard, entre deux annonces, suivie d'une pause de lecture. Personnages inventés (Taureau, Ours, Faucon et Colombe de la banque centrale, deux grandes puissances). Effets : ± 10 à 25 % de la valeur moyenne, cartes impaires à 0, cartes paires × 1,5, Corbeille × 2 ou ÷ 2 (arrondi au-dessus), cartes impaires négatives, cartes paires × 2. L'effet exact reste secret jusqu'à la révélation, qui affiche « Cartes : … · news → … ».
- Chaque joueur choisit un personnage (12 animaux) en entrant son pseudo ; les robots en reçoivent un au hasard. Quand une annonce atteint son nombre de deals, une pluie de billets traverse l'écran.
- Position = achats − ventes, remise à 0 à chaque tour, affichée pour information seulement (aucune limite de position).
- Gains : achat au prix P → Somme − P ; vente au prix P → P − Somme.
- Prix : Trader du jour (meilleur total), Gestionnaire de risque (pire tour le moins mauvais), Teneur de marché (plus de deals). Ex-aequo : tous cités. Le débrief indique aussi les contrats utilisés, la limite atteinte et les news tombées.
- Chrono : le serveur envoie l'heure de fin ; chaque téléphone corrige le décalage de sa propre horloge.
- Sécurité : prix entiers de 1 à 9999, pseudo ≤ 15 caractères sans HTML, limite de messages par seconde, en-têtes de sécurité HTTP, identifiant secret par joueur (localStorage) pour la reconnexion.

## Crédits

Images des cartes (dossier `public/cartes`) : jeu « Public domain playing cards » de
Wikimedia Commons (domaine public / CC0), https://commons.wikimedia.org/wiki/Category:Public_domain_playing_cards
