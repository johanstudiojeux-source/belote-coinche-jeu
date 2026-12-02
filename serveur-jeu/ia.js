'use strict';
// ---------------------------------------------------------------
// IA experte du serveur : port fidele de l'IA du solo
// (MoteurJeu.gd + MemoireDonne.gd + CerveauBot.gd + EnchereMC.gd).
// Pli interne : [{id_joueur, carte}]. Les cartes : {valeur, couleur}.
// ---------------------------------------------------------------
const R = require('./regles');

const COULEURS = R.COULEURS;
const MODES = R.MODES;
const ORDRE_PLAIN = ['7', '8', '9', 'Valet', 'Dame', 'Roi', '10', 'As'];
const ORDRE_ATOUT = ['7', '8', 'Dame', 'Roi', '10', 'As', '9', 'Valet'];

function retirer(arr, c) {
  const i = arr.findIndex((x) => R.memeCarte(x, c));
  if (i >= 0) arr.splice(i, 1);
}
const contient = (arr, c) => arr.some((x) => R.memeCarte(x, c));
const aCarte = (main, valeur, couleur) => main.some((c) => c.valeur === valeur && c.couleur === couleur);
const compterAtouts = (main, mode) => main.filter((c) => c.couleur === mode).length;

// ===============================================================
//  MOTEUR (regles + simulation)
// ===============================================================
class Moteur {
  constructor() {
    this.atout = '';
    this.ia_id = 0;
    this.preneur_id = -1;
    this.vides = [{}, {}, {}, {}];
  }
  atoutEstCouleur() { return COULEURS.includes(this.atout); }
  estAtout(c) { return this.atout === 'Tout-Atout' || c.couleur === this.atout; }
  rang(c) { return (this.estAtout(c) ? ORDRE_ATOUT : ORDRE_PLAIN).indexOf(c.valeur); }
  points(c) { return R.pointsCarte(c, this.atout); }
  force(c, dem) {
    const v = c.valeur;
    if (this.atout === 'Tout-Atout') return c.couleur === dem ? ORDRE_ATOUT.indexOf(v) + 1 : 0;
    if (this.atout === 'Sans-Atout') return c.couleur === dem ? ORDRE_PLAIN.indexOf(v) + 1 : 0;
    if (c.couleur === this.atout) return 100 + ORDRE_ATOUT.indexOf(v);
    if (c.couleur === dem) return ORDRE_PLAIN.indexOf(v) + 1;
    return 0;
  }
  quiGagne(pli) {
    if (!pli.length) return 0;
    const dem = pli[0].carte.couleur;
    let best = 0;
    let fmax = this.force(pli[0].carte, dem);
    for (let i = 1; i < pli.length; i++) {
      const f = this.force(pli[i].carte, dem);
      if (f > fmax) { fmax = f; best = i; }
    }
    return pli[best].id_joueur;
  }
  pointsPli(pli) { return pli.reduce((s, p) => s + this.points(p.carte), 0); }
  partenaireMaitre(id, pli) {
    if (!pli.length) return false;
    return this.quiGagne(pli) % 2 === id % 2;
  }
  monterSiPossible(cands, pli, dem) {
    let meilleur = 0;
    for (const p of pli) meilleur = Math.max(meilleur, this.force(p.carte, dem));
    const forts = cands.filter((c) => this.force(c, dem) > meilleur);
    return forts.length ? forts : cands;
  }
  cartesLegales(main, pli, pm) {
    if (!pli.length) return main.slice();
    const dem = pli[0].carte.couleur;
    const meme = main.filter((c) => c.couleur === dem);
    if (meme.length) {
      if (this.atout === 'Sans-Atout') return meme;
      if (this.atout === 'Tout-Atout' || dem === this.atout) return this.monterSiPossible(meme, pli, dem);
      return meme;
    }
    if (this.atoutEstCouleur()) {
      if (pm) return main.slice();
      const at = main.filter((c) => c.couleur === this.atout);
      if (at.length) {
        const monte = this.monterSiPossible(at, pli, dem);
        if (pli.some((p) => p.carte.couleur === this.atout) && monte.length === at.length) {
          let meilleur = 0;
          for (const p of pli) meilleur = Math.max(meilleur, this.force(p.carte, dem));
          if (!at.some((a) => this.force(a, dem) > meilleur)) return main.slice();
        }
        return monte;
      }
    }
    return main.slice();
  }
  protegee(c, main) {
    if (!this.atoutEstCouleur() || c.couleur !== this.atout) return false;
    if (c.valeur === 'Roi') return aCarte(main, 'Dame', this.atout);
    if (c.valeur === 'Dame') return aCarte(main, 'Roi', this.atout);
    return false;
  }
  cout(c) {
    let v = this.points(c) * 10 + this.rang(c);
    if (this.atoutEstCouleur() && c.couleur === this.atout) v += 200;
    return v;
  }

