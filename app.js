/**
 * VRM Motion Capture - app.js
 * Integra: Three.js + @pixiv/three-vrm + MediaPipe (Holistic / Tasks)
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VRMLoaderPlugin, VRMUtils, VRMExpressionPresetName, VRMHumanBoneName } from '@pixiv/three-vrm';

// ─── State ────────────────────────────────────────────────────────────────────
let vrm = null;
let camera3D, scene, renderer, controls;
let videoEl, overlayCanvas, overlayCtx;
let holisticResults = null;
let smoothFactor = 0.5;
let eyeScale = 1.0;
let syncExpressions = true, syncHands = true, syncEyes = true, showSkeleton = true;
let isRunning = false;
let lastCamFps = 0, camFpsCounter = 0, camFpsTimer = 0;
let lastRenderFps = 0, renderFpsCounter = 0, renderFpsTimer = 0;
let mediaPipeReady = false;

// Quaternion suavizados
const boneSmooth = {};

// ─── Log helper ───────────────────────────────────────────────────────────────
const logEl = document.getElementById('log');
function log(msg, type = 'info') {
  const div = document.createElement('div');
  div.className = `log-${type}`;
  div.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logEl.prepend(div);
  if (logEl.children.length > 50) logEl.lastChild.remove();
}

// ─── Three.js Setup ───────────────────────────────────────────────────────────
function initThree() {
  const canvas = document.getElementById('three-canvas');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setClearColor(0x0d0d1a, 1);
  renderer.shadowMap.enabled = true;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d0d1a);
  scene.fog = new THREE.Fog(0x0d0d1a, 8, 20);

  // Grid floor
  const grid = new THREE.GridHelper(10, 20, 0x2d2d5e, 0x1a1a3e);
  scene.add(grid);

  // Lighting
  const ambLight = new THREE.AmbientLight(0xffffff, 0.6);
  scene.add(ambLight);
  const dirLight = new THREE.DirectionalLight(0xa78bfa, 1.2);
  dirLight.position.set(2, 4, 3);
  dirLight.castShadow = true;
  scene.add(dirLight);
  const fillLight = new THREE.DirectionalLight(0x60a5fa, 0.5);
  fillLight.position.set(-3, 2, -2);
  scene.add(fillLight);

  // Camera
  camera3D = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera3D.position.set(0, 1.4, 2.8);
  camera3D.lookAt(0, 1.0, 0);

  // Controls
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
  setBadge('Cargando…', 'loading');

  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  try {
    const gltf = await loader.loadAsync(url, (progress) => {
      if (progress.total > 0) {
        const pct = Math.round(progress.loaded / progress.total * 100);
        document.getElementById('vrm-status').textContent = `Cargando ${pct}%`;
      }
    });

    if (vrm) {
      scene.remove(vrm.scene);
      VRMUtils.deepDispose(vrm.scene);
    }

    vrm = gltf.userData.vrm;
    VRMUtils.rotateVRM0(vrm);    // Fix VRM0 rotation if needed

    scene.add(vrm.scene);

    // Center + floor the model
    const box = new THREE.Box3().setFromObject(vrm.scene);
    const height = box.max.y - box.min.y;
    vrm.scene.position.y = -box.min.y;

    // Aim camera at torso
    controls.target.set(0, height * 0.55, 0);
    camera3D.position.set(0, height * 0.55, height * 1.3 + 1);
    controls.update();

    document.getElementById('vrm-status').textContent = 'Cargado ✓';
    document.getElementById('btn-camera').disabled = false;
    document.getElementById('model-name').textContent = name || 'Modelo VRM';
    setBadge('Modelo listo', 'active');
    log(`VRM cargado: ${name}`, 'ok');
  } catch (err) {
    log(`Error al cargar VRM: ${err.message}`, 'err');
    setBadge('Error', 'idle');
  }
}

// ─── UI helpers ───────────────────────────────────────────────────────────────
function setBadge(text, type) {
  const b = document.getElementById('status-badge');
  b.textContent = text;
  b.className = `status-badge status-${type}`;
}

// ─── MediaPipe Holistic ───────────────────────────────────────────────────────
let holistic = null;

async function initMediaPipe() {
  log('Cargando MediaPipe Holistic…', 'info');
  setBadge('Cargando MediaPipe…', 'loading');

  // Lazy-load MediaPipe from CDN
  await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/holistic@0.5.1675471629/holistic.js');
  await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils@0.3.1675466862/camera_utils.js');
  await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/drawing_utils@0.3.1675466124/drawing_utils.js');

  holistic = new window.Holistic({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/holistic@0.5.1675471629/${file}`
  });

  holistic.setOptions({
    modelComplexity: 1,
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

  const camUtils = new window.Camera(videoEl, {
    onFrame: async () => {
      await holistic.send({ image: videoEl });
      countCamFps();
    },
    width: 320,
    height: 240
  });

  await camUtils.start();
  mediaPipeReady = true;
  log('MediaPipe Holistic activo', 'ok');
  setBadge('Captura activa', 'active');
  document.getElementById('btn-stop').disabled = false;
  document.getElementById('btn-camera').disabled = true;
  isRunning = true;
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
    const s = document.createElement('script');
    s.src = src;
    s.crossOrigin = 'anonymous';
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

// ─── MediaPipe Results ────────────────────────────────────────────────────────
function onResults(results) {
  holisticResults = results;

  // Draw skeleton on overlay
  overlayCanvas.width = videoEl.videoWidth;
  overlayCanvas.height = videoEl.videoHeight;
  overlayCtx.save();
  overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

  if (showSkeleton && window.drawConnectors && window.drawLandmarks) {
    if (results.poseLandmarks) {
      window.drawConnectors(overlayCtx, results.poseLandmarks, window.POSE_CONNECTIONS, { color: '#7c3aed', lineWidth: 2 });
      window.drawLandmarks(overlayCtx, results.poseLandmarks, { color: '#a78bfa', lineWidth: 1, radius: 2 });
      document.getElementById('pose-status').textContent = 'Sí ✓';
    } else {
      document.getElementById('pose-status').textContent = 'No';
    }

    if (results.leftHandLandmarks) {
      window.drawConnectors(overlayCtx, results.leftHandLandmarks, window.HAND_CONNECTIONS, { color: '#059669', lineWidth: 2 });
    }
    if (results.rightHandLandmarks) {
      window.drawConnectors(overlayCtx, results.rightHandLandmarks, window.HAND_CONNECTIONS, { color: '#0891b2', lineWidth: 2 });
    }

    const handsDetected = (results.leftHandLandmarks ? 1 : 0) + (results.rightHandLandmarks ? 1 : 0);
    document.getElementById('hands-status').textContent = `${handsDetected} / 2`;

    if (results.faceLandmarks) {
      document.getElementById('face-status').textContent = 'Sí ✓';
    } else {
      document.getElementById('face-status').textContent = 'No';
    }
  }

  overlayCtx.restore();
}

// ─── Bone Mapping (MediaPipe → VRM) ──────────────────────────────────────────

const POSE_LANDMARK = {
  NOSE: 0,
  LEFT_SHOULDER: 11, RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13, RIGHT_ELBOW: 14,
  LEFT_WRIST: 15, RIGHT_WRIST: 16,
  LEFT_HIP: 23, RIGHT_HIP: 24,
  LEFT_KNEE: 25, RIGHT_KNEE: 26,
  LEFT_ANKLE: 27, RIGHT_ANKLE: 28,
};

function vec3(lm) {
  return new THREE.Vector3(lm.x, lm.y, lm.z);
}

/** Calcula ángulo entre dos vectores en un plano */
function angleBetween(a, b) {
  return Math.acos(Math.max(-1, Math.min(1, a.dot(b) / (a.length() * b.length()))));
}

