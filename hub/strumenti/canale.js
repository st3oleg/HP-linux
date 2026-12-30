'use strict';

// Un canale per riquadro. L'origine è stabilita dalla configurazione della plancia.
function connectInstrument(frame, url, {incoming, outgoing, onMessage, onLoad}) {
  const origin = url.origin;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && origin === location.origin)) {
    throw new Error('Origine dello strumento non valida');
  }

  function receive(event) {
    if (event.origin !== origin || !event.source || event.source !== frame.contentWindow) return;
    if (event.data?.type === incoming) onMessage(event.data);
  }

  function send(fields) {
    frame.contentWindow?.postMessage({...fields, type: outgoing}, origin);
  }

  function loaded() {
    onLoad?.(send);
  }

  window.addEventListener('message', receive);
  frame.addEventListener('load', loaded);
  frame.src = url.href;
  return {send};
}
