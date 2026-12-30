'use strict';
const statusLabel = document.getElementById('guidance-status');
if (!window.ReplayGuidanceView) {
  statusLabel.textContent = 'Vista di guida non disponibile';
} else {
  const view = new ReplayGuidanceView(document.getElementById('guidance-canvas'),
    statusLabel, document.getElementById('guidance-metrics'));
  view.reset();
  if (window.parent !== window) {
    window.addEventListener('message', event => {
      if (event.origin !== location.origin || event.source !== window.parent) return;
      const data = event.data;
      if (data?.type !== 'c1-guidance') return;
      if (Number.isFinite(data.zoom)) view.zoomBy(data.zoom / view.zoom);
      if (data.frame === null) view.reset();
      else if (data.frame) view.update(data.frame, data.reason);
    });
    window.parent.postMessage({type: 'c1-guidance-ready'}, location.origin);
  }
}
