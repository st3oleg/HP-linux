'use strict';

const $ = id => document.getElementById(id);
const frameCanvas = $('video');
const context = frameCanvas.getContext('2d');
const resolution = $('resolution');
const preset = $('preset');
const fps = $('fps');
const buttons = [...document.querySelectorAll('[data-drive]')];
const held = new Map();
const turns = {a: -1, d: 1};
const steps = {w: 'w', s: 's', q: 'a', e: 'd'};
const freshnessMs = 1000;
const videoBytesPerSecond = 100_000;
let video, control, frameTimer, requestTimeout;
let videoRetry, controlRetry, controlTimeout;
let videoRetryMs = 500;
let controlRetryMs = 500;
let pageActive = true;
let lastFrame = 0;
let frameRequested = 0;
let selectedSize = '';
let captureFps = 4;
let changingSize = false;
let selectedPreset = 'sunlight';
let changingPreset = false;
let presenceSeen = 0;
let lastDriveReady = null;
let turn = 0;
let samples = [];

function send(socket, value) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(value);
}

function sendControl(value) {
  send(control, JSON.stringify(value));
}

function freshVideo() {
  return Boolean(lastFrame && !changingSize && !changingPreset && video?.readyState === WebSocket.OPEN &&
    performance.now() - lastFrame < freshnessMs);
}

function ready() {
  return pageActive && !document.hidden && document.hasFocus() &&
    freshVideo() && control?.readyState === WebSocket.OPEN &&
    performance.now() - presenceSeen < 1200 && presenceSeen > 0;
}

function setVideoStatus(message, warning = false) {
  $('video-status').textContent = message;
  $('video-status').toggleAttribute('data-warning', warning);
}

function updateControls() {
  const driveReady = ready();
  if (driveReady !== lastDriveReady) {
    lastDriveReady = driveReady;
    $('drive-status').textContent = driveReady ? 'Radiocomando pronto' : 'Radiocomando in attesa di video e controllo aggiornati';
  }
  $('stop').disabled = control?.readyState !== WebSocket.OPEN;
  resolution.disabled = held.size > 0 || changingSize || changingPreset || resolution.querySelectorAll('option:not(:disabled)').length < 2 ||
    video?.readyState !== WebSocket.OPEN;
  preset.disabled = held.size > 0 || changingSize || changingPreset || preset.options.length < 2 || video?.readyState !== WebSocket.OPEN;
  fps.disabled = held.size > 0 || changingSize || changingPreset || !selectedSize || video?.readyState !== WebSocket.OPEN;
  for (const button of buttons) button.disabled = !driveReady;
}

function stop(message, globalStop = false) {
  const wasDriving = held.size > 0;
  held.clear();
  turn = 0;
  if (globalStop || wasDriving) sendControl({type: globalStop ? 'stop' : 'release'});
  updateControls();
  $('drive-status').textContent = message;
}

function clearFrame() {
  lastFrame = 0;
  samples = [];
  context.clearRect(0, 0, frameCanvas.width, frameCanvas.height);
  for (const id of ['size', 'actual-fps', 'quality', 'bandwidth', 'frame-time', 'age']) $(id).textContent = '—';
}

function queueFrame(delay = 0) {
  clearTimeout(frameTimer);
  if (changingSize || changingPreset || video?.readyState !== WebSocket.OPEN) return;
  frameTimer = setTimeout(() => {
    if (changingSize || changingPreset || video?.readyState !== WebSocket.OPEN) return;
    frameRequested = performance.now();
    video.send('frame');
    requestTimeout = setTimeout(() => video.close(), 2500);
  }, delay);
}

function changePreset() {
  changingPreset = true;
  selectedPreset = preset.value;
  clearTimeout(frameTimer);
  clearTimeout(requestTimeout);
  clearFrame();
  $('preset-status').textContent = `Applico ${preset.selectedOptions[0].text} alla Emeet 1…`;
  updateControls();
  send(video, `preset:${selectedPreset}`);
  requestTimeout = setTimeout(() => video.close(), 15000);
}

