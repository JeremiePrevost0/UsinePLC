'use strict';

/**
 * Moteur Physique 2D & Gestionnaire de Pannes de la Mini-Usine Virtuelle.
 * Coordonnées monde normalisées : 1000 x 420 unités.
 * Fréquence de simulation : 50 ms (20 Hz), alignée sur un cycle automate typique.
 */

const GEOMETRY = {
  WORLD_W: 1000,
  WORLD_H: 420,
  BELT_START_X: 60,
  BELT_END_X: 905,
  BELT_Y: 175,
  BELT_HALF_H: 44,
  SPAWN_X: 105,
  BOX_W: 56,
  BOX_H: 50,
  SENS_ENTRY_X: 225,
  SENS_INSPECT_X: 520,
  SENS_EXIT_X: 820,
  PUSHER_X: 520,
  PUSHER_W: 74,
  PUSHER_REST_Y: 124,
  PUSHER_TRAVEL: 136,
  BELT_SPEED: 125 // unités par seconde
};

const IO_METADATA = {
  inputs: [
    { offset: 0, iec: '%IX0.0', name: 'BTN_START', label: 'Bouton Marche (NO)' },
    { offset: 1, iec: '%IX0.1', name: 'BTN_STOP', label: 'Bouton Arrêt' },
    { offset: 2, iec: '%IX0.2', name: 'BTN_RESET', label: 'Bouton Réarmement (Reset)' },
    { offset: 3, iec: '%IX0.3', name: 'ESTOP_OK', label: 'Arrêt Urgence OK (1=Armé, 0=Urgence)' },
    { offset: 4, iec: '%IX0.4', name: 'SENS_ENTRY', label: 'Capteur Photoélectrique Entrée' },
    { offset: 5, iec: '%IX0.5', name: 'SENS_INSPECT', label: 'Capteur Présence Poste de Tri' },
    { offset: 6, iec: '%IX0.6', name: 'SENS_DEFECT', label: 'Capteur Détection Boîte Défectueuse' },
    { offset: 7, iec: '%IX0.7', name: 'SENS_EXIT', label: 'Capteur Photoélectrique Sortie' },
    { offset: 8, iec: '%IX1.0', name: 'PUSHER_EXTENDED', label: 'Fin de Course Vérin Sorti' },
    { offset: 9, iec: '%IX1.1', name: 'MOTOR_THERMAL_FAULT', label: 'Défaut Surchauffe Moteur' }
  ],
  outputs: [
    { offset: 0, iec: '%QX0.0', name: 'MOTOR_CONV', label: 'Moteur Convoyeur Principal' },
    { offset: 1, iec: '%QX0.1', name: 'ACT_PUSHER', label: 'Électrovanne Vérin Pousseur' },
    { offset: 2, iec: '%QX0.2', name: 'LIGHT_GREEN', label: 'Colonne Lumineuse — Vert' },
    { offset: 3, iec: '%QX0.3', name: 'LIGHT_YELLOW', label: 'Colonne Lumineuse — Orange' },
    { offset: 4, iec: '%QX0.4', name: 'LIGHT_RED', label: 'Colonne Lumineuse — Rouge' }
  ],
  registers: [
    { offset: 0, iec: '%QW0', name: 'CNT_GOOD', label: 'Compteur PLC — Boîtes Conformes' },
    { offset: 1, iec: '%QW1', name: 'CNT_REJECT', label: 'Compteur PLC — Boîtes Éjectées' }
  ]
};