  // ---------- Simulation de fin de donne ----------
  meilleurParSimulation(main, legales, pliCourant, jouees, essais = 24) {
    const moi = this.ia_id;
    const equipe = moi % 2;
    const connues = jouees.map((j) => j.carte).concat(main);
    const inconnues = R.creerPaquet().filter((c) => !contient(connues, c));
    const nbJouees = [0, 0, 0, 0];
    for (const j of jouees) nbJouees[j.id_joueur]++;
    const besoins = {};
    for (let p = 0; p < 4; p++) if (p !== moi) besoins[p] = 8 - nbJouees[p];
    const totaux = legales.map(() => 0);
    let valides = 0;
    for (let e = 0; e < essais; e++) {
      const rep = this.repartir(inconnues, besoins);
      if (!rep) continue;
      valides++;
      legales.forEach((c, k) => {
        const mains = [[], [], [], []];
        for (let p = 0; p < 4; p++) mains[p] = p === moi ? main.slice() : rep[p].slice();
        retirer(mains[moi], c);
        const pli = pliCourant.slice();
        pli.push({ id_joueur: moi, carte: c });
        totaux[k] += this.rollout(mains, pli, (moi + 1) % 4, equipe);
      });
    }
    if (!valides) return null;
    let k = 0;
    for (let i = 0; i < legales.length; i++) if (totaux[i] > totaux[k]) k = i;
    return legales[k];
  }

  repartir(inconnues, besoins) {
    for (let essai = 0; essai < 10; essai++) {
      let pool = R.melanger(inconnues.slice());
      const res = {};
      const ordre = Object.keys(besoins).map(Number);
      for (const p of ordre) res[p] = [];
      ordre.sort((a, b) => Object.keys(this.vides[b]).length - Object.keys(this.vides[a]).length);
      let ok = true;
      for (const p of ordre) {
        const n = besoins[p];
        const reste = [];
        for (const c of pool) {
          if (res[p].length < n && (essai >= 9 || !this.vides[p][c.couleur])) res[p].push(c);
          else reste.push(c);
        }
        pool = reste;
        if (res[p].length < n) { ok = false; break; }
      }
      if (ok) return res;
    }
    return null;
  }

  rollout(mains, pliInit, suivant, equipe) {
    let pts = 0;
    let joueur = suivant;
    let pl = pliInit.slice();
    for (;;) {
      while (pl.length < 4) {
        if (!mains[joueur].length) return pts;
        const carte = this.jouerSimple(mains[joueur], pl, joueur);
        retirer(mains[joueur], carte);
        pl.push({ id_joueur: joueur, carte });
        joueur = (joueur + 1) % 4;
      }
      const gagnant = this.quiGagne(pl);
      let valeur = this.pointsPli(pl);
      let reste = 0;
      for (const m of mains) reste += m.length;
      if (reste === 0) valeur += 10;
      if (gagnant % 2 === equipe) pts += valeur;
      if (reste === 0) break;
      pl = [];
      joueur = gagnant;
    }
    return pts;
  }

  jouerSimple(main, pl, id) {
    const pm = this.partenaireMaitre(id, pl);
    const legales = this.cartesLegales(main, pl, pm);
    if (legales.length === 1) return legales[0];
    if (!pl.length) {
      let haut = legales[0];
      for (const c of legales) if (this.points(c) * 10 + this.rang(c) > this.points(haut) * 10 + this.rang(haut)) haut = c;
      return haut;
    }
    if (pm) {
      let charge = legales[0];
      for (const c of legales) if (this.points(c) > this.points(charge)) charge = c;
      return charge;
    }
    const dem = pl[0].carte.couleur;
    let meilleur = 0;
    for (const p of pl) meilleur = Math.max(meilleur, this.force(p.carte, dem));
    let gagnant = null;
    for (const c of legales) {
      if (this.force(c, dem) > meilleur) {
        if (!gagnant || this.force(c, dem) < this.force(gagnant, dem)) gagnant = c;
      }
    }
    if (gagnant) return gagnant;
    let bas = legales[0];
    for (const c of legales) if (this.cout(c) < this.cout(bas)) bas = c;
    return bas;
  }
}

// ===============================================================
//  MEMOIRE D'UNE DONNE
// ===============================================================
const SIG = { OUVERTURE: 0, DEFAUSSE_HAUTE: 1, DEFAUSSE_BASSE: 2, COUPE: 3 };
const RANG_DEFAUSSE_HAUTE = 5;
const NOIRES = ['Pique', 'Trefle'];

class Memoire {
  constructor(moteur) {
    this.moteur = moteur;
    this.convention = 'mixte';
    this.mode = '';
    this.preneur = -1;
    this.ma_place = 0;
    this._ma_main = [];
  }
  nouvelleDonne(mode, preneur) {
    const m = this.moteur;
    this.mode = mode;
    m.atout = mode;
    this.preneur = preneur;
    this.vivantes = {};
    for (const c of COULEURS) this.vivantes[c] = [];
    for (const carte of R.creerPaquet()) this.vivantes[carte.couleur].push(carte);
    for (const c of COULEURS) this.vivantes[c].sort((a, b) => m.rang(a) - m.rang(b));
    this.jouees = [];
    this.pli_courant = [];
    this.plis = [];
    this.nb_cartes_jouees = [0, 0, 0, 0];
    this.vide = [{}, {}, {}, {}];
    this.coupe = [{}, {}, {}, {}];
    this.pisse = [{}, {}, {}, {}];
    this.plafond = [{}, {}, {}, {}];
    this.signaux = [[], [], [], []];
    this._ma_main = [];
  }
  definirMaMain(main, place) { this._ma_main = main; this.ma_place = place; }
  _sync() { this.moteur.atout = this.mode; }

