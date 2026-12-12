import { chains, names, label } from './markers.js';

const colors = ['#fd0000', '#00d46a', '#009dff', '#ffd448', '#ff0077'];
const colorByName = Object.fromEntries(chains.flatMap((chain, i) =>
  (i === 0 ? chain : chain.slice(1)).map(name => [name, colors[i]])
));

function svgNode(type, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', type);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

//Both projections share one scale

export function scaleFor(markers) {
  if (!markers) return 1;
  const extent = Math.max(1, ...Object.values(markers).flatMap(point =>
    [Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)]
  ));
  return 132 / extent;
}

export function draw(svg, axis, markers, options = {}) {
  svg.replaceChildren();
  if (!markers) {
    const text = svgNode('text', { x: 180, y: 150 });
    text.textContent = options.empty || 'Waiting for a pose';
    svg.append(text);
    return;
  }
  const scale = options.scale || scaleFor(markers);
  const px = name => 180 + markers[name][axis] * scale;
  const py = name => 150 - markers[name].y * scale;
  const visible = name => !options.side || !name.startsWith(options.side === 'left' ? 'right_' : 'left_');
  for (const chain of chains) {
    for (let i = 1; i < chain.length; i++) {
      const name = chain[i], parent = chain[i - 1];
      if (!visible(name)) continue;
      svg.append(svgNode('line', { x1: px(parent), y1: py(parent), x2: px(name), y2: py(name),
        stroke: '#465d55', 'stroke-width': 3, 'stroke-linecap': 'round' }));
    }
  }
  for (const name of names.filter(visible)) {
    const selected = options.selected === name;
    const dot = svgNode('circle', {
      cx: px(name), cy: py(name), r: selected ? 7 : 5, fill: colorByName[name],
      stroke: selected ? '#132b26' : 'white', 'stroke-width': selected ? 2.5 : 1.5, 'data-name': name
    });
    const title = svgNode('title', {});
    title.textContent = label(name);
    dot.append(title);
    svg.append(dot);
  }
}


// every chart sample comes from a saved database row, in capture order
export function drawTrace(svg, rows, name) {
  svg.replaceChildren();
  if (!rows.length) return 'Save a phone pose to plot this marker.';
  const axes = ['x', 'y', 'z'];
  const samples = rows.map(row => row.markers[name]);
  const values = samples.flatMap(point => axes.map(axis => point[axis]));
  const low = Math.floor(Math.min(0, ...values)), high = Math.max(low + 1, Math.ceil(Math.max(0, ...values)));
  const x = i => rows.length === 1 ? 300 : 42 + 536 * i / (rows.length - 1);
  const y = value => 124 - 108 * (value - low) / (high - low);
  const text = (cx, cy, value) => {
    const node = svgNode('text', { x: cx, y: cy });
    node.textContent = value;
    svg.append(node);
  };
  for (const value of new Set([low, 0, high])) {
    svg.append(svgNode('line', { x1: 40, y1: y(value), x2: 580, y2: y(value), stroke: '#d6dfd8' }));
    text(17, y(value) + 4, value);
  }
  for (const [i, axis] of axes.entries()) {
    const color = ['#b93231', '#19864f', '#277cb2'][i];
    const points = samples.map((point, j) => x(j) + ',' + y(point[axis])).join(' ');
    svg.append(svgNode('polyline', { points, fill: 'none', stroke: color, 'stroke-width': 2 }));
    svg.append(svgNode('circle', { cx: x(samples.length - 1), cy: y(samples.at(-1)[axis]), r: 3, fill: color }));
  }
  text(x(0), 150, '#' + rows[0].id);
  if (rows.length > 1) text(x(rows.length - 1), 150, '#' + rows.at(-1).id);
  return 'X in red, Y in green, Z in blue · centimeters · ' + rows.length + ' saved poses in capture order.';
}