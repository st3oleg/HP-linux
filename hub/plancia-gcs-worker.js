'use strict';

const PAGE_LEASE_MS = 1000;

let socket;
let visible = false;
let pagePulseAt = -Infinity;

function connect(url, protocol) {
    socket = new WebSocket(url, protocol);
    socket.onopen = () => {
        if (socket.protocol === protocol) self.postMessage({kind: 'open'});
        else socket.close();
    };
    socket.onclose = () => self.postMessage({kind: 'closed'});
    socket.onmessage = ({data}) => {
        if (socket.protocol !== protocol || socket.readyState !== WebSocket.OPEN) return;
        const receivedAt = performance.timeOrigin + performance.now();
        let frame;
        try {
            frame = JSON.parse(data);
        } catch (error) {
            console.error('Errore frame Plancia:', error);
            return;
        }
        if (frame?.type === 'gcs_presence') {
            // Una pagina nascosta o bloccata deve perdere la presenza GCS.
            if (!visible || receivedAt - pagePulseAt >= PAGE_LEASE_MS) return;
            socket.send(JSON.stringify({type: 'gcs_hold', challenge: frame.challenge}));
            self.postMessage({kind: 'frame', frame: {type: 'gcs_presence'}, receivedAt});
            return;
        }
        self.postMessage({kind: 'frame', frame});
    };
}

self.onmessage = ({data}) => {
    if (data.kind === 'connect') {
        connect(data.url, data.protocol);
    } else if (data.kind === 'page') {
        visible = data.visible;
        pagePulseAt = data.sentAt;
    } else if (data.kind === 'close') {
        visible = false;
        socket?.close();
    } else if (data.kind === 'command' && socket?.readyState === WebSocket.OPEN) {
        socket.send(data.payload);
    }
};
