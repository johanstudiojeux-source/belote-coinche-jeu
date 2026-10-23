# Serveur multijoueur – Belote Coinche Expert Mobile

Aucune dépendance (Node.js 18 ou plus). Le serveur distribue les cartes, vérifie chaque coup et compte les points.
Les places vides sont tenues par des robots. Un joueur qui quitte est remplacé par un robot.

## Tester sur ton ordinateur
    node server.js        (port 8080)
    node test.js          (partie complète automatique)
    node test2.js         (plusieurs joueurs, anti-triche, départ d'un joueur)

## Mettre en ligne gratuitement sur Render
1. Crée un compte sur https://render.com avec ton compte GitHub.
2. Mets le contenu de ce dossier dans un dépôt GitHub (ex. `belote-coinche-jeu`).
3. Sur Render : New + > Web Service > choisis ce dépôt.
   - Runtime : Node
   - Build Command : (laisser vide ou `echo ok`)
   - Start Command : `node server.js`
   - Instance Type : Free
4. Quand c'est déployé, Render affiche une adresse du type `https://belote-coinche-jeu.onrender.com`.
   Vérifie en ouvrant `https://belote-coinche-jeu.onrender.com/sante` : tu dois voir `{"ok":true,...}`.
5. Dans le jeu, ouvre `Amis.gd` et remplace la ligne
       const URL_SERVEUR : String = "wss://REMPLACER-PAR-VOTRE-SERVEUR.onrender.com"
   par `wss://belote-coinche-jeu.onrender.com` (même adresse, mais `wss://` au lieu de `https://`).

Offre gratuite : le serveur s'endort après ~15 min sans joueur ; la première connexion
suivante met jusqu'à 1 minute (le jeu affiche « Connexion au serveur… »).
