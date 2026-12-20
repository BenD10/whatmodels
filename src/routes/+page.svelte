<script>
  import { browser } from '$app/environment';
  import { afterNavigate, replaceState } from '$app/navigation';
  import gpus from '$lib/data/gpus.json';
  import { TIGHT_FIT_CONTEXT_K, calcMultiGpuResources, effectiveBandwidth } from '$lib/calculations.js';
  import { memOptionIndex, memParam } from '$lib/site.js';
  import { homeDescription, homeTitle } from '$lib/titles.js';
  import { deviceClass, trackResultsSeen, trackUseCaseSelected } from '$lib/analytics.js';
  import { explicitSortFor, parseExplicitSort, parseUseCase, resolveFilters, sortParam, useCaseDefaults, useParam } from '$lib/useCases.js';
  import { contextLabel } from '$lib/format.js';
  import { hardwareQuery, hardwareShortName, hardwareSummary } from '$lib/hardware.js';
  import { tick, untrack } from 'svelte';
  import { afterNextPaint } from '$lib/schedule.js';
  import GpuInput from '$lib/components/GpuInput.svelte';
  import UseCaseChips from '$lib/components/UseCaseChips.svelte';
  import OgImage from '$lib/components/OgImage.svelte';
  import AdSlot from '$lib/components/AdSlot.svelte';
  import { loadHomeResults, prefetchHomeResultsWhenIdle } from '$lib/homeResults.js';

  let { data } = $props();

  // Counts come from the data at prerender (+page.server.js), so the snippet
  // stays true after each release without the model rows in this page's JS
  const description = $derived(homeDescription(data));

  /** Validate and sanitize URL query parameters */
  function parseUrlParams(params) {
    let gpuId = '';
    let memIdx = '';
    let manualVram = '';
    let contextK = '';
    let speed = '';

    // Validate GPU ID — must match a known GPU
    const rawGpu = params.get('gpu') ?? '';
    if (rawGpu && gpus.some((g) => g.id === rawGpu)) {
      gpuId = rawGpu;

      // Resolve memory size in GB (or a legacy option index) to an option index
      const idx = memOptionIndex(gpus.find((g) => g.id === gpuId), params.get('mem'));
      if (idx != null) memIdx = String(idx);
    }

    // Validate manual VRAM — must be a positive number
    const rawVram = params.get('vram') ?? '';
    if (rawVram !== '') {
      const val = parseFloat(rawVram);
      if (!Number.isNaN(val) && val > 0 && val <= 1000) {
        manualVram = rawVram;
      }
    }

    // Validate context — must be a positive number. Values under the
    // TIGHT_FIT_CONTEXT_K floor (old 2K/4K/8K links) add nothing, so they mean "Any".
    const rawCtx = params.get('ctx') ?? '';
    if (rawCtx !== '') {
      const val = Number(rawCtx);
      if (!Number.isNaN(val) && val >= TIGHT_FIT_CONTEXT_K) {
        contextK = rawCtx;
      }
    }

    // Validate speed — must be a positive number
    const rawSpeed = params.get('speed') ?? '';
    if (rawSpeed !== '') {
      const val = Number(rawSpeed);
      if (!Number.isNaN(val) && val > 0) {
        speed = rawSpeed;
      }
    }

    // Validate features — comma-separated list of known feature keys
    const validFeatures = ['vision', 'reasoning', 'tool_use'];
    let features = [];
    const rawFeat = params.get('feat') ?? '';
    if (rawFeat) {
      features = rawFeat.split(',').filter((f) => validFeatures.includes(f));
    }

    // Validate system RAM — must be a positive number
    let systemRam = '';
    const rawRam = params.get('ram') ?? '';
    if (rawRam !== '') {
      const val = parseFloat(rawRam);
      if (!Number.isNaN(val) && val > 0 && val <= 1024) {
        systemRam = rawRam;
      }
    }

    // Validate GPU quantity — must be 1-8
    let gpuQuantity = '1';
    const rawQty = params.get('qty') ?? '';
    if (rawQty !== '') {
      const val = Number(rawQty);
      if (Number.isInteger(val) && val >= 1 && val <= 8) {
        gpuQuantity = rawQty;
      }
    }

    // Use case (use=coding…) and an explicit ranking (sort=, legacy agentic=1):
    // how they combine with the filters above is in $lib/useCases.js
    const useCase = parseUseCase(params);
    const sortBy = parseExplicitSort(params);

    return { gpuId, memIdx, manualVram, contextK, speed, features, systemRam, gpuQuantity, useCase, sortBy };
  }

  /** Derive initial vram/bandwidth from parsed URL params so results render immediately */
  function computeInitialHardware(p) {
    let baseVram = null;
    let baseBandwidth = null;

    if (p.gpuId) {
      const gpu = gpus.find((g) => g.id === p.gpuId);
      if (gpu?.vram_options && p.memIdx !== '') {
        const opt = gpu.vram_options[Number(p.memIdx)];
        if (opt) { baseVram = opt.vram_gb; baseBandwidth = effectiveBandwidth(gpu, opt); }
      } else if (gpu) {
        baseVram = gpu.vram_gb;
        baseBandwidth = effectiveBandwidth(gpu);
      }
    } else if (p.manualVram) {
      const val = parseFloat(p.manualVram);
      if (!Number.isNaN(val) && val > 0) { baseVram = val; baseBandwidth = null; }
    }

    if (baseVram == null) return { vram: null, bandwidth: null };

    const qty = p.gpuQuantity ? Number(p.gpuQuantity) : 1;
    const res = calcMultiGpuResources(baseVram, baseBandwidth, qty);
    return { vram: res.vram, bandwidth: res.bandwidth };
  }

  // Parse URL params synchronously on the client to avoid layout shift.
  // During SSR (static build) browser is false so we get safe defaults.
  const urlParams = browser
    ? parseUrlParams(new URL(window.location.href).searchParams)
    : { gpuId: '', memIdx: '', manualVram: '', contextK: '', speed: '', features: [], systemRam: '', gpuQuantity: '1', useCase: 'general', sortBy: null };

  const initialHw = computeInitialHardware(urlParams);

  // The answer is its own chunk ($lib/homeResults.js): a shared link fetches
  // it now, alongside hydration; a plain visit once the browser is idle
  let HomeResults = $state(null);
  if (browser) {
    if (initialHw.vram != null) loadHomeResults().then((c) => (HomeResults = c));
    else prefetchHomeResultsWhenIdle();
  }

  let vram = $state(initialHw.vram);
  let bandwidth = $state(initialHw.bandwidth);
  let minContextK = $state(urlParams.contextK !== '' ? Number(urlParams.contextK) : null);
  let minTokPerSec = $state(urlParams.speed !== '' ? Number(urlParams.speed) : null);
  let requiredFeatures = $state(urlParams.features.length > 0 ? [...urlParams.features] : []);
  let systemRamGB = $state(urlParams.systemRam !== '' ? parseFloat(urlParams.systemRam) : null);
  // The chip, and a ranking set by hand ("Ranked by", or an old sort= link; null: the chip's)
  let useCase = $state(urlParams.useCase);
  let explicitSort = $state(urlParams.sortBy);
  // What the results use: the chip's defaults with the filters above merged in
  let effective = $derived(resolveFilters({ useCase, sortBy: explicitSort, minContextK, minTokPerSec, requiredFeatures }));
  // The chip asks for more context than the filter: say so by the filter
  let contextNote = $derived.by(() => {
    const d = useCaseDefaults(useCase);
    return d.minContextK != null && (minContextK ?? 0) < d.minContextK
      ? `${d.label} asks for at least ${contextLabel(d.minContextK)}`
      : null;
  });
  let gpuId = $state(urlParams.gpuId);
  let memIdx = $state(urlParams.memIdx);
  let manualVram = $state(urlParams.manualVram);
  let gpuQuantity = $state(Number(urlParams.gpuQuantity) || 1);
  let gpu = $derived(gpus.find((g) => g.id === gpuId) ?? null);
  let gpuName = $derived(gpu?.name ?? null);

  // The hardware in words and as a query for model links
  let memGb = $derived(gpu?.vram_options ? (gpu.vram_options[Number(memIdx)]?.vram_gb ?? null) : (gpu?.vram_gb ?? null));
  // Hardware set before the idle prefetch finished: load it now
  $effect(() => {
    if (vram != null && !HomeResults) loadHomeResults().then((c) => (HomeResults = c));
  });

  let hwSummary = $derived(hardwareSummary({ gpu, memGb, vram, quantity: gpuQuantity, systemRamGB }));
  let hwName = $derived(vram != null ? hardwareShortName({ gpu, memGb, vram }) : null);
  let linkQuery = $derived(hardwareQuery({ gpu, memIdx, manualVram }));

  // What the results show. The form's state above updates at once (the pressed
  // chip, the picked GPU); the results follow it in the task after the next
  // paint, so a tap paints within a frame instead of waiting a few hundred ms
  // on a phone for every model row to re-render ($lib/schedule.js)
  const resultsInput = () => ({
    vram, bandwidth, systemRamGB,
    minContextK: effective.minContextK, minTokPerSec: effective.minTokPerSec,
    requiredFeatures: effective.requiredFeatures, sortBy: effective.sortBy,
    linkQuery, hwName, gpuId, gpuName,
  });
  let shown = $state.raw(untrack(resultsInput));
  let cancelShow = null;
  $effect(() => {
    const next = resultsInput();
    cancelShow?.();
    cancelShow = null;
    if (Object.keys(next).every((k) => next[k] === shown[k])) return;
    cancelShow = afterNextPaint(() => (shown = next));
  });

  // Initial values passed to GpuInput (constant after parse, no need for $state)
  const initialGpuId = urlParams.gpuId;
  const initialMemIdx = urlParams.memIdx;
  const initialManualVram = urlParams.manualVram;
  const initialContextK = urlParams.contextK;
  const initialSpeed = urlParams.speed;
  const initialFeatures = urlParams.features;
  const initialSystemRam = urlParams.systemRam;
  const initialGpuQuantity = urlParams.gpuQuantity;

  // The hardware the page opened with (a shared link); results_seen reports
  // whether the visitor is still looking at it
  const hardwareKey = (g, m, v, q) => [g, m, v, q].join('|');
  const initialHardware = urlParams.gpuId || urlParams.manualVram
    ? hardwareKey(urlParams.gpuId, urlParams.memIdx, urlParams.manualVram, urlParams.gpuQuantity)
    : null;
  let hardwareFromUrl = $state(initialHardware != null);

  function onResultsSeen(fitsCount) {
    trackResultsSeen({ vramGb: vram, gpuId: gpuId || null, fromUrl: hardwareFromUrl, fitsCount, device: deviceClass() });
  }

  function updateUrl(overrides = {}) {
    if (!browser) return;
    const url = new URL(window.location.href);
    for (const key of Object.keys(overrides)) {
      url.searchParams.delete(key);
    }
    for (const [key, val] of Object.entries(overrides)) {
      if (val != null && val !== '') url.searchParams.set(key, val);
    }
    url.searchParams.delete('agentic'); // clean up legacy param
    replaceState(url, {});
  }

  function onStateChange(state) {
    if (!browser) return;
    gpuId = state.gpuId || '';
    memIdx = state.memIdx ?? '';
    manualVram = state.manualVram || '';
    gpuQuantity = Number(state.gpuQuantity) || 1;
    hardwareFromUrl = initialHardware != null
      && hardwareKey(state.gpuId || '', String(state.memIdx ?? ''), state.manualVram || '', state.gpuQuantity || '1') === initialHardware;
    updateUrl({
      gpu: state.gpuId || null,
      mem: memParam(gpus.find((g) => g.id === state.gpuId), state.memIdx),
      vram: state.manualVram || null,
      qty: (state.gpuQuantity && state.gpuQuantity !== '1') ? state.gpuQuantity : null,
      ctx: state.contextK !== '' ? state.contextK : null,
      speed: state.speed !== '' ? state.speed : null,
      feat: state.features?.length > 0 ? state.features.join(',') : null,
      ram: state.systemRam || null,
      sort: sortParam(useCase, explicitSort),
    });
  }

  // Rewrite legacy index links (mem=1) to the GB form (mem=128). afterNavigate
  // rather than onMount: replaceState throws until the router has started.
  afterNavigate(({ type }) => {
    if (type !== 'enter') return;
    const mem = memParam(gpus.find((g) => g.id === urlParams.gpuId), urlParams.memIdx);
    if (mem != null && new URL(window.location.href).searchParams.get('mem') !== String(mem)) {
      updateUrl({ mem });
    }
  });

  // On a phone the results start below the form: after a GPU (or memory size)
  // is picked, bring the answer into view
  async function onHardwarePicked() {
    if (deviceClass() !== 'mobile') return;
    await tick();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('results')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  // "Ranked by" in the results: kept as an explicit ranking only when it
  // differs from the chip's
  function onSortChange(value) {
    explicitSort = explicitSortFor(useCase, value);
    updateUrl({ sort: sortParam(useCase, explicitSort) });
  }

  // A chip decides the ranking again, so a ranking set by hand is dropped
  function onUseCaseChange(value) {
    useCase = value;
    explicitSort = null;
    trackUseCaseSelected(value);
    updateUrl({ use: useParam(value), sort: null });
  }
</script>

<svelte:head>
  <title>{homeTitle()}</title>
  <meta name="description" content={description} />

  <!-- Before first paint: a link that already sets the hardware (?gpu= or ?vram=)
       opens with the form folded into a one-line summary on phones (GpuInput) -->
  {@html `<script>if(/[?&](gpu|vram)=[^&]/.test(location.search))document.documentElement.classList.add('hw-preset')</script>`}

  <!-- Shared links carry ?gpu=… state; they are all the same page to search engines -->
  <link rel="canonical" href="https://whatmodelscanirun.com/" />

  <!-- Open Graph -->
  <meta property="og:type" content="website" />
  <meta property="og:url" content="https://whatmodelscanirun.com/" />
  <meta property="og:title" content={homeTitle()} />
  <meta property="og:description" content={description} />
  <meta property="og:site_name" content="What Models?" />

  <!-- Twitter Card -->
  <meta name="twitter:title" content={homeTitle()} />
  <meta name="twitter:description" content={description} />

  <!-- Structured Data -->
  {@html `<script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "WebApplication",
    "name": "What Models?",
    "url": "https://whatmodelscanirun.com",
    "description": description,
    "applicationCategory": "DeveloperApplication",
    "operatingSystem": "Any",
    "offers": { "@type": "Offer", "price": "0", "priceCurrency": "USD" },
    "author": { "@type": "Person", "name": "BenD10", "url": "https://github.com/BenD10" },
    "browserRequirements": "Requires JavaScript",
    "softwareHelp": { "@type": "WebPage", "url": "https://github.com/BenD10/whatmodels" }
  })}</script>`}
</svelte:head>

<OgImage />

<div class="page">
  <GpuInput
    bind:vram
    bind:bandwidth
    bind:minContextK
    bind:minTokPerSec
    bind:requiredFeatures
    bind:systemRamGB
    {initialGpuId}
    {initialMemIdx}
    {initialManualVram}
    {initialContextK}
    {initialSpeed}
    {initialFeatures}
    {initialSystemRam}
    {initialGpuQuantity}
    presetFromUrl={initialHardware != null && initialHw.vram != null}
    {hwSummary}
    {contextNote}
    onstatechange={onStateChange}
    onhardwarepicked={onHardwarePicked}
  />

  <section class="results-section" id="results">
    <h2>Results</h2>
    <UseCaseChips value={useCase} onchange={onUseCaseChange} />
    {#if shown.vram == null}
      <section class="empty">
        <p>Select a GPU or enter your VRAM to see which models you can run.</p>
      </section>
      <AdSlot placement="home_start" />
    {:else if HomeResults}
      <HomeResults vram={shown.vram} bandwidth={shown.bandwidth} minContextK={shown.minContextK} minTokPerSec={shown.minTokPerSec} requiredFeatures={shown.requiredFeatures} systemRamGB={shown.systemRamGB} sortBy={shown.sortBy} onsortchange={onSortChange} onseen={onResultsSeen} linkQuery={shown.linkQuery} hwName={shown.hwName} gpuId={shown.gpuId} gpuName={shown.gpuName} />
    {:else}
      <!-- Hardware is set and the results chunk is on its way. GpuInput drops
           html.hw-preset on mount, so this keeps the answer's room reserved
           until it renders -->
      <p class="empty pending" role="status">Working out what runs on your hardware…</p>
    {/if}
  </section>

</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: 2rem;
  }

  .results-section {
    scroll-margin-top: 0.5rem;
  }

  /* Opened from a shared link: reserve the answer's room before it renders, so
     nothing below it (the footer) jumps when the results arrive. Before
     hydration the head script's class does it; after, the pending placeholder */
  :global(html.hw-preset) .results-section {
    min-height: 100vh;
  }

  .pending {
    min-height: 100vh;
  }

  .empty {
    padding: 2rem;
    text-align: center;
    color: var(--text-muted);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }

  h2 {
    font-size: 1.2rem;
    font-weight: 600;
    margin-bottom: 0.75rem;
  }
</style>
