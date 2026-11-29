// Page-weight budgets, checked by check-budgets.js against the static build.
//
// Sizes are gzipped bytes of what a first-time visitor downloads before the
// page can render and hydrate. If a budget fails for a change you mean to
// make, raise the number here in the same PR and say why in the PR
// description; that keeps every increase deliberate and reviewed.
//
// Re-baselined on 2026-11-28 (perf/page-data-server-loads), when the landing
// pages moved their data into +page.server.js loads: models.json and gpus.json
// no longer ship in their JS; each page's slice is inlined in its HTML, and
// the home tool imports models.json cut to the fields it reads
// (virtual:result-models, $lib/projections.js). Budgets are the new size plus
// 10-15% headroom: room for data releases and a small feature, not for a new
// dependency or a data file imported into a page's JS again.
//
// Largest page per route, gzipped KiB, before -> after:
//   route         JS            HTML          JS + HTML
//   home          72.6 -> 64.1   4.2 ->  4.2  76.8 -> 68.3
//   gpu/[slug]    69.8 -> 53.7  14.3 -> 19.6  84.1 -> 73.3
//   vram/[size]   70.1 -> 53.9  14.9 -> 20.6  84.9 -> 74.6
//   model/[slug]  64.3 -> 48.7   7.0 -> 10.8  71.3 -> 59.5
//   data          62.6 -> 47.2   7.2 ->  7.2  69.8 -> 54.4
//   models        55.6 -> 42.6   5.0 ->  6.5  60.6 -> 49.1
//   gpus          44.9 -> 43.0   4.8 ->  6.1  49.7 -> 49.1
//   primer        43.7 -> 44.3   5.1 ->  5.1  (SvelteKit's client code for
//   privacy       43.4 -> 44.0   4.8 ->  4.8   server-loaded data, +0.6 KiB)
// Per data release: the slimmed model rows cost about 0.02 KiB gzipped each,
// in the HTML of every GPU page and in the home tool's results chunk (loaded
// on demand, so not in the home budget).
//
// 2026-11-29: Svelte 5.57 -> 5.59 added ~4.5 KiB to every page's runtime.
// The budgets stayed; the pages shed code instead. Rules that keep it so:
//   - code that runs only at prerender lives in $lib/server (page facts,
//     descriptions, OG cards, release views); SvelteKit won't bundle it;
//   - build-time text (titles, descriptions, JSON-LD) comes from the load;
//   - site.js and format.js import nothing (src/lib/site.test.js);
//   - the home answer is a lazy chunk ($lib/homeResults.js).

const KiB = 1024;

export const budgets = {
  // Every prerendered page must belong to a route, so a new route can't ship
  // without a budget. Keys are paths relative to build/.
  routes: {
    home: 'index.html',
    'gpu/[slug]': /^gpu\/[^/]+\.html$/,
    // Moved pages: prerendered redirect stubs (Redirect.svelte), no client JS
    stub: /^(vram\/[^/]+|new\/[^/]+|data\/index|about)\.html$/,
    'model/[slug]': /^model\/[^/]+\.html$/,
    models: 'models.html',
    gpus: 'gpus.html',
    primer: 'primer.html',
    privacy: 'privacy.html',
  },

  defaults: {
    jsGzip: 50 * KiB, // the Svelte + SvelteKit runtime alone is about 44 KiB
    cssGzip: 8 * KiB,
    htmlGzip: 10 * KiB,
    jsFiles: 22, // preloaded + imported modules; catches a chunk explosion
    blockingStylesheets: 5, // render-blocking <link rel=stylesheet> in <head>
  },

  perRoute: {
    home: { jsGzip: 72 * KiB },
    'gpu/[slug]': { jsGzip: 60 * KiB, htmlGzip: 22 * KiB },
    stub: { jsGzip: 1 * KiB, cssGzip: 3 * KiB, htmlGzip: 4 * KiB, jsFiles: 0 },
    'model/[slug]': { jsGzip: 55 * KiB, htmlGzip: 12 * KiB },
    // Took in the /data/ docs and the About page on 2026-11-29: 46.2 -> 53.2 KiB JS (its prose
    // is in the component), 5.1 -> 10.7 KiB HTML. /data/ alone had 49.0 / 53 KiB.
    primer: { jsGzip: 56 * KiB, htmlGzip: 12 * KiB },
    // Took in What's new (11 pages) as its release notes on 2026-11-29: 7.0 -> 12.1 KiB HTML
    models: { jsGzip: 48 * KiB, htmlGzip: 14 * KiB },
  },

  // Any image shown with <img> on a page (raw bytes; images don't gzip). The
  // header logo is the LCP element on most pages, so this is an LCP budget.
  imageBytes: 24 * KiB,
  // Each prerendered Open Graph card (1200x630 PNG). Not loaded by visitors,
  // but social sites fetch them and large ones get dropped. Largest today 72.6 KiB.
  ogImageBytes: 100 * KiB,
  // Each file in static/, copied to the site root as-is. Largest: logo.png 74.6 KiB,
  // which stays as the OG renderer's source.
  staticFileBytes: 100 * KiB,
  // Class of the LCP <img> (the header logo): must be fetchpriority="high" and not lazy
  lcpImage: 'logo',

  // Known failures with a fix on the way. Each turns its failures into warnings;
  // `only` limits the exemption to the known offender so a new one still fails.
  // Delete an entry once its fix merges (the check prints a note when it's stale).
  pending: {},
};
