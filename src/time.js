// The time machine: a slider from today back to the formation of the Earth.
//
//  today            all GBIF records
//  1600 – today     GBIF records from a window of years
//  ~11,700 years –  fossil sites from the Paleobiology Database. Older than
//  1 billion years  5 million years they sit on ancient continents (GPlates,
//                   Merdith et al. 2021), prepared daily into /data.
//  older            the early Earth, shown as clearly labelled phases

import {
  Color,
  PointPrimitiveCollection,
  Cartesian3,
  SingleTileImageryProvider,
  Rectangle,
  NearFarScalar,
  Cartographic,
} from 'cesium';

const NOW = new Date().getFullYear();
const AGE_OF_EARTH = 4.54e9; // years
const FIRST_GBIF_YEAR = 1600;
const DATA = './data';

// ---------- Geological time ----------

// Start of each unit in million years ago, youngest first.
const PERIODS = [
  [0.0117, 'Holocene', 'Since the last ice age. Farming, cities and written history all fit in this sliver of time.'],
  [2.58, 'Quaternary · Pleistocene', 'Ice ages come and go. Mammoths, giant ground sloths and early humans roam the land.'],
  [5.333, 'Neogene · Pliocene', 'The climate cools, grasslands spread and our early ancestors start walking upright in Africa.'],
  [23.03, 'Neogene · Miocene', 'Grasses spread across the continents; apes, whales and modern-looking mammals diversify.'],
  [66, 'Paleogene', 'After the dinosaurs: mammals and birds quickly fill the empty world. The first primates appear.'],
  [145, 'Cretaceous', 'Dinosaurs at their peak, the first flowering plants. It ends with the asteroid impact 66 million years ago.'],
  [201.4, 'Jurassic', 'Giant sauropods, the first birds. The supercontinent Pangaea starts to break apart.'],
  [251.9, 'Triassic', 'Life recovers from the worst mass extinction ever. The first dinosaurs and mammals appear.'],
  [298.9, 'Permian', 'All land joins into Pangaea. It ends with the "Great Dying", when about 90 % of species vanished.'],
  [358.9, 'Carboniferous', 'Vast swamp forests (today\'s coal), giant insects and the first reptiles.'],
  [419.2, 'Devonian', 'The "age of fishes". The first forests and the first four-legged animals step onto land.'],
  [443.8, 'Silurian', 'The first plants and arthropods colonise the land. Coral reefs spread in warm seas.'],
  [485.4, 'Ordovician', 'Life explodes in the oceans: reefs, trilobites, the first jawless fish.'],
  [538.8, 'Cambrian', 'The Cambrian explosion: almost all major animal groups appear within a few million years.'],
  [635, 'Ediacaran', 'The first large, soft-bodied multicellular organisms live on the sea floor.'],
  [720, 'Cryogenian', '"Snowball Earth": ice may have covered almost the entire planet. Life survives in the oceans.'],
  [1000, 'Tonian', 'The supercontinent Rodinia. Simple algae and the first animal ancestors evolve in the sea.'],
  [1600, 'Mesoproterozoic', 'Red and green algae appear. Sex evolves. Life is still small and lives in water.'],
  [2500, 'Paleoproterozoic', 'Bacteria fill the air with oxygen (the Great Oxidation Event). The first complex cells appear.'],
  [4000, 'Archean', 'The first life: single-celled microbes build stromatolite mats in shallow seas.'],
  [4540, 'Hadean', 'The Earth forms from dust and rock around the young Sun. A huge impact creates the Moon.'],
];

// How the planet looked before plate models are available (older than 1 billion years).
const PHASES = [
  [1000, '#1b4a6b', 'Oceans and a few continents whose exact shape is unknown.'],
  [2050, '#1b4a6b', 'Oceans and a few continents whose exact shape is unknown.'],
  [2400, '#c9dde6', 'Huronian glaciation: the planet is largely frozen.'],
  [3500, '#25525a', 'Oceans rich in iron; microbial mats in the shallows.'],
  [4000, '#2a3b52', 'The first oceans under a hazy sky.'],
  [4400, '#3a2a28', 'A dark, cooling crust with the first water.'],
  [4540, '#8a2a08', 'A glowing, molten surface.'],
];

export function periodAt(ma) {
  for (const p of PERIODS) if (ma <= p[0]) return p;
  return PERIODS[PERIODS.length - 1];
}

