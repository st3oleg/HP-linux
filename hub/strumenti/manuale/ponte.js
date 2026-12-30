'use strict';

// The parent owns the actual controls and their listeners. No command messages.
window.setupManualPanel = function ({keyDown, keyUp, stop, canMount} = {}) {
  const pad = document.querySelector('#drive-motors .drive-manual');
  const frame = document.createElement('iframe');
  frame.id = 'manual-frame';
  frame.title = 'Comandi manuali del Rover';
  frame.hidden = true;
  frame.style.cssText = 'width:100%;border:0';
  const path = '/strumenti/manuale/index.html';
  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    if (!doc || doc.location.pathname !== path || (canMount && !canMount())) return;
    const host = doc.getElementById('manual-panel');
    if (!host || !doc.styleSheets.length || pad.contains(document.activeElement)) return;
    const view = doc.defaultView;
    if (keyDown) {
      view.addEventListener('keydown', keyDown);
      view.addEventListener('keyup', keyUp);
      view.addEventListener('blur', stop);
    }
    const resize = new ResizeObserver(() => setTimeout(() => {
      if (host.contains(pad) && host.offsetHeight) frame.style.height = host.offsetHeight + 'px';
    }));
    view.addEventListener('pagehide', () => {
      resize.disconnect();
      if (!host.contains(pad)) return;
      frame.before(pad);
      frame.hidden = true;
      stop?.();
    }, {once:true});
    host.append(pad);
    frame.hidden = false;
    resize.observe(host);
  });
  frame.src = path;
  pad.after(frame);
};
