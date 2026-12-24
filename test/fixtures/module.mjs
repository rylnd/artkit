// ES module importing d3 by name, bundled by artkit
import { scaleLinear } from 'd3';

const x = scaleLinear().domain([0, 1]).range([0, artkit.width]);
const canvas = document.createElement('canvas');
canvas.width = artkit.width;
canvas.height = artkit.height;
document.body.append(canvas);
const g = canvas.getContext('2d');
g.fillStyle = 'rgb(0, 128, 255)';
g.fillRect(0, 0, x(0.5), artkit.height);
console.log(`module-ok ${x(0.5)}`);
