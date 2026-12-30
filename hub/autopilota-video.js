function waitForIce(peer, signal) {
    if (peer.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve, reject) => {
        function finish(error) {
            peer.removeEventListener('icegatheringstatechange', check);
            signal.removeEventListener('abort', abort);
            if (error) reject(error);
            else resolve();
        }
        function check() { if (peer.iceGatheringState === 'complete') finish(); }
        function abort() { finish(signal.reason); }
        peer.addEventListener('icegatheringstatechange', check);
        signal.addEventListener('abort', abort, {once: true});
        if (signal.aborted) abort();
        else check();
    });
}

function deleteSession(url) {
    if (url) fetch(url, {method: 'DELETE', keepalive: true, signal: AbortSignal.timeout(3000)}).catch(() => {});
}

function watchCamera(video, endpoint, {onStatus, onFrame, diagnostics = false}) {
    let active = true;
    let session, retry;
    let delay = 2000;
    const requestStage = `POST ${endpoint.host}${endpoint.pathname}`;

    function closeSession() {
        const previous = session;
        session = undefined;
        if (!previous) return;
        clearTimeout(previous.startTimeout);
        previous.controller.abort();
        previous.peer.close();
        if (previous.callback !== undefined) video.cancelVideoFrameCallback(previous.callback);
        video.srcObject = null;
        deleteSession(previous.url);
    }

    function reconnect(current, detail) {
        if (!active || session !== current) return;
        closeSession();
        onStatus(detail);
        retry = setTimeout(connect, delay);
        delay = Math.min(15000, delay * 2);
    }

    async function connect() {
        if (!active || session) return;
        onStatus('Connessione WebRTC…');
        let current;
        let stage = 'preparazione del browser';
        try {
            const peer = new RTCPeerConnection();
            const controller = new AbortController();
            current = session = {peer, controller, lastFrame: 0};
            current.startTimeout = setTimeout(() => reconnect(current, diagnostics
                ? `Avvio WebRTC scaduto · ${stage} · riprovo…`
                : 'Avvio video scaduto · riprovo…'), 22000);
            peer.addTransceiver('video', {direction: 'recvonly'});
            const observe = (now, frame) => {
                if (session !== current) return;
                if (!current.lastFrame) {
                    delay = 2000;
                    onStatus('');
                }
                current.lastFrame = now;
                onFrame(now, frame);
                current.callback = video.requestVideoFrameCallback(observe);
            };
            peer.ontrack = ({streams, track}) => {
                if (session !== current) return;
                video.srcObject = streams[0] ?? new MediaStream([track]);
                current.callback = video.requestVideoFrameCallback(observe);
                video.play().catch(() => reconnect(current, 'Riproduzione video interrotta · riprovo…'));
            };
            peer.onconnectionstatechange = () => {
                if (session !== current) return;
                if (peer.connectionState === 'connected') {
                    clearTimeout(current.startTimeout);
                    current.connectedAt = performance.now();
                } else if (['failed', 'disconnected', 'closed'].includes(peer.connectionState)) {
                    reconnect(current, diagnostics
                        ? `Connessione media WebRTC interrotta (${peer.connectionState}) · riprovo…`
                        : 'Video scollegato · riprovo…');
                }
            };
            await peer.setLocalDescription(await peer.createOffer());
            stage = 'raccolta candidati ICE';
            await waitForIce(peer, controller.signal);
            stage = requestStage;
            const response = await fetch(endpoint, {method: 'POST', headers: {'Content-Type': 'application/sdp'},
                body: peer.localDescription.sdp, signal: controller.signal});
            if (response.status !== 201) throw new Error('Video HTTP ' + response.status);
            stage = 'risposta SDP del Rover';
            const location = response.headers.get('Location');
            if (location) {
                const url = new URL(location, endpoint);
                if (url.origin === endpoint.origin && url.pathname.startsWith(endpoint.pathname + '/')) current.url = url;
            }
            if (session !== current) {
                deleteSession(current.url);
                return;
            }
            await peer.setRemoteDescription({type: 'answer', sdp: await response.text()});
            stage = 'connessione media ICE';
        } catch (error) {
            let detail = error.message || 'Video indisponibile';
            if (diagnostics) {
                if (stage === requestStage && error instanceof TypeError) {
                    detail = 'Il browser non può leggere la risposta. Possibili cause: rete Tailscale, HTTPS o CORS.';
                }
                detail = `${stage} · ${detail}`;
            }
            reconnect(current, detail + ' · riprovo…');
        }
    }

    if (typeof video.requestVideoFrameCallback !== 'function' || typeof RTCPeerConnection !== 'function') {
        onStatus('Browser senza supporto WebRTC');
        return () => {};
    }

    function visible() {
        if (session && !document.hidden) session.visibleAt = performance.now();
    }
    document.addEventListener('visibilitychange', visible);
    const watchdog = setInterval(() => {
        if (!session?.connectedAt || document.hidden) return;
        const updatedAt = Math.max(session.lastFrame, session.connectedAt, session.visibleAt ?? 0);
        if (performance.now() - updatedAt > 5000) {
            reconnect(session, diagnostics ? 'WebRTC collegato, nessun fotogramma da 5 s · riprovo…'
                : 'Video fermo · riprovo…');
        }
    }, 500);
    connect();
    return () => {
        active = false;
        clearTimeout(retry);
        clearInterval(watchdog);
        document.removeEventListener('visibilitychange', visible);
        closeSession();
    };
}
