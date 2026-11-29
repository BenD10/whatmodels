<script>
  import { base } from '$app/paths';
  import { afterNavigate } from '$app/navigation';
  import { TIGHT_FIT_CONTEXT_K, calcVramForContext } from '$lib/calculations.js';
  import { contextLabel, tokLabel } from '$lib/format.js';
  import { fitOnHardware, hardwareParams, hardwareToolQuery } from '$lib/yourHardware.js';
  import CheapestGpus from '$lib/components/CheapestGpus.svelte';
  import OgImage from '$lib/components/OgImage.svelte';
  import RunCommand from '$lib/components/RunCommand.svelte';
  import { trackRunCommandCopied } from '$lib/analytics.js';
  import { modelCard, modelOgPath } from '$lib/og.js';
  import { runCommands } from '$lib/runCommands.js';
  import { modelDescription, quotedContextK } from '$lib/pages.js';
  import { SITE_NAME, SITE_URL, breadcrumbLd, gpuShortName, jsonLdScript } from '$lib/site.js';
  import { modelPageHeading, modelPageTitle } from '$lib/titles.js';

  // From +page.server.js: the model's variants, which GPUs run it (modelPageFacts) and the cheapest to buy
  let { data } = $props();

  const FEATURE_LABELS = { vision: 'Vision', reasoning: 'Reasoning', tool_use: 'Tool use' };
  const MID_CONTEXT_K = 32;

  let model = $derived(data.model);
  let variants = $derived(model.variants); // smallest weights first
  let smallest = $derived(variants[0]);
  let isMoe = $derived(variants.some((v) => v.active_weight_gb != null));
  // Short-context models (Gemma 2: 8K) skip columns past their trained context
  let showTightContext = $derived(model.max_context_k > TIGHT_FIT_CONTEXT_K);
  let showMidContext = $derived(model.max_context_k > MID_CONTEXT_K);
  let shortContext = $derived(model.max_context_k < TIGHT_FIT_CONTEXT_K);
  let largest = $derived(data.largest);
  let gpuCount = $derived(data.gpuCount);
  // Quantizations with a verified Hugging Face source get copy-paste run commands
  let runnable = $derived(
    variants.map((variant) => ({ variant, run: runCommands(variant) })).filter((r) => r.run != null)
  );

  // "On your GPU": links from the tool carry ?gpu= (with mem/qty) or ?vram=.
  // Prerendering has no query string, so this runs in the browser. A GPU's
  // specs come from the public dataset file, fetched only when a link names
  // one, so the page itself carries no GPU table.
  let hardware = $state.raw(null);
  let onYours = $state.raw(null);
  let gpuTable = null;
  afterNavigate(async ({ to }) => {
    const hw = to ? hardwareParams(to.url.searchParams) : null;
    hardware = hw;
    onYours = null;
    if (hw?.gpuId && !gpuTable) {
      try {
        gpuTable = (await (await fetch(`${base}/data/gpus.json`)).json()).gpus;
      } catch {
        gpuTable = null;
      }
      if (hardware !== hw) return; // navigated again meanwhile
    }
    onYours = fitOnHardware(model, hw, gpuTable);
    if (!onYours) hardware = null;
    // Nothing to show (no or unknown hardware, failed fetch): give the reserved space back
    if (!onYours) document.documentElement.classList.remove('has-hardware');
  });

  // Shared with the preview image, so the two never disagree
  let facts = $derived(data.facts);
  let runners = $derived(facts.runners);
  let runnersWell = $derived(facts.runnersWell);
  let cheapest = $derived(facts.cheapest);
  let cheapestToBuy = $derived(data.cheapestToBuy);

  // Manufacturers in gpus.json order; GPUs within each by memory ascending
  let byManufacturer = $derived.by(() => {
    const groups = new Map();
    for (const r of runners) {
      if (!groups.has(r.gpu.manufacturer)) groups.set(r.gpu.manufacturer, []);
      groups.get(r.gpu.manufacturer).push(r);
    }
    for (const list of groups.values()) list.sort((a, b) => a.config.vram - b.config.vram || a.gpu.name.localeCompare(b.gpu.name));
    return [...groups.entries()];
  });

  let path = $derived(`/model/${model.slug}`);
  // Searchers' wording: "<model> VRAM requirements", "which GPUs can run it"
  let title = $derived(modelPageHeading(model.name));
  let docTitle = $derived(modelPageTitle(model.name));
  let description = $derived(modelDescription(model, facts, { gpuCount }));
  // Smallest memory that can load it at all (for models every GPU lists as a tight fit)
  let smallestRunner = $derived(facts.smallestRunner);
  let ogAlt = $derived(
    modelCard(model, facts, { gpuCount, minVramGb: calcVramForContext(smallest, quotedContextK(model)) }).alt
  );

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
        { name: 'Models', path: '/models' },
        { name: model.name, path },
      ]),
    ],
  });