  enregistrerCarte(id, carte) {
    this._sync();
    if (!this.pli_courant.length) {
      if (!this._estAtoutCouleur(carte)) this._noterSignal(id, SIG.OUVERTURE, carte, false);
    } else {
      this._deduire(id, carte);
    }
    const l = this.vivantes[carte.couleur];
    const i = l.findIndex((x) => x.valeur === carte.valeur);
    if (i >= 0) l.splice(i, 1);
    this.jouees.push({ id_joueur: id, carte });
    this.pli_courant.push({ id_joueur: id, carte });
    this.nb_cartes_jouees[id]++;
    if (this.pli_courant.length === 4) this._cloturerPli();
  }
  _cloturerPli() {
    const gagnant = this.moteur.quiGagne(this.pli_courant);
    this.plis.push({ cartes: this.pli_courant.slice(), gagnant });
    this.pli_courant = [];
  }
  _deduire(id, carte) {
    const m = this.moteur;
    const dem = this.pli_courant[0].carte.couleur;
    const gagnant = m.quiGagne(this.pli_courant);
    const partenaireMaitre = gagnant % 2 === id % 2;
    let meilleureForce = 0;
    let meilleureCarte = this.pli_courant[0].carte;
    for (const p of this.pli_courant) {
      const f = m.force(p.carte, dem);
      if (f > meilleureForce) { meilleureForce = f; meilleureCarte = p.carte; }
    }
    const atoutC = this._couleurAtout();
    const forceJouee = m.force(carte, dem);
    if (carte.couleur === dem) {
      const monter = this.mode === 'Tout-Atout' || (atoutC !== '' && dem === atoutC);
      if (monter && forceJouee < meilleureForce) this._baisserPlafond(id, dem, m.rang(meilleureCarte));
      return;
    }
    this.vide[id][dem] = true;
    if (atoutC === '') { this._noterDefausse(id, carte, partenaireMaitre); return; }
    if (carte.couleur === atoutC) {
      this.coupe[id][dem] = true;
      this._noterSignal(id, SIG.COUPE, carte, partenaireMaitre);
      if (!partenaireMaitre && meilleureForce >= 100 && forceJouee < meilleureForce) {
        this._baisserPlafond(id, atoutC, m.rang(meilleureCarte));
      }
      return;
    }
    if (!partenaireMaitre) this.vide[id][atoutC] = true;
    this._noterDefausse(id, carte, partenaireMaitre);
  }
  _baisserPlafond(id, couleur, rangMax) {
    if (!(couleur in this.plafond[id]) || rangMax < this.plafond[id][couleur]) this.plafond[id][couleur] = rangMax;
  }
  _noterDefausse(id, carte, surPartenaire) {
    const c = carte.couleur;
    this.pisse[id][c] = (this.pisse[id][c] || 0) + 1;
    const t = this._classerDefausse(carte, this.pli_courant[0].carte.couleur);
    if (t >= 0) this._noterSignal(id, t, carte, surPartenaire);
  }
  _classerDefausse(carte, demC) {
    if (this.convention === 'mixte') {
      const r = this._classerModerne(carte, demC);
      if (r >= 0) return r;
      return this._classerDirect(carte);
    }
    if (this.convention === 'direct') return this._classerDirect(carte);
    if (this.convention === 'moderne') return this._classerModerne(carte, demC);
    const rg = ORDRE_PLAIN.indexOf(carte.valeur);
    return rg >= RANG_DEFAUSSE_HAUTE ? SIG.DEFAUSSE_HAUTE : SIG.DEFAUSSE_BASSE;
  }
  _classerDirect(carte) {
    const rg = ORDRE_PLAIN.indexOf(carte.valeur);
    if (carte.valeur === 'As') return SIG.DEFAUSSE_HAUTE;
    if (rg <= 2) return SIG.DEFAUSSE_BASSE;
    return -1;
  }
  _classerModerne(carte, demC) {
    if (!NOIRES.includes(carte.couleur)) return -1;
    if (NOIRES.includes(demC) && carte.couleur !== demC) return SIG.DEFAUSSE_HAUTE;
    if (!NOIRES.includes(demC)) return SIG.DEFAUSSE_BASSE;
    return -1;
  }
  _noterSignal(id, type, carte, surPartenaire) {
    this.signaux[id].push({ type, couleur: carte.couleur, carte, pli: this.plis.length, sur_partenaire: surPartenaire });
  }

  _couleurAtout() { return COULEURS.includes(this.mode) ? this.mode : ''; }
  _estAtoutCouleur(c) { const a = this._couleurAtout(); return a !== '' && c.couleur === a; }
  _dansMaMain(c) { return contient(this._ma_main, c); }

