/**
 * VRM Motion Capture v2.0 - app.js
 * Integra: Three.js + @pixiv/three-vrm + Kalidokit + MediaPipe Holistic
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VRMLoaderPlugin, VRMUtils, VRMExpressionPresetName, VRMHumanBoneName } from '@pixiv/three-vrm';
import * as Kalidokit from 'kalidokit';

// ─── State ────────────────────────────────────────────────────────────────────
let vrm = null;
let isVRM1 = false;
let baseHipsY = 0;
let camera3D, scene, renderer, controls;
let videoEl, overlayCanvas, overlayCtx;
let holistic = null;
let camUtils = null;
let holisticResults = null;
let isProcessingFrame = false;

let smoothFactor = 0.40;
let eyeScale = 1.2;
let mirrorMode = true;
let showSkeleton = true;
let syncLegs = true;
let syncExpressions = true;
let syncHands = true;
let syncEyes = true;
let modelComplexity = 0;

let camFpsCounter = 0, camFpsTimer = performance.now();
let renderFpsCounter = 0, renderFpsTimer = performance.now();

// Valores suavizados escalares (expresiones / mirada)
const scalarSmooth = {};
const clock = new THREE.Clock();

// ─── Log helper ───────────────────────────────────────────────────────────────
const logEl = document.getElementById('log');
function log(msg, type = 'info') {
  const div = document.createElement('div');
  div.className = `log-${type}`;
  div.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logEl.prepend(div);
  if (logEl.children.length > 50) logEl.lastChild.remove();
}

function setBadge(text, type) {
  const b = document.getElementById('status-badge');
  b.textContent = text;
  b.className = `status-badge status-${type}`;
}

// ─── Three.js Setup ───────────────────────────────────────────────────────────
function initThree() {
  const canvas = document.getElementById('three-canvas');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x0d0d1a, 1);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d0d1a);
  scene.fog = new THREE.Fog(0x0d0d1a, 8, 20);

  const grid = new THREE.GridHelper(10, 20, 0x2d2d5e, 0x1a1a3e);
  scene.add(grid);

  const ambLight = new THREE.AmbientLight(0xffffff, 0.75);
  scene.add(ambLight);
  const dirLight = new THREE.DirectionalLight(0xffffff, 1.1);
  dirLight.position.set(1.5, 3, 3);
  scene.add(dirLight);
  const fillLight = new THREE.DirectionalLight(0x818cf8, 0.45);
  fillLight.position.set(-2.5, 1.5, -2);
  scene.add(fillLight);

  camera3D = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera3D.position.set(0, 1.35, 2.5);

  controls = new OrbitControls(camera3D, renderer.domElement);
  controls.target.set(0, 1.0, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.update();

  resizeRenderer();
  window.addEventListener('resize', resizeRenderer);
  log('Three.js inicializado', 'ok');
}

function resizeRenderer() {
  const canvas = renderer.domElement;
  const parent = canvas.parentElement;
  const w = parent.clientWidth;
  const h = parent.clientHeight;
  renderer.setSize(w, h, false);
  camera3D.aspect = w / h;
  camera3D.updateProjectionMatrix();
}

// ─── VRM Loader ───────────────────────────────────────────────────────────────
async function loadVRM(url, name = '') {
  log(`Cargando VRM: ${name || url}…`, 'info');
  setBadge('Cargando modelo…', 'loading');

  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  try {
    const gltf = await loader.loadAsync(url, (progress) => {
      if (progress.total > 0) {
        const pct = Math.round((progress.loaded / progress.total) * 100);
        document.getElementById('vrm-status').textContent = `Cargando ${pct}%`;
      }
    });

    if (vrm) {
      scene.remove(vrm.scene);
      VRMUtils.deepDispose(vrm.scene);
    }

    vrm = gltf.userData.vrm;
    VRMUtils.rotateVRM0(vrm);

    isVRM1 = vrm.meta?.metaVersion === '1';
    scene.add(vrm.scene);

    // Posicionar en el suelo
    const box = new THREE.Box3().setFromObject(vrm.scene);
    const height = Math.max(0.5, box.max.y - box.min.y);
    vrm.scene.position.y = -box.min.y;

    const hipsNode = vrm.humanoid?.getNormalizedBoneNode(VRMHumanBoneName.Hips);
    baseHipsY = hipsNode ? hipsNode.position.y : 0;

    // Apuntar cámara al pecho/cara para mejor encuadre
    controls.target.set(0, height * 0.65, 0);
    camera3D.position.set(0, height * 0.72, height * 1.15 + 0.6);
    controls.update();

    // Limpiar suavizados previos y poner brazos relajados
    for (const k of Object.keys(scalarSmooth)) delete scalarSmooth[k];
    applyRestPose();

    document.getElementById('vrm-status').textContent = `Cargado (VRM ${isVRM1 ? '1.0' : '0.x'}) ✓`;
    document.getElementById('btn-camera').disabled = false;
    document.getElementById('model-name').textContent = name || 'Modelo VRM';
    setBadge(holistic ? 'Captura activa' : 'Modelo listo', 'active');
    log(`VRM cargado: ${name} (VRM ${isVRM1 ? '1.0' : '0.x'})`, 'ok');
  } catch (err) {
    log(`Error al cargar VRM: ${err.message}`, 'err');
    document.getElementById('vrm-status').textContent = 'Error';
    setBadge('Error', 'idle');
  }
}

function applyRestPose() {
  if (!vrm) return;
  rigRotation(VRMHumanBoneName.LeftUpperArm, { x: 0, y: 0, z: 1.25 }, 1, 1);
  rigRotation(VRMHumanBoneName.RightUpperArm, { x: 0, y: 0, z: -1.25 }, 1, 1);
}

// ─── MediaPipe Holistic ───────────────────────────────────────────────────────
async function initMediaPipe() {
  if (holistic) return;
  log('Cargando MediaPipe Holistic…', 'info');
  setBadge('Cargando MediaPipe…', 'loading');
  document.getElementById('btn-camera').disabled = true;

  try {
    await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/holistic@0.5.1675471629/holistic.js');
    await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils@0.3.1675466862/camera_utils.js');
    await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/drawing_utils@0.3.1675466124/drawing_utils.js');

    holistic = new window.Holistic({
      locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/holistic@0.5.1675471629/${file}`
    });

    holistic.setOptions({
      modelComplexity: modelComplexity,
      smoothLandmarks: true,
      enableSegmentation: false,
      smoothSegmentation: false,
      refineFaceLandmarks: true,
      minDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5
    });

    holistic.onResults(onResults);

    videoEl = document.getElementById('webcam');
    overlayCanvas = document.getElementById('overlay-canvas');
    overlayCtx = overlayCanvas.getContext('2d');
    applyMirrorPreview();

    camUtils = new window.Camera(videoEl, {
      onFrame: async () => {
        if (!holistic || isProcessingFrame) return;
        isProcessingFrame = true;
        try {
          await holistic.send({ image: videoEl });
          countCamFps();
        } finally {
          isProcessingFrame = false;
        }
      },
      width: 640,
      height: 480
    });

    await camUtils.start();
    log('MediaPipe Holistic activo', 'ok');
    setBadge('Captura activa', 'active');
    document.getElementById('btn-stop').disabled = false;
  } catch (err) {
    log(`Error iniciando cámara/MediaPipe: ${err.message}`, 'err');
    setBadge('Error cámara', 'idle');
    document.getElementById('btn-camera').disabled = false;
    holistic = null;
  }
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
    const s = document.createElement('script');
    s.src = src;
    s.crossOrigin = 'anonymous';
    s.onload = resolve;
    s.onerror = () => reject(new Error(`No se pudo cargar ${src}`));
    document.head.appendChild(s);
  });
}

function applyMirrorPreview() {
  const scale = mirrorMode ? 'scaleX(-1)' : 'scaleX(1)';
  if (videoEl) videoEl.style.transform = scale;
  if (overlayCanvas) overlayCanvas.style.transform = scale;
}

// ─── MediaPipe Results ────────────────────────────────────────────────────────
function onResults(results) {
  holisticResults = results;

  if (!overlayCanvas || !videoEl || !videoEl.videoWidth) return;
  if (overlayCanvas.width !== videoEl.videoWidth) {
    overlayCanvas.width = videoEl.videoWidth;
    overlayCanvas.height = videoEl.videoHeight;
  }

  overlayCtx.save();
  overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

  document.getElementById('pose-status').textContent = results.poseLandmarks ? 'Sí ✓' : 'No';
  const handsDetected = (results.leftHandLandmarks ? 1 : 0) + (results.rightHandLandmarks ? 1 : 0);
  document.getElementById('hands-status').textContent = `${handsDetected} / 2`;
  document.getElementById('face-status').textContent = results.faceLandmarks ? 'Sí ✓' : 'No';

  if (showSkeleton && window.drawConnectors && window.drawLandmarks) {
    if (results.poseLandmarks) {
      window.drawConnectors(overlayCtx, results.poseLandmarks, window.POSE_CONNECTIONS, { color: '#7c3aed', lineWidth: 2 });
      window.drawLandmarks(overlayCtx, results.poseLandmarks, { color: '#a78bfa', lineWidth: 1, radius: 2 });
    }
    if (results.leftHandLandmarks) {
      window.drawConnectors(overlayCtx, results.leftHandLandmarks, window.HAND_CONNECTIONS, { color: '#059669', lineWidth: 2 });
    }
    if (results.rightHandLandmarks) {
      window.drawConnectors(overlayCtx, results.rightHandLandmarks, window.HAND_CONNECTIONS, { color: '#0891b2', lineWidth: 2 });
    }
  }

  overlayCtx.restore();
}

// ─── Helpers de rotación y suavizado (VRM 0.x y VRM 1.0) ─────────────────────
const _tmpEuler = new THREE.Euler();
const _tmpQuat = new THREE.Quaternion();
const _tmpVec3 = new THREE.Vector3();

function getSlerpAlpha(delta) {
  if (smoothFactor <= 0.01) return 1;
  // Mapea smoothFactor [0..0.85] -> velocidad angular [28..3.5] independiente de FPS
  const speed = Math.max(2.5, (1 - smoothFactor) * 32);
  return Math.min(1, 1 - Math.exp(-speed * delta));
}

function rigRotation(boneName, rotation, dampener = 1, delta = 1 / 60) {
  if (!vrm || !rotation) return;
  const node = vrm.humanoid?.getNormalizedBoneNode(boneName);
  if (!node) return;

  // Kalidokit produce ángulos en espacio VRM0 (-Z frente).
  // Para VRM1 (+Z frente) conjugamos con rotación 180° en Y: (-x, y, -z).
  const rx = (isVRM1 ? -rotation.x : rotation.x) * dampener;
  const ry = rotation.y * dampener;
  const rz = (isVRM1 ? -rotation.z : rotation.z) * dampener;

  _tmpEuler.set(rx, ry, rz, rotation.rotationOrder || 'XYZ');
  _tmpQuat.setFromEuler(_tmpEuler);

  const alpha = getSlerpAlpha(delta);
  node.quaternion.slerp(_tmpQuat, alpha);
}

function rigPosition(boneName, position, dampener = 1, delta = 1 / 60) {
  if (!vrm || !position) return;
  const node = vrm.humanoid?.getNormalizedBoneNode(boneName);
  if (!node) return;

  // position viene en espacio mundo (+X derecha de pantalla, +Z hacia cámara).
  // VRM1 tiene rotation.y = 0; VRM0 tiene rotation.y = PI (invierte X y Z locales).
  const px = (isVRM1 ? position.x : -position.x) * dampener;
  const py = position.y * dampener;
  const pz = (isVRM1 ? position.z : -position.z) * dampener;

  _tmpVec3.set(px, py, pz);
  const alpha = getSlerpAlpha(delta);
  node.position.lerp(_tmpVec3, alpha);
}

function smoothVal(key, target, delta = 1 / 60, customSpeed = null) {
  if (scalarSmooth[key] === undefined) scalarSmooth[key] = target;
  const speed = customSpeed ?? Math.max(4, (1 - smoothFactor) * 38);
  const alpha = smoothFactor <= 0.01 ? 1 : Math.min(1, 1 - Math.exp(-speed * delta));
  scalarSmooth[key] += (target - scalarSmooth[key]) * alpha;
  return scalarSmooth[key];
}

// ─── Solver 3D Exacto de Brazos, Muñeca y Dedos ───────────────────────────────
const _worldQuatA = new THREE.Quaternion();
const _worldQuatB = new THREE.Quaternion();
const _basisMat = new THREE.Matrix4();
const _xAxis = new THREE.Vector3();
const _yAxis = new THREE.Vector3();
const _zAxis = new THREE.Vector3();

function mpWorldToThree(lm, mirror) {
  return new THREE.Vector3(mirror ? -lm.x : lm.x, -lm.y, -lm.z);
}

function mpHandToThree(lm, mirror, aspect) {
  return new THREE.Vector3(
    mirror ? -(lm.x - 0.5) : (lm.x - 0.5),
    -(lm.y - 0.5) * aspect,
    -lm.z
  );
}

/** Construye quaternion mundo objetivo desde ejes en T-pose (VRM0 o VRM1) */
function makeBoneWorldQuat(xVec, yVec, zVec, restSceneQuat) {
  _basisMat.makeBasis(xVec, yVec, zVec);
  return new THREE.Quaternion().setFromRotationMatrix(_basisMat).multiply(restSceneQuat);
}