async function receiveVideo(socket, data) {
  if (typeof data === 'string') {
    const message = JSON.parse(data);
    if (message.type === 'config') {
      clearTimeout(requestTimeout);
      selectedSize = message.resolution;
      captureFps = message.capture_fps ?? 4;
      $('capture-fps').textContent = `${captureFps} fps`;
      if (fps.value === '15' && captureFps !== 15) fps.value = '4';
      changingSize = false;
      resolution.replaceChildren(...['640x480', '1920x1080'].map(size => {
        const available = message.sizes.includes(size);
        const option = new Option(size.replace('x', ' × ') + (available ? '' : ' · non rilevata'), size);
        option.disabled = !available;
        return option;
      }));
      resolution.value = selectedSize;
      if (message.presets) {
        preset.replaceChildren(...Object.entries(message.presets).map(([key, label]) => new Option(label, key)));
        preset.value = selectedPreset;
      }
      updateControls();
      setVideoStatus(message.error ?? (message.sizes.length ? 'Attendo la Emeet 1…' : 'Emeet 1 non disponibile.'),
        Boolean(message.error) || message.sizes.length === 0);
      if (message.sizes.length && preset.value) changePreset();
      else if (message.sizes.length) queueFrame(message.error ? 750 : 0);
    } else if (message.type === 'preset_result') {
      clearTimeout(requestTimeout);
      changingPreset = false;
      $('preset-status').textContent = message.detail;
      $('preset-status').toggleAttribute('data-warning', !message.ok);
      updateControls();
      queueFrame(300);
    } else if (message.type === 'frame_error') {
      if (changingSize || changingPreset) return;
      clearTimeout(requestTimeout);
      clearFrame();
      stop('Radiocomando disabilitato · video indisponibile');
      setVideoStatus(message.error, true);
      queueFrame(750);
    }
    return;
  }

  if (changingSize || changingPreset) return;
  clearTimeout(requestTimeout);
  const image = await createImageBitmap(data);
  try {
    if (socket !== video || socket.readyState !== WebSocket.OPEN || changingSize || changingPreset) return;
    const size = `${image.width}x${image.height}`;
    if (size !== selectedSize) {
      clearFrame();
      stop('Radiocomando disabilitato · risoluzione non confermata');
      setVideoStatus(`La camera restituisce ${image.width} × ${image.height}. Attendo ${selectedSize}.`, true);
      queueFrame(750);
      return;
    }
    if (frameCanvas.width !== image.width || frameCanvas.height !== image.height) {
      frameCanvas.width = image.width;
      frameCanvas.height = image.height;
    }
    context.drawImage(image, 0, 0);
    const now = performance.now();
    videoRetryMs = 500;
    const timely = now - frameRequested < freshnessMs;
    if (held.size && !ready()) stop('Radiocomando in attesa di video e controllo aggiornati');
    if (timely) lastFrame = now;
    else {
      lastFrame = 0;
      stop('Radiocomando disabilitato · video in ritardo');
    }
    samples.push({at: now, bytes: data.size});
    samples = samples.filter(sample => now - sample.at < 3000);
    const duration = (now - samples[0].at) / 1000;
    const bytes = samples.slice(1).reduce((total, sample) => total + sample.bytes, 0);
    $('size').textContent = `${image.width} × ${image.height}`;
    $('actual-fps').textContent = duration ? ((samples.length - 1) / duration).toFixed(1) : '—';
    $('quality').textContent = `${(data.size / 1000).toFixed(1)} KB`;
    $('bandwidth').textContent = duration ? `${(bytes / duration / 1000).toFixed(1)} KB/s` : '—';
    $('frame-time').textContent = `${Math.round(now - frameRequested)} ms`;
    setVideoStatus(timely ? 'Video WebSocket attivo' : 'Video in ritardo', !timely);
    updateControls();
    const targetFps = Number(fps.value);
    const interval = 1000 * (targetFps === 15 ? 1 / targetFps :
      Math.max(1 / targetFps, data.size / videoBytesPerSecond));
    queueFrame(Math.max(0, interval - (now - frameRequested)));
  } finally {
    image.close();
  }
}

function roverSocketUrl() {
  const origin = window.TERMINATOR_CONFIG?.roverHttpsOrigin;
  if (!origin) {
    setVideoStatus('Indirizzo HTTPS del Rover non configurato sull’HP.', true);
    return null;
  }
  const url = new URL('/ws', origin);
  url.protocol = 'wss:';
  return url;
}

function connectVideo() {
  clearTimeout(videoRetry);
  if (!pageActive || video) return;
  const url = roverSocketUrl();
  if (!url) return;
  clearTimeout(frameTimer);
  clearTimeout(requestTimeout);
  clearFrame();
  changingSize = false;
  changingPreset = false;
  preset.replaceChildren();
  $('preset-status').textContent = '';
  $('preset-status').removeAttribute('data-warning');
  setVideoStatus('Collegamento alla Emeet 1…');
  const videoSocket = new WebSocket(url, 'terminator-video-test-v1');
  video = videoSocket;
  requestTimeout = setTimeout(() => videoSocket.close(), 6000);
  videoSocket.onopen = () => {
    if (videoSocket.protocol !== 'terminator-video-test-v1') videoSocket.close();
  };
  videoSocket.onmessage = event => {
    if (videoSocket !== video) return;
    receiveVideo(videoSocket, event.data).catch(() => videoSocket.close());
  };
  videoSocket.onclose = () => {
    if (videoSocket !== video) return;
    video = null;
    clearTimeout(frameTimer);
    clearTimeout(requestTimeout);
    clearFrame();
    $('capture-fps').textContent = '—';
    stop('Radiocomando disabilitato · video scollegato');
    setVideoStatus('Video scollegato · riconnessione automatica…', true);
    if (pageActive) {
      videoRetry = setTimeout(connectVideo, videoRetryMs);
      videoRetryMs = Math.min(videoRetryMs * 2, 8000);
    }
  };
}

