import { defineConfig } from 'vite';
import { cpSync, existsSync } from 'node:fs';

// Cesium needs its workers, assets and widgets served as static files.
const src = 'node_modules/cesium/Build/Cesium';
for (const dir of ['Workers', 'ThirdParty', 'Assets', 'Widgets']) {
  const dest = `public/cesium/${dir}`;
  if (!existsSync(dest)) cpSync(`${src}/${dir}`, dest, { recursive: true });
}

export default defineConfig({
  base: './',
  define: { CESIUM_BASE_URL: JSON.stringify('./cesium') },
  build: { chunkSizeWarningLimit: 6000 },
});
