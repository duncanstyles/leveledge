// scene.js
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { formatOffset } from './utils.js';

export const scene = new THREE.Scene(); 
export const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 5000);
export const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });

export let defaultRad = 127; 
export let pivotBaseY = 24.6; 
export let loadedRadius = 127;

// --- EXPORTED SCENE OBJECTS ---
export const masterPivot = new THREE.Group(); 
export const masterBlock = new THREE.Group(); 
export const faceTrackerNode = new THREE.Group(); 
export const physicsTrackingNode = new THREE.Group(); 
export const headJoint = new THREE.Group(); 

export const ghostPivot = new THREE.Group(); 
export const ghostBlock = new THREE.Group(); 
export const ghostHeadJoint = new THREE.Group(); 

export const targetEnvironmentGroup = new THREE.Group();
export let ghostRail = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineDashedMaterial({ color: 0x38bdf8, dashSize: 3, gapSize: 2, transparent: true, opacity: 0.85 })
);
export let floorGrid = new THREE.GridHelper(100, 40, 0x38bdf8, 0x94a3b8);

function createScaledVerticalGrid(heightCm = 75, lengthCm = 200, stepCm = 2.5, centerColor = 0x38bdf8, gridColor = 0x94a3b8) {
    const halfH = heightCm / 2;
    const halfL = lengthCm / 2;
    const cols = Math.round(lengthCm / stepCm);
    const rows = Math.round(heightCm / stepCm);

    const positions = [];
    const colors = [];
    const cCenter = new THREE.Color(centerColor);
    const cGrid = new THREE.Color(gridColor);

    // Vertical lines along the swing path (Z)
    for (let i = 0; i <= cols; i++) {
        const z = -halfL + i * stepCm;
        const col = Math.abs(z) < 0.001 ? cCenter : cGrid; // Highlight z = 0 impact line
        positions.push(0, -halfH, z, 0, halfH, z);
        colors.push(col.r, col.g, col.b, col.r, col.g, col.b);
    }

    // Horizontal height lines (Y)
    for (let j = 0; j <= rows; j++) {
        const y = -halfH + j * stepCm;
        positions.push(0, y, -halfL, 0, y, halfL);
        colors.push(cGrid.r, cGrid.g, cGrid.b, cGrid.r, cGrid.g, cGrid.b);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

    const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.25 });
    const grid = new THREE.LineSegments(geo, mat);
    grid.visible = false;
    return grid;
}

// Create the 75cm high x 200cm long vertical grid (5cm x 5cm squares to match floorGrid)
export let verticalGrid = createScaledVerticalGrid(150, 300, 5);

let _ballShadowTex = null;
function getBallShadowTexture() {
    if (_ballShadowTex) return _ballShadowTex;
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.48)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.20)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    _ballShadowTex = new THREE.CanvasTexture(canvas);
    return _ballShadowTex;
}

function createWireframeBall(colorHex, opacity = 0.65) {
    return new THREE.Mesh(
        new THREE.SphereGeometry(4.6, 14, 10),
        new THREE.MeshBasicMaterial({ color: colorHex, wireframe: true, transparent: true, opacity })
    );
}

function createSolidBall(colorHex) {
    const group = new THREE.Group();
    const ballMesh = new THREE.Mesh(
        new THREE.SphereGeometry(4.6, 28, 20),
        new THREE.MeshPhysicalMaterial({
            color: colorHex,
            roughness: 0.18,
            metalness: 0.04,
            clearcoat: 1.0,
            clearcoatRoughness: 0.12
        })
    );
    const shadowMesh = new THREE.Mesh(
        new THREE.CircleGeometry(5.3, 24),
        new THREE.MeshBasicMaterial({
            map: getBallShadowTexture(),
            transparent: true,
            depthWrite: false
        })
    );
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = -4.52;
    group.add(ballMesh, shadowMesh);
    return group;
}

function createDashedLineMesh(startPos, endPos, colorHex, radius = 0.25, dashSize = 4.5, gapSize = 2.5, opacity = 0.85) {
    const dir = new THREE.Vector3().subVectors(endPos, startPos);
    const totalLen = dir.length();
    if (totalLen < 0.01) dir.set(0, 0, 1);
    else dir.divideScalar(totalLen);

    const step = dashSize + gapSize;
    const count = Math.max(1, Math.floor((totalLen + gapSize) / step));
    const geo = new THREE.CylinderGeometry(radius, radius, dashSize, 6);
    const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity });
    const inst = new THREE.InstancedMesh(geo, mat, count);

    const up = new THREE.Vector3(0, 1, 0);
    const quat = new THREE.Quaternion().setFromUnitVectors(up, dir);
    const scale = new THREE.Vector3(1, 1, 1);
    const pos = new THREE.Vector3();
    const mat4 = new THREE.Matrix4();

    for (let i = 0; i < count; i++) {
        const remain = totalLen - i * step;
        if (remain <= 0.05) {
            scale.set(0, 0, 0);
            pos.copy(startPos);
        } else {
            const segLen = Math.min(dashSize, remain);
            scale.set(1, segLen / dashSize, 1);
            pos.copy(startPos).addScaledVector(dir, i * step + segLen * 0.5);
        }
        mat4.compose(pos, quat, scale);
        inst.setMatrixAt(i, mat4);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    return inst;
}

export let targetArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -20), 40, 0xef4444, 4, 3);
export let virtualBall = createWireframeBall(0xef4444, 0.65);
export const wizardTableGroup = new THREE.Group();
export const tableMesh = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshBasicMaterial({color: 0x94a3b8, transparent: true, opacity: 0.2, side: THREE.DoubleSide}));
export const headingArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, pivotBaseY - defaultRad - 1, 25), 50, 0xef4444, 5, 4);

export let mainMalletMesh = null; 
export let ghostMalletMesh = null; 
export let handleMesh = null;      // NEW
export let ghostHandleMesh = null; // NEW
export let baseStlSize = new THREE.Vector3(1, 1, 1);
export let impactLasers = [];
export let activeTargetBallMesh = null;
export let rollingBallMesh = null;
let activeLaunchLineMesh = null;
export let controls = null;

let ballAnimState = null;
let explosionParticles = [];
let droneCamEnabled = true;
let droneCamActive = false;
let droneSavedCamPos = null;
let droneSavedTarget = null;