  inconnuesCouleur(couleur) { return this.vivantes[couleur].filter((c) => !this._dansMaMain(c)); }
  inconnuesVivantes() {
    let res = [];
    for (const c of COULEURS) res = res.concat(this.inconnuesCouleur(c));
    return res;
  }
  maitreDe(couleur) { const l = this.vivantes[couleur]; return l.length ? l[l.length - 1] : null; }
  estMaitre(carte) {
    this._sync();
    const r = this.moteur.rang(carte);
    for (const c of this.vivantes[carte.couleur]) {
      if (this.moteur.rang(c) > r && !this._dansMaMain(c)) return false;
    }
    return true;
  }
  cartesRestantes(j) { return 8 - this.nb_cartes_jouees[j]; }
  estVide(j, couleur) { return !!this.vide[j][couleur]; }
  holdersPossibles(carte) {
    this._sync();
    if (this._dansMaMain(carte)) return [this.ma_place];
    const res = [];
    const couleur = carte.couleur;
    for (let p = 0; p < 4; p++) {
      if (p === this.ma_place || this.cartesRestantes(p) <= 0) continue;
      if (this.vide[p][couleur]) continue;
      if (couleur in this.plafond[p] && this.moteur.rang(carte) > this.plafond[p][couleur]) continue;
      res.push(p);
    }
    return res;
  }
  probaDetient(joueur, carte) {
    if (this._dansMaMain(carte)) return joueur === this.ma_place ? 1.0 : 0.0;
    const h = this.holdersPossibles(carte);
    if (!h.includes(joueur)) return 0.0;
    let total = 0;
    for (const p of h) total += this.cartesRestantes(p);
    if (total <= 0) return 0.0;
    return this.cartesRestantes(joueur) / total;
  }
  videsCompat() { return this.vide.map((v) => Object.assign({}, v)); }
  couleursAppeleesPar(joueur) {
    const res = [];
    for (let i = this.signaux[joueur].length - 1; i >= 0; i--) {
      const s = this.signaux[joueur][i];
      if (s.type === SIG.DEFAUSSE_HAUTE || s.type === SIG.OUVERTURE) {
        if (!res.includes(s.couleur)) res.push(s.couleur);
      }
    }
    return res;
  }
}

// ===============================================================
//  CERVEAU (decision de la carte)
// ===============================================================
const SEUIL_PLI_SUR = 0.75;
const PENALITE_COUPE = 5.0;
const BONUS_MAIN = 2.0;

function minPar(cartes, score) {
  let choix = cartes[0];
  let meilleur = score(choix);
  for (const c of cartes) { const s = score(c); if (s < meilleur) { meilleur = s; choix = c; } }
  return choix;
}
function maxPar(cartes, score) {
  let choix = cartes[0];
  let meilleur = score(choix);
  for (const c of cartes) { const s = score(c); if (s > meilleur) { meilleur = s; choix = c; } }
  return choix;
}

class Cerveau {
  constructor(place, convention = 'mixte') {
    this.moteur = new Moteur();
    this.memoire = new Memoire(this.moteur);
    this.ma_place = place;
    this.preneur = -1;
    this.convention = convention;
    this.seuil_sim = 4;
    this._main = [];
  }
  nouvelleDonne(mode, preneur) {
    this.preneur = preneur;
    this.memoire.convention = this.convention;
    this.memoire.nouvelleDonne(mode, preneur);
  }
  observer(id, carte) { this.memoire.enregistrerCarte(id, carte); }

  // pliSrv : [{id, carte}] (format du serveur)
  choisir(main, pliSrv) {
    const pli = pliSrv.map((p) => ({ id_joueur: p.id, carte: p.carte }));
    const m = this.moteur;
    this._main = main;
    m.atout = this.memoire.mode;
    m.ia_id = this.ma_place;
    m.preneur_id = this.preneur;
    this.memoire.definirMaMain(main, this.ma_place);
    const legales = m.cartesLegales(main, pli, m.partenaireMaitre(this.ma_place, pli));
    return this._meilleure(legales, pli);
  }

  _meilleure(valid, trick) {
    const m = this.moteur;
    const mem = this.memoire;
    if (valid.length === 1) return valid[0];
    if (this._main.length <= this.seuil_sim) {
      m.vides = mem.videsCompat();
      const simule = m.meilleurParSimulation(this._main, valid, trick, mem.jouees);
      if (simule) return simule;
    }
    if (!trick.length) return this._ouverture(valid);
    const gagnant = m.quiGagne(trick);
    if (gagnant % 2 === this.ma_place % 2) return this._partenaireMaitre(valid, trick);
    return this._adversaireMaitre(valid, trick);
  }