// ---------- Slider mapping ----------
// Piecewise scale so each chapter of Earth's story gets room on the slider:
// recorded history, the last ice ages, the age of fossils and the early Earth.
// [position 0..1 (0 = today), years ago, interpolation]
const ANCHORS = [
  [0, 0],
  [0.2, NOW - FIRST_GBIF_YEAR, 'lin'],
  [0.3, 1e4, 'log'],
  [0.45, 5e6, 'log'],
  [0.85, 1e9, 'lin'],
  [1, AGE_OF_EARTH, 'lin'],
];

export function sliderToYearsAgo(s) {
  const p = Math.min(1, Math.max(0, s / 1000));
  for (let i = 1; i < ANCHORS.length; i++) {
    const [p1, y1, how] = ANCHORS[i];
    const [p0, y0] = ANCHORS[i - 1];
    if (p <= p1) {
      const f = (p - p0) / (p1 - p0);
      return how === 'log' ? 10 ** (Math.log10(y0) + f * (Math.log10(y1) - Math.log10(y0))) : y0 + f * (y1 - y0);
    }
  }
  return AGE_OF_EARTH;
}

export function yearsAgoToSlider(ya) {
  ya = Math.min(AGE_OF_EARTH, Math.max(0, ya));
  for (let i = 1; i < ANCHORS.length; i++) {
    const [p1, y1, how] = ANCHORS[i];
    const [p0, y0] = ANCHORS[i - 1];
    if (ya <= y1) {
      const f = how === 'log' ? (Math.log10(ya) - Math.log10(y0)) / (Math.log10(y1) - Math.log10(y0)) : (ya - y0) / (y1 - y0);
      return (p0 + f * (p1 - p0)) * 1000;
    }
  }
  return 1000;
}

export function formatAgo(ya) {
  if (ya < 1) return 'Today';
  if (ya <= NOW - FIRST_GBIF_YEAR) return `Year ${NOW - Math.round(ya)}`;
  if (ya < 1e4) return `${fmtNum(Math.round(ya / 100) * 100)} years ago`;
  if (ya < 1e6) return `${fmtNum(Math.round(ya / 1000))} thousand years ago`;
  if (ya < 1e9) return `${fmtSig(ya / 1e6)} million years ago`;
  return `${fmtSig(ya / 1e9)} billion years ago`;
}
const fmtNum = (n) => new Intl.NumberFormat('en').format(n);
const fmtSig = (n) => (n >= 100 ? fmtNum(Math.round(n)) : n >= 10 ? n.toFixed(0) : n.toFixed(1).replace(/\.0$/, ''));

function historicWindow(ya) {
  const year = NOW - Math.round(ya);
  const width = Math.min(25, Math.max(5, Math.round(ya * 0.1)));
  return [Math.max(FIRST_GBIF_YEAR, year - width), year];
}

const ENV_COLOR = { m: Color.fromCssColorString('#4fd8ff'), t: Color.fromCssColorString('#ffb347'), u: Color.fromCssColorString('#f2f2f2') };

// ---------- Time machine ----------

