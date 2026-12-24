// p5 animation driven by millis(), so it plays the same at any fps
function setup() {
  createCanvas(windowWidth, windowHeight);
}
function draw() {
  background(20);
  fill(255);
  circle((millis() / 10) % width, height / 2, 10);
}
