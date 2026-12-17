'use strict';

const assert = require('node:assert/strict');
const net = require('node:net');
const WebSocket = require('ws');
const { createFactoryApp } = require('../src/server');

/**
 * Petit client Modbus TCP minimaliste utilisé uniquement par ce test automatisé
 * pour simuler les requêtes FC02 / FC15 / FC16 envoyées par OpenPLC Runtime v4.
 */
class TestModbusMaster {
  constructor(port) {
    this.port = port;
    this.socket = null;
    this.txId = 1;
    this.pending = new Map();
    this.rxBuf = Buffer.alloc(0);
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.socket = net.createConnection({ host: '127.0.0.1', port: this.port }, resolve);
      this.socket.once('error', reject);
      this.socket.on('data', (chunk) => {
        this.rxBuf = Buffer.concat([this.rxBuf, chunk]);
        while (this.rxBuf.length >= 7) {
          const len = this.rxBuf.readUInt16BE(4);
          if (this.rxBuf.length < 6 + len) break;
          const frame = this.rxBuf.subarray(0, 6 + len);
          this.rxBuf = this.rxBuf.subarray(6 + len);
          const id = frame.readUInt16BE(0);
          const cb = this.pending.get(id);
          if (cb) {
            this.pending.delete(id);
            cb(frame);
          }
        }
      });
    });
  }

  request(pdu) {
    return new Promise((resolve) => {
      const id = this.txId++;
      const frame = Buffer.alloc(7 + pdu.length);
      frame.writeUInt16BE(id, 0);
      frame.writeUInt16BE(0, 2);
      frame.writeUInt16BE(1 + pdu.length, 4);
      frame.writeUInt8(1, 6);
      pdu.copy(frame, 7);
      this.pending.set(id, resolve);
      this.socket.write(frame);
    });
  }

  async readDiscreteInputs(offset, count) {
    const pdu = Buffer.alloc(5);
    pdu.writeUInt8(0x02, 0);
    pdu.writeUInt16BE(offset, 1);
    pdu.writeUInt16BE(count, 3);
    const resp = await this.request(pdu);
    assert.equal(resp[7], 0x02, 'Réponse FC02 attendue');
    const bits = [];
    for (let i = 0; i < count; i++) {
      const bIdx = Math.floor(i / 8);
      const bitIdx = i % 8;
      bits.push((resp[9 + bIdx] & (1 << bitIdx)) !== 0);
    }
    return bits;
  }

  async writeMultipleCoils(offset, boolValues) {
    const count = boolValues.length;
    const byteCount = Math.ceil(count / 8);
    const pdu = Buffer.alloc(6 + byteCount, 0);
    pdu.writeUInt8(0x0f, 0);
    pdu.writeUInt16BE(offset, 1);
    pdu.writeUInt16BE(count, 3);
    pdu.writeUInt8(byteCount, 5);
    boolValues.forEach((v, i) => {
      if (v) {
        pdu[6 + Math.floor(i / 8)] |= (1 << (i % 8));
      }
    });
    const resp = await this.request(pdu);
    assert.equal(resp[7], 0x0f, 'Réponse FC15 attendue');
  }

  async writeMultipleRegisters(offset, wordValues) {
    const count = wordValues.length;
    const pdu = Buffer.alloc(6 + count * 2);
    pdu.writeUInt8(0x10, 0);
    pdu.writeUInt16BE(offset, 1);
    pdu.writeUInt16BE(count, 3);
    pdu.writeUInt8(count * 2, 5);
    wordValues.forEach((w, i) => pdu.writeUInt16BE(w, 6 + i * 2));
    const resp = await this.request(pdu);
    assert.equal(resp[7], 0x10, 'Réponse FC16 attendue');
  }

  close() {
    if (this.socket) this.socket.destroy();
  }
}