/** Calcula ejes ortonormales de la palma de la mano en espacio mundo Three.js */
function computeHandBasis(handLm, side, mirror) {
  const aspect = (videoEl?.videoHeight || 480) / (videoEl?.videoWidth || 640);
  const pts = handLm.map(p => mpHandToThree(p, mirror, aspect));

  const wrist = pts[0];
  const indexMcp = pts[5];
  const middleMcp = pts[9];
  const pinkyMcp = pts[17];

  // Dirección longitudinal de la mano (muñeca -> base dedo medio)
  const handDir = middleMcp.clone().sub(wrist).normalize();
  // Vector lateral desde meñique hacia índice
  const sideRaw = indexMcp.clone().sub(pinkyMcp).normalize();

  // Dorso de la mano (+Y en T-pose) y eje lateral (+Z en T-pose)
  const palmBack = new THREE.Vector3();
  const handSide = new THREE.Vector3();

  if (side === 'Right') {
    palmBack.crossVectors(handDir, sideRaw).normalize();
    handSide.crossVectors(palmBack, handDir).normalize();
  } else {
    palmBack.crossVectors(sideRaw, handDir).normalize();
    handSide.crossVectors(handDir, palmBack).normalize();
  }

  return { pts, handDir, palmBack, handSide };
}

/** Aplica una rotación local suavizada usando un quaternion objetivo en espacio mundo */
function slerpBoneToWorldQuat(node, targetWorldQuat, delta) {
  if (!node || !node.parent) return;
  node.parent.updateMatrixWorld(true);
  node.parent.getWorldQuaternion(_worldQuatA);
  const localTarget = _worldQuatA.invert().multiply(targetWorldQuat);
  node.quaternion.slerp(localTarget, getSlerpAlpha(delta));
  node.updateMatrixWorld(true);
}

