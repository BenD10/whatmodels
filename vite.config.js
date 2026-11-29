import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import svelteConfig from './svelte.config.js';
import { homeModels, packColumns } from './src/lib/projections.js';

const MODELS_JSON = fileURLToPath(new URL('./src/lib/data/models.json', import.meta.url));

/**
 * `virtual:result-models`: models.json cut to HOME_MODEL_FIELDS
 * ($lib/projections.js) when the bundle is built, for the home tool, which
 * needs every model in the browser but not their notes.
 */
function resultModelsModule() {
  const id = 'virtual:result-models';
  const resolved = '\0' + id;
  return {
    name: 'result-models',
    resolveId(source) {
      if (source === id) return resolved;
    },
    load(source) {
      if (source !== resolved) return;
      this.addWatchFile(MODELS_JSON);
      const packed = packColumns(homeModels(JSON.parse(readFileSync(MODELS_JSON, 'utf8'))));
      // Column by column (smaller gzipped), unpacked once on load. JSON.parse of
      // a string literal parses faster than the same object literal.
      return `import { unpackColumns } from '$lib/projections.js';
export default unpackColumns(JSON.parse(${JSON.stringify(JSON.stringify(packed))}));`;
    },
  };
}

export default defineConfig({
  plugins: [resultModelsModule(), sveltekit()],
  define: {
    // The deploy's base path, always absolute ('' on the custom domain). `base`
    // from $app/paths is relative while prerendering ("..") and absolute URLs
    // such as og:image can't use that. Read through DEPLOY_BASE in $lib/og.js.
    __BASE_PATH__: JSON.stringify(svelteConfig.kit.paths.base),
  },
  test: {
    // Playwright owns tests/e2e (*.spec.js); Vitest runs the unit tests in src
    // and the page-weight budget checker's own tests
    include: ['src/**/*.test.js', 'scripts/perf/**/*.test.js', 'scripts/audit/**/*.test.js']
  }
});
