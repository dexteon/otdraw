// Regression checks that need a real browser: exports, focus, reload and markup in imported files.
// OTDRAW_HTML picks another copy of the page, OTDRAW_OUT keeps the exported files.
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const url = pathToFileURL(process.env.OTDRAW_HTML || path.resolve(here, '..', 'index.html')).href;
const outDir = process.env.OTDRAW_OUT;
if (outDir) mkdirSync(outDir, { recursive: true });

let pass = 0, fail = 0;
const browser = await chromium.launch({ headless: true });
const requests = [], errors = [];
async function check(name, storage, fn) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('request', r => { if (r.url() !== url && !/^(blob|data):/.test(r.url())) requests.push(r.url()); });
  page.on('pageerror', e => errors.push(name + ': ' + e.message));
  try {
    await page.goto(url);
    if (storage) { await page.evaluate(d => { applyLoadedDoc(d); localStorage.setItem(LS_KEY, JSON.stringify(d)); }, storage); await page.reload(); }
    await page.waitForTimeout(300);
    await page.waitForFunction('tweenRAF===null');
    const bad = await fn(page);
    if (bad) throw new Error(bad);
    console.log('  PASS ' + name); pass++;
  } catch (e) { console.log('  FAIL ' + name + ': ' + String(e.message).split('\n')[0].slice(0, 260)); fail++; }
  await ctx.close();
}
const node = (id, x, y, extra) => ({ id, type: 'server', x, y, label: id, color: '#38bdf8', meta: {}, fx: {}, ...extra });
const doc = (nodes, edges = [], zones = []) => ({ nodes, edges, zones, journey: { steps: [] } });
const link = (id, a, b, extra) => ({ id, a, b, dash: 'solid', mode: 'curve', anim: false, label: '', ...extra });
// run an export function and hand back what it would have downloaded
const grab = (page, fn) => page.evaluate(async f => {
  const real = download; let got = null;
  download = (name, blob) => { got = { name, blob }; };
  try { await window.eval(f + '()'); } catch (e) { return { error: String(e && e.message || e.type || e) }; }
  for (let i = 0; i < 60 && !got; i++) await new Promise(r => setTimeout(r, 100));
  download = real;
  if (!got || !got.blob) return { error: 'nothing exported', toast: document.querySelector('#toast').textContent };
  const u = URL.createObjectURL(got.blob); const img = new Image();
  const ok = await new Promise(r => { img.onload = () => r(true); img.onerror = () => r(false); img.src = u; });
  let colours = 0;
  if (ok) {
    const c = document.createElement('canvas'); c.width = Math.min(img.width, 1600); c.height = Math.min(img.height, 1600);
    const x = c.getContext('2d'); x.drawImage(img, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data;
    const s = new Set(); for (let i = 0; i < d.length; i += 4) s.add(d[i] << 16 | d[i + 1] << 8 | d[i + 2]); colours = s.size;
  }
  const bytes = new Uint8Array(await got.blob.arrayBuffer()); let b = ''; for (let i = 0; i < bytes.length; i += 8192) b += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { name: got.name, ok, w: img.width, h: img.height, colours, data: btoa(b) };
}, fn);
const keep = (name, r) => { if (outDir && r.data) writeFileSync(path.join(outDir, name), Buffer.from(r.data, 'base64')); };

const demo = doc(
  [node('n1', 0, 0, { type: 'startend', label: 'Start here' }), node('n2', 260, 0, { type: 'document', label: 'Report' }), node('n3', 480, 0, { type: 'connector', label: 'A' }),
    node('n4', 0, 200, { type: 'plc', label: 'PLC-1', meta: { ip: '10.0.0.1' }, fx: { halo: true } }), node('n5', 300, 200, { type: 'malware', label: 'Bad' }), node('n6', 620, 200, { type: 'hmi', label: 'HMI' }),
    node('n7', 640, 0, { type: 'manualinput', label: 'Typed' }), node('n8', 800, 0, { type: 'delay', label: 'Wait' })],
  [link('e1', 'n1', 'n2', { anim: true, label: 'Modbus/TCP read only' }), link('e2', 'n4', 'n5', { dash: 'sneakernet', label: 'usb' }), link('e3', 'n5', 'n6', { mode: 'ortho', label: 'opc' })],
  [{ id: 'z1', x: -60, y: 150, w: 860, h: 260, label: 'Lanes', color: '#a78bfa', kind: 'swimlane', lanes: ['One', 'Two'], orient: 'h' }]);

for (const [kind, text] of [['csv', 'name\n=<img src onerror=a()>'], ['csv', 'name\n=<style onload=a()>'], ['json', '<img src onerror=a()>']]) {
  await check('ingest preview runs no markup from a ' + kind + ' file ' + text.slice(-10), null, async p => {
    await p.evaluate(() => { window.a = () => { window.ran = 1; }; });
    await p.click('#btnIngest'); await p.selectOption('#igSource', kind); await p.fill('#igPaste', text); await p.click('#igParseBtn');
    await p.waitForTimeout(200);
    return (await p.evaluate(() => window.ran)) ? 'script from the file ran' : '';
  });
}
await check('a sneakernet link survives a reload', null, async p => {
  await p.evaluate(() => { state.edges[0].dash = 'sneakernet'; state.nodes[0].label = 'MINE'; commit(); });
  await p.waitForTimeout(600); await p.reload(); await p.waitForTimeout(700);
  const r = await p.evaluate(() => ({ a: state.nodes[0].label, b: JSON.parse(localStorage.getItem(LS_KEY)).nodes[0].label }));
  return r.a === 'MINE' && r.b === 'MINE' ? '' : JSON.stringify(r);
});
await check('opening the PlantUML panel changes nothing', null, async p => {
  const a = await p.evaluate(() => serialize());
  await p.click('#btnPuml'); await p.waitForTimeout(700);
  const b = await p.evaluate(() => serialize());
  return a === b ? '' : 'types now ' + JSON.parse(b).nodes.map(n => n.type).join();
});
await check('the PlantUML text box fills the panel and shows its example', null, async p => {
  await p.click('#btnPuml'); await p.waitForTimeout(400);
  const r = await p.evaluate(() => { const t = document.querySelector('#pumlPaste'); return [t.offsetHeight, t.placeholder.includes('@enduml')]; });
  return r[0] > 300 && r[1] ? '' : r.join();
});
await check('typing in the PlantUML panel, then undo, updates the text', null, async p => {
  await p.click('#btnPuml');
  await p.waitForTimeout(400);
  await p.evaluate(() => { const t = document.querySelector('#pumlPaste'); t.value = t.value.replace('PLC-101', 'PLC-999'); t.oninput(); });
  await p.waitForTimeout(700);
  const mid = await p.evaluate(() => state.nodes[3].label + '/' + state.nodes[3].type);
  await p.evaluate(() => undo());
  const end = await p.evaluate(() => state.nodes[3].label + ' ' + document.querySelector('#pumlPaste').value.includes('PLC-999'));
  return mid === 'PLC-999/plc' && end === 'PLC-101 false' ? '' : mid + ' then ' + end;
});
await check('rename in the panel, click away, reload', null, async p => {
  await p.waitForTimeout(500); /* let the save made at startup finish first */
  await p.evaluate(() => { select({ type: 'node', id: 'n1' }); });
  await p.fill('#pLabel', 'Renamed'); await p.mouse.click(180, 62); await p.waitForTimeout(600); await p.reload();
  const l = await p.evaluate(() => state.nodes[0].label);
  return l === 'Renamed' ? '' : 'label is ' + l;
});
await check('double-click opens the label box on top of the shape', null, async p => {
  const b = await p.locator('g.nodeg[data-id=n4] .card').boundingBox();
  await p.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2);
  const e = await p.locator('#labelEditor').boundingBox();
  if (!e) return 'no label box';
  const dx = Math.round(e.x + e.width / 2 - b.x - b.width / 2), dy = Math.round(e.y + e.height / 2 - b.y - b.height / 2);
  return Math.abs(dx) < 12 && Math.abs(dy) < 12 ? '' : 'off by ' + dx + ',' + dy;
});
await check('connect tool: click, then click', null, async p => {
  await p.evaluate(() => { state.edges = []; commit(); renderAll(); setTool('connect'); });
  for (const id of ['n4', 'n5']) { const b = await p.locator('g.nodeg[data-id=' + id + '] .card').boundingBox(); await p.mouse.click(b.x + 20, b.y + 20); }
  const n = await p.evaluate(() => state.edges.map(e => e.a + e.b).join());
  return n === 'n4n5' ? '' : 'links: ' + n;
});
for (const how of ['drag from a port', 'connect tool with a moving mouse']) {
  await check(how + ' links two shapes', doc([node('n1', 0, 0), node('n2', 400, 0)]), async p => {
    const at = (id, k) => p.evaluate(([id, k]) => { const r = document.querySelectorAll('g.nodeg[data-id=' + id + '] .port')[k].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, [id, k]);
    const a = await at('n1', 1), b = await at('n2', 3), tool = how.startsWith('connect');
    if (tool) await p.evaluate(() => setTool('connect'));
    const inA = tool ? [a[0] - 30, a[1]] : a, inB = tool ? [b[0] + 30, b[1]] : b;
    await p.mouse.move(...inA, { steps: 3 }); await p.mouse.down(); if (tool) await p.mouse.up();
    await p.mouse.move((a[0] + b[0]) / 2, a[1] + 9, { steps: 4 }); await p.mouse.move(...inB, { steps: 4 });
    if (tool) await p.mouse.down(); await p.mouse.up();
    const n = await p.evaluate(() => state.edges.map(e => e.a + e.b).join());
    return n === 'n1n2' ? '' : 'links: ' + n;
  });
}
await check('Tab then Space presses a toolbar button', null, async p => {
  await p.evaluate(() => { window.hit = 0; document.querySelector('#btnGrid').addEventListener('click', () => window.hit++); });
  for (let i = 0; i < 30; i++) { await p.keyboard.press('Tab'); if (await p.evaluate(() => document.activeElement.id === 'btnGrid')) break; }
  await p.keyboard.press('Space');
  return (await p.evaluate(() => window.hit)) === 1 ? '' : 'not pressed';
});
await check('changing a link with the arrow keys keeps the focus', null, async p => {
  await p.evaluate(() => { select({ type: 'edge', id: 'e1' }); document.querySelector('#eDash').focus(); });
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
  const r = await p.evaluate(() => document.activeElement.id + ' ' + state.edges[0].dash);
  return r === 'eDash dotted' ? '' : r;
});
await check('link label background fits the text', demo, async p => {
  const r = await p.evaluate(() => { const g = document.querySelector('g.edge[data-id=e1]'); return [g.querySelector('rect').getBBox().width, g.querySelector('text').getBBox().width]; });
  return r[0] >= r[1] && r[0] < r[1] * 1.6 ? '' : r.join(' for text ');
});
await check('start and end symbol sits around its label', demo, async p => {
  const r = await p.evaluate(() => { const b = document.querySelector('g.nodeg[data-id=n1] path').getBBox(); return [b.x, b.width, nodeW(state.nodes[0])]; });
  return Math.abs(r[0]) < 1 && Math.abs(r[1] - r[2]) < 1 ? '' : r.join();
});
for (const [fn, file] of [['exportSVG', 'demo.svg'], ['exportPNG', 'demo.png'], ['exportGIF', 'demo.gif']]) {
  await check(fn + ' of a mixed diagram', demo, async p => {
    await p.evaluate(() => { select({ type: 'edge', id: 'e1' }); });
    const r = await grab(p, fn); keep(file, r);
    if (r.error || !r.ok) return r.error || 'file does not open';
    if (r.colours < 40) return 'only ' + r.colours + ' colours';
    if (fn === 'exportSVG') {
      const s = Buffer.from(r.data, 'base64').toString();
      const missing = [...new Set([...s.matchAll(/url\((?:&quot;|")?#(\w+)/g)].map(m => m[1]))].filter(id => !s.includes('id="' + id + '"'));
      if (missing.length) return 'undefined references ' + missing;
      if (/<g class="footstep"[^>]*data-phase="[^"]*">/.test(s)) return 'footsteps left at 0,0';
    }
    return '';
  });
}
await check('export works with a non-breaking space and a control character in a label', doc([node('n1', 0, 0, { label: 'Pump\u00a01\u0007' })]), async p => {
  const r = await grab(p, 'exportPNG');
  return r.error || (r.ok ? '' : 'file does not open');
});
await check('export of a very wide diagram still gives a picture', doc([node('n1', 0, 0), node('n2', 40000, 300)]), async p => {
  for (const f of ['exportPNG', 'exportGIF']) { const r = await grab(p, f); if (r.error || !r.ok) return f + ' ' + (r.error || 'does not open'); }
  return '';
});
await check('a shape far from the start loads and the view recovers', null, async p => {
  await p.evaluate(() => { applyLoadedDoc(JSON.parse('{"nodes":[{"id":"n1","type":"plc","x":1e999,"y":0}],"edges":[],"zones":[]}')); zoomFit(); });
  await p.waitForTimeout(500);
  return (await p.evaluate(() => [view.x, view.y, view.k].every(isFinite))) ? '' : 'view is not a number';
});
await browser.close();
console.log('  requests off the page: ' + requests.length + ', page errors: ' + errors.length + (errors.length ? ' ' + [...new Set(errors)].slice(0, 6).join(' ; ') : ''));
if (requests.length || errors.length) fail++;
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
