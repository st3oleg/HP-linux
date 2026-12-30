'use strict';

function setupLidarPanel(origin, record) {
  const frame = document.getElementById('lidar-frame');
  const link = document.getElementById('lidar-link');
  const health = document.getElementById('lidar-health');
  const lastError = document.getElementById('lidar-last-error');
  const reload = document.getElementById('lidar-reload');
  if (!origin) {
    reload.disabled = true;
    health.textContent = '';
    link.textContent = 'Indirizzo del Rover non configurato';
    return null;
  }

  const url = new URL('/telemetro.html', origin);
  link.href = url.href;
  url.searchParams.set('c1-log', '1');
  let watchdog;
  let previousError;
  let received = false;
  function waitForReport() {
    clearTimeout(watchdog);
    if (document.hidden) return;
    watchdog = setTimeout(() => {
      health.textContent = received ? 'Nessun aggiornamento da 3 s · verifica se la vista è in pausa'
        : 'Diagnostica assente · verifica il Telemetro';
      record('lidar', 'silence', {state: health.textContent});
    }, 3000);
  }

  function display(kind, sample) {
    const {state, duration_ms, reason, http} = sample;
    const errors = {
      timeout: 'Timeout oltre 1,1 s',
      http: 'HTTP ' + http,
      network: 'Errore di rete',
      json: 'Errore di elaborazione'
    };
    const label = kind === 'error' ? errors[reason] || 'Richiesta fallita' : state || 'Campione ricevuto';
    health.textContent = Number.isFinite(duration_ms) ? label + ' · ' + duration_ms + ' ms' : label;
    if (kind === 'error' || (state && !state.includes('Dal vivo') && state !== 'Attesa pacchetti')) {
      previousError = {...sample, at: new Date().toISOString()};
      lastError.textContent = 'Ultimo problema ' + new Date().toLocaleTimeString('it-IT') + ' · ' + label;
    }
  }

  const channel = connectInstrument(frame, url, {
    incoming: 'c1-lidar-log',
    outgoing: 'c1-lidar-log-control',
    onLoad(send) {
      received = false;
      waitForReport();
      send({active: !document.hidden});
    },
    onMessage(data) {
      if (document.hidden || !['ready', 'sample', 'error'].includes(data.kind)) return;
      received = true;
      waitForReport();
      const sample = {};
      for (const key of ['http', 'duration_ms', 'age_ms', 'rays', 'points']) {
        if (Number.isFinite(data[key]) || data[key] === null) sample[key] = data[key];
      }
      for (const key of ['state', 'reason']) {
        if (typeof data[key] === 'string') sample[key] = data[key].slice(0, 160);
      }
      if (data.kind !== 'ready') display(data.kind, sample);
      record('lidar', data.kind, sample);
    }
  });
  document.getElementById('lidar-panel').hidden = false;
  if (frame.parentElement.classList.contains('lidar-display')) fitLidarPanel(frame);

  reload.onclick = () => {
    if (frame.inert) return;
    received = false;
    health.textContent = 'Riconnessione…';
    record('lidar', 'reload');
    waitForReport();
    frame.src = url.href;
  };
  document.addEventListener('visibilitychange', () => {
    channel.send({active: !document.hidden});
    waitForReport();
  });
  waitForReport();
  return {
    snapshot() {
      if (previousError) record('lidar', 'previous_issue', previousError);
      channel.send({active: true});
    }
  };
}

function fitLidarPanel(frame) {
  // Il Telemetro del Rover dispone i controlli sopra il radar su schermi stretti.
  const fitRadar = new ResizeObserver(([entry]) => {
    const {width, height} = entry.contentRect;
    if (!width || !height) return;
    const scale = Math.min(1, width / 640, height / 680);
    frame.style.width = width / scale + 'px';
    frame.style.height = height / scale + 'px';
    frame.style.transform = 'scale(' + scale + ')';
  });
  fitRadar.observe(frame.parentElement);
}
