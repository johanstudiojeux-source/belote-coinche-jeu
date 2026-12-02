'use strict';
// ---------------------------------------------------------------
// Regles de la coinche (port de MoteurJeu.gd) + robots simples.
// Aucune dependance. Cartes : {valeur, couleur}.
// ---------------------------------------------------------------
const COULEURS = ['Coeur', 'Carreau', 'Pique', 'Trefle'];
const VALEURS = ['7', '8', '9', 'Valet', 'Dame', 'Roi', '10', 'As'];
const MODES = ['Coeur', 'Carreau', 'Pique', 'Trefle', 'Sans-Atout', 'Tout-Atout'];
const ORDRE_PLAIN = ['7', '8', '9', 'Valet', 'Dame', 'Roi', '10', 'As'];
const ORDRE_ATOUT = ['7', '8', 'Dame', 'Roi', '10', 'As', '9', 'Valet'];
const PTS_PLAIN = { '7': 0, '8': 0, '9': 0, Valet: 2, Dame: 3, Roi: 4, '10': 10, As: 11 };
const PTS_ATOUT = { '7': 0, '8': 0, '9': 14, Valet: 20, Dame: 3, Roi: 4, '10': 10, As: 11 };
const PTS_SANS = { '7': 0, '8': 0, '9': 0, Valet: 2, Dame: 3, Roi: 4, '10': 10, As: 19 };
const PTS_TOUT = { '7': 0, '8': 0, '9': 9, Valet: 14, Dame: 1, Roi: 3, '10': 5, As: 6 };

function creerPaquet() {
  const p = [];
  for (const c of COULEURS) for (const v of VALEURS) p.push({ valeur: v, couleur: c });
  return p;
}

function melanger(t) {
  for (let i = t.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [t[i], t[j]] = [t[j], t[i]];
  }
  return t;
}

const memeCarte = (a, b) => a.valeur === b.valeur && a.couleur === b.couleur;
const estCouleur = (atout) => COULEURS.includes(atout);

function pointsCarte(c, atout) {
  if (atout === 'Sans-Atout') return PTS_SANS[c.valeur];
  if (atout === 'Tout-Atout') return PTS_TOUT[c.valeur];
  if (c.couleur === atout) return PTS_ATOUT[c.valeur];
  return PTS_PLAIN[c.valeur];
}

function force(c, demandee, atout) {
  if (atout === 'Tout-Atout') return c.couleur === demandee ? ORDRE_ATOUT.indexOf(c.valeur) + 1 : 0;
  if (atout === 'Sans-Atout') return c.couleur === demandee ? ORDRE_PLAIN.indexOf(c.valeur) + 1 : 0;
  if (c.couleur === atout) return 100 + ORDRE_ATOUT.indexOf(c.valeur);
  if (c.couleur === demandee) return ORDRE_PLAIN.indexOf(c.valeur) + 1;
  return 0;
}

// pli : [{id, carte}] dans l'ordre de jeu. Renvoie l'id du gagnant.
function gagnantPli(pli, atout) {
  const dem = pli[0].carte.couleur;
  let best = 0;
  let fmax = force(pli[0].carte, dem, atout);
  for (let i = 1; i < pli.length; i++) {
    const f = force(pli[i].carte, dem, atout);
    if (f > fmax) { fmax = f; best = i; }
  }
  return pli[best].id;
}

function pointsPli(pli, atout) {
  return pli.reduce((s, e) => s + pointsCarte(e.carte, atout), 0);
}

function monter(cands, pli, dem, atout) {
  let meilleur = 0;
  for (const e of pli) meilleur = Math.max(meilleur, force(e.carte, dem, atout));
  const forts = cands.filter((c) => force(c, dem, atout) > meilleur);
  return forts.length ? forts : cands;
}

// Cartes que le joueur "id" a le droit de jouer
function cartesLegales(main, pli, atout, id) {
  if (!pli.length) return main.slice();
  const dem = pli[0].carte.couleur;
  const meme = main.filter((c) => c.couleur === dem);
  if (meme.length) {
    if (atout === 'Sans-Atout') return meme;
    if (atout === 'Tout-Atout' || dem === atout) return monter(meme, pli, dem, atout);
    return meme;
  }
  if (estCouleur(atout)) {
    if (gagnantPli(pli, atout) % 2 === id % 2) return main.slice(); // partenaire maitre
    const at = main.filter((c) => c.couleur === atout);
    if (at.length) {
      const monte = monter(at, pli, dem, atout);
      // FFB : si un adversaire a deja coupe plus haut et qu'on ne peut pas surcouper, defausse libre
      if (pli.some((e) => e.carte.couleur === atout) && monte.length === at.length) {
        let meilleur = 0;
        for (const e of pli) meilleur = Math.max(meilleur, force(e.carte, dem, atout));
        if (!at.some((a) => force(a, dem, atout) > meilleur)) return main.slice();
      }
      return monte;
    }
  }
  return main.slice();
}

