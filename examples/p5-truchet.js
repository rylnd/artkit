// p5 still: a seeded Truchet tiling, drawn once with noLoop()
/* @artkit {
  mode: 'still',
  size: '1200x1500',
  params: { cells: 12 },
} */

function setup() {
  createCanvas(windowWidth, windowHeight);
  noLoop(); // still mode captures as soon as a noLoop()'d sketch has drawn
}

function draw() {
  const ink = [null, '#e9c46a', '#e76f51', '#264653']; // inner → outer
  background('#f6f1e7');
  const s = width / artkit.params.cells;
  const rows = ceil(height / s);
  noFill();
  strokeCap(ROUND);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < artkit.params.cells; i++) {
      push();
      translate(i * s + s / 2, j * s + s / 2);
      rotate(floor(random(4)) * HALF_PI);
      translate(-s / 2, -s / 2);
      for (let k = 3; k >= 1; k--) {
        stroke(ink[k]);
        strokeWeight((s / 9) * k * 0.55);
        arc(0, 0, s, s, 0, HALF_PI);
        arc(s, s, s, s, PI, PI + HALF_PI);
      }
      pop();
    }
  }
}
