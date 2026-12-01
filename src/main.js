// Bootstrap: renderer, sky, context, module build, batching, main loop, HUD.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import * as L from './world/layout.js';
import { createContext } from './core/ctx.js';
import { createRenderPipeline } from './core/renderer.js';
import { createSky } from './core/sky.js';
import { Player } from './core/player.js';
import { batchStatic } from './core/batch.js';
import { batchStatic as batchStatic2 } from './core/batch2.js';
import { createAudio } from './core/audio.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js';
import { getDatabase, ref, set, onValue, onDisconnect } from 'https://www.gstatic.com/firebasejs/11.0.1/firebase-database.js';
const firebaseConfig = {
apiKey: "AIzaSyCIkwXfeAfEZrG1kE0myW8BIRXNq5gOnpE",
authDomain: "our-first-date-kinda-game.firebaseapp.com",
databaseURL: "https://our-first-date-kinda-game-default-rtdb.asia-southeast1.firebasedatabase.app",
projectId: "our-first-date-kinda-game",
storageBucket: "our-first-date-kinda-game.firebasestorage.app",
messagingSenderId: "176526649038",
appId: "1:176526649038:web:3c6ab02491491e4e8e129f",
measurementId: "G-49HR8VS7TV"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

let myUID = null;
let myPlayerRef = null;
let networkReady = false;
const remotePlayers = new Map();

export const MODULES = [
  'environment', 'street', 'poles', 'railway', 'station', 'plaza', 'shopsA', 'shopsB', 'houses',
  'sakura', 'trains', 'crossing', 'props', 'vehicles', 'characters', 'petals',
];

const params = new URLSearchParams(location.search);
const SHOT = params.has('shot');
const ONLY = params.get('only') ? params.get('only').split(',').map(s => s.trim()).filter(Boolean) : null;
const $ = (id) => document.getElementById(id);

const isTouch = matchMedia('(pointer: coarse)').matches;
const QUALITY = {
high: {
name: 'high',
pixelRatio: Math.min(devicePixelRatio, 1.5),
msaa: 4,
shadowMap: 4096,
shadowSize: 75,
petals: 1.0
},
medium: {
name: 'medium',
pixelRatio: Math.min(devicePixelRatio, 1.0),
msaa: 4,
shadowMap: 2048,
shadowSize: 60,
petals: 0.6
},
low: {
name: 'low',
pixelRatio: Math.min(devicePixelRatio, 0.5),
msaa: 0,
shadowMap: 1024,
shadowSize: 35,
petals: 0.2
},
};
let qName = params.get('q') || (() => { try { return localStorage.getItem('sakura.q'); } catch (e) { return null; } })() || (isTouch ? 'low' : 'high');
if (!QUALITY[qName]) qName = 'high';
const quality = { ...QUALITY[qName] };
if (SHOT) { quality.pixelRatio = 1; }

// ------------------------------------------------------------------ renderer & scene
const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, preserveDrawingBuffer: SHOT });
renderer.setPixelRatio(SHOT ? 1 : quality.pixelRatio);
renderer.shadowMap.enabled = quality.name !== 'low';
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.info.autoReset = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.1, 2500);
const sunDir = new THREE.Vector3(...L.SUN_DIR).normalize();
const sky = createSky(scene, sunDir, quality);
const pipeline = createRenderPipeline(renderer, quality);
const audio = createAudio();
const ctx = createContext({ scene, camera, renderer, audio, quality, sunDir });
ctx.sky = sky;
window.__ctx = ctx; window.THREE = THREE;

function resize() {
  const w = SHOT ? Number(params.get('w') || 1280) : innerWidth, h = SHOT ? Number(params.get('h') || 720) : innerHeight;
  renderer.setSize(w, h, !SHOT);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  pipeline.setSize(w, h, quality.pixelRatio);
  ctx.wires.setResolution(pipeline.size.x, pipeline.size.y);
}
addEventListener('resize', resize);
resize();

// ------------------------------------------------------------------ fonts
async function loadFonts() {
  if (!document.fonts || !document.fonts.load) return;
  const faces = ['700 32px "Noto Sans JP"', '400 32px "Noto Sans JP"', '900 32px "Noto Sans JP"', '700 32px "Noto Serif JP"',
    '700 32px "Zen Maru Gothic"', '400 32px "Yusei Magic"', '400 32px "Yuji Syuku"'];
  const jp = '桜ヶ丘駅さくらがおかSakuragaoka和菓子花屋書店喫茶止まれ';
  await Promise.race([Promise.all(faces.map(f => document.fonts.load(f, jp).catch(() => null))), new Promise(r => setTimeout(r, 6000))]);
}

