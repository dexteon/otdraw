// Regression tests from the December 2026 bug review. Each block names the fault it guards.
const assert = require('assert');
const { load } = require('./harness');

let pass = 0, fail = 0;
const only = process.argv[2];
function check(name, fn) {
  if (only && !name.startsWith(only)) return;
  try { fn(); console.log('  PASS ' + name); pass++; }
  catch (e) { console.log('  FAIL ' + name + ': ' + String(e.message).split('\n').slice(0, 6).join(' | ').slice(0, 300)); fail++; }
}
const node = (id, x, y, extra) => ({ id, type: 'server', x, y, label: id, color: '#38bdf8', meta: {}, fx: {}, ...extra });
const edge = (id, a, b, extra) => ({ id, a, b, dash: 'solid', mode: 'straight', anim: false, label: '', ...extra });
const zone = (id, x, y, w, h, extra) => ({ id, x, y, w, h, label: id, color: '#38bdf8', kind: 'zone', lanes: ['Lane 1'], orient: 'h', ...extra });
const doc = (nodes, edges = [], zones = [], steps = []) => ({ nodes, edges, zones, journey: { steps } });
const KEY = 'otdraw.doc.v1';
const open = (d, o) => load({ storage: { [KEY]: JSON.stringify(d) }, ...o });
const distinct = a => new Set(a).size === a.length;

/* ---------- saved work ---------- */
check('boot: a saved diagram with a sneakernet link opens again', () => {
  const t = open(doc([node('n1', 0, 0), node('n2', 300, 0)], [edge('e1', 'n1', 'n2', { dash: 'sneakernet' })]));
  assert.deepStrictEqual(t.json('state.nodes.map(n=>n.label)'), ['n1', 'n2']);
  t.flush();
  assert.strictEqual(JSON.parse(t.store.get(KEY)).nodes.length, 2);
});
check('boot: a saved diagram that cannot be opened is kept as a backup', () => {
  const raw = JSON.stringify({ nodes: 'broken', precious: 'data' });
  const t = load({ storage: { [KEY]: raw } });
  t.flush();
  assert.ok([...t.store.values()].includes(raw), 'the unreadable save was overwritten');
});
check('load: orthogonal links stay orthogonal', () => {
  const t = open(doc([node('n1', 0, 0), node('n2', 300, 300)], [edge('e1', 'n1', 'n2', { mode: 'ortho' })]));
  assert.strictEqual(t.run('state.edges[0].mode'), 'ortho');
});
check('autosave: undo and redo are saved too', () => {
  const t = open(doc([node('n1', 0, 0)]));
  t.run("addNode('plc',100,100)"); t.flush();
  assert.strictEqual(JSON.parse(t.store.get(KEY)).nodes.length, 2);
  t.run('undo()'); t.flush();
  assert.strictEqual(JSON.parse(t.store.get(KEY)).nodes.length, 1);
  t.run('redo()'); t.flush();
  assert.strictEqual(JSON.parse(t.store.get(KEY)).nodes.length, 2);
});
check('autosave: an edit made just before the page closes is saved', () => {
  const t = open(doc([node('n1', 0, 0)])); t.flush();
  t.run("addNode('plc',100,100)");
  t.win('pagehide'); t.win('beforeunload');
  assert.strictEqual(JSON.parse(t.store.get(KEY)).nodes.length, 2);
});
check('autosave: the user is told when the browser refuses the save', () => {
  const t = open(doc([node('n1', 0, 0)]), { quota: true });
  t.get('#toast').textContent = '';
  t.run("addNode('plc',100,100)"); t.flush();
  assert.ok(/save/i.test(t.get('#toast').textContent), 'no message shown');
});
check('label panel: a rename followed by a click on empty canvas is committed', () => {
  const t = open(doc([node('n1', 0, 0)])); t.flush();
  t.run("select({type:'node',id:'n1'})");
  t.get('#pLabel').value = 'Renamed'; t.el('#pLabel', 'input');
  t.down(700, 500, {}); t.el('#pLabel', 'blur'); t.up(700, 500, {}); t.flush();
  assert.strictEqual(JSON.parse(t.store.get(KEY)).nodes[0].label, 'Renamed');
});