function evaluerMain(main, mode) {
  return main.reduce((s, c) => s + pointsCarte(c, mode), 0);
}

// ---------------- Robots ----------------
function robotEnchere(main, meilleure, id) {
  const passe = { valeur: 0, mode: '' };
  const courante = meilleure ? meilleure.valeur : 0;
  if (courante >= 250) return passe;
  const aAs = main.some((c) => c.valeur === 'As');
  let bm = '', bv = 0, bp = -1;
  for (const m of MODES) {
    const pts = evaluerMain(main, m) + 12;
    let v = 0;
    if (estCouleur(m)) {
      const nb = main.filter((c) => c.couleur === m).length;
      const valet = main.some((c) => c.couleur === m && c.valeur === 'Valet');
      const neuf = main.some((c) => c.couleur === m && c.valeur === '9');
      if (pts < 60) v = 0;
      else if (nb >= 5 && aAs && valet && neuf && pts >= 100) v = 250;
      else if (nb >= 4 && aAs) v = Math.min(160, 120 + 10 * Math.max(0, Math.floor((pts - 85) / 10)));
      else if (nb === 3) v = pts >= 72 ? 90 : 80;
      else if (pts >= 70) v = 80;
    } else if (pts >= 78) {
      v = Math.min(130, 80 + 10 * Math.floor((pts - 78) / 10));
    }
    if (v > bv || (v === bv && v > 0 && pts > bp)) { bv = v; bm = m; bp = pts; }
  }
  if (bv === 0) return passe;
  if (courante > 0) {
    if (bv <= courante) return passe;
    if (meilleure.joueur % 2 === id % 2 && bv < courante + 20 && bv < 250) return passe;
    if (bv < 250) { bv = courante + 10; if (bv > 160) return passe; }
  }
  return { valeur: bv, mode: bm };
}

function robotCoinche(main, mode, contrat) {
  if (contrat >= 250) return false;
  const pts = evaluerMain(main, mode);
  const atouts = estCouleur(mode) ? main.filter((c) => c.couleur === mode).length : 0;
  return pts >= 70 && atouts >= 3 && contrat >= 100;
}

function robotSurcoinche(main, mode, contrat) {
  const pts = evaluerMain(main, mode);
  const atouts = estCouleur(mode) ? main.filter((c) => c.couleur === mode).length : 0;
  return pts >= 95 && atouts >= 4;
}

function robotCarte(main, pli, atout, id, jouees) {
  const legales = cartesLegales(main, pli, atout, id);
  if (legales.length === 1) return legales[0];
  const val = (c) => pointsCarte(c, atout);
  const rang = (c) => (c.couleur === atout || atout === 'Tout-Atout' ? ORDRE_ATOUT : ORDRE_PLAIN).indexOf(c.valeur);
  const tri = (a, b) => val(a) - val(b) || rang(a) - rang(b);
  if (!pli.length) {
    // entame : Valet d'atout si on l'a, sinon As non atout, sinon la plus petite
    const valet = legales.find((c) => c.couleur === atout && c.valeur === 'Valet');
    if (valet && estCouleur(atout)) return valet;
    const as = legales.find((c) => c.valeur === 'As' && c.couleur !== atout);
    if (as) return as;
    return legales.slice().sort(tri)[0];
  }
  const maitre = gagnantPli(pli, atout);
  const dem = pli[0].carte.couleur;
  let fmax = 0;
  for (const e of pli) fmax = Math.max(fmax, force(e.carte, dem, atout));
  if (maitre % 2 === id % 2) {
    // partenaire maitre : on charge (la plus grosse valeur) si on est le dernier, sinon petit
    return pli.length === 3 ? legales.slice().sort(tri)[legales.length - 1] : legales.slice().sort(tri)[0];
  }
  const gagnantes = legales.filter((c) => force(c, dem, atout) > fmax).sort(tri);
  if (gagnantes.length) return gagnantes[0];
  return legales.slice().sort(tri)[0];
}

module.exports = {
  COULEURS, VALEURS, MODES, creerPaquet, melanger, memeCarte, estCouleur,
  pointsCarte, gagnantPli, pointsPli, cartesLegales, evaluerMain,
  robotEnchere, robotCoinche, robotSurcoinche, robotCarte,
};
