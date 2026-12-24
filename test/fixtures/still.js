// p5 still: random dots, drawn once
/* @artkit { size: '120x80' } */
function setup() {
  createCanvas(windowWidth, windowHeight);
  noLoop();
}
function draw() {
  background(240);
  noStroke();
  for (let i = 0; i < 40; i++) {
    fill(random(255), random(255), random(255));
    circle(random(width), random(height), random(4, 20));
  }
}