// ------------------------------------------------------------------ build
const errors = []; window.__errors = errors;
const stats = { modules: {} }; window.__stats = stats;
function setProgress(frac, label) {
  const bar = $('bar'); if (bar) bar.style.transform = `scaleX(${frac})`;
  const lab = $('loadlabel'); if (lab && label) lab.textContent = label;
}
const LABELS = {
  environment: '地形と河川敷', street: '商店街の道', poles: '電柱と電線', railway: '線路と架線', station: '駅舎とホーム', plaza: '駅前広場',
  shopsA: 'コンビニ・喫茶・花屋・書店', shopsB: '和菓子・よろず屋・ラーメン・自転車店', houses: '住宅街', sakura: '桜並木', trains: '電車',
  crossing: '踏切', props: '自販機と小物', vehicles: '自転車と車', characters: '町の人々', petals: '花びら',
};

async function build() {
  await loadFonts();
  const list = ONLY ? MODULES.filter(m => ONLY.includes(m)).concat(ONLY.filter(m => !MODULES.includes(m))) : MODULES;
  let i = 0;
  for (const name of list) {
    setProgress(i / (list.length + 1), `${LABELS[name] || name} を準備中…`);
    await new Promise(r => setTimeout(r, 0));
    const t0 = performance.now();
    try {
      const mod = await import(`./world/${name}.js`);
      const before = ctx.staticRoot.children.length + ctx.dynamicRoot.children.length;
      if (typeof mod.build !== 'function') throw new Error('module has no build(ctx) export');
      await mod.build(ctx);
      stats.modules[name] = { ms: Math.round(performance.now() - t0), objects: ctx.staticRoot.children.length + ctx.dynamicRoot.children.length - before };
    } catch (e) {
      console.error(`[module ${name}]`, e);
      errors.push({ module: name, message: String(e && e.stack || e) });
    }
    i++;
  }
  setProgress(list.length / (list.length + 1), '仕上げ中…');
  await new Promise(r => setTimeout(r, 0));
  const wm = ctx.wires.build(); if (wm) { scene.add(wm); ctx.wires.setResolution(pipeline.size.x, pipeline.size.y); }
  const b = params.get('batch') === '1' ? batchStatic(ctx.staticRoot) : batchStatic2(ctx.staticRoot, { mat: ctx.mat });
  stats.batch = b;
  try { renderer.compile(scene, camera); } catch (e) { console.warn(e); }
  setProgress(1, '');
}

// ------------------------------------------------------------------ player / camera
const player = new Player(camera, canvas, ctx.physics, L.WORLD.play);
ctx.playerObj = player;
function parseCam(s) {
  const v = s.split(',').map(Number);
  if (v.length === 4) player.setPose(v[0], v[1], v[2], v[3]);
  else if (v.length >= 5) player.setPose(v[0], v[2], v[3], v[4], v[1]);
}
window.__setCam = (x, y, z, yaw, pitch) => { if (y === null || y === undefined) player.setPose(x, z, yaw, pitch); else player.setPose(x, z, yaw, pitch, y); };

const VIEWS = {
  Digit1: { ...L.HERO, label: '商店街' },
  Digit2: { x: 9.5, z: -9.0, yaw: 12, pitch: 6, label: '駅前広場' },
  Digit3: { x: 20.0, z: -37.6, yaw: 95, pitch: 0, label: '1番線ホーム' },
  Digit4: { x: -12.8, z: -31.5, yaw: -8, pitch: 3, label: '踏切' },
  Digit5: { x: -20.0, z: -92.8, yaw: 160, pitch: -2, label: '河川敷' },
};

