import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseCsv,
  splitCsvLine,
  numericColumns,
  normalize,
  buildPoints,
  kmeans,
  silhouetteScore,
  clusterStats,
  calculateMetrics,
  initializeCentroids
} from "../src/clustering.js";

const sampleCsv = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "sample.csv"),
  "utf8"
);

// Deterministic pseudo-random for tests (mulberry32).
function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6D2B79F5;
    let next = value;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

function blobPoints() {
  const rows = [];
  for (let i = 0; i < 20; i += 1) {
    rows.push({ __id: i + 1, x: 1 + i * 0.01, y: 1 + i * 0.01, z: 1 });
  }
  for (let i = 0; i < 20; i += 1) {
    rows.push({ __id: 21 + i, x: 9 + i * 0.01, y: 9 + i * 0.01, z: 9 });
  }
  return buildPoints(rows, ["x", "y", "z"]).points;
}

test("parseCsv handles quoted commas and trims headers", () => {
  const rows = parseCsv('name,note,value\n"a,b","hello, world",3\nplain,none,4.5\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, "a,b");
  assert.equal(rows[0].note, "hello, world");
  assert.equal(rows[0].value, 3);
  assert.equal(rows[1].value, 4.5);
});

test("parseCsv returns [] for a header alone", () => {
  assert.deepEqual(parseCsv("a,b,c\n"), []);
});

test("splitCsvLine keeps quoted commas together", () => {
  assert.deepEqual(splitCsvLine('"a,b",c'), ["a,b", "c"]);
});

test("numericColumns skips text columns", () => {
  const rows = parseCsv("x,y,label\n1,2,a\n3,4,b\n");
  assert.deepEqual(numericColumns(rows), ["x", "y"]);
});

test("normalize maps min/max to -5/5", () => {
  assert.deepEqual(normalize([0, 5, 10]), [-5, 0, 5]);
  assert.deepEqual(normalize([7, 7, 7]), [0, 0, 0]);
});

test("buildPoints keeps raw values and reports scales", () => {
  const { points, scales } = buildPoints(
    [{ __id: 1, x: 0, y: 10, z: 5 }, { __id: 2, x: 10, y: 20, z: 5 }],
    ["x", "y", "z"]
  );
  assert.deepEqual(points[0].vector, [-5, -5, 0]);
  assert.deepEqual(points[1].vector, [5, 5, 0]);
  assert.deepEqual(scales, [{ min: 0, max: 10 }, { min: 10, max: 20 }, { min: 5, max: 5 }]);
});

test("kmeans separates two clear blobs and converges", () => {
  const points = blobPoints();
  const result = kmeans(points, 2, { random: seededRandom(42) });
  assert.equal(result.centroids.length, 2);
  assert.ok(result.iterations < 100);
  const firstCluster = result.clusters[0];
  assert.ok(points.slice(0, 20).every((_, i) => result.clusters[i] === firstCluster));
  assert.ok(points.slice(20).every((_, i) => result.clusters[20 + i] !== firstCluster));
});

test("k-means++ init spreads the first centroids apart", () => {
  const points = blobPoints();
  const vectors = points.map((point) => point.vector);
  const centroids = initializeCentroids(vectors, 2, seededRandom(7));
  const dx = centroids[0][0] - centroids[1][0];
  assert.ok(Math.abs(dx) > 5, "centroids start in different blobs");
});

test("silhouette is high for separated blobs and low for one blob", () => {
  const separated = blobPoints();
  const sepResult = kmeans(separated, 2, { random: seededRandom(42) });
  assert.ok(silhouetteScore(separated, sepResult.clusters) > 0.8);

  // One diffuse cloud split in two has no real structure: silhouette stays low.
  const random = seededRandom(99);
  const single = buildPoints(
    Array.from({ length: 40 }, (_, i) => ({ __id: i + 1, x: 5 + random() * 0.2, y: 5 + random() * 0.2, z: 5 + random() * 0.2 })),
    ["x", "y", "z"]
  ).points;
  const oneResult = kmeans(single, 2, { random: seededRandom(42) });
  assert.ok(silhouetteScore(single, oneResult.clusters) < 0.4);
});

test("clusterStats counts add up and centers are in original units", () => {
  const points = blobPoints();
  const result = kmeans(points, 2, { random: seededRandom(42) });
  const stats = clusterStats(points, result.clusters, result.centroids, ["x", "y", "z"], [
    { min: 1, max: 9.19 }, { min: 1, max: 9.19 }, { min: 1, max: 9 }
  ]);
  assert.equal(stats.reduce((sum, stat) => sum + stat.count, 0), 40);
  assert.ok(stats.every((stat) => stat.meanDistance >= 0 && stat.stdDistance >= 0));
  // One center sits near (1, 1, 1), the other near (9, 9, 9).
  const centers = stats.map((stat) => stat.center[0]).sort((a, b) => a - b);
  assert.ok(centers[0] < 2 && centers[1] > 8);
});

test("calculateMetrics reports a real silhouette, not a weighted mix", () => {
  const points = blobPoints();
  const result = kmeans(points, 2, { random: seededRandom(42) });
  const metrics = calculateMetrics(points, result.clusters, result.centroids);
  assert.ok(metrics.silhouette > 0.8);
  assert.equal(metrics.silhouette, silhouetteScore(points, result.clusters));
  assert.ok(!("quality" in metrics));
  assert.ok(metrics.inertia > 0);
});

test("the real Iris sample parses and clusters", () => {
  const rows = parseCsv(sampleCsv);
  assert.equal(rows.length, 150);
  assert.deepEqual(numericColumns(rows), ["sepal_length", "sepal_width", "petal_length", "petal_width"]);
  const { points, scales } = buildPoints(rows, ["sepal_length", "sepal_width", "petal_length"]);
  const result = kmeans(points, 3, { random: seededRandom(1) });
  const metrics = calculateMetrics(points, result.clusters, result.centroids, ["sepal_length", "sepal_width", "petal_length"], scales);
  assert.equal(metrics.counts.reduce((sum, count) => sum + count, 0), 150);
  assert.ok(metrics.silhouette > 0.3 && metrics.silhouette < 0.9);
  assert.equal(metrics.stats.length, 3);
});