/** Suaviza quaternion hacia target */
function smoothQuat(boneName, target) {
  if (!boneSmooth[boneName]) {
    boneSmooth[boneName] = target.clone();
  }
  boneSmooth[boneName].slerp(target, 1 - smoothFactor);
  return boneSmooth[boneName];
}

function lerp(a, b, t) { return a + (b - a) * t; }
function smoothVal(key, target) {
  if (boneSmooth[key] === undefined) boneSmooth[key] = target;
  boneSmooth[key] = lerp(boneSmooth[key], target, 1 - smoothFactor);
  return boneSmooth[key];
}

/** Applica rotacion a hueso VRM si existe */
function setBoneRotation(boneName, quaternion) {
  if (!vrm) return;
  const node = vrm.humanoid.getNormalizedBoneNode(boneName);
  if (node) {
    const q = smoothQuat(boneName, quaternion);
    node.quaternion.copy(q);
  }
}

// ─── Main Animation Loop ──────────────────────────────────────────────────────
let clock = new THREE.Clock();
let prevTime = performance.now();

function animate() {
  requestAnimationFrame(animate);

  const delta = clock.getDelta();
  controls.update();

  if (vrm && holisticResults) {
    updateVRMFromResults(holisticResults);
  }

  if (vrm) vrm.update(delta);
  renderer.render(scene, camera3D);

  // Render FPS
  renderFpsCounter++;
  const now = performance.now();
  if (now - renderFpsTimer >= 1000) {
    lastRenderFps = renderFpsCounter;
    renderFpsCounter = 0;
    renderFpsTimer = now;
    document.getElementById('render-fps').textContent = lastRenderFps;
  }
}

