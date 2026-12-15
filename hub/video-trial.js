export const milliseconds = value => Math.round(value * 10) / 10;

const $ = id => document.getElementById(id);

export function createDiagnosticHistory({transport, onReset, logSettings}) {
  const limit = 20_000;
  let started = performance.now();
  let startedIso = new Date().toISOString();
  let records = [];
  let count = 0;

  function log(type, values = {}, time = performance.now()) {
    records[count % limit] = {elapsed_ms: milliseconds(time - started), type, ...values};
    count++;
  }

  function report() {
    const offset = Math.max(0, count - limit);
    return {
      schema: `terminator-video-${transport}-diagnostics-v1`, started_at: startedIso,
      exported_at: new Date().toISOString(), discarded_events: offset,
      events: Array.from({length: count - offset}, (_, i) => records[(offset + i) % limit]),
    };
  }

  $('network-path').onchange = () => logSettings('tailscale_path');
  $('reset-diagnostics').onclick = () => {
    started = performance.now();
    startedIso = new Date().toISOString();
    records = [];
    count = 0;
    onReset();
    logSettings('new_measurement');
  };
  $('download-diagnostics').onclick = () => {
    const data = report();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], {type: 'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = `diagnostica-video-${transport}-${data.exported_at.replaceAll(':', '-')}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return {log};
}

export function createDriveControls({origin, freshVideo, log, stepDrive = false, onMotors = () => {},
  updateSettings = () => {}, allowProbe = () => true}) {
  const protocol = stepDrive ? 'terminator-webrtc-drive-v1' : 'terminator-video-drive-v1';
  const buttons = [...document.querySelectorAll('[data-drive]')];
  const held = new Map();
  const turns = new Set(['a', 'd']);
  const steps = new Map([['w', 'w'], ['s', 's'], ['q', 'a'], ['e', 'd']]);
  let control, retry, timeout;
  let retryMs = 500;
  let active = true;
  let turn = 0;
  let presenceSeen = 0;
  let lastReady = null;
  let probeLast = -Infinity;
  let probeNonce;
  let nextNonce = 0;
  let commandSequence = 0;
  let stepActive = false;
  let lastStepId;

  const hasDriveIntent = () => stepActive || held.size > 0;
  const open = () => control?.readyState === WebSocket.OPEN;
  function send(message) {
    if (open()) control.send(JSON.stringify(message));
  }

  function ready() {
    return active && !document.hidden && document.hasFocus() && freshVideo() &&
      open() && presenceSeen > 0 && performance.now() - presenceSeen < 1200;
  }

  function update() {
    const enabled = ready();
    if (enabled !== lastReady) {
      lastReady = enabled;
      $('drive-status').textContent = enabled ? 'Radiocomando pronto' : 'Radiocomando in attesa di video e controllo aggiornati';
    }
    $('stop').disabled = !open();
    for (const button of buttons) button.disabled = !enabled;
    updateSettings(hasDriveIntent());
  }

  function stop(message, globalStop = false) {
    if (globalStop || hasDriveIntent()) {
      send({type: globalStop ? 'stop' : 'release'});
      log('drive_release', {reason: message});
    }
    held.clear();
    stepActive = false;
    lastStepId = undefined;
    turn = 0;
    update();
    $('drive-status').textContent = message;
  }

  function refresh() {
    if (hasDriveIntent() && !ready()) stop('Radiocomando in attesa di video e controllo aggiornati');
    else update();
  }

  function resetProbe() {
    probeLast = -Infinity;
    probeNonce = undefined;
    $('control-rtt').textContent = '—';
  }

  function probe(now) {
    if (!active || !open() || !allowProbe()) return;
    if (probeNonce !== undefined) {
      if (now - probeLast < 5000) return;
      log('ping_timeout', {channel: 'control'}, now);
      $('control-rtt').textContent = 'Timeout';
      probeNonce = undefined;
    }
    if (now - probeLast < 3000) return;
    probeLast = now;
    probeNonce = ++nextNonce;
    send({type: 'diagnostic_ping', nonce: probeNonce});
  }

  function connect() {
    clearTimeout(retry);
    if (!active || control || !origin) return;
    const url = new URL('/ws', origin);
    url.protocol = 'wss:';
    presenceSeen = 0;
    resetProbe();
    const socket = new WebSocket(url, protocol);
    control = socket;
    timeout = setTimeout(() => socket.close(), 6000);
    socket.onopen = () => {
      if (socket.protocol !== protocol) {
        socket.close();
        if (stepDrive) $('drive-status').textContent = 'Aggiorna il servizio Rover per i comandi a gradini.';
      }
      else log('connection', {channel: 'control', state: 'open'});
    };
    socket.onmessage = ({data}) => {
      if (socket !== control) return;
      const message = JSON.parse(data);
      if (message.type === 'gcs_presence') {
        clearTimeout(timeout);
        timeout = setTimeout(() => socket.close(), 3000);
        retryMs = 500;
        refresh();
        presenceSeen = performance.now();
        send({type: 'gcs_hold', challenge: message.challenge, held: ready() && hasDriveIntent()});
        update();
      } else if (message.type === 'diagnostic_pong' && probeNonce !== undefined && message.nonce === probeNonce) {
        const now = performance.now();
        const rtt = milliseconds(now - probeLast);
        probeNonce = undefined;
        $('control-rtt').textContent = `${rtt} ms`;
        log('ping', {channel: 'control', rtt_ms: rtt}, now);
      } else if (message.type === 'drive_blocked' || (message.type === 'command_ack' && message.accepted === false)) {
        stop(message.detail);
      } else if (message.type === 'command_ack' && stepDrive && message.command_id === lastStepId) {
        if (message.left_pct === 0 && message.right_pct === 0) stepActive = false;
      } else if (message.type === 'telemetry' && message.motors) {
        onMotors(message.motors);
      }
    };
    socket.onclose = ({code}) => {
      if (socket !== control) return;
      control = null;
      presenceSeen = 0;
      clearTimeout(timeout);
      resetProbe();
      onMotors(null);
      log('connection', {channel: 'control', state: 'closed', code});
      stop('Radiocomando scollegato · riconnessione automatica…');
      if (active) {
        retry = setTimeout(connect, retryMs);
        retryMs = Math.min(retryMs * 2, 8000);
      }
    };
  }

  function updateTurn() {
    const keys = new Set(held.values());
    const direction = Number(keys.has('d')) - Number(keys.has('a'));
    if (direction === turn) return;
    turn = direction;
    send({type: 'motor_turn', direction});
  }

  function press(input, key) {
    if (!ready() || held.has(input)) return;
    held.set(input, key);
    $('drive-status').textContent = 'Radiocomando pronto';
    update();
    if (turns.has(key)) updateTurn();
    else {
      const commandId = String(++commandSequence);
      if (stepDrive) {
        stepActive = true;
        lastStepId = commandId;
      }
      send({type: 'motor_step', cmd: steps.get(key), command_id: commandId});
      if (turn) send({type: 'motor_turn', direction: turn});
    }
  }

  function release(input) {
    if (!held.delete(input)) return;
    updateTurn();
    if (!stepDrive && ![...held.values()].some(key => steps.has(key))) send({type: 'release'});
    update();
  }

  for (const button of buttons) {
    button.onpointerdown = event => {
      if (event.button !== 0) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      press(event.pointerId, button.dataset.drive);
    };
    button.onpointerup = button.onlostpointercapture = event => release(event.pointerId);
    button.onpointercancel = event => {
      if (stepDrive && held.has(event.pointerId)) stop('Radiocomando fermato · pressione interrotta');
      else release(event.pointerId);
    };
  }
  $('stop').onclick = () => stop('STOP inviato al Rover', true);
  window.addEventListener('keydown', event => {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.code === 'Escape' || (event.code === 'Space' && !event.target.matches?.('select'))) {
      event.preventDefault();
      if (!event.repeat) stop('STOP inviato al Rover', true);
      return;
    }
    const key = event.key.toLowerCase();
    if (event.target.matches?.('input, textarea, select, [contenteditable]') || !(steps.has(key) || turns.has(key))) return;
    event.preventDefault();
    if (!event.repeat) press(event.code, key);
  });
  window.addEventListener('keyup', event => release(event.code));
  window.addEventListener('blur', () => stop('Radiocomando disabilitato · finestra senza focus'));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop('Radiocomando disabilitato · scheda nascosta');
  });
  window.addEventListener('pagehide', () => {
    active = false;
    clearTimeout(retry);
    clearTimeout(timeout);
    stop('Radiocomando disabilitato');
    const socket = control;
    control = null;
    onMotors(null);
    socket?.close();
  });
  window.addEventListener('pageshow', () => { active = true; connect(); });
  window.addEventListener('online', connect);
  setInterval(() => {
    refresh();
    probe(performance.now());
    if (ready() && turn) send({type: 'motor_turn_keepalive', direction: turn});
  }, 100);

  return {connect, refresh, stop, resetProbe};
}