  _partenaireMaitre(legales, trick) {
    const m = this.moteur, mem = this.memoire;
    const sur = this._probaTenue(trick) >= SEUIL_PLI_SUR;
    const horsAtout = legales.filter((c) => !this._estAtoutC(c));
    const pool = horsAtout.length ? horsAtout : legales;
    if (sur) {
      const enDanger = pool.filter((c) => this._grosEnDanger(c));
      if (enDanger.length) return maxPar(enDanger, (c) => m.points(c));
      const chargeables = pool.filter((c) => m.points(c) > 0 && !this._protegee(c) && !(mem.estMaitre(c) && this._main.length > 1));
      if (chargeables.length) return maxPar(chargeables, (c) => m.points(c) * 10 - m.rang(c));
    }
    return this._defausseAvecSignal(legales, trick);
  }

  _adversaireMaitre(legales, trick) {
    const m = this.moteur;
    const dem = trick[0].carte.couleur;
    let meilleure = 0;
    for (const p of trick) meilleure = Math.max(meilleure, m.force(p.carte, dem));
    const gagnantes = legales.filter((c) => m.force(c, dem) > meilleure);
    const defausse = this._meilleureDefausse(legales);
    if (!gagnantes.length) return defausse;
    gagnantes.sort((a, b) => m.force(a, dem) - m.force(b, dem));
    let table = m.pointsPli(trick);
    if (this._main.length === 1) table += 10;
    const pPart = this._probaPartenaireReprend(trick, meilleure, dem);
    const evAbandon = pPart * table - (1 - pPart) * (table + m.points(defausse));
    let choix = null;
    let evChoix = -Infinity;
    for (const c of gagnantes) {
      const simule = trick.concat([{ id_joueur: this.ma_place, carte: c }]);
      const p = this._probaTenue(simule);
      const ev = p * table - (1 - p) * (table + m.points(c)) + p * BONUS_MAIN - this._penaliteFuture(c);
      if (ev > evChoix) { evChoix = ev; choix = c; }
    }
    if (evChoix > evAbandon) return choix;
    return defausse;
  }

  _penaliteFuture(carte) {
    if (this._estAtoutC(carte)) return PENALITE_COUPE - 1.0 + 1.2 * this.moteur.rang(carte);
    return 0.0;
  }

  _ouverture(legales) {
    return this._estAttaquant() ? this._ouvertureAttaque(legales) : this._ouvertureDefense(legales);
  }

  _ouvertureAttaque(legales) {
    const m = this.moteur, mem = this.memoire;
    const mesAtouts = legales.filter((c) => this._estAtoutC(c));
    if (mesAtouts.length && this._tirerLesAtouts()) {
      const maitres = mesAtouts.filter((c) => mem.estMaitre(c) && !this._protegee(c));
      if (maitres.length) return maxPar(maitres, (c) => m.rang(c));
      if (this.ma_place === this.preneur) return minPar(mesAtouts, (c) => this._scorePetite(c));
      const a = this._atoutC();
      if (this.ma_place !== this.preneur && !mem.estVide(this.preneur, a)) {
        const sansValeur = mesAtouts.length === 1 && m.points(mesAtouts[0]) === 0;
        if (mesAtouts.length >= 2 || sansValeur) return minPar(mesAtouts, (c) => this._scorePetite(c));
      }
    }
    return this._ouvertureCouleur(legales);
  }

  _ouvertureDefense(legales) {
    const m = this.moteur, mem = this.memoire;
    const horsAtout = legales.filter((c) => !this._estAtoutC(c));
    const partenaire = (this.ma_place + 2) % 4;
    for (const couleur of mem.couleursAppeleesPar(partenaire)) {
      const dans = horsAtout.filter((c) => c.couleur === couleur);
      if (!dans.length || this._adversairePeutCouper(couleur)) continue;
      const maitres = dans.filter((c) => mem.estMaitre(c));
      if (maitres.length) return maxPar(maitres, (c) => m.rang(c));
      return minPar(dans, (c) => this._scorePetite(c));
    }
    const sures = horsAtout.filter((c) => mem.estMaitre(c) && !this._protegee(c) && !this._adversairePeutCouper(c.couleur));
    if (sures.length) return maxPar(sures, (c) => m.points(c) * 10 + m.rang(c));
    const a = this._atoutC();
    if (a !== '' && this.preneur >= 0 && this.preneur % 2 !== this.ma_place % 2) {
      for (const couleur of COULEURS) {
        if (couleur === a || !mem.estVide(this.preneur, couleur) || mem.estVide(partenaire, couleur)) continue;
        const dans2 = horsAtout.filter((c) => c.couleur === couleur && !this._exposeUnDix(c));
        if (dans2.length) return minPar(dans2, (c) => this._scorePetite(c));
      }
      const mesAtouts = legales.filter((c) => this._estAtoutC(c) && mem.estMaitre(c) && !this._protegee(c));
      if (mesAtouts.length && !mem.estVide(this.preneur, a)) return maxPar(mesAtouts, (c) => m.rang(c));
    }
    return this._ouvertureCouleur(legales);
  }

