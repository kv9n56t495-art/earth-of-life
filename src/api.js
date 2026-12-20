// Thin wrappers around the open data APIs the site uses.
// GBIF: https://techdocs.gbif.org/en/openapi/
// Wikipedia REST: https://en.wikipedia.org/api/rest_v1/

export const GBIF = 'https://api.gbif.org/v1';
export const GBIF_MAPS = 'https://api.gbif.org/v2/map/occurrence/density';
export const BACKBONE = 'd7dddbf4-2cf0-4f39-9b2a-bb099caae36c';

const cache = new Map();

async function getJSON(url, { signal } = {}) {
  if (cache.has(url)) return cache.get(url);
  const p = fetch(url, { signal }).then((r) => {
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.json();
  });
  cache.set(url, p);
  p.catch(() => cache.delete(url));
  return p;
}

const qs = (o) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v]]))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

/** Search species and higher groups by scientific or common name. */
export async function searchTaxa(q, signal) {
  const [wikiTaxa, suggest, vernacular] = await Promise.all([
    withTimeout(searchWikipediaTaxa(q, signal), 6000).catch(() => []),
    getJSON(`${GBIF}/species/suggest?${qs({ q, datasetKey: BACKBONE, limit: 8 })}`, { signal }).catch(() => []),
    getJSON(
      `${GBIF}/species/search?${qs({ q, datasetKey: BACKBONE, qField: 'VERNACULAR', status: 'ACCEPTED', limit: 12 })}`,
      { signal },
    )
      .then((r) => r.results || [])
      .catch(() => []),
  ]);

  const seen = new Map();
  const labels = new Set();
  const add = (t, common) => {
    const key = t.acceptedKey || t.nubKey || t.key;
    const label = `${common || ''}|${t.canonicalName || t.scientificName}`.toLowerCase();
    const commonLabel = common ? common.toLowerCase() : null;
    if (!key || seen.has(key) || labels.has(label) || (commonLabel && labels.has(commonLabel))) return;
    labels.add(label);
    if (commonLabel) labels.add(commonLabel);
    seen.set(key, {
      key,
      scientificName: t.accepted || t.canonicalName || t.scientificName,
      canonicalName: t.canonicalName || t.scientificName,
      rank: (t.rank || '').toLowerCase(),
      common,
      kingdom: t.kingdom,
      klass: t.class,
    });
  };

  const ql = q.trim().toLowerCase();
  // Common-name hits whose English name matches best come first.
  const scored = vernacular
    .map((t) => {
      const names = (t.vernacularNames || []).filter((v) => !v.language || v.language === 'eng');
      const exact = names.find((v) => v.vernacularName.toLowerCase() === ql);
      const starts = names.find((v) => v.vernacularName.toLowerCase().startsWith(ql));
      const any = names.find((v) => v.vernacularName.toLowerCase().includes(ql));
      const hit = exact || starts || any;
      const score = (exact ? 3 : starts ? 2 : any ? 1 : 0) + (t.rank === 'SPECIES' ? 0.5 : 0);
      return { t, name: hit?.vernacularName, score };
    })
    .filter((x) => x.score >= 1)
    .sort((a, b) => b.score - a.score);

  const sciExact = suggest.filter((t) => (t.canonicalName || '').toLowerCase() === ql);
  sciExact.forEach((t) => add(t));
  wikiTaxa.forEach((t) => add(t, t.common));
  scored.slice(0, 6).forEach(({ t, name }) => add(t, titleCase(name)));
  suggest.forEach((t) => add(t));
  return [...seen.values()].slice(0, 10);
}

/**
 * Common names are best resolved through Wikipedia, whose search ranks the
 * well-known meaning first ("lion" -> Panthera leo). Wikidata then maps each
 * article to its GBIF taxon key (property P846).
 */
