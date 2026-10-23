'use strict';
// Test de bout en bout : 1 humain (client WebSocket) + 3 robots jouent une partie complete.
process.env.VITESSE_TEST = '0.01';
const { serveur } = require('./server');
const R = require('./regles');
let echecs = 0;
const ok = (c, n) => { console.log(c ? 'OK   ' : 'FAIL ', n); if (!c) echecs++; };

serveur.listen(0, async () => {
  const port = serveur.address().port;
  const ws = new WebSocket('ws://127.0.0.1:' + port);
  let etat = null, erreurs = [], coupsRefuses = 0, manches = 0, derniere = '';
  const envoyer = (o) => ws.send(JSON.stringify(o));
  const fin = (msg) => { console.log(msg); ok(manches >= 2, 'au moins 2 manches jouees (' + manches + ')'); ok(etat && etat.phase === 'partie_finie', 'partie terminee'); ok(erreurs.length === 0, 'aucune erreur'); console.log('ECHECS:', echecs); process.exit(echecs); };
  setTimeout(() => fin('TIMEOUT'), 60000).unref();
  ws.onopen = () => envoyer({ t: 'creer', nom: 'Test' });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'erreur') { erreurs.push(m.texte); return; }
    if (m.t !== 'etat') return;
    etat = m;
    if (m.phase === 'attente') { if (m.sieges.filter(Boolean).length === 1) envoyer({ t: 'commencer' }); return; }
    if (m.phase === 'manche_finie' && derniere !== 'M' + m.scores.join('-')) { derniere = 'M' + m.scores.join('-'); manches++; envoyer({ t: 'suivante' }); return; }
    if (m.phase === 'partie_finie') {
      const g = m.resultat.vainqueur;
      ok(m.scores[g] >= 701, 'le vainqueur a >= 701 (' + m.scores.join(' / ') + ')');
      manches++;
      return fin('partie finie');
    }
    if (m.moi < 0) return;
    if (m.phase === 'encheres' && m.courant === m.moi) {
      const c = R.robotEnchere(m.main, m.meilleure, m.moi);
      envoyer({ t: 'enchere', valeur: c.valeur, mode: c.mode });
    } else if (m.phase === 'coinche' && m.question && m.question.qui === m.moi) {
      envoyer({ t: 'coinche', oui: false });
    } else if (m.phase === 'jeu' && m.courant === m.moi) {
      const l = m.legales;
      ok(l.length > 0 && l.every((c) => m.main.some((x) => x.valeur === c.valeur && x.couleur === c.couleur)), 'legales dans la main');
      envoyer({ t: 'jouer', carte: l[Math.floor(Math.random() * l.length)] });
    }
  };
});
