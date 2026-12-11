'use strict';

let socket;
let roverState;
let runRequested = false;
let visibility;
let lastPresenceAt;

function connect(url, protocol) {
  socket = new WebSocket(url, protocol);
  let incompatible = false;
  socket.onopen = () => {
    incompatible = socket.protocol !== protocol;
    if (incompatible) socket.close();
    else self.postMessage({kind: 'open'});
  };
  socket.onclose = () => {
    runRequested = false;
    self.postMessage({kind: 'closed', incompatible});
  };
  socket.onmessage = ({data}) => {
    if (incompatible) return;
    const receivedAt = performance.now();
    const status = JSON.parse(data);
    if (status.type !== 'replay_control') return;

    switch (status.state) {
      case 'ready':
      case 'running':
        roverState = status.state;
        break;
      case 'blocked':
      case 'stopped':
        roverState = status.state;
        runRequested = false;
        break;
      case 'presence': {
        // Rispondi alla sfida del Rover senza attendere il thread della pagina.
        const receiveGap = lastPresenceAt === undefined ? undefined : Math.round(receivedAt - lastPresenceAt);
        lastPresenceAt = receivedAt;
        if (runRequested && (roverState === 'ready' || roverState === 'running')) {
          socket.send(JSON.stringify({
            type: 'hold',
            challenge: status.challenge,
            browser: {
              visibility,
              receive_gap_ms: receiveGap,
              dispatch_ms: Math.round(performance.now() - receivedAt),
              buffered_bytes: socket.bufferedAmount,
            },
          }));
        }
        break;
      }
    }
    self.postMessage({kind: 'status', status});
  };
}

self.onmessage = ({data}) => {
  if (data.kind === 'connect') {
    visibility = data.visibility;
    lastPresenceAt = undefined;
    connect(data.url, data.protocol);
    return;
  }
  if (data.kind === 'visibility') {
    visibility = data.visibility;
    return;
  }
  if (data.kind !== 'command' || socket?.readyState !== WebSocket.OPEN) return;
  const {command} = data;
  if (command.type === 'start') {
    // L'avvio si richiede con la prima risposta di presenza dopo la validazione.
    if (roverState === 'ready') runRequested = true;
    return;
  }
  if (['prepare', 'join_nearby', 'resume', 'stop'].includes(command.type)) {
    roverState = null;
    runRequested = command.type === 'resume';
  }
  socket.send(JSON.stringify(command));
};
