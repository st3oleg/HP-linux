'use strict';
function setupDirectSensors({restartForTest = false} = {}) {
  const videoStatus = document.getElementById('video-status');
  const player = document.getElementById('player');
  const origin = window.TERMINATOR_CONFIG?.roverHttpsOrigin;
  const endpoint = origin ? new URL('/usb1/whep', origin) : null;
  if (endpoint) endpoint.port = '8443';
  const lidarFrame = document.getElementById('lidar-frame');
  const lidarUrl = origin ? new URL('/telemetro.html', origin) : null;
  const recordButton = document.getElementById('record');
  const downloadButton = document.getElementById('download');
  const recordStatus = document.getElementById('record-status');
  let stopVideo;
  let recording;
  let saved;
  let frames = 0;
  let lastFrame;
  let view = 'C1';
  function setView(name) {
    view = name;
    record('view', name);
  }

  function record(source, event, details = {}) {
    if (!recording) return;
    recording.events.push({time_ms: Math.round(performance.now() - recording.start), source, event, ...details});
  }

  function lidarLogging(active) {
    if (lidarUrl) lidarFrame.contentWindow?.postMessage({type: 'c1-lidar-log-control', active}, lidarUrl.origin);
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
    lidarLogging(false);
    saved = {format: 'prova-c1-log-v1', started_at: recording.startedAt,
      duration_ms: Math.round(performance.now() - recording.start), reason, events: recording.events};
    recording = undefined;
    recordButton.disabled = false;
    downloadButton.disabled = false;
    const lidarReceived = saved.events.some(entry => entry.source === 'lidar' && entry.event !== 'ready');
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
    lidarLogging(true);
    if (restartForTest) {
      stop();
      updateVideo();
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

  window.addEventListener('message', event => {
    if (!recording || event.origin !== lidarUrl?.origin || event.source !== lidarFrame.contentWindow) return;
    const data = event.data;
    if (data?.type !== 'c1-lidar-log' || !['ready', 'sample', 'error'].includes(data.kind)) return;
    const {http, duration_ms, age_ms, rays, points, state, reason} = data;
    record('lidar', data.kind, {http, duration_ms, age_ms, rays, points, state, reason});
  });
  lidarFrame.addEventListener('load', () => { if (recording) lidarLogging(true); });

  function stop() {
    if (!stopVideo) return;
    stopVideo();
    stopVideo = undefined;
    lastFrame = undefined;
    videoStatus.textContent = 'Video in pausa';
  }

  function updateVideo() {
    if (document.hidden) return stop();
    if (stopVideo) return;
    if (!endpoint || typeof watchCamera !== 'function') {
      videoStatus.textContent = !endpoint ? 'Indirizzo HTTPS del Rover non configurato' : 'Player WebRTC non disponibile';
      return;
    }
    stopVideo = watchCamera(player, endpoint, {
      diagnostics: true,
      onStatus: message => {
        videoStatus.textContent = message || 'Video diretto attivo';
        record('video', 'status', {message: videoStatus.textContent});
      },
      onFrame: now => {
        frames++;
        lastFrame = now;
        if (recording && frames === recording.startFrames + 1) record('video', 'first_frame');
      }
    });
  }

  if (lidarUrl) {
    document.getElementById('lidar-link').href = lidarUrl;
    lidarUrl.searchParams.set('c1-log', '1');
    lidarFrame.src = lidarUrl;
    document.getElementById('lidar-panel').hidden = false;
  } else {
    document.getElementById('lidar-link').textContent = 'Indirizzo del Rover non configurato';
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) finish('tab_hidden');
    updateVideo();
  });
  window.addEventListener('pageshow', updateVideo);
  window.addEventListener('pagehide', () => {
    finish('page_hidden');
    stop();
  });
  updateVideo();
  return {setView};
}
