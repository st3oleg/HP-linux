'use strict';
function setupDirectSensors({restartForTest = false} = {}) {
  const videoStatus = document.getElementById('video-status');
  const videoFrame = document.getElementById('video-frame');
  const origin = window.TERMINATOR_CONFIG?.roverHttpsOrigin;
  const videoUrl = new URL('/strumenti/video/index.html', location.origin);
  const recordButton = document.getElementById('record');
  const downloadButton = document.getElementById('download');
  const recordStatus = document.getElementById('record-status');
  let recording;
  let saved;
  let frames = 0;
  let lastFrame;
  let view = 'C1';
  let lidar;
  try {
    lidar = setupLidarPanel(origin, record);
  } catch (error) {
    document.getElementById('lidar-panel').hidden = false;
    document.getElementById('lidar-link').textContent = 'Telemetro non disponibile';
    console.error('Avvio Telemetro', error);
  }

  function setView(name) {
    view = name;
    record('view', name);
  }

  function record(source, event, details = {}) {
    if (!recording) return;
    recording.events.push({time_ms: Math.round(performance.now() - recording.start), source, event, ...details});
  }

  function videoSample() {
    record('video', 'sample', {frames: frames - recording.startFrames,
      idle_ms: lastFrame == null ? null : Math.round(performance.now() - lastFrame)});
  }

  function finish(reason) {
    if (!recording) return;
    videoSample();
    clearInterval(recording.videoTimer);
    clearTimeout(recording.stopTimer);
    saved = {format: 'prova-c1-log-v1', started_at: recording.startedAt,
      duration_ms: Math.round(performance.now() - recording.start), reason, events: recording.events};
    recording = undefined;
    recordButton.disabled = false;
    downloadButton.disabled = false;
    const lidarReceived = saved.events.some(entry => entry.source === 'lidar' && ['sample', 'error'].includes(entry.event));
    recordStatus.textContent = lidarReceived ? 'Registro pronto' : 'Registro pronto · nessun campione diagnostico dal Telemetro';
  }

  recordButton.onclick = () => {
    if (recording) return;
    recording = {startedAt: new Date().toISOString(), start: performance.now(), startFrames: frames, events: []};
    recordButton.disabled = true;
    downloadButton.disabled = true;
    recordStatus.textContent = 'Registrazione in corso…';
    record('test', 'start', {restartForTest});
    if (!restartForTest) record('view', view);
    lidar?.snapshot();
    if (restartForTest) {
      lastFrame = undefined;
      videoChannel.send({action: 'restart'});
    } else {
      record('video', 'status', {message: videoStatus.textContent});
      videoSample();
    }
    recording.videoTimer = setInterval(videoSample, 1000);
    recording.stopTimer = setTimeout(() => finish('complete'), 10000);
  };

  downloadButton.onclick = () => {
    if (!saved) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(saved, null, 2)], {type: 'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'prova-c1-' + saved.started_at.replace(/[:.]/g, '-') + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const videoChannel = connectInstrument(videoFrame, videoUrl, {
    incoming: 'c1-video',
    outgoing: 'c1-video-control',
    onMessage(data) {
      if (data.kind === 'status' && typeof data.message === 'string') {
        videoStatus.textContent = data.message;
        record('video', 'status', {message: data.message});
      } else if (data.kind === 'frame') {
        frames++;
        lastFrame = performance.now();
        if (recording && frames === recording.startFrames + 1) record('video', 'first_frame');
      }
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) finish('tab_hidden');
  });
  window.addEventListener('pagehide', () => finish('page_hidden'));
  const panel = document.getElementById('perception-panel');
  if (panel) {
    const frame = document.getElementById('perception-frame');
    const info = document.getElementById('perception-info');
    let locked = true;
    let report = 'Attesa del modulo…';
    let module;
    function syncPanel() {
      const active = panel.open && !locked && !document.hidden;
      frame.hidden = !active || !module;
      info.textContent = locked ? 'Percezione sospesa · comandi impegnati' : report;
      module?.enable(active);
    }
    window.setPerceptionLock = value => {
      if (locked === value) return;
      locked = value;
      syncPanel();
    };
    panel.addEventListener('toggle', syncPanel);
    document.addEventListener('visibilitychange', syncPanel);
    window.addEventListener('pageshow', syncPanel);
    window.addEventListener('pagehide', () => module?.enable(false));
    frame.addEventListener('load', () => {
      module = frame.contentWindow.perception;
      report = module ? 'Attesa dati…' : 'Modulo percezione non disponibile';
      if (module) module.observe((message, event, metrics, height) => {
        report = message;
        if (!locked) info.textContent = message;
        if (height > 0) frame.style.height = height + 'px';
        if (event) record('perception', event, metrics);
      });
      syncPanel();
    });
    frame.src = '/strumenti/percezione/index.html';
  }
  return {setView};
}
