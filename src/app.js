import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  parseCsv,
  numericColumns,
  buildPoints,
  kmeans,
  calculateMetrics
} from "./clustering.js";

const $ = (selector) => document.querySelector(selector);

const colors = [0x101010, 0xff4d3e, 0x245cff, 0x16a46b, 0xf4cf35, 0x8e55ff, 0x00a6a6];
const state = {
  rows: [],
  numericColumns: [],
  points: [],
  scales: [],
  clusters: [],
  centroids: [],
  metrics: { inertia: 0, separation: 0, balance: 0, silhouette: 0 },
  spinning: true,
  report: ""
};

const els = {
  canvas: $("#scene"),
  file: $("#fileInput"),
  csv: $("#csvInput"),
  x: $("#xAxis"),
  y: $("#yAxis"),
  z: $("#zAxis"),
  k: $("#clusterCount"),
  kValue: $("#kValue"),
  analyze: $("#analyzeButton"),
  demo: $("#demoButton"),
  resetCamera: $("#resetCameraButton"),
  spin: $("#spinToggle"),
  rowCount: $("#rowCount"),
  silhouette: $("#silhouetteScore"),
  inertia: $("#inertiaValue"),
  separation: $("#separationValue"),
  balance: $("#balanceValue"),
  clusters: $("#clusterList"),
  report: $("#reportOutput"),
  copy: $("#copyReportButton"),
  readoutStatus: $("#readoutStatus"),
  details: $("#detailsToggle"),
  back: $("#backButton"),
  quickDemo: $("#quickDemoButton"),
  hover: $("#hoverCard"),
  toast: $("#toast")
};

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xf7f6f1, 0.035);

const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 140);
camera.position.set(9, 7, 12);

const renderer = new THREE.WebGLRenderer({ canvas: els.canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.055;
controls.minDistance = 5;
controls.maxDistance = 34;

const root = new THREE.Group();
scene.add(root);

const ambient = new THREE.AmbientLight(0xffffff, 1.45);
scene.add(ambient);

const keyLight = new THREE.PointLight(0xffffff, 52, 48);
keyLight.position.set(-8, 10, 12);
scene.add(keyLight);

const blueLight = new THREE.PointLight(0x245cff, 16, 36);
blueLight.position.set(8, -3, 8);
scene.add(blueLight);

const grid = new THREE.GridHelper(18, 18, 0x101010, 0xb8b8b1);
grid.position.y = -4.2;
grid.material.transparent = true;
grid.material.opacity = 0.28;
root.add(grid);

const axisMaterial = new THREE.LineBasicMaterial({ color: 0x101010, transparent: true, opacity: 0.32 });
const axisGeometry = new THREE.BufferGeometry().setFromPoints([
  new THREE.Vector3(-8, 0, 0),
  new THREE.Vector3(8, 0, 0),
  new THREE.Vector3(0, -5, 0),
  new THREE.Vector3(0, 5, 0),
  new THREE.Vector3(0, 0, -8),
  new THREE.Vector3(0, 0, 8)
]);
root.add(new THREE.LineSegments(axisGeometry, axisMaterial));

let pointMesh;
let centroidMesh;
let haloMesh;
let starField;
let frameGroup;
let hoveredIndex = -1;
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2(10, 10);
const matrix = new THREE.Matrix4();
const dummy = new THREE.Object3D();
const clock = new THREE.Clock();

function createEnvironment() {
  frameGroup = new THREE.Group();

  for (let index = 0; index < 8; index += 1) {
    const size = 7 + index * 1.28;
    const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(size, size, size));
    const material = new THREE.LineBasicMaterial({
      color: index % 2 ? 0x101010 : 0x245cff,
      transparent: true,
      opacity: index % 2 ? 0.075 : 0.045
    });
    const frame = new THREE.LineSegments(edges, material);
    frame.rotation.set(0.68 + index * 0.04, 0.2 + index * 0.09, -0.35 + index * 0.02);
    frame.position.set(0, 0.45, -1.5);
    frameGroup.add(frame);
  }

  scene.add(frameGroup);

  const geometry = new THREE.BufferGeometry();
  const positions = [];
  const starColors = [];

  for (let index = 0; index < 520; index += 1) {
    const radius = 20 + Math.random() * 36;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(Math.random() * 2 - 1);
    positions.push(
      Math.sin(phi) * Math.cos(theta) * radius,
      Math.cos(phi) * radius,
      Math.sin(phi) * Math.sin(theta) * radius
    );
    const color = new THREE.Color(index % 5 === 0 ? colors[(index + 2) % colors.length] : 0x101010);
    starColors.push(color.r, color.g, color.b);
  }

  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(starColors, 3));
  const material = new THREE.PointsMaterial({ size: 0.035, vertexColors: true, transparent: true, opacity: 0.22 });
  starField = new THREE.Points(geometry, material);
  scene.add(starField);
}

