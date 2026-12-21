import {
  Viewer,
  ImageryLayer,
  UrlTemplateImageryProvider,
  TileMapServiceImageryProvider,
  buildModuleUrl,
  Credit,
  Cartesian3,
  Cartographic,
  Math as CMath,
  Rectangle,
  Color,
  ScreenSpaceEventType,
  Ion,
} from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import './style.css';
import {
  GBIF_MAPS,
  searchTaxa,
  getTaxon,
  getEnglishName,
  getRedList,
  getHabitats,
  getMapCapabilities,
  getCoreRange,
  getOccurrenceFacets,
  getPhotos,
  getWikipedia,
  countryName,
} from './api.js';
import { loadPapers, loadNewFossils, loadRecentlySeen, createNewsLayer, timeAgo } from './news.js';
import { initTime, loadFossilSite, fossilRange, formatAgo, periodAt } from './time.js';

Ion.defaultAccessToken = ''; // no Cesium ion services are used

// ---------- Globe ----------

const satellite = new UrlTemplateImageryProvider({
  url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  maximumLevel: 19,
  credit: new Credit('Imagery © Esri, Maxar, Earthstar Geographics, GIS User Community'),
});

const satelliteLayer = new ImageryLayer(satellite);
const viewer = new Viewer('globe', {
  baseLayer: satelliteLayer,
  baseLayerPicker: false,
  geocoder: false,
  timeline: false,
  animation: false,
  homeButton: false,
  sceneModePicker: false,
  navigationHelpButton: false,
  fullscreenButton: false,
  infoBox: false,
  selectionIndicator: false,
  requestRenderMode: false,
});