export function setDroneCamEnabled(enabled) {
    droneCamEnabled = !!enabled;
    if (!droneCamEnabled) {
        releaseDroneCamera(true);
    }
}

export function releaseDroneCamera(restoreView = false) {
    if (!droneCamActive) return;
    droneCamActive = false;
    if (restoreView && droneSavedCamPos && droneSavedTarget && controls) {
        camera.position.copy(droneSavedCamPos);
        controls.target.copy(droneSavedTarget);
        controls.update();
    }
    droneSavedCamPos = null;
    droneSavedTarget = null;
}

// --- TRAIL SETUP ---
export const MAX_TRAIL_POINTS = 5000; 
export const trailPositions = new Float32Array(MAX_TRAIL_POINTS * 3); 
export const trailColors = new Float32Array(MAX_TRAIL_POINTS * 3); 
export let rawTracePoints = []; 

export let hemiLight;

export const trailGeometry = new THREE.BufferGeometry(); 
trailPositions.fill(0); 
trailColors.fill(0);
trailGeometry.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3)); 
trailGeometry.setAttribute('color', new THREE.BufferAttribute(trailColors, 3));
trailGeometry.setDrawRange(0, 0); 

// ==========================================
// VISUALIZER GEOMETRIES (WOBBLE & TWIST)
// ==========================================
export let malletHalfWidth = 3.0;
export function setMalletHalfWidth(val) { malletHalfWidth = val; }

export let malletHalfLength = 13.8;
export let activeOffsetZ = 10.0;

export function setActiveOffsetZ(val) {
    activeOffsetZ = val;
}

export let malletHalfHeight = 3.0; 
export let twistMagnifier = 4.0; 

export function setMalletDimensions(len, wid) {
    malletHalfLength = len / 2.0;
    malletHalfHeight = wid / 2.0;
}

export function setTwistMagnifier(val) { 
    twistMagnifier = val; 
}

// 1. Wobble Ribbon (Flat Width)
export const ribbonGeometry = new THREE.BufferGeometry(); 
export const ribbonPositions = new Float32Array(MAX_TRAIL_POINTS * 6 * 3); 
export const ribbonColors = new Float32Array(MAX_TRAIL_POINTS * 6 * 3); 
ribbonPositions.fill(0); ribbonColors.fill(0);
ribbonGeometry.setAttribute('position', new THREE.BufferAttribute(ribbonPositions, 3));
ribbonGeometry.setAttribute('color', new THREE.BufferAttribute(ribbonColors, 3));
ribbonGeometry.setDrawRange(0, 0);

export const ribbonMesh = new THREE.Mesh(
    ribbonGeometry, 
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.5 })
);
ribbonMesh.frustumCulled = false;

// 2. Twist Indicator (Center-Face Flaring Ribbon)
export const twistRibbonGeometry = new THREE.BufferGeometry(); 
export const twistRibbonPositions = new Float32Array(MAX_TRAIL_POINTS * 6 * 3); 
export const twistRibbonColors = new Float32Array(MAX_TRAIL_POINTS * 6 * 3); 
twistRibbonPositions.fill(0); twistRibbonColors.fill(0);
twistRibbonGeometry.setAttribute('position', new THREE.BufferAttribute(twistRibbonPositions, 3));
twistRibbonGeometry.setAttribute('color', new THREE.BufferAttribute(twistRibbonColors, 3));
twistRibbonGeometry.setDrawRange(0, 0);

export const twistRibbonMesh = new THREE.Mesh(
    twistRibbonGeometry, 
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
);
twistRibbonMesh.frustumCulled = false;

// Alias export to prevent your main.js from crashing if it still imports "combMesh"
export const combMesh = twistRibbonMesh;

// Helpers to push vertices into the geometry buffers
function addRibbonVertex(idx, pos, col) {
    ribbonPositions[idx * 3] = pos.x; ribbonPositions[idx * 3 + 1] = pos.y; ribbonPositions[idx * 3 + 2] = pos.z;
    ribbonColors[idx * 3] = col.r; ribbonColors[idx * 3 + 1] = col.g; ribbonColors[idx * 3 + 2] = col.b;
}

function addTwistVertex(idx, pos, r, g, b) {
    twistRibbonPositions[idx * 3] = pos.x; twistRibbonPositions[idx * 3 + 1] = pos.y; twistRibbonPositions[idx * 3 + 2] = pos.z;
    twistRibbonColors[idx * 3] = r; twistRibbonColors[idx * 3 + 1] = g; twistRibbonColors[idx * 3 + 2] = b;
}

// Lightweight zero-allocation line for 25 Hz live capture (backed by preallocated trailPositions/trailColors)
export const liveTrailLine = new THREE.Line(
    trailGeometry,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 })
);
liveTrailLine.frustumCulled = false;
liveTrailLine.visible = false;

// Base Center Line (3D Tube built once for review/replay)
export const trailLine = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 })
);
trailLine.frustumCulled = false;

