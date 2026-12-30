/* Historical traces, replay preview and supervised HP control. */
(() => {
  'use strict';
  // These nodes keep their identity when hosted by the manual panel.
  const manualNodes = new Map(['manual-status','manual-directions'].map(id => [id, document.getElementById(id)]));
  const $ = id => manualNodes.get(id) ?? document.getElementById(id) ?? window.profileField?.(id);
  const R = 6371000;
  const config = window.TERMINATOR_CONFIG || {};
  const shared = config.sharedMap === true;
  const management = shared && location.pathname === '/gestione.html';
  const drivePage = shared && !management;
  const historyLists = management ? [$('history'), $('calibration-history')] : [$('history')];
  const replayProtocol = 'terminator-replay-v3';
  const canControl = drivePage && config.roverHttpsOrigin && location.origin === config.hubWebOrigin;
  const selectionKey = 'terminator-replay-selection';
  const diagnosticsKey = 'terminator-replay-diagnostics';
  const entryRadius = 5;
  const archiveUrl = '/api/v1/recordings';
  const perimeterUrl = '/api/v1/map/perimeters';
  const presetsUrl = '/api/v1/map/replay-presets';
  const parameterLabels = {
    straight_pwm_pct: 'Trazione sui rettilinei',
    lidar_centering: 'Autocentraggio LiDAR',
    lookahead_m: 'Look-ahead (m)',
    steering_gain: 'Guadagno sterzo (×)',
    track_error_m: 'Scostamento su traccia (m)', approach_error_m: 'Scostamento sul raccordo (m)',
    speed_scale: 'Velocità registrata (%)', max_speed_mps: 'Limite velocità comandata (m/s)',
    cruise_mps: 'Crociera di riserva (m/s)', pivot_drift_m: 'Traslazione in rotazione (m)',
    pivot_seconds: 'Durata rotazione (s)',
    pwm_min_pct: 'PWM minimo richiesto (%)', pwm_max_pct: 'PWM massimo (%)',
    accel_pct_per_s: 'Rampa di accelerazione (punti PWM/s)', clearance_m: 'Margine geofence (m)',
    fix_max_age_s: 'Età massima RTK FIX (s)', rtcm_max_age_s: 'Età massima RTCM (s)',
    compass_max_age_s: 'Età massima bussola (s)',
  };
  const replayGeofenceKey = 'terminator_hp_replay_geofence';
  let archivedMissions = [];
  let archiveRequest = 0;
  let deletingTrace = false;
  let sharedFences = [];
  let fenceRequest = 0;
  let validating = false;
  let ws = null;
  let connectionId = 0;
  let activeRoverBase = null;
  let roverHistory = [];
  const pcFiles = new Map();
  let pcSequence = 0;
  let selectedTrace = null;
  let selectedSource = null;
  let geoMap = null;
  let geoRoute = null;
  let roverMarkerTimer;
  let mapChannel;
  const mapState = {fence:null, route:[], approach:null, rover:null, trail:[], peaks:[]};
  function mapUpdate(kind, value) {
    if (Object.hasOwn(mapState, kind)) mapState[kind] = value;
    mapChannel?.send({kind, value});
  }

  function setupGuidancePanel() {
    $('guidance-panel').hidden = false;
    let frame = null;
    let reason = '';
    let zoom = 1;
    const channel = connectInstrument($('guidance-frame'),
      new URL('/strumenti/vista-guida/index.html', location.origin), {
        incoming: 'c1-guidance-ready',
        outgoing: 'c1-guidance',
        onMessage() { channel.send({frame, reason, zoom}); }
      });
    return {
      update(next, detail = '') {
        if (next) frame = next;
        reason = detail;
        channel.send({frame, reason});
      },
      reset() {
        frame = null;
        reason = '';
        channel.send({frame, reason});
      },
      center() {
        zoom = 1;
        channel.send({zoom});
      },
      zoomBy(factor) {
        zoom = Math.max(0.5, Math.min(3, zoom * factor));
        channel.send({zoom});
      }
    };
  }

  function setupMapPanel() {
    const frame = $('rtk-frame');
    mapChannel = connectInstrument(frame, new URL('/strumenti/mappa/index.html', location.origin), {
      incoming: 'c1-map-ready',
      outgoing: 'c1-map',
      onMessage() {
        for (const [kind, value] of Object.entries(mapState)) mapChannel.send({kind, value});
        mapUpdate('center');
      }
    });
  }
  let editedPoints = null;
  let editTool = null;
  let savingTrace = false;
  const undoTrace = [];
  const redoTrace = [];
  let fenceLayers = null;
  let selectionRequest = 0;
  let fence = null;
  let fenceSignature = null;
  let savedFenceSignature = null;
  let importedFence = null;
  let fenceOverride = false;
  let localFenceSource = '';
  let hasLoaded = false;
  let headingMeasurement = null;
  let controlSocket = null;
  let controlState = 'idle';
  const roverLinkDelayMs = 2000;
  const reconnectRetryMs = 5000;
  let presenceRecoveryMs = 0;
  let reconnectTimer = null;
  let reconnectExpiryTimer = null;
  let reconnectSince = null;
  let reconnectAttemptAt = null;
  let reconnectRun = false;
  let reconnectLinkConfirmed = false;
  let reasonClock = null;
  let liveReason = null;
  let warningReason = false;
  let lastPresenceAnchor = null;
  let roverLinkTimer = null;
  let roverLinkWarned = false;
  let runRequested = false;
  let runStarted = false;
  let pauseRequested = false;
  let recoveryAttempt = null;
  let resumeAvailable = false;
  let nearbyJoinSupported = false;
  let resumeKey = null;
  let runSelection = null;
  let candidateRunSelection = null;
  let manualConnecting = false;
  let manualSupported = false;
  let manualBusy = false;
  let manualRequested = null;
  let manualKey = null;
  let stepSocket = null;
  let telemetryRetry = null;
  let telemetryDelay = 1000;
  let stepBusy = false;
  let stepConfirmed = false;
  let stepId = 0;
  const manualSteps = {forward: 'w', left: 'a', reverse: 's', right: 'd'};
  let guidanceView = null;
  let measurementTimer = null;
  let calibrationTimer = null;
  let calibratedOnRover = false;
  let stationaryCompass = false;
  let parameterCapability = null;
  let activeParameters = null;
  let pendingParameterApply = null;
  let traceRecordingSupported = false;
  let mediaRequested = null;
  let mediaSupported = false, fullSupported = false;
  const recButton = $('drive-rec');
  const allButton = $('drive-rec-all');
  function renderCapture(phase, detail) {
    for (const [button, mode, label] of [[recButton, 'video', 'traccia + LiDAR + USB 1'], [allButton, 'all', 'tutto']]) {
      const selected = mediaRequested === mode;
      button.disabled = !mediaSupported || (mode === 'all' && !fullSupported)
        || phase === 'closing' || (!!mediaRequested && !selected);
      button.setAttribute('aria-pressed', String(selected));
      button.textContent = !selected ? '● Registra ' + label
        : controlState === 'running' ? '■ Termina registrazione' : '✓ ' + (mode === 'all' ? 'Tutto' : 'Video') + ' alla partenza';
    }
    $('drive-rec-status').dataset.phase = phase;
    show('drive-rec-status', detail);
  }
  function toggleCapture(button, mode) {
    const next = mediaRequested ? null : mode;
    if (button.disabled || !sendControl('capture_set', {enabled: !!next, full: next === 'all'})) return;
    mediaRequested = next;
    const running = controlState === 'running';
    renderCapture(!next && running ? 'closing' : 'request', next
      ? (running ? 'Avvio registrazione…' : 'Registrazione predisposta. Parte con la riproduzione.')
      : (running ? 'Chiusura registrazione…' : 'Registrazione disattivata'));
  }
  recButton.onclick = () => toggleCapture(recButton, 'video');
  allButton.onclick = () => toggleCapture(allButton, 'all');
  let repeatLoop = false;
  const traceRecordings = [];
  let activeTraceSegment = null;
  let trailVisible = false;
  let recordedTraceSection = null;
  const peaksPerPage = 2;
  const replayNumber = new Intl.NumberFormat('it-IT', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  let presets = [];
  let savingPreset = false;
  const validationChecks = ['mission', 'fence', 'profile', 'rtk', 'rtcm', 'alignment'];

  let selection = null;
  let diagnostics = [];
  let diagnosticsSaved = true;
  if (shared) {
    try { selection = JSON.parse(sessionStorage.getItem(selectionKey)); } catch {}
  }
  if (drivePage) {
    try {
      const saved = JSON.parse(localStorage.getItem(diagnosticsKey));
      if (Array.isArray(saved)) diagnostics = saved;
    } catch {}
  }

  function missionDiagnostics() {
    return diagnostics.filter(entry => entry?.filename === selection?.filename && entry?.device === selection?.device);
  }

  function recordDiagnostics(data, requiredAction, attemptedAction = null, parameters = activeParameters) {
    if (!drivePage || !selection?.filename) return;
    const failedChecks = Object.fromEntries(Object.entries(data.checks ?? {})
      .filter(([, check]) => check?.ok === false));
    diagnostics = [...diagnostics, {
      ...data.diagnostics,
      filename: selection.filename, device: selection.device, geofence: selection.fence?.properties?.name,
      ended_at: new Date().toISOString(), kind: 'error', stop: data.detail, interruptions: data.interruptions,
      required_action: requiredAction, attempted_action: attemptedAction,
      parameters: data.diagnostics?.parameters ?? parameters, failed_checks: failedChecks,
      ...(data.timing ? {timing: data.timing} : {}),
      ...(data.presence ? {presence: data.presence} : {}),
    }];
    saveDiagnostics();
  }

  function saveDiagnostics() {
    try {
      localStorage.setItem(diagnosticsKey, JSON.stringify(diagnostics));
      diagnosticsSaved = true;
    } catch {
      diagnosticsSaved = false;
    }
    renderDiagnostics();
  }

  function renderDiagnostics() {
    const entries = missionDiagnostics();
    const history = entries.filter(entry => entry.exported).length;
    const pending = entries.length - history;
    const historyNote = history ? ` · ${history} nello storico` : '';
    $('replay-diagnostics-download').disabled = entries.length === 0;
    show('replay-diagnostics-status', !diagnosticsSaved ? 'Registro in memoria. Scaricalo prima di chiudere la pagina.'
      : entries.length ? `Registrazione errori automatica · ${pending} nuovi errori${historyNote}.`
        : 'Registrazione errori automatica attiva.');
  }

  function renderActiveParameters() {
    if (!parameterCapability) return;
    for (const [key, spec] of Object.entries(parameterCapability.fields)) {
      show('active-parameter-' + key, displayParameter(key, activeParameters?.[key] ?? spec.default));
    }
  }

  function displayParameter(key, value) {
    if (key === 'lidar_centering') return value === 1 ? 'Sì' : 'No';
    return key === 'speed_scale' ? Number((value * 100).toFixed(6)) : value;
  }

  function fillParameterDraft(values = {}, confirmed = false) {
    for (const [key, spec] of Object.entries(parameterCapability.fields)) {
      const input = $('parameter-' + key);
      if (key === 'lidar_centering') {
        input.checked = confirmed && values[key] === 1;
        continue;
      }
      input.value = displayParameter(key, values[key] ?? spec.default);
    }
    const slider = $('parameter-straight_pwm_pct');
    if (slider) {
      if (!confirmed) {
        const low = Math.max(+slider.min, Number($('parameter-pwm_min_pct')?.value || slider.min));
        const high = Math.min(+slider.max, Number($('parameter-pwm_max_pct')?.value || slider.max));
        slider.value = Math.max(low, Math.min(60, high));
      }
      updateStraightLabel(slider);
    }
  }

  function syncConfirmedParameters(values) {
    activeParameters = values;
    fillParameterDraft(values, true);
    renderActiveParameters();
    show('replay-parameters-status', 'Valori confermati dal Rover per questa corsa.');
  }

  function updateStraightLabel(input) {
    const target = input.valueAsNumber;
    const low = Math.max(+input.min, target - 10, Number($('parameter-pwm_min_pct')?.value || 0));
    const high = Math.min(+input.max, target + 10, Number($('parameter-pwm_max_pct')?.value || input.max));
    $('straight-target').textContent = target + '% · ' +
      (target < low || target > high ? 'fuori set' : low + '–' + high + '%');
  }

  function readParameterDraft() {
    const values = {};
    for (const key of Object.keys(parameterCapability.fields)) {
      const input = $('parameter-' + key);
      if (key === 'lidar_centering') {
        values[key] = Number(input.checked);
        continue;
      }
      if (!input.checkValidity()) {
        input.reportValidity();
        throw new Error(`${parameterLabels[key]} deve essere tra ${input.min} e ${input.max}.`);
      }
      if ((key === 'pwm_min_pct' || key === 'pwm_max_pct')
          && input.valueAsNumber !== parameterCapability.fields[key].default && !Number.isInteger(input.valueAsNumber)) {
        throw new Error(`${parameterLabels[key]} richiede una percentuale intera.`);
      }
      values[key] = key === 'speed_scale' ? input.valueAsNumber / 100 : input.valueAsNumber;
    }
    if (values.cruise_mps >= values.max_speed_mps) throw new Error('La crociera deve essere inferiore al limite del set.');
    if (values.pwm_min_pct > values.pwm_max_pct) throw new Error('Il PWM minimo deve essere al massimo pari al PWM massimo.');
    if (values.straight_pwm_pct > values.pwm_max_pct || values.straight_pwm_pct < values.pwm_min_pct)
      throw new Error('Regola la trazione sui rettilinei entro i limiti PWM del set.');
    return values;
  }

  function refreshParameterControls() {
    const editable = Boolean(parameterCapability) && controlSocket?.readyState === WebSocket.OPEN
      && ['idle', 'ready'].includes(controlState) && !runRequested && !manualBusy && !stepBusy;
    $('replay-parameters-apply').disabled = !editable || $('load').disabled;
    $('replay-preset-save').disabled = !editable || savingPreset;
    $('replay-preset').disabled = $('replay-preset-name').disabled = !editable;
    for (const input of $('replay-parameter-values').querySelectorAll('input')) {
      input.disabled = !editable || !input.name || !parameterCapability.fields[input.name];
    }
  }

  function renderPresets(items, selected = '') {
    presets = items;
    $('replay-preset').replaceChildren(new Option('Valori del profilo Rover', ''),
      ...items.map(item => new Option(item.name, item.name)));
    $('replay-preset').value = selected;
  }

  function setupParameters(capability, connected = false, previous = null) {
    const roverFields = {...capability?.fields, ...capability?.additional_fields};
    const lookahead = roverFields.lookahead_m;
    const fixedLookahead = Number.isFinite(capability?.fixed_lookahead_m) && !(lookahead?.min < lookahead?.max);
    if (fixedLookahead) delete roverFields.lookahead_m;
    parameterCapability = capability && {
      ...capability,
      fields: Object.fromEntries(Object.entries(roverFields).filter(([key]) => Object.hasOwn(parameterLabels, key))),
    };
    activeParameters = null;
    $('replay-parameters').hidden = false;
    const {fields = {}, limits} = parameterCapability ?? {};
    $('replay-fixed-lookahead').closest('tr').hidden = Boolean(fields.lookahead_m);
    show('replay-fixed-lookahead', fixedLookahead
      ? `${meters(capability.fixed_lookahead_m)} fisso` : connected ? 'Aggiorna il Rover' : '—');
    const table = $('replay-parameter-values');
    table.replaceChildren();
    for (const [key, title] of Object.entries(parameterLabels)) {
      const spec = fields[key];
      if (!spec) continue;
      const row = table.insertRow();
      const heading = document.createElement('th');
      heading.scope = 'row';
      const label = document.createElement('label');
      label.htmlFor = 'parameter-' + key;
      label.textContent = key === 'pivot_seconds' && capability?.pivot_progress_timeout
        ? 'Rotazione senza progresso (s)' : title;
      heading.append(label);
      row.append(heading);
      const active = row.insertCell();
      active.id = 'active-parameter-' + key;
      active.textContent = '—';
      const input = document.createElement('input');
      if (key === 'lidar_centering') {
        Object.assign(input, {id: label.htmlFor, name: key, type: 'checkbox', disabled: true});
        input.style.width = 'auto';
        const info = document.createElement('label');
        info.append(input, ' Solo proposta sui rettilinei · sterzo invariato');
        row.insertCell().append(info);
        input.onchange = () => show('replay-parameters-status', 'Conferma la modifica con Applica e valida.');
        continue;
      }
      Object.assign(input, {id: label.htmlFor, name: key, type: 'number',
        min: displayParameter(key, spec.min), max: displayParameter(key, spec.max),
        step: 'any', required: true, disabled: true});
      if (key === 'straight_pwm_pct') {
        input.type = 'range';
        input.step = '1';
        const cell = row.insertCell();
        const output = document.createElement('output');
        output.id = 'straight-target';
        output.htmlFor.add(input.id);
        cell.append(output);
        const panel = table.insertRow().insertCell();
        panel.colSpan = 3;
        panel.className = 'straight-control';
        const hint = document.createElement('small');
        hint.textContent = 'PWM ' + input.min + '–' + input.max + '% · ±10 punti sui rettilinei. '
          + 'Regola a Rover fermo, poi premi Applica e valida. Il valore resta fuori dai set salvati.';
        panel.append(input, hint);
        input.oninput = () => {
          updateStraightLabel(input);
          show('replay-parameters-status', 'Trazione da confermare con Applica e valida.');
        };
        continue;
      }
      if (key === 'pwm_min_pct' || key === 'pwm_max_pct') input.oninput = () => {
        const slider = $('parameter-straight_pwm_pct');
        if (slider) updateStraightLabel(slider);
      };
      row.insertCell().append(input);
    }
    $('replay-profile-limits').hidden = !limits;
    if (limits) {
      show('replay-profile-limits', `Profilo Rover · PWM ${limits.pwm_min}–${limits.pwm_max}% · `
        + `rampa ${limits.ramp_pct_per_s} punti PWM/s · margine minimo ${limits.clearance_m} m`);
    }
    if (!capability) {
      if (connected) show('replay-parameters-status', 'Il Rover non ha inviato i parametri. Verifica la versione e il profilo di bordo.');
      return;
    }
    show('replay-parameters-status', 'Modifica i valori a Rover fermo.');
    if (previous) {
      fillParameterDraft(previous, true);
      show('replay-parameters-status', 'Ultimi valori confermati. In attesa del recupero della corsa.');
    } else {
      fillParameterDraft();
      renderActiveParameters();
    }
    readHub(presetsUrl).then(data => renderPresets(data.presets)).catch(error => {
      show('replay-parameters-status', `Set HP non disponibili. ${error.message}`);
    });
  }

  function exportDiagnostics() {
    const entries = missionDiagnostics();
    if (!entries.length) return;
    const payload = entries.map(({exported, ...entry}) => entry);
    const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `diagnostica-${selection.filename}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    const exportedEntries = new Set(entries);
    diagnostics = diagnostics.map(entry => exportedEntries.has(entry) ? {...entry, exported: true} : entry);
    saveDiagnostics();
  }

  function startTraceSegment(resumed) {
    const rejoined = runSelection?.rejoin === true;
    let recording = resumed || rejoined ? runSelection?.recording : null;
    if (runSelection) runSelection.rejoin = false;
    const keepLayer = recording && recording === chosenRecordedTrace();
    const chooser = $('replay-trace-choice');
    if (!recording) {
      recording = {filename: selection.filename, device: selection.device, segments: []};
      const points = selectedTrace?.mission.points;
      if (points?.length > 1) recording.lapArea = new globalThis.ReplayLapArea(points, repeatLoop);
      const index = traceRecordings.push(recording) - 1;
      if (runSelection) runSelection.recording = recording;
      chooser.add(new Option(`Prova ${index + 1} · ${new Date().toLocaleTimeString('it-IT')}`, index));
      $('replay-trace-history').hidden = index === 0;
    }
    chooser.value = String(traceRecordings.indexOf(recording));
    recording.lapArea?.startSegment(rejoined);
    activeTraceSegment = {startedAt: Date.now() / 1000, resumed, rejoined, parameters: activeParameters,
      samples: [], stop: null, lapArea: recording.lapArea};
    recording.segments.push(activeTraceSegment);
    if (keepLayer) recordedTraceSection = null;
    renderRecordedTrace(!keepLayer);
  }

  function appendTraceSamples(samples = []) {
    if (!activeTraceSegment) return;
    const recorded = activeTraceSegment.samples;
    const selectedRecording = chosenRecordedTrace();
    const isSelected = selectedRecording?.segments.includes(activeTraceSegment);
    const plotLive = isSelected && mapChannel;
    const previousPeaks = activeTraceSegment.lapArea?.peaks;
    let areaChanged = false;
    if (plotLive && !trailVisible) renderRecordedTrace();
    for (const sample of samples) {
      const previous = recorded.at(-1);
      if (sample.sequence <= (previous?.sequence ?? -1)) continue;
      recorded.push(sample);
      const centering = sample.drive?.centering;
      if (centering) {
        const metres = centering.right_m;
        const text = Number.isFinite(metres) && metres !== 0
          ? Math.round(Math.abs(metres) * 100) + ' cm a ' + (metres > 0 ? 'destra' : 'sinistra')
          : centering.state;
        show('centering-status', 'LiDAR · proposta sul campione ' + sample.sequence + ' · ' + text);
      }
      if (activeTraceSegment.lapArea?.add(sample)) areaChanged = true;
      if (plotLive) plotTraceSample(sample, previous);
    }
    if (isSelected && areaChanged) renderLapArea(selectedRecording);
    if (isSelected && previousPeaks !== activeTraceSegment.lapArea?.peaks) renderTracePeaks(selectedRecording);
  }

  function finishTraceSegment(reason, expectedCount, lastPwm) {
    if (!activeTraceSegment) return;
    activeTraceSegment.stop = {timestamp: Date.now() / 1000, reason, last_pwm: lastPwm,
      missing_samples: Number.isInteger(expectedCount) ? expectedCount - activeTraceSegment.samples.length : null};
    activeTraceSegment = null;
    show('centering-status', '');
    renderRecordedTrace(false);
  }

  function chosenRecordedTrace() {
    return traceRecordings[$('replay-trace-choice').value];
  }

  function plotTraceSample(sample, previous, redraw = false) {
    if (!sample.fix_valid) {
      recordedTraceSection = null;
      return;
    }
    const start = !recordedTraceSection || !previous || sample.sequence !== previous.sequence + 1;
    if (!start && sample.fix_timestamp === previous.fix_timestamp) return;
    const point = {position: [sample.lat, sample.lon], start};
    recordedTraceSection = point;
    mapState.trail.push(point);
    if (!redraw) mapUpdate('point', point);
    $('replay-trace-legend').hidden = false;
  }

  function renderRecordedTrace(redraw = true) {
    const recording = chosenRecordedTrace();
    renderLapArea(recording);
    const segments = recording?.segments ?? [];
    const capturing = segments.includes(activeTraceSegment);
    const count = segments.reduce((total, segment) => total + segment.samples.length, 0);
    $('replay-trace-download').disabled = capturing || count === 0;
    $('replay-drive-download').disabled = capturing || count === 0;
    $('replay-trace-status').hidden = !traceRecordingSupported && !recording;
    if (capturing) show('replay-trace-status', 'Registrazione temporanea in corso.');
    else if (count) {
      const incomplete = segments.some(segment => segment.stop?.missing_samples !== 0);
      show('replay-trace-status', incomplete ? `${count} campioni ricevuti · registrazione parziale.`
        : `${count} campioni in memoria. Scarica la traccia per conservarla.`);
    } else show('replay-trace-status', 'La registrazione parte con Avvia riproduzione.');

    if (!redraw && trailVisible) {
      renderTracePeaks(recording);
      return;
    }
    mapState.trail = [];
    trailVisible = Boolean(mapChannel && recording);
    $('replay-trace-legend').hidden = true;
    if (!trailVisible) {
      mapUpdate('trail', []);
      renderTracePeaks(recording);
      return;
    }
    for (const {samples} of segments) {
      recordedTraceSection = null;
      let previous = null;
      for (const sample of samples) {
        plotTraceSample(sample, previous, true);
        previous = sample;
      }
    }
    mapUpdate('trail', mapState.trail);
    renderTracePeaks(recording);
  }

  function renderTracePeaks(recording) {
    const markers = [];
    const summary = recording?.lapArea;
    const peaks = summary?.peaks ?? [];
    $('replay-peaks').hidden = !peaks.length;
    $('replay-peak-legend').hidden = !mapChannel || !peaks.length;
    if (!peaks.length) return mapUpdate('peaks', []);
    const lastPage = Math.ceil(peaks.length / peaksPerPage) - 1;
    const page = Math.min(recording.peakPage ?? 0, lastPage);
    const first = page * peaksPerPage;
    const end = Math.min(first + peaksPerPage, peaks.length);
    $('replay-peaks-prev').disabled = page === 0;
    $('replay-peaks-next').disabled = page === lastPage;
    const count = first + 1 === end ? `${end} di ${peaks.length}` : `${first + 1}–${end} di ${peaks.length}`;
    if ($('replay-peaks-count').textContent !== count) show('replay-peaks-count', count);

    const list = $('replay-peaks-list');
    for (let index = first; index < end; index++) {
      const {lat, lon, progress, distance} = peaks[index];
      const lap = summary.cyclic ? Math.floor(progress / summary.length) : 0;
      const station = progress - lap * summary.length;
      const where = summary.cyclic ? `giro ${lap + 1}, m ${replayNumber.format(station)}`
        : `m ${replayNumber.format(station)}`;
      const label = `Picco ${index + 1} · ${replayNumber.format(distance * 100)} cm · ${where}`;
      const position = [lat, lon];
      markers.push({position, label});
      const row = list.children[index - first] ?? list.appendChild(document.createElement('li'));
      const button = row.firstElementChild ?? row.appendChild(document.createElement('button'));
      button.type = 'button';
      button.className = 'secondary';
      button.disabled = !mapChannel;
      if (button.textContent !== label) button.textContent = label;
      button.onclick = () => mapUpdate('peak', index - first);
    }
    while (list.children.length > end - first) list.lastElementChild.remove();
    mapUpdate('peaks', markers);
  }

  function changePeakPage(direction) {
    const recording = chosenRecordedTrace();
    const count = recording?.lapArea?.peaks.length ?? 0;
    if (!count) return;
    const last = Math.ceil(count / peaksPerPage) - 1;
    recording.peakPage = Math.max(0, Math.min(last, (recording.peakPage ?? 0) + direction));
    renderTracePeaks(recording);
  }

  function renderLapArea(recording) {
    const summary = recording?.lapArea;
    $('replay-lap-area').hidden = !summary?.cyclic;
    if (!summary?.cyclic) return;
    $('replay-lap-area-empty').hidden = summary.laps.size > 0;
    const list = $('replay-lap-area-list');
    let rowIndex = 0;
    for (const [index, lap] of summary.laps) {
      const row = list.children[rowIndex++] ?? list.appendChild(document.createElement('li'));
      const partial = lap.covered < summary.length - 1e-6
        ? ` · parziale, ${replayNumber.format(lap.covered)} di ${replayNumber.format(summary.length)} m` : '';
      const text = `Giro ${index + 1} · ${replayNumber.format(lap.area)} m²${partial}`;
      if (row.textContent !== text) row.textContent = text;
    }
    while (list.children.length > rowIndex) list.lastElementChild.remove();
  }

  function exportRecordedTrace() {
    const recording = chosenRecordedTrace();
    if (!recording || $('replay-trace-download').disabled) return;
    const lines = [];
    const append = row => lines.push(JSON.stringify(row) + '\n');
    recording.segments.forEach((segment, index) => {
      const part = index + 1;
      append({event: 'start', segment: part, timestamp: segment.startedAt, mission: recording.filename,
        device: recording.device, resumed: segment.resumed, ...(segment.rejoined ? {rejoined: true} : {}),
        parameters: segment.parameters});
      for (const sample of segment.samples) append({event: 'sample', segment: part, ...sample});
      append({event: 'stop', segment: part, ...segment.stop});
    });
    const url = URL.createObjectURL(new Blob(lines, {type: 'application/x-ndjson'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = `percorso-${recording.filename.replace(/\.json$/i, '')}-${Math.round(recording.segments[0].startedAt * 1000)}.jsonl`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function driveCsv(recording) {
    const fields = ['campione_utc','sx_m','dx_m','larghezza_m','scarto_dx_m','prua_dx_gradi',
      'supporto','rtk_dx_m','lidar_meno_rtk_m','eta_fix_ms','confronto','eta_lidar_ms','memoria_json',
      'metodo_rtk','ritardo_scansione_ms','dt_imu_ms','intervallo_fix_ms',
      'centraggio_stato','centraggio_proposto_dx_m'];
    const lines = ['traccia,segmento,sequenza,utc,durata_s,distanza_gps_m,progressiva_m,stato,pwm_slider_pct,pwm_obiettivo_pct,pwm_sx_pct,pwm_dx_pct,velocita_gps_m_s,limite_set_m_s,limite_applicato_m_s,rallentamento,pre_curva_o_fine,avviso,lat,lon,rtk,fix_valido,prua_gradi,errore_traccia_assoluto_m,campioni_mancanti_segmento,fine_segmento,' + fields.join(',')];
    const targets = new Set();
    const cell = value => {
      if (value == null) return '';
      if (typeof value !== 'string') return String(value);
      const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value;
      return '"' + safe.replaceAll('"','""') + '"';
    };
    let seconds = 0, distance = 0, first;
    recording.segments.forEach((segment, index) => {
      let prev;
      for (const s of segment.samples) {
        first ??= s.timestamp;
        const d = s.drive ?? {}, o = {...d.offsets, centraggio_stato:d.centering?.state,
          centraggio_proposto_dx_m:d.centering?.right_m};
        const pwm = d.slider_pct ?? segment.parameters?.straight_pwm_pct;
        if (pwm != null) targets.add(pwm);
        const dt = s.timestamp - prev?.timestamp;
        if (prev && s.sequence === prev.sequence + 1 && dt >= 0 && dt <= 1.5) {
          seconds += dt;
          if (prev.fix_valid && s.fix_valid && s.fix_timestamp > prev.fix_timestamp &&
              s.fix_timestamp - prev.fix_timestamp <= 1.5 &&
              [prev.lat,prev.lon,s.lat,s.lon].every(Number.isFinite)) {
            const rad = Math.PI / 180;
            distance += 6371000 * rad * Math.hypot(s.lat-prev.lat,
              (s.lon-prev.lon)*Math.cos((s.lat+prev.lat)*rad/2));
          }
        }
        const state = s.recovery || (s.phase !== 'traccia' ? s.phase :
          d.target_pct != null ? 'rettilineo' : Math.abs(d.curvature) > .01 ? 'curva' : 'traccia');
        lines.push([recording.filename,index+1,s.sequence,new Date(s.timestamp*1000).toISOString(),
          seconds.toFixed(3),distance.toFixed(3),s.progress_m,state,pwm,d.target_pct,s.pwm?.[0],s.pwm?.[1],
          d.gps_mps,d.limit_mps ?? segment.parameters?.max_speed_mps,d.ceiling_mps,d.slowdown,d.braking,
          d.alert,s.lat,s.lon,s.rtk_status,s.fix_valid,s.heading_deg,s.cross_track_error_m,
          segment.stop?.missing_samples ?? 'ignoto',segment.stop?.reason,...fields.map(key=>o[key])].map(cell).join(','));
        prev = s;
      }
    });
    const tag = targets.size === 1 ? [...targets][0] : targets.size ? 'variabile' : 'ND';
    const stamp = new Date(first*1000).toISOString().replaceAll(':','-');
    const name = recording.filename.replace(/\.json$/i,'').replace(/[^a-zA-Z0-9_-]/g,'_');
    return {name:'Guida_'+name+'_'+stamp+'_PWM'+tag+'.csv', text:lines.join('\r\n')+'\r\n'};
  }

  function exportDriveCsv() {
    const recording = chosenRecordedTrace();
    if (!recording || $('replay-drive-download').disabled) return;
    const csv = driveCsv(recording);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv.text], {type:'text/csv;charset=utf-8'}));
    link.download = csv.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }

  function selectedHistoryKey() {
    return historyLists.find(list => list.value)?.value || '';
  }

  function chosenMission() {
    return archivedMissions.find(item => missionUrl(item) === selectedHistoryKey());
  }

  function stored(key) { try { return localStorage.getItem(key); } catch { return null; } }
  function store(key, value) { try { localStorage.setItem(key, value); } catch { /* file:// may have opaque storage */ } }

  function show(id, value) { $(id).textContent = value == null ? '—' : String(value); }
  function showReason(detail, level = '', timing = null) {
    const reason = $('reason');
    clearInterval(reasonClock);
    reasonClock = null;
    reason.dataset.level = level;
    warningReason = level === 'warning';
    const label = level === 'alert' ? 'Alert' : level === 'warning' ? 'WARNING' : '';
    const message = detail ? [label, detail].filter(Boolean).join(' · ') : '—';
    if ($('reason-message').textContent !== message) show('reason-message', message);
    const started = performance.now();
    const format = seconds => Number(seconds).toLocaleString('it-IT', {minimumFractionDigits: 1, maximumFractionDigits: 1});
    const render = () => {
      const extra = [];
      const passed = level === 'alert' ? (performance.now() - started) / 1000 : 0;
      if (Number.isFinite(timing?.age_s) && timing.age_s >= 0) {
        const label = timing.kind === 'rtk' ? 'ultimo FIX' : 'ultima conferma';
        extra.push(`${label} ${format(timing.age_s + passed)} s fa`);
      }
      if (Number.isFinite(timing?.elapsed_s)) {
        const elapsed = timing.elapsed_s + passed;
        const label = Number.isFinite(timing.rtk_elapsed_s) ? 'presenza ' : '';
        extra.push(`${label}${format(elapsed)}${timing.limit_s ? ` / ${format(timing.limit_s)}` : ''} s`);
      }
      if (Number.isFinite(timing?.rtk_elapsed_s)) {
        extra.push(`GPS ${format(timing.rtk_elapsed_s + passed)} / ${format(timing.rtk_limit_s)} s`);
      }
      for (const timer of timing?.fault_timers ?? []) {
        extra.push(`${timer.label} ${format(timer.elapsed_s + passed)} / ${format(timer.limit_s)} s`);
      }
      show('reason-clock', extra.length ? ` · ${extra.join(' · ')}` : '');
    };
    render();
    if (level === 'alert' && (Number.isFinite(timing?.age_s) || Number.isFinite(timing?.elapsed_s)
        || timing?.fault_timers?.length)) {
      reasonClock = setInterval(render, 250);
    }
  }

  function showDriveAlert(detail, timing) {
    if (timing?.kind === 'rtk' && timing.state === 'FLOAT') detail = 'FLOAT · ricerca FIX';
    detail = reasonWithDistance(detail, timing?.checks);
    if (['Ingresso allineato e verificato.', 'Raccordo automatico in avanti verificato.'].includes(detail)) {
      liveReason = null;
      if (!roverLinkWarned) showReason(detail);
      return;
    }
    liveReason = detail ? {detail, timing} : null;
    if (!roverLinkWarned || timing?.kind === 'presence') showReason(detail, detail ? 'alert' : '', timing);
  }

  function reasonWithDistance(detail, checks) {
    const distance = checks?.track_error_m ?? checks?.approach_error_m ?? checks?.pivot_drift_m ?? checks?.fence;
    if (distance?.unit === 'm' && Number.isFinite(distance.actual)) {
      if (distance === checks.fence) detail = distance.actual < 0 ? 'Rover fuori geofence' : distance.detail;
      const limit = distance.max ?? distance.min;
      if (Number.isFinite(limit) && !detail.includes(meters(distance.actual))) {
        detail += ` · ${meters(distance.actual)} / ${meters(limit)}`;
      }
    }
    return detail;
  }
  function meters(value) { return value == null ? '—' : `${Number(value).toFixed(2)} m`; }
  function formatLateralError(value) {
    if (value == null || !Number.isFinite(Number(value))) return '—';
    const centimeters = Math.round(Number(value) * 100);
    return `${meters(centimeters / 100)} - ${centimeters} cm`;
  }
  function dateText(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return '—';
    const date = new Date(number > 1e12 ? number : number * 1000);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('it-IT');
  }
  function roverBase() {
    const url = new URL($('rover-url').value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) throw new Error('Usa un indirizzo http:// o https:// del Rover.');
    return url.origin;
  }
  function updateRoverPageLink() {
    try { $('rover-page').href = `${roverBase()}/riproduzione.html`; }
    catch { $('rover-page').removeAttribute('href'); }
  }
  function send(message) {
    if (ws?.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(message));
    return true;
  }
  function refreshReady() {
    $('load').disabled = !(selectedTrace && fence && !validating && (shared || ws?.readyState === WebSocket.OPEN))
      || (drivePage && !selection?.hub_selection)
      || (shared && (undoTrace.length > 0 || ['connecting', 'measuring', 'settling', 'preparing', 'running', 'stopping', 'reconnecting'].includes(controlState)));
    $('save-pc-fence').disabled = !fence;
    $('save-rover-fence').disabled = !(fence && (shared || ws?.readyState === WebSocket.OPEN));
    const editable = shared && geoMap && editedPoints?.length >= 2 && !validating && !savingTrace
      && !deletingTrace && controlState === 'idle';
    for (const id of ['trace-endpoint', 'trace-line-tool', 'trace-trim-tool', 'trace-close', 'trace-copy-name']) {
      $(id).disabled = !editable;
    }
    $('trace-undo').disabled = !editable || !undoTrace.length;
    $('trace-redo').disabled = !editable || !redoTrace.length;
    $('trace-save').disabled = !editable || !undoTrace.length;
    $('replay-resume').disabled = !canControl || controlState !== 'idle' || !resumeAvailable
      || manualBusy || stepBusy || deletingTrace || undoTrace.length > 0
      || runSelection?.trace !== selectedTrace || runSelection?.fence !== fenceSignature;
    if (manualBusy || stepBusy || manualConnecting || deletingTrace) $('load').disabled = true;
    $('measure-heading').disabled = manualBusy || stepBusy || manualConnecting || deletingTrace
      || ['connecting', 'measuring', 'settling', 'preparing', 'running', 'stopping', 'reconnecting'].includes(controlState);
    const connected = controlSocket?.readyState === WebSocket.OPEN;
    $('replay-join').disabled = $('load').disabled || !canControl || !nearbyJoinSupported || !connected
      || (!stationaryCompass && !calibratedOnRover) || controlState !== 'idle';
    const stepsConnected = stepSocket?.readyState === WebSocket.OPEN;
    $('manual-connect').disabled = !canControl || manualConnecting || (connected && stepsConnected) || controlState !== 'idle';
    if (!canTurn()) clearTurns();
    const manualReady = canControl && connected && manualSupported && (controlState === 'measuring'
      || (controlState === 'idle' && stepsConnected));
    for (const button of $('manual-directions').querySelectorAll('[data-drive]')) {
      button.disabled = !manualReady || (button.dataset.drive.startsWith('soft') && !canTurn()) || (manualBusy && button.dataset.drive !== manualRequested)
        || (controlState === 'measuring' && button.dataset.drive !== 'forward');
    }
    if (drivePage) {
      updateInstrumentInteraction();
      $('replay-stop').disabled = !manualBusy && !stepBusy
        && !['preparing', 'ready', 'running', 'stopping', 'reconnecting'].includes(controlState);
      refreshParameterControls();
    }
    for (const list of historyLists) list.disabled = savingTrace || deletingTrace;
    $('refresh').disabled = deletingTrace;
    $('delete-trace').disabled = !shared || !selectedHistoryKey() || savingTrace || deletingTrace || validating
      || manualBusy || stepBusy || controlState !== 'idle';
    if (management) {
      $('open-replay').disabled = !selectedTrace || !$('saved-fences').value
        || !fenceSignature || fenceSignature !== savedFenceSignature || validating
        || savingTrace || deletingTrace || undoTrace.length > 0;
    }
  }

  function connect() {
    const id = ++connectionId;
    if (ws) { ws.onclose = null; ws.close(); ws = null; }
    let base;
    try { base = roverBase(); }
    catch (error) { show('connection', error.message); refreshReady(); return; }
    if (base !== activeRoverBase) {
      activeRoverBase = base;
      roverHistory = [];
      if (selectedSource === 'Rover') clearTrace();
      renderHistoryList();
    }
    store('terminator_rover_url', base);
    updateRoverPageLink();
    const url = new URL(base);
    const protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    show('connection', 'Connessione in corso…');
    try { ws = new WebSocket(`${protocol}//${url.host}/ws`); }
    catch (error) { show('connection', error.message); refreshReady(); return; }
    ws.onopen = () => {
      if (id !== connectionId) return;
      show('connection', 'Rover connesso');
      show('history-status', 'Lettura dello storico Rover…');
      send({type: 'replay_history'});
      send({type: 'geofence_list'});
      refreshReady();
    };
    ws.onerror = () => { if (id === connectionId) show('connection', 'Rover non raggiungibile'); };
    ws.onclose = () => {
      if (id !== connectionId) return;
      hasLoaded = false;
      show('connection', 'Rover disconnesso');
      refreshReady();
      setTimeout(() => { if (id === connectionId) connect(); }, 2500);
    };
    ws.onmessage = event => {
      let data;
      try { data = JSON.parse(event.data); } catch { return; }
      if (data.type === 'replay_history_result') {
        roverHistory = Array.isArray(data.history) ? data.history : [];
        show('history-status', `${roverHistory.length} registrazioni sul Rover · ${pcFiles.size} file dal PC.`);
        if (selectedSource === 'Rover') selectedTrace = null;
        renderHistoryList();
      } else if (data.type === 'replay_trace_result') {
        if (data.request_id !== selectionRequest || $('history').value !== `rover:${data.filename}`) return;
        if (data.ok) setSelectedTrace(data.mission, 'Rover', data.filename);
        else show('trace-title', `Lettura non riuscita: ${data.detail || 'errore sconosciuto'}`);
      } else if (data.type === 'geofence_list_result') {
        const previous = $('saved-fences').value;
        const options = (Array.isArray(data.geofences) ? data.geofences : [])
          .map(item => new Option(`${item.filename} · ${dateText(item.modified_at)}`, item.filename));
        $('saved-fences').replaceChildren(...options);
        if (!options.length) $('saved-fences').append(new Option('Nessun geofence salvato sul Rover', ''));
        else if (options.some(option => option.value === previous)) $('saved-fences').value = previous;
      } else if (data.type === 'geofence_read_result') {
        if (data.ok) {
          importedFence = data.geofence;
          fenceOverride = true;
          $('fence-name').value = data.geofence.properties?.name || 'Geofence_1';
          readSelectedFence();
          show('fence-save-status', `Aperto dal Rover: ${data.filename}`);
        } else show('fence-save-status', `Apertura non riuscita: ${data.detail}`);
      } else if (data.type === 'geofence_save_result') {
        show('fence-save-status', data.ok
          ? `Salvato sul Rover: ${data.folder}/${data.filename}` : `Salvataggio sul Rover non riuscito: ${data.detail}`);
        if (data.ok) send({type: 'geofence_list'});
      } else if (data.type === 'replay_load_result') {
        show('message', data.detail);
        $('message').className = data.ok ? 'ok' : 'error';
        hasLoaded = Boolean(data.ok && data.mission);
        show('active-mission', hasLoaded ? `${data.mission} · ${data.points_count} punti · ${data.length_m} m` : '—');
      } else if (data.type === 'telemetry' && data.replay && hasLoaded) {
        const p = data.replay.preview;
        if (!p) return;
        showReason(p.reason);
        show('cross', formatLateralError(p.cross_track_error_m));
        show('clearance', meters(p.boundary_clearance_m));
        show('goal', meters(p.goal_distance_m));
        show('curvature', p.curvature_1pm == null ? '—' : `${p.curvature_1pm} 1/m`);
        show('target', p.target ? `${p.target.x_east_m} m est, ${p.target.y_north_m} m nord` : '—');
      }
    };
  }

  async function readHub(url, options) {
    const response = await fetch(url, { signal: AbortSignal.timeout(12000), ...options });
    if (response.status === 409) throw new Error('Perimetri modificati nel frattempo. Riprova il salvataggio.');
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }

  function missionUrl(item) {
    return `${archiveUrl}/${encodeURIComponent(item.device_id)}/mission?${new URLSearchParams({ filename: item.filename })}`;
  }

  function clearApproachPreview() {
    if (['preparing', 'ready', 'running'].includes(controlState)) {
      stopReplay('Configurazione cambiata. Valida di nuovo.');
    }
    mapUpdate('approach', null);
    show('approach-status', null);
    markCheck('position-check', null, 'Da validare');
    for (const name of validationChecks) markCheck('check-' + name, null, 'In attesa');
  }

  function markCheck(id, ok, detail) {
    const element = $(id);
    element.textContent = `${ok === true ? '✓' : ok === false ? '✗' : '○'} ${detail}`;
    element.className = ok === true ? 'ok' : ok === false ? 'error' : 'muted';
  }

  function renderChecks(checks = {}) {
    for (const name of validationChecks) {
      if (checks[name]) markCheck('check-' + name, checks[name].ok, checks[name].detail);
    }
    if (checks.position) markCheck('position-check', checks.position.ok, checks.position.detail);
    if (checks.orientation) {
      markCheck('orientation-check', checks.orientation.ok, checks.orientation.detail);
      markCheck('check-orientation', checks.orientation.ok, checks.orientation.detail);
    }
  }

  function renderGuidance(preview) {
    if (!preview) return;
    show('cross', formatLateralError(preview.cross_track_error_m));
    show('clearance', meters(preview.boundary_clearance_m));
    show('goal-label', preview.repeat_loop ? 'Distanza alla fine del giro'
      : preview.remaining_route_m == null ? 'Distanza dalla meta' : 'Traccia rimanente');
    show('goal', meters(preview.remaining_route_m ?? preview.goal_distance_m));
    show('curvature', preview.curvature_1pm == null ? '—' : `${preview.curvature_1pm} 1/m`);
    showLocalTarget(preview.target?.x_east_m, preview.target?.y_north_m);
  }

  function showLocalTarget(east, north) {
    show('target', Number.isFinite(east) && Number.isFinite(north)
      ? `${replayNumber.format(east)} m est, ${replayNumber.format(north)} m nord` : '—');
  }

  function renderLiveGuidance(view = {}) {
    const remaining = view.remaining_route_m ?? (view.phase === 'traccia' ? view.remaining_m : null);
    show('cross', formatLateralError(view.cross_track_error_m));
    show('clearance', meters(view.boundary_clearance_m));
    show('goal-label', remaining == null ? 'Distanza dalla meta'
      : view.repeat_loop ? 'Distanza alla fine del giro' : 'Traccia rimanente');
    show('goal', meters(remaining ?? view.goal_distance_m));
    show('curvature', view.curvature == null ? '—' : `${view.curvature} 1/m`);
    showLocalTarget(view.target?.[0], view.target?.[1]);
  }

  function drawApproach(segment, detail) {
    show('approach-status', detail);
    mapUpdate('approach', segment || null);
  }

  function confirmReplayExit(event) {
    event.preventDefault();
    event.returnValue = true;
  }

  function updateReplayExitConfirmation() {
    const recovering = reconnectRun && reconnectSince !== null
      && (reconnectLinkConfirmed || performance.now() - reconnectSince < presenceRecoveryMs);
    if (runRequested || runStarted || recovering) {
      window.addEventListener('beforeunload', confirmReplayExit);
    } else {
      window.removeEventListener('beforeunload', confirmReplayExit);
    }
  }

  function setControlState(state, detail) {
    controlState = state;
    updateReplayExitConfirmation();
    $('replay-start').disabled = state !== 'ready' || runRequested;
    $('replay-stop').disabled = !['preparing', 'ready', 'running', 'stopping', 'reconnecting'].includes(state);
    show('replay-drive-status', detail);
    show('replay-actuation', state === 'running' ? 'Riproduzione in corso'
      : state === 'reconnecting' ? 'Riconnessione · trazione in attesa'
      : state === 'stopping' ? 'Arresto richiesto' : 'Trazione automatica ferma');
    if (['ready', 'running'].includes(state) && !reconnectRun) showReason(null);
    if (state === 'running') liveReason = null;
    refreshReady();
  }

  function sendControl(type, data = {}) {
    if (controlSocket?.readyState !== WebSocket.OPEN) return false;
    controlSocket.send({type, ...data});
    return true;
  }

  function stopReplay(detail = 'Arresto richiesto al Rover') {
    pendingParameterApply = null;
    const reconnecting = reconnectSince !== null;
    cancelReconnect();
    runRequested = false;
    if (reconnecting && controlState === 'reconnecting') {
      sendControl('stop');
      setControlState('idle', detail);
      showReason('Arresto operatore', 'warning');
      return;
    }
    if (!['preparing', 'ready', 'running'].includes(controlState)) return;
    setControlState('stopping', detail);
    sendControl('stop');
  }

  function startManual(direction) {
    if (manualBusy || document.hidden || !document.hasFocus()) return;
    if (!sendControl('manual_arm', {direction})) return;
    manualRequested = direction;
    manualBusy = true;
    show('manual-status', 'Comando manuale in corso.');
    refreshReady();
    return true;
  }

  // Q/E retain the Rover step protocol. A/D steer only while held.
  const turns = new Map();
  let turn = 0, turnTimer;
  function canTurn() {
    return controlState === 'idle' && stepBusy && stepConfirmed && !runRequested && !manualBusy
      && stepSocket?.readyState === WebSocket.OPEN && controlSocket?.readyState === WebSocket.OPEN;
  }
  function updateTurn() {
    const values = new Set(turns.values());
    const direction = Number(values.has(1)) - Number(values.has(-1));
    if (direction === turn) return;
    clearInterval(turnTimer);
    turn = direction;
    if (stepSocket?.readyState === WebSocket.OPEN)
      stepSocket.send(JSON.stringify({type:'motor_turn',direction}));
    if (turn) turnTimer = setInterval(() => {
      if (!canTurn() || document.hidden || !document.hasFocus()) return clearTurns();
      stepSocket.send(JSON.stringify({type:'motor_turn_keepalive',direction:turn}));
    },100);
  }
  function clearTurns() {
    turns.clear();
    updateTurn();
  }
  function holdTurn(source, direction) {
    if (!canTurn() || document.hidden || !document.hasFocus()) return;
    turns.set(source, direction === 'softLeft' ? -1 : 1);
    updateTurn();
  }
  function releaseTurn(source) {
    if (turns.delete(source)) updateTurn();
  }

  function stopManual() {
    clearTurns();
    if (stepBusy && stepSocket?.readyState === WebSocket.OPEN) {
      stepConfirmed = false;
      stepSocket.send(JSON.stringify({type: 'stop', command_id: ++stepId}));
      show('manual-status', 'Arresto manuale richiesto.');
    }
    manualKey = null;
    if (!manualRequested) return;
    manualRequested = null;
    sendControl('manual_stop');
    show('manual-status', 'Arresto manuale richiesto.');
    refreshReady();
  }

  function sendManualStep(direction) {
    if (controlState !== 'idle' || stepSocket?.readyState !== WebSocket.OPEN
        || document.hidden || !document.hasFocus()) return;
    stepBusy = true;
    stepConfirmed = false;
    stepSocket.send(JSON.stringify({type: 'motor_step', cmd: manualSteps[direction], command_id: ++stepId}));
    calibratedOnRover = false;
    const orientationNote = stationaryCompass ? 'Da verificare alla validazione' : 'Ripeti la misura dopo la guida manuale';
    markCheck('orientation-check', null, orientationNote);
    markCheck('check-orientation', null, orientationNote);
    show('manual-status', 'Gradino richiesto al Rover…');
    refreshReady();
  }

  function connectManualSteps(url) {
    if (stepSocket && stepSocket.readyState !== WebSocket.CLOSING) return;
    clearTimeout(telemetryRetry);
    const supervisor = controlSocket;
    const socket = stepSocket = new WebSocket(url);
    let timeout = setTimeout(() => socket.close(), 4000);
    function clearTelemetry() {
      show('drive-sx', '—%');
      show('drive-dx', '—%');
      clearDriveRover();
    }
    function watchTelemetry() {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        if (stepSocket !== socket) return;
        clearTelemetry();
        // Never interrupt a manual step or replay a command to recover the display.
        if (!stepBusy) socket.close();
        else watchTelemetry();
      }, 4000);
    }
    const heartbeat = setInterval(() => {
      if (stepBusy && document.hasFocus() && !document.hidden && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({type: 'heartbeat'}));
      }
    }, 400);
    socket.onopen = () => {
      watchTelemetry();
      refreshReady();
    };
    socket.onclose = () => {
      clearTimeout(timeout);
      clearInterval(heartbeat);
      if (stepSocket !== socket) return;
      stepSocket = null;
      clearTelemetry();
      const manualInterrupted = stepBusy;
      stepBusy = stepConfirmed = false;
      if (controlSocket === supervisor && supervisor?.readyState === WebSocket.OPEN) {
        if (manualInterrupted) show('manual-status', 'Comandi manuali scollegati. Premi Collega Rover.');
        else {
          show('manual-status', 'Telemetria interrotta. Riconnessione in corso…');
          telemetryRetry = setTimeout(() => {
            if (controlSocket === supervisor && supervisor.readyState === WebSocket.OPEN && !stepSocket) {
              connectManualSteps(url);
            }
          }, telemetryDelay);
          telemetryDelay = Math.min(8000, telemetryDelay * 2);
        }
      }
      refreshReady();
    };
    socket.onmessage = event => {
      if (stepSocket !== socket) return;
      const data = JSON.parse(event.data);
      if (data.type === 'command_ack' && data.command_id === stepId && stepBusy) {
        stepConfirmed = data.accepted !== false;
        if (!stepConfirmed) {
          stepBusy = false;
          show('manual-status', data.detail);
          refreshReady();
        }
      } else if (data.type === 'telemetry') {
        watchTelemetry();
        if (telemetryDelay > 1000) {
          telemetryDelay = 1000;
          if ($('manual-status').textContent.startsWith('Telemetria interrotta')) show('manual-status', 'Telemetria ripristinata.');
        }
        const {left_pct, right_pct, driver_left_pct, driver_right_pct} = data.motors ?? {};
        show('drive-sx', Number.isFinite(driver_left_pct) ? `${driver_left_pct}%` : '—%');
        show('drive-dx', Number.isFinite(driver_right_pct) ? `${driver_right_pct}%` : '—%');
        updateDriveRover(data);
        if (!data.motors || !stepBusy || !stepConfirmed) return;
        stepBusy = Boolean(left_pct || right_pct || driver_left_pct || driver_right_pct);
        show('manual-status', stepBusy ? `Impostato SX ${left_pct}% · DX ${right_pct}%` : 'Comandi motore a zero.');
        refreshReady();
      }
    };
  }

  function cancelRoverLinkWarning() {
    clearTimeout(roverLinkTimer);
    roverLinkTimer = null;
  }

  function acknowledgeRoverTraffic() {
    cancelRoverLinkWarning();
    const hadWarning = roverLinkWarned;
    roverLinkWarned = false;
    if (hadWarning && controlState === 'running' && !warningReason) {
      if (liveReason) showDriveAlert(liveReason.detail, liveReason.timing);
      else showReason(null);
    }
  }

  function warnIfRoverSilent(detail) {
    if (roverLinkTimer !== null || roverLinkWarned) return;
    roverLinkTimer = setTimeout(() => {
      roverLinkTimer = null;
      roverLinkWarned = true;
      markCheck('check-link', false, 'Supervisione senza risposta');
      if (controlState === 'running' && !warningReason && liveReason?.timing?.kind !== 'presence') {
        showReason('Supervisione in attesa', 'alert', lastPresenceAnchor === null
          ? {elapsed_s: roverLinkDelayMs / 1000} : {kind: 'presence', age_s: (performance.now() - lastPresenceAnchor) / 1000});
      }
      show('rover-disconnect-detail', detail);
      const dialog = $('rover-disconnect-dialog');
      if (!dialog.open && controlState !== 'running' && reconnectSince === null) dialog.showModal();
    }, roverLinkDelayMs);
  }

  function cancelReconnect() {
    clearTimeout(reconnectTimer);
    clearTimeout(reconnectExpiryTimer);
    reconnectTimer = null;
    reconnectExpiryTimer = null;
    reconnectSince = null;
    reconnectAttemptAt = null;
    reconnectRun = false;
    reconnectLinkConfirmed = false;
  }

  function scheduleReconnect() {
    if (reconnectTimer !== null) return;
    const delay = Math.max(0, reconnectRetryMs - (performance.now() - reconnectAttemptAt));
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      if (reconnectSince === null || controlSocket) return;
      reconnectAttemptAt = performance.now();
      try {
        await connectControl();
      } catch {
        if (reconnectSince !== null && !controlSocket) {
          scheduleReconnect();
        }
      }
    }, delay);
  }

  function connectControl() {
    return new Promise((resolve, reject) => {
      const url = new URL('/ws', config.roverHttpsOrigin.replace(/^https:/, 'wss:'));
      const worker = new Worker('/replay-control-worker.js?v=6');
      const socket = {
        url: url.href,
        readyState: WebSocket.CONNECTING,
        send: command => worker.postMessage({kind: 'command', command}),
        close: () => closeControl(),
      };
      let capabilitiesReceived = false;
      let presenceRecovery = false;
      let tryAutoRestore = false;
      const previousResumeKey = runSelection && resumeKey;
      let nextResumeKey = null;
      let restoreAttempts = 0;
      lastPresenceAnchor = null;
      let restoreTimer = null;
      function requestRestore() {
        restoreAttempts++;
        sendControl('restore_resume', {key: previousResumeKey, reconnect: tryAutoRestore});
      }
      controlSocket = socket;
      show('replay-ping', null);
      function reportVisibility() {
        worker.postMessage({kind: 'visibility', visibility: document.visibilityState});
      }
      document.addEventListener('visibilitychange', reportVisibility);
      const timeout = setTimeout(() => socket.close(), 4000);
      function closeControl(incompatible = false) {
        if (socket.readyState === WebSocket.CLOSED) return;
        socket.readyState = WebSocket.CLOSED;
        document.removeEventListener('visibilitychange', reportVisibility);
        worker.terminate();
        if (controlSocket !== socket) {
          clearTimeout(timeout);
          clearTimeout(restoreTimer);
          reject(new Error('Connessione al Rover sostituita.'));
          return;
        }
        show('replay-ping', null);
        const recover = presenceRecovery && runRequested && !warningReason
          && (runStarted || reconnectLinkConfirmed);
        if (recover && reconnectLinkConfirmed) cancelReconnect();
        if (recover && reconnectSince === null) {
          reconnectSince = performance.now();
          reconnectAttemptAt = reconnectSince;
          reconnectRun = true;
          reconnectExpiryTimer = setTimeout(() => {
            updateReplayExitConfirmation();
            if (reconnectSince !== null) showReason('Collegamento interrotto · recupero automatico scaduto', 'warning');
          }, presenceRecoveryMs);
        }
        pendingParameterApply = null;
        clearTimeout(telemetryRetry);
        telemetryDelay = 1000;
        stepSocket?.close();
        finishTraceSegment('Collegamento interrotto');
        if (runStarted || runRequested || recoveryAttempt) {
          const detail = 'Collegamento interrotto prima del resoconto del Rover';
          recordDiagnostics({detail, checks: {link: {ok: false, detail}}},
            'reconnect', recoveryAttempt?.action, recoveryAttempt?.parameters);
          guidanceView?.update(null, 'Collegamento interrotto');
        }
        recoveryAttempt = null;
        runStarted = false;
        clearTimeout(timeout);
        clearTimeout(measurementTimer);
        clearTimeout(calibrationTimer);
        clearTimeout(restoreTimer);
        controlSocket = null;
        mediaSupported = fullSupported = false;
        renderCapture('warning', mediaRequested ? 'Connessione persa · verifica i file sul Rover' : 'Rover scollegato');
        renderLiveGuidance();
        headingMeasurement = null;
        calibratedOnRover = stationaryCompass = runRequested = pauseRequested = false;
        manualRequested = manualKey = null;
        manualSupported = manualBusy = nearbyJoinSupported = false;
        show('manual-status', 'Rover scollegato.');
        resumeAvailable = false;
        candidateRunSelection = null;
        markCheck('check-link', false, incompatible ? 'Software Rover da aggiornare' : 'WebSocket chiuso');
        if (capabilitiesReceived && !incompatible) {
          warnIfRoverSilent('La pagina non comunica con il Rover da almeno 2 secondi. Controlla Tailscale e riconnettiti prima di riprendere.');
        }
        markCheck('orientation-check', false, 'Misura da ripetere dopo la riconnessione');
        markCheck('position-check', null, 'Da rivalidare');
        show('replay-parameters-status', 'Ricollega il Rover per modificare i parametri.');
        if (reconnectSince !== null && !incompatible) {
          setControlState('reconnecting', 'Riconnessione al Rover…');
          if (!warningReason) showReason('Collegamento interrotto · riconnessione al Rover', 'alert',
            {elapsed_s: (performance.now() - reconnectSince) / 1000});
          if (recover) {
            connectControl().catch(scheduleReconnect);
          } else {
            scheduleReconnect();
          }
          reject(new Error('Collegamento Rover interrotto.'));
          return;
        }
        if (incompatible) cancelReconnect();
        if (!warningReason) showReason('Collegamento interrotto', 'warning');
        setControlState('idle', previousResumeKey || (runSelection && resumeKey)
          ? 'Collegamento interrotto. Premi Collega Rover per recuperare la ripresa.'
          : 'Collegamento interrotto. Ricollega il Rover e valida di nuovo.');
        show('replay-actuation', 'Collegamento interrotto');
        reject(new Error(incompatible ? 'Aggiorna il software del Rover e riprova.'
          : 'Controllo riproduzione non raggiungibile sul Rover.'));
      }
      function receiveControl(data) {
        if (data.state === 'capture_status') {
          if (['error', 'warning', 'saved'].includes(data.capture_phase) && mediaRequested) {
            mediaRequested = null;
            sendControl('capture_set', {enabled: false});
          }
          renderCapture(data.capture_phase, data.detail);
          return;
        }
        if (data.state === 'trace_samples') {
          appendTraceSamples(data.samples);
          return;
        }
        if (data.state === 'drive_alert') {
          if (controlState === 'running' || reconnectRun && controlState === 'preparing') {
            showDriveAlert(data.detail, data.timing);
          }
          return;
        }
        if (data.state === 'guidance_view') {
          if (['running', 'stopping'].includes(controlState) && data.view) {
            if (controlState === 'running') guidanceView?.update(data.view);
            renderLiveGuidance(data.view);
          }
          return;
        }
        acknowledgeRoverTraffic();
        if (data.state === 'capabilities') {
          capabilitiesReceived = true;
          clearTimeout(timeout);
          presenceRecovery = Number.isFinite(data.presence_recovery_s) && data.presence_recovery_s > 0;
          presenceRecoveryMs = presenceRecovery ? data.presence_recovery_s * 1000 : 0;
          if (presenceRecovery) sendControl('enable_presence_recovery');
          manualSupported = data.manual === true;
          nearbyJoinSupported = data.nearby_join === true;
          stationaryCompass = data.stationary_compass === true;
          traceRecordingSupported = data.trace_recording === true;
          mediaSupported = traceRecordingSupported && data.media_recording === true;
          fullSupported = mediaSupported && data.full_recording === true;
          if (!mediaSupported || (mediaRequested === 'all' && !fullSupported)) mediaRequested = null;
          if (mediaRequested) sendControl('capture_set', {enabled: true, full: mediaRequested === 'all'});
          renderCapture('idle', !fullSupported ? 'Aggiorna il Rover per abilitare Registra tutto'
            : mediaRequested ? 'Nuovo file alla ripresa' : 'Seleziona una registrazione prima di partire.');
          renderRecordedTrace();
          if (!traceRecordingSupported && !traceRecordings.length) {
            $('replay-trace-status').hidden = false;
            show('replay-trace-status', 'Aggiorna il Rover per registrare la traccia percorsa.');
          }
          nextResumeKey = typeof data.resume_key === 'string' ? data.resume_key : null;
          setupParameters(data.replay_parameters ?? null, true,
            previousResumeKey && nextResumeKey ? runSelection.confirmedParameters : null);
          connectManualSteps(socket.url);
          markCheck('check-link', true, 'Collegato via Tailscale');
          $('replay-heading-calibration').hidden = stationaryCompass;
          show('manual-status', manualSupported ? 'Rover collegato.' : 'Aggiorna il Rover per i comandi manuali.');
          tryAutoRestore = reconnectRun && presenceRecovery && reconnectSince !== null
            && performance.now() - reconnectSince < presenceRecoveryMs;
          if (previousResumeKey && nextResumeKey) requestRestore();
          else {
            resumeKey = nextResumeKey;
            if (reconnectSince !== null) {
              cancelReconnect();
              setControlState('idle', 'Rover ricollegato. Valida la traccia.');
            }
          }
          refreshReady();
          resolve(true);
        } else if (data.state === 'resume_restored') {
          if (previousResumeKey && parameterCapability && runSelection?.confirmedParameters && data.resume_available) {
            syncConfirmedParameters(runSelection.confirmedParameters);
          }
          if (data.resume_available && typeof data.resume_key === 'string') nextResumeKey = data.resume_key;
          if (data.reconnect && data.resume_available && reconnectRun && reconnectSince !== null) {
            resumeKey = nextResumeKey;
            resumeAvailable = true;
            recoveryAttempt = {action: 'resume', parameters: activeParameters};
            runRequested = true;
            sendControl('reconnect_resume', {record_trace: traceRecordingSupported});
            setControlState('preparing', 'Ricollegato. Verifica della posa ferma…');
            return;
          }
          if (data.reconnect && data.resume_available) {
            resumeKey = nextResumeKey;
            resumeAvailable = true;
            refreshReady();
            return;
          }
          if (tryAutoRestore && !data.resume_available) {
            if (restoreAttempts < 5 && reconnectSince !== null
                && performance.now() - reconnectSince < presenceRecoveryMs) {
              restoreTimer = setTimeout(requestRestore, 400);
              return;
            }
            tryAutoRestore = false;
            restoreAttempts = 0;
            requestRestore();
            return;
          }
          if (!data.resume_available && restoreAttempts < 5) {
            restoreTimer = setTimeout(requestRestore, 400);
            return;
          }
          resumeKey = nextResumeKey;
          resumeAvailable = data.resume_available === true;
          if (!resumeAvailable && previousResumeKey && runSelection?.confirmedParameters && parameterCapability) {
            show('replay-parameters-status', 'Corsa non recuperata. Controlla i valori e premi Applica e valida.');
          }
          if (reconnectSince !== null) {
            cancelReconnect();
            setControlState('idle', resumeAvailable ? 'Rover ricollegato. Riprendi la traccia.'
              : 'Rover ricollegato. Valida la traccia.');
            showReason('Connessione recuperata · ripresa automatica scaduta', 'warning');
          }
          showInterruptions(data.interruptions);
          if (controlState === 'idle' && runSelection?.trace === selectedTrace
              && runSelection?.fence === fenceSignature) {
            show('replay-drive-status', resumeAvailable
              ? 'Ultimo avanzamento recuperato. Premi Riprendi traccia per verificarlo.'
              : 'Il Rover non ha un punto di ripresa disponibile per questa corsa.');
          }
          refreshReady();
        } else if (data.state === 'manual_presence') {
          if (manualRequested && document.hasFocus() && !document.hidden) {
            sendControl('manual_hold', {challenge: data.challenge});
          }
        } else if (data.state === 'manual_stopped' || data.state === 'manual_blocked') {
          manualRequested = manualKey = null;
          manualBusy = false;
          show('manual-status', data.detail);
          refreshReady();
        } else if (data.state === 'presence') {
          if (Number.isFinite(data.last_valid_age_s)) {
            lastPresenceAnchor = performance.now() - data.last_valid_age_s * 1000;
          }
          if (['ready', 'running'].includes(controlState)) {
            warnIfRoverSilent('La pagina non riceve segnali di supervisione dal Rover da almeno 2 secondi. Controlla il collegamento.');
          }
        } else if (data.state === 'measuring' && controlState === 'connecting') {
          setControlState('measuring', data.detail);
          markCheck('orientation-check', null, 'Misura in corso');
          show('heading-measurement-status', 'Misura in corso per 10 s. Guida in avanti in rettilineo.');
          measurementTimer = setTimeout(() => {
            stopManual();
            setControlState('settling', 'Conferma della posa ferma…');
            sendControl('measure_finish');
            show('heading-measurement-status', 'Misura terminata. Ferma il Rover.');
          }, 10000);
        } else if (data.state === 'settling' && ['measuring', 'settling'].includes(controlState)) {
          setControlState('settling', data.detail);
          markCheck('orientation-check', null, 'In attesa di due FIX a motori fermi');
          show('heading-measurement-status', data.detail);
        } else if (data.state === 'measured' && ['measuring', 'settling'].includes(controlState)) {
          headingMeasurement = data.calibration;
          calibratedOnRover = true;
          markCheck('orientation-check', true, 'Orientamento acquisito a Rover fermo');
          markCheck('check-orientation', true, 'Riferimento GNSS acquisito, bussola da verificare');
          show('heading-measurement-status', `Riferimento GNSS acquisito · ${headingMeasurement.heading_deg.toFixed(1)}° da nord.`);
          clearTimeout(calibrationTimer);
          calibrationTimer = setTimeout(() => {
            calibratedOnRover = false;
            markCheck('orientation-check', false, 'Calibrazione scaduta');
            if (controlState === 'ready') stopReplay('Calibrazione scaduta. Ripeti la misura.');
          }, 120000);
          setControlState('idle', 'Valida con la posizione attuale del Rover.');
        } else if (data.state === 'blocked' || data.state === 'stopped') {
          const wasReconnecting = reconnectRun;
          cancelReconnect();
          liveReason = null;
          const parametersToApply = pendingParameterApply;
          const attempt = recoveryAttempt;
          recoveryAttempt = null;
          pendingParameterApply = null;
          candidateRunSelection = null;
          if (typeof data.resume_available === 'boolean') resumeAvailable = data.resume_available;
          const paused = pauseRequested && data.state === 'stopped'
            && data.detail === 'Arresto operatore' && resumeAvailable;
          pauseRequested = false;
          const detail = paused ? 'Traccia in pausa. Premi Riprendi traccia per continuare.' : data.detail;
          if (data.state === 'stopped') {
            finishTraceSegment(paused ? 'Pausa operatore' : data.detail, data.trace_sample_count, data.diagnostics?.last_pwm);
          }
          const expectedStop = ['Meta raggiunta', 'Arresto operatore', 'Arresto dalla teleoperazione'].includes(data.detail);
          if (paused || (data.state === 'stopped' && !expectedStop && (runStarted || runRequested))
              || (data.state === 'blocked' && attempt)) {
            const action = data.recovery_action ?? (resumeAvailable ? 'resume' : nearbyJoinSupported ? 'join_nearby' : null);
            recordDiagnostics(paused ? {...data, detail: 'Pausa operatore'} : data,
              action, attempt?.action, attempt?.parameters);
          }
          runStarted = false;
          showInterruptions(data.interruptions);
          renderChecks(data.checks);
          if (data.checks?.orientation?.ok === false) calibratedOnRover = false;
          if (controlState === 'preparing') {
            show('message', 'Validazione a bordo bloccata.');
            showReason(data.detail, wasReconnecting ? 'warning' : 'alert');
            if (parameterCapability) show('replay-parameters-status', data.detail);
          } else if (data.state === 'stopped') {
            guidanceView?.update(data.view, detail);
            if (data.view) renderLiveGuidance(data.view);
            markCheck('position-check', null, 'Da rivalidare prima di ripartire');
            const presence = data.checks?.presence;
            const age = presence?.actual;
            const limit = presence?.max;
            const timing = presence?.ok === false && Number.isFinite(age) && Number.isFinite(limit)
              ? ` · ultima conferma ${age} ms, limite ${limit} ms` : '';
            showReason(paused ? 'Pausa operatore' : reasonWithDistance(data.detail, data.checks) + timing,
              paused || data.detail === 'Meta raggiunta' ? '' : 'warning', data.timing);
            if (['Comando di presenza operatore scaduto', 'Collegamento di supervisione senza risposta',
                 'Connessione con l’operatore interrotta'].includes(data.detail)) {
              warnIfRoverSilent('Il Rover ha segnalato la perdita della supervisione. Verifica il collegamento e valida di nuovo a Rover fermo.');
            }
          }
          if (['connecting', 'measuring', 'settling'].includes(controlState)) {
            clearTimeout(measurementTimer);
            markCheck('orientation-check', false, 'Misura non completata');
            show('heading-measurement-status', data.detail);
          }
          runRequested = false;
          setControlState('idle', detail);
          if (parametersToApply && data.state === 'stopped' && data.detail === 'Arresto operatore') {
            validateSelection({nearby: nearbyJoinSupported, parameters: parametersToApply});
          } else if (parametersToApply) {
            show('replay-parameters-status', 'Validazione interrotta. Premi Applica e valida per riprovare.');
          }
        } else if (data.state === 'recovery_link' && reconnectRun) {
          clearTimeout(reconnectExpiryTimer);
          reconnectExpiryTimer = null;
          reconnectLinkConfirmed = true;
          show('replay-drive-status', data.detail);
        } else if (data.state === 'ready' && data.recovery_wait && reconnectRun) {
          show('replay-drive-status', data.detail);
        } else if (data.state === 'ready' && controlState === 'preparing') {
          recoveryAttempt = null;
          renderChecks(data.checks);
          const validation = data.validation;
          repeatLoop = validation?.repeat_loop === true;
          if (candidateRunSelection && !validation?.resumed) {
            runSelection = candidateRunSelection;
            resumeAvailable = false;
            $('replay-interruptions').hidden = true;
          }
          candidateRunSelection = null;
          if (validation) {
            if (parameterCapability && validation.parameters) {
              if (runSelection) runSelection.confirmedParameters = {...validation.parameters};
              syncConfirmedParameters(validation.parameters);
            }
            const loopNote = validation.repeat_loop ? ' · Anello in ripetizione continua' : '';
            show('message', `Validata a bordo · ${validation.points_count} punti · ${validation.length_m} m${loopNote}`);
            const radius = meters(validation.entry_radius_m);
            const note = ` · ingresso entro ${radius}`;
            let approachLabel = validation.resumed ? 'Raccordo di ripresa verificato'
              : validation.approach ? 'Raccordo rettilineo verificato' : 'Ingresso in traccia verificato';
            if (Number.isFinite(validation.join_progress_m)) {
              approachLabel = `Raccordo in avanti al metro ${meters(validation.join_progress_m)} della traccia`;
            }
            drawApproach(validation.approach, approachLabel + note);
            renderGuidance(validation.guidance);
          }
          setControlState('ready', data.detail);
          warnIfRoverSilent('La pagina non riceve segnali di supervisione dal Rover da almeno 2 secondi. Controlla il collegamento.');
        } else if (data.state === 'running') {
          if (data.trace_recording === true && !activeTraceSegment && selection?.filename) {
            startTraceSegment(data.trace_resumed === true);
          }
          if (controlState === 'ready' && runRequested) {
            cancelReconnect();
            runStarted = true;
            guidanceView?.reset();
            renderLiveGuidance();
            setControlState('running', data.detail);
            if (mediaRequested) renderCapture('request', 'Avvio registrazione…');
            warnIfRoverSilent('La pagina non riceve segnali di supervisione dal Rover da almeno 2 secondi. Controlla il collegamento.');
          }
        }
      }
      worker.onmessage = ({data}) => {
        if (controlSocket !== socket) return;
        if (data.kind === 'open') socket.readyState = WebSocket.OPEN;
        else if (data.kind === 'closed') closeControl(data.incompatible);
        else if (data.kind === 'ping') show('replay-ping', data.rttMs === null ? null : `${data.rttMs} ms`);
        else if (data.kind === 'status') receiveControl(data.status);
      };
      worker.onerror = worker.onmessageerror = () => closeControl();
      worker.postMessage({kind: 'connect', url: socket.url, protocol: replayProtocol,
        visibility: document.visibilityState});
    });
  }

  async function connectRover() {
    if (manualConnecting) return false;
    if (controlSocket?.readyState === WebSocket.OPEN) {
      connectManualSteps(controlSocket.url);
      return true;
    }
    manualConnecting = true;
    show('manual-status', 'Connessione al Rover…');
    refreshReady();
    try {
      return await connectControl();
    } catch (error) {
      show('manual-status', error.message);
      return false;
    } finally {
      manualConnecting = false;
      refreshReady();
    }
  }

  function showInterruptions(count) {
    if (count > 6) {
      show('replay-interruptions', `La corsa si è interrotta ${count} volte. Verifica gli arresti prima di riprendere.`);
      $('replay-interruptions').hidden = false;
    }
  }

  async function measureForReplay() {
    if (manualBusy || stepBusy || manualConnecting) return;
    if (['connecting', 'measuring', 'settling', 'stopping'].includes(controlState)) return;
    if (['preparing', 'ready', 'running'].includes(controlState)) {
      stopReplay('Arresto richiesto. Attendi prima di ripetere la misura.');
      return;
    }
    headingMeasurement = null;
    calibratedOnRover = false;
    clearTimeout(calibrationTimer);
    clearApproachPreview();
    setControlState('connecting', 'Connessione al controllo del Rover…');
    show('heading-measurement-status', 'Connessione al Rover…');
    try {
      if (controlSocket?.readyState !== WebSocket.OPEN) await connectControl();
      if (!sendControl('measure')) throw new Error('Collegamento con il Rover interrotto.');
    } catch (error) {
      setControlState('idle', error.message);
      markCheck('orientation-check', false, 'Rover irraggiungibile');
      show('heading-measurement-status', error.message);
    }
  }

  async function measureHeading() {
    headingMeasurement = null;
    clearApproachPreview();
    const button = $('measure-heading');
    button.disabled = true;
    try {
      const samples = [];
      const deadline = performance.now() + 10000;
      while (performance.now() < deadline) {
        show('heading-measurement-status', `Misura in corso · ${Math.ceil((deadline - performance.now()) / 1000)} s`);
        const { rover } = await readHub('/api/v1/map/state', { signal: AbortSignal.timeout(2500), cache: 'no-store' });
        if (rover.source !== 'live' || rover.rtk_status !== 'FIX'
            || !Number.isFinite(rover.age_seconds) || rover.age_seconds > 1.5
            || ![rover.lat, rover.lon, rover.last_seen].every(Number.isFinite)) {
          throw new Error('Serve un RTK FIX live per tutta la misura.');
        }
        if (samples.length === 0 || rover.last_seen > samples.at(-1).last_seen) samples.push(rover);
        const remaining = deadline - performance.now();
        if (remaining > 0) await new Promise(resolve => setTimeout(resolve, Math.min(500, remaining)));
      }
      if (samples.length < 5) throw new Error('Campioni GNSS insufficienti.');
      const first = samples[0];
      const toRadians = Math.PI / 180;
      const points = samples.map(({ lat, lon }) => [
        (lon - first.lon) * toRadians * R * Math.cos(first.lat * toRadians),
        (lat - first.lat) * toRadians * R
      ]);
      const [east, north] = points.at(-1);
      const length = Math.hypot(east, north);
      if (length < 1) throw new Error('Spostamento insufficiente: serve almeno un metro.');
      const deviation = Math.max(...points.map(([x, y]) => Math.abs(x * north - y * east) / length));
      if (deviation > 0.15) throw new Error('Spostamento non rettilineo: ripeti la misura.');
      const heading = (Math.atan2(east, north) / toRadians + 360) % 360;
      const last = samples.at(-1);
      headingMeasurement = { heading_deg: heading, lat: last.lat, lon: last.lon, fix_timestamp: last.last_seen };
      markCheck('orientation-check', true, 'Misura disponibile per l’anteprima');
      show('heading-measurement-status', `Orientamento stimato: ${heading.toFixed(1)}° da nord su ${meters(length)}.`);
    } catch (error) {
      markCheck('orientation-check', false, 'Misura non completata');
      show('heading-measurement-status', 'Misura interrotta. ' + error.message);
    } finally {
      button.disabled = false;
    }
  }

  async function loadSharedMissions(preferredFilename = null) {
    const request = ++archiveRequest;
    try {
      const data = await readHub(archiveUrl);
      if (request !== archiveRequest) return false;
      archivedMissions = data.recordings;
      const saved = archivedMissions.find(item => item.filename === preferredFilename);
      await renderHistoryList(true, saved);
      if (request === archiveRequest) {
        show('history-status', archivedMissions.length
          ? `${archivedMissions.length} tracce nell’archivio HP.`
          : 'Nessuna traccia su HP. Controlla l’archivio in Registrazioni.');
      }
      return Boolean(saved && selectedTrace?.filename === preferredFilename);
    } catch (error) {
      if (request === archiveRequest) show('history-status', 'Archivio missioni HP non disponibile: ' + error.message);
    } finally {
      updateDriveSelection();
    }
  }

  async function deleteSelectedTrace() {
    if ($('delete-trace').disabled) return;
    const key = selectedHistoryKey();
    const item = archivedMissions.find(entry => missionUrl(entry) === key);
    if (!item || !window.confirm(`Eliminare «${item.title}» dall’archivio HP?\n${item.filename}`)) return;
    deletingTrace = true;
    refreshReady();
    show('history-status', 'Eliminazione in corso…');
    try {
      await readHub(key, {method: 'DELETE', headers: {'X-Map-Action': 'delete-mission'}});
      archiveRequest++;
      archivedMissions = archivedMissions.filter(entry => missionUrl(entry) !== key);
      renderHistoryList(false);
      show('message', 'Seleziona una traccia.');
      showReason(null);
      show('history-status', `Traccia eliminata: ${item.filename}`);
    } catch (error) {
      show('history-status', 'Eliminazione non riuscita: ' + error.message);
    } finally {
      deletingTrace = false;
      refreshReady();
    }
  }

  function setSharedFenceSelection(id = '') {
    $('saved-fences').value = id;
    try {
      if (id) localStorage.setItem(replayGeofenceKey, id);
      else localStorage.removeItem(replayGeofenceKey);
    } catch (error) {
      console.warn('Selezione non condivisa con Mappa Live:', error);
    }
  }

  async function loadSharedFences({ openSelected = false } = {}) {
    const request = ++fenceRequest;
    try {
      const { collection } = await readHub(perimeterUrl);
      if (request !== fenceRequest) return;
      sharedFences = collection.features.filter(item => item.geometry?.type === 'Polygon' && item.geometry.coordinates.length === 1);
      const previous = management ? stored(replayGeofenceKey) : selection?.geofence;
      const options = sharedFences.map((item, index) => new Option(
        item.properties?.name || `Area ${index + 1}`,
        item.properties?.replay_id || 'geometry:' + JSON.stringify(item.geometry.coordinates)
      ));
      $('saved-fences').replaceChildren(new Option('Scegli un geofence', ''), ...options);
      if (options.some(option => option.value === previous)) {
        $('saved-fences').value = previous;
        if (openSelected) openSharedFence();
      } else if (previous || openSelected) {
        clearSharedFence();
      }
    } catch (error) {
      if (request === fenceRequest) show('fence-status', 'Archivio geofence HP non disponibile: ' + error.message);
    } finally {
      updateDriveSelection();
    }
  }

  function clearSharedFence() {
    if (management) setSharedFenceSelection();
    else $('saved-fences').value = '';
    importedFence = null;
    savedFenceSignature = null;
    fenceOverride = false;
    applyFence(null, 'Scegli un geofence dall’archivio HP.');
    updateDriveSelection();
  }

  function openSharedFence() {
    const feature = sharedFences[$('saved-fences').selectedIndex - 1];
    if (!feature) return clearSharedFence();
    try {
      importedFence = normalizeFence(feature);
      savedFenceSignature = JSON.stringify(importedFence);
      fenceOverride = true;
      localFenceSource = 'Geofence caricato dall’archivio HP.';
      $('fence-name').value = feature.properties?.name || 'Geofence_1';
      readSelectedFence();
      if (management) setSharedFenceSelection($('saved-fences').value);
      updateDriveSelection();
      refreshReady();
    } catch (error) {
      clearSharedFence();
      show('fence-status', 'Geofence non leggibile: ' + error.message);
    }
  }

  function renderHistoryList(selectFirst = true, preferred = null) {
    const previous = selectedHistoryKey();
    if (shared) {
      const groups = historyLists.map(() => []);
      for (const item of archivedMissions) {
        const group = management && /^cal/i.test(item.filename) ? 1 : 0;
        groups[group].push(new Option(`${item.title} · ${item.filename} · ${item.points} punti`, missionUrl(item)));
      }
      const saved = archivedMissions.find(item => item.filename === selection?.filename && item.device_id === selection?.device);
      const current = archivedMissions.find(item => missionUrl(item) === previous);
      const next = preferred || current || saved;
      const key = next ? missionUrl(next) : (management && selectFirst ? (groups[0][0] || groups[1][0])?.value : '');
      historyLists.forEach((list, i) => {
        const options = groups[i];
        list.replaceChildren(new Option(options.length ? 'Seleziona una traccia' : 'Nessuna traccia', ''), ...options);
        list.value = options.some(option => option.value === key) ? key : '';
      });
      if (selectedHistoryKey() !== previous || !selectedTrace) return selectHistory();
      return;
    }
    const roverGroup = document.createElement('optgroup');
    roverGroup.label = `Rover (${roverHistory.length})`;
    for (const item of roverHistory) {
      const label = item.error ? `${item.filename} · ${item.error}`
        : `${dateText(item.timestamp)} · ${item.mission} · ${item.points_count} punti · FIX ${item.fix_count} · motori ${item.motor_samples}`;
      const option = new Option(label, `rover:${item.filename}`);
      option.disabled = Boolean(item.error);
      roverGroup.append(option);
    }
    const pcGroup = document.createElement('optgroup');
    pcGroup.label = `PC (${pcFiles.size})`;
    for (const [key, file] of pcFiles) pcGroup.append(new Option(`${file.webkitRelativePath || file.name} · ${dateText(file.lastModified)}`, key));
    $('history').replaceChildren(roverGroup, pcGroup);
    const options = Array.from($('history').options).filter(option => !option.disabled && option.value);
    const next = options.some(option => option.value === previous) ? previous : options[0]?.value || '';
    $('history').value = next;
    if (!next) {
      clearTrace();
      show('trace-title', 'Nessuna registrazione disponibile.');
    } else if (next !== previous || !selectedTrace) {
      selectHistory();
    }
  }

  function clearTrace() {
    clearApproachPreview();
    selectedTrace = null;
    selectedSource = null;
    guidanceView?.reset();
    editedPoints = null;
    undoTrace.length = redoTrace.length = 0;
    setTraceTool(null, 'Seleziona una traccia.');
    show('trace-title', '');
    if (drivePage) mapUpdate('route', []);
    else if (geoMap && geoRoute) { geoMap.removeLayer(geoRoute); geoRoute = null; }
    refreshReady();
  }
  async function selectHistory() {
    const key = selectedHistoryKey();
    const request = ++selectionRequest;
    if (hasLoaded) send({type: 'replay_unload'});
    hasLoaded = false;
    show('active-mission', '—');
    clearTrace();
    if (!key) return;
    show('trace-title', 'Lettura della traccia…');
    if (shared) {
      const item = archivedMissions.find(entry => missionUrl(entry) === key);
      if (!item) return;
      try {
        const mission = await readHub(key);
        if (request === selectionRequest) setSelectedTrace(mission, 'Archivio HP', item.filename);
      } catch (error) {
        if (request === selectionRequest) show('trace-title', 'Traccia non leggibile dall’HP: ' + error.message);
      }
      return;
    }
    if (key.startsWith('rover:')) {
      if (!send({type: 'replay_read', filename: key.slice(6), request_id: request})) {
        show('trace-title', 'Rover non connesso. Imposta l’indirizzo e premi Connetti.');
      }
      return;
    }
    const file = pcFiles.get(key);
    if (!file) return;
    if (file.size > 5_000_000) { show('trace-title', 'File troppo grande (massimo 5 MB).'); return; }
    try {
      const mission = JSON.parse(await file.text());
      if (request === selectionRequest) setSelectedTrace(mission, 'PC', file.name);
    } catch (error) {
      if (request === selectionRequest) show('trace-title', `JSON non leggibile: ${error.message}`);
    }
  }

  function setSelectedTrace(mission, source, filename) {
    if (!mission || !Array.isArray(mission.points)) {
      show('trace-title', 'Il JSON non contiene una traccia con points.');
      return;
    }
    selectedTrace = {mission, filename};
    selectedSource = source;
    const valid = mission.points.filter(p => p?.lat != null && p?.lon != null
      && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon))
      && Math.abs(Number(p.lat)) <= 90 && Math.abs(Number(p.lon)) <= 180);
    drawGeoMap(valid);
    if (shared) {
      editedPoints = valid.length === mission.points.length ? valid : null;
      undoTrace.length = redoTrace.length = 0;
      $('trace-copy-name').value = `${String(mission.mission || filename.replace(/\.json$/i, '')).slice(0, 68)} modificata`;
      setTraceTool(null, editedPoints?.length >= 2 ? 'Scegli Linea, Ritaglia o Collega inizio-fine.'
        : 'Servono almeno due punti con coordinate valide.');
    }
    show('trace-title', valid.length ? '' : 'La traccia non contiene coordinate valide.');
    refreshReady();
  }

  function ensureMap() {
    if (geoMap) return true;
    if (!window.L) {
      show('map-status', shared ? 'Mappa non disponibile. Puoi scegliere un geofence già salvato su HP.'
        : 'Mappa non disponibile: controlla Internet. Puoi comunque importare un GeoJSON.');
      return false;
    }
    geoMap = L.map('geo-map', {scrollWheelZoom: true}).setView([45.9055, 12.438], 18);
    geoMap.attributionControl?.setPosition('bottomleft');
    geoMap.on('click', editTraceAt);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxNativeZoom: 18, maxZoom: 22, attribution: 'Tiles © Esri',
    }).addTo(geoMap);
    fenceLayers = L.featureGroup().addTo(geoMap);
    if (geoMap.pm) {
      geoMap.pm.setGlobalOptions({layerGroup: fenceLayers, snappable: true, snapDistance: 20});
      geoMap.on('pm:create', event => {
        const layer = event.layer;
        fenceLayers.clearLayers();
        fenceLayers.addLayer(layer);
        bindFenceEdits(layer);
        setFenceFromLayer(layer, 'Poligono disegnato sulla mappa.');
      });
      geoMap.on('pm:globaleditmodetoggled', event => {
        $('fence-edit').textContent = event.enabled ? 'Termina modifica' : 'Modifica vertici';
        if (!event.enabled) {
          const layer = fenceLayers.getLayers()[0];
          if (layer) setFenceFromLayer(layer, 'Geofence modificato sulla mappa.');
        }
      });
    } else show('map-status', shared ? 'Disegno non disponibile. Scegli un geofence salvato su HP.'
      : 'Disegno non disponibile. Puoi importare un GeoJSON.');
    return true;
  }
  function clearDriveRover() {
    clearTimeout(roverMarkerTimer);
    mapUpdate('rover', null);
    show('rover-map-status', 'Posizione GPS non disponibile');
  }

  function updateDriveRover({gps, imu, timestamp}) {
    const {lat, lon, fix_timestamp, rtk_status} = gps ?? {};
    const fixAge = timestamp / 1000 - fix_timestamp;
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180
        || !Number.isFinite(fix_timestamp) || !Number.isFinite(fixAge) || fixAge < 0 || fixAge > 1.5
        || (lat === 0 && lon === 0) || !rtk_status || rtk_status === 'NO FIX') {
      clearDriveRover();
      return;
    }
    show('rover-map-status', `${rtk_status} · ${lat.toFixed(7)}, ${lon.toFixed(7)}`);
    mapUpdate('rover', {
      position: [lat, lon],
      heading: imu?.source === 'WT9011DCL' ? imu.heading_deg : null,
      expires: Date.now() + roverLinkDelayMs
    });
    clearTimeout(roverMarkerTimer);
    roverMarkerTimer = setTimeout(clearDriveRover, roverLinkDelayMs);
  }

  function normalizeFence(value) {
    let feature = value;
    if (feature?.type === 'FeatureCollection') {
      const polygons = feature.features?.filter(item => item?.geometry?.type === 'Polygon') || [];
      if (polygons.length !== 1 || feature.features.length !== 1) throw new Error('Serve un solo poligono GeoJSON.');
      feature = polygons[0];
    }
    const geometry = feature?.type === 'Feature' ? feature.geometry : feature;
    if (geometry?.type !== 'Polygon' || !Array.isArray(geometry.coordinates)
        || geometry.coordinates.length !== 1 || !Array.isArray(geometry.coordinates[0])) {
      throw new Error('Serve un GeoJSON Polygon senza fori.');
    }
    const ring = geometry.coordinates[0].map(point => [Number(point[0]), Number(point[1])]);
    if (ring.length < 4 || ring.some(([lon, lat]) => !Number.isFinite(lon)
        || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90)) {
      throw new Error('Vertici del poligono non validi.');
    }
    if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push([...ring[0]]);
    if (ring.length > 1001) throw new Error('Il geofence ha troppi vertici.');
    if (new Set(ring.slice(0, -1).map(point => point.join(','))).size < 3) throw new Error('Servono tre vertici distinti.');
    const [originLon, originLat] = ring[0];
    const xy = ring.map(([lon, lat]) => [Math.PI / 180 * (lon - originLon) * R * Math.cos(Math.PI / 180 * (lat + originLat) / 2),
      Math.PI / 180 * (lat - originLat) * R]);
    const area = Math.abs(xy.slice(1).reduce((sum, point, i) => sum + xy[i][0] * point[1] - point[0] * xy[i][1], 0)) / 2;
    if (area < 1) throw new Error('Geofence troppo piccolo o degenerato.');
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const onSegment = (a, b, c) => Math.abs(cross(a, b, c)) < 1e-9
      && Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0])
      && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);
    const intersects = (a, b, c, d) => (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0)
      || onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
    for (let i = 0; i < xy.length - 1; i++) {
      for (let j = i + 2; j < xy.length - 1; j++) {
        if (i === 0 && j === xy.length - 2) continue;
        if (intersects(xy[i], xy[i + 1], xy[j], xy[j + 1])) throw new Error('Geofence auto-intersecante.');
      }
    }
    return {type: 'Feature', properties: {...(feature.properties || {})},
      geometry: {type: 'Polygon', coordinates: [ring]}};
  }
  function bindFenceEdits(layer) {
    layer.on('pm:edit', () => setFenceFromLayer(layer, 'Geofence modificato sulla mappa.'));
  }
  function setFenceFromLayer(layer, status) {
    try {
      layer.setStyle({color: '#f59e0b', weight: 4, fillOpacity: 0.15});
      importedFence = normalizeFence(layer.toGeoJSON());
      if (shared) setSharedFenceSelection();
      fenceOverride = true;
      localFenceSource = status;
      applyFence(importedFence, status, false);
    } catch (error) { show('fence-status', error.message); }
  }
  function showFenceOnMap(value) {
    if (drivePage) return mapUpdate('fence', value?.geometry ?? value);
    if (!ensureMap()) return;
    fenceLayers.clearLayers();
    if (!value) return;
    L.geoJSON(value, {style: {color: '#f59e0b', weight: 4, fillOpacity: 0.15}}).eachLayer(layer => {
      fenceLayers.addLayer(layer);
      bindFenceEdits(layer);
    });
    const bounds = fenceLayers.getBounds();
    if (bounds.isValid()) geoMap.fitBounds(bounds.pad(0.2), {maxZoom: 19});
  }
  function drawGeoMap(points, fit = true) {
    clearApproachPreview();
    if (drivePage) return mapUpdate('route', points.map(point => [Number(point.lat), Number(point.lon)]));
    if (!ensureMap() || !points.length) return;
    if (geoRoute) geoMap.removeLayer(geoRoute);
    const latlngs = points.map(point => [Number(point.lat), Number(point.lon)]);
    geoRoute = L.featureGroup([
      L.polyline(latlngs, {color: '#38bdf8', weight: 4, pmIgnore: true}),
      L.circleMarker(latlngs[0], {radius: 6, color: '#22c55e', fillOpacity: 1, pmIgnore: true}),
      L.circleMarker(latlngs[latlngs.length - 1], {radius: 6, color: '#f43f5e', fillOpacity: 1, pmIgnore: true}),
    ]).addTo(geoMap);
    if (fit) {
      const bounds = geoRoute.getBounds().pad(0.25);
      setTimeout(() => { geoMap.invalidateSize(); geoMap.fitBounds(bounds, {maxZoom: 19}); }, 0);
    }
    show('map-status', 'Traccia sulla mappa: verde partenza, rosso arrivo. Poligono arancione: geofence.');
  }

  function setTraceTool(tool, detail) {
    editTool = tool;
    for (const name of ['line', 'trim']) $('trace-' + name + '-tool').setAttribute('aria-pressed', tool === name);
    show('trace-editor-status', detail);
  }

  function waypoint(a, b, fraction) {
    return {
      lat: Number(a.lat) + fraction * (Number(b.lat) - Number(a.lat)),
      lon: Number(a.lon) + fraction * (Number(b.lon) - Number(a.lon)),
      kind: 'waypoint',
    };
  }

  function cutTrace(points, first, last) {
    const between = points.slice(first.index + 1, last.index + 1);
    const start = first.point || waypoint(points[first.index], points[first.index + 1], first.fraction);
    const end = last.point || waypoint(points[last.index], points[last.index + 1], last.fraction);
    return [start, ...between, end].filter((point, index, list) => !index
      || Number(point.lat) !== Number(list[index - 1].lat) || Number(point.lon) !== Number(list[index - 1].lon));
  }

  function projectOnTrace(points, click) {
    const xy = points.map(point => geoMap.project([point.lat, point.lon]));
    return xy.slice(1).flatMap((b, index) => {
      const a = xy[index];
      const dx = b.x - a.x, dy = b.y - a.y;
      const lengthSq = dx * dx + dy * dy;
      if (!lengthSq) return [];
      const fraction = Math.max(0, Math.min(1, ((click.x - a.x) * dx + (click.y - a.y) * dy) / lengthSq));
      const distance = Math.hypot(click.x - a.x - fraction * dx, click.y - a.y - fraction * dy);
      return distance <= 18 ? [{a, dx, dy, fraction, index, distance}] : [];
    });
  }

  function findCrossing(segments, click) {
    let best = null;
    for (let i = 0; i < segments.length; i++) {
      const a = segments[i];
      for (let j = i + 1; j < segments.length; j++) {
        const b = segments[j];
        if (b.index - a.index < 2) continue;
        const determinant = a.dx * b.dy - a.dy * b.dx;
        if (!determinant) continue;
        const x = b.a.x - a.a.x, y = b.a.y - a.a.y;
        const u = (x * b.dy - y * b.dx) / determinant;
        const v = (x * a.dy - y * a.dx) / determinant;
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        const distance = Math.hypot(click.x - a.a.x - u * a.dx, click.y - a.a.y - u * a.dy);
        if (distance <= 18 && (!best || distance < best.distance)) {
          best = {first: {index: a.index, fraction: u}, last: {index: b.index, fraction: v}, distance};
        }
      }
    }
    return best;
  }

  function addLine(points, endpoint, destination) {
    const origin = endpoint === 'start' ? points[0] : points.at(-1);
    const distance = geoMap.distance([origin.lat, origin.lon], [destination.lat, destination.lon]);
    if (distance < 0.01) {
      if (endpoint === 'join' && distance > 0) return [...points.slice(0, -1), waypoint(destination, destination, 0)];
      return points;
    }
    const count = Math.ceil(distance / 2);
    if (points.length + count > 10000) throw new Error('La linea supera il limite di 10.000 punti.');
    const line = Array.from({length: count}, (_, index) => waypoint(origin, destination, (index + 1) / count));
    if (endpoint === 'join') line[count - 1] = waypoint(destination, destination, 0);
    return endpoint === 'start' ? [...line.reverse(), ...points] : [...points, ...line];
  }

  function applyTraceEdit(points) {
    if (points === editedPoints) return show('trace-editor-status', 'Le estremità coincidono già.');
    if (points.length < 2) throw new Error('Il ritaglio deve lasciare almeno due punti.');
    undoTrace.push(editedPoints);
    redoTrace.length = 0;
    editedPoints = points;
    renderTraceEdit();
  }

  function renderTraceEdit() {
    drawGeoMap(editedPoints, false);
    show('trace-editor-status', undoTrace.length ? 'Bozza sulla mappa. Salva la copia prima di validare.' : 'Traccia originale ripristinata.');
    refreshReady();
  }

  function editTraceAt(event) {
    if (!editTool || $('trace-endpoint').disabled) return;
    const mode = $('trace-endpoint').value;
    try {
      if (editTool === 'line') {
        applyTraceEdit(addLine(editedPoints, mode, event.latlng));
        return;
      }
      const click = geoMap.project(event.latlng);
      const segments = projectOnTrace(editedPoints, click);
      if (mode === 'join') {
        const crossing = findCrossing(segments, click);
        if (!crossing) throw new Error('Clicca vicino a un incrocio della traccia.');
        const {first, last} = crossing;
        const point = waypoint(editedPoints[first.index], editedPoints[first.index + 1], first.fraction);
        applyTraceEdit(cutTrace(editedPoints, {...first, point}, {...last, point}));
        return;
      }
      const cut = segments.reduce((best, segment) => !best || segment.distance < best.distance ? segment : best, null);
      if (!cut) throw new Error('Clicca sulla traccia nel punto in cui vuoi tagliare.');
      const first = {index: 0, point: editedPoints[0]};
      const last = {index: editedPoints.length - 2, point: editedPoints.at(-1)};
      applyTraceEdit(mode === 'start' ? cutTrace(editedPoints, cut, last) : cutTrace(editedPoints, first, cut));
    } catch (error) {
      show('trace-editor-status', error.message);
    }
  }

  function closeTraceLoop() {
    geoMap.pm?.disableDraw();
    if (geoMap.pm?.globalEditModeEnabled()) geoMap.pm.disableGlobalEditMode();
    setTraceTool(null, '');
    try {
      const points = addLine(editedPoints, 'join', editedPoints[0]);
      if (points === editedPoints) {
        show('trace-editor-status', 'La traccia è già chiusa.');
      } else {
        applyTraceEdit(points);
        show('trace-editor-status', 'Arrivo collegato alla partenza. Premi Salva copia.');
      }
    } catch (error) {
      show('trace-editor-status', error.message);
    }
  }

  function activateTraceTool(tool) {
    const mode = $('trace-endpoint').value;
    if (tool === 'line' && mode === 'join') {
      closeTraceLoop();
      return;
    }
    geoMap.pm?.disableDraw();
    if (geoMap.pm?.globalEditModeEnabled()) geoMap.pm.disableGlobalEditMode();
    const detail = tool === 'line' ? 'Clicca sulla mappa per aggiungere un segmento dall’estremità scelta.'
      : mode === 'join' ? 'Clicca sull’incrocio per tenere il giro e tagliare le due code.'
      : 'Clicca sulla traccia nel punto di taglio. Verrà rimossa l’estremità scelta.';
    setTraceTool(editTool === tool ? null : tool, editTool === tool ? 'Strumento disattivato.' : detail);
  }

  async function saveEditedTrace() {
    const title = $('trace-copy-name').value.trim();
    if (!title) {
      show('trace-editor-status', 'Inserisci un nome per la copia.');
      $('trace-copy-name').focus();
      return;
    }
    savingTrace = true;
    refreshReady();
    const slug = title.normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60);
    const filename = `${slug || 'traccia'}_${crypto.randomUUID().slice(0, 8)}.json`;
    const copy = {mission: title, path_kind: 'edited', source_filename: selectedTrace.filename,
      timestamp: Date.now() / 1000, points: editedPoints};
    show('trace-editor-status', 'Salvataggio nell’archivio HP…');
    try {
      await readHub(archiveUrl + '/import?' + new URLSearchParams({filename}), {
        method: 'POST', headers: {'Content-Type': 'application/json', 'X-Map-Action': 'import-mission'},
        body: JSON.stringify(copy),
      });
      const loaded = await loadSharedMissions(filename);
      show('trace-editor-status', loaded ? 'Copia salvata e selezionata. Puoi validarla.'
        : `Copia ${filename} salvata. Aggiorna l’archivio per selezionarla.`);
    } catch (error) {
      show('trace-editor-status', 'Salvataggio non riuscito: ' + error.message);
    } finally {
      savingTrace = false;
      refreshReady();
    }
  }
  function applyFence(nextFence, status, updateMap = true) {
    const nextSignature = nextFence ? JSON.stringify(nextFence) : null;
    const changed = fenceSignature !== nextSignature;
    if (changed) clearApproachPreview();
    if (changed && fenceSignature !== null) {
      if (hasLoaded) send({type: 'replay_unload'});
      hasLoaded = false;
      show('active-mission', '—');
      showReason('Geofence cambiato: valida nuovamente la traccia.', 'alert');
    }
    fence = nextFence;
    fenceSignature = nextSignature;
    show('fence-status', status);
    if (updateMap && changed) showFenceOnMap(nextFence);
    refreshReady();
  }
  function readSelectedFence() {
    if (fenceOverride) { applyFence(importedFence, localFenceSource || 'Geofence scelto in questa pagina.'); return; }
    if (shared) return;
    try {
      const saved = stored('terminator_zones_geojson');
      const features = saved ? JSON.parse(saved)?.features : null;
      const polygons = Array.isArray(features) ? features.filter(item => item?.geometry?.type === 'Polygon') : [];
      const selectedId = stored('terminator_selected_geofence_id');
      const selected = (selectedId ? polygons.find(item => item.properties?.replay_id === selectedId) : null)
        || (polygons.length === 1 ? polygons[0] : null);
      if (selected) applyFence(normalizeFence(selected), `Area ${polygons.indexOf(selected) + 1} selezionata in Mappa Live.`);
      else if (polygons.length > 1) applyFence(null, 'Ci sono più aree: clicca quella desiderata in Mappa Live.');
      else applyFence(null, 'Nessun geofence in questo browser: selezionalo in Mappa Live o importa un GeoJSON.');
    } catch (error) { applyFence(null, `Geofence salvato non leggibile: ${error.message}`); }
  }

  async function addPcFiles(fileList) {
    let added = 0;
    for (const file of fileList) {
      if (!file.name.toLowerCase().endsWith('.json')) continue;
      const exists = [...pcFiles.values()].some(old => old.name === file.name && old.size === file.size && old.lastModified === file.lastModified && old.webkitRelativePath === file.webkitRelativePath);
      if (!exists) { pcFiles.set(`pc:${++pcSequence}`, file); added++; }
    }
    show('history-status', `${roverHistory.length} registrazioni sul Rover · ${pcFiles.size} file dal PC (${added} aggiunti).`);
    renderHistoryList();
  }

  $('rover-url').value = (location.protocol === 'http:' || location.protocol === 'https:')
    ? location.origin : stored('terminator_rover_url') || 'http://terminator.local:8080';
  updateRoverPageLink();
  $('rover-url').addEventListener('change', updateRoverPageLink);
  $('connect').onclick = connect;
  $('refresh').onclick = () => {
    if (shared) return loadSharedMissions();
    if (!send({type: 'replay_history'})) connect();
    else show('history-status', 'Aggiornamento dello storico Rover…');
  };
  for (const list of historyLists) {
    list.onchange = () => {
      for (const other of historyLists) {
        if (other !== list) other.value = '';
      }
      return selectHistory();
    };
  }
  $('delete-trace').onclick = deleteSelectedTrace;
  $('trace-endpoint').onchange = () => setTraceTool(null, 'Scegli Linea, Ritaglia o Collega inizio-fine.');
  $('trace-line-tool').onclick = () => activateTraceTool('line');
  $('trace-trim-tool').onclick = () => activateTraceTool('trim');
  $('trace-close').onclick = closeTraceLoop;
  $('trace-undo').onclick = () => {
    redoTrace.push(editedPoints);
    editedPoints = undoTrace.pop();
    renderTraceEdit();
  };
  $('trace-redo').onclick = () => {
    undoTrace.push(editedPoints);
    editedPoints = redoTrace.pop();
    renderTraceEdit();
  };
  $('trace-save').onclick = saveEditedTrace;
  if (!shared) {
    for (const id of ['pc-files', 'pc-folder']) $(id).onchange = async event => {
      const files = Array.from(event.target.files);
      event.target.value = '';
      await addPcFiles(files);
    };
    $('fence-file').onchange = async event => {
      const file = event.target.files[0];
      if (!file) return;
      try {
        if (file.size > 1_000_000) throw new Error('File troppo grande (massimo 1 MB)');
        importedFence = normalizeFence(JSON.parse(await file.text()));
        fenceOverride = true;
        localFenceSource = `Geofence importato: ${file.name}`;
        $('fence-name').value = importedFence.properties?.name || file.name.replace(/\.(geojson|json)$/i, '');
        readSelectedFence();
      } catch (error) { show('fence-status', `GeoJSON non leggibile: ${error.message}`); }
    };
  }
  $('use-map-fence').onclick = () => {
    $('fence-file').value = '';
    if (shared) return loadSharedFences({ openSelected: true });
    importedFence = null;
    fenceOverride = false;
    readSelectedFence();
  };
  $('fence-draw').onclick = () => {
    if (editTool) setTraceTool(null, 'Strumento traccia disattivato.');
    if (!ensureMap() || !geoMap.pm) return show('fence-status', shared
      ? 'Disegno non disponibile. Seleziona un geofence salvato.' : 'Disegno non disponibile. Importa un GeoJSON.');
    geoMap.pm.enableDraw('Polygon', {pathOptions: {color: '#f59e0b', weight: 4, fillOpacity: 0.15}});
    show('fence-status', 'Clicca sulla mappa per aggiungere vertici; clicca il primo per chiudere.');
  };
  $('fence-edit').onclick = () => {
    if (editTool) setTraceTool(null, 'Strumento traccia disattivato.');
    if (!fenceLayers?.getLayers().length || !geoMap?.pm) return show('fence-status', shared
      ? 'Apri un geofence salvato o disegnane uno.' : 'Disegna o importa prima un geofence.');
    geoMap.pm.toggleGlobalEditMode();
  };
  $('fence-clear').onclick = () => {
    if (shared) setSharedFenceSelection();
    fenceLayers?.clearLayers();
    importedFence = null;
    fenceOverride = true;
    localFenceSource = shared ? 'Nessun geofence. Disegna un poligono o aprine uno salvato.'
      : 'Nessun geofence. Disegna un poligono o importane uno.';
    applyFence(null, localFenceSource, false);
  };
  $('center-trace').onclick = () => {
    if (drivePage) mapUpdate('center');
    else if (geoMap && geoRoute) geoMap.fitBounds(geoRoute.getBounds().pad(0.25), {maxZoom:19});
    else show('map-status', 'Seleziona prima una traccia con coordinate GPS.');
  };
  $('refresh-fences').onclick = () => {
    if (shared) return loadSharedFences({openSelected: true});
    if (!send({type: 'geofence_list'})) connect();
  };
  $('open-rover-fence').onclick = () => {
    if (shared) return openSharedFence();
    const filename = $('saved-fences').value;
    if (!filename) return show('fence-save-status', 'Seleziona un file geofence dal Rover.');
    if (!send({type: 'geofence_read', filename})) show('fence-save-status', 'Rover non connesso.');
  };
  $('save-rover-fence').onclick = async () => {
    if (!fence) return;
    if (shared) {
      const button = $('save-rover-fence');
      button.disabled = true;
      try {
        const feature = normalizeFence(fence);
        feature.properties = { name: $('fence-name').value.trim() || 'Geofence', replay_id: crypto.randomUUID() };
        const { revision, collection } = await readHub(perimeterUrl);
        collection.features.push(feature);
        await readHub(perimeterUrl, {
          method: 'PUT', headers: {'Content-Type': 'application/json', 'X-Map-Action': 'save-perimeters'},
          body: JSON.stringify({ revision, collection })
        });
        await loadSharedFences();
        $('saved-fences').value = feature.properties.replay_id;
        openSharedFence();
        show('fence-save-status', 'Nuovo geofence salvato su HP.');
      } catch (error) {
        show('fence-save-status', 'Salvataggio su HP non riuscito: ' + error.message);
      } finally {
        refreshReady();
      }
      return;
    }
    if (!send({type: 'geofence_save', name: $('fence-name').value.trim() || 'Geofence', geofence: fence})) {
      show('fence-save-status', 'Rover non connesso.');
    } else show('fence-save-status', 'Salvataggio sul Rover in corso…');
  };
  $('save-pc-fence').onclick = async () => {
    if (!fence) return;
    const name = $('fence-name').value.trim() || 'Geofence';
    const feature = normalizeFence(fence);
    feature.properties.name = name;
    const slug = name.normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'Geofence';
    const filename = `${slug}_${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '')}_${Math.random().toString(36).slice(2, 8)}.geojson`;
    const content = JSON.stringify(feature, null, 2) + '\n';
    if (!window.showDirectoryPicker) {
      const url = URL.createObjectURL(new Blob([content], {type: 'application/geo+json'}));
      const link = document.createElement('a');
      link.href = url; link.download = filename; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return show('fence-save-status', `Scaricato ${filename}. Spostalo nella cartella Geofencing del progetto.`);
    }
    try {
      const root = await window.showDirectoryPicker({id: 'terminator-geofencing', mode: 'readwrite'});
      const folder = root.name === 'Geofencing' ? root
        : root.name === 'boyz-terminator-main' ? await root.getDirectoryHandle('Geofencing', {create: true}) : null;
      if (!folder) throw new Error('Seleziona boyz-terminator-main oppure la sua cartella Geofencing.');
      const handle = await folder.getFileHandle(filename, {create: true});
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      show('fence-save-status', `Salvato sul PC in Geofencing/${filename}`);
    } catch (error) {
      if (error.name !== 'AbortError') show('fence-save-status', `Salvataggio sul PC non riuscito: ${error.message}`);
    }
  };
  async function validateSelection({ nearby = false, parameters = activeParameters } = {}) {
    if (shared) {
      const item = chosenMission();
      if (!item || !fence || !selectedTrace || validating || (drivePage && !selection?.hub_selection)) return;
      const previousTrace = selectedTrace;
      const previousFence = fence;
      const calibration = headingMeasurement;
      if (['preparing', 'ready', 'running', 'stopping'].includes(controlState)) {
        stopReplay('Arresto richiesto. Attendi prima di ripetere la validazione.');
        return;
      }
      clearApproachPreview();
      showReason(null);
      for (const id of ['active-mission', 'cross', 'clearance', 'goal', 'curvature', 'target']) show(id, null);
      if (canControl) {
        show('active-mission', item.filename);
        if (controlSocket?.readyState !== WebSocket.OPEN) {
          show('message', 'Premi Collega Rover prima di validare la posa.');
          return;
        }
        if (!stationaryCompass && (!calibration || !calibratedOnRover)) {
          markCheck('position-check', null, 'Prima completa la misura GNSS a Rover fermo');
          show('message', 'Valida dopo la spunta verde accanto a Misura orientamento GNSS.');
          return;
        }
        // A fresh validation uses the displayed baseline, never an unapplied draft.
        const straight = parameterCapability?.fields.straight_pwm_pct;
        if (!parameters && straight) {
          const fields = parameterCapability.fields;
          const low = Math.max(straight.min, fields.pwm_min_pct?.default ?? straight.min);
          const high = Math.min(straight.max, fields.pwm_max_pct?.default ?? straight.max);
          parameters = {straight_pwm_pct: Math.max(low, Math.min(60, high))};
        }
        if (!sendControl(nearby ? 'join_nearby' : 'prepare', {
          hub_selection: selection.hub_selection, stationary_compass: stationaryCompass,
          record_trace: traceRecordingSupported,
          ...(parameterCapability && parameters ? {parameters} : {}),
        })) {
          markCheck('check-link', false, 'WebSocket chiuso');
          show('message', 'Collegamento interrotto. Ricollega il Rover e valida di nuovo.');
          return;
        }
        recoveryAttempt = nearby ? {action: 'join_nearby', parameters} : null;
        const recording = nearby && runSelection?.trace === previousTrace && runSelection.fence === fenceSignature
          ? runSelection.recording : null;
        candidateRunSelection = {trace: previousTrace, fence: fenceSignature, rejoin: Boolean(recording), recording};
        markCheck('position-check', null, 'Verifica a bordo in corso');
        setControlState('preparing', nearby ? 'Ricerca di un ingresso vicino e verifica del raccordo…'
          : 'Verifica di posa, sensori, profilo e geofence a bordo…');
        show('message', 'Validazione a bordo in corso…');
        return;
      }
      validating = true;
      $('load').disabled = true;
      show('message', 'Validazione con il Rover in corso…');
      try {
        const data = await readHub(archiveUrl + '/validate', {
          method: 'POST', headers: {'Content-Type': 'application/json', 'X-Map-Action': 'validate-replay'},
          body: JSON.stringify({
            device_id: item.device_id, filename: item.filename, geofence: previousFence,
            calibration, entry_radius_m: entryRadius
          })
        });
        if (previousTrace !== selectedTrace || previousFence !== fence || calibration !== headingMeasurement) {
          show('message', 'Traccia o geofence cambiati. Avvia una nuova validazione.');
          return;
        }
        show('message', data.ok ? `Geometria validata · ${data.points_count} punti · ${data.length_m} m` : data.detail);
        const preview = data.preview;
        if (data.ok && preview) {
          show('active-mission', item.filename);
          if (data.approach) {
            drawApproach(data.approach.segment, data.approach.reason);
          }
          showReason(preview.reason, preview.ready ? '' : 'alert');
          renderGuidance(preview);
        }
      } catch (error) {
        show('message', 'Validazione non riuscita. Verifica che il Rover sia acceso e raggiungibile.');
      } finally {
        validating = false;
        refreshReady();
      }
      return;
    }
    readSelectedFence();
    if (!selectedTrace || !fence || ws?.readyState !== WebSocket.OPEN) return;
    const message = {type: 'replay_load', filename: selectedTrace.filename, geofence: fence};
    if (selectedSource === 'PC') message.mission = selectedTrace.mission;
    send(message);
    show('message', 'Validazione in corso…');
  }

  $('load').onclick = () => validateSelection();
  $('replay-join').onclick = () => {
    if (!$('replay-join').disabled) validateSelection({ nearby: true });
  };
  $('unload').onclick = () => send({type: 'replay_unload'});
  window.addEventListener('focus', readSelectedFence);
  window.addEventListener('storage', event => {
    if (['terminator_zones_geojson', 'terminator_selected_geofence_id'].includes(event.key)) readSelectedFence();
  });

  function updateDriveSelection() {
    if (!drivePage) return;
    const item = chosenMission();
    show('drive-mission', selectedTrace && item
      ? item.title
      : 'Seleziona una missione in Gestione.');
  }

  function updateInstrumentInteraction() {
    const frame = $('lidar-frame');
    if (!frame) return;
    // Durante la guida Esc e Spazio devono restare disponibili alla plancia.
    const locked = controlState !== 'idle' || manualBusy || stepBusy || runRequested;
    for (const panel of [frame, $('rtk-frame')]) {
      if (locked && document.activeElement === panel) panel.blur();
      panel.inert = locked;
    }
    $('capture-frame').inert = locked;
    window.setCaptureLock?.(locked);
    window.setProfileLock?.(locked);
    window.setPerceptionLock?.(locked);
    $('lidar-reload').disabled = locked;
    $('lidar-readonly').hidden = !locked;
  }

  function setupDriveBoard() {
    setupParameters(null);
    document.body.classList.add('drive-page');
    $('replay-workspace').hidden = true;
    $('drive-nav').hidden = $('drive-board').hidden = false;
    const lidarLink = $('open-lidar');
    if (canControl && lidarLink) {
      lidarLink.href = new URL('/telemetro.html', config.roverHttpsOrigin).href;
      lidarLink.hidden = false;
    }
    $('drive-motors-layout').append($('replay-live-status'));
    $('drive-toolbar').append($('replay-stop'));
    $('drive-scroll').append($('fence-status'), $('replay-heading-calibration'), $('replay-live-actions'),
      $('replay-drive'));
    renderDiagnostics();
    $('replay-diagnostics-download').onclick = exportDiagnostics;
    $('replay-trace-choice').onchange = renderRecordedTrace;
    $('replay-peaks-prev').onclick = () => changePeakPage(-1);
    $('replay-peaks-next').onclick = () => changePeakPage(1);
    $('replay-trace-download').onclick = exportRecordedTrace;
    $('replay-drive-download').onclick = exportDriveCsv;
    $('replay-preset').onchange = event => {
      const preset = presets.find(item => item.name === event.target.value);
      $('replay-preset-name').value = preset?.name ?? '';
      fillParameterDraft(preset?.parameters);
    };
    $('replay-preset-save').onclick = async () => {
      const name = $('replay-preset-name').value.trim();
      if (!name) {
        show('replay-parameters-status', 'Inserisci un nome per il set.');
        $('replay-preset-name').focus();
        return;
      }
      try {
        const parameters = readParameterDraft();
        delete parameters.straight_pwm_pct;
        delete parameters.lidar_centering;
        savingPreset = true;
        refreshParameterControls();
        const data = await readHub(presetsUrl, {
          method: 'PUT', headers: {'Content-Type': 'application/json', 'X-Map-Action': 'save-replay-preset'},
          body: JSON.stringify({name, parameters}),
        });
        renderPresets(data.presets, name);
        show('replay-parameters-status', 'Set salvato su HP. Premi Applica e valida per usarlo.');
      } catch (error) {
        show('replay-parameters-status', error.message);
      } finally {
        savingPreset = false;
        refreshParameterControls();
      }
    };
    $('replay-parameters-apply').onclick = () => {
      try {
        const parameters = readParameterDraft();
        if (controlState === 'ready') {
          stopReplay('Chiudo la validazione precedente prima di applicare il nuovo set…');
          pendingParameterApply = parameters;
        } else {
          validateSelection({nearby: nearbyJoinSupported, parameters});
        }
        show('replay-parameters-status', 'Verifica del set da parte del Rover…');
      } catch (error) { show('replay-parameters-status', error.message); }
    };
    $('guidance-center').onclick = () => guidanceView?.center();
    $('guidance-zoom-in').onclick = () => guidanceView?.zoomBy(1.25);
    $('guidance-zoom-out').onclick = () => guidanceView?.zoomBy(1 / 1.25);
    $('drive-guide').addEventListener('wheel', event => {
      if (!guidanceView || event.ctrlKey) return;
      event.preventDefault();
      guidanceView.zoomBy(event.deltaY < 0 ? 1.12 : 1 / 1.12);
    }, {passive: false});
    $('drive-map-center').onclick = () => $('center-trace').click();

    window.setupCockpit();
    window.setupCapturePanel?.();
    window.setupProfilePanel?.(() => {
      if (canControl) { stopManual(); stopReplay(); }
    });
    setupMapPanel();
    guidanceView = setupGuidancePanel();
    updateInstrumentInteraction();
    const keys = {forward:'W', left:'Q', reverse:'S', right:'E', softLeft:'A', softRight:'D'};
    for (const button of $('manual-directions').querySelectorAll('[data-drive]')) {
      button.setAttribute('aria-label', button.textContent);
      button.textContent += ' · ' + keys[button.dataset.drive];
    }
  }

  const workspace = $('replay-workspace');
  const divider = $('pane-divider');
  const minSettingsWidth = Number(divider.getAttribute('aria-valuemin'));
  const maxSettingsWidth = Number(divider.getAttribute('aria-valuemax'));
  let settingsWidth = 50;
  let dragOffset = 0;

  function resizePanels(width) {
    settingsWidth = Math.min(maxSettingsWidth, Math.max(minSettingsWidth, Math.round(width)));
    const dividerShare = divider.offsetWidth * settingsWidth / 100;
    workspace.style.setProperty('--settings-width', `calc(${settingsWidth}% - ${dividerShare}px)`);
    divider.setAttribute('aria-valuenow', settingsWidth);
  }

  divider.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    divider.focus({preventScroll: true});
    dragOffset = event.clientX - divider.getBoundingClientRect().left;
    divider.setPointerCapture(event.pointerId);
    divider.dataset.dragging = '';
  });
  divider.addEventListener('pointermove', event => {
    if (!divider.hasPointerCapture(event.pointerId)) return;
    const bounds = workspace.getBoundingClientRect();
    resizePanels(100 * (event.clientX - bounds.left - dragOffset) / (bounds.width - divider.offsetWidth));
  });
  divider.addEventListener('lostpointercapture', () => { delete divider.dataset.dragging; });
  divider.addEventListener('dblclick', () => resizePanels(50));
  divider.addEventListener('keydown', event => {
    const widths = {ArrowLeft: settingsWidth - 3, ArrowRight: settingsWidth + 3,
      Home: minSettingsWidth, End: maxSettingsWidth};
    if (!Object.hasOwn(widths, event.key)) return;
    event.preventDefault();
    resizePanels(widths[event.key]);
  });

  if (drivePage) setupDriveBoard();
  if (!drivePage && ensureMap()) {
    new ResizeObserver(() => geoMap.invalidateSize({debounceMoveend: true})).observe($('geo-map'));
  }
  if (shared) {
    $('saved-fences').onchange = openSharedFence;
    $('replay-heading-calibration').hidden = management || Boolean(canControl);
    $('trace-editor').hidden = false;
    $('measure-heading').onclick = canControl ? measureForReplay : measureHeading;
    $('approach-label').hidden = $('approach-status').hidden = false;
    for (const id of ['replay-rover-connect', 'save-pc-fence', 'unload']) $(id).hidden = true;
    $('replay-archive').hidden = false;
    show('replay-mode', 'Scegli una traccia e prepara il geofence. La validazione usa la posizione attuale del Rover.');
    $('replay-drive').hidden = management;
    if (management) {
      document.title = 'Gestione tracce · Terminator';
      show('page-title', 'Gestione tracce');
      show('replay-mode', 'Scegli la traccia e il geofence da validare sull’Hub.');
      for (const id of ['load', 'position-check', 'replay-live-status']) $(id).hidden = true;
      show('history-label', 'Tracce da ripetere');
      $('calibration-column').hidden = false;
      $('open-replay').hidden = $('management-status').hidden = false;
      show('management-status', 'Scegli una traccia e un geofence salvato.');
      show('open-replay', 'Valida e vai a Riproduzione');
      $('open-replay').onclick = async () => {
        const item = chosenMission();
        const feature = sharedFences[$('saved-fences').selectedIndex - 1];
        if (!item || !feature || $('open-replay').disabled) return;
        const confirmedTrace = selectedTrace;
        const confirmedFence = fence;
        validating = true;
        refreshReady();
        show('management-status', 'Verifica della traccia e del geofence in corso…');
        try {
          const result = await readHub(archiveUrl + '/selection', {
            method: 'POST',
            headers: {'Content-Type': 'application/json', 'X-Map-Action': 'approve-replay-selection'},
            body: JSON.stringify({filename: item.filename, device_id: item.device_id, geometry: feature.geometry}),
          });
          if (selectedTrace !== confirmedTrace || fence !== confirmedFence) {
            throw new Error('La selezione è cambiata. Valida di nuovo.');
          }
          if (!result.ok || !result.hub_selection) throw new Error(result.detail || 'Selezione non approvata.');
          sessionStorage.setItem(selectionKey, JSON.stringify({
            filename: item.filename, device: item.device_id,
            fence: confirmedFence, hub_selection: result.hub_selection,
          }));
          location.assign('riproduzione.html');
        } catch (error) {
          show('management-status', error.message);
        } finally {
          validating = false;
          refreshReady();
        }
      };
    }
    if (canControl) {
      $('manual-connect').onclick = connectRover;
      const directionButtons = Object.fromEntries([...$('manual-directions').querySelectorAll('[data-drive]')]
        .map(button => [button.dataset.drive, button]));
      const manualDirections = {w:'forward', q:'left', s:'reverse', e:'right', a:'softLeft', d:'softRight'};
      const editing = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
      function pressManual(direction) {
        if (controlState === 'measuring') return startManual(direction);
        if (controlState === 'idle') sendManualStep(direction);
        return false;
      }
      for (const button of Object.values(directionButtons)) {
        const direction = button.dataset.drive;
        if (direction.startsWith('soft')) {
          button.onpointerdown = event => {
            if (!event.isPrimary || event.button !== 0 || button.disabled) return;
            event.preventDefault();
            button.setPointerCapture(event.pointerId);
            holdTurn(event.pointerId,direction);
          };
          button.onpointerup = button.onpointercancel = button.onlostpointercapture =
            event => releaseTurn(event.pointerId);
          button.onkeydown = event => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (!event.repeat && !button.disabled) holdTurn(button,direction);
          };
          button.onkeyup = event => { if (event.key === 'Enter') releaseTurn(button); };
          button.onblur = () => releaseTurn(button);
          continue;
        }
        button.onpointerdown = event => {
          if (!event.isPrimary || event.button !== 0 || button.disabled) return;
          event.preventDefault();
          button.setPointerCapture(event.pointerId);
          pressManual(button.dataset.drive);
        };
        button.onpointerup = button.onpointercancel = button.onlostpointercapture = () => {
          if (manualRequested === button.dataset.drive) stopManual();
        };
        button.onkeydown = event => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          if (!event.repeat && !button.disabled) pressManual(button.dataset.drive);
        };
        button.onkeyup = event => {
          if (event.key === 'Enter' && manualRequested === button.dataset.drive) stopManual();
        };
        button.onblur = () => {
          if (manualRequested === button.dataset.drive) stopManual();
        };
      }
      $('replay-start').onclick = () => {
        if (controlState !== 'ready' || runRequested || document.hidden || !document.hasFocus()) return;
        if (!sendControl('start')) return;
        runRequested = true;
        setControlState('ready', 'Avvio richiesto…');
      };
      $('replay-resume').onclick = () => {
        if ($('replay-resume').disabled || document.hidden || !document.hasFocus()) return;
        if (!sendControl('resume', {stationary_compass: stationaryCompass, record_trace: traceRecordingSupported})) {
          resumeAvailable = false;
          setControlState('idle', 'Collegamento interrotto.');
          return;
        }
        recoveryAttempt = {action: 'resume', parameters: activeParameters};
        runRequested = true;
        setControlState('preparing', 'Verifica della posa ferma e del raccordo di ripresa…');
        show('message', 'Verifica della ripresa in corso…');
      };
      $('replay-stop').onclick = () => { stopManual(); stopReplay(); };
      function driveKeyDown(event) {
        if (event.code === 'Escape') {
          stopManual();
          stopReplay();
          return;
        }
        if (event.isComposing || event.target.closest(editing)) return;
        const key = event.key.toLowerCase();
        if (Object.hasOwn(manualDirections, key)) {
          if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
          const direction = manualDirections[key];
          if (!directionButtons[direction].disabled) {
            event.preventDefault();
            if (event.repeat) return;
            if (direction.startsWith('soft')) holdTurn(event.code || key,direction);
            else if (pressManual(direction)) manualKey = event.code;
          }
          return;
        }
        if (event.code !== 'Space') return;
        const replayActive = runRequested || controlState === 'running';
        const replayButton = event.target.closest('#manual-directions button, #replay-start, #replay-resume, #replay-join');
        if (replayActive || manualBusy || stepBusy || pauseRequested || replayButton) event.preventDefault();
        if (event.repeat) return;
        stopManual();
        if (!replayActive) return;
        pauseRequested = true;
        stopReplay('Pausa richiesta al Rover…');
      }
      function driveKeyUp(event) {
        releaseTurn(event.code || event.key.toLowerCase());
        if (event.code === manualKey) stopManual();
      }
      window.addEventListener('keydown', driveKeyDown);
      window.addEventListener('keyup', driveKeyUp);
      if (drivePage) window.setupManualPanel?.({
        keyDown: driveKeyDown, keyUp: driveKeyUp, stop: stopManual,
        canMount: () => !manualBusy && !stepBusy && !runRequested && controlState === 'idle'
      });
      window.addEventListener('focusin', event => {
        if (!event.target.closest(editing)) return;
        if (manualKey) stopManual();
      });
      window.addEventListener('blur', stopManual);
      window.addEventListener('pagehide', () => {
        clearTurns();
        cancelReconnect();
        runRequested = false;
        stepSocket?.close();
        controlSocket?.close();
      });
      document.addEventListener('visibilitychange', () => { if (document.hidden) stopManual(); });
    } else {
      show('replay-drive-status', 'Controllo Rover via Tailscale indisponibile su questo indirizzo.');
      show('replay-actuation', 'Solo anteprima');
      if (drivePage) window.setupManualPanel?.();
    }
    show('refresh', 'Aggiorna archivio HP');
    $('delete-trace').hidden = false;
    show('load', 'Valida con la posizione attuale del Rover');
    show('use-map-fence', 'Carica un’area della Mappa Live');
    show('save-rover-fence', 'Salva come nuovo geofence su HP');
    show('fence-save-status', 'Il geofence viene aggiunto ai perimetri condivisi della Mappa Live.');
    show('replay-fence-label', 'Geofence salvati su HP');
    if (drivePage) {
      if (selection?.hub_selection && selection.fence) {
        try {
          const approved = normalizeFence(selection.fence);
          applyFence(approved, `Geofence di riproduzione: ${approved.properties?.name || 'approvato in Gestione'}`);
        } catch (error) {
          show('fence-status', error.message);
        }
      } else {
        show('fence-status', 'Torna a Gestione per scegliere e validare il geofence.');
      }
    }
    Promise.all([
      loadSharedMissions(),
      management && loadSharedFences({openSelected: true}),
      canControl && connectRover(),
    ]).then(([, , connected]) => {
      updateDriveSelection();
      if (drivePage && mapState.route.length) mapUpdate('center');
      if (connected && stationaryCompass && controlState === 'idle' && !$('load').disabled) {
        validateSelection({nearby: nearbyJoinSupported});
      }
    });
  } else {
    $('local-trace-import').hidden = $('local-fence-import').hidden = false;
    show('replay-actuation', 'Solo anteprima');
    readSelectedFence();
    connect();
  }
})();
