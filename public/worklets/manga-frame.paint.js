/**
 * Cornice da tavola manga: tratto a china di spessore irregolare e retino nell'angolo.
 * Proprietà: --frame-ink (colore), --frame-weight (px), --frame-dots (0/1), --frame-seed (numero).
 */
registerPaint(
  'manga-frame',
  class {
    static get inputProperties() {
      return ['--frame-ink', '--frame-weight', '--frame-dots', '--frame-seed'];
    }

    paint(ctx, size, props) {
      const read = (name, fallback) => {
        const value = props.get(name)?.toString().trim();
        return value ? value : fallback;
      };
      const number = (name, fallback) => {
        const value = Number.parseFloat(read(name, ''));
        return Number.isFinite(value) ? value : fallback;
      };
      const { width, height } = size;
      const weight = number('--frame-weight', 3);
      let state = Math.floor(number('--frame-seed', 3)) * 7919 + 17;
      const random = () => {
        state = (state * 16807) % 2147483647;
        return state / 2147483647;
      };
      ctx.fillStyle = read('--frame-ink', '#09090b');

      // Quattro pennellate: ognuna parte piena, si assottiglia e supera di poco l'angolo.
      const inset = weight + 2;
      const stroke = (x1, y1, x2, y2) => {
        const length = Math.hypot(x2 - x1, y2 - y1) || 1;
        const nx = -(y2 - y1) / length;
        const ny = (x2 - x1) / length;
        const heavy = weight * (0.75 + random() * 0.45);
        const light = weight * (0.22 + random() * 0.3);
        const drift = (random() - 0.5) * 2.4;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2 + nx * drift, y2 + ny * drift);
        ctx.lineTo(x2 + nx * (light + drift), y2 + ny * (light + drift));
        ctx.lineTo((x1 + x2) / 2 + nx * heavy * 1.05, (y1 + y2) / 2 + ny * heavy * 1.05);
        ctx.lineTo(x1 + nx * heavy, y1 + ny * heavy);
        ctx.closePath();
        ctx.fill();
      };
      stroke(inset - 2, inset, width - inset + 3, inset);
      stroke(width - inset, inset - 3, width - inset, height - inset + 2);
      stroke(width - inset + 2, height - inset, inset - 3, height - inset);
      stroke(inset, height - inset + 3, inset, inset - 2);

      if (number('--frame-dots', 0) < 1) return;
      // Retino a 45 gradi: i punti crescono verso l'angolo in basso a destra.
      const step = 8;
      const reach = Math.min(width * 0.5, 190);
      for (let row = 0; row * step * 0.5 < height; row++) {
        const y = height - inset - 4 - row * step * 0.5;
        for (let col = 0; col * step < reach; col++) {
          const x = width - inset - 4 - col * step - (row % 2) * step * 0.5;
          const distance = (width - x) / reach + (height - y) / Math.min(height, 90);
          const radius = step * 0.36 * (1 - distance);
          if (radius < 0.6) continue;
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  },
);
