'use strict';
const fields = document.querySelectorAll('b');
function reportHeight() {
  parent.postMessage({type:'c1-reading-size', height:document.body.offsetHeight}, location.origin);
}
const resize = new ResizeObserver(reportHeight);
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.source !== parent || parent === window) return;
  const {type, values} = event.data || {};
  if (type !== 'c1-reading' || !Array.isArray(values) || values.length !== fields.length) return;
  fields.forEach((field, i) => {
    if (typeof values[i] === 'string') field.textContent = values[i];
  });
  resize.observe(document.body);
  reportHeight();
});
