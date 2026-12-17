const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../hub/replay-control-worker.js'), 'utf8');

function openWorker(hubStatuses, {wsPing = false, now = () => performance.now()} = {}) {
  const outgoing = [];
  const notifications = [];
  const timers = new Map();
  let socket;
  let nextTimer = 0;
  class WebSocket {
    static OPEN = 1;
    readyState = WebSocket.OPEN;
    bufferedAmount = 0;
    protocol = 'test';

    constructor() { socket = this; }
    send(message) { outgoing.push(JSON.parse(message)); }
    close() { this.readyState = 3; }
  }
  const worker = {postMessage: message => notifications.push(message)};
  vm.runInNewContext(source, {
    WebSocket, self: worker, performance: {now}, AbortSignal,
    fetch: async () => ({ok: hubStatuses.shift() ?? true}),
    setTimeout(callback, delay) {
      timers.set(++nextTimer, {callback, delay});
      return nextTimer;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  const send = data => worker.onmessage({data});
  const receive = (state, extra) => socket.onmessage({
    data: JSON.stringify({type: 'replay_control', state, ...extra}),
  });
  send({kind: 'connect', url: 'wss://rover.invalid/ws', protocol: 'test'});
  socket.onopen();
  receive('capabilities', {presence_recovery_s: 15, ws_ping: wsPing});
  receive('ready');
  send({kind: 'command', command: {type: 'start'}});
  receive('running');
  return {outgoing, notifications, timers, send, receive};
}

test('a failed HP probe reports the loss and can recover over the same Rover socket', async () => {
  const worker = openWorker([false, true]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(worker.outgoing.at(-1).type, 'hp_link');
  assert.equal(worker.outgoing.at(-1).available, false);
  const retry = [...worker.timers.values()].find(timer => timer.delay === 0);
  await retry.callback();
  assert.equal(worker.outgoing.at(-1).available, true);
  assert.deepEqual([...worker.timers.values()].map(timer => timer.delay).filter(delay => delay > 0),
    [5000, 5000]);
  worker.receive('presence', {challenge: 'fresh'});
  assert.equal(worker.outgoing.at(-1).challenge, 'fresh');
});

test('stop cancels the silence timer and disables answers on the old connection', () => {
  const worker = openWorker([true]);
  worker.send({kind: 'command', command: {type: 'stop'}});
  assert.equal(worker.timers.size, 0);
  worker.receive('presence', {challenge: 'after-stop'});
  assert.equal(worker.outgoing.at(-1).type, 'stop');
  assert.equal(worker.notifications.some(message => message.kind === 'closed'), false);
});

test('measures a matching Rover pong and clears an unanswered ping', () => {
  let now = 100;
  const worker = openWorker([true], {wsPing: true, now: () => now});
  const reading = () => worker.notifications.filter(message => message.kind === 'ping').map(message => message.rttMs);
  const tickPing = () => {
    const [id, timer] = [...worker.timers.entries()].find(([, timer]) => timer.delay === 2000);
    worker.timers.delete(id);
    timer.callback();
  };
  assert.deepEqual(worker.outgoing[0], {type: 'ping', ping_id: 1});
  now = 225;
  worker.receive('pong', {ping_id: 2});
  assert.deepEqual(reading(), []);
  worker.receive('pong', {ping_id: 1});
  assert.deepEqual(reading(), [125]);
  now = 2100;
  tickPing();
  now = 4100;
  tickPing();
  worker.receive('pong', {ping_id: 2});
  assert.deepEqual(reading(), [125, null]);
});

test('capture commands never initiate driving or renew supervision', () => {
  const worker = openWorker([true]);
  const timers = [...worker.timers.keys()];
  for (const [enabled, full] of [[true,false],[false,false],[true,true],[false,false]]) {
    worker.send({kind:'command', command:{type:'capture_set', enabled, full}});
    assert.deepEqual(worker.outgoing.at(-1), {type:'capture_set', enabled, full});
    worker.receive('capture_status', {capture_phase:enabled ? 'active' : 'saved'});
    assert.deepEqual([...worker.timers.keys()], timers);
  }
  worker.receive('presence', {challenge:'still-supervised'});
  assert.equal(worker.outgoing.at(-1).challenge, 'still-supervised');
});