  _ouvertureCouleur(legales) {
    const m = this.moteur, mem = this.memoire;
    const candidats = legales.filter((c) => !this._estAtoutC(c));
    if (!candidats.length) return minPar(legales, (c) => this._scorePetite(c));
    for (const couleur of mem.couleursAppeleesPar((this.ma_place + 2) % 4)) {
      const dansAppel = candidats.filter((c) => c.couleur === couleur);
      if (!dansAppel.length || this._adversairePeutCouper(couleur)) continue;
      const maitresAppel = dansAppel.filter((c) => mem.estMaitre(c));
      if (maitresAppel.length) return maxPar(maitresAppel, (c) => m.rang(c));
      return minPar(dansAppel, (c) => this._scorePetite(c));
    }
    const sures = candidats.filter((c) => mem.estMaitre(c) && !this._protegee(c) && !this._adversairePeutCouper(c.couleur));
    if (sures.length) return maxPar(sures, (c) => m.points(c) * 10 + m.rang(c));
    const sansRisque = candidats.filter((c) => !this._exposeUnDix(c));
    const pool = sansRisque.length ? sansRisque : candidats;
    let meilleureCouleur = '';
    let meilleurNb = -1;
    for (const couleur of COULEURS) {
      const dans = pool.filter((c) => c.couleur === couleur);
      if (!dans.length) continue;
      const nb = this._main.filter((c) => c.couleur === couleur).length;
      if (nb > meilleurNb) { meilleurNb = nb; meilleureCouleur = couleur; }
    }
    const dansLongue = pool.filter((c) => c.couleur === meilleureCouleur);
    return minPar(dansLongue, (c) => this._scorePetite(c));
  }

  _tirerLesAtouts() {
    const a = this._atoutC();
    if (a === '') return false;
    for (const c of this.memoire.inconnuesCouleur(a)) {
      for (const p of this.memoire.holdersPossibles(c)) if (p % 2 !== this.ma_place % 2) return true;
    }
    return false;
  }

  // ----- defausse et signaux -----
  _defausseAvecSignal(legales, trick) {
    if (trick.length) {
      const appel = this._couleurAAppeler();
      const demC = trick[0].carte.couleur;
      let msg = null;
      switch (this.convention) {
        case 'direct': msg = this._emettreDirect(legales, appel); break;
        case 'moderne': msg = this._emettreModerne(legales, appel, demC); break;
        case 'mixte':
          msg = this._emettreModerne(legales, appel, demC);
          if (!msg) msg = this._emettreDirect(legales, appel);
          break;
        default: msg = this._emettreDefaut(legales, appel);
      }
      if (msg) return msg;
    }
    return this._meilleureDefausse(legales);
  }
  _emettreDirect(legales, appel) {
    if (appel === '') return null;
    const as = legales.filter((c) => c.couleur === appel && c.valeur === 'As');
    return as.length ? as[0] : null;
  }
  _emettreModerne(legales, appel, demC) {
    const mem = this.memoire;
    if (appel !== '' && NOIRES.includes(appel) && NOIRES.includes(demC) && appel !== demC) {
      const voulues = legales.filter((c) => c.couleur === appel && !mem.estMaitre(c));
      if (voulues.length) return minPar(voulues, (c) => this._valeurDefausse(c));
    }
    if (!NOIRES.includes(demC)) {
      const refus = legales.filter((c) => NOIRES.includes(c.couleur) && c.couleur !== appel && !this._estAtoutC(c) && !mem.estMaitre(c));
      if (refus.length) return minPar(refus, (c) => this._valeurDefausse(c));
    }
    return null;
  }
  _emettreDefaut(legales, appel) {
    if (appel === '') return null;
    const hautes = legales.filter((c) => this._convientPourAppeler(c, appel));
    if (!hautes.length) return null;
    return minPar(hautes, (c) => this.moteur.points(c));
  }
  _convientPourAppeler(c, appel) {
    if (c.couleur !== appel || this._estAtoutC(c) || c.valeur === 'As') return false;
    if (ORDRE_PLAIN.indexOf(c.valeur) < RANG_DEFAUSSE_HAUTE) return false;
    return !this.memoire.estMaitre(c);
  }
  _couleurAAppeler() {
    let meilleure = '';
    let meilleurNb = 1;
    for (const couleur of COULEURS) {
      if (couleur === this._atoutC()) continue;
      const mes = this._main.filter((c) => c.couleur === couleur);
      if (mes.length > meilleurNb && mes.some((c) => this.memoire.estMaitre(c))) { meilleure = couleur; meilleurNb = mes.length; }
    }
    return meilleure;
  }
  _meilleureDefausse(legales) { return minPar(legales, (c) => this._valeurDefausse(c)); }
  _valeurDefausse(c) {
    let v = this._cout(c);
    if (this._protegee(c)) v += 400;
    if (!this._estAtoutC(c) && this.memoire.estMaitre(c)) v += 300;
    return v;
  }

