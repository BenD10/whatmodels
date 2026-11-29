import adapter from '@sveltejs/adapter-static';

const dev = process.argv.includes('dev');

/** @type {import('@sveltejs/kit').Config} */
const config = {
  kit: {
    adapter: adapter({
      pages: 'build',
      assets: 'build',
      fallback: undefined,
      precompress: false,
      strict: true
    }),
    paths: {
      base: dev ? '' : process.env.BASE_PATH || ''
    },
    // Inline stylesheets under 1.25 KB into the page's <head> instead of linking
    // them: each would otherwise be one more render-blocking request for about
    // 0.5 KiB gzipped. Lazily loaded components (the home tool's results) get
    // their CSS linked up front too, so this keeps the first paint's request
    // count down. Bigger files stay linked and cached across pages.
    inlineStyleThreshold: 1250
  }
};

export default config;
