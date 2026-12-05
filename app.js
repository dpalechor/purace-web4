
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

// ---------- parámetros (mm salvo indicación) ----------
const DEF = { E: 2.25, h0: 20, gap: 10, ancho: 250, lift: 0.8, grosor: 3,
  cal: { S: { dx: 0, dy: 0, rot: 0 }, N: { dx: 0, dy: 0, rot: 0 }, E: { dx: 0, dy: 0, rot: 0 }, O: { dx: 0, dy: 0, rot: 0 } } };
const CAL_KEYS = ['dx', 'dy', 'rot'];
const NOMBRE = { S: 'Sur', N: 'Norte', E: 'Este', O: 'Oeste' };
let activeK = 'S';
const SPEC = [
  ['E',      'Exageración',            1, 3.5, 0.05, ''],
  ['h0',     'Punto más bajo sobre la mesa', 0, 100, 1, 'mm'],
  ['gap',    'Hoja ↔ borde del mapa',  0, 80, 1, 'mm'],
  ['lift',   'Elevar ríos',            0, 6, 0.1, 'mm'],
  ['grosor', 'Grosor de línea',        1, 8, 0.5, 'px'],
  ['ancho',  'Ancho impreso de la hoja', 240, 260, 0.5, 'mm'],
  ['dx',     'Mover este–oeste',       -60, 60, 0.5, 'mm'],
  ['dy',     'Mover norte–sur',        -60, 60, 0.5, 'mm'],
  ['rot',    'Girar',                  -10, 10, 0.1, '°'],
];
let P = JSON.parse(JSON.stringify(DEF));
try { const sv = JSON.parse(localStorage.getItem('purace_ar2') || '{}'); Object.assign(P, sv);
  P.cal = Object.assign(JSON.parse(JSON.stringify(DEF.cal)), sv.cal || {}); } catch (e) {}
const save = () => { try { localStorage.setItem('purace_ar2', JSON.stringify(P)); } catch (e) {} };

const $ = id => document.getElementById(id);
const estado = t => $('estado').textContent = t;

const D = window.__PURACE_DATA;
const [FW, FH] = D.frame;
const IH_RATIO = 180 / 250;   // alto / ancho de la imagen marcadora

// ---------- geometría ----------
const hmm = e => P.h0 + (e - D.zmin) / (D.scale / 1000) * P.E;   // cota (m) -> altura en mm

// ríos: pares de puntos para LineSegmentsGeometry (x este, y norte, z arriba; mm)
let nSeg = 0; for (const r of D.rivers) nSeg += r.length / 3 - 1;
const segPos = new Float32Array(nSeg * 6);
function buildRivers() {
  let k = 0;
  for (const r of D.rivers) {
    for (let i = 0; i < r.length / 3 - 1; i++) {
      const a = i * 3, b = a + 3;
      segPos[k++] = r[a]; segPos[k++] = -r[a + 1]; segPos[k++] = hmm(r[a + 2]) + P.lift;
      segPos[k++] = r[b]; segPos[k++] = -r[b + 1]; segPos[k++] = hmm(r[b + 2]) + P.lift;
    }
  }
}
buildRivers();
const riverGeo = new LineSegmentsGeometry();
riverGeo.setPositions(segPos);

const matSolid = new LineMaterial({ color: 0x4fc3ff, linewidth: P.grosor, transparent: true, opacity: 0.95 });
const matFlow = new LineMaterial({ color: 0xffffff, linewidth: Math.max(1, P.grosor - 1), dashed: true,
  dashSize: 3, gapSize: 9, transparent: true, opacity: 0.9 });
const mats = [matSolid, matFlow];

