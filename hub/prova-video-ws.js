import {createDiagnosticHistory, createDriveControls, milliseconds} from '/video-trial.js';

const $ = id => document.getElementById(id);
const frameCanvas = $('video');
const context = frameCanvas.getContext('2d');
const resolution = $('resolution');
const preset = $('preset');
const fps = $('fps');
const jpegProfile = $('jpeg-profile');
const freshnessMs = 1000;
const videoBytesPerSecond = 100_000;
let videoProbe = {last: -Infinity};
let diagnosticNonce = 0;
let diagnosticsSupported = false;
let compactAvailable = false;
let preferredJpegProfile = 'compact';
let framePending = false;
let frameTiming = null;
let actualSize = null;
let cameraValues = null;
let video, frameTimer, requestTimeout, videoRetry;
let videoRetryMs = 500;
let pageActive = true;
let lastFrame = 0;
let frameRequested = 0;
let selectedSize = '';
let captureFps = 4;
let changingSize = false;
let selectedPreset = 'sunlight';
let changingPreset = false;
let samples = [];

function logSettings(reason) {
  logDiagnostic('settings', {
    reason, requested_resolution: resolution.value || null, effective_resolution: actualSize,
    requested_fps: Number(fps.value), capture_limit_fps: captureFps, preset: selectedPreset,
    jpeg_profile: jpegProfile.value,
    camera_values: cameraValues, tailscale_path: $('network-path').value,
  });
}

function resetProbe() {
  videoProbe = {last: -Infinity};
  $('video-rtt').textContent = '—';
}

function probeVideo(now) {
  if (!diagnosticsSupported || video?.readyState !== WebSocket.OPEN) return;
  if (videoProbe.nonce !== undefined) {
    if (now - videoProbe.last < 5000) return;
    logDiagnostic('ping_timeout', {channel: 'video'}, now);
    $('video-rtt').textContent = 'Timeout';
    delete videoProbe.nonce;
  }
  if (now - videoProbe.last < 3000 || framePending || changingSize || changingPreset) return;
  videoProbe.nonce = ++diagnosticNonce;
  videoProbe.last = now;
  send(video, `ping:${videoProbe.nonce}`);
}

function receiveProbe(nonce) {
  if (videoProbe.nonce === undefined || videoProbe.nonce !== nonce) return;
  const now = performance.now();
  const rtt = milliseconds(now - videoProbe.last);
  delete videoProbe.nonce;
  $('video-rtt').textContent = `${rtt} ms`;
  logDiagnostic('ping', {channel: 'video', rtt_ms: rtt}, now);
}

function send(socket, value) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(value);
}

function freshVideo() {
  return Boolean(lastFrame && !changingSize && !changingPreset && video?.readyState === WebSocket.OPEN &&
    performance.now() - lastFrame < freshnessMs);
}

function setVideoStatus(message, warning = false) {
  $('video-status').textContent = message;
  $('video-status').toggleAttribute('data-warning', warning);
}

function updateSettings(driving) {
  resolution.disabled = driving || changingSize || changingPreset || resolution.querySelectorAll('option:not(:disabled)').length < 2 ||
    video?.readyState !== WebSocket.OPEN;
  preset.disabled = driving || changingSize || changingPreset || preset.options.length < 2 || video?.readyState !== WebSocket.OPEN;
  fps.disabled = driving || changingSize || changingPreset || !selectedSize || video?.readyState !== WebSocket.OPEN;
  jpegProfile.disabled = driving || changingSize || changingPreset || !compactAvailable ||
    selectedSize !== '640x480' || video?.readyState !== WebSocket.OPEN;
}

function clearFrame() {
  lastFrame = 0;
  actualSize = null;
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
    framePending = true;
    frameTiming = null;
    const compact = compactAvailable && selectedSize === '640x480' && jpegProfile.value === 'compact';
    video.send(compact ? 'compact_frame' : diagnosticsSupported ? 'diagnostic_frame' : 'frame');
    requestTimeout = setTimeout(() => {
      logDiagnostic('frame_timeout', {elapsed_ms_since_request: milliseconds(performance.now() - frameRequested)});
      video.close();
    }, 2500);
  }, delay);
}

function changePreset() {
  changingPreset = true;
  selectedPreset = preset.value;
  cameraValues = null;
  logSettings('preset_requested');
  clearTimeout(frameTimer);
  clearTimeout(requestTimeout);
  clearFrame();
  $('preset-status').textContent = `Applico ${preset.selectedOptions[0].text} alla Emeet 1…`;
  drive.refresh();
  send(video, `preset:${selectedPreset}`);
  requestTimeout = setTimeout(() => video.close(), 15000);
}