// ─── VRM Pose Update ─────────────────────────────────────────────────────────
function updateVRMFromResults(results) {
  const pose = results.poseLandmarks;
  const face = results.faceLandmarks;
  const leftHand = results.leftHandLandmarks;
  const rightHand = results.rightHandLandmarks;

  if (pose) {
    applyPose(pose);
  } else {
    // Reset to T-pose
    resetPose();
  }

  if (syncExpressions && face) {
    applyFacialExpressions(face, pose);
  }

  if (syncHands && leftHand) applyHandPose(leftHand, 'left');
  if (syncHands && rightHand) applyHandPose(rightHand, 'right');
}

function resetPose() {
  const bones = [
    VRMHumanBoneName.LeftUpperArm, VRMHumanBoneName.RightUpperArm,
    VRMHumanBoneName.LeftLowerArm, VRMHumanBoneName.RightLowerArm,
    VRMHumanBoneName.Neck, VRMHumanBoneName.Spine,
  ];
  const identity = new THREE.Quaternion();
  bones.forEach(b => setBoneRotation(b, identity));
}

/** Aplica pose de cuerpo completo */
function applyPose(lm) {
  const P = POSE_LANDMARK;

  // ── Hombros y spine ──
  const lShoulder = vec3(lm[P.LEFT_SHOULDER]);
  const rShoulder = vec3(lm[P.RIGHT_SHOULDER]);
  const lHip = vec3(lm[P.LEFT_HIP]);
  const rHip = vec3(lm[P.RIGHT_HIP]);

  const shoulderCenter = lShoulder.clone().add(rShoulder).multiplyScalar(0.5);
  const hipCenter = lHip.clone().add(rHip).multiplyScalar(0.5);
  const spineDir = hipCenter.clone().sub(shoulderCenter).normalize();

  // Spine roll (inclinación lateral)
  const shoulderDiff = rShoulder.clone().sub(lShoulder);
  const spineRoll = -Math.atan2(shoulderDiff.y, shoulderDiff.x) * 0.4;

  // Spine forward tilt (inclinación hacia delante)
  const spinePitch = -spineDir.z * 0.3;

  const spineQ = new THREE.Quaternion()
    .setFromEuler(new THREE.Euler(spinePitch, 0, spineRoll, 'XYZ'));
  setBoneRotation(VRMHumanBoneName.Spine, spineQ);

  // ── Cuello / Cabeza ──
  applyNeckFromPose(lm);

  // ── Brazo izquierdo ──
  applyArm(lm, 'left',
    P.LEFT_SHOULDER, P.LEFT_ELBOW, P.LEFT_WRIST,
    VRMHumanBoneName.LeftUpperArm, VRMHumanBoneName.LeftLowerArm
  );

  // ── Brazo derecho ──
  applyArm(lm, 'right',
    P.RIGHT_SHOULDER, P.RIGHT_ELBOW, P.RIGHT_WRIST,
    VRMHumanBoneName.RightUpperArm, VRMHumanBoneName.RightLowerArm
  );

  // ── Piernas ──
  applyLeg(lm, 'left', P.LEFT_HIP, P.LEFT_KNEE, P.LEFT_ANKLE,
    VRMHumanBoneName.LeftUpperLeg, VRMHumanBoneName.LeftLowerLeg
  );
  applyLeg(lm, 'right', P.RIGHT_HIP, P.RIGHT_KNEE, P.RIGHT_ANKLE,
    VRMHumanBoneName.RightUpperLeg, VRMHumanBoneName.RightLowerLeg
  );
}