// malla del DEM: sirve para ocultar ríos detrás de las crestas (y para calibrar)
const M = D.mesh;
const meshGeo = new THREE.PlaneGeometry(FW, FH, M.w - 1, M.h - 1);
function buildMesh() {
  const pos = meshGeo.attributes.position;
  for (let j = 0; j < M.h; j++) for (let i = 0; i < M.w; i++) {
    const v = j * M.w + i;
    pos.setXYZ(v, i * M.dx, -j * M.dy, hmm(M.z[v]));
  }
  pos.needsUpdate = true; meshGeo.computeVertexNormals(); meshGeo.computeBoundingSphere();
}
buildMesh();
const matOcc = new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
function meshH(x, y) {   // altura (mm) interpolada en la malla; x este, y hacia el sur (mm)
  const fi = Math.min(Math.max(x / M.dx, 0), M.w - 1.001), fj = Math.min(Math.max(y / M.dy, 0), M.h - 1.001);
  const i = Math.floor(fi), j = Math.floor(fj), a = fi - i, b = fj - j;
  const z = (ii, jj) => M.z[jj * M.w + ii];
  const e = z(i, j) * (1 - a) * (1 - b) + z(i + 1, j) * a * (1 - b) + z(i, j + 1) * (1 - a) * b + z(i + 1, j + 1) * a * b;
  return hmm(e);
}
let topI = 0; for (let v = 1; v < M.z.length; v++) if (M.z[v] > M.z[topI]) topI = v;
const TOP = [(topI % M.w) * M.dx, Math.floor(topI / M.w) * M.dy];
const guideGeo = new LineSegmentsGeometry(), pinGeo = new LineSegmentsGeometry();
function buildGuides() {
  const seg = [], st = 2.4, up = 1.2;
  const line = pts => { for (let k = 0; k < pts.length - 1; k++) seg.push(...pts[k], ...pts[k + 1]); };
  const xs = []; for (let x = 0; x < FW; x += 50) xs.push(x); xs.push(FW);
  const ys = []; for (let y = 0; y < FH; y += 50) ys.push(y); ys.push(FH);
  for (const x of xs) { const p = []; for (let y = 0; y <= FH + 0.01; y += st) p.push([x, -y, meshH(x, Math.min(y, FH)) + up]); line(p); }
  for (const y of ys) { const p = []; for (let x = 0; x <= FW + 0.01; x += st) p.push([x, -y, meshH(Math.min(x, FW), y) + up]); line(p); }
  guideGeo.setPositions(new Float32Array(seg));
  const zt = meshH(TOP[0], TOP[1]);
  pinGeo.setPositions(new Float32Array([TOP[0], -TOP[1], zt, TOP[0], -TOP[1], zt + 30]));
}
buildGuides();
const matGuide = new LineMaterial({ color: 0xffd23f, linewidth: 2, transparent: true, opacity: 0.9 });
const matPin = new LineMaterial({ color: 0xff3b30, linewidth: 5 });
mats.push(matGuide, matPin);
const pinBall = new THREE.SphereGeometry(4, 16, 12);
const matBall = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
const matShade = new THREE.MeshStandardMaterial({ color: 0xcfc6b0, roughness: 0.95, flatShading: false });

// un "modelo" (ríos + malla) por cada hoja; comparten geometría
function makeModel(preview) {
  const g = new THREE.Group();
  const occ = new THREE.Mesh(meshGeo, preview ? matShade : matOcc); occ.renderOrder = 0; g.add(occ);
  const wire = new THREE.Group(); wire.visible = false;
  const gl = new LineSegments2(guideGeo, matGuide); gl.renderOrder = 2; wire.add(gl);
  const pin = new LineSegments2(pinGeo, matPin); pin.renderOrder = 3; wire.add(pin);
  const ball = new THREE.Mesh(pinBall, matBall); ball.renderOrder = 3; wire.add(ball); wire.userData.ball = ball;
  g.add(wire);
  const solid = new LineSegments2(riverGeo, matSolid); solid.renderOrder = 1; g.add(solid);
  const flow = new LineSegments2(riverGeo, matFlow); flow.renderOrder = 1; flow.computeLineDistances(); g.add(flow);
  g.userData = { wire, flow };
  return g;
}

