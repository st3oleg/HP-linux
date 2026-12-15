import {createDiagnosticHistory, createDriveControls, milliseconds} from '/video-trial.js';

const $ = id => document.getElementById(id);
const origin = window.TERMINATOR_CONFIG?.roverHttpsOrigin;
const player = $('player');
const lightPreset = $('preset');
const freshnessMs = 1000;
const retryMs = 2000;
let originalMode;
let activeMode;
let cameraValues;
let appliedPreset;
let captureLimit;
let media, retry;
let watching = Boolean(origin);
let pageActive = true;
let busy = false;
let configured = false;
let lastFrame = 0;
let estimatedFrameAge = null;
let frames = [];
let previousStats;
let motorState;
let motorReceivedAt = 0;
let motorSignature;

const {log} = createDiagnosticHistory({transport: 'webrtc', logSettings, onReset: () => {
  drive.resetProbe();
  previousStats = undefined;
  frames = [];
  motorSignature = undefined;
}});
const drive = createDriveControls({origin, freshVideo, log, stepDrive: true, onMotors: receiveMotors});

function receiveMotors(motors) {
  motorState = motors;
  if (motors) {
    motorReceivedAt = performance.now();
    const sample = {
      left_pct: motors.left_pct, right_pct: motors.right_pct,
      driver_left_pct: motors.driver_left_pct, driver_right_pct: motors.driver_right_pct,
      trim_pct: motors.trim_pct, dry_run: motors.dry_run, actuator_available: motors.actuator_available,
    };
    const signature = JSON.stringify(sample);
    if (signature !== motorSignature) log('motor_output', sample);
    motorSignature = signature;
  } else {
    motorSignature = undefined;
  }
  renderMotors(performance.now());
}