async function searchWikipediaTaxa(q, signal) {
  const wp = 'https://en.wikipedia.org/w/api.php?action=query&origin=*&format=json&formatversion=2&redirects=1&prop=pageprops&ppprop=wikibase_item';
  const [prefix, full] = await Promise.all([
    getJSON(`${wp}&generator=prefixsearch&gpslimit=10&gpssearch=${encodeURIComponent(q)}`, { signal }),
    getJSON(`${wp}&generator=search&gsrlimit=10&gsrsearch=${encodeURIComponent(q)}`, { signal }),
  ]);
  const pages = [];
  const seenQ = new Set();
  const take = (r, prio) =>
    (r?.query?.pages || []).forEach((p) => {
      const qid = p.pageprops?.wikibase_item;
      if (qid && !seenQ.has(qid)) {
        seenQ.add(qid);
        pages.push({ qid, title: p.title, order: prio * 100 + (p.index ?? 50) });
      }
    });
  take(prefix, 0);
  take(full, 1);
  if (!pages.length) return [];

  const gbifByQ = new Map();
  await Promise.all(
    pages.slice(0, 14).map((p) =>
      getJSON(
        `https://www.wikidata.org/w/api.php?action=wbgetclaims&format=json&origin=*&property=P846&entity=${p.qid}`,
        { signal },
      )
        .then((r) => {
          const v = r.claims?.P846?.[0]?.mainsnak?.datavalue?.value;
          if (v) gbifByQ.set(p.qid, v);
        })
        .catch(() => {}),
    ),
  );

  const hits = pages
    .filter((p) => gbifByQ.has(p.qid))
    .sort((a, b) => a.order - b.order)
    .slice(0, 6);
  const taxa = await Promise.all(
    hits.map((p) =>
      getJSON(`${GBIF}/species/${gbifByQ.get(p.qid)}`, { signal })
        .then((t) => ({ ...t, common: p.title.replace(/ \(.*\)$/, '') }))
        .catch(() => null),
    ),
  );
  return taxa
    .filter(Boolean)
    .map((t) => ({ ...t, common: t.common.toLowerCase() === (t.canonicalName || '').toLowerCase() ? undefined : t.common }));
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

function titleCase(s) {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const getTaxon = (key) => getJSON(`${GBIF}/species/${key}`);

export async function getEnglishName(key) {
  try {
    const r = await getJSON(`${GBIF}/species/${key}/vernacularNames?limit=100`);
    const eng = (r.results || []).filter((v) => v.language === 'eng');
    if (!eng.length) return null;
    // The most frequently used spelling across sources wins.
    const counts = new Map();
    for (const v of eng) {
      const n = v.vernacularName.trim();
      const k = n.toLowerCase();
      counts.set(k, { n, c: (counts.get(k)?.c || 0) + 1 });
    }
    const best = [...counts.values()].sort((a, b) => b.c - a.c)[0].n;
    return titleCase(best);
  } catch {
    return null;
  }
}

export async function getRedList(key) {
  try {
    const r = await getJSON(`${GBIF}/species/${key}/iucnRedListCategory`);
    return r && r.category ? r : null;
  } catch {
    return null;
  }
}

export async function getHabitats(key) {
  try {
    const r = await getJSON(`${GBIF}/species/${key}/speciesProfiles?limit=50`);
    const out = new Set();
    for (const p of r.results || []) {
      if (p.marine) out.add('Marine');
      if (p.freshwater) out.add('Freshwater');
      if (p.terrestrial) out.add('Land');
      if (p.extinct) out.add('Extinct');
      if (p.habitat) out.add(titleCase(String(p.habitat).toLowerCase()));
    }
    return [...out].slice(0, 6);
  } catch {
    return [];
  }
}

/** Bounding box, total count and year range of records, from the GBIF maps API. */
export async function getMapCapabilities(taxonKey) {
  try {
    return await getJSON(`${GBIF_MAPS}/capabilities.json?${qs({ taxonKey })}`);
  } catch {
    return null;
  }
}

/**
 * Where most records are: the median position of a sample of records.
 * Unlike a bounding box, a median ignores a few far-away zoo or museum records.
 */
export async function getCoreRange(taxonKey) {
  try {
    const r = await getJSON(
      `${GBIF}/occurrence/search?${qs({ taxonKey, hasCoordinate: true, hasGeospatialIssue: false, occurrenceStatus: 'PRESENT', limit: 300 })}`,
    );
    const pts = (r.results || []).filter((o) => o.decimalLatitude != null);
    if (pts.length < 3) return null;
    const q = (arr, f) => {
      const a = [...arr].sort((x, y) => x - y);
      return a[Math.min(a.length - 1, Math.floor(f * a.length))];
    };
    const lats = pts.map((o) => o.decimalLatitude);
    const lons = pts.map((o) => o.decimalLongitude);
    return {
      lat: q(lats, 0.5), lon: q(lons, 0.5),
      latSpread: q(lats, 0.85) - q(lats, 0.15),
      lonSpread: q(lons, 0.85) - q(lons, 0.15),
    };
  } catch {
    return null;
  }
}

export async function getOccurrenceFacets(params, facets, facetLimit = 20, signal) {
  const r = await getJSON(
    `${GBIF}/occurrence/search?${qs({ ...params, limit: 0, facet: facets, facetLimit, facetMincount: 1 })}`,
    { signal },
  );
  const byField = {};
  for (const f of r.facets || []) byField[f.field] = f.counts;
  return { count: r.count, facets: byField };
}

export async function getPhotos(taxonKey, limit = 8) {
  try {
    const r = await getJSON(
      `${GBIF}/occurrence/search?${qs({ taxonKey, mediaType: 'StillImage', limit, hasCoordinate: true })}`,
    );
    const out = [];
    for (const o of r.results || []) {
      const m = (o.media || []).find((x) => x.type === 'StillImage' && x.identifier);
      if (!m) continue;
      out.push({
        // iNaturalist serves smaller copies next to the original.
        src: m.identifier.replace(/\/original\.(jpe?g|png)$/i, '/medium.$1'),
        by: m.rightsHolder || m.creator || o.recordedBy || 'unknown',
        license: m.license || o.license || '',
        place: [o.locality, o.countryCode && countryName(o.countryCode)].filter(Boolean).join(', '),
        year: o.year,
        link: `https://www.gbif.org/occurrence/${o.key}`,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function getWikipedia(titles) {
  for (const title of titles.filter(Boolean)) {
    try {
      const r = await getJSON(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}?redirect=true`,
      );
      if (r && r.type !== 'disambiguation' && r.extract) return r;
    } catch {
      /* try next title */
    }
  }
  return null;
}

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
export function countryName(code) {
  try {
    return regionNames.of(code);
  } catch {
    return code;
  }
}