/** Resuelve brazo superior, antebrazo y orientación de muñeca en espacio mundo 3D */
function solveArmAndWrist3D(pose3dRaw, pose2dRaw, side, mpSide, handBasis, delta) {
  if (!vrm) return;
  const upperBoneName = side === 'Left' ? VRMHumanBoneName.LeftUpperArm : VRMHumanBoneName.RightUpperArm;
  const lowerBoneName = side === 'Left' ? VRMHumanBoneName.LeftLowerArm : VRMHumanBoneName.RightLowerArm;
  const handBoneName = side === 'Left' ? VRMHumanBoneName.LeftHand : VRMHumanBoneName.RightHand;

  const upperNode = vrm.humanoid?.getNormalizedBoneNode(upperBoneName);
  const lowerNode = vrm.humanoid?.getNormalizedBoneNode(lowerBoneName);
  const handNode = vrm.humanoid?.getNormalizedBoneNode(handBoneName);
  if (!upperNode || !lowerNode) return;

  const restSceneQuat = vrm.scene.quaternion;
  const restDir = new THREE.Vector3(side === 'Left' ? 1 : -1, 0, 0);

  // Índices MediaPipe: 11/13/15 izquierdo del usuario, 12/14/16 derecho del usuario
  const sIdx = mpSide === 'Left' ? 11 : 12;
  const eIdx = mpSide === 'Left' ? 13 : 14;
  const wIdx = mpSide === 'Left' ? 15 : 16;

  const shoulder2d = pose2dRaw[sIdx];
  const elbow2d = pose2dRaw[eIdx];
  const wrist2d = pose2dRaw[wIdx];

  const elbowVisible = (elbow2d?.visibility ?? 0) > 0.4 && elbow2d.y < 0.98;
  const wristVisible = (wrist2d?.visibility ?? 0) > 0.35 && wrist2d.y < 0.98;

  // Si el brazo está fuera de cámara (brazos abajo al costado), relajar suavemente
  let dUpper, dLower;
  if (!elbowVisible && !handBasis) {
    dUpper = new THREE.Vector3(side === 'Left' ? 0.25 : -0.25, -0.96, 0.06).normalize();
    dLower = new THREE.Vector3(side === 'Left' ? 0.20 : -0.20, -0.96, 0.16).normalize();
  } else {
    const s3 = mpWorldToThree(pose3dRaw[sIdx], mirrorMode);
    const e3 = mpWorldToThree(pose3dRaw[eIdx], mirrorMode);
    const w3 = mpWorldToThree(pose3dRaw[wIdx], mirrorMode);

    dUpper = e3.clone().sub(s3);
    if (dUpper.lengthSq() < 1e-5) {
      dUpper.set(side === 'Left' ? 0.25 : -0.25, -0.96, 0.06);
    }
    dUpper.normalize();

    if (wristVisible || handBasis) {
      dLower = w3.clone().sub(e3);
      if (dLower.lengthSq() < 1e-5) {
        dLower.copy(dUpper);
      } else {
        dLower.normalize();
      }
    } else {
      dLower = new THREE.Vector3(side === 'Left' ? 0.15 : -0.15, -0.97, 0.18).normalize();
    }
  }

  // 1. Brazo superior: alinea restDir hacia dUpper en mundo
  const qUpperTarget = new THREE.Quaternion()
    .setFromUnitVectors(restDir, dUpper)
    .multiply(restSceneQuat);
  slerpBoneToWorldQuat(upperNode, qUpperTarget, delta);

  // 2. Antebrazo: alinea restDir hacia dLower, y usa palmBack para evitar giros raros si hay mano
  let qLowerTarget;
  if (handBasis && handBasis.palmBack.lengthSq() > 0.5) {
    // Proyectamos palmBack perpendicular a dLower para dar una pronación natural del antebrazo
    const xDir = side === 'Left' ? dLower.clone() : dLower.clone().negate();
    const yProj = handBasis.palmBack.clone().addScaledVector(dLower, -handBasis.palmBack.dot(dLower));
    if (yProj.lengthSq() > 0.05) {
      yProj.normalize();
      const zDir = new THREE.Vector3().crossVectors(xDir, yProj).normalize();
      qLowerTarget = makeBoneWorldQuat(xDir, yProj, zDir, restSceneQuat);
    } else {
      qLowerTarget = new THREE.Quaternion().setFromUnitVectors(restDir, dLower).multiply(restSceneQuat);
    }
  } else {
    qLowerTarget = new THREE.Quaternion().setFromUnitVectors(restDir, dLower).multiply(restSceneQuat);
  }
  slerpBoneToWorldQuat(lowerNode, qLowerTarget, delta);

  // 3. Muñeca (Hand): orienta la palma exactamente según MediaPipe Hands
  if (handNode) {
    if (handBasis) {
      const xHand = side === 'Left' ? handBasis.handDir : handBasis.handDir.clone().negate();
      const qHandTarget = makeBoneWorldQuat(xHand, handBasis.palmBack, handBasis.handSide, restSceneQuat);
      slerpBoneToWorldQuat(handNode, qHandTarget, delta);
    } else {
      handNode.quaternion.slerp(_worldQuatB.identity(), getSlerpAlpha(delta));
    }
  }
}

