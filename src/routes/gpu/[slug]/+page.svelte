<script>
  import { base } from '$app/paths';
  import { afterNavigate } from '$app/navigation';
  import { APPLE_ULTRA_BANDWIDTH_EFFICIENCY, bucketModels, gpuConfigs, isAppleUltra, summarizeResults, topModelsByScore } from '$lib/calculations.js';
  import { contextLabel, tokLabel } from '$lib/format.js';
  import { gpuDescription, modelItemListLd } from '$lib/pages.js';
  import { SITE_NAME, SITE_URL, breadcrumbLd, gpuShortName, gpuVramLabel, indefiniteArticle, jsonLdScript, memOptionIndex, modelSlug, toolQuery } from '$lib/site.js';
  import { gpuCard, gpuOgPath } from '$lib/og.js';
  import { tierTarget } from '$lib/redirects.js';
  import ModelResults from '$lib/components/ModelResults.svelte';
  import NotifySignup from '$lib/components/NotifySignup.svelte';
  import AmazonButton from '$lib/components/AmazonButton.svelte';
  import AffiliateDisclosure from '$lib/components/AffiliateDisclosure.svelte';
  import OgImage from '$lib/components/OgImage.svelte';

  // From +page.server.js: the GPU, model rows for the results, and the facts that don't depend on the memory option
  let { data } = $props();

  let gpu = $derived(data.gpu);
  let models = $derived(data.models);
  let shortName = $derived(gpuShortName(gpu));
  let configs = $derived(gpuConfigs(gpu));

  // Multi-config GPUs prerender with the largest memory option selected
  let selectedMemIdx = $state(null);
  let config = $derived(configs.find((c) => c.memIdx === selectedMemIdx) ?? configs.at(-1));
  // `?mem=<GB>` opens on that option; read in the browser, as prerendering has no query string
  afterNavigate(({ to }) => {
    selectedMemIdx = memOptionIndex(gpu, to?.url.searchParams.get('mem') ?? null);
  });

  let sortBy = $state('mmlu');

  let results = $derived(bucketModels(models, config.vram, config.bandwidth, null, null));
  // One status per model, so "N more are a tight fit" never recounts models that run well
  let counts = $derived(summarizeResults(results).counts);
  let runsWell = $derived(counts.fits);

  // Next GPUs up by VRAM, with how many models each runs well
  let upgrades = $derived(data.upgrades);
  let runsTight = $derived(counts.tight);
  let bestGeneral = $derived(topModelsByScore(results.fits, 'mmlu_score'));
  let bestCoding = $derived(topModelsByScore(results.fits, 'swe_bench_score'));

  let path = $derived(`/gpu/${gpu.id}`);
  let title = $derived(`What AI models can ${indefiniteArticle(shortName)} ${shortName} (${gpuVramLabel(gpu)}) run?`);

  // Meta description and preview image use the prerendered (largest) config so they are stable
  let pageFacts = $derived(data.pageFacts);
  let description = $derived(gpuDescription(gpu, pageFacts));
  let ogAlt = $derived(gpuCard(gpu, pageFacts).alt);

  let jsonLd = $derived({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        name: title,
        url: `${SITE_URL}${path}`,
        description,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_URL },
      },
      breadcrumbLd([
        { name: SITE_NAME, path: '/' },
        { name: 'GPUs', path: '/gpus' },
        { name: gpu.name, path },
      ]),
      // Same results and order as the page's "runs well" list (MMLU-Pro, best first); omitted when nothing runs well
      modelItemListLd(`Best local AI models for the ${shortName}${configs.length > 1 ? ` (${config.vram} GB)` : ''}`, results.fits),
    ].filter(Boolean),
  });
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <link rel="canonical" href="{SITE_URL}{path}" />

  <!-- Open Graph -->
  <meta property="og:type" content="website" />
  <meta property="og:url" content="{SITE_URL}{path}" />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:site_name" content={SITE_NAME} />

  <!-- Twitter Card -->
  <meta name="twitter:title" content={title} />
  <meta name="twitter:description" content={description} />

  <!-- Structured Data -->
  {@html jsonLdScript(jsonLd)}
</svelte:head>

