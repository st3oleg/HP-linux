const assert = require('node:assert/strict');
const test = require('node:test');
require('../hub/replay-lap-area.js');

const degreesPerMeter = 180 / (Math.PI * 6371000);
const fix = (x, y) => ({
  lat: y * degreesPerMeter,
  lon: x * degreesPerMeter / Math.cos(y / (2 * 6371000)),
});
const square = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]].map(([x, y]) => fix(x, y));
const sample = (sequence, x, y, progress) => ({
  ...fix(x, y), sequence, progress_m: progress,
  fix_timestamp: sequence + 100, fix_valid: true, phase: 'traccia',
});
const near = (value, expected) => assert(Math.abs(value - expected) < 1e-8, `${value} != ${expected}`);

test('adds both lobes when the Rover crosses the saved trace', () => {
  const area = new ReplayLapArea(square);
  area.add(sample(0, 2, 0.5, 2));
  area.add(sample(1, 3, -0.5, 3));
  near(area.laps.get(0).area, 0.25);
  near(area.laps.get(0).covered, 1);
});

test('splits the area covered between consecutive FIX at the lap boundary', () => {
  const area = new ReplayLapArea(square);
  area.add(sample(0, 0, 0.5, 39.5));
  area.add(sample(1, 0.5, 0, 40.5));
  near(area.laps.get(0).covered, 0.5);
  near(area.laps.get(1).covered, 0.5);
});

test('counts distinct FIX and leaves gaps in coverage', () => {
  const area = new ReplayLapArea(square);
  area.add(sample(0, 2, 0.5, 2));
  area.add({...sample(1, 3, 0.5, 3), fix_timestamp: 100});
  area.add(sample(2, 2.5, 0.5, 2.5));
  area.add({...sample(3, 3, 0.5, 3), fix_valid: false});
  area.add(sample(4, 3.5, 0.5, 3.5));
  area.add(sample(6, 4.5, 0.5, 4.5));
  area.add(sample(7, 5, 0.5, 5));
  area.breakSection();
  area.add(sample(0, 5.5, 0.5, 5.5));
  area.add(sample(1, 6, 0.5, 6));
  near(area.laps.get(0).covered, 1.5);
  near(area.laps.get(0).area, 0.75);
});

test('a nearby join keeps four laps and appends the next lap after the Rover resets its progress', () => {
  const area = new ReplayLapArea(square);
  for (let progress = 0; progress <= 160; progress++) {
    const station = progress % 40;
    const [x, y] = station <= 10 ? [station, 0]
      : station <= 20 ? [10, station - 10]
      : station <= 30 ? [30 - station, 10] : [0, 40 - station];
    area.add(sample(progress, x, y, progress));
  }
  const previous = structuredClone(area.laps);
  assert.deepEqual([...previous.keys()], [0, 1, 2, 3]);

  area.startSegment(true);
  area.add({...sample(0, 2, 0.5, 2), fix_timestamp: 300});
  area.add({...sample(1, 3, 0.5, 3), fix_timestamp: 301});
  assert.deepEqual([...area.laps.keys()], [0, 1, 2, 3, 4]);
  for (const [index, lap] of previous) assert.deepEqual(area.laps.get(index), lap);
  near(area.laps.get(4).area, 0.5);
  near(area.laps.get(4).covered, 1);
  near(area.peaks[0].progress, area.length * 4 + 2);

  area.startSegment(false);
  area.add({...sample(0, 3, 0.5, 3), fix_timestamp: 302});
  area.add({...sample(1, 4, 0.5, 4), fix_timestamp: 303});
  near(area.laps.get(4).area, 1);
  near(area.laps.get(4).covered, 2);
});

test('ranks deviation episodes using distinct FIX in the trace phase', () => {
  const area = new ReplayLapArea(square, false);
  area.add(sample(0, 2, 0.2, 2));
  area.add(sample(1, 3, 0.4, 3));
  area.add({...sample(2, 3, 0.9, 3), fix_timestamp: 101});
  area.add({...sample(3, 4, 0.8, 4), phase: 'rotazione'});
  area.add(sample(4, 5, -0.5, 5));
  area.breakSection();
  area.add({...sample(0, 5, -0.5, 5), fix_timestamp: 104});
  area.add({...sample(1, 6, 0.3, 6), fix_timestamp: 105});
  assert.deepEqual(area.peaks.map(p => Math.round(p.distance * 10)), [5, 4, 3]);
  assert.equal(area.laps.size, 0);
});

test('merges consecutive fixes from the same deviation and retains every episode', () => {
  const area = new ReplayLapArea(square, false);
  const errors = [0.2, 0.6, 0.4, -0.5, -0.4, 0.3, -0.2, 0.1];
  errors.forEach((error, sequence) => {
    const progress = 1 + sequence * 0.5;
    area.add(sample(sequence, progress, error, progress));
  });
  assert.deepEqual(area.peaks.map(p => Math.round(p.distance * 10)), [6, 5, 3, 2, 1]);
  near(area.peaks[0].progress, 1.5);
  near(area.peaks[1].progress, 2.5);
});