function connectControl() {
  clearTimeout(controlRetry);
  if (!pageActive || control) return;
  const url = roverSocketUrl();
  if (!url) return;
  presenceSeen = 0;
  const driveSocket = new WebSocket(url, 'terminator-video-drive-v1');
  control = driveSocket;
  controlTimeout = setTimeout(() => driveSocket.close(), 6000);
  driveSocket.onopen = () => {
    if (driveSocket.protocol !== 'terminator-video-drive-v1') driveSocket.close();
  };
  driveSocket.onmessage = event => {
    if (driveSocket !== control) return;
    const message = JSON.parse(event.data);
    if (message.type === 'gcs_presence') {
      clearTimeout(controlTimeout);
      controlTimeout = setTimeout(() => driveSocket.close(), 3000);
      controlRetryMs = 500;
      if (held.size && !ready()) stop('Radiocomando in attesa di video e controllo aggiornati');
      presenceSeen = performance.now();
      sendControl({type: 'gcs_hold', challenge: message.challenge, held: ready() && held.size > 0});
      updateControls();
    } else if (message.type === 'drive_blocked' || (message.type === 'command_ack' && message.accepted === false)) {
      stop(message.detail);
    }
  };
  driveSocket.onclose = () => {
    if (driveSocket !== control) return;
    control = null;
    presenceSeen = 0;
    clearTimeout(controlTimeout);
    stop('Radiocomando scollegato · riconnessione automatica…');
    if (pageActive) {
      controlRetry = setTimeout(connectControl, controlRetryMs);
      controlRetryMs = Math.min(controlRetryMs * 2, 8000);
    }
  };
}

function connect() {
  connectVideo();
  connectControl();
}

preset.onchange = changePreset;
function changeMode() {
  const requestedCaptureFps = fps.value === '15' ? 15 : 4;
  if (resolution.value === selectedSize && requestedCaptureFps === captureFps) return;
  stop('Radiocomando in attesa · cambio modalità video');
  changingSize = true;
  clearTimeout(frameTimer);
  clearTimeout(requestTimeout);
  clearFrame();
  updateControls();
  setVideoStatus('Cambio modalità video…');
  send(video, `mode:${resolution.value}:${requestedCaptureFps}`);
  requestTimeout = setTimeout(() => video.close(), 8000);
}
resolution.onchange = changeMode;
fps.onchange = changeMode;
$('stop').onclick = () => stop('STOP inviato al Rover', true);

function updateTurn() {
  const keys = new Set(held.values());
  const direction = Number(keys.has('d')) - Number(keys.has('a'));
  if (direction === turn) return;
  turn = direction;
  sendControl({type: 'motor_turn', direction});
}

function press(input, key) {
  if (!ready() || held.has(input)) return;
  held.set(input, key);
  $('drive-status').textContent = 'Radiocomando pronto';
  updateControls();
  if (key in turns) updateTurn();
  else {
    sendControl({type: 'motor_step', cmd: steps[key], command_id: String(Date.now())});
    if (turn) sendControl({type: 'motor_turn', direction: turn});
  }
}

function release(input) {
  if (!held.delete(input)) return;
  updateTurn();
  if (![...held.values()].some(key => key in steps)) sendControl({type: 'release'});
  updateControls();
}

for (const button of buttons) {
  button.onpointerdown = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    press(event.pointerId, button.dataset.drive);
  };
  button.onpointerup = button.onpointercancel = button.onlostpointercapture = event => release(event.pointerId);
}
window.addEventListener('keydown', event => {
  if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.code === 'Escape' || (event.code === 'Space' && !event.target.matches?.('select'))) {
    event.preventDefault();
    if (!event.repeat) stop('STOP inviato al Rover', true);
    return;
  }
  const key = event.key.toLowerCase();
  if (event.target.matches?.('input, textarea, select, [contenteditable]') || !(key in steps || key in turns)) return;
  event.preventDefault();
  if (!event.repeat) press(event.code, key);
});
window.addEventListener('keyup', event => release(event.code));
window.addEventListener('blur', () => stop('Radiocomando disabilitato · finestra senza focus'));
window.addEventListener('pagehide', () => {
  pageActive = false;
  clearTimeout(videoRetry);
  clearTimeout(controlRetry);
  clearTimeout(frameTimer);
  clearTimeout(requestTimeout);
  clearTimeout(controlTimeout);
  stop('Radiocomando disabilitato');
  const oldVideo = video;
  const oldControl = control;
  video = control = null;
  oldVideo?.close();
  oldControl?.close();
});
window.addEventListener('pageshow', () => {
  pageActive = true;
  connect();
});
window.addEventListener('online', connect);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stop('Radiocomando disabilitato · scheda nascosta');
});
setInterval(() => {
  if (lastFrame) {
    $('age').textContent = `${Math.round(performance.now() - lastFrame)} ms fa`;
    if (!freshVideo() && !$('video-status').hasAttribute('data-warning')) setVideoStatus('Video in ritardo', true);
  }
  if (held.size && !ready()) stop('Radiocomando in attesa di video e controllo aggiornati');
  if (ready() && turn) sendControl({type: 'motor_turn_keepalive', direction: turn});
  updateControls();
}, 100);

connect();
