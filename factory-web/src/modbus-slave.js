'use strict';

const net = require('node:net');
const EventEmitter = require('node:events');

/**
 * Serveur Esclave Modbus TCP (Mode A) conforme à la spécification Modbus Application Protocol v1.1b3.
 *
 * Espace mémoire exposé à OpenPLC Runtime v4 (Remote Device) :
 * - Discrete Inputs (FC02, lecture seule par le PLC)  : 16 bits  -> %IX0.0 .. %IX1.7 (10 utilisés : offsets 0..9)
 * - Coils           (FC01/FC05/FC15, lecture/écriture): 16 bits  -> %QX0.0 .. %QX1.7 (5 utilisés  : offsets 0..4)
 * - Input Registers (FC04, lecture seule par le PLC)  : 16 mots  -> %IW0 .. %IW15
 * - Holding Regs    (FC03/FC06/FC16, lecture/écriture): 16 mots  -> %QW0 .. %QW15   (2 utilisés  : offsets 0..1)
 */
class ModbusTcpSlave extends EventEmitter {
  constructor(options = {}) {
    super();
    this.port = options.port ?? 5020;
    this.host = options.host || '0.0.0.0';

    this.discreteInputs = new Array(16).fill(false);
    this.coils = new Array(16).fill(false);
    this.inputRegisters = new Uint16Array(16);
    this.holdingRegisters = new Uint16Array(16);

    this.server = null;
    this.clients = new Set();

    // Télémétrie pédagogique affichée dans l'interface web
    this.stats = {
      listening: false,
      port: this.port,
      activeConnections: 0,
      lastClientAddress: null,
      lastPollAt: 0,
      totalRequests: 0,
      fcCounts: {},
      lastWarning: null,
      lastWarningAt: 0
    };
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => this._handleConnection(socket));

      this.server.on('error', (err) => {
        this.emit('error', err);
        reject(err);
      });