function populateAxes(columns) {
  [els.x, els.y, els.z].forEach((select, index) => {
    select.replaceChildren();
    columns.forEach((column) => {
      const option = document.createElement("option");
      option.value = column;
      option.textContent = column;
      select.append(option);
    });
    select.value = columns[Math.min(index, columns.length - 1)] || "";
  });
}

function disposeMesh(mesh) {
  if (!mesh) return;
  mesh.geometry?.dispose();
  mesh.material?.dispose();
}

function updateScene() {
  if (pointMesh) root.remove(pointMesh);
  if (centroidMesh) root.remove(centroidMesh);
  if (haloMesh) root.remove(haloMesh);
  disposeMesh(pointMesh);
  disposeMesh(centroidMesh);
  disposeMesh(haloMesh);

  const pointGeometry = new THREE.SphereGeometry(0.105, 16, 16);
  const pointMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.05,
    emissive: 0x222222,
    emissiveIntensity: 0.08
  });

  pointMesh = new THREE.InstancedMesh(pointGeometry, pointMaterial, state.points.length);
  pointMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  pointMesh.userData.kind = "points";
  const color = new THREE.Color();

  state.points.forEach((point, index) => {
    dummy.position.set(point.vector[0], point.vector[1], point.vector[2]);
    const size = 0.9 + (point.raw.reduce((sum, item) => sum + item, 0) / Math.max(1, point.raw.length)) / 180;
    dummy.scale.setScalar(size);
    dummy.updateMatrix();
    pointMesh.setMatrixAt(index, dummy.matrix);
    pointMesh.setColorAt(index, color.setHex(colors[state.clusters[index] % colors.length]));
  });

  pointMesh.instanceMatrix.needsUpdate = true;
  pointMesh.instanceColor.needsUpdate = true;
  root.add(pointMesh);

  const centroidGeometry = new THREE.OctahedronGeometry(0.34, 0);
  const centroidMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.28,
    metalness: 0.12,
    emissive: 0x111111,
    emissiveIntensity: 0.12
  });
  centroidMesh = new THREE.InstancedMesh(centroidGeometry, centroidMaterial, state.centroids.length);

  state.centroids.forEach((centroid, index) => {
    dummy.position.set(centroid[0], centroid[1], centroid[2]);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    centroidMesh.setMatrixAt(index, dummy.matrix);
    centroidMesh.setColorAt(index, color.setHex(colors[index % colors.length]));
  });

  centroidMesh.instanceMatrix.needsUpdate = true;
  centroidMesh.instanceColor.needsUpdate = true;
  root.add(centroidMesh);

  const haloGeometry = new THREE.BufferGeometry();
  const positions = [];
  const haloColors = [];
  state.centroids.forEach((centroid, clusterIndex) => {
    state.points.forEach((point, index) => {
      if (state.clusters[index] === clusterIndex && index % 3 === 0) {
        positions.push(...centroid, ...point.vector);
        const haloColor = new THREE.Color(colors[clusterIndex % colors.length]);
        haloColors.push(haloColor.r, haloColor.g, haloColor.b, haloColor.r, haloColor.g, haloColor.b);
      }
    });
  });

  haloGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  haloGeometry.setAttribute("color", new THREE.Float32BufferAttribute(haloColors, 3));
  haloMesh = new THREE.LineSegments(haloGeometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.2 }));
  root.add(haloMesh);
}