// hojas: centro (x este, y norte en mm), vector "arriba" de la imagen (hacia la maqueta)
function sheets() {
  const half = P.ancho * IH_RATIO / 2, g = P.gap;
  return [
    { k: 'S', c: [FW / 2, -FH - g - half], u: [0, 1] },
    { k: 'N', c: [FW / 2, g + half], u: [0, -1] },
    { k: 'E', c: [FW + g + half, -FH / 2], u: [-1, 0] },
    { k: 'O', c: [-g - half, -FH / 2], u: [1, 0] },
  ];
}
// matriz que lleva coordenadas del modelo (mm) al sistema de la hoja (ancho de la hoja = 1)
function sheetMatrix(s) {
  const [ux, uy] = s.u, rx = uy, ry = -ux, [cx, cy] = s.c, k = 1 / P.ancho;
  return new THREE.Matrix4().set(
    rx * k, ry * k, 0, -(rx * cx + ry * cy) * k,
    ux * k, uy * k, 0, -(ux * cx + uy * cy) * k,
    0, 0, k, 0,
    0, 0, 0, 1);
}
function calMatrix(k) {  // ajuste fino de cada hoja alrededor del centro del mapa
  const c = new THREE.Vector3(FW / 2, -FH / 2, 0), q = P.cal[k];
  return new THREE.Matrix4().makeTranslation(c.x + q.dx, c.y - q.dy, 0)
    .multiply(new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(-q.rot)))
    .multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, 0));
}

const placers = [];   // [{s, obj}]
function updatePlacement() {
  const S = sheets();
  for (const p of placers) {
    const s = S.find(q => q.k === p.k);
    p.obj.matrix.copy(sheetMatrix(s)).multiply(calMatrix(p.k));
    p.obj.matrixWorldNeedsUpdate = true;
  }
}

// ---------- panel de ajustes ----------
let rebuildTimer = null;
function buildPanel() {
  const box = $('sliders'); box.innerHTML = '';
  const hd = document.createElement('div'); hd.className = 'note';
  hd.textContent = 'Ajustes generales:';
  box.appendChild(hd);
  for (const [key, label, min, max, step, unit] of SPEC) {
    const isCal = CAL_KEYS.includes(key);
    const get = () => isCal ? P.cal[activeK][key] : P[key];
    const set = v => { if (isCal) P.cal[activeK][key] = v; else P[key] = v; };
    const row = document.createElement('div'); row.className = 'row';
    row.innerHTML = `<label>${label}</label><input type="range" min="${min}" max="${max}" step="${step}" value="${get()}"><span class="val"></span>`;
    const inp = row.querySelector('input'), val = row.querySelector('.val');
    const show = () => val.textContent = `${(+get()).toFixed(step < 1 ? (step < 0.1 ? 2 : 1) : 0).replace('.', ',')} ${unit}`;
    show();
    inp.addEventListener('input', () => {
      set(+inp.value); show(); save();
      if (['E', 'h0', 'lift'].includes(key)) {
        clearTimeout(rebuildTimer);
        rebuildTimer = setTimeout(() => { buildRivers(); riverGeo.setPositions(segPos); buildMesh(); buildGuides(); placeBalls();
          for (const p of placers) p.obj.userData.model.userData.flow.computeLineDistances(); }, 120);
      }
      if (key === 'grosor') { matSolid.linewidth = P.grosor; matFlow.linewidth = Math.max(1, P.grosor - 1); }
      updatePlacement();
    });
    box.appendChild(row);
    if (key === 'ancho') { const sep = document.createElement('div'); sep.className = 'note'; sep.innerHTML = `<b style="color:#ffd23f">Ajuste fino de la hoja ${NOMBRE[activeK]}</b>, la que la cámara está detectando ahora. Cada hoja guarda el suyo.`; box.appendChild(sep); }
  }
}
function placeBalls() { const zt = meshH(TOP[0], TOP[1]) + 30; placers.forEach(p => p.obj.userData.model.userData.wire.userData.ball.position.set(TOP[0], -TOP[1], zt)); }
function setActive(k) { if (k === activeK) return; activeK = k; buildPanel(); }
buildPanel();
$('bReset').onclick = () => { P.cal[activeK] = { dx: 0, dy: 0, rot: 0 }; save(); buildPanel(); updatePlacement(); };
$('bCal').onclick = () => $('panel').classList.toggle('open');
let flowOn = true, wireOn = false;
$('bFlujo').onclick = e => { flowOn = !flowOn; e.target.classList.toggle('on', flowOn); placers.forEach(p => p.obj.userData.model.userData.flow.visible = flowOn); };
$('bMalla').onclick = e => { wireOn = !wireOn; e.target.classList.toggle('on', wireOn); placers.forEach(p => p.obj.userData.model.userData.wire.visible = wireOn); };

