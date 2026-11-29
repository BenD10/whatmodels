<script>
  // A page that moved. GitHub Pages can't send a 301, so the old URL is a
  // prerendered stub: a canonical link to the new address, an instant meta
  // refresh (which Google treats as a permanent redirect) and a visible link
  // for anyone whose browser doesn't follow it. No noindex: it would clash with
  // the canonical. Routes using it set `csr = false`, so the stub ships no JS.
  import { base } from '$app/paths';
  import { SITE_NAME } from '$lib/pages.js';
  import { redirectCanonical } from '$lib/redirects.js';

  /** @type {{ to: string, label: string }} to: site path with optional query and #anchor; label: what it is now called */
  let { to, label } = $props();

  // `base` is relative while prerendering (".."), so the refresh works on any host
  let href = $derived(`${base}${to}`);
</script>

<svelte:head>
  <title>Moved: {label} | {SITE_NAME}</title>
  <link rel="canonical" href={redirectCanonical(to)} />
  <meta http-equiv="refresh" content="0; url={href}" />
</svelte:head>

<div class="moved">
  <h1>This page has moved</h1>
  <p>It's now <a {href}>{label}</a>.</p>
</div>

<style>
  .moved {
    color: var(--text-muted);
  }

  h1 {
    font-size: 1.2rem;
    font-weight: 600;
    color: var(--text);
    margin-bottom: 0.5rem;
  }

  a {
    color: var(--accent);
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }
</style>