export function initScene() {
    hemiLight = new THREE.HemisphereLight(0xffffff, 0x444444, 2.2); 
    hemiLight.position.set(0, 50, 0); 
    scene.add(hemiLight);

    camera.position.set(100, pivotBaseY - defaultRad, 0); 
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.domElement.style.position = 'absolute'; 
    renderer.domElement.style.top = '0'; 
    renderer.domElement.style.left = '0'; 
    renderer.domElement.style.zIndex = '1';
    document.body.appendChild(renderer.domElement);
    
    controls = new OrbitControls(camera, renderer.domElement); 
    controls.enableDamping = true; 
    controls.target.set(0, pivotBaseY - defaultRad, 0); 
    controls.update();

    scene.background = new THREE.Color(0xe2e8f0); 

    window.addEventListener('resize', () => {
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(window.innerWidth, window.innerHeight);
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        controls.update();
    });

    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;

    scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.6);
    keyLight.position.set(60, 140, 80);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xbae6fd, 1.2);
    rimLight.position.set(-70, 50, -90);
    scene.add(rimLight);

    virtualBall.visible = false; scene.add(virtualBall);
    ghostRail.visible = false;

    wizardTableGroup.visible = false;
    scene.add(wizardTableGroup);

    tableMesh.rotation.x = -Math.PI / 2;
    tableMesh.position.y = pivotBaseY - defaultRad - 1.5; 
    wizardTableGroup.add(tableMesh);
    wizardTableGroup.add(headingArrow);

    scene.add(masterPivot); masterPivot.add(masterBlock);
    masterBlock.add(faceTrackerNode); physicsTrackingNode.position.set(0, 0, 0); masterBlock.add(physicsTrackingNode);
    masterBlock.add(headJoint);
    
    scene.add(ghostPivot); ghostPivot.add(ghostBlock); ghostBlock.add(ghostHeadJoint);
        
    scene.add(targetEnvironmentGroup);
    targetEnvironmentGroup.add(ghostRail); 

    floorGrid.material.transparent = true; 
    floorGrid.material.opacity = 0.5;
    floorGrid.visible = false; 
    targetEnvironmentGroup.add(floorGrid);

    // Add the new vertical grid
    verticalGrid.material.transparent = true;
    verticalGrid.material.opacity = 0.25; // Slightly more transparent so it doesn't block the mallet
    targetEnvironmentGroup.add(verticalGrid);

    targetArrow.visible = false; 
    targetEnvironmentGroup.add(targetArrow);

    // --- ADD ALL TRACES TO SCENE (Hidden by default via CSS/UI) ---
    scene.add(liveTrailLine);
    scene.add(trailLine); 
    scene.add(ribbonMesh);
    scene.add(twistRibbonMesh);
    
    const loader = new ThreeMFLoader();
    loader.load('./model.3mf', function (object) {
        object.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(object);
        const center = new THREE.Vector3();
        box.getCenter(center);
        box.getSize(baseStlSize);

        object.position.sub(center);
        const customModel = new THREE.Group();
        customModel.add(object);
        customModel.updateMatrixWorld(true);

        const ghostMaterial = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.35 });
        const ghostModel = new THREE.Group();
        object.traverse((child) => {
            if (child.isMesh) {
                child.geometry.computeVertexNormals();
                const edges = new THREE.LineSegments(
                    new THREE.EdgesGeometry(child.geometry, 15),
                    ghostMaterial
                );
                edges.applyMatrix4(child.matrixWorld);
                ghostModel.add(edges);
            }
        });

        customModel.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);
        mainMalletMesh = customModel;
        mainMalletMesh.position.set(0, 0, 0);
        headJoint.add(mainMalletMesh);

        // --- NEW: Add the Solid Handle Stub ---
        // 25cm tall, shifted up so its base sits in the center of the mallet head
        const handleGeo = new THREE.CylinderGeometry(1.2, 1.2, 25, 16);
        handleGeo.translate(0, 12.5, 0);
        const handleMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.6, roughness: 0.3 });
        handleMesh = new THREE.Mesh(handleGeo, handleMat);
        headJoint.add(handleMesh);
        // --------------------------------------

        ghostModel.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);
        ghostMalletMesh = ghostModel;
        ghostMalletMesh.position.set(0, 0, 0);
        ghostMalletMesh.visible = true;
        ghostHeadJoint.add(ghostMalletMesh);

        // --- NEW: Add the Ghost Handle Stub ---
        const ghostHandleMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.35 });
        const ghostHandleEdges = new THREE.EdgesGeometry(handleGeo);
        ghostHandleMesh = new THREE.LineSegments(ghostHandleEdges, ghostHandleMat);
        ghostHeadJoint.add(ghostHandleMesh);
        // --------------------------------------

        window.dispatchEvent(new Event('modelLoaded'));
    });
}

export function drawStrikeLaser(cast) {
    clearImpactLasers();
    if (!cast) return;

    // 1. Anchor the laser directly to the center of the virtual ball
    let startPos = virtualBall.position.clone();
    
    // 2. Shift the start point to the back edge of the ball (radius is 4.6cm)
    // This perfectly represents the exact point of impact between the flat face and the sphere.
    let backEdgeOffset = new THREE.Vector3(0, 0, -4.6);
    if (typeof ghostPivot !== 'undefined' && ghostPivot) {
        backEdgeOffset.applyQuaternion(ghostPivot.quaternion);
    }
    startPos.add(backEdgeOffset);
    
    // 3. Grab the true physical trajectory of the ball
    let launchRads = cast.trueLaunchRads || 0;
    
    let direction = new THREE.Vector3(0, 0, 1);
    direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), launchRads);
    
    if (typeof ghostPivot !== 'undefined' && ghostPivot) {
        direction.applyQuaternion(ghostPivot.quaternion);
    }
    
    // 4. Target distance (for green target line & target ball) vs. actual hit distance (for red ball path line)
    let isMatchActive = !document.getElementById('game-mode-dashboard')?.classList.contains('hidden');
    let targetDistMeters = (cast.targetDistM !== undefined && cast.targetDistM !== null && !isNaN(cast.targetDistM))
        ? cast.targetDistM
        : (isMatchActive
            ? (parseFloat(document.getElementById('matchDistSetup')?.value) || 10.0)
            : (parseFloat(document.getElementById('trainerDistSetup')?.value) || 5.0));
    let targetDistance = (targetDistMeters * 100.0) + 4.6;

    let hitDistMeters = Math.max(0.2, cast.estDist ?? targetDistMeters);
    let actualDistance = (hitDistMeters * 100.0) + 4.6;

    let endPos = startPos.clone().add(direction.clone().multiplyScalar(actualDistance));
    let backPos = startPos.clone().add(direction.clone().multiplyScalar(-0.25)); 

    // 5. Build the Green Dashed Reference Line (target distance if aimed, else impact-heading travel distance)
    let targetDir = new THREE.Vector3(0, 0, 1);
    if (typeof ghostPivot !== 'undefined' && ghostPivot) {
        targetDir.applyQuaternion(ghostPivot.quaternion);
    }
    let refLineDist = cast.isMatchUnlocked ? actualDistance : targetDistance;
    let targetEndPos = startPos.clone().add(targetDir.clone().multiplyScalar(refLineDist));
    let targetBackPos = startPos.clone().add(targetDir.clone().multiplyScalar(-0.25));

    let targetMesh = createDashedLineMesh(targetBackPos, targetEndPos, 0x10b981, 0.25, 4.5, 2.5, 0.8);
    scene.add(targetMesh);
    impactLasers.push(targetMesh);

    // 6. Add Solid Blue Target Ball only when an aim line was locked (Swing Trainer or Tare-Locked/Guided Match)
    if (!cast.isMatchUnlocked) {
        let targetBallMesh = createSolidBall(0x2563eb);
        targetBallMesh.position.copy(targetEndPos);
        scene.add(targetBallMesh);
        impactLasers.push(targetBallMesh);
        activeTargetBallMesh = targetBallMesh;
    }

    if (!cast.isWhiff) {
        // 7. Build the Red Dashed Actual Ball Launch Line
        let laserMesh = createDashedLineMesh(backPos, endPos, 0xef4444, 0.25, 4.5, 2.5, 0.85);
        scene.add(laserMesh);
        impactLasers.push(laserMesh);
        activeLaunchLineMesh = laserMesh;

        // 8. Add Solid Red Striker Ball (at target distance when aimed, or at stopping distance when unlocked)
        let launchRestPos = cast.isMatchUnlocked
            ? endPos.clone()
            : startPos.clone().add(direction.clone().multiplyScalar(targetDistance));
        rollingBallMesh = createSolidBall(0xdc2626);
        rollingBallMesh.userData.targetLinePos = launchRestPos.clone();
        rollingBallMesh.position.copy(launchRestPos);
        scene.add(rollingBallMesh);
    }

    // 9. Amber impact contact dot on the face-to-ball contact point for physical strikes
    if (cast.isStrike) {
        let contactDot = new THREE.Mesh(
            new THREE.SphereGeometry(0.75, 12, 12),
            new THREE.MeshBasicMaterial({ color: 0xf59e0b })
        );
        contactDot.position.copy(startPos);
        scene.add(contactDot);
        impactLasers.push(contactDot);
    }
}