class FactorySimulation {
  constructor() {
    this.controlMode = 'PLC'; // 'PLC' ou 'MANUAL'
    this.nextBoxId = 101;
    this.beltScrollOffset = 0;

    // Boutons du pupitre opérateur
    this.buttons = {
      startHeld: false,
      startPulseUntil: 0,
      stopHeld: false,
      stopPulseUntil: 0,
      resetHeld: false,
      resetPulseUntil: 0,
      estopOk: true // Sécurité positive : true = 1 (normal), false = 0 (coup-de-poing enfoncé)
    };

    // Générateur automatique de colis
    this.spawner = {
      autoEnabled: true,
      defectRatePercent: 35,
      intervalMs: 3200,
      lastSpawnAt: 0
    };

    // Pannes et anomalies injectables
    this.faults = {
      conveyorJam: false,       // Colis coincé mécaniquement sur le tapis
      thermalFault: false,      // Relais thermique moteur déclenché
      pusherJammed: false,      // Vérin bloqué à mi-course
      sensorFaultTarget: 'NONE', // 'NONE' | 'SENS_ENTRY' | 'SENS_INSPECT' | 'SENS_DEFECT' | 'SENS_EXIT' | 'PUSHER_EXTENDED'
      sensorFaultMode: 'STUCK_1' // 'STUCK_1' (encrassé) | 'STUCK_0' (câble coupé)
    };

    // Actionneurs (pilotés soit par OpenPLC en Mode PLC, soit par l'UI en Mode MANUAL)
    this.plcOutputs = {
      coils: [false, false, false, false, false],
      registers: [0, 0]
    };
    this.manualOutputs = {
      coils: [false, false, false, false, false]
    };

    // État physique interne
    this.pusher = {
      stroke: 0, // 0.0 (rentré) -> 1.0 (complètement sorti)
      stalled: false,
      mechanicallyLocked: false // Grippé physiquement à mi-course tant que la panne n'est pas réparée
    };

    this.boxes = [];
    this.recentBins = {
      good: [],
      reject: []
    };

    // Compteurs physiques réels (vérité terrain de l'usine, à comparer aux compteurs %QW du PLC)
    this.physicalStats = {
      goodExited: 0,
      defectsRejected: 0,
      defectsMissed: 0, // Boîtes défectueuses tombées par erreur dans le bac conforme !
      goodWronglyRejected: 0 // Boîtes conformes éjectées par erreur !
    };

    // Entrées calculées (10 bits envoyés à %IX0.0 .. %IX1.1)
    this.discreteInputs = new Array(10).fill(false);
    this.rawSensors = {
      sensEntry: false,
      sensInspect: false,
      sensDefect: false,
      sensExit: false,
      pusherExtended: false
    };

    this.eventsLog = [];
    this._computeSensorsAndInputs(Date.now());
    this._logEvent('INFO', 'Mini-usine initialisée. En attente de connexion OpenPLC sur le port 5020.');
  }

