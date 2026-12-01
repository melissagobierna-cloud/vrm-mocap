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

  // ── 2. Cuerpo (Pose 3D + 2D) ──
  if (pose2dRaw && pose3dRaw) {
    const pose2d = mirrorMode ? pose2dRaw : mirrorPoseLandmarks(pose2dRaw, false);
    const pose3d = mirrorMode ? pose3dRaw : mirrorPoseLandmarks(pose3dRaw, true);

    const poseRig = Kalidokit.Pose.solve(pose3d, pose2d, {
      runtime: 'mediapipe',
      video: videoEl,
      enableLegs: syncLegs
    });

    if (poseRig) {
      // Atenuar cadera si no es visible en cámara (p. ej. usuario sentado)
      const hipsVisible = (pose2d[23]?.visibility ?? 0) > 0.65 && (pose2d[24]?.visibility ?? 0) > 0.65;
      const hipDampener = hipsVisible ? 0.7 : 0.25;

      // Hips & Torso (repartido entre Spine y Chest para mayor naturalidad)
      rigRotation(VRMHumanBoneName.Hips, poseRig.Hips.rotation, hipDampener, delta);

      const hipCenterX = hipsVisible ? ((pose2d[23].x + pose2d[24].x) * 0.5 - 0.5) * 0.8 : 0;
      rigPosition(
        VRMHumanBoneName.Hips,
        {
          x: mirrorMode ? -hipCenterX : hipCenterX,
          y: baseHipsY,
          z: 0
        },
        1,
        delta
      );

      rigRotation(VRMHumanBoneName.Spine, poseRig.Spine, 0.55, delta);
      rigRotation(VRMHumanBoneName.Chest, poseRig.Spine, 0.45, delta);

      // Brazos
      rigRotation(VRMHumanBoneName.LeftUpperArm, poseRig.LeftUpperArm, 1, delta);
      rigRotation(VRMHumanBoneName.LeftLowerArm, poseRig.LeftLowerArm, 1, delta);
      rigRotation(VRMHumanBoneName.RightUpperArm, poseRig.RightUpperArm, 1, delta);
      rigRotation(VRMHumanBoneName.RightLowerArm, poseRig.RightLowerArm, 1, delta);

      // Muñecas desde Pose si no hay mano detallada
      if (!syncHands || !(mirrorMode ? rightHandRaw : leftHandRaw)) {
        rigRotation(VRMHumanBoneName.LeftHand, poseRig.LeftHand, 1, delta);
      }
      if (!syncHands || !(mirrorMode ? leftHandRaw : rightHandRaw)) {
        rigRotation(VRMHumanBoneName.RightHand, poseRig.RightHand, 1, delta);
      }

      // Piernas
      if (syncLegs) {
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

  // ── 3. Manos y Dedos ──
  if (syncHands) {
    if (mirrorMode) {
      // En modo espejo: mano izquierda de MediaPipe -> lado derecho del avatar
      if (leftHandRaw) {
        const handRig = Kalidokit.Hand.solve(leftHandRaw, 'Right');
        applyHandRig(handRig, 'Right', delta);
      }
      if (rightHandRaw) {
        const handRig = Kalidokit.Hand.solve(rightHandRaw, 'Left');
        applyHandRig(handRig, 'Left', delta);
      }
    } else {
      if (leftHandRaw) {
        const handRig = Kalidokit.Hand.solve(mirrorHandLandmarks(leftHandRaw), 'Left');
        applyHandRig(handRig, 'Left', delta);
      }
      if (rightHandRaw) {
        const handRig = Kalidokit.Hand.solve(mirrorHandLandmarks(rightHandRaw), 'Right');
        applyHandRig(handRig, 'Right', delta);
      }
    }
  }
}

// ─── Aplicar Rig de Mano (Kalidokit Hand → VRMHumanBoneName) ──────────────────
const FINGER_NAMES = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'];
const FINGER_SEGMENTS = ['Proximal', 'Intermediate', 'Distal'];

function applyHandRig(handRig, side, delta) {
  if (!handRig) return;
  const wristBone = side === 'Left' ? VRMHumanBoneName.LeftHand : VRMHumanBoneName.RightHand;
  const wristRot = handRig[`${side}Wrist`];
  if (wristRot) {
    rigRotation(wristBone, wristRot, 0.9, delta);
  }

  for (const finger of FINGER_NAMES) {
    for (const seg of FINGER_SEGMENTS) {
      const key = `${side}${finger}${seg}`;
      const boneName = VRMHumanBoneName[key];
      if (boneName && handRig[key]) {
        rigRotation(boneName, handRig[key], 1, delta);
      }
    }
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