let trailDrawMap = [];
let lastTrailPointCount = 0;
let lastRibbonSampleCount = 0;

function rebuildTraceTube(pts, hideBackswing) {
    let runs = [];
    let currentRun = [];

    for (let i = 0; i < pts.length; i++) {
        let p = pts[i];
        if (hideBackswing && !p.isForward) {
            if (currentRun.length >= 2) runs.push(currentRun);
            currentRun = [];
        } else {
            let q = p.rot || new THREE.Quaternion();
            let vNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
            currentRun.push({
                ptIdx: i,
                facePos: p.pos.clone().addScaledVector(vNormal, malletHalfLength),
                color: p.color
            });
        }
    }
    if (currentRun.length >= 2) runs.push(currentRun);

    let allPositions = [];
    let allColors = [];
    let allIndices = [];
    let vertexOffset = 0;
    const radialSegments = 8;
    const indicesPerStep = radialSegments * 6;

    trailDrawMap = new Array(pts.length + 1).fill(0);

    for (let r = 0; r < runs.length; r++) {
        let run = runs[r];
        let segCurve = new THREE.CatmullRomCurve3(run.map(item => item.facePos), false, 'centripetal', 0.5);
        let segSteps = Math.min(1500, Math.max(2, (run.length - 1) * 3));
        let tube = new THREE.TubeGeometry(segCurve, segSteps, 0.10, radialSegments, false);

        let posArr = tube.attributes.position.array;
        for (let k = 0; k < posArr.length; k++) allPositions.push(posArr[k]);

        for (let s = 0; s <= segSteps; s++) {
            let t = s / segSteps;
            let rawIdx = t * (run.length - 1);
            let i1 = Math.floor(rawIdx);
            let i2 = Math.min(run.length - 1, Math.ceil(rawIdx));
            let f = rawIdx - i1;
            let c1 = run[i1].color;
            let c2 = run[i2].color;
            let cR = c1.r + (c2.r - c1.r) * f;
            let cG = c1.g + (c2.g - c1.g) * f;
            let cB = c1.b + (c2.b - c1.b) * f;

            for (let v = 0; v <= radialSegments; v++) {
                allColors.push(cR, cG, cB);
            }
        }

        const runIndexStart = allIndices.length;
        let idxArr = tube.index.array;
        for (let k = 0; k < idxArr.length; k++) allIndices.push(idxArr[k] + vertexOffset);
        const runIndexEnd = allIndices.length;

        // Map each raw point index in this run to its exact tube triangle index count
        for (let m = 0; m < run.length; m++) {
            const stepsUpToM = Math.round((m / (run.length - 1)) * segSteps);
            const drawCount = Math.min(runIndexStart + stepsUpToM * indicesPerStep, runIndexEnd);
            trailDrawMap[run[m].ptIdx + 1] = drawCount;
        }

        vertexOffset += tube.attributes.position.count;
        tube.dispose();
    }

    // Forward-fill skipped (backswing) indices so scrubbing is always monotonic
    for (let i = 1; i < trailDrawMap.length; i++) {
        if (trailDrawMap[i] < trailDrawMap[i - 1]) {
            trailDrawMap[i] = trailDrawMap[i - 1];
        }
    }

    let mergedGeo = new THREE.BufferGeometry();
    if (allPositions.length > 0) {
        mergedGeo.setAttribute('position', new THREE.Float32BufferAttribute(allPositions, 3));
        mergedGeo.setAttribute('color', new THREE.Float32BufferAttribute(allColors, 3));
        mergedGeo.setIndex(allIndices);
        mergedGeo.setDrawRange(0, allIndices.length);
    }
    if (trailLine.geometry) trailLine.geometry.dispose();
    trailLine.geometry = mergedGeo;
}

// Zero-allocation GPU clip for smooth 60 FPS replay & scrubbing
export function setTrailDrawLimit(limitIndex = rawTracePoints.length) {
    if (!trailDrawMap || trailDrawMap.length === 0) {
        if (trailLine.geometry) trailLine.geometry.setDrawRange(0, 0);
        ribbonGeometry.setDrawRange(0, 0);
        twistRibbonGeometry.setDrawRange(0, 0);
        return;
    }

    const clampedIdx = Math.max(0, Math.min(Math.floor(limitIndex), trailDrawMap.length - 1));
    if (trailLine.geometry) {
        trailLine.geometry.setDrawRange(0, trailDrawMap[clampedIdx]);
    }

    if (clampedIdx < 2 || lastTrailPointCount < 2 || lastRibbonSampleCount === 0) {
        ribbonGeometry.setDrawRange(0, 0);
        twistRibbonGeometry.setDrawRange(0, 0);
    } else {
        const frac = (clampedIdx - 1) / (lastTrailPointCount - 1);
        const stepCount = Math.min(lastRibbonSampleCount, Math.round(frac * lastRibbonSampleCount));
        const vertCount = stepCount * 6;
        ribbonGeometry.setDrawRange(0, vertCount);
        twistRibbonGeometry.setDrawRange(0, vertCount);
    }
}

