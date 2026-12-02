'use strict';
// ---------------------------------------------------------------
// Un salon = une table de 4 sièges (humains ou robots) + toute la logique de la partie.
// Le serveur est l'unique source de vérité : il distribue, valide chaque coup et compte les points.
// Équipes : sièges 0 et 2 contre sièges 1 et 3.
// ---------------------------------------------------------------
const R = require('./regles');
const IA = require('./ia');

const CIBLE = 701;
const K = parseFloat(process.env.VITESSE_TEST || '1'); // < 1 pour accelerer les tests
const PAUSE_BOT = 900 * K;
const PAUSE_PLI = 1400 * K;
const DELAI_HUMAIN = 60000 * K;
const DELAI_SUIVANTE = 20000 * K;
const DELAI_FIN_TOURNOI = 8000 * K;

class Salon {
  constructor(code, onVide) {
    this.code = code;
    this.onVide = onVide;
    this.sieges = [null, null, null, null]; // {nom, bot, joueur}
    this.hote = -1;
    this.phase = 'attente';
    this.scores = [0, 0];
    this.donneur = -1;
    this.minuteur = null;
    this.publique = false;   // salon de partie rapide (joueurs au hasard)
    this.finAttente = 0;     // heure (ms) du depart automatique
    this.cible = CIBLE;      // points a atteindre
    this.onFin = null;       // match de tournoi : appele avec l'equipe gagnante (0 ou 1)
    this.infoTournoi = null; // infos affichees pendant un match de tournoi
    this.message = '';
    this.resultat = null;
    this._razManche();
  }

  _razManche() {
    this.cerveaux = null;
    this.mains = [[], [], [], []];
    this.meilleure = null;
    this.passes = 0;
    this.annoncesEnchere = [null, null, null, null];
    this.atout = '';
    this.contrat = 0;
    this.preneur = -1;
    this.mult = 1;
    this.courant = -1;
    this.question = null; // {qui, type: 'coinche'|'surcoinche'}
    this.demandeurs = [];
    this.coincheur = -1;
    this.pli = [];
    this.plisJoues = 0;
    this.ptsManche = [0, 0];
    this.plisGagnes = [0, 0];
    this.plisParJoueur = [0, 0, 0, 0];
    this.beloteJoueur = -1;
    this.beloteEquipe = -1;
    this.rebelote = false;
    this.dernierPli = [];
  }

  // ---------------- Sièges ----------------
  placeLibre() { return this.sieges.findIndex((s) => s === null); }
  nbHumains() { return this.sieges.filter((s) => s && !s.bot).length; }

  asseoir(joueur, nom) {
    if (this.phase !== 'attente') return -1;
    const i = this.placeLibre();
    if (i < 0) return -1;
    this.sieges[i] = { nom, bot: false, joueur };
    joueur.salon = this;
    joueur.siege = i;
    if (this.hote < 0) this.hote = i;
    this.diffuser();
    return i;
  }

  quitter(joueur) {
    const i = this.sieges.findIndex((s) => s && s.joueur === joueur);
    if (i < 0) return;
    joueur.salon = null;
    joueur.siege = -1;
    if (this.phase === 'attente') {
      this.sieges[i] = null;
    } else {
      this.sieges[i] = { nom: this.sieges[i].nom + ' (robot)', bot: true, joueur: null };
    }
    if (this.nbHumains() === 0) {
      this._arreterMinuteur();
      this.onVide(this);
      return;
    }
    if (this.hote === i) this.hote = this.sieges.findIndex((s) => s && !s.bot);
    this.diffuser();
    if (this.phase !== 'attente') this.planifier();
  }

  // ---------------- Démarrage ----------------
  // Partie rapide : démarre dès que 4 humains sont assis, sinon après `ms` (les places vides sont prises par des robots).
  armerDepart(ms) {
    if (this.phase !== 'attente') return;
    if (this.nbHumains() >= 4) { this.finAttente = 0; this.commencer(this.hote); return; }
    if (this.minuteur === null) {
      this.finAttente = Date.now() + ms;
      this._apres(ms, () => {
        this.finAttente = 0;
        if (this.phase === 'attente' && this.nbHumains() > 0) this.commencer(this.hote);
      });
    }
  }

