'use strict';
// ---------------------------------------------------------------
// Mini serveur WebSocket (RFC 6455) sans aucune dependance : handshake + trames texte,
// ping/pong, fermeture. Messages limites a MAX_CHARGE octets, pas de trames fragmentees
// (suffisant pour le chat du jeu).
// ---------------------------------------------------------------
const crypto = require('crypto');
const { EventEmitter } = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_CHARGE = 4096;

class Connexion extends EventEmitter {
  constructor(socket, req) {
    super();
    this.socket = socket;
    this.req = req;
    this.tampon = Buffer.alloc(0);
    this.ouverte = true;
    socket.on('data', (d) => this._donnees(d));
    socket.on('close', () => this._fin());
    socket.on('error', () => this._fin());
    socket.on('end', () => this._fin());
  }

  _fin() {
    if (!this.ouverte) return;
    this.ouverte = false;
    this.emit('close');
  }

  _donnees(d) {
    this.tampon = Buffer.concat([this.tampon, d]);
    if (this.tampon.length > MAX_CHARGE * 4) return this.fermer(1009);
    while (this.ouverte) {
      const b = this.tampon;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const opcode = b[0] & 0x0f;
      const masque = (b[1] & 0x80) !== 0;
      let longueur = b[1] & 0x7f;
      let pos = 2;
      if (longueur === 126) {
        if (b.length < 4) return;
        longueur = b.readUInt16BE(2);
        pos = 4;
      } else if (longueur === 127) {
        return this.fermer(1009);
      }
      if (!masque) return this.fermer(1002);
      if (longueur > MAX_CHARGE) return this.fermer(1009);
      if (b.length < pos + 4 + longueur) return;
      const cle = b.subarray(pos, pos + 4);
      const charge = Buffer.from(b.subarray(pos + 4, pos + 4 + longueur));
      for (let i = 0; i < charge.length; i++) charge[i] ^= cle[i % 4];
      this.tampon = b.subarray(pos + 4 + longueur);
      if (opcode === 0x8) return this.fermer(1000);
      if (opcode === 0x9) { this._trame(0xA, charge); continue; }
      if (opcode === 0xA) { this.emit('pong'); continue; }
      if (opcode !== 0x1 || !fin) return this.fermer(1003);
      this.emit('message', charge.toString('utf8'));
    }
  }

  _trame(opcode, charge) {
    if (!this.ouverte) return;
    let entete;
    if (charge.length < 126) {
      entete = Buffer.from([0x80 | opcode, charge.length]);
    } else {
      entete = Buffer.alloc(4);
      entete[0] = 0x80 | opcode;
      entete[1] = 126;
      entete.writeUInt16BE(charge.length, 2);
    }
    this.socket.write(Buffer.concat([entete, charge]));
  }

  envoyer(texte) {
    this._trame(0x1, Buffer.from(texte, 'utf8'));
  }

  ping() {
    this._trame(0x9, Buffer.alloc(0));
  }

  fermer(code = 1000) {
    if (!this.ouverte) return;
    const c = Buffer.alloc(2);
    c.writeUInt16BE(code, 0);
    this._trame(0x8, c);
    this.ouverte = false;
    this.socket.end();
    this.emit('close');
  }
}

function accepter(serveurHttp, surConnexion) {
  serveurHttp.on('upgrade', (req, socket) => {
    const cle = req.headers['sec-websocket-key'];
    if (String(req.headers.upgrade || '').toLowerCase() !== 'websocket' || !cle) {
      socket.destroy();
      return;
    }
    const accept = crypto.createHash('sha1').update(cle + GUID).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.setNoDelay(true);
    surConnexion(new Connexion(socket, req));
  });
}

module.exports = { accepter };