function applyNeckFromPose(lm) {
  const P = POSE_LANDMARK;
  const nose = vec3(lm[P.NOSE]);
  const lShoulder = vec3(lm[P.LEFT_SHOULDER]);
  const rShoulder = vec3(lm[P.RIGHT_SHOULDER]);
  const shoulderCenter = lShoulder.clone().add(rShoulder).multiplyScalar(0.5);

  const neckDir = nose.clone().sub(shoulderCenter);
  const neckYaw = -Math.atan2(neckDir.x, 0.5) * 1.5;
  const neckPitch = -Math.atan2(neckDir.z, Math.abs(neckDir.y)) * 0.5;

  const neckQ = new THREE.Quaternion()
    .setFromEuler(new THREE.Euler(neckPitch, neckYaw, 0));
  setBoneRotation(VRMHumanBoneName.Neck, neckQ);
}

function applyArm(lm, side, shoulderIdx, elbowIdx, wristIdx, upperBone, lowerBone) {
  const shoulder = vec3(lm[shoulderIdx]);
  const elbow = vec3(lm[elbowIdx]);
  const wrist = vec3(lm[wristIdx]);

  const upperDir = elbow.clone().sub(shoulder).normalize();
  const lowerDir = wrist.clone().sub(elbow).normalize();

  // Upper arm
  const sign = side === 'left' ? 1 : -1;
  const pitch = -Math.atan2(-upperDir.y, Math.abs(upperDir.x)) * 0.9;
  const roll = -Math.atan2(upperDir.x * sign, 0.3) * 0.6;
  const yaw = upperDir.z * 0.5 * sign;

  const upperQ = new THREE.Quaternion()
    .setFromEuler(new THREE.Euler(pitch, yaw, roll, 'XYZ'));
  setBoneRotation(upperBone, upperQ);

  // Lower arm (elbow bend)
  const angle = angleBetween(
    elbow.clone().sub(shoulder).normalize(),
    wrist.clone().sub(elbow).normalize()
  );
  const bendAngle = Math.PI - angle;
  const lowerQ = new THREE.Quaternion()
    .setFromEuler(new THREE.Euler(0, 0, Math.max(0, bendAngle * 0.9) * sign, 'XYZ'));
  setBoneRotation(lowerBone, lowerQ);
}

function applyLeg(lm, side, hipIdx, kneeIdx, ankleIdx, upperBone, lowerBone) {
  const hip = vec3(lm[hipIdx]);
  const knee = vec3(lm[kneeIdx]);
  const ankle = vec3(lm[ankleIdx]);

  const sign = side === 'left' ? 1 : -1;

  // Upper leg
  const upperDir = knee.clone().sub(hip).normalize();
  const pitch = Math.atan2(upperDir.y, 0.4) * -0.5;
  const roll = upperDir.x * 0.4 * sign;

  const upperQ = new THREE.Quaternion()
    .setFromEuler(new THREE.Euler(pitch, 0, roll, 'XYZ'));
  setBoneRotation(upperBone, upperQ);

  // Lower leg (knee bend)
  const angle = angleBetween(
    knee.clone().sub(hip).normalize(),
    ankle.clone().sub(knee).normalize()
  );
  const bendAngle = Math.PI - angle;
  const lowerQ = new THREE.Quaternion()
    .setFromEuler(new THREE.Euler(Math.max(0, bendAngle * 0.8), 0, 0));
  setBoneRotation(lowerBone, lowerQ);
}