const DEGENERATE_POS = new THREE.Vector3(0, 0, 0);
const DEGENERATE_COL = { r: 0, g: 0, b: 0 };
const _liveNormalScratch = new THREE.Vector3();
const _liveFaceScratch = new THREE.Vector3();
let ribbonsDirty = false;
let lastTrailLimit = 0;

// Zero-allocation live trace update during 25 Hz BLE capture
export function updateLiveTrail() {
    const isMasterTraceOn = document.getElementById('showTraceCheck')?.checked ?? true;
    const hideBackswing = document.getElementById('hideBackswingCheck')?.checked ?? true;
    let writeCount = 0;

    for (let i = 0; i < rawTracePoints.length && writeCount < MAX_TRAIL_POINTS; i++) {
        const p = rawTracePoints[i];
        if (hideBackswing && !p.isForward) continue;
        _liveNormalScratch.set(0, 0, 1);
        if (p.rot) _liveNormalScratch.applyQuaternion(p.rot);
        _liveFaceScratch.copy(p.pos).addScaledVector(_liveNormalScratch, malletHalfLength);

        const o = writeCount * 3;
        trailPositions[o]     = _liveFaceScratch.x;
        trailPositions[o + 1] = _liveFaceScratch.y;
        trailPositions[o + 2] = _liveFaceScratch.z;
        trailColors[o]        = p.color.r;
        trailColors[o + 1]    = p.color.g;
        trailColors[o + 2]    = p.color.b;
        writeCount++;
    }

    trailGeometry.attributes.position.needsUpdate = true;
    trailGeometry.attributes.color.needsUpdate = true;
    trailGeometry.setDrawRange(0, writeCount);
    liveTrailLine.visible = isMasterTraceOn && writeCount >= 2;
    trailLine.visible = false;
    ribbonsDirty = true;
}

function buildRibbonBuffers(pts, hideBackswing) {
    let curve = new THREE.CatmullRomCurve3(pts.map(p => p.pos), false, 'centripetal', 0.5);
    let sampleCount = pts.length * 3;
    if (sampleCount >= MAX_TRAIL_POINTS) sampleCount = MAX_TRAIL_POINTS - 1;
    let smoothPoints = curve.getPoints(sampleCount);

    let leftPts = [], rightPts = [];
    let tLeftPts = [], tRightPts = [];
    let interpColors = [];
    let lastValidTangent = new THREE.Vector3(0, 0, 1);

    for (let i = 0; i <= sampleCount; i++) {
        if (i >= MAX_TRAIL_POINTS) break;

        let t = i / sampleCount;
        let rawIdxFloat = t * (pts.length - 1);
        let idx1 = Math.floor(rawIdxFloat);
        let idx2 = Math.ceil(rawIdxFloat);
        let lerpFactor = rawIdxFloat - idx1;

        let cR = pts[idx1].color.r + (pts[idx2].color.r - pts[idx1].color.r) * lerpFactor;
        let cG = pts[idx1].color.g + (pts[idx2].color.g - pts[idx1].color.g) * lerpFactor;
        let cB = pts[idx1].color.b + (pts[idx2].color.b - pts[idx1].color.b) * lerpFactor;
        interpColors.push({ r: cR, g: cG, b: cB });

        if (hideBackswing && !pts[idx1].isForward) {
            leftPts.push(null);
            rightPts.push(null);
            tLeftPts.push(null);
            tRightPts.push(null);
            continue;
        }

        let q1 = pts[idx1].rot || new THREE.Quaternion();
        let q2 = pts[idx2].rot || new THREE.Quaternion();
        let qInterp = new THREE.Quaternion().copy(q1).slerp(q2, lerpFactor);

        let vNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(qInterp);
        let faceCenter = smoothPoints[i].clone().add(vNormal.clone().multiplyScalar(malletHalfLength));

        let vRightOffset = new THREE.Vector3(malletHalfWidth, 0, 0).applyQuaternion(qInterp);
        let vLeftOffset = new THREE.Vector3(-malletHalfWidth, 0, 0).applyQuaternion(qInterp);
        rightPts.push(faceCenter.clone().add(vRightOffset));
        leftPts.push(faceCenter.clone().add(vLeftOffset));

        let curForward = !!pts[idx1].isForward;
        let iPrev = i;
        let iNext = i;
        for (let step = 1; step <= 3; step++) {
            if (i - step >= 0) {
                let pIdx = Math.floor(((i - step) / sampleCount) * (pts.length - 1));
                if (!!pts[pIdx].isForward === curForward) iPrev = i - step;
            }
            if (i + step <= sampleCount) {
                let nIdx = Math.floor(((i + step) / sampleCount) * (pts.length - 1));
                if (!!pts[nIdx].isForward === curForward) iNext = i + step;
            }
        }

        let pathTangent = new THREE.Vector3().subVectors(smoothPoints[iNext], smoothPoints[iPrev]);
        let chordLen = pathTangent.length();
        let segmentLength = chordLen / Math.max(1, iNext - iPrev);

        if (chordLen > 0.2) {
            pathTangent.divideScalar(chordLen);
            if (!curForward) pathTangent.negate();
            if (pathTangent.dot(vNormal) > 0.5) {
                lastValidTangent.copy(pathTangent);
            } else {
                pathTangent.copy(lastValidTangent);
            }
        } else {
            pathTangent.copy(lastValidTangent);
        }

        let vUp = new THREE.Vector3(0, 1, 0).applyQuaternion(qInterp);
        let vLeft = new THREE.Vector3().crossVectors(vUp, pathTangent).normalize();
        if (vLeft.lengthSq() < 0.001) vLeft = new THREE.Vector3(1, 0, 0).applyQuaternion(qInterp);

        let progress = i / sampleCount;
        let edgeFade = 1.0;
        if (progress < 0.20) edgeFade = progress / 0.20;
        else if (progress > 0.80) edgeFade = (1.0 - progress) / 0.20;

        let speedFade = 1.0;
        if (segmentLength < 0.4) {
            speedFade = Math.max(0, segmentLength / 0.4);
        }

        let totalLateralExposure = vNormal.dot(vLeft) * (activeOffsetZ * 2.0) * twistMagnifier * edgeFade * speedFade;
        totalLateralExposure = Math.max(-15.0, Math.min(15.0, totalLateralExposure));

        let pRoot = faceCenter.clone();
        let pEdge = faceCenter.clone();
        let cRoot = { r: 1.0, g: 1.0, b: 1.0 };
        let cEdge = { r: 1.0, g: 1.0, b: 1.0 };

        if (totalLateralExposure > 0.1) {
            pEdge.sub(vLeft.clone().multiplyScalar(totalLateralExposure));
            cEdge = { r: 1.0, g: 0.2, b: 0.2 };
        } else if (totalLateralExposure < -0.1) {
            pEdge.sub(vLeft.clone().multiplyScalar(totalLateralExposure));
            cEdge = { r: 0.0, g: 0.5, b: 1.0 };
        }

        tLeftPts.push({ pos: pRoot, color: cRoot });
        tRightPts.push({ pos: pEdge, color: cEdge });
    }

    let vertexIndex = 0;
    let twistVertexIndex = 0;

    for (let i = 1; i <= sampleCount; i++) {
        if (i >= MAX_TRAIL_POINTS) break;

        if (!leftPts[i - 1] || !leftPts[i]) {
            // Collapse break segments into zero-area finite triangles (GPU-safe, preserves scrub index alignment)
            for (let k = 0; k < 6; k++) {
                addRibbonVertex(vertexIndex++, DEGENERATE_POS, DEGENERATE_COL);
                addTwistVertex(twistVertexIndex++, DEGENERATE_POS, 0, 0, 0);
            }
            continue;
        }

        addRibbonVertex(vertexIndex++, leftPts[i - 1], interpColors[i - 1]);
        addRibbonVertex(vertexIndex++, rightPts[i - 1], interpColors[i - 1]);
        addRibbonVertex(vertexIndex++, leftPts[i], interpColors[i]);
        addRibbonVertex(vertexIndex++, rightPts[i - 1], interpColors[i - 1]);
        addRibbonVertex(vertexIndex++, rightPts[i], interpColors[i]);
        addRibbonVertex(vertexIndex++, leftPts[i], interpColors[i]);

        addTwistVertex(twistVertexIndex++, tLeftPts[i - 1].pos, tLeftPts[i - 1].color.r, tLeftPts[i - 1].color.g, tLeftPts[i - 1].color.b);
        addTwistVertex(twistVertexIndex++, tRightPts[i - 1].pos, tRightPts[i - 1].color.r, tRightPts[i - 1].color.g, tRightPts[i - 1].color.b);
        addTwistVertex(twistVertexIndex++, tLeftPts[i].pos, tLeftPts[i].color.r, tLeftPts[i].color.g, tLeftPts[i].color.b);

        addTwistVertex(twistVertexIndex++, tRightPts[i - 1].pos, tRightPts[i - 1].color.r, tRightPts[i - 1].color.g, tRightPts[i - 1].color.b);
        addTwistVertex(twistVertexIndex++, tRightPts[i].pos, tRightPts[i].color.r, tRightPts[i].color.g, tRightPts[i].color.b);
        addTwistVertex(twistVertexIndex++, tLeftPts[i].pos, tLeftPts[i].color.r, tLeftPts[i].color.g, tLeftPts[i].color.b);
    }

    lastRibbonSampleCount = Math.floor(vertexIndex / 6);

    ribbonGeometry.attributes.position.needsUpdate = true;
    ribbonGeometry.attributes.color.needsUpdate = true;
    ribbonGeometry.setDrawRange(0, vertexIndex);

    twistRibbonGeometry.attributes.position.needsUpdate = true;
    twistRibbonGeometry.attributes.color.needsUpdate = true;
    twistRibbonGeometry.setDrawRange(0, twistVertexIndex);
    ribbonsDirty = false;
}

