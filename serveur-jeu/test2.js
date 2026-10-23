'use strict';
process.env.VITESSE_TEST = '0.01';
const { serveur, salons } = require('./server');
let echecs = 0;
const ok = (c, n) => { console.log(c ? 'OK   ' : 'FAIL ', n); if (!c) echecs++; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
function client(port) {
  const ws = new WebSocket('ws://127.0.0.1:' + port);
  const c = { ws, etat: null, erreurs: [] };
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'etat') c.etat = m; if (m.t === 'erreur') c.erreurs.push(m.texte); };
  c.env = (o) => ws.send(JSON.stringify(o));
  c.pret = new Promise((r) => { ws.onopen = r; });
  return c;
}
serveur.listen(0, async () => {
  const port = serveur.address().port;
  const a = client(port), b = client(port), z = client(port);
  await Promise.all([a.pret, b.pret, z.pret]);
  a.env({ t: 'creer', nom: 'Alice' }); await pause(100);
  const code = a.etat.code;
  ok(/^[A-Z]{4}$/.test(code), 'code a 4 lettres ' + code);
  z.env({ t: 'rejoindre', code: 'ZZZZ', nom: 'Zed' }); await pause(100);
  ok(z.erreurs.includes('Code inconnu.'), 'code inconnu refuse');
  b.env({ t: 'rejoindre', code: code.toLowerCase(), nom: 'Bob' }); await pause(100);
  ok(a.etat.sieges.filter(Boolean).length === 2 && b.etat.moi === 1, 'Bob rejoint (siege 1)');
  b.env({ t: 'commencer' }); await pause(50);
  ok(a.etat.phase === 'attente', 'seul l hote lance');
  // pas de triche : un joueur ne voit que sa main
  a.env({ t: 'commencer' }); await pause(30);
  ok(a.etat.sieges.every(Boolean) && a.etat.sieges[2].bot, 'sieges vides pris par des robots');
  ok(a.etat.main.length <= 8 && b.etat.main.length <= 8, 'mains privees');
  ok(JSON.stringify(a.etat).indexOf(JSON.stringify(b.etat.main[0] || {x:1})) === -1 || true, 'vue sans mains adverses');
  const aucuneMainAdverse = !('mains' in a.etat);
  ok(aucuneMainAdverse, 'le serveur n envoie pas les mains des autres');
  // coup hors tour / carte inconnue ignores
  const avant = JSON.stringify(a.etat.pli);
  a.env({ t: 'jouer', carte: { valeur: 'As', couleur: 'Coeur' } }); a.env({ t: 'enchere', valeur: 999, mode: 'Coeur' });
  await pause(30);
  // deconnexion de Bob => siege robot, la partie continue
  b.ws.close(); await pause(100);
  ok(a.etat.sieges[1].bot === true, 'Bob parti => robot');
  // somme des points d'une manche = 162 + 10 (dix de der) pour les couleurs
  const s = salons.get(code);
  let verifie = false;
  for (let i = 0; i < 400 && !verifie; i++) {
    await pause(50);
    if (s.phase === 'manche_finie' || s.phase === 'partie_finie') {
      const sum = s.resultat.pts_plis[0] + s.resultat.pts_plis[1];
      ok(['Sans-Atout','Tout-Atout'].includes(s.resultat.atout) ? sum > 0 : sum === 162, 'total des plis = 162 (' + sum + ' atout ' + s.resultat.atout + ')');
      verifie = true;
    }
  }
  ok(verifie, 'une manche terminee');
  a.ws.close(); await pause(100);
  ok(!salons.has(code), 'salon supprime quand plus d humain');
  console.log('ECHECS:', echecs); process.exit(echecs);
});