/* ---------- undo history ---------- */
check('undo: one undo too many does not lose the next undo step', () => {
  const t = open(doc([node('n1', 0, 0)]));
  t.run('undo()'); t.run("addNode('plc',100,100)"); t.run('undo()');
  assert.strictEqual(t.run('state.nodes.length'), 1);
});
check('undo: leaving the label box unchanged keeps the redo list', () => {
  const t = open(doc([node('n1', 0, 0)]));
  t.run("addNode('plc',100,100)"); t.run('undo()');
  t.run("select({type:'node',id:'n1'})"); t.el('#pLabel', 'blur');
  t.run('redo()');
  assert.strictEqual(t.run('state.nodes.length'), 2);
});

/* ---------- ids ---------- */
check('ids: shapes added after an ingest get their own ids', () => {
  const t = open(doc([]));
  t.run("applyIngest({assets:[{name:'A',type:'',ip:'',group:'S',mappedType:'server'}]},'replace')");
  t.run("addNode('plc',500,500);addNode('plc',700,700);addZone(0,0,99,99);addZone(5,5,99,99)");
  assert.ok(distinct(t.json('state.nodes.map(n=>n.id)')), t.run('state.nodes.map(n=>n.id).join()'));
  assert.ok(distinct(t.json('state.zones.map(n=>n.id)')), t.run('state.zones.map(n=>n.id).join()'));
});
check('ids: two merges in a row do not reuse ids', () => {
  const t = open(doc([]));
  const one = n => "applyIngest({devices:[{hostname:'" + n + "1',interfaces:[]},{hostname:'" + n + "2',interfaces:[]}],links:[{from:'" + n + "1',to:'" + n + "2'}]},'merge')";
  t.run(one('A')); t.run(one('B'));
  assert.strictEqual(t.run('state.nodes.length'), 4);
  assert.ok(distinct(t.json('state.nodes.map(n=>n.id)')), t.run('state.nodes.map(n=>n.id).join()'));
  assert.ok(distinct(t.json('state.edges.map(n=>n.id)')), t.run('state.edges.map(n=>n.id).join()'));
  assert.ok(distinct(t.json("state.nodes.map(n=>n.x+','+n.y)")), 'the second merge landed on the first');
});
check('ids: a file with missing, repeated or odd ids loads with unique ids and its links', () => {
  const t = open(doc([node('', 0, 0, { label: 'x' }), node('', 200, 0, { label: 'y' }), node('n5', 0, 200), node('n5', 200, 200), node('a-b', 0, 400), node('a_b', 200, 400), node('n99999999999999999999', 0, 600)],
    [edge('', 'n5', 'a-b'), edge('', 'a_b', 'n5')], [zone('', 0, 0, 90, 90), zone('', 5, 5, 90, 90)], [{ note: 's', show: ['a-b'], highlight: ['a-b'], focus: true }]));
  t.run("addNode('plc',500,500);addNode('plc',600,500)");
  for (const k of ['nodes', 'edges', 'zones']) assert.ok(distinct(t.json('state.' + k + '.map(n=>n.id)')), k + ' ' + t.run('state.' + k + '.map(n=>n.id).join()'));
  assert.strictEqual(t.run("nodeById(state.edges[0].b).label"), 'a-b');
  assert.strictEqual(t.run("nodeById(state.edges[1].a).label"), 'a_b');
  assert.strictEqual(t.run('nodeById(state.journey.steps[0].show[0]).label'), 'a-b');
});
check('load: numbers too large to draw are brought back into range', () => {
  const t = load({ storage: { [KEY]: '{"nodes":[{"id":"n1","type":"plc","x":1e999,"y":-1e999}],"edges":[],"zones":[{"id":"z1","x":0,"y":0,"w":1e999,"h":50}]}' } });
  assert.ok(t.run('[state.nodes[0].x,state.nodes[0].y,state.zones[0].w].every(isFinite)'));
});

/* ---------- PlantUML panel ---------- */
const rich = () => doc(
  [node('n1', 100, 100, { type: 'firewall', label: 'fw-ind-01', color: '#f87171' }), node('n2', 300, 100, { type: 'hmi', label: 'Panel', meta: { note: '', 'a very long detail name here': 'v' } }), node('n3', 700, 400, { type: 'motor', label: 'M1 "north" <b> C:\\new' })],
  [edge('e1', 'n1', 'n2', { dash: 'sneakernet', mode: 'curve', label: 'usb' }), edge('e2', 'n2', 'n3', { dash: 'dotted', mode: 'ortho', anim: true })],
  [zone('z1', 60, 60, 420, 200, { color: '#fb923c' }), zone('z2', 600, 350, 400, 220, { kind: 'swimlane', lanes: ['A', 'B'], orient: 'v' })]);