// ------------------------------------------------------------------ simulation
let simT = params.has('t') ? Number(params.get('t')) : 14; // default: a train is about to reach the crossing
function stepUpdates(dt, t) {
  ctx.time = t; ctx.shared.uTime.value = t;
  ctx.shared.uGust.value = 0.5 + 0.28 * Math.sin(t * 0.37) + 0.14 * Math.sin(t * 1.13 + 1.7) + 0.08 * Math.sin(t * 2.9 + 0.4);
  ctx.player.position.copy(player.pos);
  for (const fn of ctx._updates) { try { fn(dt, t); } catch (e) { if (!fn.__err) { fn.__err = 1; console.error('update error', e); errors.push({ module: 'update', message: String(e && e.stack || e) }); } } }
}
/** GPU benchmark: renders n frames back-to-back (forcing sync) and returns ms/frame + counts. */
window.__bench = (n = 30) => {
  const gl = renderer.getContext(); const px = new Uint8Array(4);
  pipeline.render(scene, camera, sunDir, simT); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const t0 = performance.now();
  for (let i = 0; i < n; i++) { renderer.info.reset(); sky.update(simT, camera); pipeline.render(scene, camera, sunDir, simT); }
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const ms = (performance.now() - t0) / n;
  return { ms: +ms.toFixed(2), calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, programs: renderer.info.programs?.length };
};
/** Draw-call diagnostics: mesh counts by root / material kind (for performance work). */
window.__diag = () => {
  const out = { static: {}, dynamic: {}, other: {} };
  const kind = (o) => {
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    let k = o.isInstancedMesh ? 'inst:' : '';
    k += m.type.replace('Material', '');
    if (m.map) k += '+map'; if (m.transparent) k += '+transp'; if (m.alphaTest > 0) k += '+atest'; if (m.vertexColors) k += '+vc';
    return k;
  };
  const walk = (root, bucket) => root.traverse((o) => { if (o.isMesh || o.isLine || o.isPoints) { const k = kind(o); bucket[k] = (bucket[k] || 0) + 1; } });
  walk(ctx.staticRoot, out.static); walk(ctx.dynamicRoot, out.dynamic);
  scene.children.forEach((c) => { if (c !== ctx.staticRoot && c !== ctx.dynamicRoot) walk(c, out.other); });
  // dynamic by top-level child name
  out.dynamicTop = {}; ctx.dynamicRoot.children.forEach((c) => { let n = 0; c.traverse((o) => { if (o.isMesh) n++; }); const k = c.name || c.type; out.dynamicTop[k] = (out.dynamicTop[k] || 0) + n; });
  out.textures = new Set(); ctx.staticRoot.traverse((o) => { if (o.material && o.material.map) out.textures.add(o.material.map.uuid); }); out.textures = out.textures.size;
  return out;
};
window.__sim = (target) => { let t = 0; const dt = 1 / 30; while (t < target) { stepUpdates(dt, t); t += dt; } simT = target; stepUpdates(0, simT); };

// ------------------------------------------------------------------ HUD
let areaName = '';
function areaAt(x, z) { for (const a of L.AREAS) if (x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1) return a.name; return ''; }
let toastTimer = 0;
function showToast(name) {
  const el = $('toast'); if (!el) return;
  el.querySelector('.t-name').textContent = name;
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3800);
}
function hudTick(t) {
  const n = areaAt(player.pos.x, player.pos.z);
  if (n && n !== areaName) { areaName = n; if (started) showToast(n); }
  const clock = $('clock');
  if (clock) { const m = 2 + Math.floor(t / 60); clock.textContent = `16:${String(Math.min(59, m)).padStart(2, '0')}`; }
}

// ------------------------------------------------------------------ main loop
let started = false, last = performance.now(), fpsAcc = 0, fpsN = 0, fps = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (!started) {
last = now;
return;
}
  let dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (SHOT) dt = 0;
  simT += dt;
  if (!SHOT) player.update(dt);
  if (localAvatar) {
localAvatar.position.copy(player.pos);
localAvatar.rotation.y = player.yaw + Math.PI;
    localAvatar.visible = player.cameraDistance > 0.6;

const moving = Math.hypot(player.vel.x, player.vel.z) > 0.3;
const running = moving && (
player.keys.has('ShiftLeft') ||
player.keys.has('ShiftRight') ||
player.touchMove.length() > 0.95
);

const animation = !moving ? 'idle' : running ? 'run' : 'walk';

if (localAvatar.userData.playAnimation && localAvatar.userData.mixer) {
localAvatar.userData.playAnimation(animation);
localAvatar.userData.mixer.update(dt);
}
  }
  updateMultiplayer(now, dt);
  ctx.physics.refreshDynamic();
  stepUpdates(dt, simT);
  try { audio.update(camera, dt); } catch (e) { if (!audio.__err) { audio.__err = 1; console.error('audio', e); } }
  sky.update(simT, camera);
  renderer.info.reset();
  pipeline.render(scene, camera, sunDir, simT);
  if (!SHOT) hudTick(simT);
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; const s = $('stats'); if (s && !s.hidden) s.textContent = `${fps.toFixed(0)} fps · ${renderer.info.render.calls} calls · ${(renderer.info.render.triangles / 1e6).toFixed(2)}M tris`; }
  stats.fps = fps; stats.calls = renderer.info.render.calls; stats.triangles = renderer.info.render.triangles;
}

