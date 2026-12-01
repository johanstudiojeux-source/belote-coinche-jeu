'use strict';
// ---------------------------------------------------------------
// Tournois en ligne : arbre a elimination directe (4, 8 ou 16 equipes).
// Chaque vrai joueur forme une equipe avec un robot ; l'IA complete les equipes manquantes.
// Les gains sont des "bons" signes (RSA) par le serveur : l'appli verifie la signature,
// un bon ne sert qu'une fois et ne peut pas etre invente.
// ---------------------------------------------------------------
const crypto = require('crypto');
const { Salon } = require('./partie');

const K = parseFloat(process.env.VITESSE_TEST || '1');
const ATTENTE_INSCRIPTION_MS = parseInt(process.env.TOURNOI_ATTENTE_MS || '60000', 10);
const CIBLE_TOURNOI = 501;
const PLAFOND_JOUR = 10000;

const FORMATS = {
  express: { nom: 'Express', taille: 4, entree: 100, gains: { vainqueur: 300, finaliste: 100 } },
  classique: { nom: 'Classique', taille: 8, entree: 250, gains: { vainqueur: 1500, finaliste: 500 } },
  grand: { nom: 'Grand tournoi', taille: 16, entree: 500, gains: { vainqueur: 6000, finaliste: 1500 } },
};
const NOMS_IA = ['Les Lynx', 'Les Aigles', 'Les Loups', 'Les Faucons', 'Les Renards', 'Les Ours', 'Les Pumas', 'Les Cerfs',
  'Les Tigres', 'Les Corbeaux', 'Les Hiboux', 'Les Requins', 'Les Dauphins', 'Les Bisons', 'Les Panthères', 'Les Cobras'];

function cleSignature() {
  const pem = (process.env.TOURNOI_CLE_PRIVEE || '').replace(/\\n/g, '\n').trim();
  if (!pem) return null;
  try { return crypto.createPrivateKey(pem); } catch (e) { return null; }
}
const CLE = cleSignature();
const gainsJour = new Map(); // uid -> {jour, total}
let compteur = 0;

function nomTour(n) {
  return n === 2 ? 'Finale' : n === 4 ? 'Demi-finales' : n === 8 ? 'Quarts de finale' : 'Huitièmes de finale';
}

function plafonner(uid, jetons) {
  const jour = new Date().toISOString().slice(0, 10);
  let e = gainsJour.get(uid);
  if (!e || e.jour !== jour) e = { jour, total: 0 };
  const ok = Math.max(0, Math.min(jetons, PLAFOND_JOUR - e.total));
  e.total += ok;
  gainsJour.set(uid, e);
  return ok;
}

