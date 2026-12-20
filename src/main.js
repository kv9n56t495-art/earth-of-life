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

Ion.defaultAccessToken = ''; // no Cesium ion services are used

// ---------- Globe ----------

const satellite = new UrlTemplateImageryProvider({
  url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  maximumLevel: 19,
  credit: new Credit('Imagery © Esri, Maxar, Earthstar Geographics, GIS User Community'),
});

const viewer = new Viewer('globe', {
  baseLayer: new ImageryLayer(satellite),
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
TileMapServiceImageryProvider.fromUrl(buildModuleUrl('Assets/Textures/NaturalEarthII')).then((p) => {
  viewer.imageryLayers.addImageryProvider(p, 0);
});

const scene = viewer.scene;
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

function setLifeLayer(taxonKey) {
  // Point styles keep the satellite image visible between records.
  // One species: bright hexagons so that even a few records stand out.
  const params = new URLSearchParams(
    taxonKey
      ? { srs: 'EPSG:3857', style: 'classic-noborder.poly', bin: 'hex', hexPerTile: '110' }
      : { srs: 'EPSG:3857', style: 'purpleYellow.point' },
  );
  if (taxonKey) params.set('taxonKey', taxonKey);
  const provider = new UrlTemplateImageryProvider({
    url: `${GBIF_MAPS}/{z}/{x}/{y}@1x.png?${params}`,
    tileWidth: 512,
    tileHeight: 512,
    maximumLevel: 14,
    credit: new Credit('Observations © GBIF.org'),
  });
  const next = viewer.imageryLayers.addImageryProvider(provider);
  next.alpha = taxonKey ? 1 : 0.8;
  if (lifeLayer) viewer.imageryLayers.remove(lifeLayer, true);
  lifeLayer = next;
}
setLifeLayer(null);

// ---------- UI helpers ----------

const $ = (s) => document.querySelector(s);
const panel = $('#panel');
const panelBody = $('#panel-body');
const fmt = new Intl.NumberFormat('en');
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : '');

function openPanel(html) {
  panelBody.innerHTML = html;
  panel.hidden = false;
  panel.scrollTop = 0;
}
$('#panel-close').addEventListener('click', () => {
  panel.hidden = true;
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
  $('#active-layer-name').textContent = `Showing records of ${name}`;
  $('#active-layer').hidden = false;

  getCoreRange(key).then((core) => {
    if (fly && core && token === selectToken) flyToCore(core);
  });

  const [common, caps, redList, habitats, wiki] = await Promise.all([
    getEnglishName(key),
    getMapCapabilities(key),
    getRedList(key),
    getHabitats(key),
    getWikipedia([name]),
  ]);
  if (token !== selectToken) return;
  const displayName = common || (wiki && wiki.title !== name ? wiki.title : null);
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
  setLifeLayer(null);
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
      <p class="muted small">Area of about ${fmt.format(area)} km²${activeTaxon ? ', filtered to the selected group' : ''}.</p>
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

// ---------- Deep links ----------

const m = location.hash.match(/taxon=(\d+)/);
if (m) {
  spinning = false;
  selectTaxon(+m[1]);
}

window.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement !== input) {
    e.preventDefault();
    input.focus();
  }
});
