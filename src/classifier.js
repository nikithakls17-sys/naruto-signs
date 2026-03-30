import datasetRaw from "../naruto_hand_signs_dataset.json";

const K = 5;

function flatten(landmarks) {
  const out = new Float32Array(63);
  for (let i = 0; i < 21; i++) {
    out[i * 3] = landmarks[i].x;
    out[i * 3 + 1] = landmarks[i].y;
    out[i * 3 + 2] = landmarks[i].z;
  }
  return out;
}

function distance(a, b) {
  let sum = 0;
  for (let i = 0; i < 63; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return sum;
}

// Only these 7 signs are used by the Jutsu Activator
const ALLOWED_SIGNS = ["Clone", "Rasengan", "Horse", "Tiger", "Boar", "Ox", "Hare", "Monkey"];

// Mutable training data array
let trainingData = []; // { label: string, vec: Float32Array }[]

// Load initial dataset from JSON, filtering to only allowed signs
function loadDataset(dataset) {
  const data = [];
  for (const [sign, samples] of Object.entries(dataset)) {
    if (!ALLOWED_SIGNS.includes(sign)) continue;
    for (const sample of samples) {
      data.push({ label: sign, vec: flatten(sample) });
    }
  }
  return data;
}

trainingData = loadDataset(datasetRaw);

/**
 * Retrain: merge the base dataset with newly collected samples.
 * Returns the new total sample count.
 */
export function retrain(newSamples) {
  // Start from the original dataset
  trainingData = loadDataset(datasetRaw);
  // Add newly collected samples
  for (const [sign, samples] of Object.entries(newSamples)) {
    for (const sample of samples) {
      trainingData.push({ label: sign, vec: flatten(sample) });
    }
  }
  return trainingData.length;
}

export function predict(landmarks, allowedSigns) {
  // Further filter to only the signs needed for the active jutsu
  const data = allowedSigns
    ? trainingData.filter((d) => allowedSigns.includes(d.label))
    : trainingData;

  if (data.length === 0) {
    return { sign: "---", confidence: 0, top3: [], nearestDist: 0, sampleCounts: {} };
  }

  const wrist = landmarks[0];
  const shifted = landmarks.map((lm) => ({
    x: lm.x - wrist.x,
    y: lm.y - wrist.y,
    z: lm.z - wrist.z,
  }));
  const maxDist = Math.max(
    ...shifted.map((lm) => Math.sqrt(lm.x ** 2 + lm.y ** 2 + lm.z ** 2)),
    1e-6
  );
  const normalized = shifted.map((lm) => ({
    x: lm.x / maxDist,
    y: lm.y / maxDist,
    z: lm.z / maxDist,
  }));

  const queryVec = flatten(normalized);

  const distances = new Float64Array(data.length);
  for (let i = 0; i < data.length; i++) {
    distances[i] = distance(queryVec, data[i].vec);
  }

  const indices = Array.from({ length: data.length }, (_, i) => i);
  for (let i = 0; i < K; i++) {
    let minIdx = i;
    for (let j = i + 1; j < indices.length; j++) {
      if (distances[indices[j]] < distances[indices[minIdx]]) {
        minIdx = j;
      }
    }
    [indices[i], indices[minIdx]] = [indices[minIdx], indices[i]];
  }

  const votes = {};
  for (let i = 0; i < K; i++) {
    const label = data[indices[i]].label;
    votes[label] = (votes[label] || 0) + 1;
  }

  // Sort labels by vote count descending for top-3
  const sorted = Object.entries(votes)
    .map(([label, count]) => ({ sign: label, confidence: count / K }))
    .sort((a, b) => b.confidence - a.confidence);

  // Sample counts per sign in the filtered data
  const sampleCounts = {};
  for (const d of data) {
    sampleCounts[d.label] = (sampleCounts[d.label] || 0) + 1;
  }

  // Nearest neighbor distance (squared euclidean — take sqrt for readability)
  const nearestDist = Math.sqrt(distances[indices[0]]);

  return {
    sign: sorted[0].sign,
    confidence: sorted[0].confidence,
    top3: sorted.slice(0, 3),
    nearestDist,
    sampleCounts,
  };
}

export const sampleCount = trainingData.length;
