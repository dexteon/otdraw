// Loads the script from index.html into a vm with a small stand-in DOM, so model, history,
// pointer and key handling can be tested in plain node. Used by test/regressions.js.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILE = process.env.OTDRAW_HTML || path.join(__dirname, '..', 'index.html');

function load(opts = {}) {
  const html = fs.readFileSync(FILE, 'utf8');
  const script = html.split('<script>')[1].split('</script>')[0];
  const noop = () => {};
  const byKey = new Map();
  const store = new Map(Object.entries(opts.storage || {}));
  const winHandlers = {};
  const timers = new Map();
  const downloads = [];
  let timerId = 1;

  function mk(tag) {
    const handlers = {};
    let html = '';
    const e = {
      tagName: String(tag || 'div').toUpperCase(), attrs: {}, children: [], style: {}, dataset: {}, value: '',
      textContent: '', className: { baseVal: '' }, handlers, files: [],
      clientWidth: 800, clientHeight: 600, offsetWidth: 0,
      classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
      appendChild(c) { e.children.push(c); return c; },
      setAttribute(k, v) { e.attrs[k] = String(v); if (k.startsWith('data-')) e.dataset[k.slice(5)] = String(v); },
      getAttribute(k) { return e.attrs[k] == null ? null : e.attrs[k]; },
      addEventListener(t, f) { (handlers[t] = handlers[t] || []).push(f); },
      querySelector: () => mk('div'), querySelectorAll: () => [], remove: noop, focus: noop, blur: noop, select: noop, click: noop,
      matches: () => false, closest: () => null, cloneNode: () => e,
      getBoundingClientRect: () => ({ left: 170, top: 52, width: 800, height: 600, right: 970, bottom: 652 }),
      getContext: () => ({ scale: noop, drawImage: noop, fillRect: noop, getImageData: () => ({ data: new Uint8Array(4) }) }),
      toBlob: noop,
      get lastChild() { return e.children[e.children.length - 1]; },
      get outerHTML() { return '<g></g>'; },
      get innerHTML() { return html; },
      set innerHTML(v) { html = v; e.children.length = 0; },
    };
    return e;
  }
  const made = [];
  const get = k => {
    const own = made.find(e => e.id && '#' + e.id === k);
    if (own) return own;
    if (k === '#pumlPanel') return null; /* built by the page the first time it is opened */
    if (!byKey.has(k)) byKey.set(k, mk('div'));
    return byKey.get(k);
  };

  const ctx = {
    window: { addEventListener: (t, f) => (winHandlers[t] = winHandlers[t] || []).push(f), devicePixelRatio: 1 },
    document: {
      createElement: t => { const e = mk(t); made.push(e); return e; }, createElementNS: (ns, t) => mk(t), activeElement: null,
      body: Object.assign(mk('body'), {}), querySelectorAll: () => [], querySelector: get,
      getElementById: id => get('#' + id), addEventListener: noop,
    },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { if (opts.quota) throw new Error('quota'); store.set(k, String(v)); } },
    navigator: { mediaDevices: {} },
    URL: { createObjectURL: b => { downloads.push(b); return 'blob:mock'; }, revokeObjectURL: noop },
    Image: function () {}, Audio: function () {}, MediaStream: function () {},
    XMLSerializer: function () { this.serializeToString = () => '<g></g>'; },
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => 0, cancelAnimationFrame: noop,
    setTimeout: f => { timers.set(timerId, f); return timerId++; }, clearTimeout: id => timers.delete(id),
    setInterval: () => 1, clearInterval: noop,
    Blob: function (parts, o) { this.parts = parts; this.type = o && o.type; }, FileReader: function () {},
    console: { log: noop, warn: noop, error: noop },
  };
  vm.createContext(ctx);
  vm.runInContext(script, ctx);
  const run = code => vm.runInContext(code, ctx);
  const fire = (list, ev) => (list || []).forEach(f => f(ev));
  // a pointer target that sits inside the given kinds of element: {nodeg:'n1'}, {zoneg:'z1'}, {port:'n1'}
  const target = (o = {}) => ({
    tagName: 'rect',
    closest: sel => {
      for (const k of Object.keys(o)) if (sel.endsWith('.' + k)) return { dataset: k === 'port' ? { node: o[k] } : { id: o[k] } };
      return null;
    },
  });
  // world to client, using the current view
  const client = (x, y) => { const v = run('view'); return { clientX: x * v.k + v.x + 170, clientY: y * v.k + v.y + 52 }; };
  const base = { preventDefault: noop, stopPropagation: noop, shiftKey: false, ctrlKey: false, metaKey: false };
  return {
    ctx, run, get, store, downloads,
    flush() { const fs2 = [...timers.values()]; timers.clear(); fs2.forEach(f => f()); },
    json: code => JSON.parse(run('JSON.stringify(' + code + ')')),
    down: (x, y, t, extra) => fire(get('#canvas').handlers.pointerdown, { ...base, ...client(x, y), target: target(t), ...extra }),
    move: (x, y, extra) => fire(winHandlers.pointermove, { ...base, ...client(x, y), target: target(), ...extra }),
    up: (x, y, t, extra) => fire(winHandlers.pointerup, { ...base, ...client(x, y), target: target(t), ...extra }),
    key: (key, extra) => { const ev = { ...base, key, code: key === ' ' ? 'Space' : key, target: { tagName: 'BODY', matches: () => false, closest: () => null }, prevented: false, ...extra }; ev.preventDefault = () => { ev.prevented = true; }; fire(winHandlers.keydown, ev); return ev; },
    win: (t, ev) => fire(winHandlers[t], ev || {}),
    el: (sel, t, ev) => fire(get(sel).handlers[t], ev || {}),
  };
}

module.exports = { load };
