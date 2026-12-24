// Plain script with no p5: logs what each animation frame sees of the clock.
const start = Date.now();
const canvas = document.createElement('canvas');
canvas.width = artkit.width;
canvas.height = artkit.height;
document.body.append(canvas);
function frame(t) {
  console.log(`frame-time ${t} ${performance.now()} ${Date.now() - start}`);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