  commencer(siege) {
    if (this.phase !== 'attente' || siege !== this.hote) return;
    const noms = ['Robot Inès', 'Robot Marc', 'Robot Hugo', 'Robot Léa'];
    let k = 0;
    for (let i = 0; i < 4; i++) {
      if (!this.sieges[i]) this.sieges[i] = { nom: noms[k++], bot: true, joueur: null };
    }
    this.scores = [0, 0];
    this.donneur = Math.floor(Math.random() * 4);
    this.demarrerManche();
  }

  demarrerManche() {
    this._razManche();
    this.resultat = null;
    this.donneur = (this.donneur + 1) % 4;
    const paquet = R.melanger(R.creerPaquet());
    for (let p = 0; p < 4; p++) this.mains[p] = paquet.slice(p * 8, p * 8 + 8);
    this.phase = 'encheres';
    this.courant = (this.donneur + 1) % 4;
    this.message = '';
    this.diffuser();
    this.planifier();
  }

  // ---------------- Enchères ----------------
  enchere(siege, valeur, mode) {
    if (this.phase !== 'encheres' || siege !== this.courant) return false;
    valeur = parseInt(valeur, 10);
    if (valeur !== 0) {
      const ok = (valeur >= 80 && valeur <= 160 && valeur % 10 === 0) || valeur === 250;
      if (!ok || !R.MODES.includes(mode)) return false;
      if (this.meilleure && valeur <= this.meilleure.valeur) return false;
    }
    if (valeur === 0) {
      this.passes++;
      this.annoncesEnchere[siege] = { texte: 'Passe', valeur: 0 };
    } else {
      this.meilleure = { valeur, mode, joueur: siege };
      this.passes = 0;
      this.annoncesEnchere[siege] = { texte: texteEnchere(valeur, mode), valeur, mode };
    }
    if (!this.meilleure && this.passes >= 4) {
      this.message = 'Tout le monde passe : nouvelle donne';
      this.diffuser();
      this._apres(1600, () => this.demarrerManche());
      return true;
    }
    if (this.meilleure && this.passes >= 3) {
      this.preneur = this.meilleure.joueur;
      this.contrat = this.meilleure.valeur;
      this.atout = this.meilleure.mode;
      this.demandeurs = [(this.preneur + 1) % 4, (this.preneur + 3) % 4];
      this.phase = 'coinche';
      this.question = { qui: this.demandeurs.shift(), type: 'coinche' };
      this.message = `${this.sieges[this.preneur].nom} prend : ${texteEnchere(this.contrat, this.atout)}`;
      this.diffuser();
      this.planifier();
      return true;
    }
    this.courant = (siege + 1) % 4;
    this.diffuser();
    this.planifier();
    return true;
  }

  // ---------------- Coinche / surcoinche ----------------
  repondreCoinche(siege, oui) {
    if (this.phase !== 'coinche' || !this.question || this.question.qui !== siege) return false;
    if (this.question.type === 'coinche') {
      if (oui) {
        this.mult = 2;
        this.coincheur = siege;
        this.question = { qui: this.preneur, type: 'surcoinche' };
        this.message = `${this.sieges[siege].nom} COINCHE !`;
      } else if (this.demandeurs.length) {
        this.question = { qui: this.demandeurs.shift(), type: 'coinche' };
      } else {
        this.question = null;
        return this._commencerJeu();
      }
    } else {
      if (oui) {
        this.mult = 4;
        this.message = `${this.sieges[siege].nom} SURCOINCHE !`;
      }
      this.question = null;
      return this._commencerJeu();
    }
    this.diffuser();
    this.planifier();
    return true;
  }

  _commencerJeu() {
    this.phase = 'jeu';
    try { this.cerveaux = IA.creerCerveaux(this.atout, this.preneur); } catch (e) { this.cerveaux = null; }
    this.courant = (this.donneur + 1) % 4;
    this.message = '';
    this.diffuser();
    this.planifier();
    return true;
  }