async function receiveVideo(socket, data) {
  if (typeof data === 'string') {
    const message = JSON.parse(data);
    if (message.type === 'config') {
      clearTimeout(requestTimeout);
      if (message.diagnostics !== undefined) diagnosticsSupported = message.diagnostics === true;
      if (message.jpeg_compact_available !== undefined) compactAvailable = message.jpeg_compact_available === true;
      selectedSize = message.resolution;
      const compactEnabled = compactAvailable && selectedSize === '640x480';
      $('jpeg-compact').disabled = !compactEnabled;
      jpegProfile.value = compactEnabled ? preferredJpegProfile : 'original';
      $('jpeg-status').textContent = compactAvailable ? '' : 'Per comprimere i JPEG serve python3-pil sul Rover.';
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
      logSettings('camera_config');
      if (message.error) logDiagnostic('camera_config_error', {detail: message.error});
      drive.refresh();
      setVideoStatus(message.error ?? (message.sizes.length ? 'Attendo la Emeet 1…' : 'Emeet 1 non disponibile.'),
        Boolean(message.error) || message.sizes.length === 0);
      if (message.sizes.length && preset.value) changePreset();
      else if (message.sizes.length) queueFrame(message.error ? 750 : 0);
    } else if (message.type === 'preset_result') {
      clearTimeout(requestTimeout);
      changingPreset = false;
      cameraValues = message.camera_values?.[0] ?? null;
      logSettings('preset_result');
      if (!message.ok) logDiagnostic('preset_error', {detail: message.detail});
      $('preset-status').textContent = message.detail;
      $('preset-status').toggleAttribute('data-warning', !message.ok);
      drive.refresh();
      queueFrame(300);
    } else if (message.type === 'frame_error') {
      framePending = false;
      logDiagnostic('frame_error', {detail: message.error, request_elapsed_ms: milliseconds(performance.now() - frameRequested)});
      if (changingSize || changingPreset) return;
      clearTimeout(requestTimeout);
      clearFrame();
      drive.stop('Radiocomando disabilitato · video indisponibile');
      setVideoStatus(message.error, true);
      queueFrame(750);
    } else if (message.type === 'frame_timing') {
      frameTiming = {...message, received_at: performance.now()};
    } else if (message.type === 'diagnostic_pong') {
      receiveProbe(message.nonce);
    }
    return;
  }

  const received = performance.now();
  const requested = frameRequested;
  const timing = frameTiming;
  framePending = false;
  if (changingSize || changingPreset) return;
  clearTimeout(requestTimeout);
  const image = await createImageBitmap(data);
  try {
    if (socket !== video || socket.readyState !== WebSocket.OPEN || changingSize || changingPreset || frameRequested !== requested) return;
    const size = `${image.width}x${image.height}`;
    if (size !== selectedSize) {
      logDiagnostic('resolution_mismatch', {effective_resolution: size, requested_resolution: selectedSize});
      clearFrame();
      drive.stop('Radiocomando disabilitato · risoluzione non confermata');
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
    drive.refresh();
    if (timely) lastFrame = now;
    else {
      lastFrame = 0;
      drive.stop('Radiocomando disabilitato · video in ritardo');
    }
    samples.push({at: now, bytes: data.size});
    samples = samples.filter(sample => now - sample.at < 3000);
    const duration = (now - samples[0].at) / 1000;
    const bytes = samples.slice(1).reduce((total, sample) => total + sample.bytes, 0);
    const displayedFps = duration ? (samples.length - 1) / duration : null;
    const throughput = duration ? bytes / duration : null;
    if (actualSize !== size) {
      actualSize = size;
      logSettings('resolution_confirmed');
    }
    logDiagnostic('frame', {
      resolution: size, requested_fps: Number(fps.value), capture_limit_fps: captureFps, preset: selectedPreset,
      jpeg_bytes: data.size, displayed_fps: displayedFps === null ? null : milliseconds(displayedFps),
      jpeg_bytes_per_second: throughput === null ? null : Math.round(throughput),
      camera_age_at_snapshot_ms: timing?.camera_age_at_snapshot_ms ?? null,
      rover_snapshot_ms: timing?.rover_snapshot_ms ?? null,
      rover_compression_ms: timing?.rover_compression_ms ?? null,
      jpeg_profile: timing?.jpeg_profile ?? 'original', original_jpeg_bytes: timing?.original_jpeg_bytes ?? null,
      jpeg_quality: timing?.jpeg_quality ?? null,
      request_to_metadata_ms: timing ? milliseconds(timing.received_at - requested) : null,
      metadata_to_jpeg_ms: timing ? milliseconds(received - timing.received_at) : null,
      request_to_receive_ms: milliseconds(received - frameRequested), receive_to_draw_ms: milliseconds(now - received),
      request_to_draw_ms: milliseconds(now - frameRequested), late: !timely,
    }, now);
    $('size').textContent = `${image.width} × ${image.height}`;
    $('actual-fps').textContent = displayedFps === null ? '—' : displayedFps.toFixed(1);
    $('quality').textContent = `${(data.size / 1000).toFixed(1)} KB`;
    $('bandwidth').textContent = throughput === null ? '—' : `${(throughput / 1000).toFixed(1)} KB/s`;
    $('frame-time').textContent = `${Math.round(now - frameRequested)} ms`;
    setVideoStatus(timely ? 'Video WebSocket attivo' : 'Video in ritardo', !timely);
    drive.refresh();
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
  framePending = false;
  diagnosticsSupported = false;
  compactAvailable = false;
  resetProbe();
  preset.replaceChildren();
  $('preset-status').textContent = '';
  $('jpeg-status').textContent = '';
  $('preset-status').removeAttribute('data-warning');
  setVideoStatus('Collegamento alla Emeet 1…');
  const videoSocket = new WebSocket(url, 'terminator-video-test-v1');
  video = videoSocket;
  requestTimeout = setTimeout(() => videoSocket.close(), 6000);
  videoSocket.onopen = () => {
    if (videoSocket.protocol !== 'terminator-video-test-v1') videoSocket.close();
    else logDiagnostic('connection', {channel: 'video', state: 'open'});
  };
  videoSocket.onmessage = event => {
    if (videoSocket !== video) return;
    receiveVideo(videoSocket, event.data).catch(() => videoSocket.close());
  };
  videoSocket.onclose = event => {
    if (videoSocket !== video) return;
    video = null;
    framePending = false;
    logDiagnostic('connection', {channel: 'video', state: 'closed', code: event.code});
    resetProbe();
    clearTimeout(frameTimer);
    clearTimeout(requestTimeout);
    clearFrame();
    $('capture-fps').textContent = '—';
    drive.stop('Radiocomando disabilitato · video scollegato');
    setVideoStatus('Video scollegato · riconnessione automatica…', true);
    if (pageActive) {
      videoRetry = setTimeout(connectVideo, videoRetryMs);
      videoRetryMs = Math.min(videoRetryMs * 2, 8000);
    }
  };
}

preset.onchange = changePreset;
function changeMode() {
  logSettings('mode_requested');
  const requestedCaptureFps = fps.value === '15' ? 15 : 4;
  if (resolution.value === selectedSize && requestedCaptureFps === captureFps) return;
  drive.stop('Radiocomando in attesa · cambio modalità video');
  changingSize = true;
  clearTimeout(frameTimer);
  clearTimeout(requestTimeout);
  clearFrame();
  drive.refresh();
  setVideoStatus('Cambio modalità video…');
  send(video, `mode:${resolution.value}:${requestedCaptureFps}`);
  requestTimeout = setTimeout(() => video.close(), 8000);
}
resolution.onchange = changeMode;
fps.onchange = changeMode;
jpegProfile.onchange = () => {
  preferredJpegProfile = jpegProfile.value;
  logSettings('jpeg_profile_requested');
};
const {log: logDiagnostic} = createDiagnosticHistory({transport: 'ws', logSettings, onReset: () => {
  resetProbe();
  drive.resetProbe();
}});
const drive = createDriveControls({origin: window.TERMINATOR_CONFIG?.roverHttpsOrigin, freshVideo,
  log: logDiagnostic, updateSettings, allowProbe: () => diagnosticsSupported});
window.addEventListener('pagehide', () => {
  pageActive = false;
  clearTimeout(videoRetry);
  clearTimeout(frameTimer);
  clearTimeout(requestTimeout);
  const oldVideo = video;
  video = null;
  oldVideo?.close();
});
window.addEventListener('pageshow', () => {
  pageActive = true;
  connectVideo();
});
window.addEventListener('online', connectVideo);
setInterval(() => {
  if (pageActive) probeVideo(performance.now());
  if (lastFrame) {
    $('age').textContent = `${Math.round(performance.now() - lastFrame)} ms fa`;
    if (!freshVideo() && !$('video-status').hasAttribute('data-warning')) setVideoStatus('Video in ritardo', true);
  }
}, 100);

logSettings('page_open');
connectVideo();
drive.connect();
