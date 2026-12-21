// "What's new": live feeds of fresh discoveries, loaded straight from the sources,
// so they are as current as the databases themselves.
//  - New in science: the latest taxonomic papers, published daily on GBIF by Plazi
//  - New fossil species: fossils entered into the Paleobiology Database in the last 30 days
//  - Recently seen: photographed observations from the last two weeks

import { Color, Cartesian3, PointPrimitiveCollection, NearFarScalar } from 'cesium';

const GBIF = 'https://api.gbif.org/v1';
const PLAZI = '7ce8aef0-9e92-11dc-8738-b8a03c50a862';
const NEW_TAXA = /new (species|genus|genera|taxa|taxon|subspecies)|sp\. ?nov|spp\. ?nov|gen\. ?nov|n\. ?sp\.|descri(ption|bed)|discover|unknown|first record|revision/i;

const COLORS = {
  paper: Color.fromCssColorString('#7CFFB2'),
  fossil: Color.fromCssColorString('#ffb347'),
  seen: Color.fromCssColorString('#ff6fb5'),
};

const isoDaysAgo = (d) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
const json = (u) => fetch(u).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))));

export async function loadPapers() {
  const r = await json(`${GBIF}/organization/${PLAZI}/publishedDataset?limit=80`);
  const papers = (r.results || [])
    .filter((d) => NEW_TAXA.test(d.title))
    .slice(0, 18)
    .map((d) => ({
      key: d.key,
      title: d.title,
      created: d.created,
      doi: d.doi,
      citation: d.citation?.text,
    }));
  // Where the described animals and plants were collected (type localities).
  await Promise.all(
    papers.map(async (p) => {
      try {
        const o = await json(`${GBIF}/occurrence/search?datasetKey=${p.key}&hasCoordinate=true&limit=60`);
        p.points = (o.results || []).map((x) => ({
          lon: x.decimalLongitude,
          lat: x.decimalLatitude,
          name: x.scientificName,
          taxonKey: x.taxonKey,
          type: x.typeStatus?.[0],
          country: x.country,
        }));
        p.taxa = [...new Set((o.results || []).map((x) => x.species || x.scientificName).filter(Boolean))].slice(0, 6);
      } catch {
        p.points = [];
        p.taxa = [];
      }
    }),
  );
  return papers;
}

export async function loadNewFossils() {
  const r = await json(
    `https://paleobiodb.org/data1.2/occs/list.json?all_records&occs_created_after=${isoDaysAgo(30)}&show=coords,class,coll&vocab=pbdb&limit=5000`,
  );
  const seen = new Map();
  for (const o of r.records || []) {
    if (!/n\. ?(gen|sp)\./.test(o.identified_name || '')) continue;
    const name = o.accepted_name || o.identified_name.replace(/ n\. .*$/, '');
    if (seen.has(name)) continue;
    seen.set(name, {
      name,
      label: o.identified_name,
      group: o.class || o.phylum || '',
      interval: [o.early_interval, o.late_interval].filter(Boolean).join(' – '),
      ma: (+o.max_ma + +o.min_ma) / 2,
      lon: +o.lng,
      lat: +o.lat,
      coll: +o.collection_no,
      collName: o.collection_name,
    });
  }
  return [...seen.values()].filter((f) => Number.isFinite(f.lon) && Number.isFinite(f.lat)).slice(0, 60);
}

export async function loadRecentlySeen() {
  const r = await json(
    `${GBIF}/occurrence/search?eventDate=${isoDaysAgo(14)},${isoDaysAgo(0)}&hasCoordinate=true&hasGeospatialIssue=false&mediaType=StillImage&limit=120`,
  );
  const out = [];
  const species = new Set();
  for (const o of r.results || []) {
    const img = (o.media || []).find((m) => m.type === 'StillImage' && /^https:/.test(m.identifier || ''));
    if (!img || !o.speciesKey || species.has(o.speciesKey)) continue;
    species.add(o.speciesKey);
    out.push({
      lon: o.decimalLongitude,
      lat: o.decimalLatitude,
      name: o.vernacularName || o.species,
      sci: o.species,
      taxonKey: o.speciesKey,
      date: o.eventDate?.slice(0, 10),
      country: o.country,
      src: img.identifier.replace(/\/original\.(jpe?g|png)$/i, '/medium.$1'),
      by: img.rightsHolder || img.creator || o.recordedBy || '',
      link: `https://www.gbif.org/occurrence/${o.key}`,
    });
    if (out.length >= 48) break;
  }
  return out;
}

export function createNewsLayer(scene) {
  const points = scene.primitives.add(new PointPrimitiveCollection());
  return {
    show(kind, items, getPoints) {
      points.removeAll();
      items.forEach((item, i) => {
        for (const p of getPoints(item)) {
          if (!Number.isFinite(p.lon) || !Number.isFinite(p.lat)) continue;
          points.add({
            position: Cartesian3.fromDegrees(p.lon, p.lat, 2000),
            color: COLORS[kind],
            pixelSize: 9,
            outlineColor: Color.BLACK.withAlpha(0.7),
            outlineWidth: 2,
            scaleByDistance: new NearFarScalar(1e6, 1.3, 2e7, 0.8),
            id: { news: kind, index: i },
          });
        }
      });
      scene.primitives.raiseToTop(points);
    },
    clear() {
      points.removeAll();
    },
  };
}

export function timeAgo(iso) {
  const d = Math.round((Date.now() - new Date(iso).getTime()) / 864e5);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
}
