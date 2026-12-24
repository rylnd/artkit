// custom mode: the sketch decides which frames to keep
/* @artkit { mode: 'custom', size: '40x40' } */
let n = 0;
function setup() {
  createCanvas(windowWidth, windowHeight);
}
function draw() {
  background(n * 60);
  if (frameCount % 3 === 0) {
    n++;
    artkit.capture(`step-${n}`);
    if (n === 3) artkit.done();
  }
}