function start() {
if (started) { player.requestLock(); return; }

const voice = document.getElementById('tinaVoice');

if (voice && !voice.dataset.played) {
voice.dataset.played = 'true';
voice.currentTime = 0;

voice.onended = () => startGame();

voice.play().catch(() => startGame());
return;
}

startGame();
}

// CHARACTER SELECTION
let selectedCharacter = localStorage.getItem('selectedCharacter') || 'boy';

document.querySelectorAll('input[name="playerCharacter"]').forEach((option) => {
option.checked = option.value === selectedCharacter;

option.addEventListener('change', () => {
selectedCharacter = option.value;
localStorage.setItem('selectedCharacter', selectedCharacter);
});
});
function startGame() {
if (started) { player.requestLock(); return; }
started = true;
  createLocalPlayerCharacter();
  connectMultiplayer();
player.enabled = true;
document.body.classList.add('playing');
player.requestLock();
try { audio.start(); } catch (e) { console.warn(e); }
showToast(areaAt(player.pos.x, player.pos.z) || L.NAMES.shoppingStreet);
}

async function main() {
  await build();
  if (params.get('cam')) parseCam(params.get('cam')); else player.setPose(L.HERO.x, L.HERO.z, L.HERO.yaw, L.HERO.pitch);
  if (params.has('fly')) player.fly = true;
  if (simT > 0) window.__sim(simT); else stepUpdates(0, 0);
  sky.update(simT, camera);
  requestAnimationFrame(frame);
  if (SHOT) {
    document.body.classList.add('shot');
    // give textures/shaders a few frames, then signal readiness
    let n = 0; const wait = () => { if (++n > 6) { window.__ready = true; } else requestAnimationFrame(wait); }; requestAnimationFrame(wait);
    return;
  }
  document.body.classList.add('loaded');
  const go = $('go'); if (go) { go.disabled = false; go.focus(); go.addEventListener('click', start); }
  canvas.addEventListener('click', () => { if (started) player.requestLock(); });
  document.addEventListener('pointerlockchange', () => { document.body.classList.toggle('locked', document.pointerLockElement === canvas); });
  addEventListener('keydown', (e) => {
    if (e.code === 'Enter' && !started) start();
    if (!started) return;
   if (e.code === 'KeyB' && !e.repeat) {
e.preventDefault();

if (document.pointerLockElement) {
document.exitPointerLock();
}

openEmoteWheel();
}


    if (e.code === 'KeyH') document.body.classList.toggle('noui');
    if (e.code === 'KeyM') { audio.muted = !audio.muted; const b = $('mute'); if (b) b.setAttribute('aria-pressed', String(audio.muted)); }
    if (e.code === 'KeyR') player.setPose(L.HERO.x, L.HERO.z, L.HERO.yaw, L.HERO.pitch);
    if (e.code === 'Backquote') { const s = $('stats'); if (s) s.hidden = !s.hidden; }
    const v = VIEWS[e.code]; if (v) { player.fly = false; player.setPose(v.x, v.z, v.yaw, v.pitch); }
  });
  addEventListener('keyup', (e) => {
if (e.code === 'KeyB') {
closeEmoteWheel();
}
});

addEventListener('mousemove', (e) => {
if (emoteWheelOpen) {
updateEmoteSelection(e.clientX, e.clientY);
}
});
  const q = $('quality');
  if (q) { q.value = qName; q.addEventListener('change', () => { try { localStorage.setItem('sakura.q', q.value); } catch (e) {} location.reload(); }); }
  const mute = $('mute'); if (mute) mute.addEventListener('click', () => { audio.muted = !audio.muted; mute.setAttribute('aria-pressed', String(audio.muted)); });
  if (params.has('stats')) $('stats').hidden = false;
  if (errors.length) console.warn('module errors', errors);
}
main();
// ------------------------------------------------------------------
// MULTIPLAYER
let lastNetworkSend = 0;
const characterLoader = new GLTFLoader();
const characterCache = new Map();