function addPlacer(parent, k, preview) {
  const obj = new THREE.Group(); obj.matrixAutoUpdate = false;
  const model = makeModel(preview); obj.add(model); obj.userData.model = model;
  parent.add(obj); placers.push({ k, obj }); placeBalls();
  return obj;
}

const clock = new THREE.Clock();
function tick(renderer) {
  const w = renderer.domElement.width, h = renderer.domElement.height;
  mats.forEach(m => m.resolution.set(w, h));
  matFlow.dashOffset -= clock.getDelta() * 10;   // los trazos avanzan aguas abajo
}

// ---------- modo cámara (MindAR) ----------
async function startAR() {
  $('inicio').style.display = 'none';
  estado('Iniciando cámara…');
  const { MindARThree } = await import('mindar-image-three');
  const mindar = new MindARThree({ container: $('ar'), imageTargetSrc: './targets.mind', maxTrack: 1,
    filterMinCF: 0.0001, filterBeta: 0.001, uiScanning: 'no', uiLoading: 'no' });
  const { renderer, scene, camera } = mindar;
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  ['S', 'N', 'E', 'O'].forEach((k, i) => {
    const anchor = mindar.addAnchor(i);
    addPlacer(anchor.group, k, false);
    anchor.onTargetFound = () => { estado(`Hoja ${NOMBRE[k]} detectada`); setActive(k); };
    anchor.onTargetLost = () => estado('Busca una hoja marcadora…');
  });
  updatePlacement();
  await mindar.start();
  estado('Busca una hoja marcadora…');
  renderer.setAnimationLoop(() => { tick(renderer); renderer.render(scene, camera); });
}

// ---------- vista previa sin cámara ----------
async function startPreview() {
  $('inicio').style.display = 'none';
  const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.setSize(innerWidth, innerHeight); $('ar').appendChild(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x1b1b1b);
  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.01, 100);
  camera.up.set(0, 0, 1); camera.position.set(0.0, -1.6, 2.0);
  const ctr = new OrbitControls(camera, renderer.domElement); ctr.target.set(0, (FH / 2 + P.gap + P.ancho * IH_RATIO / 2) / P.ancho, 0.1); ctr.update();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(-2, 2, 3); scene.add(sun);
  // la "mesa" en el sistema de la hoja Sur (unidad = ancho de la hoja)
  const table = new THREE.Group(); scene.add(table);
  addPlacer(table, 'S', true);
  // las cuatro hojas sobre la mesa, en el mismo sistema
  const loader = new THREE.TextureLoader();
  const sheetObjs = [];
  function drawSheets() {
    sheetObjs.forEach(o => table.remove(o)); sheetObjs.length = 0;
    const S = sheets(), toS = sheetMatrix(S[0]);
    for (const s of S) {
      const tex = loader.load(`./marcador_${s.k}.jpg`); tex.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(P.ancho, P.ancho * IH_RATIO), new THREE.MeshBasicMaterial({ map: tex }));
      const ang = Math.atan2(s.u[1], s.u[0]) - Math.PI / 2;
      m.matrixAutoUpdate = false;
      m.matrix.copy(toS).multiply(new THREE.Matrix4().makeTranslation(s.c[0], s.c[1], 0.2)).multiply(new THREE.Matrix4().makeRotationZ(ang));
      table.add(m); sheetObjs.push(m);
    }
  }
  drawSheets();
  updatePlacement();
  document.querySelectorAll('#sliders input').forEach(i => i.addEventListener('input', drawSheets));
  estado('Vista previa: arrastra para girar, pellizca para acercar');
  addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
  renderer.setAnimationLoop(() => { tick(renderer); renderer.render(scene, camera); });
}

export { startAR, startPreview };