      this.server.listen(this.port, this.host, () => {
        this.port = this.server.address().port;
        this.stats.port = this.port;
        this.stats.listening = true;
        resolve(this.port);
      });
    });
  }

  stop() {
    return new Promise((resolve) => {
      for (const client of this.clients) {
        client.destroy();
      }
      this.clients.clear();
      if (!this.server) {
        return resolve();
      }
      this.server.close(() => {
        this.stats.listening = false;
        resolve();
      });
    });
  }

  /**
   * Indique si OpenPLC Runtime interroge activement l'usine (requête reçue il y a moins de 2 s).
   */
  isPlcActivelyPolling() {
    return this.stats.lastPollAt > 0 && (Date.now() - this.stats.lastPollAt) < 2000;
  }

  setDiscreteInputs(bitsArray) {
    for (let i = 0; i < Math.min(bitsArray.length, this.discreteInputs.length); i++) {
      this.discreteInputs[i] = Boolean(bitsArray[i]);
    }
  }

  resetOutputs() {
    this.coils.fill(false);
    this.holdingRegisters.fill(0);
    this.emit('outputsChanged', {
      coils: [...this.coils],
      holdingRegisters: Array.from(this.holdingRegisters)
    });
  }

  getTelemetry() {
    const now = Date.now();
    // Effacer les avertissements anciens après 12 secondes
    const activeWarning =
      this.stats.lastWarning && (now - this.stats.lastWarningAt < 12000)
        ? this.stats.lastWarning
        : null;

    return {
      listening: this.stats.listening,
      port: this.stats.port,
      plcPolling: this.isPlcActivelyPolling(),
      activeConnections: this.clients.size,
      lastClientAddress: this.stats.lastClientAddress,
      msSinceLastPoll: this.stats.lastPollAt ? now - this.stats.lastPollAt : null,
      totalRequests: this.stats.totalRequests,
      fcCounts: { ...this.stats.fcCounts },
      warning: activeWarning
    };
  }

  _recordWarning(msg) {
    this.stats.lastWarning = msg;
    this.stats.lastWarningAt = Date.now();
  }

  _handleConnection(socket) {
    socket.setNoDelay(true);
    this.clients.add(socket);
    this.stats.activeConnections = this.clients.size;
    this.stats.lastClientAddress = `${socket.remoteAddress}:${socket.remotePort}`;
    this.emit('clientConnected', this.stats.lastClientAddress);

    let rxBuffer = Buffer.alloc(0);

    socket.on('data', (chunk) => {
      rxBuffer = Buffer.concat([rxBuffer, chunk]);

      // Découpage des trames MBAP (7 octets d'en-tête : TxId[2], ProtoId[2], Length[2], UnitId[1])
      while (rxBuffer.length >= 7) {
        const protocolId = rxBuffer.readUInt16BE(2);
        const lengthField = rxBuffer.readUInt16BE(4);

        // Sécurité protocole : Protocol ID Modbus TCP vaut toujours 0 et longueur raisonnable
        if (protocolId !== 0 || lengthField < 2 || lengthField > 260) {
          this._recordWarning('Trame non-Modbus reçue et ignorée sur le port 5020.');
          rxBuffer = Buffer.alloc(0);
          socket.destroy();
          return;
        }

        const fullFrameLength = 6 + lengthField;
        if (rxBuffer.length < fullFrameLength) {
          break; // Attendre la suite du segment TCP
        }

        const frame = rxBuffer.subarray(0, fullFrameLength);
        rxBuffer = rxBuffer.subarray(fullFrameLength);

        const response = this._processFrame(frame);
        if (response && !socket.destroyed) {
          socket.write(response);
        }
      }
    });

    socket.on('error', () => {
      // Ignorer les resets TCP brusques lors de l'arrêt du conteneur PLC
    });

    socket.on('close', () => {
      this.clients.delete(socket);
      this.stats.activeConnections = this.clients.size;
      this.emit('clientDisconnected');
    });
  }

  _processFrame(frame) {
    const txId = frame.readUInt16BE(0);
    const unitId = frame.readUInt8(6);
    const fc = frame.readUInt8(7);
    const pduData = frame.subarray(8);

    this.stats.lastPollAt = Date.now();
    this.stats.totalRequests += 1;
    const fcKey = `FC${String(fc).padStart(2, '0')}`;
    this.stats.fcCounts[fcKey] = (this.stats.fcCounts[fcKey] || 0) + 1;

    switch (fc) {
      case 0x01: // Read Coils
        return this._readBits(txId, unitId, fc, pduData, this.coils, 'Coils');

      case 0x02: // Read Discrete Inputs (%IX)
        return this._readBits(txId, unitId, fc, pduData, this.discreteInputs, 'Discrete Inputs');

      case 0x03: // Read Holding Registers (%QW)
        return this._readWords(txId, unitId, fc, pduData, this.holdingRegisters, 'Holding Registers');

      case 0x04: // Read Input Registers (%IW)
        return this._readWords(txId, unitId, fc, pduData, this.inputRegisters, 'Input Registers');

      case 0x05: // Write Single Coil
        return this._writeSingleCoil(txId, unitId, fc, pduData);

      case 0x06: // Write Single Register
        return this._writeSingleRegister(txId, unitId, fc, pduData);

      case 0x0f: // Write Multiple Coils (FC15)
        return this._writeMultipleCoils(txId, unitId, fc, pduData);

      case 0x10: // Write Multiple Registers (FC16)
        return this._writeMultipleRegisters(txId, unitId, fc, pduData);

      default:
        this._recordWarning(`Code fonction Modbus non supporté reçu : ${fcKey}.`);
        return this._buildException(txId, unitId, fc, 0x01); // Illegal Function
    }
  }

  _readBits(txId, unitId, fc, data, sourceBits, label) {
    if (data.length < 4) {
      return this._buildException(txId, unitId, fc, 0x03);
    }
    const startAddr = data.readUInt16BE(0);
    const quantity = data.readUInt16BE(2);

    if (quantity < 1 || quantity > 2000) {
      return this._buildException(txId, unitId, fc, 0x03);
    }
    if (startAddr + quantity > sourceBits.length) {
      this._recordWarning(
        `OpenPLC demande ${label} à l'offset ${startAddr} (longueur ${quantity}) hors plage [0..${sourceBits.length - 1}]. Vérifiez Offset = 0 dans votre I/O Group !`
      );
      return this._buildException(txId, unitId, fc, 0x02); // Illegal Data Address
    }

    const byteCount = Math.ceil(quantity / 8);
    const pdu = Buffer.alloc(2 + byteCount, 0);
    pdu.writeUInt8(fc, 0);
    pdu.writeUInt8(byteCount, 1);

    for (let i = 0; i < quantity; i++) {
      if (sourceBits[startAddr + i]) {
        const byteIdx = Math.floor(i / 8);
        const bitIdx = i % 8;
        pdu[2 + byteIdx] |= (1 << bitIdx);
      }
    }

    return this._wrapMbap(txId, unitId, pdu);
  }

  _readWords(txId, unitId, fc, data, sourceWords, label) {
    if (data.length < 4) {
      return this._buildException(txId, unitId, fc, 0x03);
    }
    const startAddr = data.readUInt16BE(0);
    const quantity = data.readUInt16BE(2);

    if (quantity < 1 || quantity > 125) {
      return this._buildException(txId, unitId, fc, 0x03);
    }
    if (startAddr + quantity > sourceWords.length) {
      this._recordWarning(
        `OpenPLC demande ${label} à l'offset ${startAddr} (longueur ${quantity}) hors plage [0..${sourceWords.length - 1}].`
      );
      return this._buildException(txId, unitId, fc, 0x02);
    }

    const byteCount = quantity * 2;
    const pdu = Buffer.alloc(2 + byteCount);
    pdu.writeUInt8(fc, 0);
    pdu.writeUInt8(byteCount, 1);

    for (let i = 0; i < quantity; i++) {
      pdu.writeUInt16BE(sourceWords[startAddr + i], 2 + i * 2);
    }

    return this._wrapMbap(txId, unitId, pdu);
  }

  _writeSingleCoil(txId, unitId, fc, data) {
    if (data.length < 4) {
      return this._buildException(txId, unitId, fc, 0x03);
    }
    const addr = data.readUInt16BE(0);
    const rawVal = data.readUInt16BE(2);

    if (rawVal !== 0x0000 && rawVal !== 0xff00) {
      return this._buildException(txId, unitId, fc, 0x03);
    }
    if (addr >= this.coils.length) {
      this._recordWarning(
        `OpenPLC écrit une bobine (FC05) à l'offset ${addr} hors plage [0..${this.coils.length - 1}].`
      );
      return this._buildException(txId, unitId, fc, 0x02);
    }

    this.coils[addr] = rawVal === 0xff00;
    this.emit('outputsChanged', {
      coils: [...this.coils],
      holdingRegisters: Array.from(this.holdingRegisters)
    });

    const pdu = Buffer.alloc(5);
    pdu.writeUInt8(fc, 0);
    data.copy(pdu, 1, 0, 4);
    return this._wrapMbap(txId, unitId, pdu);
  }

  _writeSingleRegister(txId, unitId, fc, data) {
    if (data.length < 4) {
      return this._buildException(txId, unitId, fc, 0x03);
    }
    const addr = data.readUInt16BE(0);
    const val = data.readUInt16BE(2);

    if (addr >= this.holdingRegisters.length) {
      this._recordWarning(
        `OpenPLC écrit un registre (FC06) à l'offset ${addr} hors plage [0..${this.holdingRegisters.length - 1}].`
      );
      return this._buildException(txId, unitId, fc, 0x02);
    }

    this.holdingRegisters[addr] = val;
    this.emit('outputsChanged', {
      coils: [...this.coils],
      holdingRegisters: Array.from(this.holdingRegisters)
    });

    const pdu = Buffer.alloc(5);
    pdu.writeUInt8(fc, 0);
    data.copy(pdu, 1, 0, 4);
    return this._wrapMbap(txId, unitId, pdu);
  }

  _writeMultipleCoils(txId, unitId, fc, data) {
    if (data.length < 5) {
      return this._buildException(txId, unitId, fc, 0x03);
    }
    const startAddr = data.readUInt16BE(0);
    const quantity = data.readUInt16BE(2);
    const byteCount = data.readUInt8(4);

    if (quantity < 1 || quantity > 1968 || byteCount !== Math.ceil(quantity / 8) || data.length < 5 + byteCount) {
      return this._buildException(txId, unitId, fc, 0x03);
    }
    if (startAddr + quantity > this.coils.length) {
      this._recordWarning(
        `OpenPLC écrit des bobines (FC15) à l'offset ${startAddr} (longueur ${quantity}) hors plage [0..${this.coils.length - 1}]. Vérifiez Offset = 0 !`
      );
      return this._buildException(txId, unitId, fc, 0x02);
    }

    for (let i = 0; i < quantity; i++) {
      const byteIdx = Math.floor(i / 8);
      const bitIdx = i % 8;
      const bitVal = (data[5 + byteIdx] & (1 << bitIdx)) !== 0;
      this.coils[startAddr + i] = bitVal;
    }

    this.emit('outputsChanged', {
      coils: [...this.coils],
      holdingRegisters: Array.from(this.holdingRegisters)
    });

    const pdu = Buffer.alloc(5);
    pdu.writeUInt8(fc, 0);
    pdu.writeUInt16BE(startAddr, 1);
    pdu.writeUInt16BE(quantity, 3);
    return this._wrapMbap(txId, unitId, pdu);
  }

  _writeMultipleRegisters(txId, unitId, fc, data) {
    if (data.length < 5) {
      return this._buildException(txId, unitId, fc, 0x03);
    }
    const startAddr = data.readUInt16BE(0);
    const quantity = data.readUInt16BE(2);
    const byteCount = data.readUInt8(4);

    if (quantity < 1 || quantity > 123 || byteCount !== quantity * 2 || data.length < 5 + byteCount) {
      return this._buildException(txId, unitId, fc, 0x03);
    }
    if (startAddr + quantity > this.holdingRegisters.length) {
      this._recordWarning(
        `OpenPLC écrit des registres (FC16) à l'offset ${startAddr} (longueur ${quantity}) hors plage [0..${this.holdingRegisters.length - 1}]. Vérifiez Offset = 0 !`
      );
      return this._buildException(txId, unitId, fc, 0x02);
    }

    for (let i = 0; i < quantity; i++) {
      this.holdingRegisters[startAddr + i] = data.readUInt16BE(5 + i * 2);
    }

    this.emit('outputsChanged', {
      coils: [...this.coils],
      holdingRegisters: Array.from(this.holdingRegisters)
    });

    const pdu = Buffer.alloc(5);
    pdu.writeUInt8(fc, 0);
    pdu.writeUInt16BE(startAddr, 1);
    pdu.writeUInt16BE(quantity, 3);
    return this._wrapMbap(txId, unitId, pdu);
  }

  _buildException(txId, unitId, fc, exceptionCode) {
    const pdu = Buffer.from([fc | 0x80, exceptionCode]);
    return this._wrapMbap(txId, unitId, pdu);
  }

  _wrapMbap(txId, unitId, pdu) {
    const mbap = Buffer.alloc(7 + pdu.length);
    mbap.writeUInt16BE(txId, 0);
    mbap.writeUInt16BE(0x0000, 2); // Protocol ID = 0
    mbap.writeUInt16BE(1 + pdu.length, 4); // UnitId (1) + PDU
    mbap.writeUInt8(unitId, 6);
    pdu.copy(mbap, 7);
    return mbap;
  }
}

module.exports = { ModbusTcpSlave };