// ─── Facial Expressions ───────────────────────────────────────────────────────
const EAR_INDICES = {
  left: { top: 159, bottom: 145, left: 33, right: 133 },
  right: { top: 386, bottom: 374, left: 362, right: 263 }
};

function eyeAspectRatio(lm, eye) {
  const { top, bottom, left, right } = EAR_INDICES[eye];
  const v = dist(lm[top], lm[bottom]);
  const h = dist(lm[left], lm[right]);
  return h > 0 ? v / h : 1;
}

function dist(a, b) {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2);
}

function applyFacialExpressions(faceLm, poseLm) {
  if (!vrm?.expressionManager) return;

  // ── Ojos abiertos/cerrados ──
  const earL = eyeAspectRatio(faceLm, 'left');
  const earR = eyeAspectRatio(faceLm, 'right');
  const earAvg = (earL + earR) / 2;
  // EAR < 0.2 → ojos cerrados, > 0.3 → abiertos
  const blinkVal = smoothVal('blink', earAvg < 0.22 ? 1 : 0);
  vrm.expressionManager.setValue(VRMExpressionPresetName.BlinkLeft, blinkVal);
  vrm.expressionManager.setValue(VRMExpressionPresetName.BlinkRight, blinkVal);

  // ── Boca abierta ──
  const mouthTop = faceLm[13];
  const mouthBottom = faceLm[14];
  const mouthLeft = faceLm[61];
  const mouthRight = faceLm[291];
  const mouthOpenV = dist(mouthTop, mouthBottom);
  const mouthW = dist(mouthLeft, mouthRight);
  const mouthOpenRatio = mouthW > 0 ? mouthOpenV / mouthW : 0;
  const mouthOpenVal = smoothVal('mouthOpen', Math.min(1, mouthOpenRatio * 3));
  vrm.expressionManager.setValue(VRMExpressionPresetName.Aa, mouthOpenVal);

  // ── Sonrisa ──
  // Comisuras de la boca vs centro
  const smileL = faceLm[61], smileR = faceLm[291];
  const mouthCenter = faceLm[0];
  const smileVal = smoothVal('smile', Math.min(1, Math.max(0,
    (smileL.y - mouthCenter.y + smileR.y - mouthCenter.y) * -15 + 0.3
  )));
  vrm.expressionManager.setValue(VRMExpressionPresetName.Happy, smileVal * 0.6);

  // ── Mirada (ojos) ──
  if (syncEyes && vrm.lookAt) {
    // Iris izquierdo vs derecho
    const lIris = faceLm[468], rIris = faceLm[473];
    if (lIris && rIris) {
      const irisX = ((lIris.x + rIris.x) / 2 - 0.5) * -eyeScale * 25;
      const irisY = ((lIris.y + rIris.y) / 2 - 0.5) * eyeScale * -15;
      vrm.lookAt.target = null; // manual control
      const euler = vrm.lookAt.applier?.humanoidApplier
        ? null
        : new THREE.Euler(
          smoothVal('lookY', THREE.MathUtils.degToRad(irisY)),
          smoothVal('lookX', THREE.MathUtils.degToRad(irisX)),
          0
        );
      if (vrm.lookAt.euler !== undefined && euler) vrm.lookAt.euler.copy(euler);
    }
  }

  vrm.expressionManager.update();
}

