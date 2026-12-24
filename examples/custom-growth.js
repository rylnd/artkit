// custom (trigger): a recursive tree that calls artkit.capture() after each generation
/* @artkit {
  mode: 'custom',
  trigger: 'manual',
  size: '1080x1350',
  params: { generations: 9 },
} */

let branches = [];
let gen = 0;
let lastGrow = 0;

function setup() {
  createCanvas(windowWidth, windowHeight);
  background('#f3efe6');
  branches = [{ x: width / 2, y: height - 60, a: -HALF_PI, len: height * 0.22, w: 22 }];
}

function draw() {
  // One generation every 0.4s of sketch time.
  if (millis() - lastGrow < 400) return;
  lastGrow = millis();
  const next = [];
  for (const b of branches) {
    const x2 = b.x + cos(b.a) * b.len;
    const y2 = b.y + sin(b.a) * b.len;
    stroke(lerpColor(color('#3d2c23'), color('#7fb069'), gen / artkit.params.generations));
    strokeWeight(b.w);
    line(b.x, b.y, x2, y2);
    const kids = gen < 2 ? 2 : random() < 0.75 ? 2 : 3;
    for (let k = 0; k < kids; k++) {
      const spread = map(k, 0, kids - 1, -0.5, 0.5) + random(-0.12, 0.12);
      // Pull slightly back toward vertical so the crown stays balanced.
      const a = b.a + spread + (-HALF_PI - b.a) * 0.15;
      next.push({ x: x2, y: y2, a, len: b.len * random(0.68, 0.8), w: b.w * 0.68 });
    }
  }
  branches = next;
  gen++;
  artkit.capture(`gen-${gen}`); // saved once this frame finishes drawing
  if (gen >= artkit.params.generations) {
    noLoop();
    artkit.done();
  }
}
