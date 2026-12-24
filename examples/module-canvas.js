// ES module + plain canvas: imports d3 (bundled), animates with requestAnimationFrame
/* @artkit {
  mode: 'animated',
  size: '1080x1080',
  fps: 30,
  duration: 6,
} */
import { Delaunay } from 'd3';

const { width, height } = artkit;
const dpr = devicePixelRatio;
const canvas = document.createElement('canvas');
canvas.width = width * dpr;
canvas.height = height * dpr;
canvas.style.width = `${width}px`;
canvas.style.height = `${height}px`;
document.body.append(canvas);
const ctx = canvas.getContext('2d');
ctx.scale(dpr, dpr);

const pts = Array.from({ length: 140 }, () => ({
  x: artkit.random(width),
  y: artkit.random(height),
  vx: artkit.random(-60, 60),
  vy: artkit.random(-60, 60),
}));

let last = performance.now();
function frame(now) {
  const dt = (now - last) / 1000;
  last = now;
  for (const p of pts) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.x < 0 || p.x > width) p.vx *= -1;
    if (p.y < 0 || p.y > height) p.vy *= -1;
  }
  const d = Delaunay.from(pts, (p) => p.x, (p) => p.y);
  ctx.fillStyle = '#0f0e17';
  ctx.fillRect(0, 0, width, height);
  const { triangles } = d;
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [pts[triangles[i]], pts[triangles[i + 1]], pts[triangles[i + 2]]];
    const area = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
    ctx.fillStyle = `hsl(${(200 + area / 60) % 360} 70% ${Math.max(18, 62 - area / 400)}%)`;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.fill();
  }
  ctx.strokeStyle = '#0f0e17';
  ctx.lineWidth = 2;
  ctx.beginPath();
  d.render(ctx);
  ctx.stroke();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