/** Aplica flexión y separación exacta de dedos en el esqueleto VRM */
const FINGER_SPECS = [
  { name: 'Index',  idx: [5, 6, 7, 8],   restSpread: 0.05 },
  { name: 'Middle', idx: [9, 10, 11, 12], restSpread: 0.0 },
  { name: 'Ring',   idx: [13, 14, 15, 16], restSpread: -0.05 },
  { name: 'Little', idx: [17, 18, 19, 20], restSpread: -0.10 },
];

function applyFingerRigEuler(boneName, rx, ry, rz, delta) {
  const node = vrm?.humanoid?.getNormalizedBoneNode(boneName);
  if (!node) return;
  // rx, ry, rz están en convención VRM 1.0 (+X izq, +Y arriba, +Z frente).
  // Para VRM 0.x conjugamos con 180° en Y: (-rx, ry, -rz).
  _tmpEuler.set(isVRM1 ? rx : -rx, ry, isVRM1 ? rz : -rz, 'XYZ');
  _tmpQuat.setFromEuler(_tmpEuler);
  node.quaternion.slerp(_tmpQuat, getSlerpAlpha(delta));
}

function solveFingers3D(handBasis, side, delta) {
  if (!vrm || !handBasis) return;
  const { pts, handDir, palmBack, handSide } = handBasis;
  const wrist = pts[0];
  const palmFront = palmBack.clone().negate();
  // En VRM 1.0: Left dobla con -Z, Right dobla con +Z.
  const flexSign = side === 'Left' ? -1 : 1;
  // En VRM 1.0: Left separa hacia pulgar (+Z) con -Y, Right con +Y.
  const spreadSign = side === 'Left' ? -1 : 1;

  for (const f of FINGER_SPECS) {
    const mcp = pts[f.idx[0]];
    const pip = pts[f.idx[1]];
    const dip = pts[f.idx[2]];
    const tip = pts[f.idx[3]];

    const vPalm = mcp.clone().sub(wrist).normalize();
    const v1 = pip.clone().sub(mcp).normalize();
    const v2 = dip.clone().sub(pip).normalize();
    const v3 = tip.clone().sub(dip).normalize();

    // Ángulo de flexión sin wrap-around: siempre [0 .. PI]
    let bend1 = vPalm.angleTo(v1);
    if (v1.dot(palmFront) < -0.05 && bend1 < 1.2) {
      bend1 = -Math.min(0.15, bend1 * 0.4);
    } else {
      bend1 = THREE.MathUtils.clamp(bend1 * 1.05, 0, Math.PI * 0.58);
    }

    let bend2 = THREE.MathUtils.clamp(v1.angleTo(v2) * 1.15, 0, Math.PI * 0.65);
    let bend3 = THREE.MathUtils.clamp(v2.angleTo(v3) * 1.1, 0, Math.PI * 0.55);

    // Separación lateral (para señal "V" / mano abierta)
    const rawSpread = Math.asin(THREE.MathUtils.clamp(v1.dot(handSide), -0.65, 0.65));
    // Reducir spread cuando el dedo está cerrado
    const openness = 1 - THREE.MathUtils.clamp(bend1 / 1.2, 0, 1);
    const spread = THREE.MathUtils.clamp((rawSpread - f.restSpread) * openness, -0.45, 0.45);

    applyFingerRigEuler(VRMHumanBoneName[`${side}${f.name}Proximal`], 0, spread * spreadSign, bend1 * flexSign, delta);
    applyFingerRigEuler(VRMHumanBoneName[`${side}${f.name}Intermediate`], 0, 0, bend2 * flexSign, delta);
    applyFingerRigEuler(VRMHumanBoneName[`${side}${f.name}Distal`], 0, 0, bend3 * flexSign, delta);
  }

  // Pulgar (1: CMC -> 2: MCP -> 3: IP -> 4: TIP)
  const p1 = pts[1], p2 = pts[2], p3 = pts[3], p4 = pts[4];
  const t1 = p2.clone().sub(p1).normalize();
  const t2 = p3.clone().sub(p2).normalize();
  const t3 = p4.clone().sub(p3).normalize();

  const thumbBend1 = THREE.MathUtils.clamp(t1.angleTo(t2) * 1.1, 0, 1.3);
  const thumbBend2 = THREE.MathUtils.clamp(t2.angleTo(t3) * 1.1, 0, 1.3);
  // Oposición del pulgar hacia adentro de la palma (proyección hacia palmFront y contra handSide)
  const thumbCurlIn = THREE.MathUtils.clamp(
    pts[5].distanceTo(pts[4]) < pts[5].distanceTo(pts[2]) * 1.15
      ? 0.55
      : Math.max(0, t2.dot(palmFront) * 0.8),
    0, 0.9
  );
  const thumbCross = THREE.MathUtils.clamp(-t2.dot(handSide) * 0.7 + 0.15, -0.35, 0.85);

  const sSign = side === 'Left' ? 1 : -1;
  applyFingerRigEuler(
    VRMHumanBoneName[`${side}ThumbProximal`],
    thumbCurlIn * 0.6,
    thumbCross * sSign,
    thumbBend1 * 0.45 * flexSign,
    delta
  );
  applyFingerRigEuler(
    VRMHumanBoneName[`${side}ThumbIntermediate`],
    0,
    thumbCurlIn * 0.5 * sSign,
    thumbBend1 * 0.75 * flexSign,
    delta
  );
  applyFingerRigEuler(
    VRMHumanBoneName[`${side}ThumbDistal`],
    0,
    0,
    thumbBend2 * flexSign,
    delta
  );
}

