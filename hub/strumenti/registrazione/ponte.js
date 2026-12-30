'use strict';

// Same-origin view. Only the original buttons own actions and authorization.
window.setupCapturePanel = function () {
  const get = id => document.getElementById(id);
  const frame = get('capture-frame');
  const original = get('capture-original');
  const choice = get('replay-trace-choice');
  const path = '/strumenti/registrazione/index.html';
  let ready = false;
  let observer, resize;

  function display(locked) {
    const active = ready && !locked;
    if (!active && document.activeElement === frame) frame.blur();
    original.hidden = active;
    frame.hidden = !active;
    get('diagnostics-link').hash = active ? 'capture-frame' : 'replay-diagnostics-status';
  }
  window.setCaptureLock = display;

  frame.addEventListener('load', () => {
    observer?.disconnect();
    resize?.disconnect();
    ready = false;
    display(frame.inert);
    const doc = frame.contentDocument;
    if (!doc || doc.location.pathname !== path) return;
    const find = id => doc.getElementById(id);
    const fields = [...original.querySelectorAll('p[id],dd[id],button[id]')];
    const select = find(choice.id);
    const history = get('replay-trace-history');
    if (!select || !find(history.id) || fields.some(el => !find(el.id))) return;
    const available = () => ready && !frame.hidden && !frame.inert && !get('replay-drive').hidden;

    function sync() {
      for (const source of fields) {
        const target = find(source.id);
        if (target.textContent !== source.textContent) target.textContent = source.textContent;
        target.className = source.className;
        target.hidden = source.hidden;
        if (source.dataset.phase) target.dataset.phase = source.dataset.phase;
        if (source.tagName === 'BUTTON') {
          target.disabled = source.disabled;
          if (source.hasAttribute('aria-pressed')) target.setAttribute('aria-pressed', source.getAttribute('aria-pressed'));
        }
      }
      find(history.id).hidden = history.hidden;
      if (select.length !== choice.length || [...choice.options].some((o,i) =>
          o.value !== select.options[i].value || o.text !== select.options[i].text)) {
        select.replaceChildren(...[...choice.options].map(o => o.cloneNode(true)));
      }
      select.disabled = choice.disabled;
      select.value = choice.value;
    }

    for (const id of ['replay-diagnostics-download','replay-trace-download','replay-drive-download','drive-rec','drive-rec-all']) {
      const button = get(id);
      find(id).onclick = () => {
        if (available() && !button.disabled) button.click();
      };
    }
    select.onchange = () => {
      if (!available() || history.hidden || choice.disabled ||
          ![...choice.options].some(o => o.value === select.value)) return;
      choice.value = select.value;
      choice.dispatchEvent(new Event('change'));
    };
    sync();
    observer = new MutationObserver(sync);
    observer.observe(original,{subtree:true,attributes:true,childList:true,characterData:true});
    resize = new ResizeObserver(() => setTimeout(() => {
      if (doc === frame.contentDocument && !frame.hidden && doc.body.offsetHeight) frame.style.height = doc.body.offsetHeight + 'px';
    }));
    resize.observe(doc.body);
    ready = true;
    display(frame.inert);
  });
  frame.src = path;
};
