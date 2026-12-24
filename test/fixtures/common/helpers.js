// Shared helper, loaded by shared/main.js from one folder up
function dots(n) {
  for (let i = 0; i < n; i++) circle(random(width), random(height), random(3, 12));
}