// ─── Espejado de Landmarks (cuando Modo Espejo está desactivado) ───────────────
const POSE_SWAP_PAIRS = [
  [1, 4], [2, 5], [3, 6], [7, 8], [9, 10],
  [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22],
  [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]
];

function mirrorPoseLandmarks(lm, isWorld) {
  if (!lm) return null;
  const copy = lm.map(p => ({
    x: isWorld ? -p.x : 1 - p.x,
    y: p.y,
    z: p.z,
    visibility: p.visibility
  }));
  for (const [a, b] of POSE_SWAP_PAIRS) {
    const tmp = copy[a];
    copy[a] = copy[b];
    copy[b] = tmp;
  }
  return copy;
}

function mirrorHandLandmarks(lm) {
  if (!lm) return null;
  return lm.map(p => ({ x: 1 - p.x, y: p.y, z: p.z }));
}

// ─── Main Animation Loop ──────────────────────────────────────────────────────
function animate() {
  requestAnimationFrame(animate);

  const delta = Math.min(clock.getDelta(), 0.1);
  controls.update();

  if (vrm && holisticResults) {
    updateVRMFromResults(holisticResults, delta);
  }

  if (vrm) vrm.update(delta);
  renderer.render(scene, camera3D);

  renderFpsCounter++;
  const now = performance.now();
  if (now - renderFpsTimer >= 1000) {
    document.getElementById('render-fps').textContent = renderFpsCounter;
    renderFpsCounter = 0;
    renderFpsTimer = now;
  }
}

