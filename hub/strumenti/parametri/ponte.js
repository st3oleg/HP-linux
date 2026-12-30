'use strict';

window.setupProfilePanel = function (onEscape) {
  const panel = document.getElementById('replay-parameters');
  const card = panel.parentElement;
  const frame = document.createElement('iframe');
  frame.id = 'profile-frame';
  frame.title = 'Parametri di guida';
  frame.style.cssText = 'width:100%;border:0';
  frame.hidden = true;
  card.append(frame);

  // Move the existing form, never clone its values, listeners or validity state.
  window.profileField = id => id === panel.id ? panel : panel.querySelector('#' + CSS.escape(id));
  let host = null;
  let locked = false;
  const resize = new ResizeObserver(() => setTimeout(() => {
    if (host && !frame.hidden && host.offsetHeight) frame.style.height = host.offsetHeight + 'px';
  }));

  function display() {
    const embedded = host && !locked;
    const target = embedded ? host : card;
    if (!embedded && document.activeElement === frame) frame.blur();
    if (panel.parentElement !== target) target.append(panel);
    frame.hidden = !embedded;
  }

  window.setProfileLock = value => {
    locked = value;
    display();
  };
  frame.addEventListener('load', () => {
    resize.disconnect();
    const doc = frame.contentDocument;
    host = doc?.location.pathname === '/strumenti/parametri/index.html' ? doc.getElementById('profile') : null;
    if (host) {
      doc.addEventListener('keydown', event => {
        if (event.code === 'Escape' && !frame.hidden) onEscape();
      });
      resize.observe(host);
    }
    display();
  });
  frame.src = '/strumenti/parametri/index.html';
};
