'use strict';

const $ = id => document.getElementById(id);
const origin = window.TERMINATOR_CONFIG?.roverHttpsOrigin;
const player = $('player');
let originalMode;
let activeMode;

function status(message, warning = false) {
  $('status').textContent = message;
  $('status').toggleAttribute('data-warning', warning);
}

function setBusy(busy) {
  $('start').disabled = busy || Boolean(activeMode);
  $('stop').disabled = busy || !originalMode;
  $('resolution').disabled = busy || Boolean(activeMode);
  $('fps').disabled = busy || Boolean(activeMode);
}

function cameraMode(mode, {sunlight = false, expected} = {}) {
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
        if (!message.sizes.includes(mode.size) || !message.capture_options?.includes(mode.fps)) {
          finish('Modalità non disponibile sulla Emeet 1 o servizio Rover da aggiornare.');
          return;
        }
        if (sunlight && !originalMode) originalMode = current;
        stage = 'mode';
        socket.send(`mode:${mode.size}:${mode.fps}`);
      } else if (stage === 'mode' && message.type === 'config') {
        if (message.error || message.resolution !== mode.size || message.capture_fps !== mode.fps) {
          finish(message.error || 'Il Rover non ha confermato la modalità richiesta.');
          return;
        }
        if (!sunlight) finish();
        else {
          activeMode = mode;
          stage = 'preset';
          socket.send('preset:sunlight');
        }
      } else if (stage === 'preset' && message.type === 'preset_result') {
        finish(message.ok ? null : message.detail, message.detail);
      }
    };
  });
}

$('start').onclick = async () => {
  const mode = {size: $('resolution').value, fps: Number($('fps').value)};
  setBusy(true);
  status('Configuro la Emeet 1…');
  try {
    const detail = await cameraMode(mode, {sunlight: true});
    const url = new URL('/usb1/', origin);
    url.port = '8443';
    $('player-link').href = url.href;
    $('player-link').hidden = false;
    player.src = url.href;
    player.hidden = false;
    status(`Acquisizione richiesta: ${mode.size.replace('x', ' × ')} a ${mode.fps} fps. ${detail}`);
  } catch (error) {
    if (!activeMode) originalMode = undefined;
    status(error.message, true);
  } finally {
    setBusy(false);
  }
};

$('stop').onclick = async () => {
  player.removeAttribute('src');
  player.hidden = true;
  $('player-link').hidden = true;
  setBusy(true);
  status('Ripristino la risoluzione e la frequenza iniziali…');
  try {
    await cameraMode(originalMode, {expected: activeMode});
    originalMode = activeMode = undefined;
    status('Player chiuso. Risoluzione e frequenza iniziali ripristinate.');
  } catch (error) {
    status(error.message, true);
  } finally {
    setBusy(false);
  }
};

if (!origin) {
  $('start').disabled = true;
  status('Indirizzo HTTPS del Rover non configurato sull’HP.', true);
}