// ─── VRM Pose & Expression Solver (Kalidokit) ─────────────────────────────────
function updateVRMFromResults(results, delta) {
  const pose2dRaw = results.poseLandmarks;
  const pose3dRaw = results.za || results.poseWorldLandmarks;
  const faceRaw = results.faceLandmarks;
  const leftHandRaw = results.leftHandLandmarks;
  const rightHandRaw = results.rightHandLandmarks;

  // ── 1. Cara & Cabeza ──
  let faceRig = null;
  if (faceRaw && videoEl?.videoWidth) {
    // Clonamos porque Kalidokit.Face.solve escala el array in-place con runtime='mediapipe'
    const faceCopy = faceRaw.map(p => ({ x: p.x, y: p.y, z: p.z }));
    faceRig = Kalidokit.Face.solve(faceCopy, {
      runtime: 'mediapipe',
      video: videoEl
    });
  }

  if (faceRig) {
    const headRot = { ...faceRig.head };
    if (!mirrorMode) {
      headRot.y = -headRot.y;
      headRot.z = -headRot.z;
    }
    rigRotation(VRMHumanBoneName.Neck, headRot, 0.35, delta);
    rigRotation(VRMHumanBoneName.Head, headRot, 0.65, delta);

    if (syncExpressions) {
      applyFacialExpressions(faceRig, delta);
    }
  }

  // ── 2. Calcular bases 3D de manos (si se detectaron) ──
  const avatarRightHandLm = mirrorMode ? leftHandRaw : rightHandRaw;
  const avatarLeftHandLm = mirrorMode ? rightHandRaw : leftHandRaw;

  const rightHandBasis = (syncHands && avatarRightHandLm)
    ? computeHandBasis(avatarRightHandLm, 'Right', mirrorMode)
    : null;
  const leftHandBasis = (syncHands && avatarLeftHandLm)
    ? computeHandBasis(avatarLeftHandLm, 'Left', mirrorMode)
    : null;

  // ── 3. Cuerpo (Torso & Piernas con Kalidokit + Brazos 3D exactos) ──
  if (pose2dRaw && pose3dRaw) {
    const pose2d = mirrorMode ? pose2dRaw : mirrorPoseLandmarks(pose2dRaw, false);
    const pose3d = mirrorMode ? pose3dRaw : mirrorPoseLandmarks(pose3dRaw, true);

    const hipsVisible = (pose2d[23]?.visibility ?? 0) > 0.65 && (pose2d[24]?.visibility ?? 0) > 0.65;
    const legsVisible = hipsVisible && (pose2d[25]?.visibility ?? 0) > 0.5 && (pose2d[26]?.visibility ?? 0) > 0.5;

    const poseRig = Kalidokit.Pose.solve(pose3d, pose2d, {
      runtime: 'mediapipe',
      video: videoEl,
      enableLegs: syncLegs && legsVisible
    });

    if (poseRig) {
      // Fijar cadera si no es visible en cámara (p. ej. usuario sentado)
      if (hipsVisible) {
        rigRotation(VRMHumanBoneName.Hips, poseRig.Hips.rotation, 0.7, delta);
        const hipCenterX = ((pose2d[23].x + pose2d[24].x) * 0.5 - 0.5) * 0.8;
        rigPosition(
          VRMHumanBoneName.Hips,
          { x: mirrorMode ? -hipCenterX : hipCenterX, y: baseHipsY, z: 0 },
          1,
          delta
        );
      } else {
        rigRotation(VRMHumanBoneName.Hips, { x: 0, y: 0, z: 0 }, 1, delta);
        rigPosition(VRMHumanBoneName.Hips, { x: 0, y: baseHipsY, z: 0 }, 1, delta);
      }

      rigRotation(VRMHumanBoneName.Spine, poseRig.Spine, 0.55, delta);
      rigRotation(VRMHumanBoneName.Chest, poseRig.Spine, 0.45, delta);

      // Actualizar matriz del torso antes de resolver los brazos en espacio mundo
      vrm.scene.updateMatrixWorld(true);

      // Brazos y muñecas en 3D exacto
      solveArmAndWrist3D(
        pose3dRaw, pose2dRaw,
        'Left', mirrorMode ? 'Right' : 'Left',
        leftHandBasis, delta
      );
      solveArmAndWrist3D(
        pose3dRaw, pose2dRaw,
        'Right', mirrorMode ? 'Left' : 'Right',
        rightHandBasis, delta
      );

      // Piernas
      if (syncLegs && legsVisible) {
        rigRotation(VRMHumanBoneName.LeftUpperLeg, poseRig.LeftUpperLeg, 1, delta);
        rigRotation(VRMHumanBoneName.LeftLowerLeg, poseRig.LeftLowerLeg, 1, delta);
        rigRotation(VRMHumanBoneName.RightUpperLeg, poseRig.RightUpperLeg, 1, delta);
        rigRotation(VRMHumanBoneName.RightLowerLeg, poseRig.RightLowerLeg, 1, delta);
      } else {
        const zero = { x: 0, y: 0, z: 0 };
        rigRotation(VRMHumanBoneName.LeftUpperLeg, zero, 1, delta);
        rigRotation(VRMHumanBoneName.LeftLowerLeg, zero, 1, delta);
        rigRotation(VRMHumanBoneName.RightUpperLeg, zero, 1, delta);
        rigRotation(VRMHumanBoneName.RightLowerLeg, zero, 1, delta);
      }
    }
  }

  // ── 4. Dedos 3D exactos ──
  if (syncHands) {
    if (rightHandBasis) solveFingers3D(rightHandBasis, 'Right', delta);
    if (leftHandBasis) solveFingers3D(leftHandBasis, 'Left', delta);
  }
}

