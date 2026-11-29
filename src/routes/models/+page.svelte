<script>
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { TIGHT_FIT_CONTEXT_K, contextLabel } from '$lib/calculations.js';
  import { SITE_NAME, SITE_URL, jsonLdScript, releasePath } from '$lib/pages.js';
  import { FEED_PATH, namesList } from '$lib/releases.js';
  import { modelsIndexDescription, modelsIndexHeading, withSiteName } from '$lib/titles.js';
  import OgImage from '$lib/components/OgImage.svelte';
  import ReleaseDetails from '$lib/components/ReleaseDetails.svelte';

  // From +page.server.js: one entry per model page, with its minimum VRAM, and
  // the release notes (the newest release in full, earlier ones compact)
  let { data } = $props();
  let models = $derived(data.models);
  let latest = $derived(data.latestRelease);
  let past = $derived(data.pastReleases);

  // Links to an earlier release (/models#2026-10-24, and the old /new/<date>
  // stubs) land inside the collapsed list: open it so the anchor shows
  let pastOpen = $state(false);
  function openTarget() {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id && past.some((r) => r.date === id)) {
      pastOpen = true;
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
    }
  }
  onMount(() => {
    openTarget();
    window.addEventListener('hashchange', openTarget);
    return () => window.removeEventListener('hashchange', openTarget);
  });

  let title = $derived(modelsIndexHeading(models.length));
  let description = $derived(modelsIndexDescription(models.length));

  let jsonLd = $derived({
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title,
    url: `${SITE_URL}/models`,
    description,
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_URL },
  });
</script>

<svelte:head>
  <title>{withSiteName(title)}</title>
  <meta name="description" content={description} />
  <link rel="canonical" href="{SITE_URL}/models" />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="{SITE_URL}/models" />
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
  <p class="intro">How much VRAM does each model need? Pick one to see its file size at each quantization, the smallest GPU that runs it well and its max context. The figure beside each is the minimum VRAM: its smallest quantization with {contextLabel(TIGHT_FIT_CONTEXT_K)} context.</p>
  <p class="whats-new">
    {#if latest.models.length > 0}
      New in the {latest.dateLabel} release:
      <a href="{base}{releasePath(latest.date)}">{namesList(latest.models.map((m) => m.name))}</a>
    {:else}
      <!-- A corrections-only release: link it by its title -->
      Latest data release ({latest.dateLabel}):
      <a href="{base}{releasePath(latest.date)}">{latest.title}</a>
    {/if}
  </p>

  <ul class="models">
    {#each models as m}
      <li>
        <a href="{base}/model/{m.slug}">{m.name}</a>
        <span class="mem">{m.minVramGb.toFixed(1)} GB+</span>
      </li>
    {/each}
  </ul>

  <section id="release-notes" class="notes" aria-labelledby="release-notes-title">
    <h2 id="release-notes-title">Release notes</h2>
    <p class="notes-intro">
      Every data release adds the latest open-weight models and GPUs, and fixes what we got wrong. New releases
      come about every two weeks. Follow along with the <a href="{base}{FEED_PATH}">RSS feed</a>.
    </p>

    <article id={latest.date} class="latest" aria-labelledby="latest-title">
      <p class="date">Latest release · <time datetime={latest.date}>{latest.dateLabel}</time></p>
      <h3 id="latest-title">{latest.title}</h3>
      <p class="summary">{latest.summary}</p>
      <ReleaseDetails release={latest} level={4} />
    </article>

    {#if past.length > 0}
      <details class="past" bind:open={pastOpen}>
        <summary>Earlier releases ({past.length})</summary>
        <ol>
          {#each past as r (r.date)}
            <li id={r.date}>
              <time datetime={r.date}>{r.dateLabel}</time>
              <h3>{r.title}</h3>
              <p>{r.summary}</p>
              <p class="counts">{r.countsLabel}</p>
              {#if r.models.length > 0}
                <p class="added">
                  New models:
                  {#each r.models as m, i (m.slug)}{#if i > 0}{', '}{/if}<a href="{base}/model/{m.slug}">{m.name}</a>{/each}
                </p>
              {/if}
              {#if r.gpus.length > 0}
                <p class="added">
                  New GPUs:
                  {#each r.gpus as g, i (g.id)}{#if i > 0}{', '}{/if}<a href="{base}/gpu/{g.id}">{g.name}</a>{/each}
                </p>
              {/if}
              {#if r.corrections.length > 0}
                <ul class="corrections">
                  {#each r.corrections as c}<li>{c}</li>{/each}
                </ul>
              {/if}
            </li>
          {/each}
        </ol>
      </details>
    {/if}
  </section>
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

  .intro {
    color: var(--text-muted);
    margin-top: -0.75rem;
  }

  .whats-new {
    margin-top: -0.75rem;
    font-size: 0.85rem;
  }

  .whats-new a {
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  a {
    color: var(--accent);
    text-decoration: none;
  }

  a:hover {
    text-decoration: underline;
  }

  .models {
    list-style: none;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 0.3rem 1rem;
  }

  .models li {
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

  .notes {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    margin-top: 0.75rem;
    scroll-margin-top: 1rem;
  }

  h2 {
    font-size: 1.15rem;
    font-weight: 700;
  }

  h3 {
    font-size: 1rem;
    font-weight: 600;
  }

  .notes-intro,
  .summary,
  .past p {
    max-width: 70ch;
  }

  .notes-intro {
    margin-top: -0.5rem;
    color: var(--text-muted);
  }

  /* Links in body text are underlined, not told apart by colour alone */
  .notes a {
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  .latest {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: 1.25rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: rgba(0, 0, 0, 0.2);
    scroll-margin-top: 1rem;
  }

  .latest h3 {
    margin-top: -0.6rem;
    font-size: 1.1rem;
  }

  .date,
  time {
    font-size: 0.8rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--accent);
  }

  .past summary {
    cursor: pointer;
    font-weight: 600;
    padding: 0.5rem 0;
  }

  .past ol {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
  }

  .past ol > li {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 0.9rem 0.5rem;
    border-bottom: 1px solid var(--border);
    scroll-margin-top: 1rem;
  }

  .past ol > li:target {
    background: var(--accent-dim);
    border-radius: var(--radius-sm);
  }

  .past p,
  .corrections {
    font-size: 0.88rem;
  }

  .past .counts {
    color: var(--text-muted);
    font-size: 0.82rem;
  }

  .corrections {
    padding-left: 1.2rem;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }

  @media (max-width: 600px) {
    h1 {
      font-size: 1.2rem;
    }

    .latest {
      padding: 1rem;
    }
  }
</style>
