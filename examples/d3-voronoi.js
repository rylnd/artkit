// d3 still SVG: relaxed Voronoi cells, exported as a vector .svg
/* @artkit {
  mode: 'still',
  canvas: 'svg',
  size: '1200x1200',
  params: { points: 260, relax: 3 },
} */

const { width, height, params } = artkit;
const svg = d3.select('body').append('svg').attr('width', width).attr('height', height).attr('viewBox', [0, 0, width, height]);

let pts = d3.range(params.points).map(() => [Math.random() * width, Math.random() * height]);
// Lloyd relaxation: move each point to its cell's centroid a few times.
for (let i = 0; i < params.relax; i++) {
  const v = d3.Delaunay.from(pts).voronoi([0, 0, width, height]);
  pts = pts.map((_, j) => d3.polygonCentroid(v.cellPolygon(j)));
}
const voronoi = d3.Delaunay.from(pts).voronoi([0, 0, width, height]);
const color = d3.scaleSequential(d3.interpolateRgbBasis(['#0d1b2a', '#1b4965', '#5fa8d3', '#cae9ff', '#ffd6a5', '#ff7b54']))
  .domain([0, width + height]);

svg.append('rect').attr('width', width).attr('height', height).attr('fill', '#0d1b2a');
svg.append('g')
  .selectAll('path')
  .data(pts)
  .join('path')
  .attr('d', (_, i) => voronoi.renderCell(i))
  .attr('fill', ([x, y]) => color(x + y + (Math.random() - 0.5) * 260))
  .attr('stroke', '#0d1b2a')
  .attr('stroke-width', 3)
  .attr('stroke-linejoin', 'round');
svg.append('g')
  .selectAll('circle')
  .data(pts)
  .join('circle')
  .attr('cx', (d) => d[0])
  .attr('cy', (d) => d[1])
  .attr('r', () => 1.5 + Math.random() * 3)
  .attr('fill', '#0d1b2a');