function loadCharacterModel(character) {
if (characterCache.has(character)) {
return Promise.resolve(characterCache.get(character));
}

const file = character === 'girl'
? './girl.glb.glb'
: './boy.glb.glb';

return new Promise((resolve, reject) => {
characterLoader.load(file, (gltf) => {
gltf.scene.userData.animations = gltf.animations || [];
characterCache.set(character, gltf.scene);
resolve(gltf.scene);
}, undefined, reject);
});
}

function createRemotePlayer(id, character) {
const group = new THREE.Group();

group.position.set(0, 0, 0);
scene.add(group);

remotePlayers.set(id, {
group,
target: new THREE.Vector3(),
rotation: 0,
  moving: false,
  running: false,
character: null
});

updateRemoteCharacter(id, character);
}

async function updateRemoteCharacter(id, character) {
const remote = remotePlayers.get(id);
if (!remote) return;

const chosen = character === 'girl' ? 'girl' : 'boy';

if (remote.character === chosen) return;

try {
const original = await loadCharacterModel(chosen);
const clips = original.userData.animations || [];
const model = cloneSkeleton(original);

// Keep the original animation clips after cloning the model
model.userData.animations = clips;

model.scale.setScalar(1);
model.position.set(0, 0, 0);
   
 

const mixer = new THREE.AnimationMixer(model);
const actions = {};

function findClip(word) {
return clips.find(clip =>
(clip.name || '').toLowerCase().includes(word)
);
}

const animationNames = {
idle: findClip('idle'),
walk: findClip('walk'),
run: findClip('run')
};

for (const [name, clip] of Object.entries(animationNames)) {
if (clip) actions[name] = mixer.clipAction(clip);
}

remote.mixer = mixer;
remote.actions = actions;
remote.currentAnimation = '';

remote.playAnimation = function(name) {
if (!actions[name]) {
if (name === 'run' && actions.walk) name = 'walk';
else if (name !== 'idle' && actions.idle) name = 'idle';
else return;
}

if (remote.currentAnimation === name) return;

const next = actions[name];

if (remote.currentAnimation && actions[remote.currentAnimation]) {
actions[remote.currentAnimation].fadeOut(0.18);
}

next.reset();
next.fadeIn(0.18);
next.play();

remote.currentAnimation = name;
};

remote.group.clear();
remote.group.add(model);
remote.character = chosen;

remote.playAnimation('idle');

} catch (error) {
console.error('Character model failed to load:', error);
}
}
const emoteFiles = {
dance: './boy_dance_test.fbx',
salsa: './emote_salsa.fbx',
flair: './flair_emote.fbx',
headdown: './flair_emote.fbx',
maraschino: './flair_emote.fbx',
shaking: './flair_emote.fbx',
twerking: './flair_emote.fbx',
twist: './twist_emote.fbx'
};

const emoteClipNumbers = {
flair: '008',
headdown: '007',
maraschino: '006',
twerking: '005',
shaking: '004'
};
let emoteWheelOpen = false;
let selectedEmote = null;
const emoteOrder = [
'dance',
'salsa',
'flair',
'headdown',
'maraschino',
'shaking',
'twerking',
'twist'
];

function updateEmoteSelection(x, y) {
const wheel = $('emoteWheel');
const circle = wheel?.querySelector('.emote-wheel-circle');
if (!circle) return;

const rect = circle.getBoundingClientRect();
const cx = rect.left + rect.width / 2;
const cy = rect.top + rect.height / 2;

const angle = Math.atan2(y - cy, x - cx);
const index = (Math.round((angle + Math.PI / 2) / (Math.PI / 4)) + 8) % 8;

selectedEmote = emoteOrder[index];

document.querySelectorAll('.emote-slot').forEach(slot => {
slot.classList.toggle(
'selected',
slot.dataset.emote === selectedEmote
);
});
}

function openEmoteWheel() {
if (emoteWheelOpen) return;

emoteWheelOpen = true;
selectedEmote = null;
$('emoteWheel')?.classList.add('open');
}

function closeEmoteWheel() {
if (!emoteWheelOpen) return;

emoteWheelOpen = false;
$('emoteWheel')?.classList.remove('open');

if (selectedEmote) {
localAvatar?.userData.playEmote?.(selectedEmote);
}

selectedEmote = null;
document.querySelectorAll('.emote-slot').forEach(slot => {
slot.classList.remove('selected');
});
}
let localAvatar = null;