function renderMotors(now) {
  const motors = now - motorReceivedAt < 1200 ? motorState : null;
  const fields = {
    'motor-left': motors?.driver_left_pct, 'motor-right': motors?.driver_right_pct,
    'target-left': motors?.left_pct, 'target-right': motors?.right_pct,
  };
  for (const [id, value] of Object.entries(fields)) {
    $(id).textContent = Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toFixed(1)} %` : '—';
  }
  let state = 'In attesa';
  if (motorState && !motors) state = 'Dati in ritardo';
  if (motors?.actuator_available) state = 'Comando PWM';
  if (motors?.actuator_available === false) state = 'Driver non disponibile · uscita calcolata';
  if (motors?.dry_run) state = 'Simulazione · uscita calcolata';
  $('motor-status').textContent = state;
}

function logSettings(reason) {
  log('settings', {
    reason, requested_resolution: $('resolution').value, requested_fps: Number($('fps').value),
    capture_limit_fps: captureLimit ?? null, requested_preset: lightPreset.value,
    preset: appliedPreset ?? null, camera_values: cameraValues ?? null,
    tailscale_path: $('network-path').value,
  });
}

function freshVideo() {
  const age = performance.now() - lastFrame;
  return media?.pc.connectionState === 'connected' && !player.paused && lastFrame > 0 && age < freshnessMs &&
    (estimatedFrameAge === null || estimatedFrameAge + age < freshnessMs);
}

function status(message, warning = false) {
  $('status').textContent = message;
  $('status').toggleAttribute('data-warning', warning);
}

function updateControls() {
  $('start').hidden = watching || !origin;
  $('start').disabled = busy;
  $('close-video').disabled = busy || (!watching && !activeMode);
  $('resolution').disabled = busy;
  $('fps').disabled = busy;
  lightPreset.disabled = busy || !origin;
}

function cameraStatus(message, warning = false) {
  $('camera-status').textContent = message;
  $('camera-status').toggleAttribute('data-warning', warning);
}

function cameraMode(mode, {preset, expected} = {}) {
  const url = new URL('/ws', origin);
  url.protocol = 'wss:';
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, 'terminator-video-test-v1');
    const timer = setTimeout(() => finish('Il Rover non ha confermato le impostazioni della camera.'), 16000);
    let stage = 'initial';
    let finished = false;

    function finish(error, detail) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.close();
      if (error) reject(new Error(error));
      else resolve(detail);
    }

    socket.onopen = () => {
      if (socket.protocol !== 'terminator-video-test-v1') finish('Aggiorna il servizio video sul Rover.');
    };
    socket.onclose = () => finish('Collegamento di configurazione con il Rover interrotto.');
    socket.onmessage = ({data}) => {
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        finish('Risposta di configurazione non valida dal Rover.');
        return;
      }
      if (stage === 'initial' && message.type === 'config') {
        const current = {size: message.resolution, fps: message.capture_fps};
        if (expected && (expected.size !== current.size || expected.fps !== current.fps)) {
          finish('La modalità della Emeet è cambiata da un’altra pagina. Verifica prima di ripristinarla.');
          return;
        }
        if (preset && !Object.hasOwn(message.presets ?? {}, preset)) {
          finish('Preset luce non disponibile sulla Emeet 1.');
          return;
        }
        if (!mode) {
          stage = 'preset';
          socket.send(`preset:${preset}`);
          return;
        }
        if (!message.sizes.includes(mode.size) || !message.capture_options?.includes(mode.fps)) {
          finish('Modalità non disponibile sulla Emeet 1 o servizio Rover da aggiornare.');
          return;
        }
        if (preset && !originalMode) originalMode = current;
        stage = 'mode';
        socket.send(`mode:${mode.size}:${mode.fps}`);
      } else if (stage === 'mode' && message.type === 'config') {
        if (message.error || message.resolution !== mode.size || message.capture_fps !== mode.fps) {
          finish(message.error || 'Il Rover non ha confermato la modalità richiesta.');
          return;
        }
        captureLimit = message.capture_fps;
        $('capture-fps').textContent = `${captureLimit} fps`;
        if (!preset) finish();
        else {
          activeMode = mode;
          stage = 'preset';
          socket.send(`preset:${preset}`);
        }
      } else if (stage === 'preset' && message.type === 'preset_result') {
        if (message.ok) {
          appliedPreset = preset;
          cameraValues = message.camera_values?.[0];
        }
        finish(message.ok ? null : message.detail, message.detail);
      }
    };
  });
}

function mediaUrl(path) {
  const url = new URL(path, origin);
  url.port = '8443';
  return url;
}

function waitForIce(pc, signal) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    function done(error) {
      pc.removeEventListener('icegatheringstatechange', check);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve();
    }
    function check() { if (pc.iceGatheringState === 'complete') done(); }
    function abort() { done(signal.reason); }
    pc.addEventListener('icegatheringstatechange', check);
    signal.addEventListener('abort', abort, {once: true});
    if (signal.aborted) abort();
    else check();
  });
}

function deleteSession(sessionUrl) {
  if (sessionUrl) fetch(sessionUrl, {method: 'DELETE', keepalive: true, signal: AbortSignal.timeout(3000)}).catch(() => {});
}

function closeMedia() {
  clearTimeout(retry);
  const session = media;
  media = undefined;
  lastFrame = 0;
  estimatedFrameAge = null;
  previousStats = undefined;
  frames = [];
  if (session) {
    clearTimeout(session.timer);
    session.abort.abort();
    session.pc.close();
    if (session.frameCallback) player.cancelVideoFrameCallback(session.frameCallback);
    deleteSession(session.url);
    log('connection', {channel: 'video', state: 'closed'});
  }
  player.srcObject = null;
  for (const id of ['size', 'actual-fps', 'frame-size', 'bandwidth', 'packets-lost', 'capture-delay', 'receive-delay', 'age', 'video-rtt']) {
    $(id).textContent = '—';
  }
  drive.refresh();
}

function scheduleRetry(reason) {
  if (!watching || !pageActive) return;
  status(`${reason} Nuovo tentativo automatico…`, true);
  clearTimeout(retry);
  retry = setTimeout(ensureVideo, retryMs);
}

function reconnectMedia(session, reason) {
  if (media !== session) return;
  log('webrtc_error', {detail: reason});
  closeMedia();
  scheduleRetry(reason);
}

function watchFrames(session) {
  session.frameCallback = player.requestVideoFrameCallback((now, frame) => {
    if (session !== media) return;
    // Rilascia i tasti se il fotogramma precedente era già scaduto.
    drive.refresh();
    lastFrame = now;
    const display = frame.expectedDisplayTime;
    const captureAge = display - frame.captureTime;
    const receiveAge = display - frame.receiveTime;
    estimatedFrameAge = Number.isFinite(captureAge) && captureAge >= 0 ? milliseconds(captureAge) : null;
    const receiverMs = Number.isFinite(receiveAge) && receiveAge >= 0 ? milliseconds(receiveAge) : null;
    frames.push({presentation: frame.presentedFrames, captureMs: estimatedFrameAge, receiveMs: receiverMs});
    if (frames.length > 120) frames.shift();
    $('size').textContent = `${frame.width} × ${frame.height}`;
    $('capture-delay').textContent = estimatedFrameAge === null ? '—' : `${estimatedFrameAge} ms`;
    $('receive-delay').textContent = receiverMs === null ? '—' : `${receiverMs} ms`;
    drive.refresh();
    watchFrames(session);
  });
}

async function connectMedia() {
  if (!watching || !pageActive || media) return;
  const endpoint = mediaUrl('/usb1/whep');
  const pc = new RTCPeerConnection();
  const session = {pc, abort: new AbortController()};
  const signal = session.abort.signal;
  media = session;
  session.timer = setTimeout(() => reconnectMedia(session, 'Il server non ha avviato il video.'), 22000);
  pc.ontrack = ({streams, track}) => {
    if (media !== session) return;
    player.srcObject = streams[0] ?? new MediaStream([track]);
    player.play().catch(() => reconnectMedia(session, 'Il browser non ha avviato la riproduzione.'));
    watchFrames(session);
  };
  pc.onconnectionstatechange = () => {
    if (media !== session) return;
    log('connection', {channel: 'video', state: pc.connectionState});
    if (pc.connectionState === 'connected') {
      clearTimeout(session.timer);
      session.connectedAt = performance.now();
      status('WebRTC collegato. Attendo fotogrammi aggiornati.');
    } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
      reconnectMedia(session, 'Collegamento video WebRTC interrotto.');
    }
  };
  try {
    pc.addTransceiver('video', {direction: 'recvonly'});
    await pc.setLocalDescription(await pc.createOffer());
    // Il server del Rover offre un candidato privato Tailscale. L’offerta include i candidati locali.
    await waitForIce(pc, signal);
    const response = await fetch(endpoint, {method: 'POST', headers: {'Content-Type': 'application/sdp'},
      body: pc.localDescription.sdp, signal});
    if (response.status !== 201) throw new Error(`Avvio MediaMTX fallito (HTTP ${response.status}).`);
    const location = response.headers.get('Location');
    if (location) {
      const url = new URL(location, endpoint);
      if (url.origin === endpoint.origin && url.pathname.startsWith(`${endpoint.pathname}/`)) session.url = url;
    }
    if (media !== session) {
      deleteSession(session.url);
      return;
    }
    await pc.setRemoteDescription({type: 'answer', sdp: await response.text()});
  } catch (error) {
    reconnectMedia(session, error.message);
  }
}

async function collectStats(session) {
  const report = await session.pc.getStats();
  if (session !== media) return;
  const entries = [...report.values()];
  const video = entries.find(item => item.type === 'inbound-rtp' && (item.kind ?? item.mediaType) === 'video');
  if (!video) return;
  const transport = report.get(video.transportId) ?? entries.find(item => item.type === 'transport');
  const pair = report.get(transport?.selectedCandidatePairId) ??
    entries.find(item => item.type === 'candidate-pair' && item.nominated && item.state === 'succeeded');
  const rtt = Number.isFinite(pair?.currentRoundTripTime) ? milliseconds(pair.currentRoundTripTime * 1000) : null;
  const last = previousStats?.id === video.id ? previousStats : undefined;
  const elapsed = last ? (video.timestamp - last.timestamp) / 1000 : 0;
  const presented = frames.at(-1)?.presentation ?? last?.presented ?? 0;
  const receivedBytes = last && video.bytesReceived >= last.bytesReceived ? video.bytesReceived - last.bytesReceived : null;
  const receivedFrames = last ? video.framesReceived - last.framesReceived : 0;
  const kilobytesPerSecond = elapsed > 0 && receivedBytes !== null ? milliseconds(receivedBytes / (1000 * elapsed)) : null;
  const kilobytesPerFrame = receivedFrames > 0 && receivedBytes !== null ? milliseconds(receivedBytes / (1000 * receivedFrames)) : null;
  const fps = elapsed > 0 && presented >= last.presented ? milliseconds((presented - last.presented) / elapsed) : null;
  const measured = frames;
  frames = [];
  function average(field) {
    const values = measured.map(frame => frame[field]).filter(Number.isFinite);
    return values.length ? milliseconds(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
  }
  previousStats = {...video, presented};
  $('actual-fps').textContent = fps === null ? '—' : fps.toFixed(1);
  $('frame-size').textContent = kilobytesPerFrame === null ? '—' : `${kilobytesPerFrame.toFixed(1)} KB`;
  $('bandwidth').textContent = kilobytesPerSecond === null ? '—' : `${kilobytesPerSecond.toFixed(1)} KB/s`;
  $('packets-lost').textContent = video.packetsLost ?? '—';
  $('video-rtt').textContent = rtt === null ? '—' : `${rtt} ms`;
  log('webrtc_sample', {
    resolution: player.videoWidth && player.videoHeight ? `${player.videoWidth}x${player.videoHeight}` : null,
    capture_limit_fps: captureLimit ?? null, displayed_fps: fps, received_kb_s: kilobytesPerSecond,
    received_kb_per_frame_avg: kilobytesPerFrame,
    frames_decoded: video.framesDecoded ?? null, frames_dropped: video.framesDropped ?? null,
    packets_lost: video.packetsLost ?? null, jitter_ms: Number.isFinite(video.jitter) ? milliseconds(video.jitter * 1000) : null,
    video_rtt_ms: rtt, codec: report.get(video.codecId)?.mimeType ?? null,
    capture_to_draw_estimate_avg_ms: average('captureMs'), receive_to_draw_avg_ms: average('receiveMs'),
    last_frame_age_ms: lastFrame ? milliseconds(performance.now() - lastFrame) : null,
    video_fresh: freshVideo(), preset: appliedPreset ?? null, tailscale_path: $('network-path').value,
  });
}

async function ensureVideo() {
  if (!watching || !pageActive || busy || media) return;
  if (!player.requestVideoFrameCallback || typeof RTCPeerConnection !== 'function') {
    status('Browser incompatibile con questa prova WebRTC. Usa Chrome o Edge aggiornato.', true);
    return;
  }
  clearTimeout(retry);
  if (configured) {
    $('player-link').href = mediaUrl('/usb1/').href;
    $('player-link').hidden = false;
    player.hidden = false;
    status('Apro il video WebRTC…');
    connectMedia().catch(error => scheduleRetry(error.message));
    return;
  }
  const mode = {size: $('resolution').value, fps: Number($('fps').value)};
  busy = true;
  updateControls();
  status('Configuro la Emeet 1…');
  try {
    const detail = await cameraMode(mode, {preset: lightPreset.value});
    configured = true;
    cameraStatus(detail);
    logSettings('camera_config');
  } catch (error) {
    log('webrtc_error', {detail: error.message, stage: 'camera_config'});
    scheduleRetry(error.message);
  } finally {
    busy = false;
    updateControls();
  }
  if (configured) await ensureVideo();
}

$('start').onclick = () => {
  watching = true;
  updateControls();
  ensureVideo();
};

for (const id of ['resolution', 'fps']) {
  $(id).onchange = () => {
    logSettings('camera_requested');
    if (!watching) return;
    configured = false;
    closeMedia();
    ensureVideo();
  };
}

lightPreset.onchange = async () => {
  const preset = lightPreset.value;
  logSettings('preset_requested');
  if (!watching || !configured) {
    ensureVideo();
    return;
  }
  busy = true;
  updateControls();
  cameraStatus(`Applico ${lightPreset.selectedOptions[0].text} alla Emeet 1…`);
  try {
    cameraStatus(await cameraMode(null, {preset}));
    logSettings('preset_result');
  } catch (error) {
    cameraStatus(error.message, true);
    log('preset_error', {preset, detail: error.message});
    if (appliedPreset) lightPreset.value = appliedPreset;
  } finally {
    busy = false;
    updateControls();
    ensureVideo();
  }
};

$('close-video').onclick = async () => {
  watching = false;
  configured = false;
  drive.stop('Radiocomando disabilitato · player chiuso');
  closeMedia();
  player.hidden = true;
  $('player-link').hidden = true;
  updateControls();
  if (!activeMode) {
    originalMode = undefined;
    status('Video chiuso. I tentativi automatici sono sospesi.');
    return;
  }
  busy = true;
  updateControls();
  status('Ripristino la risoluzione e la frequenza iniziali…');
  try {
    await cameraMode(originalMode, {expected: activeMode});
    originalMode = activeMode = undefined;
    logSettings('camera_restored');
    status('Player chiuso. Risoluzione e frequenza iniziali ripristinate.');
  } catch (error) {
    status(error.message, true);
  } finally {
    busy = false;
    updateControls();
  }
};

let lastVideoReady = false;
setInterval(() => {
  const now = performance.now();
  $('age').textContent = lastFrame ? `${Math.round(now - lastFrame)} ms fa` : '—';
  renderMotors(now);
  if (media?.pc.connectionState === 'connected' && !document.hidden &&
      now - Math.max(lastFrame, media.connectedAt, media.visibleAt ?? 0) > 5000) {
    reconnectMedia(media, 'Non arrivano più fotogrammi.');
  }
  const ready = freshVideo();
  if (ready !== lastVideoReady) {
    lastVideoReady = ready;
    if (watching && media) status(ready ? 'Video WebRTC attivo' : 'Video WebRTC in ritardo o in pausa', !ready);
  }
}, 100);
let statsPending = false;
setInterval(async () => {
  if (!media || media.pc.connectionState !== 'connected' || statsPending) return;
  statsPending = true;
  try { await collectStats(media); }
  catch { if (media) log('stats_error'); }
  finally { statsPending = false; }
}, 1000);
player.addEventListener('pause', () => drive.refresh());
player.addEventListener('resize', () => {
  if (player.videoWidth && player.videoHeight) {
    player.style.setProperty('--video-ratio', player.videoWidth / player.videoHeight);
  }
});
document.addEventListener('visibilitychange', () => {
  if (media && !document.hidden) media.visibleAt = performance.now();
});
window.addEventListener('pagehide', () => {
  pageActive = false;
  closeMedia();
});
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  pageActive = true;
  ensureVideo();
});

logSettings('page_open');
drive.connect();
updateControls();
if (origin) ensureVideo();
else status('Indirizzo HTTPS del Rover non configurato sull’HP.', true);