</script>

<svelte:head>
  <title>{docTitle}</title>
  <!-- Reserve the "On your GPU" line before hydration when the URL names hardware, so it doesn't shift the page -->
  {@html '<script>if(/[?&](gpu|vram)=/.test(location.search))document.documentElement.classList.add("has-hardware")</script>'}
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

<OgImage path={modelOgPath(model)} alt={ogAlt} />

<article class="page">
  <nav class="crumbs" aria-label="Breadcrumb">
    <a href="{base}/models">Models</a> <span aria-hidden="true">/</span> {model.name}
  </nav>

  <header>
    <h1>{title}</h1>
    <div class="badges">
      <span class="badge params">{model.params_b}B params</span>
      <span class="badge params">{contextLabel(model.max_context_k)} max context</span>
      {#each model.features as feat}
        <span class="badge feature feature-{feat}">{FEATURE_LABELS[feat] ?? feat}</span>
      {/each}
    </div>
    <div class="yours-slot">
      {#if onYours}
        <p class="yours yours-{onYours.status}" data-testid="on-your-gpu">
          <strong>{hardware.gpuId ? 'On your' : 'With'} {onYours.label}:</strong>
          {#if onYours.status === 'fits'}
            runs well at {onYours.quantization}, with {contextLabel(onYours.maxCtxK)} context{#if onYours.tokPerSec != null}{' '}at {tokLabel(onYours.tokPerSec)}{/if}.
          {:else if onYours.status === 'tight'}
            a tight fit at {onYours.quantization}: {contextLabel(onYours.maxCtxK)} context{#if onYours.tokPerSec != null}, {tokLabel(onYours.tokPerSec)}{/if}.
          {:else}
            doesn't fit in {onYours.vram} GB; it needs {onYours.needGb.toFixed(1)} GB for {contextLabel(quotedContextK(model))} context.
          {/if}
          <a href="{base}/{hardwareToolQuery(hardware)}">Back to the tool</a>
        </p>
      {/if}
    </div>
    <p class="intro">
      {#if cheapest}
        The smallest GPU memory that runs {model.name} well is <strong>{cheapest.config.vram} GB</strong>
        ({cheapest.variant.quantization}, e.g. {cheapest.gpu.name}).
        <strong>{runnersWell.length}</strong> of {gpuCount} GPUs run it well{#if runners.length > runnersWell.length}{' '}and
          <strong>{runners.length - runnersWell.length}</strong> more are a tight fit{/if}.
      {:else if runners.length > 0 && shortContext}
        <strong>{runners.length}</strong> of {gpuCount} GPUs can run {model.name}, from <strong>{smallestRunner.config.vram} GB</strong>
        ({smallestRunner.variant.quantization}, e.g. {smallestRunner.gpu.name}). Its trained context is only
        {contextLabel(model.max_context_k)}, under the {contextLabel(TIGHT_FIT_CONTEXT_K)} we count as comfortable, so every GPU is listed as a tight fit.
      {:else if runners.length > 0}
        No single GPU in our database runs {model.name} with {contextLabel(TIGHT_FIT_CONTEXT_K)} or more context;
        <strong>{runners.length}</strong> can load it with less, from <strong>{smallestRunner.config.vram} GB</strong> (e.g. {smallestRunner.gpu.name}).
      {:else}
        {model.name} needs at least <strong>{calcVramForContext(smallest, quotedContextK(model)).toFixed(1)} GB</strong>
        ({smallest.quantization}, {contextLabel(quotedContextK(model))} context), more than any single GPU in our database
        (the largest is {largest.gpu.name} with {largest.vram} GB). Try multiple GPUs or system RAM offloading in the full tool.
      {/if}
      {#if isMoe}
        It's a mixture-of-experts model, so all weights must fit in memory but speed depends only on the active experts.
      {/if}
    </p>
    {#if model.mmlu_score != null || model.swe_bench_score != null}
      <p class="scores">
        {#if model.mmlu_score != null}<span>MMLU <strong>{model.mmlu_score}</strong></span>{/if}
        {#if model.swe_bench_score != null}<span>SWE-bench Verified <strong>{model.swe_bench_score}</strong></span>{/if}
      </p>
    {/if}
  </header>

  <section>
    <h2>VRAM needed per quantization</h2>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Quantization</th>
            <th>Weights</th>
            {#if showTightContext}<th>{contextLabel(TIGHT_FIT_CONTEXT_K)} context</th>{/if}
            {#if showMidContext}<th>{contextLabel(MID_CONTEXT_K)} context</th>{/if}
            <th>Full {contextLabel(model.max_context_k)}</th>
          </tr>
        </thead>
        <tbody>
          {#each variants as v}
            <tr>
              <td><span class="badge quant">{v.quantization}</span></td>
              <td>{v.weight_gb.toFixed(1)} GB</td>
              {#if showTightContext}<td><strong>{calcVramForContext(v, TIGHT_FIT_CONTEXT_K).toFixed(1)} GB</strong></td>{/if}
              {#if showMidContext}<td>{calcVramForContext(v, MID_CONTEXT_K).toFixed(1)} GB</td>{/if}
              <td>{#if showTightContext}{calcVramForContext(v, v.max_context_k).toFixed(1)} GB{:else}<strong>{calcVramForContext(v, v.max_context_k).toFixed(1)} GB</strong>{/if}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="note">Weights plus fp16 KV cache. Leave ~1 GB headroom for the inference engine.</p>
  </section>

  {#if runnable.length > 0}
    <section class="run" aria-labelledby="run-locally">
      <h3 id="run-locally">Run it locally</h3>
      <p class="note lead">
        Each command downloads the GGUF from Hugging Face, then <a href="https://ollama.com/download" rel="noopener">Ollama</a> starts a chat and
        <a href="https://github.com/ggml-org/llama.cpp#quick-start" rel="noopener">llama.cpp</a> starts an OpenAI-compatible server with a web UI on port 8080.{#if model.features.includes('vision')}{' '}Both fetch the vision projector (mmproj) automatically.{/if}
      </p>
      {#each runnable as { variant, run } (variant.id)}
        <div class="run-variant">
          <div class="run-head">
            <span class="badge quant">{variant.quantization}</span>
            <span class="run-size">{variant.weight_gb.toFixed(1)} GB</span>
            <a class="run-repo" href="https://huggingface.co/{run.repo}" rel="noopener">{run.repo}</a>
          </div>
          {#each run.commands as c (c.tool)}
            <RunCommand
              label={c.label}
              command={c.command}
              context={variant.quantization}
              oncopy={() => trackRunCommandCopied(variant.id, c.tool, 'model')}
            />
          {/each}
          {#if run.sharded}
            <p class="note">Split into {variant.gguf_shards} files, which Ollama can't pull from Hugging Face yet; llama.cpp downloads the whole set.</p>
          {/if}
        </div>
      {/each}
    </section>
  {/if}

  {#if cheapestToBuy.length > 0}
    <section>
      <h2>Cheapest GPUs that can run {model.name}</h2>
      <p class="note">
        Lowest launch MSRP among GPUs that run its smallest quantization ({smallest.quantization}) well, with at least
        {contextLabel(TIGHT_FIT_CONTEXT_K)} context.
      </p>
      <CheapestGpus picks={cheapestToBuy} pageType="model" placement="model_cheapest" />
    </section>
  {/if}

  <section>
    <h2>GPUs that can run {model.name}</h2>
    {#if runners.length === 0}
      <p class="note">None on its own: it needs more memory than the largest single GPU here ({largest.vram} GB). <a href="{base}/">Open the tool</a> to try multiple GPUs or system RAM offloading.</p>
    {:else}
      <p class="note">Best quantization that fits on each GPU, with the context and speed it gets. For chips with several memory sizes, the smallest that works is shown.</p>
      {#each byManufacturer as [manufacturer, list]}
        <h3>{manufacturer}</h3>
        <ul class="gpu-list">
          {#each list as r}
            <li class:tight={r.status === 'tight'}>
              <a href="{base}/gpu/{r.gpu.id}" class="gpu-name">{gpuShortName(r.gpu)}</a>
              <span class="gpu-mem">{r.config.vram} GB</span>
              <span class="badge quant">{r.variant.quantization}</span>
              <span class="gpu-stats">
                {r.variant.maxCtxK > 0 ? contextLabel(r.variant.maxCtxK) : '—'} context{#if r.variant.tokPerSec != null}{' '}· {tokLabel(r.variant.tokPerSec)}{/if}
                {#if r.status === 'tight'}<span class="tight-label">tight fit</span>{/if}
              </span>
            </li>
          {/each}
        </ul>
      {/each}
    {/if}
  </section>

  <a class="cta" href="{base}/{hardware ? hardwareToolQuery(hardware) : ''}">Check your exact setup in the full tool →</a>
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

  a {
    color: var(--accent);
    text-decoration: none;
  }

  a:hover {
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
    margin-bottom: 0.6rem;
  }

  h2 {
    font-size: 1rem;
    font-weight: 600;
    margin-bottom: 0.6rem;
  }

  h3 {
    font-size: 0.8rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    margin: 1rem 0 0.4rem;
  }

  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    margin-bottom: 0.75rem;
  }

  .badge {
    font-size: 0.75rem;
    padding: 0.15rem 0.45rem;
    border-radius: 4px;
    font-weight: 500;
  }

  .badge.params {
    background: rgba(255, 255, 255, 0.06);
    color: var(--text-muted);
  }

  .badge.quant {
    background: var(--accent-dim);
    color: var(--accent);
  }

  .badge.feature {
    font-size: 0.68rem;
    font-weight: 600;
  }

  .badge.feature-vision {
    background: rgba(0, 188, 212, 0.15);
    color: #4dd0e1;
  }

  .badge.feature-reasoning {
    background: rgba(233, 30, 99, 0.15);
    color: #f06292;
  }

  .badge.feature-tool_use {
    background: rgba(255, 152, 0, 0.15);
    color: #ffb74d;
  }

  .intro,
  .note {
    color: var(--text-muted);
  }

  /* Space for the "On your GPU" line, held from first paint when the URL names hardware */
  .yours-slot:empty {
    display: none;
  }

  :global(html.has-hardware) .yours-slot {
    display: block;
    min-height: 2.9rem;
    margin-bottom: 0.75rem;
  }

  .yours {
    padding: 0.55rem 0.8rem;
    font-size: 0.9rem;
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .yours-fits {
    background: var(--fits-dim);
    border-color: var(--fits-border);
  }

  .yours-tight {
    background: var(--tight-dim);
    border-color: var(--tight-border);
  }

  .yours-noFit {
    background: var(--no-fit-dim);
    border-color: var(--no-fit-border);
  }

  .yours a {
    margin-left: 0.25rem;
    white-space: nowrap;
    text-decoration: underline;
  }

  /* In muted body text: underline so it isn't told apart by colour alone */
  .note a {
    text-decoration: underline;
  }

  .note {
    font-size: 0.8rem;
    margin-top: 0.5rem;
  }

  .intro strong,
  .scores strong {
    color: var(--text);
  }

  .scores {
    display: flex;
    gap: 1.25rem;
    margin-top: 0.5rem;
    font-size: 0.85rem;
    color: var(--text-muted);
  }

  .table-wrap {
    overflow-x: auto;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.85rem;
  }

  th,
  td {
    text-align: left;
    padding: 0.45rem 0.6rem;
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
  }

  th {
    font-size: 0.7rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--text-muted);
  }

  .run .lead {
    margin: 0 0 0.75rem;
  }

  .run-variant {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    padding: 0.7rem 0.8rem;
    margin-bottom: 0.6rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .run-variant .note {
    margin-top: 0;
  }

  .run-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.6rem;
    font-size: 0.85rem;
  }

  .run-size {
    color: var(--text-muted);
  }

  .run-repo {
    font-size: 0.8rem;
    overflow-wrap: anywhere;
  }

  .gpu-list {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  .gpu-list li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.6rem;
    padding: 0.45rem 0.75rem;
    font-size: 0.85rem;
    background: var(--fits-dim);
    border: 1px solid var(--fits-border);
    border-radius: var(--radius-sm);
  }

  .gpu-list li.tight {
    background: var(--tight-dim);
    border-color: var(--tight-border);
  }

  .gpu-name {
    font-weight: 600;
  }

  .gpu-mem {
    color: var(--text-muted);
  }

  .gpu-stats {
    margin-left: auto;
    color: var(--text-muted);
    font-size: 0.8rem;
  }

  .tight-label {
    color: var(--tight);
    margin-left: 0.4rem;
  }

  .cta {
    align-self: flex-start;
    padding: 0.55rem 0.9rem;
    font-size: 0.9rem;
    font-weight: 600;
    background: var(--accent-dim);
    border: 1px solid var(--accent);
    border-radius: var(--radius-sm);
  }

  .cta:hover {
    text-decoration: none;
    background: rgba(107, 138, 255, 0.2);
  }

  @media (max-width: 600px) {
    h1 {
      font-size: 1.2rem;
    }

    .gpu-stats {
      margin-left: 0;
      width: 100%;
    }

    .cta {
      align-self: stretch;
      text-align: center;
    }
  }
</style>
