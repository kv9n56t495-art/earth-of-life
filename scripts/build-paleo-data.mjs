// Builds the deep-time data for the time slider:
//  - fossil sites (Paleobiology Database collections) for each time window,
//    moved to where they were at that time (GPlates Web Service, Merdith et al. 2021 plate model)
//  - ancient coastlines for each window (same model, so fossils and continents line up)
// Usage: node scripts/build-paleo-data.mjs <outDir>
// Coastline files that already exist are kept (they never change).

import { mkdir, writeFile, access } from 'node:fs/promises';

const OUT = process.argv[2] || 'public/data';
const MODEL = 'MERDITH2021'; // 0–1000 million years
const PBDB = 'https://paleobiodb.org/data1.2';
const GWS = 'https://gws.gplates.org';

// Time windows in millions of years ago.
const windows = [
  [0, 0.0117, 'Holocene'],
  [0.0117, 0.129, 'Late Pleistocene'],
  [0.129, 0.774, 'Middle Pleistocene'],
  [0.774, 2.58, 'Early Pleistocene'],
  [2.58, 5.333, 'Pliocene'],
];
for (let t = 5; t < 100; t += 5) windows.push([Math.max(t, 5.333), t + 5]);
for (let t = 100; t < 1000; t += 10) windows.push([t, t + 10]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchRetry(url, opts = {}, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(120_000) });
      if (r.ok) return r;
      console.warn(`HTTP ${r.status} ${url.slice(0, 120)}`);
    } catch (e) {
      console.warn(`${e.message} ${url.slice(0, 120)}`);
    }
    await sleep(2000 * (i + 1));
  }
  throw new Error(`failed: ${url}`);
}
const exists = (p) => access(p).then(() => true, () => false);
const r2 = (x) => Math.round(x * 100) / 100;

const MARINE = /marine|reef|shelf|basin|slope|lagoon|offshore|shoreface|carbonate|peritidal|deep|submarine|estuar|delta|coastal|tidal|bay|open|platform|ramp/i;
const LAND = /terrestrial|fluvial|lacustrine|lake|cave|fissure|eolian|dune|swamp|mire|channel|floodplain|levee|crevasse|alluvial|spring|pond|glacial|soil|tar|karst|wet|savanna|forest/i;
function envCode(env) {
  if (!env) return 'u';
  if (LAND.test(env)) return 't';
  if (MARINE.test(env)) return 'm';
  return 'u';
}

async function reconstruct(lon, lat, time) {
  const out = new Array(lon.length).fill(null);
  const CHUNK = 1500;
  for (let i = 0; i < lon.length; i += CHUNK) {
    const pts = [];
    for (let j = i; j < Math.min(lon.length, i + CHUNK); j++) pts.push(lon[j], lat[j]);
    const body = new URLSearchParams({ points: pts.join(','), time: String(time), model: MODEL, return_null_points: '' });
    const r = await fetchRetry(`${GWS}/reconstruct/reconstruct_points/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const j = await r.json();
    j.coordinates.forEach((c, k) => (out[i + k] = c));
  }
  return out;
}

// Keep a coastline light: drop points closer than ~0.2° to the previous one.
function simplifyRing(ring) {
  const out = [];
  let px = 1e9, py = 1e9;
  for (const [x, y] of ring) {
    if (Math.abs(x - px) + Math.abs(y - py) < 0.2) continue;
    out.push(r2(x), r2(y));
    px = x; py = y;
  }
  return out.length >= 8 ? out : null;
}

async function coastlines(time) {
  const file = `${OUT}/coast/${time}.json`;
  if (await exists(file)) return `coast/${time}.json`;
  const r = await fetchRetry(`${GWS}/reconstruct/coastlines/?time=${time}&model=${MODEL}`);
  const gj = await r.json();
  const polys = [];
  for (const f of gj.features || []) {
    const g = f.geometry;
    if (!g) continue;
    const list = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const p of list) {
      const ring = simplifyRing(p[0]);
      if (ring) polys.push(ring);
    }
  }
  await writeFile(file, JSON.stringify(polys));
  return `coast/${time}.json`;
}

async function fossils(id, from, to, recon) {
  const url = `${PBDB}/colls/list.json?min_ma=${from}&max_ma=${to}&show=loc,env&vocab=pbdb&limit=all`;
  const r = await fetchRetry(url);
  const j = await r.json();
  const recs = (j.records || []).filter((c) => c.lng != null && c.lat != null);
  const ids = recs.map((c) => +c.collection_no);
  let lon = recs.map((c) => +c.lng);
  let lat = recs.map((c) => +c.lat);
  if (recon !== null) {
    const moved = await reconstruct(lon, lat, recon);
    lon = moved.map((c) => (c ? c[0] : null));
    lat = moved.map((c) => (c ? c[1] : null));
  }
  const keep = lon.map((x, i) => x !== null && lat[i] !== null);
  const pick = (arr) => arr.filter((_, i) => keep[i]);
  const data = {
    id: pick(ids),
    lon: pick(lon).map(r2),
    lat: pick(lat).map(r2),
    n: pick(recs.map((c) => +c.n_occs || 1)),
    env: pick(recs.map((c) => envCode(c.environment))).join(''),
  };
  await writeFile(`${OUT}/fossils/${id}.json`, JSON.stringify(data));
  return data.id.length;
}

await mkdir(`${OUT}/coast`, { recursive: true });
await mkdir(`${OUT}/fossils`, { recursive: true });

const index = [];
let next = 0;
async function worker() {
  while (next < windows.length) {
    const i = next++;
    const [from, to, label] = windows[i];
    const mid = (from + to) / 2;
    const present = to <= 5.333;
    const recon = present ? null : Math.round(mid);
    const id = `w${String(i).padStart(3, '0')}`;
    const coast = present ? null : await coastlines(recon);
    const count = await fossils(id, from, to, recon);
    index[i] = { id, from, to, label: label || null, recon, coast, fossils: `fossils/${id}.json`, count };
    console.log(`${id} ${from}-${to} Ma: ${count} fossil sites${coast ? ', coastlines ' + recon + ' Ma' : ''}`);
  }
}
await Promise.all([worker(), worker(), worker()]);
await writeFile(`${OUT}/index.json`, JSON.stringify({ generated: new Date().toISOString(), model: MODEL, windows: index }));
console.log('done');
