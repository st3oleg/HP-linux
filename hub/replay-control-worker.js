'use strict';

const HUB_PROBE_INTERVAL_MS = 5000;
const SOCKET_SILENCE_TIMEOUT_MS = 5000;
const PING_INTERVAL_MS = 2000;

let socket;
let roverState;
let runRequested = false;
let visibility;
let lastPresenceAt;
let linkTimer;
let presenceRecovery = false;
let hubTimer;
let hubAvailable = true;
let hubProbeGeneration = 0;
let hubProbeRunning = false;
let reconnectWaiting = false;

function stopHubProbe() {
  clearTimeout(hubTimer);
  hubAvailable = true;
  hubProbeRunning = false;
  reconnectWaiting = false;
  hubProbeGeneration++;
}

async function probeHub(generation) {
  let available = false;
  try {
    const response = await fetch('/healthz', {cache: 'no-store', signal: AbortSignal.timeout(1500)});
    available = response.ok;
  } catch {
    // The Rover's own timer also covers a broken browser-to-Rover connection.
  }
  if (generation !== hubProbeGeneration || socket?.readyState !== WebSocket.OPEN || !runRequested) return;
  const firstFailure = hubAvailable && !available;
  if (hubAvailable !== available) {
    hubAvailable = available;
    socket.send(JSON.stringify({type: 'hp_link', available}));
  }
  hubTimer = setTimeout(() => probeHub(generation), firstFailure ? 0 : HUB_PROBE_INTERVAL_MS);
}

function connect(url, protocol) {
  socket = new WebSocket(url, protocol);
  let incompatible = false;
  let pingTimer;
  let pingId = 0;
  let pingSentAt = null;
  function sendPing() {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (pingSentAt !== null) self.postMessage({kind: 'ping', rttMs: null});
    pingSentAt = performance.now();
    socket.send(JSON.stringify({type: 'ping', ping_id: ++pingId}));
    pingTimer = setTimeout(sendPing, PING_INTERVAL_MS);
  }
  socket.onopen = () => {
    incompatible = socket.protocol !== protocol;
    if (incompatible) socket.close();
    else self.postMessage({kind: 'open'});
  };
  socket.onclose = () => {
    clearTimeout(pingTimer);
    clearTimeout(linkTimer);
    stopHubProbe();
    runRequested = false;
    self.postMessage({kind: 'closed', incompatible});
  };
  socket.onmessage = ({data}) => {
    if (incompatible) return;
    const receivedAt = performance.now();
    const status = JSON.parse(data);
    if (status.type !== 'replay_control') return;

    switch (status.state) {
      case 'capabilities':
        presenceRecovery = status.presence_recovery_s > 0;
        if (status.ws_ping === true && !pingId) sendPing();
        break;
      case 'pong':
        if (status.ping_id === pingId && pingSentAt !== null && receivedAt - pingSentAt < PING_INTERVAL_MS) {
          self.postMessage({kind: 'ping', rttMs: Math.round(receivedAt - pingSentAt)});
          pingSentAt = null;
        }
        return;
      case 'ready':
        roverState = status.state;
        if (status.recovery_wait) {
          reconnectWaiting = true;
          if (presenceRecovery && !hubProbeRunning) {
            hubProbeRunning = true;
            probeHub(++hubProbeGeneration);
          }
        }
        break;
      case 'running':
        roverState = status.state;
        reconnectWaiting = false;
        if (presenceRecovery && !hubProbeRunning) {
          hubProbeRunning = true;
          probeHub(++hubProbeGeneration);
        }
        break;
      case 'blocked':
      case 'stopped':
        clearTimeout(linkTimer);
        stopHubProbe();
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
    if (presenceRecovery && runRequested && (roverState === 'running' || reconnectWaiting)
        && ['ready', 'running', 'presence', 'drive_alert'].includes(status.state)) {
      clearTimeout(linkTimer);
      linkTimer = setTimeout(() => {
        runRequested = false;
        socket.onclose = null;
        socket.close();
        self.postMessage({kind: 'closed', incompatible: false});
      }, SOCKET_SILENCE_TIMEOUT_MS);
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
  if (['prepare', 'join_nearby', 'resume', 'reconnect_resume', 'stop'].includes(command.type)) {
    clearTimeout(linkTimer);
    stopHubProbe();
    roverState = null;
    runRequested = command.type === 'resume' || command.type === 'reconnect_resume';
  }
  socket.send(JSON.stringify(command));
};
