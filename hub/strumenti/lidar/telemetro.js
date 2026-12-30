'use strict';

function setupLidarPanel(origin, record) {
  const frame = document.getElementById('lidar-frame');
  const link = document.getElementById('lidar-link');
  if (!origin) {
    link.textContent = 'Indirizzo del Rover non configurato';
    return null;
  }

  const url = new URL('/telemetro.html', origin);
  link.href = url.href;
  url.searchParams.set('c1-log', '1');
  let logging = false;
  const channel = connectInstrument(frame, url, {
    incoming: 'c1-lidar-log',
    outgoing: 'c1-lidar-log-control',
    onLoad(send) {
      if (logging) send({active: true});
    },
    onMessage(data) {
      if (!logging || !['ready', 'sample', 'error'].includes(data.kind)) return;
      const sample = {};
      for (const key of ['http', 'duration_ms', 'age_ms', 'rays', 'points']) {
        if (Number.isFinite(data[key]) || data[key] === null) sample[key] = data[key];
      }
      for (const key of ['state', 'reason']) {
        if (typeof data[key] === 'string') sample[key] = data[key].slice(0, 160);
      }
      record('lidar', data.kind, sample);
    }
  });
  document.getElementById('lidar-panel').hidden = false;
  if (frame.parentElement.classList.contains('lidar-display')) fitLidarPanel(frame);

  return {
    setLogging(active) {
      logging = active;
      channel.send({active});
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
