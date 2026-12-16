const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../hub', file), 'utf8');
const inline = read('autopilota.html').split('<script>').at(-1).split('</script>')[0];

function setup(search = '') {
    const sent = [], peers = [], requests = [], intervals = new Map(), timers = new Map();
    const events = {}, elements = new Map();
    class Element {
        matches(){ return false; }
        style = {};
        classList = {add(){}, remove(){}, toggle(){}};
        addEventListener(){}
        removeAttribute(key){ delete this[key]; }
        querySelector(){ return this; }
        querySelectorAll(){ return []; }
        appendChild(){}
        requestVideoFrameCallback(cb){ this.frame = cb; return 1; }
        cancelVideoFrameCallback(){ this.frame = null; }
        async play(){}
    }
    const document = {
        hasFocus: () => true, querySelectorAll: () => [], addEventListener(){}, removeEventListener(){},
        createElement: () => new Element(),
        getElementById(id) {
            if (!elements.has(id)) elements.set(id, new Element());
            return elements.get(id);
        }
    };
    class Peer {
        iceGatheringState = 'complete';
        constructor(){ peers.push(this); }
        addTransceiver(kind, options){ assert.equal(kind, 'video'); assert.equal(options.direction, 'recvonly'); }
        async createOffer(){ return {sdp:'offer'}; }
        async setLocalDescription(offer){ this.localDescription = offer; }
        async setRemoteDescription(){
            this.ontrack({streams:[{}]});
            this.connectionState = 'connected';
            this.onconnectionstatechange();
        }
        close(){ this.closed = true; }
    }
    let clock = 1;
    const context = vm.createContext({
        performance: {now: () => clock}, console, URLSearchParams, URL, Blob, AbortController, AbortSignal,
        location: {search, hostname:'hp'}, document, HTMLVideoElement: Element,
        localStorage: {getItem:()=>null}, RTCPeerConnection:Peer,
        TERMINATOR_CONFIG:{sharedMap:true, roverHttpsOrigin:'https://rover'},
        WebSocket:{OPEN:1}, socket:{readyState:1, send:data => sent.push(JSON.parse(data))},
        addEventListener:(name, fn) => {events[name]=fn;},
        setInterval(fn, ms){ intervals.set(ms, fn); return ms; }, clearInterval:ms=>intervals.delete(ms),
        setTimeout(fn, ms){ timers.set(ms, fn); return ms; }, clearTimeout:ms=>timers.delete(ms),
        async fetch(url, options){
            requests.push(options.method+' '+url);
            return {status:201, headers:{get:()=>url.pathname+'/id'}, text:async()=>'answer'};
        }
    });
    context.window = context;
    const run = script => vm.runInContext(script, context);
    run(read('autopilota-video.js'));
    run(inline);
    run('ws = socket; initVideoStream()');
    return {sent, peers, requests, intervals, timers, events, elements, run, advance:ms=>clock+=ms};
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('il log resta locale, limitato e indipendente da STOP e dal flusso', async () => {
    assert.equal(setup().run('logDrive'), null);
    const s = setup('?diagnostica=1');
    await settle();
    s.run(`
        WebSocket = class {
            static OPEN = 1;
            constructor() { return socket; }
        };
        console = {...console, debug(){}, info(){}, error(e, err){throw err}};
        connectWebSocket();
        document.createElement = () => ({ click(){ globalThis.download = this.href; } });
    `);
    const sample = {type:'telemetry', timestamp:1234, loop_delay_ms:2, gps:{lat:45,lon:12},
        motors:{driver_left_pct:50,driver_right_pct:50,left_us:1750,right_us:1750}};
    s.run('ws.onmessage({data:'+JSON.stringify(JSON.stringify(sample))+'})');
    s.intervals.get(800)();
    s.advance(200);
    s.elements.get('mark-drop').onclick();
    s.events.keydown({key:' ',preventDefault(){}});
    const save = async () => {
        s.elements.get('save-log').onclick();
        const url = s.run('download');
        const data = await require('node:buffer').resolveObjectURL(url).text();
        URL.revokeObjectURL(url);
        return JSON.parse(data);
    };
    const log = await save();
    assert.deepEqual(log.events.find(e=>e.event==='sample').requested_us,[1750,1750]);
    assert.equal(log.events.find(e=>e.event==='marker').ms,200);
    assert.ok(!JSON.stringify(log).includes('"gps"'));
    s.run("for(let i=0;i<6002;i++) logDrive('sample',{i})");
    const full = await save();
    assert.equal(full.events.length,6000);
    assert.equal(full.events[0].i,2);
    assert.equal(full.discarded,log.events.length+2);
    assert.deepEqual(s.sent.map(m=>m.type),['heartbeat','stop']);
    assert.deepEqual(s.requests,['POST https://rover:8443/usb1/whep']);
    assert.equal(s.peers.length,1);
});

test('WebRTC, blocco, cambio, errore e ripresa non inviano comandi di trazione', async () => {
    const s = setup();
    await settle();
    const key = key => s.events.keydown({key, preventDefault(){}});
    for (let n=0;n<4;n++) key('w');
    assert.deepEqual(s.sent.splice(0).map(m => m.cmd), ['w','w','w','w']);
    assert.deepEqual(s.requests, ['POST https://rover:8443/usb1/whep']);
    const player = s.elements.get('fpv-rtc');
    for (let i=1;i<=18000;i++) {
        s.advance(1000/30);
        player.frame(i*1000/30,{presentedFrames:i});
        if (i%24===0) s.intervals.get(800)();
        if (i%15===0) s.intervals.get(500)();
    }
    assert.equal(s.sent.length,750);
    assert.ok(s.sent.splice(0).every(m => m.type==='heartbeat'));
    s.advance(5100);
    s.intervals.get(500)();
    assert.ok(s.peers[0].closed);
    s.intervals.get(800)();
    await s.run("switchCamera('usb2')");
    await settle();
    assert.ok(!s.timers.has(2000));
    assert.equal(s.requests.at(-1), 'POST https://rover:8443/usb2/whep');
    const peer = s.peers.at(-1);
    player.frame(610000, {presentedFrames:1});
    peer.connectionState='failed';
    peer.onconnectionstatechange();
    assert.ok(peer.closed);
    s.intervals.get(800)();
    await s.timers.get(2000)();
    assert.equal(s.requests.at(-1), 'POST https://rover:8443/usb2/whep');
    s.run('initVideoStream()');
    assert.equal(s.peers.length,3);
    key(' ');
    assert.deepEqual(s.sent.map(m=>m.type), ['heartbeat','heartbeat','stop']);
});

test('MJPEG esplicito e CSI conservano il flusso originale', async () => {
    const s = setup('?video=mjpeg');
    assert.match(s.elements.get('fpv-video').src, /usb1[/]stream/);
    assert.equal(s.peers.length,0);
    const t = setup();
    await t.run("csiEnabled = true; switchCamera('csi')");
    await settle();
    assert.ok(t.peers[0].closed);
    assert.match(t.elements.get('fpv-video').src, /csi[/]stream/);
    assert.deepEqual(t.sent, []);
});