export function ensureRibbonsBuilt() {
    if (!ribbonsDirty || rawTracePoints.length < 2) return;
    const limit = lastTrailLimit > 0 ? Math.min(lastTrailLimit, rawTracePoints.length) : rawTracePoints.length;
    const pts = rawTracePoints.slice(0, limit);
    if (pts.length < 2) return;
    const hideBackswing = document.getElementById('hideBackswingCheck')?.checked ?? true;
    buildRibbonBuffers(pts, hideBackswing);
}

export function updateSmoothTrail(limitIndex = rawTracePoints.length) {
    liveTrailLine.visible = false;
    trailGeometry.setDrawRange(0, 0);
    lastTrailLimit = limitIndex;

    let pts = rawTracePoints.slice(0, limitIndex);
    if (pts.length < 2) {
        trailDrawMap = [];
        lastTrailPointCount = 0;
        lastRibbonSampleCount = 0;
        ribbonsDirty = false;
        if (trailLine.geometry) trailLine.geometry.dispose();
        trailLine.geometry = new THREE.BufferGeometry();
        ribbonGeometry.setDrawRange(0, 0);
        twistRibbonGeometry.setDrawRange(0, 0);
        return;
    }

    let hideBackswingEl = document.getElementById('hideBackswingCheck');
    let hideBackswing = hideBackswingEl ? hideBackswingEl.checked : true;
    rebuildTraceTube(pts, hideBackswing);
    lastTrailPointCount = pts.length;

    // Only compute ribbon geometry if Wobble or Twist is actually visible; otherwise build lazily on toggle
    if (ribbonMesh.visible || twistRibbonMesh.visible) {
        buildRibbonBuffers(pts, hideBackswing);
    } else {
        lastRibbonSampleCount = 0;
        ribbonGeometry.setDrawRange(0, 0);
        twistRibbonGeometry.setDrawRange(0, 0);
        ribbonsDirty = true;
    }
}

export function rebuildArcPts(radius, halfAngleDeg = 60, faceZ = activeOffsetZ) {
    let arcPts = [];
    let zOrigin = (typeof faceZ === 'number' && !isNaN(faceZ)) ? faceZ : activeOffsetZ;
    let baseVec = new THREE.Vector3(0, -radius, zOrigin);
    let maxDeg = Math.max(10, Math.min(110, halfAngleDeg || 60));
    let steps = 60;

    for (let i = 0; i <= steps; i++) {
        let aDeg = -maxDeg + (2 * maxDeg * (i / steps));
        let a = THREE.MathUtils.degToRad(aDeg);
        let v = baseVec.clone().applyAxisAngle(new THREE.Vector3(1, 0, 0), a);
        arcPts.push(v);
    }

    let curve = new THREE.CatmullRomCurve3(arcPts);
    let lineGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(120));
    if (ghostRail.geometry) ghostRail.geometry.dispose();
    ghostRail.geometry = lineGeo;
    ghostRail.computeLineDistances();
}

