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
      this.latestProgress = 0;
      this.progressOffset = 0;
      this.rebasePending = false;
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
      this.peakEpisode = null;
    }

    startSegment(rejoined) {
      this.breakSection();
      this.rebasePending ||= this.cyclic && rejoined;
    }

    project(sample) {
      const [x, y] = localPoint(sample, this.origin);
      const progressOnRoute = this.cyclic ? sample.progress_m + this.progressOffset
        : Math.min(sample.progress_m, this.length);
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
      if (sample.phase !== 'traccia') this.peakEpisode = null;
      if (!sample.fix_valid || (sample.phase !== 'traccia' && sample.phase !== 'rotazione')) {
        this.previous = this.lastFix = null;
        this.peakEpisode = null;
        return false;
      }
      if (sample.phase === 'rotazione' || sample.fix_timestamp === this.lastFix) return false;
      if (this.length <= 0 || ![sample.lat, sample.lon, sample.progress_m, sample.fix_timestamp].every(Number.isFinite)
          || sample.progress_m < 0) {
        this.previous = this.lastFix = null;
        this.peakEpisode = null;
        return false;
      }
      this.lastFix = sample.fix_timestamp;
      if (this.rebasePending) {
        // A nearby join can restart the Rover's distance within the reference lap.
        const currentLap = Math.floor((this.latestProgress + 1e-6) / this.length);
        const reportedLap = Math.floor(sample.progress_m / this.length);
        this.progressOffset = (currentLap - reportedLap) * this.length;
        this.end = Math.max(this.end, currentLap * this.length);
        this.rebasePending = false;
      }
      const point = this.project(sample);
      if (!point) return false;
      this.latestProgress = Math.max(this.latestProgress, point.progress);
      if (sample.fix_timestamp > this.latestPeakFix) {
        this.latestPeakFix = sample.fix_timestamp;
        this.updatePeak(sample, point);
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

    updatePeak(sample, point) {
      const side = Math.sign(point.error);
      if (side === 0) {
        this.peakEpisode = null;
        return;
      }
      const episode = this.peakEpisode;
      if (episode && episode.side === side && Math.abs(point.progress - episode.progress) <= maxInterpolationM) {
        episode.progress = point.progress;
        if (Math.abs(point.error) <= episode.peak.distance) return;
      } else {
        this.peakEpisode = {side, progress: point.progress, peak: null};
      }
      const peak = {lat: sample.lat, lon: sample.lon, progress: point.progress, distance: Math.abs(point.error)};
      const previousPeak = this.peakEpisode.peak;
      this.peakEpisode.peak = peak;
      this.peaks = [...this.peaks.filter(item => item !== previousPeak), peak]
        .sort((a, b) => b.distance - a.distance);
    }
  }

  globalThis.ReplayLapArea = ReplayLapArea;
})();