async function createLocalPlayerCharacter() {
try {
const original = await loadCharacterModel(selectedCharacter);
const model = cloneSkeleton(original);

localAvatar = new THREE.Group();
localAvatar.add(model);
scene.add(localAvatar);

model.position.set(0, 0, 0);
model.scale.setScalar(1);
  let danceClip = null;
  try {
const danceFbx = await new Promise((resolve, reject) => {
new FBXLoader().load(
'./boy_dance_test.fbx',
resolve,
undefined,
reject
);
});

danceClip = danceFbx.animations.find(clip =>
clip.name.includes('Retarget')
);

if (danceClip) {
danceClip.tracks = danceClip.tracks.filter(track =>
!track.name.endsWith('.scale')
);
}

console.log('DANCE CLIP FOUND:', danceClip);

const characterBones = [];
model.traverse(object => {
if (object.isBone) characterBones.push(object.name);
});

console.log('DANCE FBX TEST:', {
clips: danceFbx.animations.map(clip => ({
name: clip.name,
duration: clip.duration,
trackCount: clip.tracks.length,
sampleTracks: clip.tracks.slice(0, 6).map(track => track.name)
})),
characterBones: characterBones
});
} catch (error) {
console.error('DANCE FBX FAILED TO LOAD:', error);
}

const clips = original.userData.animations || [];
const mixer = new THREE.AnimationMixer(model);
const actions = {};

for (const name of ['idle', 'walk', 'run']) {
const clip = clips.find(animation =>
(animation.name || '').toLowerCase().includes(name)
);

if (clip) {
actions[name] = mixer.clipAction(clip);
}
}

if (danceClip) {
actions.dance = mixer.clipAction(danceClip);
console.log('DANCE ACTION READY!');
}
  const emoteCache = {
dance: actions.dance || null
};

async function loadEmote(name) {
if (emoteCache[name]) return emoteCache[name];

const file = emoteFiles[name];
if (!file) return null;

try {
const fbx = await new Promise((resolve, reject) => {
new FBXLoader().load(file, resolve, undefined, reject);
});

let clip;

if (emoteClipNumbers[name]) {
const number = emoteClipNumbers[name];

const expectedName = `rig|mixamo.com.${number} Retarget`;

clip = fbx.animations.find(animation =>
animation.name === expectedName
);

console.log('LOOKING FOR:', name, expectedName);
} else {
clip = fbx.animations.find(animation =>
animation.name.includes('Retarget')
) || fbx.animations[0];
}

if (!clip) {
console.error('ANIMATION NOT FOUND:', name);
console.log('AVAILABLE CLIPS:', fbx.animations.map(a => a.name));
return null;
}

clip.tracks = clip.tracks.filter(track =>
!track.name.endsWith('.scale')
);

console.log('CORRECT CLIP SELECTED:', name, clip.name);

emoteCache[name] = mixer.clipAction(clip);

return emoteCache[name];

} catch (error) {
console.error('EMOTE FAILED TO LOAD:', name, error);
return null;
}
}

localAvatar.userData.mixer = mixer;
localAvatar.userData.actions = actions;
localAvatar.userData.currentAnimation = '';
  localAvatar.userData.isDancing = false;

localAvatar.userData.playAnimation = function(name) {
if (this.isDancing) {
if (name === 'idle' || name === 'dance') return;

this.isDancing = false;
this.currentEmote = null;
}

if (!actions[name] || this.currentAnimation === name) return;

const previous =
actions[this.currentAnimation] ||
emoteCache[this.currentAnimation];

const next = actions[name];

if (previous) previous.fadeOut(0.2);

next.reset();
next.fadeIn(0.2);
next.play();

this.currentAnimation = name;
};
localAvatar.userData.playEmote = async function(name) {
const next = await loadEmote(name);
if (!next) return;

const previous =
actions[this.currentAnimation] ||
emoteCache[this.currentAnimation];

if (previous) previous.fadeOut(0.2);

this.isDancing = true;
this.currentAnimation = name;
this.currentEmote = name;

next.reset();
next.setLoop(THREE.LoopRepeat, Infinity);
next.clampWhenFinished = false;
next.fadeIn(0.2);
next.play();
};
  window.previewEmoteClip = async function(name, index) {
const file = emoteFiles[name];

if (!file) {
console.error('Unknown emote:', name);
return;
}

try {
const fbx = await new Promise((resolve, reject) => {
new FBXLoader().load(file, resolve, undefined, reject);
});

console.log('CLIPS IN', name, fbx.animations.map((clip, i) => ({
index: i,
name: clip.name,
duration: clip.duration
})));

const originalClip = fbx.animations[index];

if (!originalClip) {
console.error('No clip at index:', index);
return;
}

const clip = originalClip.clone();

clip.tracks = clip.tracks.filter(track =>
!track.name.endsWith('.scale')
);

mixer.stopAllAction();

const action = mixer.clipAction(clip);

localAvatar.userData.isDancing = true;
localAvatar.userData.currentAnimation = 'preview';
localAvatar.userData.currentEmote = 'preview';

action.reset();
action.setLoop(THREE.LoopRepeat, Infinity);
action.clampWhenFinished = false;
action.play();

console.log('NOW PREVIEWING:', name, 'INDEX:', index, 'CLIP:', clip.name);

} catch (error) {
console.error('PREVIEW FAILED:', error);
}
};

window.stopEmotePreview = function() {
mixer.stopAllAction();

localAvatar.userData.isDancing = false;
localAvatar.userData.currentAnimation = null;
localAvatar.userData.currentEmote = null;

localAvatar.userData.playAnimation('idle');

console.log('EMOTE PREVIEW STOPPED');
};
  console.log('===== SCANNING ALL EMOTES =====');

Promise.all(
Object.keys(emoteFiles)
.filter(name => name !== 'dance')
.map(name => loadEmote(name))
).then(() => {
console.log('===== ALL EMOTE FILES SCANNED =====');
});



localAvatar.userData.playAnimation('idle');

console.log('Local character loaded with animations:', Object.keys(actions));
} catch (error) {
console.error('Local character failed to load:', error);
}
}