  // ---------------- Jeu ----------------
  legales(siege) {
    return R.cartesLegales(this.mains[siege], this.pli, this.atout, siege);
  }

  jouer(siege, carte) {
    if (this.phase !== 'jeu' || siege !== this.courant || this.pli.length >= 4) return false;
    if (!carte) return false;
    const main = this.mains[siege];
    const idx = main.findIndex((c) => R.memeCarte(c, carte));
    if (idx < 0) return false;
    const c = main[idx];
    if (!this.legales(siege).some((x) => R.memeCarte(x, c))) return false;
    // belote / rebelote (avant de retirer la carte de la main)
    if (R.estCouleur(this.atout) && c.couleur === this.atout && (c.valeur === 'Roi' || c.valeur === 'Dame')) {
      const autre = c.valeur === 'Roi' ? 'Dame' : 'Roi';
      const autreEnMain = main.some((x) => x.couleur === this.atout && x.valeur === autre);
      if (this.beloteJoueur < 0) {
        if (autreEnMain) { this.beloteJoueur = siege; this.beloteEquipe = siege % 2; this.message = `${this.sieges[siege].nom} : BELOTE !`; }
      } else if (this.beloteJoueur === siege && !this.rebelote && !autreEnMain) {
        this.rebelote = true;
        this.message = `${this.sieges[siege].nom} : REBELOTE ! (+20)`;
      }
    }
    main.splice(idx, 1);
    if (this.cerveaux) {
      try { for (const cv of this.cerveaux) cv.observer(siege, c); } catch (e) { this.cerveaux = null; }
    }
    this.pli.push({ id: siege, carte: c });
    if (this.pli.length < 4) {
      this.courant = (siege + 1) % 4;
      this.diffuser();
      this.planifier();
    } else {
      this.courant = -1;
      this.diffuser();
      this._apres(PAUSE_PLI, () => this._clorePli());
    }
    return true;
  }

  _clorePli() {
    const gagnant = R.gagnantPli(this.pli, this.atout);
    let total = R.pointsPli(this.pli, this.atout);
    this.plisJoues++;
    if (this.plisJoues === 8) total += 10; // dix de der
    this.ptsManche[gagnant % 2] += total;
    this.plisGagnes[gagnant % 2]++;
    this.plisParJoueur[gagnant]++;
    this.dernierPli = this.pli.slice();
    this.pli = [];
    if (this.plisJoues === 8) return this._finManche();
    this.courant = gagnant;
    this.message = `${this.sieges[gagnant].nom} remporte le pli`;
    this.diffuser();
    this.planifier();
  }

  _finManche() {
    const eq = this.preneur % 2;
    const df = 1 - eq;
    const bel = [0, 0];
    if (this.rebelote) bel[this.beloteEquipe] = 20;
    let reussi;
    if (this.contrat === 250) reussi = this.plisGagnes[eq] === 8;
    else reussi = this.ptsManche[eq] + bel[eq] >= this.contrat;
    const gain = [0, 0];
    if (reussi) {
      gain[eq] = (this.contrat + this.ptsManche[eq]) * this.mult + bel[eq];
      gain[df] = this.mult > 1 ? bel[df] : this.ptsManche[df] + bel[df];
    } else {
      gain[eq] = bel[eq];
      gain[df] = (160 + this.contrat) * this.mult + bel[df];
    }
    this.scores[0] += gain[0];
    this.scores[1] += gain[1];
    const fini = this.scores[0] >= this.cible || this.scores[1] >= this.cible;
    this.resultat = {
      reussi, preneur: this.preneur, contrat: this.contrat, atout: this.atout, mult: this.mult,
      pts_plis: this.ptsManche.slice(), belote: this.rebelote ? this.beloteEquipe : -1, gain, scores: this.scores.slice(),
    };
    this.phase = fini ? 'partie_finie' : 'manche_finie';
    this.message = '';
    if (fini) this.resultat.vainqueur = this.scores[0] >= this.scores[1] ? 0 : 1;
    this.diffuser();
    if (fini && this.onFin) this._apres(DELAI_FIN_TOURNOI, () => this.onFin(this.resultat.vainqueur));
    else this._apres(DELAI_SUIVANTE, () => this.suivante(this.hote, true));
  }

