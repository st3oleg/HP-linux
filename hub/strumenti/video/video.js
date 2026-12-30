'use strict';
const player = document.getElementById('player');
const videoStatus = document.getElementById('status');
const origin = window.TERMINATOR_CONFIG?.roverHttpsOrigin;
const endpoint = origin ? new URL('/usb1/whep', origin) : null;
if (endpoint) endpoint.port = '8443';
let stopVideo;

function report(kind, message) {
  if (window.parent !== window) {
    window.parent.postMessage({type: 'c1-video', kind, message}, location.origin);
  }
}

function showStatus(message) {
  videoStatus.hidden = window.parent !== window || !message;
  videoStatus.textContent = message || 'Video diretto attivo';
  report('status', videoStatus.textContent);
}

function stop() {
  if (!stopVideo) return;
  stopVideo();
  stopVideo = undefined;
  showStatus('Video in pausa');
}

function updateVideo() {
  if (document.hidden) return stop();
  if (stopVideo) return;
  if (!endpoint || typeof watchCamera !== 'function') {
    showStatus(!endpoint ? 'Indirizzo HTTPS del Rover non configurato' : 'Player WebRTC non disponibile');
    return;
  }
  stopVideo = watchCamera(player, endpoint, {
    diagnostics: true,
    onStatus: showStatus,
    onFrame: () => report('frame')
  });
}

window.addEventListener('message', event => {
  if (window.parent === window || event.source !== window.parent || event.origin !== location.origin) return;
  if (event.data?.type !== 'c1-video-control' || event.data.action !== 'restart') return;
  stop();
  updateVideo();
});
document.addEventListener('visibilitychange', updateVideo);
window.addEventListener('pageshow', updateVideo);
window.addEventListener('pagehide', stop);
updateVideo();
