// p5 animated: particles drifting through a Perlin-noise flow field
/* @artkit {
  mode: 'animated',
  size: '1080x1080',
  fps: 30,
  duration: 8,
  params: { particles: 3000, palette: 'ember' },
} */

const PALETTES = {
  ember: ['#16161a', '#f4a259', '#f25c54', '#f7d08a', '#5b8e7d'],
  sea: ['#0b132b', '#5bc0be', '#6fffe9', '#3a86ff', '#e0fbfc'],
  mono: ['#f2efe9', '#222222', '#444444', '#777777', '#111111'],
};

let palette;
let particles = [];

function setup() {
  // windowWidth/windowHeight equal the render size (artkit.width/height).
  createCanvas(windowWidth, windowHeight);
  palette = PALETTES[artkit.params.palette] ?? PALETTES.ember;
  background(palette[0]);
  for (let i = 0; i < artkit.params.particles; i++) {
    particles.push({ x: random(width), y: random(height), c: color(random(palette.slice(1))) });
  }
  strokeWeight(1.4);
}

function draw() {
  // Motion is scaled by deltaTime, so the piece looks the same at any --fps.
  const step = (deltaTime / 1000) * 90;
  const t = millis() / 1000;
  noStroke();
  fill(red(color(palette[0])), green(color(palette[0])), blue(color(palette[0])), 10);
  rect(0, 0, width, height);
  for (const p of particles) {
    const a = noise(p.x * 0.0025, p.y * 0.0025, t * 0.08) * TAU * 2;
    const nx = p.x + cos(a) * step;
    const ny = p.y + sin(a) * step;
    p.c.setAlpha(150);
    stroke(p.c);
    line(p.x, p.y, nx, ny);
    p.x = nx;
    p.y = ny;
    if (p.x < 0 || p.x > width || p.y < 0 || p.y > height) {
      p.x = random(width);
      p.y = random(height);
    }
  }
}
