(() => {
  'use strict';

  const canvas = document.getElementById('factoryCanvas');
  const ctx = canvas.getContext('2d');

  let state = null;
  let ws = null;
  let ioTableInitialized = false;
  let lastRenderedEventKey = '';
  let currentChapterSlug = null;

  // Références DOM
  const plcStatusBadge = document.getElementById('plcStatusBadge');
  const plcStatusText = document.getElementById('plcStatusText');
  const modbusWarningBanner = document.getElementById('modbusWarningBanner');
  const btnModePlc = document.getElementById('btnModePlc');
  const btnModeManual = document.getElementById('btnModeManual');
  const manualOverrideBox = document.getElementById('manualOverrideBox');
  const manualTogglesContainer = document.getElementById('manualTogglesContainer');

  const statGoodPhysical = document.getElementById('statGoodPhysical');
  const statGoodPlc = document.getElementById('statGoodPlc');
  const statMissedDefects = document.getElementById('statMissedDefects');
  const statRejectPhysical = document.getElementById('statRejectPhysical');
  const statRejectPlc = document.getElementById('statRejectPlc');
  const statWrongRejects = document.getElementById('statWrongRejects');
  const statModbusFrames = document.getElementById('statModbusFrames');
  const statModbusFcs = document.getElementById('statModbusFcs');

  const ledBtnStart = document.getElementById('ledBtnStart');
  const ledBtnStop = document.getElementById('ledBtnStop');
  const ledBtnReset = document.getElementById('ledBtnReset');
  const btnOpEstop = document.getElementById('btnOpEstop');
  const estopStateText = document.getElementById('estopStateText');

  const chkAutoSpawn = document.getElementById('chkAutoSpawn');
  const rngDefectRate = document.getElementById('rngDefectRate');
  const lblDefectRate = document.getElementById('lblDefectRate');
  const rngSpawnInterval = document.getElementById('rngSpawnInterval');
  const lblSpawnInterval = document.getElementById('lblSpawnInterval');

  const btnFaultJam = document.getElementById('btnFaultJam');
  const badgeFaultJam = document.getElementById('badgeFaultJam');
  const btnFaultThermal = document.getElementById('btnFaultThermal');
  const badgeFaultThermal = document.getElementById('badgeFaultThermal');
  const btnFaultPusher = document.getElementById('btnFaultPusher');
  const badgeFaultPusher = document.getElementById('badgeFaultPusher');
  const selSensorFaultTarget = document.getElementById('selSensorFaultTarget');
  const selSensorFaultMode = document.getElementById('selSensorFaultMode');
  const badgeFaultSensor = document.getElementById('badgeFaultSensor');

  const eventsList = document.getElementById('eventsList');
  const inputsMonitorList = document.getElementById('inputsMonitorList');
  const outputsMonitorList = document.getElementById('outputsMonitorList');
  const registersMonitorList = document.getElementById('registersMonitorList');
  const fullIoReferenceBody = document.getElementById('fullIoReferenceBody');

  // Navigation par onglets
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      const target = document.getElementById(`tab-${btn.dataset.tab}`);
      if (target) target.classList.add('active');
      if (btn.dataset.tab === 'tutorial') {
        loadTutorialIndex();
      }
    });
  });

  // Connexion WebSocket temps réel avec reconnexion automatique
  function connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${window.location.host}`);

    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'STATE') {
          state = msg.data;
          updateUiFromState();
        }
      } catch (_err) {
        // Ignorer erreur JSON
      }
    });

    ws.addEventListener('close', () => {
      setTimeout(connectWebSocket, 1200);
    });
  }

  function sendCmd(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  // Liaison des boutons du pupitre (support maintien souris/tactile)
  function bindMomentaryButton(el, buttonName) {
    const press = (e) => {
      e.preventDefault();
      sendCmd({ action: 'BUTTON', button: buttonName, pressed: true });
    };
    const release = () => {
      sendCmd({ action: 'BUTTON', button: buttonName, pressed: false });
    };
    el.addEventListener('pointerdown', press);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointerleave', release);
    el.addEventListener('pointercancel', release);
  }

  bindMomentaryButton(document.getElementById('btnOpStart'), 'START');
  bindMomentaryButton(document.getElementById('btnOpStop'), 'STOP');
  bindMomentaryButton(document.getElementById('btnOpReset'), 'RESET');

  btnOpEstop.addEventListener('click', () => sendCmd({ action: 'TOGGLE_ESTOP' }));

  btnModePlc.addEventListener('click', () => sendCmd({ action: 'SET_MODE', mode: 'PLC' }));
  btnModeManual.addEventListener('click', () => sendCmd({ action: 'SET_MODE', mode: 'MANUAL' }));

  document.getElementById('btnResetFactory').addEventListener('click', () => {
    sendCmd({ action: 'RESET_FACTORY' });
  });

  document.getElementById('btnSpawnGood').addEventListener('click', () => {
    sendCmd({ action: 'SPAWN_BOX', isDefect: false });
  });

  document.getElementById('btnSpawnDefect').addEventListener('click', () => {
    sendCmd({ action: 'SPAWN_BOX', isDefect: true });
  });

  chkAutoSpawn.addEventListener('change', () => {
    sendCmd({ action: 'UPDATE_SPAWNER', config: { autoEnabled: chkAutoSpawn.checked } });
  });

  rngDefectRate.addEventListener('input', () => {
    lblDefectRate.textContent = `${rngDefectRate.value}%`;
    sendCmd({ action: 'UPDATE_SPAWNER', config: { defectRatePercent: Number(rngDefectRate.value) } });
  });

  rngSpawnInterval.addEventListener('input', () => {
    lblSpawnInterval.textContent = `${(Number(rngSpawnInterval.value) / 1000).toFixed(1)} s`;
    sendCmd({ action: 'UPDATE_SPAWNER', config: { intervalMs: Number(rngSpawnInterval.value) } });
  });

  // Contrôles d'injection de pannes
  btnFaultJam.addEventListener('click', () => {
    if (!state) return;
    sendCmd({ action: 'SET_FAULT', fault: { conveyorJam: !state.faults.conveyorJam } });
  });

  btnFaultThermal.addEventListener('click', () => {
    if (!state) return;
    sendCmd({ action: 'SET_FAULT', fault: { thermalFault: !state.faults.thermalFault } });
  });

  btnFaultPusher.addEventListener('click', () => {
    if (!state) return;
    sendCmd({ action: 'SET_FAULT', fault: { pusherJammed: !state.faults.pusherJammed } });
  });

  selSensorFaultTarget.addEventListener('change', () => {
    sendCmd({
      action: 'SET_FAULT',
      fault: {
        sensorFaultTarget: selSensorFaultTarget.value,
        sensorFaultMode: selSensorFaultMode.value
      }
    });
  });

  selSensorFaultMode.addEventListener('change', () => {
    sendCmd({
      action: 'SET_FAULT',
      fault: {
        sensorFaultTarget: selSensorFaultTarget.value,
        sensorFaultMode: selSensorFaultMode.value
      }
    });
  });

  document.getElementById('btnClearFaults').addEventListener('click', () => {
    sendCmd({ action: 'CLEAR_FAULTS' });
  });

  // Mise à jour du DOM depuis le snapshot serveur
  function updateUiFromState() {
    if (!state) return;

    if (!ioTableInitialized && state.ioMetadata) {
      buildStaticIoTables(state.ioMetadata);
      ioTableInitialized = true;
    }

    // Statut Modbus OpenPLC
    const mb = state.modbus || {};
    if (mb.plcPolling) {
      plcStatusBadge.className = 'status-pill connected';
      plcStatusText.textContent = `OpenPLC Connecté (:${mb.port} • Polling actif)`;
    } else {
      plcStatusBadge.className = 'status-pill waiting';
      plcStatusText.textContent = `En attente d'OpenPLC (:${mb.port || 5020})`;
    }

    if (mb.warning) {
      modbusWarningBanner.textContent = `⚠️ Diagnostic Modbus : ${mb.warning}`;
      modbusWarningBanner.classList.remove('hidden');
    } else {
      modbusWarningBanner.classList.add('hidden');
    }

    // Mode PLC vs Manuel
    const isPlc = state.controlMode === 'PLC';
    btnModePlc.classList.toggle('active', isPlc);
    btnModeManual.classList.toggle('active', !isPlc);
    manualOverrideBox.classList.toggle('hidden', isPlc);

    if (!isPlc) {
      updateManualButtonValues();
    }

    // KPIs & Compteurs
    statGoodPhysical.textContent = state.physicalStats.goodExited;
    statGoodPlc.textContent = state.io.registers[0];
    if (state.physicalStats.defectsMissed > 0) {
      statMissedDefects.textContent = `⚠️ ${state.physicalStats.defectsMissed} boîte(s) défectueuse(s) non triée(s) !`;
      statMissedDefects.classList.remove('hidden');
    } else {
      statMissedDefects.classList.add('hidden');
    }

    statRejectPhysical.textContent = state.physicalStats.defectsRejected;
    statRejectPlc.textContent = state.io.registers[1];
    if (state.physicalStats.goodWronglyRejected > 0) {
      statWrongRejects.textContent = `⚠️ ${state.physicalStats.goodWronglyRejected} conforme(s) éjectée(s) par erreur !`;
      statWrongRejects.classList.remove('hidden');
    } else {
      statWrongRejects.classList.add('hidden');
    }

    statModbusFrames.textContent = mb.totalRequests || 0;
    const fcKeys = Object.keys(mb.fcCounts || {});
    statModbusFcs.textContent = fcKeys.length
      ? fcKeys.map((k) => `${k}:${mb.fcCounts[k]}`).join(' ')
      : 'Aucune trame reçue';

    // Pupitre opérateur
    ledBtnStart.classList.toggle('on', state.buttons.start);
    ledBtnStop.classList.toggle('on', state.buttons.stop);
    ledBtnReset.classList.toggle('on', state.buttons.reset);

    if (state.buttons.estopOk) {
      btnOpEstop.classList.remove('tripped');
      btnOpEstop.classList.add('armed');
      estopStateText.textContent = '%IX0.3 = 1 (Armé / Normal)';
    } else {
      btnOpEstop.classList.remove('armed');
      btnOpEstop.classList.add('tripped');
      estopStateText.textContent = '%IX0.3 = 0 (URGENCE ACTIVE — Cliquer pour réarmer)';
    }

    // Générateur de colis (synchroniser sans écraser pendant le glissement)
    if (document.activeElement !== chkAutoSpawn) {
      chkAutoSpawn.checked = state.spawner.autoEnabled;
    }
    if (document.activeElement !== rngDefectRate) {
      rngDefectRate.value = state.spawner.defectRatePercent;
      lblDefectRate.textContent = `${state.spawner.defectRatePercent}%`;
    }
    if (document.activeElement !== rngSpawnInterval) {
      rngSpawnInterval.value = state.spawner.intervalMs;
      lblSpawnInterval.textContent = `${(state.spawner.intervalMs / 1000).toFixed(1)} s`;
    }

    // Pannes
    btnFaultJam.classList.toggle('active', state.faults.conveyorJam);
    badgeFaultJam.textContent = state.faults.conveyorJam ? 'ACTIF' : 'Inactif';

    btnFaultThermal.classList.toggle('active', state.faults.thermalFault);
    badgeFaultThermal.textContent = state.faults.thermalFault ? 'SURCHAUFFE' : 'Inactif';

    btnFaultPusher.classList.toggle('active', state.faults.pusherJammed);
    badgeFaultPusher.textContent = state.faults.pusherJammed ? 'BLOQUÉ' : 'Inactif';

    const sensorCard = selSensorFaultTarget.closest('.sensor-fault-card');
    const hasSensorFault = state.faults.sensorFaultTarget !== 'NONE';
    sensorCard.classList.toggle('active', hasSensorFault);
    badgeFaultSensor.textContent = hasSensorFault
      ? `${state.faults.sensorFaultTarget} (${state.faults.sensorFaultMode === 'STUCK_1' ? '=1' : '=0'})`
      : 'Aucun';
    if (document.activeElement !== selSensorFaultTarget) {
      selSensorFaultTarget.value = state.faults.sensorFaultTarget;
    }
    if (document.activeElement !== selSensorFaultMode) {
      selSensorFaultMode.value = state.faults.sensorFaultMode;
    }

    // Inspecteur I/O
    updateIoMonitorValues();

    // Journal d'événements (ne rafraîchir le DOM que lorsqu'un nouvel événement arrive)
    const eventKey = state.eventsLog.length ? `${state.eventsLog[0].id}:${state.eventsLog.length}` : 'empty';
    if (eventKey !== lastRenderedEventKey) {
      lastRenderedEventKey = eventKey;
      eventsList.innerHTML = state.eventsLog
        .slice(0, 10)
        .map(
          (e) =>
            `<li class="${e.level}"><code>${e.time}</code> ${escapeHtml(e.message)}</li>`
        )
        .join('');
    }
  }

  function buildStaticIoTables(meta) {
    inputsMonitorList.innerHTML = meta.inputs
      .map(
        (item) => `
        <div class="io-row" id="io-in-${item.offset}" title="${escapeHtml(item.label)}">
          <div class="io-left">
            <code>${item.iec}</code>
            <span>${item.name}</span>
          </div>
          <span class="io-val-pill" id="io-in-val-${item.offset}">0</span>
        </div>`
      )
      .join('');

    outputsMonitorList.innerHTML = meta.outputs
      .map(
        (item) => `
        <div class="io-row" id="io-out-${item.offset}" title="${escapeHtml(item.label)}">
          <div class="io-left">
            <code>${item.iec}</code>
            <span>${item.name}</span>
          </div>
          <span class="io-val-pill" id="io-out-val-${item.offset}">0</span>
        </div>`
      )
      .join('');

    registersMonitorList.innerHTML = meta.registers
      .map(
        (item) => `
        <div class="io-row" id="io-reg-${item.offset}" title="${escapeHtml(item.label)}">
          <div class="io-left">
            <code>${item.iec}</code>
            <span>${item.name}</span>
          </div>
          <span class="io-val-pill" id="io-reg-val-${item.offset}">0</span>
        </div>`
      )
      .join('');

    const rows = [
      ...meta.inputs.map((i) => ({ dir: 'Entrée PLC (FC02)', off: i.offset, iec: i.iec, type: 'BOOL', name: i.name, desc: i.label })),
      ...meta.outputs.map((o) => ({ dir: 'Sortie PLC (FC15)', off: o.offset, iec: o.iec, type: 'BOOL', name: o.name, desc: o.label })),
      ...meta.registers.map((r) => ({ dir: 'Mot Sortie (FC16)', off: r.offset, iec: r.iec, type: 'INT / UINT', name: r.name, desc: r.label }))
    ];

    fullIoReferenceBody.innerHTML = rows
      .map(
        (r) => `
        <tr>
          <td>${r.dir}</td>
          <td><code>${r.off}</code></td>
          <td><code>${r.iec}</code></td>
          <td><code>${r.type}</code></td>
          <td><code>${r.name}</code></td>
          <td>${escapeHtml(r.desc)}</td>
        </tr>`
      )
      .join('');

    // Créer les boutons de forçage manuel une seule fois (évite d'annuler le clic pendant le flux WebSocket 20 Hz)
    manualTogglesContainer.innerHTML = meta.outputs
      .map(
        (o) => `
          <button type="button" class="manual-toggle-btn" id="manual-btn-${o.offset}" data-coil="${o.offset}">
            <span><code>${o.iec}</code> ${o.name}</span>
            <strong id="manual-val-${o.offset}">OFF (0)</strong>
          </button>`
      )
      .join('');

    manualTogglesContainer.querySelectorAll('.manual-toggle-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!state) return;
        const idx = Number(btn.dataset.coil);
        const cur = Boolean(state.io.coils[idx]);
        sendCmd({ action: 'MANUAL_COIL', index: idx, value: !cur });
      });
    });
  }

  function updateManualButtonValues() {
    if (!state || !state.ioMetadata) return;
    state.ioMetadata.outputs.forEach((o) => {
      const active = Boolean(state.io.coils[o.offset]);
      const btn = document.getElementById(`manual-btn-${o.offset}`);
      const valEl = document.getElementById(`manual-val-${o.offset}`);
      if (btn && valEl) {
        btn.classList.toggle('active', active);
        valEl.textContent = active ? 'ON (1)' : 'OFF (0)';
      }
    });
  }

  function updateIoMonitorValues() {
    state.io.inputs.forEach((val, idx) => {
      const row = document.getElementById(`io-in-${idx}`);
      const pill = document.getElementById(`io-in-val-${idx}`);
      if (row && pill) {
        row.classList.toggle('high', Boolean(val));
        pill.textContent = val ? '1' : '0';
      }
    });

    state.io.coils.forEach((val, idx) => {
      const row = document.getElementById(`io-out-${idx}`);
      const pill = document.getElementById(`io-out-val-${idx}`);
      if (row && pill) {
        row.classList.toggle('high', Boolean(val));
        pill.textContent = val ? '1' : '0';
      }
    });

    state.io.registers.forEach((val, idx) => {
      const row = document.getElementById(`io-reg-${idx}`);
      const pill = document.getElementById(`io-reg-val-${idx}`);
      if (row && pill) {
        row.classList.toggle('high', val > 0);
        pill.textContent = String(val);
      }
    });
  }

  // =========================================================================
  // RENDU CANVAS 2D INDUSTRIEL (60 FPS)
  // =========================================================================
  function renderLoop() {
    drawFactoryScene();
    requestAnimationFrame(renderLoop);
  }

  function drawFactoryScene() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Fond grille d'atelier
    ctx.fillStyle = '#090e18';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = 'rgba(38, 52, 84, 0.35)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= 1000; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 420);
      ctx.stroke();
    }
    for (let y = 0; y <= 420; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(1000, y);
      ctx.stroke();
    }

    if (!state) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '16px Segoe UI, sans-serif';
      ctx.fillText('Connexion au moteur physique de la mini-usine...', 330, 210);
      return;
    }

    const g = state.geometry;
    const coils = state.io.coils;
    const inputs = state.io.inputs;

    // 1. Colonne lumineuse 3 couleurs (en haut à gauche X=75, Y=24)
    drawStackLight(85, 22, coils[2], coils[3], coils[4]);

    // 2. Bac de Rejet (sous le poste de tri X=520)
    drawBin(455, 272, 130, 128, 'BAC DE REJET', '#f59e0b', state.physicalStats.defectsRejected, state.recentBins.reject);

    // 3. Bac de Sortie Conforme (à droite du tapis X=915)
    drawBin(912, 145, 80, 185, 'SORTIE OK', '#22d3ee', state.physicalStats.goodExited, state.recentBins.good);

    // 4. Goulotte de glissement vers le bac de rejet
    ctx.fillStyle = '#141d30';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.fillRect(475, g.BELT_Y + g.BELT_HALF_H, 90, 54);
    ctx.strokeRect(475, g.BELT_Y + g.BELT_HALF_H, 90, 54);

    // 5. Convoyeur principal
    drawConveyor(g, state.beltMoving, state.beltScrollOffset, coils[0], state.faults.thermalFault);

    // 6. Capteurs photoélectriques (lasers traversants)
    drawPhotoSensor(
      g.SENS_ENTRY_X,
      g,
      '%IX0.4',
      'SENS_ENTRY',
      inputs[4],
      state.faults.sensorFaultTarget === 'SENS_ENTRY'
    );
    drawInspectionStation(
      g.SENS_INSPECT_X,
      g,
      inputs[5],
      inputs[6],
      state.faults.sensorFaultTarget === 'SENS_INSPECT',
      state.faults.sensorFaultTarget === 'SENS_DEFECT'
    );
    drawPhotoSensor(
      g.SENS_EXIT_X,
      g,
      '%IX0.7',
      'SENS_EXIT',
      inputs[7],
      state.faults.sensorFaultTarget === 'SENS_EXIT'
    );

    // 7. Vérin pneumatique pousseur (au-dessus de X=520)
    drawPusherCylinder(
      g,
      state.pusher.stroke,
      coils[1],
      inputs[8],
      state.pusher.stalled,
      state.faults.sensorFaultTarget === 'PUSHER_EXTENDED'
    );

    // 8. Boîtes sur le convoyeur / en cours d'éjection
    for (const box of state.boxes) {
      drawParcelBox(box, g.BOX_W, g.BOX_H);
    }

    // 9. Bandeau d'alerte visuel si Arrêt d'Urgence actif
    if (!state.buttons.estopOk) {
      ctx.save();
      ctx.fillStyle = 'rgba(239, 68, 68, 0.88)';
      roundRect(ctx, 325, 16, 350, 34, 8);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 14px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🛑 ARRÊT D’URGENCE ENCLENCHÉ (%IX0.3 = 0)', 500, 38);
      ctx.restore();
    }
  }

  function drawStackLight(x, y, greenOn, yellowOn, redOn) {
    ctx.save();
    // Socle & étiquette
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.5;
    roundRect(ctx, x, y, 175, 58, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 10px Segoe UI, sans-serif';
    ctx.fillText('COLONNE LUMINEUSE', x + 12, y + 15);

    const lights = [
      { cx: x + 36, cy: y + 36, on: greenOn, color: '#22c55e', off: '#143322', label: '%QX0.2' },
      { cx: x + 88, cy: y + 36, on: yellowOn, color: '#f59e0b', off: '#3b2a10', label: '%QX0.3' },
      { cx: x + 140, cy: y + 36, on: redOn, color: '#ef4444', off: '#3b1518', label: '%QX0.4' }
    ];

    for (const l of lights) {
      if (l.on) {
        const grad = ctx.createRadialGradient(l.cx, l.cy, 3, l.cx, l.cy, 22);
        grad.addColorStop(0, l.color);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(l.cx, l.cy, 22, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = l.on ? l.color : l.off;
      ctx.strokeStyle = '#64748b';
      ctx.beginPath();
      ctx.arc(l.cx, l.cy, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '9px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(l.label, l.cx, y + 54);
    }
    ctx.restore();
  }

  function drawConveyor(g, beltMoving, scrollOffset, motorCmd, thermalFault) {
    ctx.save();
    const topY = g.BELT_Y - g.BELT_HALF_H;
    const height = g.BELT_HALF_H * 2;
    const width = g.BELT_END_X - g.BELT_START_X;

    // Rails métalliques
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(g.BELT_START_X - 8, topY - 6, width + 16, height + 12);

    // Tapis roulant
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(g.BELT_START_X, topY, width, height);

    // Chevrons animés du tapis
    ctx.strokeStyle = beltMoving ? '#334155' : '#1e293b';
    ctx.lineWidth = 2;
    for (let x = g.BELT_START_X + scrollOffset; x < g.BELT_END_X; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, topY + 4);
      ctx.lineTo(x + 12, g.BELT_Y);
      ctx.lineTo(x, topY + height - 4);
      ctx.stroke();
    }

    // Rouleaux d'extrémité
    drawRoller(g.BELT_START_X, g.BELT_Y, g.BELT_HALF_H, scrollOffset, thermalFault);
    drawRoller(g.BELT_END_X, g.BELT_Y, g.BELT_HALF_H, scrollOffset, false);

    // Bloc Moteur en bas à gauche du convoyeur
    const mx = 42;
    const my = 248;
    ctx.fillStyle = thermalFault ? '#7f1d1d' : motorCmd ? '#064e3b' : '#1e293b';
    ctx.strokeStyle = thermalFault ? '#ef4444' : motorCmd ? '#22c55e' : '#475569';
    ctx.lineWidth = 2;
    roundRect(ctx, mx, my, 158, 54, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 11px Segoe UI, sans-serif';
    ctx.fillText('MOTEUR CONVOYEUR', mx + 10, my + 18);
    ctx.font = '10px Consolas, monospace';
    ctx.fillStyle = motorCmd ? '#86efac' : '#94a3b8';
    ctx.fillText(`%QX0.0 = ${motorCmd ? '1 (ON)' : '0 (OFF)'}`, mx + 10, my + 34);

    if (thermalFault) {
      ctx.fillStyle = '#fca5a5';
      ctx.font = 'bold 10px Segoe UI, sans-serif';
      ctx.fillText('🔥 SURCHAUFFE (%IX1.1=1)', mx + 10, my + 48);
    }
    ctx.restore();
  }

  function drawRoller(cx, cy, radius, scrollOffset, overheated) {
    ctx.save();
    ctx.fillStyle = overheated ? '#991b1b' : '#334155';
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, radius - 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const angle = (scrollOffset / 40) * Math.PI * 2;
    ctx.strokeStyle = '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(angle) * 18, cy - Math.sin(angle) * 18);
    ctx.lineTo(cx + Math.cos(angle) * 18, cy + Math.sin(angle) * 18);
    ctx.stroke();
    ctx.restore();
  }

  function drawPhotoSensor(x, g, iec, name, isActive, isFaultForced) {
    ctx.save();
    const topY = g.BELT_Y - g.BELT_HALF_H - 22;
    const botY = g.BELT_Y + g.BELT_HALF_H + 22;

    // Faisceau laser
    ctx.strokeStyle = isFaultForced
      ? '#e879f9'
      : isActive
      ? '#22c55e'
      : 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = isActive ? 3 : 1.5;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(x, topY + 14);
    ctx.lineTo(x, botY - 14);
    ctx.stroke();
    ctx.setLineDash([]);

    // Boîtier émetteur haut & réflecteur bas
    ctx.fillStyle = isFaultForced ? '#701a75' : isActive ? '#15803d' : '#1e293b';
    ctx.strokeStyle = isFaultForced ? '#f0abfc' : isActive ? '#4ade80' : '#475569';
    ctx.lineWidth = 1.5;
    ctx.fillRect(x - 10, topY, 20, 14);
    ctx.strokeRect(x - 10, topY, 20, 14);
    ctx.fillRect(x - 10, botY - 14, 20, 14);
    ctx.strokeRect(x - 10, botY - 14, 20, 14);

    // Étiquette
    ctx.textAlign = 'center';
    ctx.font = 'bold 10px Consolas, monospace';
    ctx.fillStyle = isActive ? '#86efac' : '#94a3b8';
    ctx.fillText(iec, x, botY + 13);
    ctx.font = '9px Segoe UI, sans-serif';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(name, x, botY + 25);

    if (isFaultForced) {
      ctx.fillStyle = '#f0abfc';
      ctx.font = 'bold 9px Segoe UI, sans-serif';
      ctx.fillText('⚡ FORCÉ', x, topY - 6);
    }
    ctx.restore();
  }

  function drawInspectionStation(x, g, inspectActive, defectActive, faultInspect, faultDefect) {
    ctx.save();
    const botY = g.BELT_Y + g.BELT_HALF_H + 14;

    // Faisceau présence tri
    ctx.strokeStyle = faultInspect
      ? '#e879f9'
      : inspectActive
      ? '#22c55e'
      : 'rgba(56, 189, 248, 0.32)';
    ctx.lineWidth = inspectActive ? 3 : 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x - 16, g.BELT_Y - g.BELT_HALF_H);
    ctx.lineTo(x - 16, g.BELT_Y + g.BELT_HALF_H);
    ctx.stroke();

    // Faisceau scanner qualité/défaut
    ctx.strokeStyle = faultDefect
      ? '#e879f9'
      : defectActive
      ? '#f59e0b'
      : 'rgba(245, 158, 11, 0.25)';
    ctx.lineWidth = defectActive ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(x + 16, g.BELT_Y - g.BELT_HALF_H);
    ctx.lineTo(x + 16, g.BELT_Y + g.BELT_HALF_H);
    ctx.stroke();
    ctx.setLineDash([]);

    // Arche d'inspection côté droit du bac de rejet
    const labelX = x + 128;
    const labelY = 285;
    ctx.fillStyle = '#162036';
    ctx.strokeStyle = '#334155';
    roundRect(ctx, labelX - 58, labelY, 138, 66, 7);
    ctx.fill();
    ctx.stroke();

    ctx.font = 'bold 10px Segoe UI, sans-serif';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText('POSTE DE TRI', labelX - 48, labelY + 16);

    ctx.font = '10px Consolas, monospace';
    ctx.fillStyle = inspectActive ? '#4ade80' : '#94a3b8';
    ctx.fillText(`%IX0.5 PRÉSENCE: ${inspectActive ? '1' : '0'}`, labelX - 48, labelY + 34);

    ctx.fillStyle = defectActive ? '#fbbf24' : '#94a3b8';
    ctx.fillText(`%IX0.6 DÉFAUT  : ${defectActive ? '1' : '0'}`, labelX - 48, labelY + 51);

    if (faultInspect || faultDefect) {
      ctx.fillStyle = '#f0abfc';
      ctx.font = 'bold 9px Segoe UI, sans-serif';
      ctx.fillText('⚡ PANNE CAPTEUR', labelX - 48, labelY + 63);
    }
    ctx.restore();
  }

  function drawPusherCylinder(g, stroke, cmdOn, extendedSwitch, stalled, switchFault) {
    ctx.save();
    const cx = g.PUSHER_X;
    const bodyTop = 22;
    const bodyH = 78;
    const bodyW = 46;

    // Corps du vérin pneumatique
    ctx.fillStyle = cmdOn ? '#1e3a8a' : '#1e293b';
    ctx.strokeStyle = cmdOn ? '#60a5fa' : '#64748b';
    ctx.lineWidth = 2;
    roundRect(ctx, cx - bodyW / 2, bodyTop, bodyW, bodyH, 6);
    ctx.fill();
    ctx.stroke();

    // Tige chromée extensible
    const faceY = g.PUSHER_REST_Y + stroke * g.PUSHER_TRAVEL;
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(cx - 7, bodyTop + bodyH, 14, Math.max(8, faceY - (bodyTop + bodyH) - 10));

    // Sabot pousseur large
    ctx.fillStyle = stalled ? '#dc2626' : '#eab308';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    roundRect(ctx, cx - g.PUSHER_W / 2, faceY - 12, g.PUSHER_W, 12, 3);
    ctx.fill();
    ctx.stroke();

    // Étiquette commande vérin & fin de course
    const infoX = cx + 40;
    ctx.font = 'bold 11px Segoe UI, sans-serif';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText('VÉRIN POUSSEUR', infoX, 38);

    ctx.font = '10px Consolas, monospace';
    ctx.fillStyle = cmdOn ? '#60a5fa' : '#94a3b8';
    ctx.fillText(`%QX0.1 CMD  = ${cmdOn ? '1' : '0'}`, infoX, 54);

    ctx.fillStyle = switchFault ? '#f0abfc' : extendedSwitch ? '#4ade80' : '#94a3b8';
    ctx.fillText(`%IX1.0 SORTI= ${extendedSwitch ? '1' : '0'}`, infoX, 70);

    if (stalled) {
      ctx.fillStyle = '#fca5a5';
      ctx.font = 'bold 11px Segoe UI, sans-serif';
      ctx.fillText('⚙️ VÉRIN BLOQUÉ !', infoX, 88);
    }
    ctx.restore();
  }

  function drawParcelBox(box, w, h) {
    ctx.save();
    const x = box.x - w / 2;
    const y = box.y - h / 2;

    ctx.fillStyle = box.isDefect ? '#d97706' : '#0284c7';
    ctx.strokeStyle = box.jammed ? '#ef4444' : box.isDefect ? '#fde68a' : '#bae6fd';
    ctx.lineWidth = box.jammed ? 3.5 : 2;

    roundRect(ctx, x, y, w, h, 6);
    ctx.fill();
    ctx.stroke();

    // Bande adhésive centrale du carton
    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.fillRect(x, box.y - 4, w, 8);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 10px Consolas, monospace';
    ctx.fillText(`#${box.id}`, box.x, box.y - 7);

    ctx.font = 'bold 9px Segoe UI, sans-serif';
    ctx.fillText(box.isDefect ? 'DÉFAUT' : 'OK', box.x, box.y + 15);

    if (box.jammed) {
      ctx.fillStyle = '#ef4444';
      roundRect(ctx, box.x - 32, y - 18, 64, 15, 4);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 9px Segoe UI, sans-serif';
      ctx.fillText('BLOQUÉ !', box.x, y - 7);
    }
    ctx.restore();
  }

  function drawBin(x, y, w, h, title, accentColor, count, recentItems) {
    ctx.save();
    ctx.fillStyle = '#11192c';
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 1.8;
    roundRect(ctx, x, y, w, h, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = accentColor;
    ctx.textAlign = 'center';
    ctx.font = 'bold 10px Segoe UI, sans-serif';
    ctx.fillText(title, x + w / 2, y + 17);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 20px Consolas, monospace';
    ctx.fillText(String(count), x + w / 2, y + 43);

    // Mini aperçu des derniers colis tombés dans le bac
    const items = (recentItems || []).slice(0, 3);
    items.forEach((item, idx) => {
      const iy = y + 56 + idx * 21;
      ctx.fillStyle = item.isDefect ? 'rgba(217, 119, 6, 0.85)' : 'rgba(2, 132, 199, 0.85)';
      roundRect(ctx, x + 10, iy, w - 20, 17, 4);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '9px Consolas, monospace';
      ctx.fillText(`#${item.id} ${item.isDefect ? 'DÉF' : 'OK'}`, x + w / 2, iy + 12);
    });

    ctx.restore();
  }

  function roundRect(context, x, y, w, h, r) {
    context.beginPath();
    context.moveTo(x + r, y);
    context.arcTo(x + w, y, x + w, y + h, r);
    context.arcTo(x + w, y + h, x, y + h, r);
    context.arcTo(x, y + h, x, y, r);
    context.arcTo(x, y, x + w, y, r);
    context.closePath();
  }

  // =========================================================================
  // LECTEUR DE TUTORIEL MARKDOWN INTÉGRÉ (100% HORS-LIGNE)
  // =========================================================================
  async function loadTutorialIndex() {
    const listEl = document.getElementById('tutorialChaptersList');
    const contentEl = document.getElementById('tutorialContent');
    try {
      const res = await fetch('/api/tutorials');
      const data = await res.json();
      if (!data.chapters || data.chapters.length === 0) {
        listEl.innerHTML = '<li>Aucun chapitre trouvé.</li>';
        return;
      }

      listEl.innerHTML = data.chapters
        .map(
          (c) => `
          <li>
            <button type="button" class="chapter-btn ${c.slug === currentChapterSlug ? 'active' : ''}" data-slug="${c.slug}">
              ${escapeHtml(c.title)}
            </button>
          </li>`
        )
        .join('');

      listEl.querySelectorAll('.chapter-btn').forEach((btn) => {
        btn.addEventListener('click', () => loadTutorialChapter(btn.dataset.slug));
      });

      if (!currentChapterSlug) {
        await loadTutorialChapter(data.chapters[0].slug);
      }
    } catch (err) {
      contentEl.innerHTML = `<p>Impossible de charger les chapitres : ${escapeHtml(err.message)}</p>`;
    }
  }

  async function loadTutorialChapter(slug) {
    currentChapterSlug = slug;
    document.querySelectorAll('.chapter-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.slug === slug);
    });
    const contentEl = document.getElementById('tutorialContent');
    try {
      const res = await fetch(`/api/tutorials/${encodeURIComponent(slug)}`);
      const data = await res.json();
      contentEl.innerHTML = renderMarkdownSimple(data.markdown || '');
    } catch (err) {
      contentEl.innerHTML = `<p>Erreur de lecture : ${escapeHtml(err.message)}</p>`;
    }
  }

  function renderMarkdownSimple(md) {
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    const html = [];
    let inCode = false;
    let codeBuffer = [];
    let inTable = false;
    let tableRows = [];
    let inList = false;

    const flushList = () => {
      if (inList) {
        html.push('</ul>');
        inList = false;
      }
    };

    const flushTable = () => {
      if (!inTable) return;
      inTable = false;
      if (tableRows.length === 0) return;
      let out = '<table>';
      tableRows.forEach((row, idx) => {
        if (idx === 1 && /^[\s|:-]+$/.test(row)) return;
        const cells = row
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => formatInlineMd(c.trim()));
        const tag = idx === 0 ? 'th' : 'td';
        out += `<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`;
      });
      out += '</table>';
      html.push(out);
      tableRows = [];
    };

    for (const line of lines) {
      if (line.startsWith('```')) {
        flushList();
        flushTable();
        if (!inCode) {
          inCode = true;
          codeBuffer = [];
        } else {
          inCode = false;
          html.push(`<pre><code>${escapeHtml(codeBuffer.join('\n'))}</code></pre>`);
        }
        continue;
      }

      if (inCode) {
        codeBuffer.push(line);
        continue;
      }

      if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
        flushList();
        inTable = true;
        tableRows.push(line.trim());
        continue;
      } else {
        flushTable();
      }

      if (/^#{1,3}\s+/.test(line)) {
        flushList();
        const level = line.match(/^#+/)[0].length;
        const text = formatInlineMd(line.replace(/^#{1,3}\s+/, ''));
        html.push(`<h${level}>${text}</h${level}>`);
      } else if (/^>\s?/.test(line)) {
        flushList();
        html.push(`<blockquote>${formatInlineMd(line.replace(/^>\s?/, ''))}</blockquote>`);
      } else if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
        if (!inList) {
          html.push('<ul>');
          inList = true;
        }
        html.push(`<li>${formatInlineMd(line.replace(/^([-*]|\d+\.)\s+/, ''))}</li>`);
      } else if (line.trim() === '---') {
        flushList();
        html.push('<hr />');
      } else if (line.trim() === '') {
        flushList();
      } else {
        flushList();
        html.push(`<p>${formatInlineMd(line)}</p>`);
      }
    }

    flushList();
    flushTable();
    return html.join('\n');
  }

  function formatInlineMd(text) {
    return escapeHtml(text)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  connectWebSocket();
  requestAnimationFrame(renderLoop);
})();