  _logEvent(level, message) {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      time: new Date().toLocaleTimeString('fr-FR', { hour12: false }),
      level,
      message
    };
    this.eventsLog.unshift(entry);
    if (this.eventsLog.length > 25) {
      this.eventsLog.length = 25;
    }
  }

  setControlMode(mode) {
    if (mode !== 'PLC' && mode !== 'MANUAL') return;
    this.controlMode = mode;
    if (mode === 'PLC') {
      this.manualOutputs.coils.fill(false);
      this._logEvent('INFO', 'Passage en Mode Piloté par OpenPLC (Modbus TCP Mode A).');
    } else {
      this._logEvent('WARN', 'Passage en Mode Test Manuel (les sorties OpenPLC sont ignorées).');
    }
  }

  setManualCoil(index, value) {
    if (this.controlMode !== 'MANUAL') return;
    if (index >= 0 && index < this.manualOutputs.coils.length) {
      this.manualOutputs.coils[index] = Boolean(value);
    }
  }

  updateFromModbus(coils, holdingRegisters) {
    for (let i = 0; i < 5; i++) {
      this.plcOutputs.coils[i] = Boolean(coils[i]);
    }
    this.plcOutputs.registers[0] = holdingRegisters[0] || 0;
    this.plcOutputs.registers[1] = holdingRegisters[1] || 0;
  }

  pressButton(buttonName, isPressed) {
    const now = Date.now();
    const minPulseMs = 300; // Garantit qu'un clic rapide est vu par plusieurs cycles de scan PLC

    if (buttonName === 'START') {
      this.buttons.startHeld = Boolean(isPressed);
      if (isPressed) this.buttons.startPulseUntil = now + minPulseMs;
    } else if (buttonName === 'STOP') {
      this.buttons.stopHeld = Boolean(isPressed);
      if (isPressed) this.buttons.stopPulseUntil = now + minPulseMs;
    } else if (buttonName === 'RESET') {
      this.buttons.resetHeld = Boolean(isPressed);
      if (isPressed) this.buttons.resetPulseUntil = now + minPulseMs;
    }
  }

  toggleEstop() {
    this.buttons.estopOk = !this.buttons.estopOk;
    if (!this.buttons.estopOk) {
      this._logEvent('ALARM', 'Arrêt d’Urgence enclenché (%IX0.3 ESTOP_OK passe à 0) !');
    } else {
      this._logEvent('INFO', 'Arrêt d’Urgence déverrouillé (%IX0.3 ESTOP_OK revient à 1).');
    }
  }

  spawnBox(isDefect = false, customX = null) {
    const spawnX = customX !== null ? customX : GEOMETRY.SPAWN_X;
    // Vérifier que la zone d'apparition est libre
    const collision = this.boxes.some(
      (b) => b.state === 'ON_BELT' && Math.abs(b.x - spawnX) < GEOMETRY.BOX_W + 10
    );
    if (collision) {
      return { ok: false, reason: 'Zone de chargement occupée par un autre colis.' };
    }

    const box = {
      id: this.nextBoxId++,
      x: spawnX,
      y: GEOMETRY.BELT_Y,
      isDefect: Boolean(isDefect),
      state: 'ON_BELT', // 'ON_BELT' | 'EJECTING'
      jammed: false,
      createdAt: Date.now()
    };
    this.boxes.push(box);
    this.spawner.lastSpawnAt = Date.now();
    return { ok: true, box };
  }

  updateSpawnerConfig(cfg = {}) {
    if (typeof cfg.autoEnabled === 'boolean') {
      this.spawner.autoEnabled = cfg.autoEnabled;
    }
    if (typeof cfg.defectRatePercent === 'number') {
      this.spawner.defectRatePercent = Math.max(0, Math.min(100, Math.round(cfg.defectRatePercent)));
    }
    if (typeof cfg.intervalMs === 'number') {
      this.spawner.intervalMs = Math.max(1500, Math.min(8000, Math.round(cfg.intervalMs)));
    }
  }

  setFault(faultUpdate = {}) {
    if (typeof faultUpdate.conveyorJam === 'boolean') {
      this.faults.conveyorJam = faultUpdate.conveyorJam;
      if (this.faults.conveyorJam) {
        this._activateJamOnBox();
        this._logEvent('FAULT', 'Panne injectée : Bourrage mécanique d’un colis devant capteur !');
      } else {
        for (const b of this.boxes) b.jammed = false;
        this._logEvent('INFO', 'Bourrage mécanique dégagé.');
      }
    }

    if (typeof faultUpdate.thermalFault === 'boolean') {
      this.faults.thermalFault = faultUpdate.thermalFault;
      if (this.faults.thermalFault) {
        this._logEvent('FAULT', 'Panne injectée : Surchauffe moteur (%IX1.1 MOTOR_THERMAL_FAULT = 1) !');
      } else {
        this._logEvent('INFO', 'Relais thermique moteur refroidi (%IX1.1 = 0).');
      }
    }

    if (typeof faultUpdate.pusherJammed === 'boolean') {
      this.faults.pusherJammed = faultUpdate.pusherJammed;
      if (this.faults.pusherJammed) {
        this._logEvent('FAULT', 'Panne injectée : Blocage mécanique du vérin pousseur à mi-course !');
      } else {
        this.pusher.mechanicallyLocked = false;
        this.pusher.stalled = false;
        this._logEvent('INFO', 'Vérin pousseur débloqué (le ressort peut ramener la tige).');
      }
    }

    if (typeof faultUpdate.sensorFaultTarget === 'string') {
      this.faults.sensorFaultTarget = faultUpdate.sensorFaultTarget;
      if (faultUpdate.sensorFaultTarget === 'NONE') {
        this._logEvent('INFO', 'Défaillance capteur désactivée.');
      } else {
        this._logEvent(
          'FAULT',
          `Panne capteur : ${this.faults.sensorFaultTarget} forcé (${this.faults.sensorFaultMode === 'STUCK_1' ? 'Bloqué à 1' : 'Bloqué à 0'}).`
        );
      }
    }

    if (typeof faultUpdate.sensorFaultMode === 'string') {
      this.faults.sensorFaultMode = faultUpdate.sensorFaultMode;
      if (this.faults.sensorFaultTarget !== 'NONE') {
        this._logEvent(
          'FAULT',
          `Mode panne capteur ${this.faults.sensorFaultTarget} -> ${this.faults.sensorFaultMode === 'STUCK_1' ? 'Bloqué à 1' : 'Bloqué à 0'}.`
        );
      }
    }
  }

  clearAllFaults() {
    this.faults.conveyorJam = false;
    this.faults.thermalFault = false;
    this.faults.pusherJammed = false;
    this.faults.sensorFaultTarget = 'NONE';
    this.pusher.mechanicallyLocked = false;
    this.pusher.stalled = false;
    for (const b of this.boxes) b.jammed = false;
    this._logEvent('INFO', 'Toutes les pannes simulées ont été effacées.');
  }

  resetFactory() {
    this.boxes = [];
    this.recentBins.good = [];
    this.recentBins.reject = [];
    this.physicalStats = {
      goodExited: 0,
      defectsRejected: 0,
      defectsMissed: 0,
      goodWronglyRejected: 0
    };
    this.pusher.stroke = 0;
    this.pusher.stalled = false;
    this.pusher.mechanicallyLocked = false;
    this.buttons.estopOk = true;
    this.clearAllFaults();
    this._computeSensorsAndInputs(Date.now());
    this._logEvent('INFO', 'Usine réinitialisée (tapis vidé et compteurs physiques remis à zéro).');
  }

  _activateJamOnBox() {
    const onBelt = this.boxes.filter((b) => b.state === 'ON_BELT');
    if (onBelt.length === 0) {
      // Si le tapis est vide, on place directement un colis coincé sous le capteur de tri
      const res = this.spawnBox(false, GEOMETRY.SENS_INSPECT_X);
      if (res.ok) {
        res.box.jammed = true;
      }
      return;
    }

    // Choisir le colis le plus proche du capteur d'inspection (ou d'entrée)
    let target = onBelt[0];
    let bestDist = Infinity;
    for (const b of onBelt) {
      const dInspect = Math.abs(b.x - GEOMETRY.SENS_INSPECT_X);
      const dEntry = Math.abs(b.x - GEOMETRY.SENS_ENTRY_X);
      const d = Math.min(dInspect, dEntry);
      if (d < bestDist) {
        bestDist = d;
        target = b;
      }
    }

    // Si le colis est tout près d'un faisceau capteur, on le cale dedans pour garantir un bourrage franc
    if (Math.abs(target.x - GEOMETRY.SENS_INSPECT_X) < 55) {
      target.x = GEOMETRY.SENS_INSPECT_X;
    } else if (Math.abs(target.x - GEOMETRY.SENS_ENTRY_X) < 55) {
      target.x = GEOMETRY.SENS_ENTRY_X;
    }
    target.jammed = true;
  }

  getActiveCoils() {
    return this.controlMode === 'PLC' ? this.plcOutputs.coils : this.manualOutputs.coils;
  }

  /**
   * Avance la physique d'un pas de temps dtSeconds (ex: 0.05 s).
   */
  step(dtSeconds) {
    const now = Date.now();
    const coils = this.getActiveCoils();
    const motorCmd = coils[0];
    const pusherCmd = coils[1];

    // Le moteur n'entraîne réellement la bande que s'il est commandé ET que le thermique n'a pas disjoncté
    const beltMoving = motorCmd && !this.faults.thermalFault;

    if (beltMoving) {
      this.beltScrollOffset = (this.beltScrollOffset + GEOMETRY.BELT_SPEED * dtSeconds) % 40;
    }

    // Génération automatique de boîtes lorsque le tapis tourne
    if (
      this.spawner.autoEnabled &&
      beltMoving &&
      now - this.spawner.lastSpawnAt >= this.spawner.intervalMs
    ) {
      const isDefect = Math.random() * 100 < this.spawner.defectRatePercent;
      this.spawnBox(isDefect);
    }

    // Cinématique du vérin pneumatique pousseur (avec grippage mécanique persistant)
    const JAM_STROKE = 0.36;
    if (!this.faults.pusherJammed) {
      this.pusher.mechanicallyLocked = false;
    }

    if (this.pusher.mechanicallyLocked) {
      // Tant que le vérin est grippé mécaniquement, sa tige reste coincée même si l'électrovanne (%QX0.1) retombe à 0
      this.pusher.stalled = true;
    } else if (pusherCmd) {
      const maxStroke = this.faults.pusherJammed ? JAM_STROKE : 1.0;
      this.pusher.stroke = Math.min(maxStroke, this.pusher.stroke + 3.1 * dtSeconds);
      if (this.faults.pusherJammed && this.pusher.stroke >= JAM_STROKE - 0.005) {
        this.pusher.stroke = JAM_STROKE;
        this.pusher.mechanicallyLocked = true;
        this.pusher.stalled = true;
      } else {
        this.pusher.stalled = false;
      }
    } else {
      this.pusher.stalled = false;
      this.pusher.stroke = Math.max(0.0, this.pusher.stroke - 3.4 * dtSeconds);
    }

    const pusherFaceY = GEOMETRY.PUSHER_REST_Y + this.pusher.stroke * GEOMETRY.PUSHER_TRAVEL;
    const pusherLeftX = GEOMETRY.PUSHER_X - GEOMETRY.PUSHER_W / 2;
    const ejectEdgeY = GEOMETRY.BELT_Y + GEOMETRY.BELT_HALF_H + 2; // Bord réel du tapis vers la goulotte (aucune zone morte)

    // Action du vérin sur les boîtes situées devant lui
    for (const box of this.boxes) {
      if (box.state === 'ON_BELT' || box.state === 'EJECTING') {
        const overlapsPusherX = Math.abs(box.x - GEOMETRY.PUSHER_X) <= (GEOMETRY.PUSHER_W / 2 + GEOMETRY.BOX_W / 2 - 10);
        if (overlapsPusherX && this.pusher.stroke > 0.04) {
          const pushedCenterY = pusherFaceY + GEOMETRY.BOX_H / 2;
          if (pushedCenterY > box.y && !box.jammed) {
            box.y = pushedCenterY;
            if (box.y >= ejectEdgeY) {
              box.state = 'EJECTING';
            }
          }
        }
      }
    }

    // Si le bourrage est actif mais qu'aucune boîte n'est encore marquée coincée, coincer la première boîte atteignant un capteur
    if (this.faults.conveyorJam && !this.boxes.some((b) => b.jammed)) {
      for (const box of this.boxes) {
        if (
          box.state === 'ON_BELT' &&
          (Math.abs(box.x - GEOMETRY.SENS_INSPECT_X) <= 12 || Math.abs(box.x - GEOMETRY.SENS_ENTRY_X) <= 12)
        ) {
          box.jammed = true;
          break;
        }
      }
    }

    // Déplacement horizontal des boîtes sur le tapis (triées de droite à gauche pour gérer les collisions entre colis)
    const beltBoxes = this.boxes
      .filter((b) => b.state === 'ON_BELT')
      .sort((a, b) => b.x - a.x);

    for (let i = 0; i < beltBoxes.length; i++) {
      const box = beltBoxes[i];
      if (!beltMoving || box.jammed) continue;

      let nextX = box.x + GEOMETRY.BELT_SPEED * dtSeconds;

      // Obstacle 1 : le flanc gauche de la tige du vérin si le vérin est déjà sorti en travers du tapis
      const armBlockingBelt = this.pusher.stroke > 0.35;
      if (armBlockingBelt && box.x + GEOMETRY.BOX_W / 2 <= pusherLeftX + 4) {
        const maxBeforeArm = pusherLeftX - GEOMETRY.BOX_W / 2 - 2;
        if (nextX > maxBeforeArm) {
          nextX = Math.max(box.x, maxBeforeArm);
        }
      }

      // Obstacle 2 : boîte précédente immobilisée devant sur le tapis
      if (i > 0) {
        const boxAhead = beltBoxes[i - 1];
        const minGap = GEOMETRY.BOX_W + 10;
        if (nextX + minGap > boxAhead.x) {
          nextX = Math.min(nextX, boxAhead.x - minGap);
        }
      }

      box.x = nextX;
      // Guides latéraux du convoyeur : recentrent doucement une boîte qui aurait été décalée mais non éjectée
      if (box.x > GEOMETRY.PUSHER_X + GEOMETRY.PUSHER_W / 2 && box.y > GEOMETRY.BELT_Y) {
        box.y = Math.max(GEOMETRY.BELT_Y, box.y - 90 * dtSeconds);
      }
    }

    // Finalisation des boîtes éjectées ou arrivées en fin de convoyeur
    const remainingBoxes = [];
    for (const box of this.boxes) {
      if (box.state === 'EJECTING') {
        // Franchissement du bord du tapis : la boîte glisse immédiatement dans la goulotte de rejet (aucune zone morte)
        box.y += 175 * dtSeconds;
        if (box.y >= 298) {
          if (box.isDefect) {
            this.physicalStats.defectsRejected += 1;
            this._logEvent('SUCCESS', `Colis #${box.id} (défectueux) correctement éjecté dans le bac de rejet.`);
          } else {
            this.physicalStats.goodWronglyRejected += 1;
            this._logEvent('WARN', `Colis #${box.id} était CONFORME mais a été éjecté au rejet !`);
          }
          this.recentBins.reject.unshift({ id: box.id, isDefect: box.isDefect, at: now });
          if (this.recentBins.reject.length > 5) this.recentBins.reject.length = 5;
          continue; // Retiré de la scène active
        }
      } else if (box.state === 'ON_BELT' && box.x >= GEOMETRY.BELT_END_X + 22) {
        if (box.isDefect) {
          this.physicalStats.defectsMissed += 1;
          this._logEvent('WARN', `Anomalie qualité : le colis défectueux #${box.id} n’a pas été trié et est tombé en sortie conforme !`);
        } else {
          this.physicalStats.goodExited += 1;
        }
        this.recentBins.good.unshift({ id: box.id, isDefect: box.isDefect, at: now });
        if (this.recentBins.good.length > 5) this.recentBins.good.length = 5;
        continue; // Retiré de la scène active
      }

      remainingBoxes.push(box);
    }
    this.boxes = remainingBoxes;

    // Mise à jour des capteurs physiques et entrées automate (%IX)
    this._computeSensorsAndInputs(now);
  }

  _computeSensorsAndInputs(now) {
    const maxBeltDetectHalfY = GEOMETRY.BELT_HALF_H + 2;
    const beamHit = (sensorX) =>
      this.boxes.some(
        (b) =>
          b.state === 'ON_BELT' &&
          Math.abs(b.x - sensorX) <= GEOMETRY.BOX_W / 2 &&
          Math.abs(b.y - GEOMETRY.BELT_Y) < maxBeltDetectHalfY
      );

    const defectAtInspect = this.boxes.some(
      (b) =>
        b.state === 'ON_BELT' &&
        b.isDefect &&
        Math.abs(b.x - GEOMETRY.SENS_INSPECT_X) <= GEOMETRY.BOX_W / 2 &&
        Math.abs(b.y - GEOMETRY.BELT_Y) < maxBeltDetectHalfY
    );

    this.rawSensors = {
      sensEntry: beamHit(GEOMETRY.SENS_ENTRY_X),
      sensInspect: beamHit(GEOMETRY.SENS_INSPECT_X),
      sensDefect: defectAtInspect,
      sensExit: beamHit(GEOMETRY.SENS_EXIT_X),
      pusherExtended: this.pusher.stroke >= 0.97
    };

    const applySensorFault = (targetKey, rawVal) => {
      if (this.faults.sensorFaultTarget !== targetKey) return rawVal;
      return this.faults.sensorFaultMode === 'STUCK_1';
    };

    const btnStart = this.buttons.startHeld || now < this.buttons.startPulseUntil;
    const btnStop = this.buttons.stopHeld || now < this.buttons.stopPulseUntil;
    const btnReset = this.buttons.resetHeld || now < this.buttons.resetPulseUntil;

    this.discreteInputs[0] = btnStart;
    this.discreteInputs[1] = btnStop;
    this.discreteInputs[2] = btnReset;
    this.discreteInputs[3] = this.buttons.estopOk;
    this.discreteInputs[4] = applySensorFault('SENS_ENTRY', this.rawSensors.sensEntry);
    this.discreteInputs[5] = applySensorFault('SENS_INSPECT', this.rawSensors.sensInspect);
    this.discreteInputs[6] = applySensorFault('SENS_DEFECT', this.rawSensors.sensDefect);
    this.discreteInputs[7] = applySensorFault('SENS_EXIT', this.rawSensors.sensExit);
    this.discreteInputs[8] = applySensorFault('PUSHER_EXTENDED', this.rawSensors.pusherExtended);
    this.discreteInputs[9] = this.faults.thermalFault;
  }

  getSnapshot(modbusTelemetry = null) {
    const activeCoils = this.getActiveCoils();
    return {
      geometry: GEOMETRY,
      ioMetadata: IO_METADATA,
      controlMode: this.controlMode,
      beltMoving: activeCoils[0] && !this.faults.thermalFault,
      beltScrollOffset: Math.round(this.beltScrollOffset * 10) / 10,
      buttons: {
        start: this.discreteInputs[0],
        stop: this.discreteInputs[1],
        reset: this.discreteInputs[2],
        estopOk: this.buttons.estopOk
      },
      spawner: { ...this.spawner },
      faults: { ...this.faults },
      pusher: {
        stroke: Math.round(this.pusher.stroke * 1000) / 1000,
        stalled: this.pusher.stalled
      },
      boxes: this.boxes.map((b) => ({
        id: b.id,
        x: Math.round(b.x * 10) / 10,
        y: Math.round(b.y * 10) / 10,
        isDefect: b.isDefect,
        state: b.state,
        jammed: b.jammed
      })),
      recentBins: this.recentBins,
      physicalStats: { ...this.physicalStats },
      io: {
        inputs: [...this.discreteInputs],
        coils: [...activeCoils],
        registers: [...this.plcOutputs.registers],
        rawSensors: { ...this.rawSensors }
      },
      modbus: modbusTelemetry,
      eventsLog: this.eventsLog
    };
  }
}

module.exports = { FactorySimulation, GEOMETRY, IO_METADATA };