function bon(uid, tid, rang, jetons) {
  if (!CLE || jetons <= 0) return null;
  const nonce = crypto.randomBytes(8).toString('hex');
  const msg = `${uid}|${tid}|${rang}|${jetons}|${nonce}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(msg), CLE).toString('base64');
  return { t: 'gain', uid, tid, rang, jetons, nonce, sig };
}

class Tournoi {
  constructor(formatId, onDebut, onFini) {
    this.id = 'T' + (++compteur) + '-' + Date.now().toString(36);
    this.formatId = formatId;
    this.fmt = FORMATS[formatId];
    this.phase = 'inscription';
    this.equipes = [];      // {nom, humain, uid, elimine}
    this.tours = [];        // [[match]] ; match = {a, b, gagnant, salon}
    this.tourNom = '';
    this.onDebut = onDebut;
    this.onFini = onFini;
    this.finInscription = Date.now() + ATTENTE_INSCRIPTION_MS;
    this.minuteur = setTimeout(() => this.demarrer(), ATTENTE_INSCRIPTION_MS);
    this.champion = null;
    this.finaliste = null;
    this.pendants = 0;
  }

  nbHumains() { return this.equipes.filter((e) => e.humain).length; }

  inscrire(j, nom, uid) {
    if (this.phase !== 'inscription' || this.nbHumains() >= this.fmt.taille) return false;
    const e = { nom, humain: j, uid, elimine: false };
    this.equipes.push(e);
    j.tournoi = this;
    j.equipe = e;
    if (this.nbHumains() >= this.fmt.taille) { clearTimeout(this.minuteur); this.demarrer(); } else this.diffuser();
    return true;
  }

  retirer(j) {
    const e = j.equipe;
    j.tournoi = null;
    j.equipe = null;
    if (!e) return;
    if (this.phase === 'inscription') {
      this.equipes = this.equipes.filter((x) => x !== e);
      if (this.equipes.length === 0) { clearTimeout(this.minuteur); this.phase = 'annule'; this.onFini(this); return; }
      this.diffuser();
    } else {
      e.humain = null; // l'IA prend la place
    }
  }

  demarrer() {
    if (this.phase !== 'inscription') return;
    clearTimeout(this.minuteur);
    this.minuteur = null;
    this.phase = 'en_cours';
    this.onDebut(this);
    let k = 0;
    while (this.equipes.length < this.fmt.taille) {
      this.equipes.push({ nom: NOMS_IA[k++ % NOMS_IA.length], humain: null, uid: null, elimine: false, ia: true });
    }
    // melange (Fisher-Yates)
    for (let i = this.equipes.length - 1; i > 0; i--) {
      const r = Math.floor(Math.random() * (i + 1));
      [this.equipes[i], this.equipes[r]] = [this.equipes[r], this.equipes[i]];
    }
    this.lancerTour(this.equipes.slice());
  }

  lancerTour(vivantes) {
    this.tourNom = nomTour(vivantes.length);
    const matchs = [];
    for (let i = 0; i < vivantes.length; i += 2) matchs.push({ a: vivantes[i], b: vivantes[i + 1], gagnant: null, salon: null, fini: false });
    this.tours.push(matchs);
    this.pendants = matchs.length;
    this.diffuser();
    for (const m of matchs) {
      if (!m.a.humain && !m.b.humain) { this._conclure(m, Math.random() < 0.5 ? m.a : m.b, true); continue; }
      this._creerMatch(m);
    }
    this._verifierTour();
  }

  _creerMatch(m) {
    const s = new Salon('M' + this.id + this.tours.length, () => this._sansHumain(m));
    s.cible = CIBLE_TOURNOI;
    s.infoTournoi = { id: this.id, format: this.fmt.nom, tour: this.tourNom, equipes: [m.a.nom, m.b.nom] };
    const eq = [m.a, m.b];
    for (let e = 0; e < 2; e++) {
      const t = eq[e];
      const sh = e;       // sieges 0 et 2 : equipe A ; 1 et 3 : equipe B
      const sp = e + 2;
      if (t.humain) {
        s.sieges[sh] = { nom: t.nom, bot: false, joueur: t.humain };
        t.humain.salon = s;
        t.humain.siege = sh;
        if (s.hote < 0) s.hote = sh;
        s.sieges[sp] = { nom: 'Partenaire (robot)', bot: true, joueur: null };
      } else {
        s.sieges[sh] = { nom: t.nom + ' 1', bot: true, joueur: null };
        s.sieges[sp] = { nom: t.nom + ' 2', bot: true, joueur: null };
      }
    }
    m.salon = s;
    s.onFin = (v) => this._finMatch(m, v);
    s.commencer(s.hote);
  }

  _finMatch(m, v) {
    if (m.fini) return;
    const s = m.salon;
    for (const siege of s.sieges) {
      if (siege && !siege.bot && siege.joueur && siege.joueur.salon === s) { siege.joueur.salon = null; siege.joueur.siege = -1; }
    }
    s._arreterMinuteur();
    this._conclure(m, v === 0 ? m.a : m.b, false);
    this._verifierTour();
  }

  _sansHumain(m) {
    if (m.fini) return;
    this._conclure(m, Math.random() < 0.5 ? m.a : m.b, false);
    this._verifierTour();
  }

  _conclure(m, gagnant, silencieux) {
    if (m.fini) return;
    m.fini = true;
    m.gagnant = gagnant;
    (gagnant === m.a ? m.b : m.a).elimine = true;
    this.pendants--;
    if (!silencieux) this.diffuser();
  }

  _verifierTour() {
    if (this.pendants > 0 || this.phase !== 'en_cours') return;
    const matchs = this.tours[this.tours.length - 1];
    const gagnants = matchs.map((m) => m.gagnant);
    if (gagnants.length === 1) return this._terminer(matchs[0]);
    this.diffuser();
    this.minuteur = setTimeout(() => this.lancerTour(gagnants), 4000 * K);
  }

  _terminer(final) {
    this.phase = 'fini';
    this.champion = final.gagnant;
    this.finaliste = final.gagnant === final.a ? final.b : final.a;
    this.diffuser();
    const g = this.fmt.gains;
    for (const e of [this.champion, this.finaliste]) {
      if (!e.humain || !e.uid) continue;
      const rang = e === this.champion ? 'vainqueur' : 'finaliste';
      const jetons = plafonner(e.uid, g[rang]);
      const b = bon(e.uid, this.id, rang, jetons);
      if (b) e.humain.envoyer(b);
    }
    this.onFini(this);
  }

  // ----- messages -----
  vue(j) {
    const e = j.equipe;
    return {
      t: 'tournoi', id: this.id, phase: this.phase, format: this.formatId, nom_format: this.fmt.nom,
      taille: this.fmt.taille, entree: this.fmt.entree, gains: this.fmt.gains, gains_actifs: !!CLE,
      inscrits: this.nbHumains(), reste_ms: this.phase === 'inscription' ? Math.max(0, this.finInscription - Date.now()) : 0,
      tour: this.tourNom, moi: e ? e.nom : '', elimine: e ? !!e.elimine : false,
      champion: this.champion ? this.champion.nom : '',
      tours: this.tours.map((ms) => ms.map((m) => ({ a: m.a.nom, b: m.b.nom, g: m.gagnant ? (m.gagnant === m.a ? 0 : 1) : -1 }))),
    };
  }

  diffuser() {
    for (const e of this.equipes) {
      const j = e.humain;
      if (j && !j.salon) j.envoyer(this.vue(j));
    }
  }
}

module.exports = { Tournoi, FORMATS, CIBLE_TOURNOI };