  // ----- evaluation -----
  _probaTenue(trick) {
    const m = this.moteur;
    const dem = trick[0].carte.couleur;
    let meilleure = 0;
    for (const p of trick) meilleure = Math.max(meilleure, m.force(p.carte, dem));
    const dernier = trick[trick.length - 1].id_joueur;
    let pTenue = 1.0;
    for (let k = 1; k <= 4 - trick.length; k++) {
      const joueur = (dernier + k) % 4;
      if (joueur % 2 === this.ma_place % 2) continue;
      pTenue *= 1.0 - this._pBat(joueur, dem, meilleure);
    }
    return pTenue;
  }
  _pBat(joueur, dem, meilleure) {
    const m = this.moteur, mem = this.memoire;
    const at = this._atoutC();
    let pSuitAucune = 1.0, pVide = 1.0, pCoupeAucune = 1.0;
    for (const c of mem.inconnuesVivantes()) {
      const pd = mem.probaDetient(joueur, c);
      if (c.couleur === dem) {
        pVide *= 1.0 - pd;
        if (m.force(c, dem) > meilleure) pSuitAucune *= 1.0 - pd;
      } else if (at !== '' && c.couleur === at && dem !== at && m.force(c, dem) > meilleure) {
        pCoupeAucune *= 1.0 - pd;
      }
    }
    if (mem.estVide(joueur, dem)) pVide = 1.0;
    const pCoupe = pVide * (1.0 - pCoupeAucune);
    return 1.0 - pSuitAucune * (1.0 - pCoupe);
  }
  _probaPartenaireReprend(trick, meilleure, dem) {
    const partenaire = (this.ma_place + 2) % 4;
    for (const p of trick) if (p.id_joueur === partenaire) return 0.0;
    return this._pBat(partenaire, dem, meilleure) * 0.8;
  }
  _grosEnDanger(carte) {
    const m = this.moteur;
    if (m.points(carte) < 10) return false;
    const r = m.rang(carte);
    for (const c of this.memoire.inconnuesCouleur(carte.couleur)) if (m.rang(c) > r) return true;
    return false;
  }
  _exposeUnDix(carte) {
    if (carte.valeur === '10') return false;
    const dix = { valeur: '10', couleur: carte.couleur };
    return contient(this._main, dix) && this._grosEnDanger(dix);
  }
  _adversairePeutCouper(couleur) {
    const mem = this.memoire;
    const a = this._atoutC();
    if (a === '' || couleur === a || !mem.inconnuesCouleur(a).length) return false;
    for (const p of [(this.ma_place + 1) % 4, (this.ma_place + 3) % 4]) {
      if (mem.estVide(p, couleur) && !mem.estVide(p, a) && mem.cartesRestantes(p) > 0) return true;
    }
    return false;
  }
  _estAttaquant() { return this.preneur >= 0 && this.preneur % 2 === this.ma_place % 2; }
  _atoutC() { return this.moteur.atoutEstCouleur() ? this.moteur.atout : ''; }
  _estAtoutC(c) { const a = this._atoutC(); return a !== '' && c.couleur === a; }
  _protegee(c) { return this.moteur.protegee(c, this._main); }
  _cout(c) {
    let v = this.moteur.points(c) * 10 + this.moteur.rang(c);
    if (this._estAtoutC(c)) v += 200;
    return v;
  }
  _scorePetite(c) {
    let v = this._cout(c);
    if (this._protegee(c)) v += 400;
    return v;
  }
}

// ===============================================================
//  ENCHERES PAR SIMULATION (EnchereMC.gd)
// ===============================================================
const SEUIL_EXPERT = 0.76;
const VALEURS_ENCHERE = [80, 90, 100, 110, 120, 130, 140, 150, 160];
const NB_ECHANTILLONS = 40;

function coherent(mains, cond) {
  if (!cond) return true;
  if (!COULEURS.includes(cond.mode)) return true;
  let nb = 0, haut = false;
  for (const c of mains[cond.joueur]) {
    if (c.couleur === cond.mode) {
      nb++;
      if (c.valeur === 'Valet' || c.valeur === '9') haut = true;
    }
  }
  if (nb < 2) return false;
  if (cond.valeur >= 100 && !haut) return false;
  return true;
}

function simuler(moteur, main, mode, id, premier, n, cond) {
  const sauve = moteur.atout;
  moteur.atout = mode;
  const inconnues = R.creerPaquet().filter((c) => !contient(main, c));
  const resultats = [];
  const equipe = id % 2;
  const couleurAtout = COULEURS.includes(mode);
  for (let essai = 0; essai < n; essai++) {
    let mains = [[], [], [], []];
    for (let t = 0; t < 40; t++) {
      R.melanger(inconnues);
      let k = 0;
      mains = [[], [], [], []];
      for (let p = 0; p < 4; p++) {
        if (p === id) mains[p] = main.slice();
        else { mains[p] = inconnues.slice(k, k + 8); k += 8; }
      }
      if (coherent(mains, cond)) break;
    }
    let bel = 0;
    if (couleurAtout) {
      let roi = false, dame = false;
      for (const p of [id, (id + 2) % 4]) {
        let r = false, d = false;
        for (const c of mains[p]) {
          if (c.couleur === mode && c.valeur === 'Roi') r = true;
          if (c.couleur === mode && c.valeur === 'Dame') d = true;
        }
        if (r && d) bel = 20;
      }
    }
    const pts = moteur.rollout(mains, [], premier, equipe);
    resultats.push(pts + bel);
  }
  moteur.atout = sauve;
  return resultats;
}