{#snippet pickList(picks, scoreKey, scoreName)}
  {#if picks.length > 0}
    <ol>
      {#each picks as m}
        <li>
          <a href="{base}/model/{modelSlug(m.name)}" class="pick-name">{m.name}</a>
          <span class="badge quant">{m.quantization}</span>
          <span class="pick-meta">
            {contextLabel(m.maxCtxK)} context{#if m.tokPerSec != null}{' '}· {tokLabel(m.tokPerSec)}{/if}
            · {scoreName} {m[scoreKey]}
          </span>
        </li>
      {/each}
    </ol>
  {:else}
    <p class="muted">None of the models that run well here has a published {scoreName} score yet. See the full list below.</p>
  {/if}
{/snippet}

<OgImage path={gpuOgPath(gpu)} alt={ogAlt} />

<article class="page">
  <nav class="crumbs" aria-label="Breadcrumb">
    <a href="{base}/gpus">GPUs</a> <span aria-hidden="true">/</span> {gpu.manufacturer}
  </nav>

  <header>
    <h1>{title}</h1>
    <p class="intro">
      The {gpu.name} has <strong>{config.vram} GB</strong> of {configs.length > 1 ? 'unified memory' : 'VRAM'}{#if config.peakBandwidth != null}{' '}and
        <strong>{config.peakBandwidth} GB/s</strong> memory bandwidth{#if isAppleUltra(gpu)}{' '}(speeds below assume {Math.round(APPLE_ULTRA_BANDWIDTH_EFFICIENCY * 100)}% of it, the share llama.cpp reaches on dual-die Ultra chips){/if}{/if}.
      <strong>{runsWell}</strong> models run well on it{#if runsTight > 0}{' '}and <strong>{runsTight}</strong> more are a tight fit{/if}.
      <a class="tier-link" href="{base}{tierTarget(config.vram)}">Other {config.vram} GB options →</a>
    </p>
  </header>

  {#if configs.length > 1}
    <div class="configs" role="group" aria-label="Memory configuration">
      <span class="configs-label">Memory</span>
      {#each configs as c}
        <button class:active={c === config} aria-pressed={c === config} onclick={() => (selectedMemIdx = c.memIdx)}>{c.vram} GB</button>
      {/each}
    </div>
  {/if}

  <div class="cta-row">
    <!-- Carries the GPU (and memory option) into the tool -->
    <a class="cta" href="{base}/{toolQuery(gpu, config.memIdx)}" data-testid="open-in-tool">
      Open in the tool with the {shortName}{#if configs.length > 1}{' '}({config.vram} GB){/if} →
      <span class="cta-sub">Set context, speed, system RAM or more GPUs</span>
    </a>
    {#if gpu.amazon_search}
      <AmazonButton {gpu} pageType="gpu" placement="gpu_header" />
    {/if}
  </div>
  {#if gpu.amazon_search}
    <AffiliateDisclosure />
  {/if}

  <section class="picks">
    <div class="pick-card">
      <h2>Best for general use</h2>
      <p class="muted">Highest MMLU score among models that run well</p>
      {@render pickList(bestGeneral, 'mmlu_score', 'MMLU')}
    </div>
    <div class="pick-card">
      <h2>Best for coding</h2>
      <p class="muted">Highest SWE-bench Verified score among models that run well</p>
      {@render pickList(bestCoding, 'swe_bench_score', 'SWE-bench')}
    </div>
  </section>

  {#if upgrades.length > 0}
    <section class="upgrades">
      <h2 class="section-title">Upgrade options</h2>
      <p class="muted">The cheapest GPUs with more VRAM than the {shortName}, by launch MSRP.</p>
      <ul class="upgrade-list">
        {#each upgrades as u (u.gpu.id)}
          <li>
            <div class="upgrade-info">
              <a class="pick-name" href="{base}/gpu/{u.gpu.id}">{gpuShortName(u.gpu)}</a>
              <span class="pick-meta">
                {u.gpu.vram_gb} GB · Launch MSRP ${u.gpu.msrp_usd.toLocaleString('en-US')} ·
                {u.runsWell} models run well{#if u.runsWell > runsWell}{' '}(+{u.runsWell - runsWell}){/if}
              </span>
            </div>
            <AmazonButton gpu={u.gpu} pageType="gpu" placement="gpu_upgrade" compact />
          </li>
        {/each}
      </ul>
      <AffiliateDisclosure />
    </section>
  {/if}

  <section>
    <h2 class="section-title">Every model on the {shortName}{#if configs.length > 1}{' '}({config.vram} GB){/if}</h2>
    <ModelResults {models} gpus={data.upgradeGpus} vram={config.vram} bandwidth={config.bandwidth} bind:sortBy showTopPicks={false} pageType="gpu">
      {#snippet beforeNoFit()}
        <NotifySignup vram={config.vram} gpuId={gpu.id} gpuName={shortName} pageType="gpu" />
      {/snippet}
    </ModelResults>
  </section>
</article>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
  }

  .crumbs {
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .crumbs a,
  .tier-link,
  .pick-name {
    color: var(--accent);
    text-decoration: none;
  }

  .crumbs a:hover,
  .tier-link:hover,
  .pick-name:hover {
    text-decoration: underline;
  }

  /* Breadcrumb links sit in muted text: underline so they aren't told apart by colour alone */
  .crumbs a {
    text-decoration: underline;
  }

  h1 {
    font-size: 1.4rem;
    font-weight: 700;
    letter-spacing: -0.01em;
    line-height: 1.25;
    margin-bottom: 0.5rem;
  }

  .intro {
    color: var(--text-muted);
  }

  .intro strong {
    color: var(--text);
  }

  .tier-link {
    white-space: nowrap;
    /* In muted body text: underline so it isn't told apart by colour alone */
    text-decoration: underline;
  }

  .configs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.85rem;
  }

  .configs-label {
    color: var(--text-muted);
    font-weight: 500;
    margin-right: 0.25rem;
  }

  .configs button {
    padding: 0.3rem 0.7rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
  }

  .configs button:hover {
    border-color: var(--accent);
  }

  .configs button.active {
    background: var(--accent-dim);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }

  .cta-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
  }

  .cta-row + :global(.disclosure) {
    margin-top: -1.1rem;
  }

  .upgrade-list {
    list-style: none;
    padding: 0;
    margin-top: 0.6rem;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .upgrade-list li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.55rem 0.85rem;
    background: rgba(0, 0, 0, 0.2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .upgrade-info {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .cta {
    align-self: flex-start;
    padding: 0.55rem 0.9rem;
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--accent);
    background: var(--accent-dim);
    border: 1px solid var(--accent);
    border-radius: var(--radius-sm);
    text-decoration: none;
    transition: background 0.15s;
  }

  .cta-sub {
    display: block;
    font-size: 0.78rem;
    font-weight: 400;
    color: var(--text-muted);
  }

  .cta:hover {
    background: rgba(107, 138, 255, 0.2);
  }

  .picks {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
  }

  .pick-card {
    padding: 1rem 1.25rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: rgba(0, 0, 0, 0.2);
  }

  .pick-card h2,
  .section-title {
    font-size: 1rem;
    font-weight: 600;
  }

  .section-title {
    margin-bottom: 0.75rem;
  }

  .muted {
    color: var(--text-muted);
    font-size: 0.8rem;
  }

  ol {
    margin-top: 0.6rem;
    padding-left: 1.2rem;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  li {
    font-size: 0.9rem;
  }

  .pick-name {
    font-weight: 600;
    margin-right: 0.35rem;
  }

  .pick-meta {
    display: block;
    color: var(--text-muted);
    font-size: 0.78rem;
  }

  .badge.quant {
    font-size: 0.72rem;
    padding: 0.1rem 0.4rem;
    border-radius: 4px;
    font-weight: 500;
    background: var(--accent-dim);
    color: var(--accent);
  }

  @media (max-width: 600px) {
    h1 {
      font-size: 1.2rem;
    }

    .picks {
      grid-template-columns: 1fr;
    }

    .cta {
      align-self: stretch;
      text-align: center;
    }

    .cta-row > :global(*) {
      flex: 1 1 100%;
      text-align: center;
    }

    .upgrade-list li {
      flex-direction: column;
      align-items: stretch;
    }
  }
</style>