// ─── Facial Expressions & LookAt ──────────────────────────────────────────────
function setExpressionSafe(name, value) {
  if (!vrm?.expressionManager) return false;
  if (!vrm.expressionManager.getExpression(name)) return false;
  vrm.expressionManager.setValue(name, THREE.MathUtils.clamp(value, 0, 1));
  return true;
}

function applyFacialExpressions(faceRig, delta) {
  if (!vrm?.expressionManager) return;

  // Parpadeo estabilizado (soporta guiños independientes)
  const stabilizedEye = Kalidokit.Face.stabilizeBlink(faceRig.eye, faceRig.head.y, {
    enableWink: true,
    maxRot: 0.5
  });

  const eyeOpenL = mirrorMode ? stabilizedEye.l : stabilizedEye.r;
  const eyeOpenR = mirrorMode ? stabilizedEye.r : stabilizedEye.l;

  const blinkL = smoothVal('blinkL', 1 - eyeOpenL, delta, 24);
  const blinkR = smoothVal('blinkR', 1 - eyeOpenR, delta, 24);

  const hasSplitBlink = setExpressionSafe(VRMExpressionPresetName.BlinkLeft, blinkL);
  setExpressionSafe(VRMExpressionPresetName.BlinkRight, blinkR);
  if (!hasSplitBlink) {
    setExpressionSafe(VRMExpressionPresetName.Blink, (blinkL + blinkR) * 0.5);
  }

  // Vocales de boca (A, E, I, O, U)
  const shape = faceRig.mouth?.shape || {};
  setExpressionSafe(VRMExpressionPresetName.Aa, smoothVal('mouthA', shape.A || 0, delta, 26));
  setExpressionSafe(VRMExpressionPresetName.Ee, smoothVal('mouthE', shape.E || 0, delta, 26));
  setExpressionSafe(VRMExpressionPresetName.Ih, smoothVal('mouthI', shape.I || 0, delta, 26));
  setExpressionSafe(VRMExpressionPresetName.Oh, smoothVal('mouthO', shape.O || 0, delta, 26));
  setExpressionSafe(VRMExpressionPresetName.Ou, smoothVal('mouthU', shape.U || 0, delta, 26));

  // Sonrisa y sorpresa
  const mouthX = faceRig.mouth?.x ?? 0;
  const mouthY = faceRig.mouth?.y ?? 0;
  const smileRaw = mouthX > 0.25 && mouthY < 0.4
    ? THREE.MathUtils.clamp((mouthX - 0.25) / 0.5, 0, 1) * 0.75
    : 0;
  setExpressionSafe(VRMExpressionPresetName.Happy, smoothVal('happy', smileRaw, delta, 12));

  const brow = faceRig.brow ?? 0;
  const surprisedRaw = brow > 0.68
    ? THREE.MathUtils.clamp((brow - 0.68) / 0.32, 0, 1) * 0.65
    : 0;
  setExpressionSafe(VRMExpressionPresetName.Surprised, smoothVal('surprised', surprisedRaw, delta, 14));

  // Mirada (ojos / iris) usando API oficial VRMLookAt de @pixiv/three-vrm v3
  if (syncEyes && vrm.lookAt && faceRig.pupil) {
    vrm.lookAt.target = null;
    vrm.lookAt.autoUpdate = true;
    const px = (mirrorMode ? faceRig.pupil.x : -faceRig.pupil.x) * 14 * eyeScale;
    const py = -faceRig.pupil.y * 10 * eyeScale;
    vrm.lookAt.yaw = smoothVal('lookYaw', THREE.MathUtils.clamp(px, -25, 25), delta, 18);
    vrm.lookAt.pitch = smoothVal('lookPitch', THREE.MathUtils.clamp(py, -15, 15), delta, 18);
  }
}