function renderUi() {
  els.rowCount.value = `${state.rows.length} rows`;
  els.silhouette.value = state.metrics.silhouette.toFixed(2);
  els.inertia.textContent = state.metrics.inertia.toFixed(1);
  els.separation.textContent = state.metrics.separation.toFixed(2);
  els.balance.textContent = `${Math.round(state.metrics.balance * 100)}%`;
  els.readoutStatus.textContent = state.metrics.silhouette >= 0.5 ? "clean" : state.metrics.silhouette >= 0.25 ? "usable" : "rough";

  els.clusters.replaceChildren();
  state.metrics.counts.forEach((count, index) => {
    const item = document.createElement("li");
    const swatch = document.createElement("i");
    swatch.className = "cluster-swatch";
    swatch.style.color = `#${colors[index % colors.length].toString(16).padStart(6, "0")}`;
    swatch.style.background = "currentColor";
    const text = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = `Cluster ${index + 1}`;
    const size = document.createElement("span");
    size.textContent = `${count} points`;
    text.append(name, size);
    const share = document.createElement("b");
    share.textContent = `${Math.round((count / state.rows.length) * 100)}%`;
    item.append(swatch, text, share);
    els.clusters.append(item);
  });

  state.report = buildReport();
  els.report.textContent = state.report;
}

function buildReport() {
  const axes = [els.x.value, els.y.value, els.z.value];
  const lines = [
    "# ClusterNebula Report",
    "",
    `Rows: ${state.rows.length}`,
    `Numeric columns: ${state.numericColumns.join(", ")}`,
    `Axes: ${axes.join(" / ")}`,
    `Clusters: ${state.centroids.length}`,
    `Silhouette score: ${state.metrics.silhouette.toFixed(3)} (1 = tight, separated clusters; 0 = overlapping)`,
    `Inertia: ${state.metrics.inertia.toFixed(2)}`,
    `Separation: ${state.metrics.separation.toFixed(2)}`,
    `Balance: ${Math.round(state.metrics.balance * 100)}%`,
    "",
    "## Clusters",
    ...state.metrics.stats.map((stat) => {
      const center = stat.center.map((value, i) => `${axes[i]} ${value.toFixed(2)}`).join(", ");
      return `- Cluster ${stat.cluster}: ${stat.count} rows, center (${center}), mean distance to center ${stat.meanDistance.toFixed(2)}`;
    }),
    "",
    "## Reading",
    state.metrics.silhouette >= 0.5
      ? "The clusters are fairly tight and separated on these axes."
      : state.metrics.silhouette >= 0.25
        ? "The clusters overlap somewhat; try different axes or another k value."
        : "The clusters overlap a lot on these axes; the grouping is weak.",
    "",
    "## Suggested Next Steps",
    "- Try a neighboring k value and compare the silhouette score.",
    "- Swap one axis for another numeric feature.",
    "- Inspect outliers far from their centroid.",
    "- Use the report as a first-pass clustering note, not as final statistical proof."
  ];
  return lines.join("\n");
}

function analyze() {
  const rows = parseCsv(els.csv.value);
  const columns = numericColumns(rows);

  if (rows.length < 4 || columns.length < 3) {
    toast("Need at least 4 rows and 3 numeric columns.");
    return;
  }

  state.rows = rows;
  state.numericColumns = columns;

  if (![els.x.value, els.y.value, els.z.value].every((axis) => columns.includes(axis))) {
    populateAxes(columns);
  }

  const axes = [els.x.value, els.y.value, els.z.value];
  const built = buildPoints(rows, axes);
  state.points = built.points;
  state.scales = built.scales;
  const result = kmeans(state.points, Number(els.k.value));
  state.clusters = result.clusters;
  state.centroids = result.centroids;
  state.metrics = calculateMetrics(state.points, state.clusters, state.centroids, axes, state.scales);
  updateScene();
  renderUi();
  toast("Analysis ready");
}

