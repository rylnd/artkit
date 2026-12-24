// p5 still on a cleared (transparent) canvas
/* @artkit { size: '60x60' } */
function setup() {
  createCanvas(windowWidth, windowHeight);
  noLoop();
}
function draw() {
  clear();
  noStroke();
  fill(230, 80, 40);
  circle(width / 2, height / 2, width / 2);
}
