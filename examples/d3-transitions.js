// d3 animated: SVG circles easing between layouts with d3 transitions
/* @artkit {
  mode: 'animated',
  size: '1080x1080',
  fps: 30,
  duration: 6,
} */

const { width, height } = artkit;
const svg = d3.select('body').append('svg').attr('width', width).attr('height', height);
svg.append('rect').attr('width', width).attr('height', height).attr('fill', '#111');

const n = 400;
const nodes = d3.range(n).map((i) => ({ i, hue: (i / n) * 360 }));
const layouts = [
  (d) => [width / 2 + Math.cos(d.i * 0.35) * d.i * 1.1, height / 2 + Math.sin(d.i * 0.35) * d.i * 1.1], // spiral
  (d) => [80 + (d.i % 20) * 48, 80 + Math.floor(d.i / 20) * 48], // grid
  (d) => [Math.random() * width, Math.random() * height], // scatter
];

const dots = svg.selectAll('circle').data(nodes).join('circle')
  .attr('r', 9)
  .attr('fill', (d) => d3.hsl(d.hue, 0.75, 0.6))
  .attr('cx', width / 2)
  .attr('cy', height / 2);

let step = 0;
function next() {
  const layout = layouts[step++ % layouts.length];
  dots.transition()
    .duration(1400)
    .delay((d) => d.i * 2)
    .ease(d3.easeCubicInOut)
    .attr('cx', (d) => layout(d)[0])
    .attr('cy', (d) => layout(d)[1])
    .end()
    .then(next); // d3's timers run on artkit's clock, so this stays frame-exact
}
next();