function disposeObject3D(obj) {
    if (!obj) return;
    obj.traverse((child) => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
            if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
            else child.material.dispose();
        }
    });
}

export function clearImpactLasers() {
    ballAnimState = null;
    impactLasers.forEach(m => {
        scene.remove(m);
        disposeObject3D(m);
    });
    impactLasers.length = 0;
    activeTargetBallMesh = null;
    activeLaunchLineMesh = null;
    if (rollingBallMesh) {
        scene.remove(rollingBallMesh);
        disposeObject3D(rollingBallMesh);
        rollingBallMesh = null;
    }
}

export function setLoadedRadius(val) { loadedRadius = val; }

export function positionGhostReferenceBehindBall(extensionCm = 0, faceZ = malletHalfLength) {
    const safeExt = Number.isFinite(extensionCm) ? extensionCm : 0;
    const zFace = (typeof faceZ === 'number' && !isNaN(faceZ)) ? faceZ : malletHalfLength;
    ghostPivot.quaternion.identity();
    ghostPivot.position.set(0, pivotBaseY + safeExt, 0);
    ghostBlock.position.set(0, -(loadedRadius + safeExt), 0);
    // Place front striking face (+malletHalfLength) flush against the back of the ball (zFace)
    ghostHeadJoint.quaternion.identity();
    ghostHeadJoint.position.set(0, 0, zFace - malletHalfLength);
}

export function resetGhostHeadToPivot() {
    ghostHeadJoint.quaternion.identity();
    ghostHeadJoint.position.set(0, 0, 0);
}

function spawnBallExplosion(centerPos) {
    const colors = [0xff4500, 0xffae00, 0xef4444, 0x38bdf8, 0xffffff];
    for (let i = 0; i < 48; i++) {
        const size = 0.7 + Math.random() * 1.1;
        const geo = new THREE.SphereGeometry(size, 6, 6);
        const mat = new THREE.MeshBasicMaterial({
            color: colors[i % colors.length],
            transparent: true,
            opacity: 1.0
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.copy(centerPos);

        // Random outward velocity burst (cm/s) biased slightly upward
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.random() * Math.PI * 0.65;
        const speed = 60 + Math.random() * 180;
        const vel = new THREE.Vector3(
            Math.sin(phi) * Math.cos(theta) * speed,
            Math.cos(phi) * speed + 40,
            Math.sin(phi) * Math.sin(theta) * speed
        );

        scene.add(mesh);
        explosionParticles.push({ mesh, vel, life: 1.0 });
    }
}

export function resetBallRollAnimation(preImpact = false) {
    ballAnimState = null;
    releaseDroneCamera(false);
    if (activeLaunchLineMesh) activeLaunchLineMesh.visible = !preImpact;
    if (virtualBall) virtualBall.visible = true;
    if (rollingBallMesh) {
        if (preImpact && virtualBall) {
            rollingBallMesh.position.copy(virtualBall.position);
        } else if (rollingBallMesh.userData.targetLinePos) {
            rollingBallMesh.position.copy(rollingBallMesh.userData.targetLinePos);
        }
        rollingBallMesh.visible = true;
    }
    if (activeTargetBallMesh) {
        activeTargetBallMesh.visible = true;
    }
    explosionParticles.forEach(p => {
        scene.remove(p.mesh);
        if (p.mesh.geometry) p.mesh.geometry.dispose();
        if (p.mesh.material) p.mesh.material.dispose();
    });
    explosionParticles.length = 0;
}

export function startBallRollAnimation(cast, onBombHitCallback = null) {
    if (!cast || !virtualBall) return;

    // Ensure lasers, target ball (if aimed), and red striker ball exist
    if ((!cast.isMatchUnlocked && !activeTargetBallMesh) || !rollingBallMesh) drawStrikeLaser(cast);    resetBallRollAnimation(true);

    // Blue wireframe virtualBall remains stationary at startCenter
    let startCenter = virtualBall.position.clone();
    let targetHomePos = activeTargetBallMesh
        ? activeTargetBallMesh.position.clone()
        : startCenter.clone();

    let launchRads = cast.trueLaunchRads || 0;
    let dir = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), launchRads);
    if (typeof ghostPivot !== 'undefined' && ghostPivot) {
        dir.applyQuaternion(ghostPivot.quaternion);
    }
    dir.normalize();

    let isMatchActive = !document.getElementById('game-mode-dashboard')?.classList.contains('hidden');
    let targetDistMeters = (cast.targetDistM !== undefined && cast.targetDistM !== null && !isNaN(cast.targetDistM))
        ? cast.targetDistM
        : (isMatchActive
            ? (parseFloat(document.getElementById('matchDistSetup')?.value) || 10.0)
            : (parseFloat(document.getElementById('trainerDistSetup')?.value) || 5.0));
    let targetDistCm = targetDistMeters * 100.0;
    let targetLinePos = startCenter.clone().addScaledVector(dir, targetDistCm);

    // Ensure a hit shot always travels at least to the green target ball so it never stops millimeter-short
    let totalDistM = Math.max(0.25, cast.estDist ?? 2.0);
    let totalDistCm = totalDistM * 100.0;
    if (cast.isHit && totalDistCm < targetDistCm + 5.0) {
        totalDistCm = targetDistCm + 5.0;
    }

    // Pace roll duration so acceleration & lawn-drag deceleration are clearly visible (1.2s to 3.2s)
    let stopTimeSec = Math.max(1.2, Math.min(3.2, Math.sqrt(totalDistCm / 100.0) * 0.85));

    // Place the red ball at the strike point to begin rolling
    if (rollingBallMesh) {
        rollingBallMesh.position.copy(startCenter);
        rollingBallMesh.visible = true;
    }

    if (droneCamEnabled && !droneCamActive) {
        droneCamActive = true;
        droneSavedCamPos = camera.position.clone();
        droneSavedTarget = controls ? controls.target.clone() : new THREE.Vector3(0, pivotBaseY - loadedRadius, 0);
    }

    let finalRestPos = startCenter.clone().addScaledVector(dir, totalDistCm);

    ballAnimState = {
        startPos: startCenter,
        targetHomePos,
        targetLinePos,
        finalRestPos,
        dir,
        totalDistCm,
        stopTimeSec,
        elapsedSec: 0,
        exploded: false,
        stopped: false,
        postStopTimer: 0,
        postExplosionTimer: 0,
        onBombHit: onBombHitCallback
    };
}

