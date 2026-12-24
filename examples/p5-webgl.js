// p5 WebGL animated: a breathing ring of lit boxes
/* @artkit {
  mode: 'animated',
  canvas: 'webgl',
  size: '1080x1080',
  fps: 30,
  duration: 6,
} */

function setup() {
  // artkit.renderer is 'webgl' here (p5's WEBGL), or 'p2d' with --canvas 2d.
  createCanvas(windowWidth, windowHeight, artkit.renderer);
  noStroke();
}

function draw() {
  const t = millis() / 1000;
  background(12, 12, 20);
  ambientLight(40);
  directionalLight(255, 210, 160, -0.6, 0.8, -1);
  pointLight(80, 140, 255, 0, 0, 300);
  rotateX(0.9 + sin(t * 0.5) * 0.15);
  rotateZ(t * 0.4);
  const n = 48;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const r = 300 + sin(a * 3 + t * 2) * 40;
    push();
    translate(cos(a) * r, sin(a) * r, sin(a * 2 + t * 3) * 60);
    rotateZ(a);
    rotateY(t + i * 0.2);
    specularMaterial(220, 200 - i * 2, 160 + i * 2);
    shininess(40);
    box(36, 36, 90 + 60 * sin(t * 2 + i * 0.4));
    pop();
  }
}
