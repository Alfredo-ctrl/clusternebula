// Pure clustering helpers for ClusterNebula. No DOM, no Three.js:
// everything here is testable with node --test.

export function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]).map((item) => item.trim());

  return lines.slice(1).map((line, rowIndex) => {
    const values = splitCsvLine(line);
    const row = { __id: rowIndex + 1 };
    headers.forEach((header, index) => {
      const value = values[index]?.trim() ?? "";
      const numeric = Number(value);
      row[header] = Number.isFinite(numeric) && value !== "" ? numeric : value;
    });
    return row;
  });
}

export function splitCsvLine(line) {
  const result = [];
  let current = "";
  let quoted = false;

  for (const char of line) {
    if (char === '"') quoted = !quoted;
    else if (char === "," && !quoted) {
      result.push(current);
      current = "";
    } else current += char;
  }

  result.push(current);
  return result;
}

export function numericColumns(rows) {
  if (!rows.length) return [];
  return Object.keys(rows[0]).filter((key) => key !== "__id" && rows.every((row) => Number.isFinite(row[key])));
}

export function normalize(values) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return values.map(() => 0);
  const span = max - min;
  return values.map((value) => ((value - min) / span - 0.5) * 10);
}

export function buildPoints(rows, axes) {
  const scales = axes.map((axis) => {
    const values = rows.map((row) => row[axis]);
    return { min: Math.min(...values), max: Math.max(...values) };
  });
  const normalized = axes.map((axis, axisIndex) => {
    const { min, max } = scales[axisIndex];
    const span = max - min;
    if (span === 0) return rows.map(() => 0);
    return rows.map((row) => ((row[axis] - min) / span - 0.5) * 10);
  });

  const points = rows.map((row, index) => ({
    row,
    id: row.__id,
    vector: [normalized[0][index], normalized[1][index], normalized[2][index]],
    raw: axes.map((axis) => row[axis])
  }));

  return { points, scales };
}

export function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function nearestCentroid(vector, centroids) {
  let bestIndex = 0;
  let bestDistance = Infinity;

  centroids.forEach((centroid, index) => {
    const current = distance(vector, centroid);
    if (current < bestDistance) {
      bestDistance = current;
      bestIndex = index;
    }
  });

  return bestIndex;
}

// k-means++ init: first centroid at random, each next one picked with
// probability proportional to its squared distance to the nearest
// centroid so far. Pass a seeded `random` for deterministic tests.
export function initializeCentroids(vectors, k, random = Math.random) {
  if (!vectors.length || k < 1) return [];
  const centroids = [[...vectors[Math.floor(random() * vectors.length)]]];

  while (centroids.length < k) {
    const squared = vectors.map((vector) => {
      const nearest = Math.min(...centroids.map((centroid) => distance(vector, centroid)));
      return nearest * nearest;
    });
    const total = squared.reduce((sum, item) => sum + item, 0);
    if (total === 0) {
      const remaining = vectors.find((vector) => !centroids.some((centroid) => centroid.every((value, i) => value === vector[i])));
      if (!remaining) break;
      centroids.push([...remaining]);
      continue;
    }
    let pick = random() * total;
    let index = 0;
    for (; index < squared.length - 1; index += 1) {
      pick -= squared[index];
      if (pick <= 0) break;
    }
    centroids.push([...vectors[index]]);
  }

  return centroids;
}

export function kmeans(points, k, { maxIterations = 100, epsilon = 1e-4, random = Math.random } = {}) {
  const vectors = points.map((point) => point.vector);
  const count = Math.max(1, Math.min(k, vectors.length));
  let centroids = initializeCentroids(vectors, count, random);
  let clusters = new Array(vectors.length).fill(0);
  let iterations = 0;

  for (; iterations < maxIterations; iterations += 1) {
    clusters = vectors.map((vector) => nearestCentroid(vector, centroids));
    const next = centroids.map((centroid, clusterIndex) => {
      const members = vectors.filter((_, index) => clusters[index] === clusterIndex);
      if (!members.length) return centroid;
      return [0, 1, 2].map((axis) => members.reduce((sum, vector) => sum + vector[axis], 0) / members.length);
    });
    const shift = Math.max(...next.map((centroid, index) => distance(centroid, centroids[index])));
    centroids = next;
    if (shift < epsilon) break;
  }

  return { clusters, centroids, iterations: iterations + 1 };
}

// Mean silhouette coefficient: 1 means tight, well separated clusters,
// 0 means overlapping clusters, negative means points likely sit in the
// wrong cluster.
export function silhouetteScore(points, clusters) {
  const vectors = points.map((point) => point.vector);
  const n = vectors.length;
  if (n < 2) return 0;

  let total = 0;
  for (let i = 0; i < n; i += 1) {
    const own = clusters[i];
    let aSum = 0;
    let aCount = 0;
    const other = new Map();
    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      const d = distance(vectors[i], vectors[j]);
      if (clusters[j] === own) {
        aSum += d;
        aCount += 1;
      } else {
        const acc = other.get(clusters[j]) ?? { sum: 0, count: 0 };
        acc.sum += d;
        acc.count += 1;
        other.set(clusters[j], acc);
      }
    }
    const a = aCount ? aSum / aCount : 0;
    let b = Infinity;
    for (const acc of other.values()) b = Math.min(b, acc.sum / acc.count);
    if (!Number.isFinite(b)) b = 0;
    const denom = Math.max(a, b);
    total += denom === 0 ? 0 : (b - a) / denom;
  }

  return total / n;
}

// Per-cluster stats in original units: center per axis, mean distance of
// members to their centroid and its spread.
export function clusterStats(points, clusters, centroids, axes, scales) {
  return centroids.map((centroid, clusterIndex) => {
    const members = points.filter((_, index) => clusters[index] === clusterIndex);
    const dists = members.map((point) => distance(point.vector, centroid));
    const meanDistance = dists.length ? dists.reduce((sum, item) => sum + item, 0) / dists.length : 0;
    const variance = dists.length
      ? dists.reduce((sum, item) => sum + (item - meanDistance) ** 2, 0) / dists.length
      : 0;
    const center = axes.map((axis, axisIndex) => {
      const { min, max } = scales[axisIndex];
      return min + (centroid[axisIndex] / 10 + 0.5) * (max - min);
    });
    return {
      cluster: clusterIndex + 1,
      count: members.length,
      center,
      meanDistance,
      stdDistance: Math.sqrt(variance)
    };
  });
}

export function calculateMetrics(points, clusters, centroids, axes, scales) {
  const distances = points.map((point, index) => distance(point.vector, centroids[clusters[index]]));
  const inertia = distances.reduce((sum, item) => sum + item * item, 0);
  const centroidDistances = [];

  centroids.forEach((a, index) => {
    centroids.slice(index + 1).forEach((b) => centroidDistances.push(distance(a, b)));
  });

  const separation = centroidDistances.length ? centroidDistances.reduce((sum, item) => sum + item, 0) / centroidDistances.length : 0;
  const counts = centroids.map((_, clusterIndex) => clusters.filter((item) => item === clusterIndex).length);
  const average = points.length / centroids.length;
  const balance = Math.max(0, 1 - counts.reduce((sum, count) => sum + Math.abs(count - average), 0) / (points.length * 1.5));
  const silhouette = silhouetteScore(points, clusters);
  const stats = axes && scales ? clusterStats(points, clusters, centroids, axes, scales) : [];

  return { inertia, separation, balance, silhouette, counts, stats };
}