// Offline fallback texture shipped with Cesium, underneath the satellite layer.
// Extra views of today's Earth from NASA GIBS: yesterday's satellite pass (real clouds) and city lights.
const gibsDay = new Date(Date.now() - (new Date().getUTCHours() < 14 ? 2 : 1) * 864e5).toISOString().slice(0, 10);
const yesterdayLayer = new ImageryLayer(
  new UrlTemplateImageryProvider({
    url: `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/${gibsDay}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
    maximumLevel: 9,
    credit: new Credit(`NASA GIBS, VIIRS NOAA-20, ${gibsDay}`),
  }),
  { show: false },
);
const nightLayer = new ImageryLayer(
  new UrlTemplateImageryProvider({
    url: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png',
    maximumLevel: 8,
    credit: new Credit('NASA Black Marble'),
  }),
  { show: false },
);
viewer.imageryLayers.add(yesterdayLayer);
viewer.imageryLayers.add(nightLayer);
let baseView = 'clear';
let baseVisible = true;
function applyBase() {
  satelliteLayer.show = baseVisible;
  yesterdayLayer.show = baseVisible && baseView === 'yesterday';
  nightLayer.show = baseVisible && baseView === 'night';
  if (fallbackLayer) fallbackLayer.show = baseVisible;
  // Let clouds and city lights show through the cloud of all-life records.
  if (lifeLayer && !activeTaxon && !yearRange) lifeLayer.alpha = baseView === 'clear' ? 0.8 : 0.45;
  document.querySelectorAll('#views button').forEach((b) => b.classList.toggle('on', b.dataset.view === baseView));
  document.querySelector('#layers').hidden = !baseVisible;
  if (!baseVisible) document.querySelector('#layers-card').hidden = true;
}
document.querySelectorAll('#views button').forEach((b) =>
  b.addEventListener('click', () => {
    baseView = b.dataset.view;
    applyBase();
  }),
);
document.querySelector('#views [data-view="yesterday"]').title = `Satellite picture of ${gibsDay}, with that day's clouds and snow`;

let fallbackLayer = null;
TileMapServiceImageryProvider.fromUrl(buildModuleUrl('Assets/Textures/NaturalEarthII')).then((p) => {
  fallbackLayer = viewer.imageryLayers.addImageryProvider(p, 0);
  fallbackLayer.show = satelliteLayer.show;
});

const scene = viewer.scene;
window.earthOfLife = { viewer }; // handy for debugging in the browser console
scene.globe.enableLighting = false;
scene.globe.showGroundAtmosphere = true;
scene.skyAtmosphere.show = true;
scene.fog.enabled = true;
scene.globe.baseColor = Color.fromCssColorString('#0b1a2e');
scene.screenSpaceCameraController.minimumZoomDistance = 2000;
viewer.cesiumWidget.creditContainer.classList.add('credits');

viewer.camera.setView({ destination: Cartesian3.fromDegrees(15, 20, 22_000_000) });

// Slow spin until the user touches the globe.
let spinning = true;
const stopSpin = () => (spinning = false);
['pointerdown', 'wheel', 'touchstart'].forEach((e) =>
  viewer.canvas.addEventListener(e, stopSpin, { passive: true }),
);
viewer.clock.onTick.addEventListener(() => {
  if (spinning) viewer.camera.rotate(Cartesian3.UNIT_Z, -0.0006);
});

// ---------- Observation layer (GBIF density tiles) ----------

let lifeLayer = null;
let activeTaxon = null;
let activeTaxonName = null;
let yearRange = null; // [from, to] while travelling through recorded history
let lifeVisible = true;
let lifeGroup = 'all'; // 'all', 'off' or a kingdom key: 1 animals, 6 plants, 5 fungi
let lifeStyle = 'dots';

const LIFE_STYLES = {
  dots: { style: 'purpleYellow.point' },
  grid: { style: 'purpleYellow-noborder.poly', bin: 'square', squareSize: '32' },
  heat: { style: 'orangeHeat.point' },
};

function setLifeLayer(taxonKey) {
  // Point styles keep the satellite image visible between records.
  // One species: bright hexagons so that even a few records stand out.
  const params = new URLSearchParams(
    taxonKey
      ? { srs: 'EPSG:3857', style: 'classic-noborder.poly', bin: 'hex', hexPerTile: '110' }
      : { srs: 'EPSG:3857', ...LIFE_STYLES[lifeStyle] },
  );
  const filterKey = taxonKey || (/^\d+$/.test(lifeGroup) ? lifeGroup : null);
  if (filterKey) params.set('taxonKey', filterKey);
  if (yearRange) params.set('year', yearRange.join(','));
  const provider = new UrlTemplateImageryProvider({
    url: `${GBIF_MAPS}/{z}/{x}/{y}@1x.png?${params}`,
    tileWidth: 512,
    tileHeight: 512,
    maximumLevel: 14,
    credit: new Credit('Observations © GBIF.org'),
  });
  const next = viewer.imageryLayers.addImageryProvider(provider);
  next.alpha = taxonKey || yearRange ? 1 : (baseView === 'clear' ? 0.8 : 0.45) * (lifeStyle === 'grid' ? 0.75 : 1);
  next.show = lifeVisible && (taxonKey || lifeGroup !== 'off');
  viewer.imageryLayers.raiseToTop(next);
  if (lifeLayer) viewer.imageryLayers.remove(lifeLayer, true);
  lifeLayer = next;
}
setLifeLayer(null);

const time = initTime(viewer, {
  setYears(range) {
    const same = JSON.stringify(range) === JSON.stringify(yearRange);
    yearRange = range;
    if (!same) setLifeLayer(activeTaxon);
  },
  setLifeVisible(v) {
    lifeVisible = v;
    if (lifeLayer) lifeLayer.show = v && (activeTaxon || lifeGroup !== 'off');
  },
  setSatelliteVisible(v) {
    baseVisible = v;
    applyBase();
  },
  getTaxonName: () => activeTaxonName,
  onModeChange() {
    if (!panel.hidden && placeMarker) {
      panel.hidden = true;
      clearPlaceMarker();
    }
  },
});

// ---------- Layers menu ----------

const layersBtn = document.querySelector('#layers-btn');
const layersCard = document.querySelector('#layers-card');
layersBtn.addEventListener('click', () => {
  layersCard.hidden = !layersCard.hidden;
  layersBtn.setAttribute('aria-expanded', String(!layersCard.hidden));
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#layers')) layersCard.hidden = true;
});
function markOn(sel, attr, val) {
  document.querySelectorAll(`${sel} button`).forEach((b) => b.classList.toggle('on', b.dataset[attr] === String(val)));
}
document.querySelectorAll('#life-group button').forEach((b) =>
  b.addEventListener('click', () => {
    lifeGroup = b.dataset.group;
    markOn('#life-group', 'group', lifeGroup);
    setLifeLayer(activeTaxon);
    updateLegend();
  }),
);
document.querySelectorAll('#life-style button').forEach((b) =>
  b.addEventListener('click', () => {
    lifeStyle = b.dataset.style;
    markOn('#life-style', 'style', lifeStyle);
    if (lifeGroup === 'off') {
      lifeGroup = 'all';
      markOn('#life-group', 'group', 'all');
    }
    setLifeLayer(activeTaxon);
    updateLegend();
  }),
);
function updateLegend() {
  const bar = document.querySelector('.legend-bar');
  if (bar) bar.style.background = lifeStyle === 'heat' ? 'linear-gradient(90deg, #7a2a00, #e8590c, #ffb347, #fff3b0)' : '';
}

// ---------- UI helpers ----------

const $ = (s) => document.querySelector(s);
const panel = $('#panel');
const panelBody = $('#panel-body');
const fmt = new Intl.NumberFormat('en');
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : '');

function openPanel(html, { news = false } = {}) {
  if (!news) newsLayer?.clear();
  panelBody.innerHTML = html;
  panel.hidden = false;
  panel.scrollTop = 0;
}
$('#panel-close').addEventListener('click', () => {
  panel.hidden = true;
  newsLayer.clear();
  clearPlaceMarker();
});

$('#about-btn').addEventListener('click', () => ($('#about').hidden = false));
$('#about').addEventListener('click', (e) => {
  if (e.target.id === 'about' || e.target.hasAttribute('data-close')) $('#about').hidden = true;
});

const RANK_LABEL = {
  kingdom: 'Kingdom', phylum: 'Phylum', class: 'Class', order: 'Order', family: 'Family',
  genus: 'Genus', species: 'Species', subspecies: 'Subspecies',
};

const IUCN = {
  EX: ['Extinct', '#000'], EW: ['Extinct in the wild', '#542344'], CR: ['Critically endangered', '#d81e05'],
  EN: ['Endangered', '#fc7f3f'], VU: ['Vulnerable', '#f9e814'], NT: ['Near threatened', '#cce226'],
  LC: ['Least concern', '#60c659'], DD: ['Data deficient', '#9a9a9a'], NE: ['Not evaluated', '#c1c1c1'],
};

const KINGDOMS = {
  1: ['Animals', '#ff8a5c'], 6: ['Plants', '#6fd36f'], 5: ['Fungi', '#c9a36b'], 3: ['Bacteria', '#5cc8ff'],
  2: ['Archaea', '#9b8cff'], 4: ['Chromista', '#e0d15c'], 7: ['Protozoa', '#ff7ad1'], 8: ['Viruses', '#ff5c7a'],
  0: ['Unclassified', '#888'],
};

// ---------- Search ----------

const input = $('#search-input');
const list = $('#search-results');
let searchCtrl = null;
let searchTimer = null;
let results = [];
let highlighted = -1;

input.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = input.value.trim();
  if (q.length < 2) return hideResults();
  searchTimer = setTimeout(() => runSearch(q), 220);
});