async function connectMultiplayer() {
try {
const result = await signInAnonymously(auth);
myUID = result.user.uid;
myPlayerRef = ref(db, 'players/' + myUID);

await onDisconnect(myPlayerRef).remove();

await set(myPlayerRef, {
x: player.pos.x,
y: player.pos.y,
z: player.pos.z,
rotation: player.yaw,
  character: selectedCharacter,
  moving: Math.hypot(player.vel.x, player.vel.z) > 0.3,
running: Math.hypot(player.vel.x, player.vel.z) > 0.3 &&
(player.keys.has('ShiftLeft') || player.keys.has('ShiftRight')),
updatedAt: Date.now()
});

networkReady = true;
console.log('Multiplayer connected:', myUID);

onValue(ref(db, 'players'), (snapshot) => {
const seen = new Set();

snapshot.forEach((child) => {
const id = child.key;
const data = child.val();

if (id === myUID || !data) return;

seen.add(id);

if (!remotePlayers.has(id)) {
createRemotePlayer(id, data.character);
}

const remote = remotePlayers.get(id);
remote.target.set(data.x || 0, data.y || 0, data.z || 0);
remote.rotation = data.rotation || 0;
  updateRemoteCharacter(id, data.character);
  remote.moving = data.moving === true;
  remote.running = data.running === true;
});

for (const [id, remote] of remotePlayers) {
if (!seen.has(id)) {
scene.remove(remote.group);
remotePlayers.delete(id);
}
}
});
} catch (error) {
console.error('Multiplayer connection failed:', error);
}
}

function updateMultiplayer(now, dt) {
if (networkReady && myPlayerRef && now - lastNetworkSend > 100) {
lastNetworkSend = now;
  
const localMoving = Math.hypot(player.vel.x, player.vel.z) > 0.3;
const localRunning = localMoving && (
player.keys.has('ShiftLeft') || player.keys.has('ShiftRight')
);
set(myPlayerRef, {
x: player.pos.x,
y: player.pos.y,
z: player.pos.z,
rotation: player.yaw,
  character: selectedCharacter,
  moving: localMoving,
  running: localRunning,
updatedAt: Date.now()
}).catch((error) => console.error('Position update failed:', error));
}

for (const remote of remotePlayers.values()) {
remote.group.position.lerp(remote.target, 0.25);
remote.group.rotation.y = remote.rotation + Math.PI;

if (remote.mixer) {
remote.mixer.update(dt);
}

if (remote.playAnimation) {
remote.playAnimation(remote.moving ? (remote.running ? 'run' : 'walk') : 'idle');
}
}
}