  suivante(siege, auto) {
    if (siege !== this.hote && !auto) return;
    if (this.phase === 'manche_finie') return this.demarrerManche();
    if (this.phase === 'partie_finie') {
      if (auto) return; // la revanche doit être demandée
      this.scores = [0, 0];
      this.demarrerManche();
    }
  }

  // ---------------- Robots et délais ----------------
  _arreterMinuteur() {
    if (this.minuteur) clearTimeout(this.minuteur);
    this.minuteur = null;
  }

  _apres(ms, fn) {
    this._arreterMinuteur();
    this.minuteur = setTimeout(() => { this.minuteur = null; fn(); }, ms);
  }

  // Qui doit agir maintenant ? Un robot (ou un humain trop lent) joue après un délai.
  planifier() {
    let qui = -1;
    if (this.phase === 'encheres' || this.phase === 'jeu') qui = this.courant;
    else if (this.phase === 'coinche' && this.question) qui = this.question.qui;
    if (qui < 0 || !this.sieges[qui]) return;
    const robot = this.sieges[qui].bot;
    this._apres(robot ? PAUSE_BOT : DELAI_HUMAIN, () => this._agirRobot(qui));
  }

  _agirRobot(qui) {
    const main = this.mains[qui];
    if (this.phase === 'encheres' && this.courant === qui) {
      let c;
      try { c = IA.enchere(main, this.meilleure, qui, (this.donneur + 1) % 4); } catch (e) { c = R.robotEnchere(main, this.meilleure, qui); }
      if (!this.enchere(qui, c.valeur, c.mode)) this.enchere(qui, 0, '');
    } else if (this.phase === 'coinche' && this.question && this.question.qui === qui) {
      let oui = false;
      if (this.question.type === 'coinche') oui = IA.coinche(main, this.atout, this.contrat);
      else oui = IA.surcoinche(main, this.atout, this.contrat);
      this.repondreCoinche(qui, oui);
    } else if (this.phase === 'jeu' && this.courant === qui) {
      let c = null;
      if (this.cerveaux) {
        try { c = this.cerveaux[qui].choisir(main.slice(), this.pli); } catch (e) { c = null; }
      }
      if (!c) c = R.robotCarte(main, this.pli, this.atout, qui, []);
      if (!this.jouer(qui, c)) this.jouer(qui, this.legales(qui)[0]);
    }
  }

  // ---------------- Vues ----------------
  vue(siege) {
    const ma_main = siege >= 0 ? this.mains[siege].slice() : [];
    const a_moi = (this.phase === 'jeu' && this.courant === siege) ? this.legales(siege) : [];
    return {
      t: 'etat', code: this.code, publique: this.publique,
      reste_ms: this.finAttente ? Math.max(0, this.finAttente - Date.now()) : 0, phase: this.phase, moi: siege, hote: this.hote, cible: this.cible, tournoi: this.infoTournoi,
      sieges: this.sieges.map((s, i) => (s ? { nom: s.nom, bot: s.bot, cartes: this.mains[i].length } : null)),
      main: ma_main, legales: a_moi, pli: this.pli, dernier_pli: this.dernierPli,
      courant: this.courant, donneur: this.donneur, meilleure: this.meilleure, annonces: this.annoncesEnchere,
      atout: this.atout, contrat: this.contrat, preneur: this.preneur, mult: this.mult,
      question: this.question, scores: this.scores, pts_manche: this.ptsManche, plis_gagnes: this.plisGagnes,
      message: this.message, resultat: this.resultat,
    };
  }

  diffuser() {
    for (let i = 0; i < 4; i++) {
      const s = this.sieges[i];
      if (s && !s.bot && s.joueur) s.joueur.envoyer(this.vue(i));
    }
  }
}

function texteEnchere(valeur, mode) {
  if (valeur === 250) return `Capot (${mode})`;
  return `${valeur} ${mode}`;
}

module.exports = { Salon, CIBLE };
