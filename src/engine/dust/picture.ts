// What the restored picture shows: a palm by the water at dusk. Drawn once on a small canvas.
import type { Grey } from './shapes';

export function drawPicture(): Grey {
  const [w, h, k] = [120, 83, 4];
  const c = document.createElement('canvas');
  c.width = w * k;
  c.height = h * k;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.scale((w * k) / 150, (h * k) / 104);
  const down = (y0: number, y1: number, a: string, b: string) => {
    const fill = g.createLinearGradient(0, y0, 0, y1);
    fill.addColorStop(0, a);
    fill.addColorStop(1, b);
    g.fillStyle = fill;
    g.fillRect(0, y0, 150, y1 - y0);
  };
  down(0, 66, '#161616', '#6a6a6a');
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(96, 48, 17, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#2e2e2e';
  g.fill(new Path2D('M0 60Q22 50 48 59Q70 65 80 65L0 66Z'));
  down(66, 104, '#555', '#101010');
  g.fillStyle = '#f4f4f4';
  for (let i = 0; i < 9; i++) {
    const half = 17 - i * 1.2 + (i % 2) * 5;
    g.fillRect(96 - half, 68.5 + i * 3.8, half * 2, 1.7);
  }
  g.fillStyle = g.strokeStyle = '#000';
  g.lineCap = 'round';
  g.lineWidth = 4.2;
  g.stroke(new Path2D('M16 104Q30 66 58 30'));
  for (const [x, y, bend] of [[34, 6, 14], [31, 20, 12], [18, 27, 5], [-31, 6, 14], [-27, 22, 11], [-10, 28, 2], [15, -19, 5], [-19, -16, 6], [36, -8, 10]])
    g.fill(new Path2D(`M58 30Q${58 + x * 0.5} ${30 + y * 0.5 - bend} ${58 + x} ${30 + y}Q${58 + x * 0.45} ${30 + y * 0.5 - bend * 0.35} 58 31.5Z`));
  g.fill(new Path2D('M0 104Q14 92 44 104Z'));
  const from = g.getImageData(0, 0, w * k, h * k).data;
  const px = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = from[((y * k + 2) * w * k + x * k + 2) * 4] / 255;
  return { w, h, px };
}