check('puml panel: opening it does not change the diagram', () => {
  const t = open(rich()); const before = t.run('serialize()');
  t.run('openPumlModal()'); t.flush();
  assert.strictEqual(t.run('serialize()'), before);
});
check('puml panel: live edit keeps untouched shapes, links and zones as they were', () => {
  const t = open(rich()); const before = t.json('state');
  t.run("doPumlImport(pumlSerialize(state).replace('Panel','Panel 2'),{live:true})");
  before.nodes[1].label = 'Panel 2';
  assert.deepStrictEqual(t.json('state'), before);
  // a line typed into a package lands inside it, on a free spot
  t.ctx.__text = t.run('pumlSerialize(state)').replace('{', '{\ncomponent New as fresh');
  t.run('doPumlImport(__text,{live:true})');
  const p = t.json("(n=>({n:pumlOwnerZone(n,state.zones).id,clash:state.nodes.filter(o=>o!==n&&Math.abs(o.x-n.x)<104&&Math.abs(o.y-n.y)<74).length}))(state.nodes.find(n=>n.label==='New'))");
  assert.deepStrictEqual(p, { n: 'z1', clash: 0 });
});
check('puml panel: a different file does not pick up places from the open diagram', () => {
  const t = open(doc([node('n1', 5000, 5000, { color: '#f87171' })]));
  t.run("doPumlImport('component \"Other\" as n1')");
  assert.ok(t.run('state.nodes[0].x') < 2000, 'took the old position');
});
check('puml: exported types come back as the same types', () => {
  const t = open(doc([]));
  const bad = t.json("Object.keys(TYPES).filter(k=>pumlParse(pumlSerialize({nodes:[{id:'n1',type:k,x:0,y:0,label:'thing',meta:{}}],edges:[],zones:[]})).nodes[0].type!==k)");
  assert.deepStrictEqual(bad, []);
});
check('puml: special characters in labels survive export and import', () => {
  const t = open(doc([]));
  for (const label of ['say "hi"', 'C:\\new\\x', 'Level <3> up', "the 'main' link", 'two\nlines', 'x {']) {
    const st = { nodes: [node('n1', 50, 50, { label }), node('n2', 90, 50)], edges: [edge('e1', 'n1', 'n2', { label })], zones: [zone('z1', 0, 0, 400, 400, { label })] };
    t.ctx.__st = st; const p = t.json('pumlParse(pumlSerialize(__st))');
    const want = label.replace('\n', ' · ');
    assert.deepStrictEqual([p.zones.length, p.nodes.length, p.edges.length], [1, 2, 1], label);
    assert.strictEqual(p.nodes[0].label, want); assert.strictEqual(p.edges[0].label, want); assert.strictEqual(p.zones[0].label, want);
  }
});
check('puml: nested zones export as nested packages', () => {
  const t = open(doc([]));
  t.ctx.__st = doc([node('n1', 50, 50), node('n2', 350, 350)], [], [zone('z1', 0, 0, 900, 900, { label: 'Outer' }), zone('z2', 300, 300, 300, 300, { label: 'Inner' })]);
  const p = t.json('pumlParse(pumlSerialize(__st))');
  const inner = p.zones.find(z => z.label === 'Inner'), outer = p.zones.find(z => z.label === 'Outer');
  assert.deepStrictEqual(inner.nodes, ['n2']); assert.deepStrictEqual(outer.nodes, ['n1']); assert.strictEqual(inner.parentAlias, outer.alias);
});
check('puml: block comments are skipped, and nothing after them is', () => {
  const t = open(doc([]));
  const p = t.json(JSON.stringify("/' one line '/\ncomponent A\n/' many\ncomponent Hidden\n'/\ncomponent B\n' plain comment\nA --> B : the 'main' link").replace(/^/, 'pumlParse(') + ')');
  assert.deepStrictEqual(p.nodes.map(n => n.label), ['A', 'B']);
  assert.strictEqual(p.edges[0].label, "the 'main' link");
});
check('puml: a left-pointing arrow keeps its direction', () => {
  const t = open(doc([]));
  const p = t.json("pumlParse('component A\\ncomponent B\\nA <-- B : x\\nA <-down- B\\nA --> B').edges");
  assert.deepStrictEqual(p.map(e => e.a + '>' + e.b), ['B>A', 'B>A', 'A>B']);
  assert.strictEqual(p[1].dir, 'up');
});
check('puml: hidden links are not drawn and undeclared ends are reported', () => {
  const t = open(doc([]));
  const p = t.json("pumlParse('component A\\ncomponent B\\nA -[hidden]-> B\\nA --> Ghost')");
  assert.ok(!p.edges.some(e => e.b === 'B'));
  assert.ok(p.warnings.some(w => w.includes('Ghost')), JSON.stringify(p.warnings));
});
check('puml: an alias after an unquoted name is used', () => {
  const t = open(doc([]));
  t.ctx.__text = 'component Web as web\ndatabase [Main DB] as db\nweb --> db';
  const p = t.json('pumlParse(__text)');
  assert.deepStrictEqual(p.nodes.map(n => n.alias + '=' + n.label), ['web=Web', 'db=Main DB']);
  assert.strictEqual(p.warnings.length, 0);
});
check('puml: names that start with a directive word are not dropped', () => {
  const t = open(doc([]));
  const p = t.json("pumlParse('component X as title_srv\\ncomponent Y\\ntitle_srv --> Y\\ntitle My plan')");
  assert.strictEqual(p.edges.length, 1); assert.strictEqual(p.warnings.length, 0);
});
check('puml: odd stereotype names do not break the shape type', () => {
  const t = open(doc([]));
  assert.strictEqual(t.run("typeof pumlParse('component X <<constructor>>').nodes[0].type"), 'string');
});
check('puml: a very long line is skipped quickly', () => {
  const t = open(doc([]));
  t.ctx.__text = 'component A\nA' + '-'.repeat(40000) + '\ncomponent "' + '<'.repeat(100000) + '" as b\ncomponent C';
  const start = Date.now(), p = t.json('pumlParse(__text)');
  assert.ok(Date.now() - start < 1000, 'took ' + (Date.now() - start) + ' ms');
  assert.deepStrictEqual([p.nodes.length, p.warnings.length], [2, 2]);
});
check('puml: long flow labels do not overlap in the layout', () => {
  const t = open(doc([]));
  t.run("doPumlImport('package P {\\nboundary \"A very long boundary label for this step\" as a\\nboundary \"Another very long boundary label here\" as b\\n}')");
  const [a, b] = t.json('state.nodes.map(n=>({x:n.x,y:n.y,w:nodeW(n)}))').sort((p, q) => p.x - q.x);
  assert.ok(a.y !== b.y || a.x + a.w <= b.x, JSON.stringify([a, b]));
});