input.addEventListener('keydown', (e) => {
  if (list.hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    highlighted = (highlighted + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
    renderResults();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const r = results[Math.max(0, highlighted)];
    if (r) chooseResult(r);
  } else if (e.key === 'Escape') hideResults();
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search')) hideResults();
});

async function runSearch(q) {
  searchCtrl?.abort();
  searchCtrl = new AbortController();
  list.hidden = false;
  list.innerHTML = '<li class="muted">Searching…</li>';
  try {
    results = await searchTaxa(q, searchCtrl.signal);
    highlighted = results.length ? 0 : -1;
    renderResults();
  } catch (err) {
    if (err.name !== 'AbortError') list.innerHTML = '<li class="muted">Search is unavailable right now.</li>';
  }
}

function renderResults() {
  if (!results.length) {
    list.innerHTML = '<li class="muted">No matching living thing found.</li>';
    return;
  }
  list.innerHTML = results
    .map(
      (r, i) => `<li role="option" data-i="${i}" class="${i === highlighted ? 'hl' : ''}">
        <span class="r-main">${r.common ? esc(r.common) : `<i>${esc(r.canonicalName)}</i>`}</span>
        <span class="r-sub">${r.common ? `<i>${esc(r.canonicalName)}</i> · ` : ''}${esc(RANK_LABEL[r.rank] || r.rank)}${r.kingdom ? ' · ' + esc(r.kingdom) : ''}</span>
      </li>`,
    )
    .join('');
  list.querySelectorAll('li[data-i]').forEach((li) =>
    li.addEventListener('click', () => chooseResult(results[+li.dataset.i])),
  );
}

function hideResults() {
  list.hidden = true;
  highlighted = -1;
}

function chooseResult(r) {
  hideResults();
  input.value = r.common || r.canonicalName;
  input.blur();
  selectTaxon(r.key);
}

// ---------- Species view ----------

let selectToken = 0;

async function selectTaxon(key, { fly = true } = {}) {
  const token = ++selectToken;
  stopSpin();
  clearPlaceMarker();
  activeTaxon = key;
  setLifeLayer(key);
  history.replaceState(null, '', `#taxon=${key}`);
  openPanel('<div class="loading">Loading…</div>');

  const taxon = await getTaxon(key).catch(() => null);
  if (token !== selectToken) return;
  if (!taxon) return openPanel('<p class="muted">Could not load this species. Please try again.</p>');

  const name = taxon.canonicalName || taxon.scientificName;
  activeTaxonName = name;
  time.refreshTaxon({ focus: true });
  $('#active-layer-name').textContent = `Showing records of ${name}`;
  $('#active-layer').hidden = false;

  getCoreRange(key).then((core) => {
    if (fly && core && token === selectToken && !time.isDeepTime()) flyToCore(core);
  });

  const [common, caps, redList, habitats, wiki, fossils] = await Promise.all([
    getEnglishName(key),
    getMapCapabilities(key),
    getRedList(key),
    getHabitats(key),
    getWikipedia([name]),
    fossilRange(name),
  ]);
  if (token !== selectToken) return;
  // Wikipedia's article title is the name most English speakers know.
  const wikiName = wiki?.title?.replace(/ \(.*\)$/, '');
  const displayName = wiki ? (wikiName !== name ? wikiName : null) : common;
  if (displayName) $('#active-layer-name').textContent = `Showing records of ${displayName}`;


  const lineage = ['kingdom', 'phylum', 'class', 'order', 'family', 'genus']
    .filter((r) => taxon[r] && taxon[`${r}Key`] && taxon[`${r}Key`] !== key)
    .map((r) => `<button class="crumb" data-key="${taxon[`${r}Key`]}" title="${RANK_LABEL[r]}">${esc(taxon[r])}</button>`)
    .join('<span class="crumb-sep">›</span>');

  const iucn = redList && IUCN[redList.code];
  // Ask Wikimedia for a 960 px (a standard thumbnail size) copy instead of the (often huge) original.
  const img = safeUrl(
    (wiki?.originalimage?.width > 960 && wiki?.thumbnail?.source?.replace(/\/(\d+)px-/, '/960px-')) ||
      wiki?.originalimage?.source ||
      wiki?.thumbnail?.source,
  );

  openPanel(`
    ${img ? `<div class="hero" style="background-image:url('${esc(img)}')"></div>` : ''}
    <div class="p-pad">
      <div class="rank">${esc(RANK_LABEL[(taxon.rank || '').toLowerCase()] || taxon.rank || '')}</div>
      <h2>${esc(displayName || name)}</h2>
      ${displayName ? `<div class="sci"><i>${esc(name)}</i> ${esc(taxon.authorship || '')}</div>` : `<div class="sci">${esc(taxon.authorship || '')}</div>`}
      <div class="badges">
        ${iucn ? `<span class="badge" style="--c:${iucn[1]}" title="IUCN Red List">${esc(iucn[0])}</span>` : ''}
        ${habitats.map((h) => `<span class="badge plain">${esc(h)}</span>`).join('')}
      </div>
      ${lineage ? `<div class="lineage">${lineage}</div>` : ''}

      <div class="stats">
        <div><b>${caps ? fmt.format(caps.total) : '–'}</b><span>records with location</span></div>
        <div><b id="stat-countries">…</b><span>countries</span></div>
        <div><b>${caps?.minYear ? `${caps.minYear}–${caps.maxYear}` : '–'}</b><span>years recorded</span></div>
      </div>

      ${fossils ? fossilBlock(fossils) : ''}

      ${wiki ? `<p class="extract">${esc(wiki.extract)}</p>
        <a class="more" href="${esc(safeUrl(wiki.content_urls?.desktop?.page))}" target="_blank" rel="noopener">Read more on Wikipedia →</a>` : ''}

      <h3>Where it has been recorded</h3>
      <p class="muted small">The coloured cells on the globe. Brighter means more records.</p>
      <ol id="countries" class="bars"><li class="muted">Loading…</li></ol>

      <h3>Records over time</h3>
      <div id="timeline" class="timeline"><span class="muted">Loading…</span></div>

      <h3>Recent photos from observers</h3>
      <div id="photos" class="photos"><span class="muted">Loading…</span></div>

      <a class="more" href="https://www.gbif.org/species/${key}" target="_blank" rel="noopener">Full data on GBIF →</a>
    </div>
  `);

  panelBody.querySelector('#travel-fossil')?.addEventListener('click', () => {
    time.travelTo((fossils.typical || fossils.first) * 1e6, { focus: true });
  });

  panelBody.querySelectorAll('.crumb').forEach((b) =>
    b.addEventListener('click', () => {
      input.value = b.textContent;
      selectTaxon(+b.dataset.key);
    }),
  );

  // Details that can load after the panel is shown.
  getOccurrenceFacets({ taxonKey: key, hasCoordinate: true }, ['country'], 300)
    .then(({ facets }) => {
      if (token !== selectToken) return;
      const c = facets.COUNTRY || [];
      $('#stat-countries').textContent = fmt.format(c.length);
      renderBars($('#countries'), c.slice(0, 8).map((x) => [countryName(x.name), x.count]));
    })
    .catch(() => token === selectToken && ($('#countries').innerHTML = '<li class="muted">Unavailable</li>'));

  getOccurrenceFacets({ taxonKey: key }, ['year'], 1000)
    .then(({ facets }) => token === selectToken && renderTimeline($('#timeline'), facets.YEAR || []))
    .catch(() => token === selectToken && ($('#timeline').innerHTML = '<span class="muted">Unavailable</span>'));

  getPhotos(key, 8).then((photos) => {
    if (token !== selectToken) return;
    $('#photos').innerHTML = photos.length
      ? photos
          .filter((p) => safeUrl(p.src))
          .map(
            (p) => `<a href="${esc(p.link)}" target="_blank" rel="noopener" title="${esc(`© ${p.by}${p.place ? ' · ' + p.place : ''}${p.year ? ' · ' + p.year : ''}`)}">
              <img loading="lazy" src="${esc(p.src)}" alt="" onerror="this.parentElement.remove()" /></a>`,
          )
          .join('')
      : '<span class="muted">No photos shared yet.</span>';
  });
}

function fossilBlock(f) {
  const ago = formatAgo(f.first * 1e6);
  const period = periodAt(f.first)[1];
  return `<div class="fossil-box">
    <div><b>Oldest known fossil:</b> ${esc(ago)} <span class="muted">(${esc(period)})</span></div>
    ${!f.extant && f.last > 0 ? `<div class="muted small">Last fossil: ${esc(formatAgo(f.last * 1e6))}. This group is extinct.</div>` : ''}
    ${f.typical != null ? `<div class="muted small">Most of its fossils: ${esc(formatAgo(f.typical * 1e6))}</div>` : ''}
    <button id="travel-fossil" type="button" class="travel-btn">⏳ Travel to the time it lived</button>
  </div>`;
}

function renderBars(el, rows) {
  if (!rows.length) {
    el.innerHTML = '<li class="muted">No records yet</li>';
    return;
  }
  const max = Math.max(...rows.map((r) => r[1]));
  el.innerHTML = rows
    .map(
      ([label, n, color]) => `<li><span class="bar-label">${esc(label)}</span>
        <span class="bar"><span style="width:${Math.max(2, (n / max) * 100)}%;${color ? `background:${color}` : ''}"></span></span>
        <span class="bar-n">${fmt.format(n)}</span></li>`,
    )
    .join('');
}

function renderTimeline(el, years) {
  const byDecade = new Map();
  let first = Infinity;
  for (const { name, count } of years) {
    const y = +name;
    if (!y || y < 1700 || y > new Date().getFullYear()) continue;
    const d = Math.floor(y / 10) * 10;
    byDecade.set(d, (byDecade.get(d) || 0) + count);
    first = Math.min(first, d);
  }
  if (!byDecade.size) {
    el.innerHTML = '<span class="muted">No dated records</span>';
    return;
  }
  const last = Math.floor(new Date().getFullYear() / 10) * 10;
  const start = Math.max(first, 1800);
  const decades = [];
  for (let d = start; d <= last; d += 10) decades.push([d, byDecade.get(d) || 0]);
  const max = Math.max(...decades.map((d) => d[1]));
  // Square-root scale so that older, sparser decades stay visible.
  el.innerHTML = `<div class="tl-bars">${decades
    .map(
      ([d, n]) => `<span title="${d}s: ${fmt.format(n)} records" style="height:${n ? Math.max(3, Math.sqrt(n / max) * 100) : 0}%"></span>`,
    )
    .join('')}</div><div class="tl-axis"><span>${start}s</span><span>${last}s</span></div>`;
}

function flyToCore(c) {
  const spread = Math.max(c.latSpread, c.lonSpread * Math.cos((c.lat * Math.PI) / 180), 2);
  const height = Math.min(20_000_000, Math.max(1_500_000, spread * 111_000 * 2.2));
  // Keep the range left of the side panel by aiming the camera a little to the east.
  const lonShift = panel.hidden ? 0 : Math.min(35, (height / 111_000) * 0.3);
  viewer.camera.flyTo({ destination: Cartesian3.fromDegrees(c.lon + lonShift, c.lat, height), duration: 2.2 });
}

function flyToBounds(c) {
  if (c.minLat == null || c.total === 0) return;
  const w = c.maxLng - c.minLng;
  const h = c.maxLat - c.minLat;
  if (w > 200 || h > 120) {
    const lon = (c.minLng + c.maxLng) / 2;
    viewer.camera.flyTo({ destination: Cartesian3.fromDegrees(lon, 15, 20_000_000), duration: 2 });
    return;
  }
  const padW = Math.max(w * 0.15, 1);
  const padH = Math.max(h * 0.15, 1);
  viewer.camera.flyTo({
    destination: Rectangle.fromDegrees(
      Math.max(-180, c.minLng - padW),
      Math.max(-89, c.minLat - padH),
      Math.min(180, c.maxLng + padW),
      Math.min(89, c.maxLat + padH),
    ),
    duration: 2,
  });
}

$('#clear-layer').addEventListener('click', () => {
  selectToken++;
  activeTaxon = null;
  activeTaxonName = null;
  setLifeLayer(null);
  time.refreshTaxon();
  $('#active-layer').hidden = true;
  panel.hidden = true;
  input.value = '';
  history.replaceState(null, '', location.pathname);
});

// ---------- Click a place: what lives here? ----------

let placeMarker = null;
function clearPlaceMarker() {
  if (placeMarker) viewer.entities.remove(placeMarker);
  placeMarker = null;
}

viewer.screenSpaceEventHandler.setInputAction(async (click) => {
  const picked = scene.pick(click.position);
  if (picked?.id?.news) return pickNews(picked.id);
  if (picked?.id?.fossilSite) return showFossilSite(picked.id.fossilSite, picked.id.window);
  if (time.isDeepTime()) return;
  const cart = viewer.camera.pickEllipsoid(click.position, scene.globe.ellipsoid);
  if (!cart) return;
  const c = Cartographic.fromCartesian(cart);
  showPlace(CMath.toDegrees(c.latitude), CMath.toDegrees(c.longitude));
}, ScreenSpaceEventType.LEFT_CLICK);

let placeToken = 0;
async function showPlace(lat, lon) {
  const token = ++placeToken;
  selectToken++; // cancel any species panel loading
  const height = viewer.camera.positionCartographic.height;
  const d = Math.min(8, Math.max(0.02, (height / 111_000) * 0.06));
  const box = {
    s: Math.max(-90, lat - d), n: Math.min(90, lat + d),
    w: Math.max(-180, lon - d), e: Math.min(180, lon + d),
  };

  clearPlaceMarker();
  placeMarker = viewer.entities.add({
    rectangle: {
      coordinates: Rectangle.fromDegrees(box.w, box.s, box.e, box.n),
      material: Color.WHITE.withAlpha(0.08),
      outline: true,
      outlineColor: Color.WHITE,
      height: 0,
    },
  });

  const where = `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`;
  openPanel(`<div class="p-pad"><div class="rank">Place</div><h2>${where}</h2><div class="loading">Looking up life here…</div></div>`);

  const params = {
    decimalLatitude: `${box.s.toFixed(4)},${box.n.toFixed(4)}`,
    decimalLongitude: `${box.w.toFixed(4)},${box.e.toFixed(4)}`,
    hasCoordinate: true,
    hasGeospatialIssue: false,
    taxonKey: activeTaxon || undefined,
    year: yearRange ? yearRange.join(',') : undefined,
  };

  let data;
  try {
    data = await getOccurrenceFacets(params, ['speciesKey', 'kingdomKey', 'country'], 15);
  } catch {
    if (token === placeToken) openPanel('<div class="p-pad"><p class="muted">Could not load data for this place.</p></div>');
    return;
  }
  if (token !== placeToken) return;

  const species = data.facets.SPECIES_KEY || [];
  const kingdoms = (data.facets.KINGDOM_KEY || []).map((k) => [...(KINGDOMS[k.name] || [k.name, '#888']), k.count]);
  const country = (data.facets.COUNTRY || [])[0];
  const area = Math.round((d * 2 * 111) ** 2 * Math.cos((lat * Math.PI) / 180));

  openPanel(`
    <div class="p-pad">
      <div class="rank">Place${country ? ' · ' + esc(countryName(country.name)) : ''}</div>
      <h2>${where}</h2>
      <p class="muted small">Area of about ${fmt.format(area)} km²${activeTaxon ? ', filtered to the selected group' : ''}${yearRange ? `, records from ${yearRange[0]}–${yearRange[1]}` : ''}.</p>
      <div class="stats">
        <div><b>${fmt.format(data.count)}</b><span>observations</span></div>
        <div><b>${species.length >= 15 ? '15+' : species.length}</b><span>species shown</span></div>
      </div>
      ${data.count === 0 ? '<p class="muted">No life has been recorded here yet. The open ocean and remote places are still largely unexplored. Try zooming out and clicking again.</p>' : ''}
      ${kingdoms.length ? '<h3>Kinds of life</h3><ol id="kingdoms" class="bars"></ol>' : ''}
      ${species.length ? '<h3>Most recorded species here</h3><ul id="place-species" class="species-list"></ul>' : ''}
    </div>`);

  if (kingdoms.length) renderBars($('#kingdoms'), kingdoms.map(([label, color, n]) => [label, n, color]));
  if (!species.length) return;

  const ul = $('#place-species');
  ul.innerHTML = species
    .map(
      (s) => `<li data-key="${esc(s.name)}"><span class="thumb"></span>
        <span class="sp-names"><span class="sp-common">…</span><span class="sp-sci"></span></span>
        <span class="sp-n">${fmt.format(s.count)}</span></li>`,
    )
    .join('');

  ul.querySelectorAll('li').forEach(async (li) => {
    const key = +li.dataset.key;
    li.addEventListener('click', () => {
      selectTaxon(key);
      input.value = li.querySelector('.sp-common').textContent;
    });
    const t = await getTaxon(key).catch(() => null);
    if (token !== placeToken || !t) return;
    const sci = t.canonicalName || t.scientificName;
    const common = await getEnglishName(key);
    li.querySelector('.sp-common').textContent = common || sci;
    li.querySelector('.sp-sci').textContent = common ? sci : t.family || '';
    const wiki = await getWikipedia([sci]);
    const thumb = safeUrl(wiki?.thumbnail?.source);
    if (thumb && token === placeToken) li.querySelector('.thumb').style.backgroundImage = `url('${thumb}')`;
  });
}

// ---------- Fossil sites ----------

let fossilToken = 0;
async function showFossilSite(id, win) {
  const token = ++fossilToken;
  placeToken++;
  selectToken++;
  clearPlaceMarker();
  openPanel(`<div class="p-pad"><div class="rank">Fossil site</div><div class="loading">Loading finds…</div></div>`);
  let data;
  try {
    data = await loadFossilSite(id);
  } catch {
    if (token === fossilToken) openPanel('<div class="p-pad"><p class="muted">Could not load this fossil site.</p></div>');
    return;
  }
  if (token !== fossilToken) return;
  const c = data.coll || {};
  const age = c.max_ma != null ? `${formatAgo(+c.max_ma * 1e6)} – ${formatAgo(+c.min_ma * 1e6)}` : '';
  const interval = [c.early_interval, c.late_interval].filter(Boolean).join(' – ');

  const groups = new Map();
  for (const o of data.occs) {
    const g = o.class || o.phylum || 'Other';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(o);
  }
  const groupHtml = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(
      ([g, list]) => `<h3>${esc(g)} <span class="muted">(${list.length})</span></h3>
        <ul class="fossil-list">${list
          .slice(0, 40)
          .map((o) => {
            const nm = o.accepted_name || o.identified_name;
            return `<li><button type="button" class="taxon-link" data-name="${esc(nm)}">${esc(o.identified_name || nm)}</button></li>`;
          })
          .join('')}</ul>`,
    )
    .join('');

  openPanel(`
    <div class="p-pad">
      <div class="rank">Fossil site${c.cc ? ' · found in today\'s ' + esc(countryName(c.cc)) : ''}</div>
      <h2>${esc(c.collection_name || 'Fossil site ' + id)}</h2>
      <div class="sci">${esc(interval)}${age ? ' · ' + esc(age) : ''}</div>
      <div class="badges">
        ${c.environment ? `<span class="badge plain">${esc(c.environment)}</span>` : ''}
        ${c.formation ? `<span class="badge plain">${esc(c.formation)} Formation</span>` : ''}
      </div>
      ${win?.coast ? '<p class="muted small">The dot sits where this place was at that time. Today the rocks lie in a different spot, moved by plate tectonics.</p>' : ''}
      <div class="stats"><div><b>${fmt.format(data.occs.length)}</b><span>finds recorded here</span></div></div>
      ${groupHtml || '<p class="muted">No identified finds listed.</p>'}
      <p class="muted small">Click a name to look it up.</p>
      <a class="more" href="https://paleobiodb.org/classic/displayCollectionDetails?collection_no=${encodeURIComponent(id)}" target="_blank" rel="noopener">Full record in the Paleobiology Database →</a>
    </div>`);

  panelBody.querySelectorAll('.taxon-link').forEach((b) =>
    b.addEventListener('click', async () => {
      const hits = await searchTaxa(b.dataset.name).catch(() => []);
      const exact = hits.find((h) => h.canonicalName?.toLowerCase() === b.dataset.name.toLowerCase()) || hits[0];
      if (exact) {
        input.value = exact.common || exact.canonicalName;
        selectTaxon(exact.key, { fly: false });
      } else {
        window.open(`https://paleobiodb.org/classic/checkTaxonInfo?taxon_name=${encodeURIComponent(b.dataset.name)}`, '_blank', 'noopener');
      }
    }),
  );
}

// ---------- What's new ----------

const newsLayer = createNewsLayer(scene);
const news = { tab: 'paper', data: {} };
const NEWS_TABS = {
  paper: ['New in science', loadPapers, (p) => p.points || []],
  fossil: ['New fossil species', loadNewFossils, (f) => [f]],
  seen: ['Recently seen', loadRecentlySeen, (o) => [o]],
};

$('#news-btn').addEventListener('click', () => {
  if (time.state.mode !== 'today') time.travelTo(0);
  showNews(news.tab);
});

let newsToken = 0;
async function showNews(tab) {
  const token = ++newsToken;
  news.tab = tab;
  selectToken++;
  placeToken++;
  clearPlaceMarker();
  const tabs = Object.entries(NEWS_TABS)
    .map(([k, [label]]) => `<button type="button" class="tab ${k === tab ? 'on' : ''}" data-tab="${k}">${label}</button>`)
    .join('');
  const intro = {
    paper: 'Scientific papers describing living things, newest first. Green dots mark where the described specimens were found.',
    fossil: 'Fossil species described as new to science, added to the Paleobiology Database in the last 30 days. Orange dots mark where they were found.',
    seen: 'Photographed observations from the last two weeks, from people all over the world. Pink dots mark where they were seen.',
  }[tab];
  openPanel(
    `<div class="p-pad"><div class="rank">Updated live</div><h2>What's new</h2>
      <div class="tabs">${tabs}</div><p class="muted small">${intro}</p>
      <div id="news-list"><div class="loading">Loading the latest discoveries…</div></div></div>`,
    { news: true },
  );
  panelBody.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => showNews(b.dataset.tab)));

  const [, loader, getPoints] = NEWS_TABS[tab];
  try {
    if (!news.data[tab]) news.data[tab] = await loader();
  } catch {
    if (token === newsToken) $('#news-list').innerHTML = '<p class="muted">Could not load this feed right now. Please try again later.</p>';
    return;
  }
  if (token !== newsToken) return;
  const items = news.data[tab];
  newsLayer.show(tab, items, getPoints);
  const list = $('#news-list');
  if (!items.length) {
    list.innerHTML = '<p class="muted">Nothing new in this feed right now.</p>';
    return;
  }

  if (tab === 'paper') {
    list.innerHTML = items
      .map(
        (p, i) => `<article class="news-item" data-i="${i}">
          <div class="news-meta">${esc(timeAgo(p.created))}${p.points.length ? ` · ${p.points.length} specimen${p.points.length > 1 ? 's' : ''} on the map` : ''}</div>
          <h4>${esc(p.title)}</h4>
          ${p.taxa.length ? `<div class="fossil-list">${p.taxa.map((t) => `<button type="button" class="taxon-link" data-name="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}
          <div class="news-actions">
            ${p.points.length ? `<button type="button" class="mini-btn" data-fly="${i}">Show on globe</button>` : ''}
            ${p.doi ? `<a class="more" href="https://doi.org/${esc(p.doi.replace(/^doi:/, ''))}" target="_blank" rel="noopener">Read the paper →</a>` : ''}
          </div>
        </article>`,
      )
      .join('');
    list.querySelectorAll('[data-fly]').forEach((b) =>
      b.addEventListener('click', () => flyToPoint(items[+b.dataset.fly].points[0], 4_000_000)),
    );
  } else if (tab === 'fossil') {
    list.innerHTML = items
      .map(
        (f, i) => `<article class="news-item clickable" data-i="${i}">
          <div class="news-meta">${esc(f.group)}${f.interval ? ' · ' + esc(f.interval) : ''} · ${esc(formatAgo(f.ma * 1e6))}</div>
          <h4><i>${esc(f.name)}</i></h4>
          <div class="muted small">${esc(f.collName || '')}</div>
        </article>`,
      )
      .join('');
    list.querySelectorAll('.news-item').forEach((el) =>
      el.addEventListener('click', () => {
        const f = items[+el.dataset.i];
        flyToPoint(f, 3_000_000);
        showFossilSite(f.coll, null);
      }),
    );
  } else {
    list.innerHTML = `<div class="seen-grid">${items
      .map(
        (o, i) => `<button type="button" class="seen" data-i="${i}" title="${esc(`${o.sci} · ${o.country || ''} · ${o.date} · © ${o.by}`)}">
          <img loading="lazy" src="${esc(o.src)}" alt="" onerror="this.closest('.seen').remove()" />
          <span>${esc(o.name)}</span></button>`,
      )
      .join('')}</div>`;
    list.querySelectorAll('.seen').forEach((el) =>
      el.addEventListener('click', () => {
        const o = items[+el.dataset.i];
        input.value = o.name;
        selectTaxon(o.taxonKey);
      }),
    );
  }
  list.querySelectorAll('.taxon-link').forEach((b) =>
    b.addEventListener('click', async () => {
      const hits = await searchTaxa(b.dataset.name).catch(() => []);
      const hit = hits.find((h) => h.canonicalName?.toLowerCase() === b.dataset.name.toLowerCase()) || hits[0];
      if (hit) {
        input.value = hit.common || hit.canonicalName;
        selectTaxon(hit.key);
      }
    }),
  );
}

function pickNews({ news: kind, index }) {
  if (kind === 'fossil') {
    const f = news.data.fossil[index];
    return showFossilSite(f.coll, null);
  }
  if (kind === 'seen') {
    const o = news.data.seen[index];
    input.value = o.name;
    return selectTaxon(o.taxonKey);
  }
  const el = panelBody.querySelector(`.news-item[data-i="${index}"]`);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }
}

function flyToPoint(p, height) {
  if (!p) return;
  const shift = panel.hidden ? 0 : Math.min(30, (height / 111_000) * 0.3);
  viewer.camera.flyTo({ destination: Cartesian3.fromDegrees(p.lon + shift, p.lat, height), duration: 2 });
}

// ---------- First visit ----------

if (!localStorage.getItem('eol-intro-seen') && !location.hash) {
  const intro = $('#intro');
  intro.hidden = false;
  $('#intro-go').addEventListener('click', () => {
    intro.hidden = true;
    localStorage.setItem('eol-intro-seen', '1');
  });
}

// ---------- Deep links ----------

const m = location.hash.match(/taxon=(\d+)/);
if (location.hash === '#new') {
  spinning = false;
  showNews('paper');
} else if (m) {
  spinning = false;
  selectTaxon(+m[1]);
}

window.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement !== input) {
    e.preventDefault();
    input.focus();
  }
});
