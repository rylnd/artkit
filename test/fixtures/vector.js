// d3 drawing into SVG
/* @artkit { size: '200x100', canvas: 'svg' } */
const svg = d3.select('body').append('svg').attr('width', artkit.width).attr('height', artkit.height);
svg
  .selectAll('circle')
  .data(d3.range(10))
  .join('circle')
  .attr('cx', (d) => 10 + d * 20)
  .attr('cy', 50)
  .attr('r', 8)
  .attr('fill', (d) => d3.interpolateViridis(d / 9));
