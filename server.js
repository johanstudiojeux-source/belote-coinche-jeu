'use strict';
// ---------------------------------------------------------------
// Serveur multijoueur "Belote Coinche Expert Mobile" (aucune dépendance, Node >= 18).
//  - GET /sante : vérification
//  - WebSocket : {t:'creer',nom} {t:'rejoindre',code,nom} {t:'commencer'} {t:'enchere',valeur,mode}
//                {t:'rapide',nom} (partie rapide avec joueurs au hasard)
//                {t:'coinche',oui} {t:'jouer',carte} {t:'suivante'} {t:'quitter'}
// Variables : PORT (fourni par l'hébergeur).
// ---------------------------------------------------------------
const http = require('http');
const { accepter } = require('./ws-mini');
const { Salon } = require('./partie');
const { Tournoi, FORMATS } = require('./tournoi');

const PORT = parseInt(process.env.PORT || '8080', 10);
const MAX_SALONS = 300;
const MAX_CONNEXIONS_IP = 8;
const LETTRES = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const ATTENTE_RAPIDE_MS = parseInt(process.env.ATTENTE_RAPIDE_MS || '20000', 10); // attente maximale avant robots

const salons = new Map();
const tournoisOuverts = new Map(); // format -> tournoi en cours d'inscription
const parIp = new Map();
let nbJoueurs = 0;

function nouveauCode() {
  for (let essai = 0; essai < 50; essai++) {
    let c = '';
    for (let i = 0; i < 4; i++) c += LETTRES[Math.floor(Math.random() * LETTRES.length)];
    if (!salons.has(c)) return c;
  }
  return null;
}

function nettoyerNom(n) {
  n = String(n || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 14);
  return n || 'Joueur';
}

function ipDe(req) {
  const f = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return f || req.socket.remoteAddress || '?';
}

function traiter(j, brut) {
  let m;
  try { m = JSON.parse(brut); } catch (e) { return; }
  if (!m || typeof m !== 'object') return;
  // limite de débit : 20 messages / seconde
  const now = Date.now();
  j.envois = j.envois.filter((t) => now - t < 1000);
  if (j.envois.length >= 20) return;
  j.envois.push(now);

  switch (m.t) {
    case 'creer': {
      if (j.salon) return;
      if (salons.size >= MAX_SALONS) return j.envoyer({ t: 'erreur', texte: 'Serveur plein, réessaie plus tard.' });
      const code = nouveauCode();
      if (!code) return;
      const s = new Salon(code, (x) => salons.delete(x.code));
      salons.set(code, s);
      s.asseoir(j, nettoyerNom(m.nom));
      break;
    }
    case 'rapide': {
      if (j.salon) return;
      // on rejoint le salon public le plus rempli, sinon on en ouvre un
      let s = null;
      for (const x of salons.values()) {
        if (x.publique && x.phase === 'attente' && x.placeLibre() >= 0 && (!s || x.nbHumains() > s.nbHumains())) s = x;
      }
      if (!s) {
        if (salons.size >= MAX_SALONS) return j.envoyer({ t: 'erreur', texte: 'Serveur plein, réessaie plus tard.' });
        const code = nouveauCode();
        if (!code) return;
        s = new Salon(code, (x) => salons.delete(x.code));
        s.publique = true;
        salons.set(code, s);
      }
      if (s.asseoir(j, nettoyerNom(m.nom)) < 0) return j.envoyer({ t: 'erreur', texte: 'Aucune table libre, réessaie.' });
      s.armerDepart(ATTENTE_RAPIDE_MS);
      s.diffuser();
      break;
    }
    case 'rejoindre': {
      if (j.salon) return;
      const s = salons.get(String(m.code || '').toUpperCase().trim());
      if (!s || s.publique) return j.envoyer({ t: 'erreur', texte: 'Code inconnu.' });
      if (s.phase !== 'attente') return j.envoyer({ t: 'erreur', texte: 'La partie a déjà commencé.' });
      if (s.asseoir(j, nettoyerNom(m.nom)) < 0) j.envoyer({ t: 'erreur', texte: 'Salon complet.' });
      break;
    }
    case 'commencer': if (j.salon && !j.salon.publique) j.salon.commencer(j.siege); break;
    case 'enchere': if (j.salon) j.salon.enchere(j.siege, m.valeur, String(m.mode || '')); break;
    case 'coinche': if (j.salon) j.salon.repondreCoinche(j.siege, m.oui === true); break;
    case 'jouer': if (j.salon && m.carte) j.salon.jouer(j.siege, { valeur: String(m.carte.valeur), couleur: String(m.carte.couleur) }); break;
    case 'suivante': if (j.salon) j.salon.suivante(j.siege, false); break;
    case 'tournoi': {
      if (j.salon || j.tournoi) return;
      const f = String(m.format || '');
      const uid = String(m.uid || '');
      if (!FORMATS[f] || !/^[A-Za-z0-9-]{8,40}$/.test(uid)) return j.envoyer({ t: 'erreur', texte: 'Tournoi inconnu.' });
      let t = tournoisOuverts.get(f);
      if (!t) {
        t = new Tournoi(f, (x) => { if (tournoisOuverts.get(f) === x) tournoisOuverts.delete(f); },
          (x) => { if (tournoisOuverts.get(f) === x) tournoisOuverts.delete(f); });
        tournoisOuverts.set(f, t);
      }
      if (!t.inscrire(j, nettoyerNom(m.nom), uid)) j.envoyer({ t: 'erreur', texte: 'Inscription impossible, réessaie.' });
      break;
    }
    case 'quitter':
      if (j.salon) j.salon.quitter(j);
      if (j.tournoi) j.tournoi.retirer(j);
      break;
    case 'ping': j.envoyer({ t: 'pong' }); break;
    default: break;
  }
}

const serveur = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/sante') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, salons: salons.size, joueurs: nbJoueurs }));
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Serveur Belote Coinche');
});

accepter(serveur, (conn) => {
  const ip = ipDe(conn.req);
  const nb = parIp.get(ip) || 0;
  if (nb >= MAX_CONNEXIONS_IP) return conn.fermer(1008);
  parIp.set(ip, nb + 1);
  nbJoueurs++;
  const j = {
    conn, ip, salon: null, siege: -1, tournoi: null, equipe: null, envois: [], vivant: true,
    envoyer(obj) { conn.envoyer(JSON.stringify(obj)); },
  };
  conn.on('message', (b) => traiter(j, b));
  conn.on('pong', () => { j.vivant = true; });
  conn.on('close', () => {
    nbJoueurs--;
    parIp.set(ip, Math.max(0, (parIp.get(ip) || 1) - 1));
    if (j.salon) j.salon.quitter(j);
    if (j.tournoi) j.tournoi.retirer(j);
  });
});

setInterval(() => {
  for (const s of salons.values()) {
    for (const siege of s.sieges) {
      if (!siege || siege.bot || !siege.joueur) continue;
      if (!siege.joueur.vivant) { siege.joueur.conn.fermer(1001); continue; }
      siege.joueur.vivant = false;
      siege.joueur.conn.ping();
    }
  }
}, 25000).unref();

if (require.main === module) {
  serveur.listen(PORT, () => console.log('Serveur Belote Coinche prêt sur le port ' + PORT));
}
module.exports = { serveur, salons, tournoisOuverts };
