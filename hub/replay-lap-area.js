'use strict';

(() => {
  const radians = Math.PI / 180;
  const earthRadiusM = 6371000;
  // Associate each FIX with the branch around the Rover's reported progress.
  const projectionWindowM = 1.5;
  const maxInterpolationM = 1.5;

  function localPoint(point, origin) {
    const meanLatitude = (point.lat + origin.lat) * radians / 2;
    return [
      (point.lon - origin.lon) * radians * earthRadiusM * Math.cos(meanLatitude),
      (point.lat - origin.lat) * radians * earthRadiusM,
    ];
  }

  function sweptArea(distance, start, end) {
    const a = Math.abs(start);
    const b = Math.abs(end);
    const mean = start * end < 0 ? (a ** 2 + b ** 2) / (2 * (a + b)) : (a + b) / 2;
    return distance * mean;
  }

  class ReplayLapArea {
    constructor(points, cyclic = true) {
      this.origin = points[0];
      this.cyclic = cyclic;
      this.length = 0;
      this.edges = [];
      this.laps = new Map();
      this.peaks = [];
      this.latestPeakFix = -Infinity;
      this.end = 0;
      const path = [[0, 0]];
      for (let i = 1; i < points.length; i++) {
        const next = localPoint(points[i], this.origin);
        const start = path.at(-1);
        if (Math.hypot(next[0] - start[0], next[1] - start[1]) >= 0.01) path.push(next);
        else if (i === points.length - 1 && path.length >= 3 && next[0] === 0 && next[1] === 0) {
          path[path.length - 1] = next;
        }
      }
      for (let i = 1; i < path.length; i++) {
        const start = path[i - 1];
        const next = path[i];
        const distance = Math.hypot(next[0] - start[0], next[1] - start[1]);
        this.edges.push({start, offset: this.length, distance,
          dx: next[0] - start[0], dy: next[1] - start[1]});
        this.length += distance;
      }
      this.breakSection();
    }

    breakSection() {
      this.previous = null;
      this.lastFix = null;
      this.sequence = null;
    }

    project(sample) {
      const [x, y] = localPoint(sample, this.origin);
      const progressOnRoute = this.cyclic ? sample.progress_m : Math.min(sample.progress_m, this.length);
      const lower = Math.max(0, progressOnRoute - projectionWindowM);
      const upper = this.cyclic ? progressOnRoute + projectionWindowM
        : Math.min(this.length, progressOnRoute + projectionWindowM);
      const firstLap = this.cyclic ? Math.floor(lower / this.length) : 0;
      const lastLap = this.cyclic ? Math.floor(upper / this.length) : 0;
      let nearest = null;
      for (let lap = firstLap; lap <= lastLap; lap++) {
        for (const {start, offset, distance, dx, dy} of this.edges) {
          const begin = lap * this.length + offset;
          if (begin + distance < lower) continue;
          if (begin > upper) break;
          const raw = begin + ((x - start[0]) * dx + (y - start[1]) * dy) / distance;
          const progress = Math.max(lower, begin, Math.min(upper, begin + distance, raw));
          const fraction = (progress - begin) / distance;
          const magnitude = Math.hypot(x - start[0] - fraction * dx, y - start[1] - fraction * dy);
          if (!nearest || magnitude < Math.abs(nearest.error)) {
            const side = dx * (y - start[1]) - dy * (x - start[0]);
            nearest = {progress, error: side < 0 ? -magnitude : magnitude};
          }
        }
      }
      return nearest;
    }

    add(sample) {
      if (this.sequence !== null && sample.sequence !== this.sequence + 1) this.breakSection();
      this.sequence = sample.sequence;
      if (!sample.fix_valid || (sample.phase !== 'traccia' && sample.phase !== 'rotazione')) {
        this.previous = this.lastFix = null;
        return false;
      }
      if (sample.phase === 'rotazione' || sample.fix_timestamp === this.lastFix) return false;
      if (this.length <= 0 || ![sample.lat, sample.lon, sample.progress_m, sample.fix_timestamp].every(Number.isFinite)
          || sample.progress_m < 0) {
        this.previous = this.lastFix = null;
        return false;
      }
      this.lastFix = sample.fix_timestamp;
      const point = this.project(sample);
      if (!point) return false;
      if (sample.fix_timestamp > this.latestPeakFix) {
        this.latestPeakFix = sample.fix_timestamp;
        const distance = Math.abs(point.error);
        if (this.peaks.length < 3 || distance > this.peaks.at(-1).distance) {
          const peak = {lat: sample.lat, lon: sample.lon, progress: point.progress, distance};
          this.peaks = [...this.peaks, peak].sort((a, b) => b.distance - a.distance).slice(0, 3);
        }
      }
      if (!this.cyclic) return false;
      const previous = this.previous;
      if (previous && point.progress < previous.progress) return false;
      this.previous = point;
      if (!previous || point.progress - previous.progress > maxInterpolationM) return false;
      const start = Math.max(previous.progress, this.end);
      if (point.progress <= start) return false;

      const errorAt = progress => previous.error + (point.error - previous.error)
        * (progress - previous.progress) / (point.progress - previous.progress);
      for (let index = Math.floor(start / this.length); index * this.length < point.progress; index++) {
        const a = Math.max(start, index * this.length);
        const b = Math.min(point.progress, (index + 1) * this.length);
        if (b <= a) continue;
        const lap = this.laps.get(index) ?? {area: 0, covered: 0};
        lap.area += sweptArea(b - a, errorAt(a), errorAt(b));
        lap.covered += b - a;
        this.laps.set(index, lap);
      }
      this.end = point.progress;
      return true;
    }
  }

  globalThis.ReplayLapArea = ReplayLapArea;
})();
