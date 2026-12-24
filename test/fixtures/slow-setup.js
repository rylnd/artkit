// p5 2.x async setup that waits on a timer, which runs on artkit's clock
/* @artkit { size: '20x20' } */
async function setup() {
  createCanvas(windowWidth, windowHeight);
  await new Promise((resolve) => setTimeout(resolve, 500));
}
function draw() {
  background(255, 0, 0);
  console.log(`draw ${frameCount} ${get(10, 10).join(',')}`);
}