/* ---------- ingest ---------- */
check('ingest: devices in different groups do not sit on top of each other', () => {
  const t = open(doc([]));
  const f = t.json("buildIngestNodes({assets:['S1','S1','S2','S2','S3',''].map((g,i)=>({name:'d'+i,type:'',ip:'10.0.0.'+i,group:g,mappedType:'server'}))})");
  assert.ok(distinct(f.nodes.map(n => n.x + ',' + n.y)), f.nodes.map(n => n.x + ',' + n.y).join(' '));
  for (let i = 0; i < f.zones.length; i++) for (let j = i + 1; j < f.zones.length; j++) {
    const a = f.zones[i], b = f.zones[j];
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, 'zones overlap');
  }
  const inside = (n, z) => n.x >= z.x && n.y >= z.y && n.x + 104 <= z.x + z.w && n.y + 74 <= z.y + z.h;
  assert.deepStrictEqual(f.nodes.map(n => f.zones.filter(z => inside(n, z)).map(z => z.label).join()), ['S1', 'S1', 'S2', 'S2', 'S3', '']);
  assert.strictEqual(f.nodes[1].meta.ip, '10.0.0.1');
});
check('ingest: merge links a new device to one already on the canvas', () => {
  const t = open(doc([node('n1', 0, 0, { label: 'CORE' })]));
  t.run("applyIngest({devices:[{hostname:'CORE',interfaces:[]},{hostname:'NEW',interfaces:[]}],links:[{from:'NEW',to:'CORE'}]},'merge')");
  assert.strictEqual(t.run('state.nodes.length'), 2); assert.strictEqual(t.run('state.edges.length'), 1);
  t.run("applyIngest({devices:[{hostname:'CORE',interfaces:[]},{hostname:'NEW',interfaces:[]}],links:[{from:'NEW',to:'CORE'}]},'merge')");
  assert.strictEqual(t.run('state.edges.length'), 1);
});
check('ingest: merging the same assets again adds no empty zones', () => {
  const t = open(doc([])); const go = "applyIngest({assets:[{name:'A',type:'',ip:'',group:'S',mappedType:'server'}]},'merge')";
  t.run(go); t.run(go);
  assert.strictEqual(t.run('state.zones.length'), 1);
});
check('ingest: clean JSON gives no warnings', () => {
  const t = open(doc([]));
  assert.deepStrictEqual(t.json("parseAssetsJSON('[{\"name\":\"a\"}]').warnings"), []);
  assert.strictEqual(t.run("parseAssetsJSON('[{\"name\":\"a\",\"__proto__\":{\"x\":1}}]').warnings.length"), 1);
});
check('ingest: a quoted CSV field may hold a line break', () => {
  const t = open(doc([]));
  const r = t.json("parseAssetsCSV('name,type,site\\r\\n\"Pump\\r\\nroom\",plc,S1\\r\\nB,Router,S2\\r\\n')");
  assert.deepStrictEqual(r.assets.map(a => [a.name, a.group]), [['Pump room', 'S1'], ['B', 'S2']]);
  assert.strictEqual(r.warnings.length, 0);
  assert.strictEqual(r.assets[0].mappedType, 'plc');
});
check('ingest: warning text from a file is escaped in the preview', () => {
  const t = open(doc([]));
  t.ctx.document.createElement = () => { const d = {}; Object.defineProperty(d, 'textContent', { set(v) { d.innerHTML = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'); } }); return d; };
  t.run("renderPreview(parseAssetsCSV('name\\n=<img src onerror=a()>'),'csv')");
  assert.ok(!t.get('#igPreview').innerHTML.includes('<img'), 'markup reached innerHTML');
});
check('ingest: more items than a file may hold is refused', () => {
  const t = open(doc([node('n1', 0, 0)]));
  t.run("applyIngest({assets:Array.from({length:20001},(_,i)=>({name:'d'+i,type:'',ip:'',group:'',mappedType:'server'}))},'replace')");
  assert.strictEqual(t.run('state.nodes.length'), 1);
});

/* ---------- pointer and keys ---------- */
check('drag: a zone does not pick up shapes it passes over', () => {
  const t = open(doc([node('n1', 60, 60), node('n2', 700, 60)], [], [zone('z1', 0, 0, 300, 300), zone('z2', 30, 30, 200, 200)]));
  t.down(5, 5, { zoneg: 'z1' });
  for (let x = 5; x <= 1405; x += 100) t.move(x, 5);
  t.up(1405, 5, {});
  assert.strictEqual(t.run("nodeById('n2').x"), 700);
  assert.ok(t.run("nodeById('n1').x") > 1300);
  assert.ok(t.run("zoneById('z2').x") > 1300, 'the inner zone was left behind');
});
check('connect tool: click one shape, then another', () => {
  const t = open(doc([node('n1', 0, 0), node('n2', 300, 0)]));
  t.run("setTool('connect')");
  t.down(50, 30, { nodeg: 'n1' }); t.up(50, 30, { nodeg: 'n1' });
  t.down(350, 30, { nodeg: 'n2' }); t.up(350, 30, { nodeg: 'n2' });
  assert.strictEqual(t.run('state.edges.length'), 1);
  t.down(50, 30, { nodeg: 'n1' }); t.up(50, 30, { nodeg: 'n1' }); t.key('Escape');
  assert.strictEqual(t.run('connectFrom'), null);
});
check('rename box: opens on the shape that was double-clicked', () => {
  const t = open(doc([node('n1', 100, 100), node('n2', 500, 100)], [edge('e1', 'n1', 'n2', { label: 'x' })]));
  t.run('view={x:10,y:20,k:2}');
  const twice = (x, y, o) => { for (let i = 0; i < 2; i++) { t.down(x, y, o); t.up(x, y, o); } };
  twice(150, 130, { nodeg: 'n1' });
  const e = t.get('#labelEditor');
  assert.strictEqual(e.style.display, 'block');
  assert.strictEqual(parseFloat(e.style.left) + 75, (100 + 52) * 2 + 10);
  assert.strictEqual(parseFloat(e.style.top) + 14, (100 + 37) * 2 + 20);
  twice(350, 137, { edge: 'e1' }); e.value = ''; e.onblur();
  assert.strictEqual(t.run('state.edges[0].label'), '');
});
check('pick objects: a click on the lower part of a tall shape selects it', () => {
  const t = open(doc([node('n1', 0, 0, { meta: { ip: '10.0.0.1', vlan: '5', port: '3' } })], [], [], [{ note: '', show: [], highlight: [], focus: true }]));
  t.run('startPick(0)');
  t.down(50, 95, { nodeg: 'n1' }); t.up(50, 95, { nodeg: 'n1' });
  assert.deepStrictEqual(t.json('multiSel'), ['n1']);
});
check('keys: Space still presses a button reached with Tab', () => {
  const t = open(doc([]));
  const btn = { tagName: 'BUTTON', closest: () => btn, matches: s => s.includes('focus-visible') };
  assert.strictEqual(t.key(' ', { target: btn }).prevented, false);
  assert.strictEqual(t.key(' ').prevented, true);
});
check('keys: shortcuts do nothing behind an open dialog, and Escape closes it', () => {
  const t = open(doc([node('n1', 0, 0)]));
  t.run("select({type:'node',id:'n1'})"); t.get('#confirmOverlay').style.display = 'flex';
  t.key('Delete'); assert.strictEqual(t.run('state.nodes.length'), 1);
  t.key('Escape'); assert.strictEqual(t.get('#confirmOverlay').style.display, 'none');
  t.get('#journey').style.display = 'flex'; t.key('Escape'); assert.strictEqual(t.get('#journey').style.display, 'none');
});
check('journey: a step whose shapes were deleted does not dim everything', () => {
  const t = open(doc([node('n1', 0, 0)], [], [], [{ note: '', show: ['n9'], highlight: ['n9'], focus: true }]));
  t.run('enterPresent(0)');
  assert.strictEqual(t.run("elemState('n1')"), 'on');
});
check('grid: the dots cover the canvas and follow the view', () => {
  const t = open(doc([]));
  t.run('view={x:300,y:200,k:2};applyView()');
  const g = t.get('#gridRect').attrs;
  assert.ok(+g.x <= 0 && +g.y <= 0 && +g.x + +g.width >= 800 && +g.y + +g.height >= 600, JSON.stringify(g));
});

/* ---------- drawing and export ---------- */
check('shapes: start and end symbols are centred on their label', () => {
  const t = open(doc([]));
  for (const label of ['Go', 'A much longer start label']) {
    t.ctx.__n = node('n1', 0, 0, { type: 'startend', label });
    const w = t.run('nodeW(__n)'), d = t.run('renderNode(__n).children[0].attrs.d');
    const [mx] = d.match(/^M ([\d.]+)/).slice(1).map(Number), run = +d.match(/h ([\d.]+)/)[1];
    assert.ok(Math.abs(mx + run / 2 - w / 2) < 1, `centre ${mx + run / 2}, label at ${w / 2}`);
  }
});
check('links: the label background is as wide as the label', () => {
  const t = open(doc([node('n1', 0, 0), node('n2', 400, 0)], [edge('e1', 'n1', 'n2', { label: 'Modbus/TCP read only' })]));
  t.ctx.document.createElementNS = (o => (ns, tag) => { const e = o(ns, tag); if (tag === 'text') e.getBBox = () => ({ width: 0 }); return e; })(t.ctx.document.createElementNS);
  const r = t.json("renderEdge(state.edges[0]).children.filter(c=>c.tagName==='RECT').map(c=>+c.attrs.width)");
  assert.ok(r[0] > 90, 'width ' + r[0]);
});
check('export: an empty canvas gives a message, not a broken file', () => {
  const t = open(doc([])); t.get('#toast').textContent = '';
  t.run('exportSVG()'); assert.strictEqual(t.downloads.length, 0);
  assert.ok(/nothing/i.test(t.get('#toast').textContent));
});
check('export: every paint reference in the file is defined in the file', () => {
  const t = open(doc([node('n1', 0, 0)]));
  const svg = t.run('buildDiagramSVG(null)');
  for (const id of ['cardGrad', 'nodeShadow', 'flowGlow', 'arrow']) assert.ok(svg.includes('id="' + id + '"'), id + ' missing');
  assert.ok(/font-family/.test(svg), 'no font set'); assert.ok(svg.includes('--border2'), 'colour variables missing');
});
check('export: links routed outside the shapes are not cut off', () => {
  const t = open(doc([node('n1', 0, 0), node('n2', 0, 400)]));
  t.run("ORTHO_ROUTES.set('e1',{d:'M 0 0 L 900 0 L 900 400',mid:{x:900,y:200}});state.edges.push({id:'e1',a:'n1',b:'n2',mode:'ortho',label:'a long label'})");
  assert.ok(t.run('exportBounds().maxX') > 900);
});
check('gif: the palette holds the colours in the picture', () => {
  const t = open(doc([]));
  const p = Array.from(t.run("medianCut([].concat(Array(50).fill([255,0,0]),Array(50).fill([0,255,0]),Array(50).fill([0,0,255])),256)"));
  const has = c => { for (let i = 0; i < p.length; i += 3) if (c.every((v, j) => Math.abs(p[i + j] - v) < 6)) return true; return false; };
  assert.ok(has([255, 0, 0]) && has([0, 255, 0]) && has([0, 0, 255]), p.slice(0, 12).join());
});
check('gif: the LZW stream decodes back to the same pixels', () => {
  const t = open(doc([])); let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (const [n, colours] of [[1, 1], [2, 2], [255, 256], [256, 256], [257, 256], [700, 3], [5000, 256], [60000, 5], [60000, 256], [300000, 2]]) {
    const px = Uint8Array.from({ length: n }, () => Math.floor(rnd() * colours));
    t.ctx.__px = px; assert.ok(Buffer.from(lzwDecode(8, t.run('gifLZW(8,__px)'))).equals(Buffer.from(px)), n + ' px, ' + colours + ' colours');
  }
});
check('export: a link that has to go round the outside is drawn, and the diagram exports', () => {
  const t = open(doc([]));
  t.ctx.__text = require('fs').readFileSync(require('path').join(__dirname, 'telecom-site.puml'), 'utf8');
  t.run('doPumlImport(__text)');
  assert.deepStrictEqual(t.json("[...ORTHO_ROUTES.values()].map(r=>r.d).filter(d=>/undefined|NaN/.test(d))"), []);
  assert.ok(t.run("[...ORTHO_ROUTES.values()].some(r=>r._margin)"), 'the sample no longer has such a link');
  for (const f of ['exportSVG', 'exportPuml']) t.run(f + '()');
  assert.strictEqual(t.downloads.length, 2);
});
check('puml: text with more items than a file may hold changes nothing', () => {
  const t = open(doc([node('n1', 0, 0)]));
  t.ctx.__text = Array.from({ length: 20001 }, (_, i) => 'component N' + i).join('\n');
  assert.throws(() => t.run('doPumlImport(__text)'), /too many/);
  assert.strictEqual(t.run('state.nodes.length'), 1);
});
check('puml: no kind of line end in a label can start a line of its own', () => {
  const t = open(doc([]));
  for (const nl of ['\n', '\r', '\r\n', '\u0085', '\u2028', '\u2029']) {
    const s = 'a' + nl + '!include x';
    t.ctx.__st = { nodes: [node('n1', 50, 50, { label: s, meta: { [s]: s } }), node('n2', 90, 50)], edges: [edge('e1', 'n1', 'n2', { label: s })], zones: [zone('z1', 0, 0, 400, 400, { label: s })] };
    const lines = t.run('pumlSerialize(__st)').split(/[\n\r\u0085\u2028\u2029]/);
    assert.deepStrictEqual(lines.filter(l => !/^\s*(component "|package "|n1 --> n2|\}|@)/.test(l)), [], JSON.stringify(nl));
    assert.strictEqual(lines.length, 7);
  }
});
check('puml panel: a line too long to read does not delete its shape while typing', () => {
  const t = open(doc([node('n1', 0, 0, { label: 'x'.repeat(6000) }), node('n2', 300, 0)]));
  t.ctx.__text = t.run('pumlSerialize(state)') + '\ncomponent C';
  assert.throws(() => t.run('doPumlImport(__text,{live:true})'), /longer than/);
  assert.deepStrictEqual(t.json('state.nodes.map(n=>n.id)'), ['n1', 'n2']);
});
check('puml panel: reading the text back unchanged leaves an awkward diagram as it was', () => {
  const labels = ['', 'same', 'same', '  spaced  out ', 'q"q', 'b\\n\\', '<b>x</b> <U+0041>', "/'c'/", "'lead", 'x {', '}', 'a --> b', 'k: v', '@enduml', 'one\rtwo\u2028three', '\u00a0', '[[x]]', '<<plc>>', 'emoji \ud83d\ude00', '| } {'];
  const nodes = labels.map((label, i) => node('n' + (i + 1), (i % 5) * 160, Math.floor(i / 5) * 160, { label, type: ['plc', 'box', 'decision', 'malware'][i % 4], color: '#f87171', fx: { halo: true }, meta: i % 3 ? { [label || 'k']: label, ip: '10.0.0.' + i } : { note: '' } }));
  const edges = labels.slice(1).map((label, i) => edge('e' + (i + 1), 'n' + (i + 1), 'n' + (i + 2), { label, dash: ['solid', 'dashed', 'dotted', 'sneakernet', 'animated'][i % 5], mode: ['straight', 'curve', 'ortho'][i % 3], anim: i % 2 === 0 }));
  edges.push(edge('e90', 'n2', 'n1', { label: 'back' }), edge('e91', 'n1', 'n2', { label: 'again', dash: 'dashed' }));
  const zones = [zone('z1', -20, -20, 900, 900, { label: '' }), zone('z2', -10, -10, 400, 400, { label: 'x"{' }), zone('z3', 0, 0, 200, 200, { kind: 'swimlane', lanes: ['A', 'B'], orient: 'v' }), zone('z4', 5000, 0, 90, 90, { label: 'empty' })];
  const t = open(doc(nodes, edges, zones, [{ note: 's', show: ['n1'], highlight: ['n1'], focus: true }]));
  const before = t.json('state');
  for (let i = 0; i < 2; i++) t.run('doPumlImport(pumlSerialize(state),{live:true})');
  assert.deepStrictEqual(t.json('state'), before);
});
check('messages: an ingest that is refused says so inside the open dialog', () => {
  const t = open(doc([node('n1', 0, 0)]));
  t.run("applyIngest({assets:Array.from({length:20001},(_,i)=>({name:'d'+i,type:'',ip:'',group:'',mappedType:'server'}))},'merge')");
  for (const q of ['#igPreview', '#toast']) assert.ok(/too many/i.test(t.get(q).textContent), q);
});
check('messages: the timer of an earlier message does not hide a later one', () => {
  const t = open(doc([node('n1', 0, 0)])); t.flush();
  const had = t.run('var __n=0;var __c=clearTimeout;clearTimeout=id=>{__n++;__c(id)};toast("one");toast("two");__n');
  assert.ok(had >= 2);
});
check('boot: a second unreadable save does not replace the first backup', () => {
  const t = load({ storage: { [KEY]: '{second', [KEY + '.bak']: '{first' } }); t.flush();
  assert.ok(['{first', '{second'].every(v => [...t.store.values()].includes(v)), [...t.store.keys()].join());
});
function lzwDecode(min, bytes) {
  const CLEAR = 1 << min, EOI = CLEAR + 1, out = []; let size = min + 1, dict = [], prev = null, acc = 0, bits = 0;
  const reset = () => { dict = []; for (let i = 0; i < CLEAR; i++) dict[i] = [i]; dict[CLEAR] = dict[EOI] = null; size = min + 1; prev = null; };
  reset();
  for (const b of bytes) {
    acc |= b << bits; bits += 8;
    while (bits >= size) {
      const code = acc & ((1 << size) - 1); acc >>= size; bits -= size;
      if (code === CLEAR) { reset(); continue; }
      if (code === EOI) return out;
      const cur = code < dict.length ? dict[code] : (prev ? prev.concat(prev[0]) : null);
      if (!cur) throw new Error('bad code ' + code);
      for (const v of cur) out.push(v);
      if (prev && dict.length < 4096) { dict.push(prev.concat(cur[0])); if (dict.length === (1 << size) && size < 12) size++; }
      prev = cur;
    }
  }
  throw new Error('no end code');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail > 0 ? 1 : 0);