export function initTime(viewer, hooks) {
  const scene = viewer.scene;
  const $ = (s) => document.querySelector(s);
  const slider = $('#time-slider');
  const label = $('#time-label');
  const sub = $('#time-sub');
  const eraTitle = $('#era-title');
  const eraText = $('#era-text');
  const legend = $('#legend-body');

  const fossilPoints = scene.primitives.add(new PointPrimitiveCollection());
  let landLayer = null;
  let landKey = null;
  let index = null;
  const cache = new Map();

  const state = { ya: 0, mode: 'today', years: null, window: null, fossils: null, taxonCollections: null };

  const loadJSON = (path) => {
    if (!cache.has(path)) {
      const p = fetch(`${DATA}/${path}`).then((r) => {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      });
      p.catch(() => cache.delete(path));
      cache.set(path, p);
    }
    return cache.get(path);
  };
  const indexReady = loadJSON('index.json')
    .then((j) => (index = j.windows))
    .catch(() => (index = null));

  // Ticks under the slider.
  const ticks = [
    [0, 'Today'], [NOW - 1900, '1900'], [NOW - 1700, '1700'], [1e4, '10k yrs'], [1e6, '1M'],
    [66e6, '66M'], [252e6, '252M'], [539e6, '539M'], [1e9, '1B'], [2.4e9, '2.4B'], [4.54e9, '4.5B'],
  ];
  $('#time-ticks').innerHTML = ticks
    .map(([ya, t]) => `<button type="button" data-ya="${ya}" style="left:${100 - yearsAgoToSlider(ya) / 10}%">${t}</button>`)
    .join('');
  document.querySelectorAll('#time-ticks button').forEach((b) =>
    b.addEventListener('click', () => travelTo(+b.dataset.ya)),
  );

  // The slider runs from the past (left) to today (right).
  const readSlider = () => sliderToYearsAgo(1000 - +slider.value);
  let loadTimer = null;
  slider.addEventListener('input', () => {
    stopPlay();
    update(readSlider(), false);
  });

  function travelTo(ya, { focus = false } = {}) {
    if (focus) focusNext = true;
    stopPlay();
    slider.value = String(1000 - yearsAgoToSlider(ya));
    update(ya, true);
  }

  // Play: run forward in time towards today.
  let playTimer = null;
  const playBtn = $('#time-play');
  function stopPlay() {
    clearInterval(playTimer);
    playTimer = null;
    playBtn.textContent = '▶';
    playBtn.title = 'Play: travel forward through time';
  }
  playBtn.addEventListener('click', () => {
    if (playTimer) return stopPlay();
    if (+slider.value >= 1000) slider.value = '0';
    playBtn.textContent = '❚❚';
    playBtn.title = 'Pause';
    playTimer = setInterval(() => {
      const v = Math.min(1000, +slider.value + 2);
      slider.value = String(v);
      update(readSlider(), false);
      if (v >= 1000) stopPlay();
    }, 120);
  });

  function update(ya, immediate) {
    state.ya = ya;
    const ma = ya / 1e6;
    label.textContent = formatAgo(ya);
    slider.setAttribute('aria-valuetext', label.textContent);
    document.body.dataset.timeMode = modeFor(ya);

    const [, name, text] = ya < 1 ? [0, 'Today', 'Billions of real observations, shared by scientists, museums and nature lovers.'] : ya <= NOW - FIRST_GBIF_YEAR ? [0, 'Recorded history', 'Observations with a date: museum specimens, expedition notes and, later, citizen science.'] : periodAt(ma);
    eraTitle.textContent = name;
    eraText.textContent = text;

    clearTimeout(loadTimer);
    loadTimer = setTimeout(() => apply(ya), immediate ? 0 : 200);
  }

  function modeFor(ya) {
    if (ya < 1) return 'today';
    if (ya <= NOW - FIRST_GBIF_YEAR) return 'historic';
    if (ya <= 1e9) return 'fossil';
    return 'early';
  }

  async function apply(ya) {
    const mode = modeFor(ya);
    const prevMode = state.mode;
    state.mode = mode;

    if (mode === 'today' || mode === 'historic') {
      state.years = mode === 'historic' ? historicWindow(ya) : null;
      sub.textContent = state.years ? `Records from ${state.years[0]}–${state.years[1]}` : 'All records';
      setPaleo(false);
      fossilPoints.removeAll();
      state.fossils = null;
      state.window = null;
      hooks.setYears(state.years);
      hooks.setLifeVisible(true);
      legendFor(mode);
      if (prevMode !== mode) hooks.onModeChange?.(mode);
      return;
    }

    hooks.setLifeVisible(false);

    if (mode === 'early') {
      fossilPoints.removeAll();
      state.fossils = null;
      state.window = null;
      setPaleo(true, null, phaseColor(ya / 1e6));
      const phase = PHASES.find((p) => ya / 1e6 <= p[0]) || PHASES[PHASES.length - 1];
      sub.textContent = `Artist's impression: ${phase[2]} No fossil sites to show.`;
      legendFor('early');
      if (prevMode !== mode) hooks.onModeChange?.(mode);
      return;
    }

    // Fossil mode
    await indexReady;
    if (!index) {
      sub.textContent = 'Fossil data is being prepared. Please check back in a little while.';
      setPaleo(true, null, '#173f5f');
      legendFor('fossil');
      return;
    }
    const ma = ya / 1e6;
    const win = index.find((w) => ma >= w.from && ma <= w.to) || index[index.length - 1];
    if (state.window?.id === win.id && state.mode === mode) {
      sub.textContent = windowText(win);
      return;
    }
    state.window = win;
    sub.textContent = `${windowText(win)} · loading…`;
    try {
      const [fossils, coast] = await Promise.all([
        loadJSON(win.fossils),
        win.coast ? loadJSON(win.coast) : Promise.resolve(null),
      ]);
      if (state.window !== win) return;
      setPaleo(!!win.coast, coast, '#173f5f');
      state.fossils = fossils;
      drawFossils();
      sub.textContent = windowText(win);
      legendFor('fossil');
      hooks.onModeChange?.(mode);
      refreshTaxon();
    } catch {
      sub.textContent = `${windowText(win)} · could not load fossil data`;
    }
  }

  function windowText(win) {
    const r = (x) => (x < 1 ? `${fmtNum(Math.round(x * 1000))} thousand` : `${fmtSig(x)} million`);
    return `${fmtNum(win.count)} fossil sites dated ${r(win.from)}–${r(win.to)} years ago${win.coast ? ', on the continents of that time' : ''}`;
  }

  function phaseColor(ma) {
    const p = PHASES.find((x) => ma <= x[0]) || PHASES[PHASES.length - 1];
    return p[1];
  }

  // Ancient world: hide the satellite image, paint the ancient land as a texture.
  function setPaleo(on, coast, ocean) {
    hooks.setSatelliteVisible(!on);
    scene.globe.baseColor = Color.fromCssColorString(on ? ocean : '#0b1a2e');
    scene.globe.showGroundAtmosphere = !on;
    const key = on && coast ? state.window?.coast : null;
    if (key === landKey) return;
    landKey = key;
    if (!key || !coast) {
      if (landLayer) viewer.imageryLayers.remove(landLayer, true);
      landLayer = null;
      return;
    }
    const url = paintLand(coast, ocean);
    SingleTileImageryProvider.fromUrl(url, { rectangle: Rectangle.MAX_VALUE }).then((provider) => {
      if (landKey !== key) return;
      const next = viewer.imageryLayers.addImageryProvider(provider);
      if (landLayer) viewer.imageryLayers.remove(landLayer, true);
      landLayer = next;
    });
  }

  function paintLand(coast, ocean) {
    const W = 4096, H = 2048;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = ocean;
    g.fillRect(0, 0, W, H);
    // Shallow seas around the land, then the land itself.
    const path = new Path2D();
    for (const ring of coast) {
      for (let i = 0; i < ring.length; i += 2) {
        const x = ((ring[i] + 180) / 360) * W;
        const y = ((90 - ring[i + 1]) / 180) * H;
        if (i === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
      }
      path.closePath();
    }
    g.strokeStyle = 'rgba(90, 170, 200, 0.55)';
    g.lineWidth = 10;
    g.lineJoin = 'round';
    g.stroke(path);
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#6f7f55');
    grad.addColorStop(0.12, '#7d8a5a');
    grad.addColorStop(0.35, '#9a8656');
    grad.addColorStop(0.5, '#a88f5c');
    grad.addColorStop(0.65, '#9a8656');
    grad.addColorStop(0.88, '#7d8a5a');
    grad.addColorStop(1, '#6f7f55');
    g.fillStyle = grad;
    g.fill(path, 'nonzero');
    return c.toDataURL('image/png');
  }

  function drawFossils() {
    fossilPoints.removeAll();
    const f = state.fossils;
    if (!f) return;
    const only = state.taxonCollections;
    for (let i = 0; i < f.id.length; i++) {
      if (only && !only.has(f.id[i])) continue;
      const env = f.env[i];
      fossilPoints.add({
        position: Cartesian3.fromDegrees(f.lon[i], f.lat[i], 1000),
        color: ENV_COLOR[env] || ENV_COLOR.u,
        pixelSize: Math.min(11, 3 + Math.log2(f.n[i] + 1)) + (only ? 3 : 0),
        outlineColor: Color.BLACK.withAlpha(0.5),
        outlineWidth: 1,
        scaleByDistance: new NearFarScalar(1e6, 1.4, 2e7, 0.8),
        id: { fossilSite: f.id[i], window: state.window },
      });
    }
    scene.primitives.raiseToTop(fossilPoints);
  }

  // Selected group (e.g. "Felidae") in deep time: only its fossil sites.
  let taxonToken = 0;
  let focusNext = false;
  async function refreshTaxon({ focus = false } = {}) {
    if (focus) focusNext = true;
    const token = ++taxonToken;
    const name = hooks.getTaxonName?.();
    if (!name || state.mode !== 'fossil' || !state.window) {
      focusNext = false;
      if (state.taxonCollections) {
        state.taxonCollections = null;
        drawFossils();
      }
      return;
    }
    const w = state.window;
    try {
      const r = await fetch(
        `https://paleobiodb.org/data1.2/occs/list.json?base_name=${encodeURIComponent(name)}&min_ma=${w.from}&max_ma=${w.to}&vocab=pbdb&limit=5000`,
      ).then((x) => x.json());
      if (token !== taxonToken) return;
      state.taxonCollections = new Set((r.records || []).map((o) => +o.collection_no));
      drawFossils();
      const n = fossilPoints.length;
      if (n && focusNext) {
        focusNext = false;
        let x = 0, y = 0, z = 0;
        for (let i = 0; i < n; i++) {
          const p = fossilPoints.get(i).position;
          x += p.x; y += p.y; z += p.z;
        }
        const c = Cartographic.fromCartesian(new Cartesian3(x / n, y / n, z / n));
        viewer.camera.flyTo({
          destination: Cartesian3.fromRadians(c.longitude + (document.querySelector('#panel').hidden ? 0 : 0.35), c.latitude, 14_000_000),
          duration: 2,
        });
      }
      sub.textContent = n
        ? `${fmtNum(n)} fossil sites of ${name} in this time window`
        : `No fossils of ${name} known from this time window`;
    } catch {
      /* keep all sites */
    }
  }

  function legendFor(mode) {
    if (mode === 'fossil') {
      legend.innerHTML = `<div class="legend-row"><span class="sw" style="background:#4fd8ff"></span>sea<span class="sw" style="background:#ffb347"></span>land<span class="sw" style="background:#f2f2f2"></span>unknown</div>
        <div class="legend-hint">Each dot is a fossil site. Click one to see what was found there.</div>`;
    } else if (mode === 'early') {
      legend.innerHTML = `<div class="legend-hint">No fossils survive from this time. Colours are an illustration, not data.</div>`;
    } else {
      legend.innerHTML = `<div class="legend-row"><span>fewer</span><span class="legend-bar"></span><span>more observations</span></div>
        <div class="legend-hint">Drag to rotate · scroll to zoom · click anywhere to see what lives there</div>`;
    }
  }
  legendFor('today');

  return {
    state,
    travelTo,
    refreshTaxon,
    isDeepTime: () => state.mode === 'fossil' || state.mode === 'early',
  };
}

// ---------- Fossil site details ----------

export async function loadFossilSite(id) {
  const [coll, occs] = await Promise.all([
    fetch(`https://paleobiodb.org/data1.2/colls/single.json?id=${id}&show=loc,env,time,strat,ref&vocab=pbdb`).then((r) => r.json()),
    fetch(`https://paleobiodb.org/data1.2/occs/list.json?coll_id=${id}&show=class&vocab=pbdb&limit=200`).then((r) => r.json()),
  ]);
  return { coll: coll.records?.[0], occs: occs.records || [] };
}

export async function fossilRange(name) {
  try {
    const r = await fetch(
      `https://paleobiodb.org/data1.2/taxa/single.json?name=${encodeURIComponent(name)}&show=app&vocab=pbdb`,
    ).then((x) => x.json());
    const t = r.records?.[0];
    if (!t || t.firstapp_max_ma == null) return null;
    // The typical age of its fossils, to travel to a time when it was common.
    let typical = null;
    try {
      const o = await fetch(
        `https://paleobiodb.org/data1.2/occs/list.json?base_name=${encodeURIComponent(name)}&vocab=pbdb&limit=3000`,
      ).then((x) => x.json());
      const ages = (o.records || []).map((r) => (+r.max_ma + +r.min_ma) / 2).filter((a) => a > 0).sort((a, b) => a - b);
      if (ages.length) typical = ages[Math.floor(ages.length / 2)];
    } catch {
      /* fall back to the oldest fossil */
    }
    return {
      first: +t.firstapp_max_ma,
      last: +(t.lastapp_min_ma ?? 0),
      typical,
      extant: t.is_extant === 'extant' || t.is_extant === 1,
    };
  } catch {
    return null;
  }
}