// meilleure : {valeur, mode, joueur} ou null ; premier = joueur qui entame la donne
function enchere(main, meilleure, id, premier) {
  const moteur = new Moteur();
  const passe = { valeur: 0, mode: '' };
  const courante = meilleure ? meilleure.valeur : 0;
  if (courante >= 250) return passe;
  const seuil = SEUIL_EXPERT;
  const partenaireTient = !!meilleure && meilleure.joueur % 2 === id % 2;
  let cond = null;
  if (meilleure && !partenaireTient) cond = { joueur: meilleure.joueur, mode: meilleure.mode, valeur: meilleure.valeur };
  const aValet = {}, aNeuf = {}, nbCouleur = {};
  for (const c of main) {
    if (c.valeur === 'Valet') aValet[c.couleur] = true;
    if (c.valeur === '9') aNeuf[c.couleur] = true;
    nbCouleur[c.couleur] = (nbCouleur[c.couleur] || 0) + 1;
  }
  // SOUTIEN
  if (partenaireTient && COULEURS.includes(meilleure.mode)) {
    const mp = meilleure.mode;
    const nbP = nbCouleur[mp] || 0;
    let pas = 0;
    if (aValet[mp] && nbP >= 2) pas = 20;
    else if (aNeuf[mp] && nbP >= 2) pas = 10;
    if (pas > 0 && courante + pas <= 160) {
      const condP = { joueur: meilleure.joueur, mode: mp, valeur: courante };
      const rs = simuler(moteur, main, mp, id, premier, NB_ECHANTILLONS, condP);
      let palier = pas;
      while (palier >= 10) {
        let ok = 0;
        for (const r of rs) if (r >= courante + palier) ok++;
        if (ok / rs.length >= 0.55) return { valeur: courante + palier, mode: mp };
        palier -= 10;
      }
    }
  }
  let meilleureValeur = 0, meilleurMode = '', meilleureProba = 0.0;
  for (const m of MODES) {
    if (R.evaluerMain(main, m) + 12 < 40) continue;
    const res = simuler(moteur, main, m, id, premier, NB_ECHANTILLONS, cond);
    let plusHaute = 0, proba = 0.0;
    for (const v of VALEURS_ENCHERE) {
      let ok = 0;
      for (const r of res) if (r >= v) ok++;
      const p = ok / res.length;
      let seuilV = seuil;
      if (v >= 110) seuilV = Math.min(seuil + 0.06, 0.92);
      if (p >= seuilV) { plusHaute = v; proba = p; }
    }
    if (COULEURS.includes(m) && plusHaute < 250) {
      if (!aValet[m]) plusHaute = Math.min(plusHaute, aNeuf[m] ? 90 : 80);
    }
    let capots = 0;
    for (const r of res) if (r >= 162) capots++;
    if (capots / res.length >= 0.8) { plusHaute = 250; proba = capots / res.length; }
    if (plusHaute > meilleureValeur || (plusHaute === meilleureValeur && plusHaute > 0 && proba > meilleureProba)) {
      meilleureValeur = plusHaute; meilleurMode = m; meilleureProba = proba;
    }
  }
  if (meilleureValeur === 0) return passe;
  if (courante > 0) {
    if (meilleureValeur <= courante) return passe;
    if (partenaireTient && meilleureValeur < courante + 20 && meilleureValeur < 250) return passe;
    if (meilleureValeur < 250) {
      meilleureValeur = partenaireTient ? Math.min(meilleureValeur, courante + 20) : Math.min(meilleureValeur, courante + 10);
    }
  }
  return { valeur: meilleureValeur, mode: meilleurMode };
}

// ---------- Coinche / surcoinche (niveau expert) ----------
function coinche(main, mode, contrat) {
  if (COULEURS.includes(mode)) {
    const valet = aCarte(main, 'Valet', mode);
    const neuf = aCarte(main, '9', mode);
    const nb = compterAtouts(main, mode);
    const asAilleurs = main.some((c) => c.valeur === 'As' && c.couleur !== mode);
    if (valet && neuf && asAilleurs) return Math.random() < 0.85;
    if (nb >= 4 && (valet || neuf) && contrat >= 100) return Math.random() < 0.7;
    return false;
  }
  return R.evaluerMain(main, mode) >= 90 && Math.random() < 0.6;
}

function surcoinche(main, mode, contrat) {
  const pts = R.evaluerMain(main, mode);
  if (COULEURS.includes(mode) && aCarte(main, 'Valet', mode) && aCarte(main, '9', mode)) return pts >= contrat * 0.6;
  return pts >= contrat * 0.85;
}

function creerCerveaux(atout, preneur, convention = 'mixte') {
  const cv = [];
  for (let p = 0; p < 4; p++) {
    const c = new Cerveau(p, convention);
    c.nouvelleDonne(atout, preneur);
    cv.push(c);
  }
  return cv;
}

module.exports = { Moteur, Memoire, Cerveau, enchere, coinche, surcoinche, creerCerveaux };