// ─── Camera FPS counter ───────────────────────────────────────────────────────
function countCamFps() {
  camFpsCounter++;
  const now = performance.now();
  if (now - camFpsTimer >= 1000) {
    document.getElementById('cam-fps').textContent = camFpsCounter;
    camFpsCounter = 0;
    camFpsTimer = now;
  }
}

// ─── UI Events ────────────────────────────────────────────────────────────────
document.getElementById('btn-load-vrm').addEventListener('click', () => {
  document.getElementById('vrm-input').click();
});

document.getElementById('btn-demo-vrm').addEventListener('click', () => {
  loadVRM('./models/avatar-chino.vrm', 'avatar-chino.vrm (demo)');
});

document.getElementById('vrm-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  await loadVRM(url, file.name);
});

// Drag & drop
const dropZone = document.getElementById('drop-zone');
dropZone.addEventListener('click', () => document.getElementById('vrm-input').click());
dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('drag-over'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
dropZone.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file?.name.toLowerCase().endsWith('.vrm')) {
    const url = URL.createObjectURL(file);
    await loadVRM(url, file.name);
  }
});

document.getElementById('btn-camera').addEventListener('click', initMediaPipe);

document.getElementById('btn-stop').addEventListener('click', () => {
  if (camUtils) {
    try { camUtils.stop(); } catch {}
    camUtils = null;
  }
  if (holistic) {
    try { holistic.close(); } catch {}
    holistic = null;
  }
  isProcessingFrame = false;
  holisticResults = null;
  if (videoEl && videoEl.srcObject) {
    videoEl.srcObject.getTracks().forEach(t => t.stop());
    videoEl.srcObject = null;
  }
  if (overlayCtx) overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

  setBadge('Detenido', 'idle');
  log('Captura detenida', 'info');
  document.getElementById('btn-camera').disabled = !vrm;
  document.getElementById('btn-stop').disabled = true;
  document.getElementById('pose-status').textContent = 'No';
  document.getElementById('hands-status').textContent = '0 / 2';
  document.getElementById('face-status').textContent = 'No';
  document.getElementById('cam-fps').textContent = '—';
  applyRestPose();
});

// Sliders & toggles
document.getElementById('smooth').addEventListener('input', function () {
  smoothFactor = parseFloat(this.value);
  document.getElementById('smooth-val').textContent = smoothFactor.toFixed(2);
});
document.getElementById('eye-scale').addEventListener('input', function () {
  eyeScale = parseFloat(this.value);
  document.getElementById('eye-val').textContent = eyeScale.toFixed(1);
});
document.getElementById('model-complexity').addEventListener('change', function () {
  modelComplexity = parseInt(this.value, 10);
  if (holistic) {
    holistic.setOptions({ modelComplexity });
    log(`Calidad tracking cambiada a ${modelComplexity === 0 ? 'Rápida (0)' : 'Precisa (1)'}`, 'info');
  }
});
document.getElementById('mirror-mode').addEventListener('change', function () {
  mirrorMode = this.checked;
  applyMirrorPreview();
});
document.getElementById('show-skeleton').addEventListener('change', function () { showSkeleton = this.checked; });
document.getElementById('sync-legs').addEventListener('change', function () { syncLegs = this.checked; });
document.getElementById('sync-expressions').addEventListener('change', function () { syncExpressions = this.checked; });
document.getElementById('sync-hands').addEventListener('change', function () { syncHands = this.checked; });
document.getElementById('sync-eyes').addEventListener('change', function () { syncEyes = this.checked; });

// ─── Init ─────────────────────────────────────────────────────────────────────
initThree();
animate();
loadVRM('./models/avatar-chino.vrm', 'avatar-chino.vrm (demo)');
