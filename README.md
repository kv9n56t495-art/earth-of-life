# Earth of Life

An interactive 3D globe of life on Earth, built only from real, open scientific data.

**Live site:** https://kv9n56t495-art.github.io/earth-of-life/

## What it does

- Shows a 3D satellite globe with billions of real observations of living things (animals, plants, fungi, microbes) from [GBIF](https://www.gbif.org).
- Search any species or group by common or scientific name. The globe then shows only where it has been recorded, and a panel shows its picture, description, Red List status, habitats, family tree, countries, records over time and recent photos.
- Click anywhere on the globe to see what lives there.

## Roadmap

1. ✅ The living Earth today, with species search
2. Time slider back to the formation of Earth (historical records, fossils from the Paleobiology Database, moving continents)
3. Daily "newly discovered" updates
4. Polish: oceans, atmosphere, mobile

## Data and credits

- Occurrences, taxonomy and Red List categories: GBIF.org
- Descriptions and pictures: Wikipedia
- Satellite imagery: Esri, Maxar, Earthstar Geographics, GIS user community
- 3D engine: [CesiumJS](https://cesium.com/platform/cesiumjs/)

## Development

```bash
npm install
npm run dev
```

Every push to `main` is built and published to GitHub Pages automatically.
