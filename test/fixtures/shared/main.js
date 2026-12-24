// p5 still that uses a helper from ../common, for capture
/* @artkit { size: '100x100', libs: ['p5', '../common/helpers.js'] } */
function setup() {
  createCanvas(windowWidth, windowHeight);
  noLoop();
}
function draw() {
  background(250);
  noStroke();
  fill(30, 90, 200);
  dots(30);
}