// ─── Hand Pose ────────────────────────────────────────────────────────────────
const FINGER_TIPS = [4, 8, 12, 16, 20];
const FINGER_MCP  = [2, 5, 9, 13, 17];
const FINGER_BONES_LEFT = [
  VRMHumanBoneName.LeftThumbProximal,
  VRMHumanBoneName.LeftIndexProximal,
  VRMHumanBoneName.LeftMiddleProximal,
  VRMHumanBoneName.LeftRingProximal,
  VRMHumanBoneName.LeftLittleProximal,
];
const FINGER_BONES_RIGHT = [
  VRMHumanBoneName.RightThumbProximal,
  VRMHumanBoneName.RightIndexProximal,
  VRMHumanBoneName.RightMiddleProximal,
  VRMHumanBoneName.RightRingProximal,
  VRMHumanBoneName.RightLittleProximal,
];

function applyHandPose(handLm, side) {
  const bones = side === 'left' ? FINGER_BONES_LEFT : FINGER_BONES_RIGHT;
  const wrist = handLm[0];
  const sign = side === 'left' ? -1 : 1;

  FINGER_TIPS.forEach((tipIdx, fi) => {
    const tip = handLm[tipIdx];
    const mcp = handLm[FINGER_MCP[fi]];
    // Medir curvatura del dedo (distancia punta vs mcp respecto muñeca)
    const mcpDist = dist(wrist, mcp);
    const tipDist = dist(wrist, tip);
    const curvature = mcpDist > 0 ? Math.max(0, 1 - tipDist / mcpDist) : 0;
    const bendAngle = curvature * Math.PI * 0.9;

    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0, 0, bendAngle * sign)
    );
    setBoneRotation(bones[fi], q);
  });
}

// ─── Camera FPS counter ───────────────────────────────────────────────────────
function countCamFps() {
  camFpsCounter++;
  const now = performance.now();
  if (now - camFpsTimer >= 1000) {
    lastCamFps = camFpsCounter;
    camFpsCounter = 0;
    camFpsTimer = now;
    document.getElementById('cam-fps').textContent = lastCamFps;
  }
}

// ─── UI Events ────────────────────────────────────────────────────────────────
document.getElementById('btn-load-vrm').addEventListener('click', () => {
  document.getElementById('vrm-input').click();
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
  if (file?.name.endsWith('.vrm')) {
    const url = URL.createObjectURL(file);
    await loadVRM(url, file.name);
  }
});

document.getElementById('btn-camera').addEventListener('click', initMediaPipe);

document.getElementById('btn-stop').addEventListener('click', () => {
  if (holistic) {
    holistic.close();
    holistic = null;
    mediaPipeReady = false;
    isRunning = false;
    setBadge('Detenido', 'idle');
    log('Captura detenida', 'info');
    document.getElementById('btn-camera').disabled = false;
    document.getElementById('btn-stop').disabled = true;
    holisticResults = null;
    if (videoEl && videoEl.srcObject) {
      videoEl.srcObject.getTracks().forEach(t => t.stop());
      videoEl.srcObject = null;
    }
    if (overlayCtx) overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    document.getElementById('pose-status').textContent = 'No';
    document.getElementById('hands-status').textContent = '0 / 2';
    document.getElementById('face-status').textContent = 'No';
    document.getElementById('cam-fps').textContent = '—';
    resetPose();
  }
});

// Sliders & toggles
document.getElementById('smooth').addEventListener('input', function() {
  smoothFactor = parseFloat(this.value);
  document.getElementById('smooth-val').textContent = smoothFactor.toFixed(2);
});
document.getElementById('eye-scale').addEventListener('input', function() {
  eyeScale = parseFloat(this.value);
  document.getElementById('eye-val').textContent = eyeScale.toFixed(1);
});
document.getElementById('show-skeleton').addEventListener('change', function() { showSkeleton = this.checked; });
document.getElementById('sync-expressions').addEventListener('change', function() { syncExpressions = this.checked; });
document.getElementById('sync-hands').addEventListener('change', function() { syncHands = this.checked; });
document.getElementById('sync-eyes').addEventListener('change', function() { syncEyes = this.checked; });

// ─── Init ─────────────────────────────────────────────────────────────────────
initThree();
animate();
log('App lista. Carga un modelo VRM para empezar.', 'ok');