async function loadSample() {
  try {
    const response = await fetch("sample.csv");
    if (!response.ok) throw new Error(`sample.csv: ${response.status}`);
    els.csv.value = await response.text();
  } catch {
    toast("Could not load sample.csv — paste or upload a CSV.");
    return false;
  }
  const rows = parseCsv(els.csv.value);
  const columns = numericColumns(rows);
  populateAxes(columns);
  els.x.value = "sepal_length";
  els.y.value = "sepal_width";
  els.z.value = "petal_length";
  analyze();
  return true;
}

function resetCamera() {
  camera.position.set(9, 7, 12);
  controls.target.set(0, 0, 0);
  controls.update();
}

function openPanel(focusId) {
  document.body.classList.add("panel-open");
  if (focusId) window.setTimeout(() => document.getElementById(focusId)?.focus(), 360);
}

function closePanel() {
  document.body.classList.remove("panel-open");
}

function updateHover(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  els.hover.style.left = `${event.clientX + 14}px`;
  els.hover.style.top = `${event.clientY + 14}px`;
}

function readHover() {
  if (!pointMesh || !state.points.length) return;
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObject(pointMesh)[0];

  if (!hit || hit.instanceId === undefined) {
    hoveredIndex = -1;
    els.hover.hidden = true;
    return;
  }

  if (hoveredIndex !== hit.instanceId) {
    hoveredIndex = hit.instanceId;
    const point = state.points[hoveredIndex];
    const axes = [els.x.value, els.y.value, els.z.value];
    els.hover.replaceChildren();
    const title = document.createElement("strong");
    title.textContent = `Row ${point.id} - Cluster ${state.clusters[hoveredIndex] + 1}`;
    els.hover.append(title);
    axes.forEach((axis, index) => {
      const line = document.createElement("span");
      line.textContent = `${axis}: ${point.raw[index]}`;
      els.hover.append(line);
    });
  }

  els.hover.hidden = false;
}

function animate() {
  const elapsed = clock.getElapsedTime();

  if (state.spinning) root.rotation.y += 0.0018;
  if (starField) starField.rotation.y -= 0.0008;
  if (frameGroup) {
    frameGroup.rotation.y = Math.sin(elapsed * 0.14) * 0.16;
    frameGroup.rotation.z = Math.cos(elapsed * 0.12) * 0.08;
  }
  if (pointMesh) {
    const pulse = 1 + Math.sin(elapsed * 2.2) * 0.035;
    pointMesh.scale.setScalar(pulse);
  }

  controls.update();
  readHover();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

function resize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("show");
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => els.toast.classList.remove("show"), 1400);
}

els.file.addEventListener("change", async () => {
  const file = els.file.files?.[0];
  if (!file) return;
  els.csv.value = await file.text();
  const rows = parseCsv(els.csv.value);
  const columns = numericColumns(rows);
  if (columns.length >= 3) populateAxes(columns);
  analyze();
});

els.demo.addEventListener("click", loadSample);
els.quickDemo.addEventListener("click", async () => {
  // Toast only after the sample actually loaded; loadSample toasts
  // the failure itself when the fetch fails.
  if (await loadSample()) toast("Sample loaded");
});
els.analyze.addEventListener("click", analyze);
els.resetCamera.addEventListener("click", resetCamera);
els.k.addEventListener("input", () => {
  els.kValue.textContent = els.k.value;
  if (state.rows.length) analyze();
});
[els.x, els.y, els.z].forEach((select) => select.addEventListener("change", () => state.rows.length && analyze()));
els.spin.addEventListener("click", () => {
  state.spinning = !state.spinning;
  els.spin.textContent = state.spinning ? "motion on" : "motion off";
});
els.copy.addEventListener("click", async () => {
  await navigator.clipboard.writeText(state.report || els.report.textContent);
  toast("Report copied");
});
els.details.addEventListener("click", () => openPanel());
els.back.addEventListener("click", closePanel);
document.querySelectorAll("[data-open-panel]").forEach((button) => {
  button.addEventListener("click", () => openPanel(button.dataset.focus));
});
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closePanel();
});
window.addEventListener("pointermove", updateHover);
window.addEventListener("resize", resize);

createEnvironment();
loadSample();
animate();
