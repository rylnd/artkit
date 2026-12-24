// p5 sketch that throws on its second frame
function setup() {
  createCanvas(windowWidth, windowHeight);
}
function draw() {
  if (frameCount > 1) notDefined();
  background(0);
}
