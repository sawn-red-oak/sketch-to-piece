import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildPiece, stl } from './engine.js';

const $ = id => document.getElementById(id);
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } },
                set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
let image = null, imgW = 0, imgH = 0, spec = null, built = [];

// ------------------------------------------------------------------ viewer
const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
stage.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x171412);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 500);
camera.position.set(6, 9, 34);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.target.set(0, 5, 0); controls.maxPolarAngle = Math.PI * 0.55;
const key = new THREE.DirectionalLight(0xfff4e8, 2.2);
key.position.set(-12, 22, 16); key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -25, right: 25, top: 25, bottom: -25, near: 1, far: 80 });
const rim = new THREE.DirectionalLight(0xc8d8ff, 1.0); rim.position.set(14, 10, -14);
scene.add(key, rim, new THREE.HemisphereLight(0xffffff, 0x2a2420, 0.35));
const floor = new THREE.Mesh(new THREE.CircleGeometry(60, 64), new THREE.MeshStandardMaterial({ color: 0x24201d, roughness: 0.95 }));
floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);

function grain(dark) {           // ebonized red oak: near-black, grey open-pore streaks
  const c = document.createElement('canvas'); c.width = c.height = 1024; const g = c.getContext('2d');
  g.fillStyle = dark ? '#1c1a1b' : '#e9e4dc'; g.fillRect(0, 0, 1024, 1024);
  if (dark) {
    for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(70,67,72,${0.08 + Math.random() * 0.12})`; g.fillRect(Math.random() * 1024, 0, 6 + Math.random() * 18, 1024); }
    g.lineWidth = 0.8;
    for (let i = 0; i < 9000; i++) { const x = Math.random() * 1024, y = Math.random() * 1024;
      g.strokeStyle = `rgba(115,112,120,${0.15 + Math.random() * 0.25})`; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - .5) * 1.5, y + 6 + Math.random() * 30); g.stroke(); }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}
const mats = {
  ebony: new THREE.MeshStandardMaterial({ map: grain(true), roughness: 0.5, envMapIntensity: 0.7 }),
  clay: new THREE.MeshStandardMaterial({ color: 0xe9e4dc, roughness: 0.75, envMapIntensity: 1.0 }),
};
let mode = 'ebony', spin = false;
const group = new THREE.Group(); scene.add(group);

function resize() { const r = stage.getBoundingClientRect(); renderer.setSize(r.width, r.height, false); camera.aspect = r.width / r.height; camera.updateProjectionMatrix(); }
new ResizeObserver(resize).observe(stage); resize();
renderer.setAnimationLoop(() => { if (spin) group.children.forEach(m => m.rotation.y += 0.006); controls.update(); renderer.render(scene, camera); });

function meshFor(b) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(b.pos, 3));
  geo.setIndex(new THREE.BufferAttribute(b.idx, 1));
  geo.computeVertexNormals();
  const n = b.pos.length / 3, uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { uv[i * 2] = (Math.atan2(b.pos[i * 3 + 2], b.pos[i * 3]) / (2 * Math.PI) + 0.5) * 4; uv[i * 2 + 1] = b.pos[i * 3 + 1] / 4; }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const m = new THREE.Mesh(geo, mats[mode]); m.castShadow = true; return m;
}
function show3d() {
  group.clear();
  let x = 0;
  built.forEach((b, i) => { const m = meshFor(b), half = b.size.dia / 2 + 0.7;
    x += i ? half : 0; m.position.x = x; x += half + 0.6; group.add(m); });
  const box = new THREE.Box3().setFromObject(group);
  group.position.x = -(box.min.x + box.max.x) / 2;
  const s = box.getSize(new THREE.Vector3()), cy = s.y / 2;
  const fit = Math.max(s.x / camera.aspect, s.y) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.35;
  controls.target.set(0, cy, 0); camera.position.set(fit * 0.22, cy + fit * 0.25, fit);
  $('hint').hidden = true;
}

// ------------------------------------------------------------------ UI helpers
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = v => '$' + Math.round(v).toLocaleString();
let timer = null;
function setStatus(t, err, counting) {
  clearInterval(timer); const el = $('status'); el.className = err ? 'err' : ''; el.textContent = t || '';
  if (counting) { const t0 = Date.now(); timer = setInterval(() => el.textContent = `${t} ${Math.round((Date.now() - t0) / 1000)} s`, 1000); }
}
const tick = () => new Promise(r => setTimeout(r, 30));

async function buildAll(s) {
  spec = s; built = [];
  $('msg').textContent = s.message || '';
  if (!s.pieces || !s.pieces.length) { $('cards').innerHTML = ''; setStatus("Claude didn't find an object to make in that picture.", true); return; }
  for (let i = 0; i < Math.min(6, s.pieces.length); i++) {
    setStatus(`Carving ${s.pieces[i].name || 'piece'}...`); await tick();
    try { built.push(buildPiece(s.pieces[i], 7 + i)); }
    catch (e) { console.error(e); built.push({ name: s.pieces[i].name || 'piece', error: e.message }); }
  }
  const ok = built.filter(b => !b.error);
  if (ok.length) { const keep = built; built = ok; show3d(); built = keep; }
  renderCards(); setStatus('');
}

function renderCards() {
  const wrap = $('cards'); wrap.innerHTML = '';
  built.forEach((b, i) => {
    const d = document.createElement('div'); d.className = 'card';
    if (b.error) { d.innerHTML = `<h2>${esc(b.name)}</h2><div class="chk fail"><i></i><span>${esc(b.error)}</span></div>`; wrap.append(d); return; }
    const q = b.quote;
    d.innerHTML = `<h2><span>${esc(b.name)}</span><span class="price">${money(q.price)}</span></h2>
      <div class="size">${b.size.height} in tall · ${b.size.dia} in across</div>
      ${b.checks.map(c => `<div class="chk ${esc(c.level)}"><i></i><span>${esc(c.text)}</span></div>`).join('')}
      <table class="q">${q.lines.map(l => `<tr><td>${esc(l[0])}</td><td>${money(l[1])}</td></tr>`).join('')}</table>
      <div class="row"><button class="acc o1" ${q.blocked ? 'disabled' : ''}>Order this</button><button class="ghost dl">Download STL</button></div>
      <form class="order" hidden>
        <input name="name" placeholder="Your name" required>
        <input name="contact" placeholder="Email or phone" required>
        <textarea name="note" rows="2" placeholder="Anything else for the shop?"></textarea>
        <button class="acc">Send order for ${money(q.price)}</button>
      </form>`;
    const form = d.querySelector('form');
    d.querySelector('.o1').onclick = () => { form.hidden = false; form.querySelector('input').focus(); };
    d.querySelector('.dl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(stl(b));
      a.download = (b.name || 'piece').replace(/[^\w-]+/g, '_') + '.stl'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
    form.onsubmit = async e => {
      e.preventDefault(); const btn = form.querySelector('button'); btn.disabled = true;
      const f = new FormData(form);
      const r = await post('/api/order', { code: code(), image, piece: spec.pieces[i], quote: { price: q.price, lines: q.lines }, checks: b.checks, size: b.size,
        customer: { name: f.get('name'), contact: f.get('contact'), note: f.get('note') } });
      if (r.ok) { form.innerHTML = `<p><b>Sent.</b> The shop will confirm the price and timing with you.</p>`; }
      else { btn.disabled = false; setStatus(r.error || 'Could not send the order.', true); }
    };
    wrap.append(d);
  });
}

async function post(url, body) {
  try { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return await r.json(); } catch (e) { return { error: 'No connection. Try again.' }; }
}

// ------------------------------------------------------------------ invite code
const params = new URLSearchParams(location.search);
if (params.get('code')) { store.set('s2p-code', params.get('code')); history.replaceState(null, '', location.pathname + location.hash); }
const code = () => ($('code').value || store.get('s2p-code') || '').trim();
$('code').value = store.get('s2p-code') || '';
$('codeBox').hidden = !!$('code').value;
$('code').oninput = () => store.set('s2p-code', $('code').value.trim());

// ------------------------------------------------------------------ sketch photo
$('file').onchange = async () => {
  const f = $('file').files[0]; if (!f) return;
  try {
    const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
    const k = Math.min(1, 1568 / Math.max(bmp.width, bmp.height), Math.sqrt(1.15e6 / (bmp.width * bmp.height)));
    imgW = Math.round(bmp.width * k); imgH = Math.round(bmp.height * k);
    const c = document.createElement('canvas'); c.width = imgW; c.height = imgH; c.getContext('2d').drawImage(bmp, 0, 0, imgW, imgH);
    image = c.toDataURL('image/jpeg', 0.86);
    $('thumb').src = image; $('pickTitle').textContent = 'Sketch ready'; $('go').disabled = false; spec = null; $('go').textContent = 'Make it';
  } catch (e) { setStatus("Couldn't open that picture. Try a JPEG or PNG.", true); }
};

$('go').onclick = async () => {
  if (!code()) { $('codeBox').hidden = false; $('code').focus(); setStatus('Enter your invite code first.', true); return; }
  $('go').disabled = true; $('demo').disabled = true;
  setStatus(spec ? 'Applying your changes...' : 'Claude is reading your sketch...', false, true);
  const r = await post('/api/read', { code: code(), image, w: imgW, h: imgH, note: $('note').value, prev: spec });
  if (r.error) { setStatus(r.error, true); if (/invite/i.test(r.error)) $('codeBox').hidden = false; }
  else { await buildAll(r.spec); $('go').textContent = 'Apply changes'; $('note').value = ''; $('note').placeholder = 'What should change? "Make it 14 in tall", "say HOT SAUCE"...'; }
  $('go').disabled = !image; $('demo').disabled = false;
};
$('demo').onclick = async () => {
  setStatus('Building the demo...');
  const s = await (await fetch('demo.json')).json();
  image = null; $('go').disabled = true; await buildAll(s);
};

for (const [id, m] of [['mEbony', 'ebony'], ['mClay', 'clay']]) $(id).onclick = () => {
  mode = m; group.children.forEach(o => o.material = mats[m]);
  $('mEbony').classList.toggle('on', m === 'ebony'); $('mClay').classList.toggle('on', m === 'clay'); };
$('mSpin').onclick = () => { spin = !spin; $('mSpin').classList.toggle('on', spin); };

// ------------------------------------------------------------------ orders (shop owner)
function route() { $('adminView').hidden = location.hash !== '#orders'; if (!$('adminView').hidden) $('adminView').scrollIntoView(); }
addEventListener('hashchange', route); route();
$('loadOrders').onclick = async () => {
  const k = $('admin').value.trim(); const list = $('orders'); list.textContent = 'Loading...';
  const r = await fetch('/api/orders', { headers: { 'x-admin-code': k } }).then(r => r.json()).catch(() => ({ error: 'No connection.' }));
  if (r.error) { list.textContent = r.error; return; }
  list.innerHTML = r.orders.length ? '' : '<p class="small">No orders yet.</p>';
  for (const o of r.orders) {
    const d = document.createElement('div'); d.className = 'ord';
    d.innerHTML = `<img alt=""><div><b>${esc(o.piece?.name || 'piece')} · ${money(o.quote?.price || 0)}</b>
      <div class="small">${esc(new Date(o.created).toLocaleString())} · ${esc(o.size?.height)} in tall</div>
      <div>${esc(o.customer?.name)} · ${esc(o.customer?.contact)}</div><div class="small">${esc(o.customer?.note || '')}</div>
      <button class="ghost spec" style="min-height:36px;margin-top:6px">Copy spec</button></div>`;
    if (o.sketch) fetch('/api/sketch/' + encodeURIComponent(o.id), { headers: { 'x-admin-code': k } })
      .then(r => r.ok ? r.blob() : null).then(b => { if (b) d.querySelector('img').src = URL.createObjectURL(b); });
    d.querySelector('.spec').onclick = () => navigator.clipboard?.writeText(JSON.stringify(o.piece, null, 1)).catch(() => {});
    list.append(d);
  }
};
