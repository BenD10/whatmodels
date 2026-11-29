<script>
  import { base } from '$app/paths';
  import { SITE_NAME, SITE_URL, VRAM_TIERS, gpuShortName, gpuVramLabel, jsonLdScript, tierPath } from '$lib/pages.js';
  import { gpusIndexDescription, gpusIndexHeading, withSiteName } from '$lib/titles.js';
  import OgImage from '$lib/components/OgImage.svelte';

  // From +page.server.js: the fields of gpus.json the list shows
  let { data } = $props();
  let gpus = $derived(data.gpus);

  let title = $derived(gpusIndexHeading(gpus.length));
  let description = $derived(gpusIndexDescription(gpus.length));

  // Manufacturers in gpus.json order, GPUs within each by memory descending
  let byManufacturer = $derived.by(() => {
    const groups = new Map();
    for (const g of gpus) {
      if (!groups.has(g.manufacturer)) groups.set(g.manufacturer, []);
      groups.get(g.manufacturer).push(g);
    }
    const maxVram = (g) => g.vram_gb ?? Math.max(...g.vram_options.map((o) => o.vram_gb));
    for (const list of groups.values()) list.sort((a, b) => maxVram(b) - maxVram(a) || a.name.localeCompare(b.name));
    return [...groups.entries()];
  });

  let jsonLd = $derived({
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title,
    url: `${SITE_URL}/gpus`,
    description,
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_URL },
  });
</script>

<svelte:head>
  <title>{withSiteName(title)}</title>
  <meta name="description" content={description} />
  <link rel="canonical" href="{SITE_URL}/gpus" />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="{SITE_URL}/gpus" />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:site_name" content={SITE_NAME} />
  <meta name="twitter:title" content={title} />
  <meta name="twitter:description" content={description} />
  {@html jsonLdScript(jsonLd)}
</svelte:head>

<OgImage />

<div class="page">
  <h1>{title}</h1>
  <p class="intro">What AI models can your GPU run? Pick it to see every local LLM that runs well or is a tight fit, with max context and tokens/sec. For a custom setup, use the <a href="{base}/">full tool</a>.</p>

  <nav class="tiers" aria-label="Browse by VRAM">
    <span class="tiers-label">Browse by VRAM</span>
    {#each VRAM_TIERS as t}
      <a href="{base}{tierPath(t)}">{t} GB</a>
    {/each}
  </nav>

  {#each byManufacturer as [manufacturer, list]}
    <section>
      <h2>{manufacturer}</h2>
      <ul>
        {#each list as gpu}
          <li>
            <a href="{base}/gpu/{gpu.id}">{gpuShortName(gpu)}</a>
            <span class="mem">{gpuVramLabel(gpu)}</span>
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }

  h1 {
    font-size: 1.4rem;
    font-weight: 700;
  }

  h2 {
    font-size: 0.85rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    margin-bottom: 0.5rem;
  }

  .intro {
    color: var(--text-muted);
    margin-top: -0.75rem;
  }

  /* In muted body text: underline so it isn't told apart by colour alone */
  .intro a {
    text-decoration: underline;
  }

  a {
    color: var(--accent);
    text-decoration: none;
  }

  a:hover {
    text-decoration: underline;
  }

  .tiers {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.85rem;
  }

  .tiers-label {
    color: var(--text-muted);
    font-weight: 500;
    margin-right: 0.25rem;
  }

  .tiers a {
    padding: 0.3rem 0.7rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    transition: border-color 0.15s;
  }

  .tiers a:hover {
    border-color: var(--accent);
    text-decoration: none;
  }

  ul {
    list-style: none;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 0.3rem 1rem;
  }

  li {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.3rem 0;
    font-size: 0.9rem;
    border-bottom: 1px solid var(--border);
  }

  .mem {
    color: var(--text-muted);
    font-size: 0.8rem;
    white-space: nowrap;
  }

  @media (max-width: 600px) {
    h1 {
      font-size: 1.2rem;
    }
  }
</style>