async function runTests() {
  const instance = createFactoryApp({ httpPort: 0, modbusPort: 0 });
  const { httpPort, modbusPort } = await instance.start();
  const { simulation, modbusSlave } = instance;

  // Désactiver le générateur aléatoire automatique pendant le scénario déterministe
  simulation.updateSpawnerConfig({ autoEnabled: false });

  const master = new TestModbusMaster(modbusPort);
  await master.connect();

  try {
    // 1. Vérification HTTP
    const htmlRes = await fetch(`http://127.0.0.1:${httpPort}/`);
    assert.equal(htmlRes.status, 200, 'Page index.html accessible');

    // 2. Vérification WebSocket + lecture FC02 des entrées (%IX0.0 .. %IX1.1)
    const ws = new WebSocket(`ws://127.0.0.1:${httpPort}`);
    await new Promise((res) => ws.once('open', res));

    let di = await master.readDiscreteInputs(0, 10);
    assert.equal(di[3], true, 'ESTOP_OK (%IX0.3) doit être à 1 par défaut (sécurité positive)');
    assert.equal(di[0], false, 'BTN_START (%IX0.0) au repos = 0');

    // Appui bouton START via WebSocket
    ws.send(JSON.stringify({ action: 'BUTTON', button: 'START', pressed: true }));
    await new Promise((r) => setTimeout(r, 40));
    di = await master.readDiscreteInputs(0, 10);
    assert.equal(di[0], true, 'BTN_START (%IX0.0) doit passer à 1 sur appui');
    ws.send(JSON.stringify({ action: 'BUTTON', button: 'START', pressed: false }));

    // 3. Test complet convoyage d'une boîte CONFORME via FC15 (%QX0.0 MOTOR_CONV = 1)
    simulation.spawnBox(false);
    await master.writeMultipleCoils(0, [true, false, true, false, false]);

    let sawEntry = false;
    let sawInspect = false;
    let sawExit = false;

    for (let step = 0; step < 220; step++) {
      simulation.step(0.05);
      modbusSlave.setDiscreteInputs(simulation.discreteInputs);
      const inputs = await master.readDiscreteInputs(0, 10);
      if (inputs[4]) sawEntry = true;
      if (inputs[5]) {
        sawInspect = true;
        assert.equal(inputs[6], false, 'SENS_DEFECT (%IX0.6) doit rester à 0 pour une boîte conforme');
      }
      if (inputs[7]) sawExit = true;
      if (simulation.physicalStats.goodExited === 1) break;
    }

    assert.equal(sawEntry, true, 'La boîte conforme doit couper SENS_ENTRY (%IX0.4)');
    assert.equal(sawInspect, true, 'La boîte conforme doit couper SENS_INSPECT (%IX0.5)');
    assert.equal(sawExit, true, 'La boîte conforme doit couper SENS_EXIT (%IX0.7)');
    assert.equal(simulation.physicalStats.goodExited, 1, 'La boîte conforme doit arriver dans le bac de sortie');

    // 4. Test complet TRI & ÉJECTION d'une boîte DÉFECTUEUSE
    simulation.spawnBox(true);
    let defectDetectedAtStation = false;

    for (let step = 0; step < 150; step++) {
      simulation.step(0.05);
      modbusSlave.setDiscreteInputs(simulation.discreteInputs);
      const inputs = await master.readDiscreteInputs(0, 10);
      if (inputs[5] && inputs[6]) {
        defectDetectedAtStation = true;
        break;
      }
    }
    assert.equal(defectDetectedAtStation, true, 'La boîte défectueuse doit activer %IX0.5 ET %IX0.6 au poste de tri');

    // Le maître Modbus coupe le moteur (%QX0.0=0) et commande le vérin (%QX0.1=1)
    await master.writeMultipleCoils(0, [false, true, false, true, false]);

    let reachedFullExtension = false;
    for (let step = 0; step < 40; step++) {
      simulation.step(0.05);
      modbusSlave.setDiscreteInputs(simulation.discreteInputs);
      const inputs = await master.readDiscreteInputs(0, 10);
      if (inputs[8]) reachedFullExtension = true;
    }
    assert.equal(reachedFullExtension, true, 'Le vérin doit activer sa fin de course PUSHER_EXTENDED (%IX1.0)');
    assert.equal(simulation.physicalStats.defectsRejected, 1, 'La boîte défectueuse doit tomber dans le bac de rejet');

    // Rétraction du vérin
    await master.writeMultipleCoils(0, [false, false, false, false, false]);
    for (let step = 0; step < 20; step++) simulation.step(0.05);
    assert.equal(simulation.pusher.stroke, 0, 'Le vérin doit rentrer par ressort quand %QX0.1 repasse à 0');

    // 5. Test des registres compteurs FC16 (%QW0 = 1, %QW1 = 1)
    await master.writeMultipleRegisters(0, [1, 1]);
    const snap = simulation.getSnapshot(modbusSlave.getTelemetry());
    assert.deepEqual(snap.io.registers, [1, 1], 'Les registres %QW0 et %QW1 doivent refléter les valeurs FC16');

    // 6. Test du Mode Test Manuel (WebSocket SET_MODE + MANUAL_COIL %QX0.0)
    ws.send(JSON.stringify({ action: 'SET_MODE', mode: 'MANUAL' }));
    ws.send(JSON.stringify({ action: 'MANUAL_COIL', index: 0, value: true }));
    await new Promise((r) => setTimeout(r, 40));
    const manualSnap = simulation.getSnapshot(modbusSlave.getTelemetry());
    assert.equal(manualSnap.controlMode, 'MANUAL', 'Le mode doit passer en MANUAL');
    assert.equal(manualSnap.io.coils[0], true, '%QX0.0 MOTOR_CONV doit passer à 1 en test manuel');
    assert.equal(manualSnap.beltMoving, true, 'Le tapis doit tourner quand %QX0.0 est forcé en test manuel');
    ws.send(JSON.stringify({ action: 'SET_MODE', mode: 'PLC' }));
    await new Promise((r) => setTimeout(r, 40));

    // 7. Test des pannes (Surchauffe thermique %IX1.1, Grippage persistant vérin + boîte devant capteurs, Capteur forcé)
    simulation.spawnBox(true, simulation.getSnapshot().geometry.SENS_INSPECT_X);
    simulation.setFault({ thermalFault: true, pusherJammed: true, sensorFaultTarget: 'SENS_ENTRY', sensorFaultMode: 'STUCK_1' });
    await master.writeMultipleCoils(0, [false, true, false, false, true]);
    for (let step = 0; step < 35; step++) simulation.step(0.05); // 1.75 s (> 1500 ms)
    modbusSlave.setDiscreteInputs(simulation.discreteInputs);

    const faultInputs = await master.readDiscreteInputs(0, 10);
    assert.equal(faultInputs[9], true, 'Surchauffe moteur doit activer %IX1.1');
    assert.equal(faultInputs[8], false, 'Vérin bloqué ne doit jamais atteindre %IX1.0');
    assert.equal(faultInputs[5], true, 'La boîte devant le vérin bloqué doit rester détectée par SENS_INSPECT (%IX0.5)');
    assert.equal(faultInputs[6], true, 'La boîte devant le vérin bloqué doit rester détectée par SENS_DEFECT (%IX0.6)');
    assert.equal(faultInputs[4], true, 'Capteur SENS_ENTRY forcé STUCK_1 doit valoir 1 même sans boîte');

    // Même si le PLC coupe ACT_PUSHER (%QX0.1 = 0), la tige grippée doit rester physiquement bloquée à mi-course
    await master.writeMultipleCoils(0, [false, false, false, false, true]);
    for (let step = 0; step < 20; step++) simulation.step(0.05);
    assert.equal(simulation.pusher.stroke, 0.36, 'Le vérin grippé doit rester bloqué à mi-course même quand %QX0.1 = 0');
    assert.equal(simulation.pusher.stalled, true, 'L’état visuel stalled doit rester actif tant que la panne n’est pas réparée');

    // Réparation de la panne vérin : le ressort ramène immédiatement la tige à 0
    simulation.setFault({ pusherJammed: false });
    for (let step = 0; step < 20; step++) simulation.step(0.05);
    assert.equal(simulation.pusher.stroke, 0, 'Une fois débloqué, le ressort doit ramener le vérin au repos (0)');

    ws.close();
    console.log('✅ TOUS LES TESTS PHYSIQUES, WEBSOCKET ET MODBUS TCP (FC02 / FC15 / FC16) ONT RÉUSSI !');
  } finally {
    master.close();
    await instance.stop();
  }
}

runTests().catch((err) => {
  console.error('❌ ÉCHEC DES TESTS :', err);
  process.exit(1);
});
