import { label, names } from './markers.js';
import { drawTrace } from './plot.js';

export function setupCharts(container) {
  container.innerHTML = `
    <div class="chart-block">
      <h3 id="frame-chart-title">Frames by animation</h3>
      <ul id="frame-bars" class="chart-bars" aria-labelledby="frame-chart-title" tabindex="0"></ul>
    </div>
    <div class="chart-block">
      <h3>Marker history</h3>
      <label>Marker <select id="trace-marker"></select></label>
      <svg id="trace-plot" viewBox="0 0 600 160" role="img"></svg>
      <p id="trace-note"></p>
    </div>`;

  const find = id => container.querySelector('#' + id);
  const bars = find('frame-bars');
  const picker = find('trace-marker');
  for (const name of names) picker.add(new Option(label(name), name));
  picker.value = 'right_hand';
  let history = [];

  // All bars share the same scale, including animations with zero frames.
  function showFrameCounts(animations) {
    const maximum = Math.max(1, ...animations.map(item => item.frameCount));
    bars.replaceChildren();
    for (const animation of animations) {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = animation.name;

      const bar = document.createElement('div');
      bar.className = 'frame-bar';
      bar.style.height = (100 * animation.frameCount / maximum) + '%';
      const count = document.createElement('strong');
      count.textContent = animation.frameCount.toLocaleString();
      bar.append(count);
      item.append(name, bar);
      bars.append(item);
    }
  }

  function showTrace() {
    const svg = find('trace-plot');
    svg.setAttribute('aria-label', label(picker.value) + ' XYZ in centimeters across recent saved poses');
    svg.style.display = history.length ? '' : 'none';
    find('trace-note').textContent = drawTrace(svg, history, picker.value);
  }

  // Marker history uses the latest 100 saved phone poses, oldest first.
  function showHistory(recent) {
    history = recent.slice(0, 100).reverse();
    showTrace();
  }

  picker.addEventListener('change', showTrace);
  showTrace();
  return { showFrameCounts, showHistory };
}