export function updateBallAndExplosionAnimation(dtSec, onAnimationComplete = null) {
    // 1. Update rolling red ball & explosion state
    if (ballAnimState) {
        if (!ballAnimState.exploded && !ballAnimState.stopped) {
            let prevPos = rollingBallMesh ? rollingBallMesh.position.clone() : ballAnimState.startPos.clone();

            ballAnimState.elapsedSec += dtSec;
            let u = Math.min(1.0, ballAnimState.elapsedSec / ballAnimState.stopTimeSec);

            // Exact constant-deceleration kinematics: v(u) = v0*(1 - u), s(u) = D*(2u - u^2)
            // Starts at full launch speed (2*D/T) and decelerates linearly to 0 m/s at u = 1
            let traveledCm = ballAnimState.totalDistCm * (2.0 * u - u * u);
            let newPos = ballAnimState.startPos.clone().addScaledVector(ballAnimState.dir, traveledCm);

            if (rollingBallMesh) {
                rollingBallMesh.visible = true;
                rollingBallMesh.position.copy(newPos);
            }

            // Check closest approach along this frame's path segment against the 9.2cm roquet diameter
            if (rollingBallMesh && activeTargetBallMesh && activeTargetBallMesh.visible) {
                let seg = new THREE.Vector3().subVectors(newPos, prevPos);
                let segLenSq = seg.lengthSq();
                let tSeg = segLenSq > 1e-6
                    ? Math.max(0, Math.min(1, new THREE.Vector3().subVectors(activeTargetBallMesh.position, prevPos).dot(seg) / segLenSq))
                    : 1;
                let closestPt = prevPos.clone().addScaledVector(seg, tSeg);
                let distToTarget = closestPt.distanceTo(activeTargetBallMesh.position);

                if (distToTarget <= 9.2) {
                    ballAnimState.exploded = true;
                    ballAnimState.postExplosionTimer = 0;
                    let boomPos = closestPt.lerp(activeTargetBallMesh.position, 0.5);
                    rollingBallMesh.visible = false;
                    activeTargetBallMesh.visible = false;
                    spawnBallExplosion(boomPos);
                    if (typeof ballAnimState.onBombHit === 'function') {
                        ballAnimState.onBombHit();
                    }
                }
            }

            // Once the red ball comes to a complete stop, leave it at its full travel distance (no snap-back)
            if (!ballAnimState.exploded && u >= 1.0) {
                ballAnimState.stopped = true;
                ballAnimState.postStopTimer = 0;
                if (rollingBallMesh) {
                    rollingBallMesh.position.copy(ballAnimState.finalRestPos);
                    rollingBallMesh.visible = true;
                }
            }
        } else if (ballAnimState.stopped) {
            // Brief pause at final resting position before Drone Camera releases back to mallet
            ballAnimState.postStopTimer += dtSec;
            if (ballAnimState.postStopTimer >= 0.35) {
                ballAnimState = null;
                if (typeof onAnimationComplete === 'function') onAnimationComplete();
            }
        } else {
            // After explosion finishes (~1.1s), restore both balls at the target distance on their respective lines
            ballAnimState.postExplosionTimer += dtSec;
            if (ballAnimState.postExplosionTimer >= 1.1) {
                if (activeTargetBallMesh) {
                    activeTargetBallMesh.position.copy(ballAnimState.targetHomePos);
                    activeTargetBallMesh.visible = true;
                }
                if (rollingBallMesh) {
                    rollingBallMesh.position.copy(ballAnimState.targetLinePos);
                    rollingBallMesh.visible = true;
                }
                ballAnimState = null;
                if (typeof onAnimationComplete === 'function') onAnimationComplete();
            }
        }
        if (activeLaunchLineMesh) activeLaunchLineMesh.visible = !ballAnimState || ballAnimState.stopped;
    }

    // 1b. Update Drone Follow camera while ball is rolling or exploding
    if (droneCamActive && controls) {
        if (ballAnimState) {
            const currentBallPos = (rollingBallMesh && rollingBallMesh.visible)
                ? rollingBallMesh.position
                : ballAnimState.startPos;
            const forwardDir = ballAnimState.dir;
            const followDistCm = 38.0;
            const followHeightCm = 24.0;
            const lookAheadCm = 45.0;

            const desiredCamPos = currentBallPos.clone()
                .addScaledVector(forwardDir, -followDistCm)
                .add(new THREE.Vector3(0, followHeightCm, 0));

            const desiredLookAt = currentBallPos.clone()
                .addScaledVector(forwardDir, lookAheadCm)
                .add(new THREE.Vector3(0, 2.0, 0));

            const blend = Math.min(1.0, dtSec * 6.0);
            camera.position.lerp(desiredCamPos, blend);
            controls.target.lerp(desiredLookAt, blend);
            controls.update();
        } else {
            releaseDroneCamera(true);
        }
    }

    // 2. Update 3D explosion shrapnel particles
    for (let i = explosionParticles.length - 1; i >= 0; i--) {
        let p = explosionParticles[i];
        p.life -= dtSec * 0.85;
        if (p.life <= 0) {
            scene.remove(p.mesh);
            if (p.mesh.geometry) p.mesh.geometry.dispose();
            if (p.mesh.material) p.mesh.material.dispose();
            explosionParticles.splice(i, 1);
            continue;
        }

        // Apply gravity (-350 cm/s^2) and air drag
        p.vel.y -= 350.0 * dtSec;
        p.vel.multiplyScalar(Math.max(0, 1.0 - 1.5 * dtSec));
        p.mesh.position.addScaledVector(p.vel, dtSec);

        // Bounce off lawn plane (-loadedRadius + pivotBaseY)
        let floorY = pivotBaseY - loadedRadius + 0.5;
        if (p.mesh.position.y < floorY) {
            p.mesh.position.y = floorY;
            p.vel.y = Math.abs(p.vel.y) * 0.45;
        }

        p.mesh.material.opacity = Math.max(0, p.life);
        p.mesh.scale.setScalar(Math.max(0.2, p.life));
    }
}