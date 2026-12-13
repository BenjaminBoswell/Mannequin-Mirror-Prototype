import { setupCharts } from './charts.js';
import { setupStudio } from './studio.js';

const status = document.getElementById('connection-status');
const charts = setupCharts(document.getElementById('charts-body'));
const capturesURL = '/api/color-captures';

async function get(url) {
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Could not read ' + url);
    return response;
}

async function start() {
    // MySQL counts every joint. The timeline still advances by one pose.
    async function captureBoundary() {
        try {
            const summary = await (await get('/api/capture-summary')).json();
            if (Number.isSafeInteger(summary.jointRows)) {
                document.getElementById('joint-count').textContent =
                    summary.jointRows.toLocaleString() + ' joint rows in MySQL';
                document.getElementById('collection-counts').textContent = summary.scenarios
                    .map(item => item.name + ' (' + item.jointRows.toLocaleString() + ')').join(' · ');
            }
            return Number.isSafeInteger(summary.latestId) ? summary.latestId : null;
        }catch { return null; }
    }

    const studio = await setupStudio(captureBoundary, charts.showFrameCounts);
    let initialized = false;
    let recent = [];
    let chartCursor = 0;

    // Resume from the last saved ID, including captures made while offline.
    async function refreshCaptures(){
        try{
            const previous = chartCursor;
            const firstLoad = !initialized;
            if (!initialized){
                recent = await (await get(capturesURL)).json();
                chartCursor = recent[0]?.id ?? 0;
                await studio.library.prime(chartCursor);
                charts.showHistory(recent);
                initialized = true;
            }

            // Another tab may already have added a frame to the library.
            let cursor = Math.min(await studio.library.cursor(), chartCursor);
            let more;
            do {
                const response = await get(capturesURL + '?since=' + cursor);
                const rows = await response.json();
                const next = Number(response.headers.get('X-Next-Capture-ID'));
                more = response.headers.get('X-More-Captures') === 'true';
                if (next > cursor){
                    await studio.library.receive(rows, next, cursor);
                    const byID = new Map(recent.map(pose => [pose.id, pose]));
                    for (const pose of rows) byID.set(pose.id, pose);
                    recent = [...byID.values()].sort((a, b) => b.id -a.id).slice(0, 100);
                    charts.showHistory(recent);
                } else if (more) throw new Error('Capture page did not advance.');
                cursor = next;
                chartCursor = Math.max(chartCursor, next);
            } while (more);
            if (firstLoad || chartCursor !== previous) captureBoundary();
            status.textContent = 'Listening for phone captures';
        } catch{
            status.textContent = 'Capture connection interrupted * reconnecting';
        }
        setTimeout(refreshCaptures, 1200);
    }

    async function refreshLive() {
        if(studio.isLive()){
            try
            {
                const pose = await (await get('/api/live-color-markers')).json();
                studio.showLive(pose, false);
            } catch {
                studio.showLive(null, true);
            }
        }
        setTimeout(refreshLive, 450);
    }

    refreshCaptures();
    refreshLive();

}

start().catch(() => {
  status.textContent = 'Could not open animation storage. Allow site storage and reload this page.';
});
