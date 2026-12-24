// p5 2.x async setup: the clock waits for the image before drawing
/* @artkit { size: '40x40' } */
let img;
async function setup() {
  createCanvas(windowWidth, windowHeight);
  img = await loadImage('red.png');
  noLoop();
}
function draw() {
  image(img, 0, 0, width, height);
  console.log(`center ${get(20, 20).join(',')}`);
}
