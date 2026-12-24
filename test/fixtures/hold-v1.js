// p5 1.x preload: the clock waits for the image before drawing
/* @artkit { size: '40x40', libs: ['p5@1'] } */
let img;
function preload() {
  img = loadImage('red.png');
}
function setup() {
  createCanvas(windowWidth, windowHeight);
  noLoop();
}
function draw() {
  image(img, 0, 0, width, height);
  console.log(`center ${get(20, 20).join(',')}`);
}
