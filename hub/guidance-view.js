(() => {
  'use strict';
  const radians = Math.PI / 180;
  const sceneColors = {grid: '#183040', track: '#4cd4ea', connector: '#8198ba', intent: '#ffcb62'};

  class ReplayGuidanceView {
    constructor(canvas, status, metrics) {
      this.canvas = canvas;
      this.context = canvas.getContext('2d');
      this.status = status;
      this.metrics = metrics;
      this.frame = null;
      this.mesh = null;
      this.zoom = 1;
      if (!this.context) return;
      new ResizeObserver(() => this.draw()).observe(canvas);
      fetch('guidance-chassis.json').then(response => {
        if (!response.ok) throw new Error('Modello Rover non disponibile');
        return response.json();
      }).then(mesh => {
        this.mesh = mesh;
        this.draw();
      }).catch(() => this.draw());
    }

    reset() {
      this.frame = null;
      this.status.textContent = 'In attesa della riproduzione';
      this.metrics.textContent = '';
      this.draw();
    }

    zoomBy(factor) {
      this.zoom = Math.max(0.5, Math.min(3, this.zoom * factor));
      this.draw();
    }

    center() {
      this.zoom = 1;
      this.draw();
    }

    update(frame, stopReason) {
      if (frame) this.frame = frame;
      if (!this.frame) return;
      const { phase, lookahead_m, remaining_m, repeat_loop } = this.frame;
      this.status.textContent = stopReason ? `Ultimo fotogramma · ${stopReason}`
        : ({traccia: 'Traccia in corso', raccordo: 'Raccordo in corso', allineamento: 'Verifica ingresso',
            rotazione: 'Rotazione sul posto'})[phase];
      this.metrics.textContent = [
        lookahead_m == null ? null : `Look-ahead ${lookahead_m.toFixed(2)} m`,
        `${repeat_loop ? 'Fine del giro' : 'Traccia rimanente'} ${remaining_m.toFixed(2)} m`,
      ].filter(Boolean).join(' · ');
      this.draw();
    }

    draw() {
      const ctx = this.context;
      if (!ctx) return;
      const width = this.canvas.clientWidth, height = this.canvas.clientHeight;
      if (width <= 0 || height <= 0) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      if (this.canvas.width !== Math.round(width * ratio) || this.canvas.height !== Math.round(height * ratio)) {
        this.canvas.width = Math.round(width * ratio);
        this.canvas.height = Math.round(height * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const background = ctx.createLinearGradient(0, 0, 0, height);
      background.addColorStop(0, '#0b1528');
      background.addColorStop(1, '#101e2a');
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);

      const scale = this.zoom * Math.min(width * 0.24, height * 0.27);
      const project = ([forward, side, up = 0]) => {
        const depth = Math.max(0.65, 1 + forward * 0.08);
        return [width / 2 + side * scale / depth, height * 0.56 - (forward * 0.56 + up * 0.9) * scale / depth];
      };
      this.drawGrid(project);
      if (this.frame) this.drawRoute(this.frame, project);
      this.drawRover(project);
      if (this.frame) this.drawIntent(this.frame, project);
    }

    line(points, color, width, dash = []) {
      if (points.length < 2) return;
      const ctx = this.context;
      ctx.beginPath();
      ctx.moveTo(...points[0]);
      for (const point of points.slice(1)) ctx.lineTo(...point);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.setLineDash(dash);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    drawGrid(project) {
      for (let side = -8; side <= 8; side++) {
        this.line([project([-4, side]), project([14, side])], sceneColors.grid, 1);
      }
      for (let forward = -4; forward <= 14; forward++) {
        this.line([project([forward, -8]), project([forward, 8])], sceneColors.grid, 1);
      }
    }

    worldToRover(frame, point) {
      const [east, north] = point;
      const dx = east - frame.pose[0], dy = north - frame.pose[1];
      const yaw = frame.heading_deg * radians;
      return [dx * Math.cos(yaw) + dy * Math.sin(yaw), dx * Math.sin(yaw) - dy * Math.cos(yaw)];
    }

    drawRoute(frame, project) {
      const screen = point => project(this.worldToRover(frame, point));
      const track = frame.track.map(screen);
      this.line(track, '#174855', 13);
      this.line(track, sceneColors.track, 4);
      this.line(frame.connector.map(screen), sceneColors.connector, 3, [8, 6]);
    }

    drawRover(project) {
      const ctx = this.context;
      const shadow = project([0, 0]);
      const scale = Math.abs(project([0, 1])[0] - shadow[0]);
      ctx.fillStyle = '#070c16b0';
      ctx.beginPath();
      ctx.ellipse(...shadow, scale * 0.56, scale * 0.39, 0, 0, Math.PI * 2);
      ctx.fill();
      for (const forward of [-0.28, 0.30]) {
        for (const side of [-0.34, 0.34]) {
          const center = project([forward, side, 0.13]);
          ctx.fillStyle = '#1b2737';
          ctx.strokeStyle = '#405167';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(center[0] - scale * 0.095, center[1] - scale * 0.125, scale * 0.19, scale * 0.25, 4);
          ctx.fill();
          ctx.stroke();
        }
      }
      if (!this.mesh) {
        const face = [[-0.4, -0.24, 0.23], [0.42, -0.24, 0.23], [0.42, 0.24, 0.23], [-0.4, 0.24, 0.23]];
        this.fillFace(face.map(project), '#788da6');
        return;
      }
      const points = this.mesh.vertices.map(([forward, left, up]) => project([forward, -left, up]));
      for (const [a, b, c, light] of this.mesh.faces) {
        this.fillFace([points[a], points[b], points[c]], `hsl(208 24% ${light}%)`);
      }
      this.line([project([0.38, -0.19, 0.32]), project([0.38, 0.19, 0.32])], '#b8f5ff', 2);
    }

    fillFace(points, color) {
      const ctx = this.context;
      ctx.beginPath();
      ctx.moveTo(...points[0]);
      for (const point of points.slice(1)) ctx.lineTo(...point);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    }

    drawIntent(frame, project) {
      const {target, curvature, lookahead_m, phase} = frame;
      if (!target) return;
      const destination = this.worldToRover(frame, target);
      const length = Math.max(0.32, Math.hypot(...destination));
      let arrow;
      if (phase === 'rotazione' || !Number.isFinite(curvature)) {
        arrow = [[0.38, 0, 0.25], [0.46, 0.16 * Math.sign(destination[1]), 0.25],
          [0.37, 0.42 * Math.sign(destination[1]), 0.25]];
      } else {
        const extent = Math.min(lookahead_m || length, length);
        arrow = Array.from({length: 17}, (_, i) => {
          const distance = extent * i / 16;
          if (Math.abs(curvature) < 0.001) return [distance, 0, 0.18];
          const angle = distance * curvature;
          return [Math.sin(angle) / curvature, (Math.cos(angle) - 1) / curvature, 0.18];
        });
      }
      const points = arrow.map(project);
      this.line(points, '#392c14', 9);
      this.line(points, sceneColors.intent, 4);
      const tip = points.at(-1), base = points.at(-3);
      const angle = Math.atan2(tip[1] - base[1], tip[0] - base[0]);
      this.fillFace([tip,
        [tip[0] - 14 * Math.cos(angle - 0.48), tip[1] - 14 * Math.sin(angle - 0.48)],
        [tip[0] - 14 * Math.cos(angle + 0.48), tip[1] - 14 * Math.sin(angle + 0.48)],
      ], sceneColors.intent);
    }
  }
  window.ReplayGuidanceView = ReplayGuidanceView;
})();
