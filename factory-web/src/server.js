'use strict';

const http = require('node:http');
const path = require('node:path');
const express = require('express');
const { WebSocketServer } = require('ws');
const { FactorySimulation } = require('./simulation');
const { ModbusTcpSlave } = require('./modbus-slave');

const HTTP_PORT = Number(process.env.PORT || 3000);
const MODBUS_PORT = Number(process.env.MODBUS_PORT || 5020);
const TICK_MS = 50; // 20 Hz (cycle de 50 ms)

function createFactoryApp(options = {}) {
  const httpPort = options.httpPort ?? HTTP_PORT;
  const modbusPort = options.modbusPort ?? MODBUS_PORT;

  const app = express();
  app.use(express.json());
  app.use(express.static(path.join(__dirname, '..', 'public')));

  const simulation = new FactorySimulation();
  const modbusSlave = new ModbusTcpSlave({ port: modbusPort });

  // Synchronisation Sorties Modbus OpenPLC -> Simulation
  modbusSlave.on('outputsChanged', ({ coils, holdingRegisters }) => {
    simulation.updateFromModbus(coils, holdingRegisters);
  });

  modbusSlave.on('clientConnected', (addr) => {
    simulation._logEvent('SUCCESS', `Maître Modbus connecté depuis ${addr} (OpenPLC Runtime).`);
  });

  modbusSlave.on('clientDisconnected', () => {
    // Sécurité industrielle (Fail-Safe) : si l'automate se déconnecte, on coupe les actionneurs pilotés par PLC
    modbusSlave.resetOutputs();
    simulation._logEvent('WARN', 'Connexion Modbus OpenPLC fermée — sorties automate remises à 0 par sécurité.');
  });

  // API REST de diagnostic de l'état de l'usine
  app.get('/api/status', (_req, res) => {
    res.json(simulation.getSnapshot(modbusSlave.getTelemetry()));
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer });

  function broadcastSnapshot() {
    if (wss.clients.size === 0) return;
    const payload = JSON.stringify({
      type: 'STATE',
      data: simulation.getSnapshot(modbusSlave.getTelemetry())
    });
    for (const client of wss.clients) {
      if (client.readyState === 1) {
        client.send(payload);
      }
    }
  }

  wss.on('connection', (ws) => {
    ws.send(
      JSON.stringify({
        type: 'STATE',
        data: simulation.getSnapshot(modbusSlave.getTelemetry())
      })
    );

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        handleClientCommand(simulation, msg);
        // Pousser immédiatement les nouvelles entrées vers le tampon Modbus et les clients WebSocket
        simulation._computeSensorsAndInputs(Date.now());
        modbusSlave.setDiscreteInputs(simulation.discreteInputs);
        broadcastSnapshot();
      } catch (_err) {
        // Ignorer message JSON malformé
      }
    });
  });

  let tickTimer = null;
  let wasPolling = false;

  async function start() {
    simulation._computeSensorsAndInputs(Date.now());
    modbusSlave.setDiscreteInputs(simulation.discreteInputs);
    const boundModbusPort = await modbusSlave.start();

    await new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(httpPort, () => resolve());
    });

    const boundHttpPort = httpServer.address().port;

    tickTimer = setInterval(() => {
      const isPolling = modbusSlave.isPlcActivelyPolling();
      // Si OpenPLC arrête son polling (ex: bouton Stop dans OpenPLC Editor) pendant plus de 2 s, fail-safe des sorties
      if (wasPolling && !isPolling && modbusSlave.clients.size === 0) {
        modbusSlave.resetOutputs();
      }
      wasPolling = isPolling;

      simulation.step(TICK_MS / 1000);
      modbusSlave.setDiscreteInputs(simulation.discreteInputs);
      broadcastSnapshot();
    }, TICK_MS);

    return { httpPort: boundHttpPort, modbusPort: boundModbusPort };
  }

  async function stop() {
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    for (const client of wss.clients) {
      client.terminate();
    }
    await modbusSlave.stop();
    await new Promise((resolve) => httpServer.close(() => resolve()));
  }

  return { app, httpServer, simulation, modbusSlave, start, stop };
}

function handleClientCommand(simulation, msg) {
  switch (msg.action) {
    case 'SET_MODE':
      simulation.setControlMode(msg.mode);
      break;
    case 'MANUAL_COIL':
      simulation.setManualCoil(Number(msg.index), Boolean(msg.value));
      break;
    case 'BUTTON':
      simulation.pressButton(msg.button, Boolean(msg.pressed));
      break;
    case 'TOGGLE_ESTOP':
      simulation.toggleEstop();
      break;
    case 'SPAWN_BOX':
      simulation.spawnBox(Boolean(msg.isDefect));
      break;
    case 'UPDATE_SPAWNER':
      simulation.updateSpawnerConfig(msg.config || {});
      break;
    case 'SET_FAULT':
      simulation.setFault(msg.fault || {});
      break;
    case 'CLEAR_FAULTS':
      simulation.clearAllFaults();
      break;
    case 'RESET_FACTORY':
      simulation.resetFactory();
      break;
    default:
      break;
  }
}

if (require.main === module) {
  const instance = createFactoryApp();
  instance
    .start()
    .then(({ httpPort, modbusPort }) => {
      console.log('============================================================');
      console.log(`  MINI-USINE VIRTUELLE EN LIGNE : http://localhost:${httpPort}`);
      console.log(`  ESCLAVE MODBUS TCP (MODE A)   : port ${modbusPort} (0.0.0.0:${modbusPort})`);
      console.log(`  Pour OpenPLC v4 sous Docker   : host.docker.internal:${modbusPort}`);
      console.log('============================================================');
    })
    .catch((err) => {
      console.error('Erreur au démarrage du serveur de la mini-usine :', err.message);
      process.exit(1);
    });
}

module.exports = { createFactoryApp };
