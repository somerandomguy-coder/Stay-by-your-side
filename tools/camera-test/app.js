const params = new URLSearchParams(location.search);
const TOTAL_MIN = Number(params.get('minutes')) || 30; // ?minutes= is only for self-testing the tool
const PHASES = [
  { from: 0, to: 8, text: 'Leave this window in front and study normally.' },
  { from: 8, to: 16, text: 'Put other windows on top of Chrome (work in another app).' },
  { from: 16, to: 23, text: 'Switch to a different Chrome tab, so this tab is hidden.' },
  { from: 23, to: 28, text: 'Minimize Chrome completely.' },
  { from: 28, to: 30, text: 'Come back to this tab and wait for it to finish.' },
];

const $ = (id) => document.getElementById(id);
let worker, stream, startedAt, timer, pcs = [], lastPhase = -1;

$('phases').innerHTML = PHASES.map((p, i) => `<div class="phase" id="ph${i}">Minute ${p.from}-${p.to}: ${p.text}</div>`).join('');

if (!('MediaStreamTrackProcessor' in window)) {
  $('status').innerHTML = '<span class="bad">This browser has no MediaStreamTrackProcessor. Open this page in Chrome or Edge.</span>';
  $('startBtn').disabled = true;
}

$('startBtn').onclick = start;
$('stopBtn').onclick = () => stop('stopped early');
if (params.has('autostart')) start();

async function start() {
  $('startBtn').disabled = true;
  if ($('notify').checked && Notification.permission === 'default') await Notification.requestPermission();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360, frameRate: 15 }, audio: false });
  } catch (err) {
    $('status').innerHTML = `<span class="bad">Couldn't open the camera: ${err.message}</span>`;
    $('startBtn').disabled = false;
    return;
  }
  $('preview').srcObject = stream;
  const track = stream.getVideoTracks()[0];
  const { width = 640, height = 360 } = track.getSettings();
  if ($('rtc').checked) await holdWebRtc(track);

  const processor = new MediaStreamTrackProcessor({ track });
  worker = new Worker('./worker.js', { type: 'module' });
  worker.onmessage = onWorkerMessage;
  worker.postMessage({ type: 'start', readable: processor.readable, width, height }, [processor.readable]);
  document.addEventListener('visibilitychange', () => worker?.postMessage({ type: 'visibility', hidden: document.hidden }));
  $('status').textContent = 'Starting the encoder...';
}

function onWorkerMessage(e) {
  const m = e.data;
  if (m.type === 'started') {
    startedAt = Date.now();
    $('status').textContent = `Recording (codec: ${m.codec}). The camera light stays on until it finishes.`;
    $('stopBtn').disabled = false;
    timer = setInterval(tick, 500);
    tick();
  } else if (m.type === 'stats') {
    $('raw').textContent = m.rawFrames;
    $('kept').textContent = `${m.frames.a} / ${m.frames.b} / ${m.frames.c}`;
    $('gap').innerHTML = `${m.maxGapB.toFixed(1)}s ${m.maxGapB > 3 ? '<span class="bad">(over 3s)</span>' : ''}`;
  } else if (m.type === 'done') {
    save(m.files, m.report);
  } else if (m.type === 'error') {
    $('status').innerHTML = `<span class="bad">Error: ${m.message}</span>`;
  }
}

function tick() {
  const sec = (Date.now() - startedAt) / 1000;
  $('clock').textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const min = sec / 60;
  const idx = PHASES.findIndex((p) => min >= p.from && min < p.to);
  if (idx !== lastPhase && idx >= 0) {
    lastPhase = idx;
    PHASES.forEach((_, i) => $('ph' + i).classList.toggle('now', i === idx));
    if ($('notify').checked && Notification.permission === 'granted' && idx > 0) {
      new Notification('Camera test', { body: PHASES[idx].text });
    }
  }
  if (min >= TOTAL_MIN) stop('finished');
}

function stop(reason) {
  if (!worker || $('stopBtn').disabled) return;
  clearInterval(timer);
  $('stopBtn').disabled = true;
  $('status').textContent = `Saving (${reason})...`;
  worker.postMessage({ type: 'stop' });
}

async function save(files, report) {
  stream.getTracks().forEach((t) => t.stop());
  pcs.forEach((pc) => pc.close());
  report.webrtcHeld = $('rtc').checked;
  report.userAgent = navigator.userAgent;
  report.finishedAt = new Date().toISOString();
  const d = new Date(); const folder = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const names = { a: 'a_1frame_every_5s.mp4', b: 'b_1fps.mp4', c: 'c_3s_clip_every_30s.mp4' };
  let savedTo = '';
  try {
    for (const [k, buf] of Object.entries(files)) await put(folder, names[k], buf);
    savedTo = await put(folder, 'report.json', JSON.stringify(report, null, 2));
  } catch (err) {
    $('status').innerHTML = `<span class="bad">Couldn't save to the Desktop (${err.message}). Is the black launcher window still open?</span>`;
    return;
  }
  $('status').textContent = 'Done.';
  renderResult(report, savedTo);
  if (Notification.permission === 'granted') new Notification('Camera test finished', { body: 'Come back to see the result.' });
}

async function put(folder, name, body) {
  const res = await fetch(`/save?folder=${encodeURIComponent(folder)}&name=${encodeURIComponent(name)}`, { method: 'POST', body });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()).folder;
}

function renderResult(r, savedTo) {
  const mark = (ok) => ok ? '<span class="ok">PASS</span>' : '<span class="bad">FAIL</span>';
  const rows = Object.entries(r.styles).map(([k, s]) =>
    `<tr><td>${k}) ${s.label}</td><td>${s.frames} frames</td><td>${(s.bytes / 1e6).toFixed(2)} MB</td><td>${s.projected10hMB} MB per 10h</td></tr>`).join('');
  $('result').innerHTML = `
    <h3>Result</h3>
    <p>Recorded ${(r.elapsedSec / 60).toFixed(1)} min, ${(r.hiddenSec / 60).toFixed(1)} min of it with the tab hidden. Codec: ${r.codec}.</p>
    <table>${rows}</table>
    <p>No gap over 3s in the 1 fps recording: ${mark(r.pass.noGapOver3s)} (longest ${r.maxGapBSec}s)<br>
       1 fps size under 150 MB per 10h: ${mark(r.pass.under150MBper10h)}</p>
    ${r.gapsOver3sInB.length ? `<p>Gaps over 3s:</p><pre>${r.gapsOver3sInB.map((g) => `at ${g.atSec}s, ${g.lengthSec}s long${g.hidden ? ' (tab hidden)' : ''}`).join('\n')}</pre>` : ''}
    <p>Files are in <b>${savedTo}</b>. Watch all three and pick the style you like.</p>
    ${!r.pass.noGapOver3s && !r.webrtcHeld ? '<p><b>Frames stopped while hidden.</b> Reload this page, tick "Hold a WebRTC connection" and run it once more.</p>' : ''}`;
}

// Fallback from the plan: Chrome throttles pages with an active WebRTC connection less.
// Loop the camera through two local peer connections.
async function holdWebRtc(track) {
  const a = new RTCPeerConnection(), b = new RTCPeerConnection();
  pcs = [a, b];
  a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate);
  b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate);
  b.ontrack = () => {};
  a.addTrack(track);
  await a.setLocalDescription(await a.createOffer());
  await b.setRemoteDescription(a.localDescription);
  await b.setLocalDescription(await b.createAnswer());
  await a.setRemoteDescription(b.localDescription);
}
