<script>
  import { base } from '$app/paths';
  import { browser } from '$app/environment';
  import { TIGHT_FIT_CONTEXT_K, ALMOST_FITS_FACTOR, bucketModels, cheapestGpusFor, groupByBestStatus, splitAlmostFits, summarizeResults, topPick } from '$lib/calculations.js';
  import { contextLabel, tokLabel } from '$lib/format.js';
  import { trackFilterChanged } from '$lib/analytics.js';
  import { modelSlug } from '$lib/site.js';
  import { afterNextPaint, whenIdle } from '$lib/schedule.js';
  import { tick, untrack } from 'svelte';
  import ResultsSummary from '$lib/components/ResultsSummary.svelte';
  import CheapestGpus from '$lib/components/CheapestGpus.svelte';

  // models: rows with at least RESULT_MODEL_FIELDS ($lib/projections.js); gpus: the GPUs to suggest upgrades from.
  // Renders nothing until vram is set: the home page shows its own prompt before then.
  // showTopPicks (the home tool): the top pick and one-line alternatives. The page
  // renders the pick with the `answer` snippet (pick, href) and each card's run
  // commands with `rowRun` (group), so the landing pages don't ship that code.
  // linkQuery (e.g. "?gpu=rtx-4060") rides on model links.
  let { models, gpus, vram, bandwidth = null, minContextK = null, minTokPerSec = null, requiredFeatures = [], systemRamGB = null, sortBy = $bindable('mmlu'), onsortchange = () => {}, afterFits = null, beforeNoFit = null, showTopPicks = true, pageType = 'home', onseen = null, linkQuery = '', answer = null, rowRun = null, prerendered = false } = $props();

  const modelHref = (name) => `${base}/model/${modelSlug(name)}${linkQuery}`;

  // Speed comes from the GPU's bandwidth: unknown for VRAM entered by hand
  let speedKnown = $derived(bandwidth != null);

  /**
   * Calls `onseen(fitsCount)` once, the first time `node` is at least half on
   * screen (the analytics results_seen event). Inert without an `onseen` callback.
   */
  function watchSeen(node, enabled) {
    if (!enabled || !onseen || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        onseen(summary?.counts.fits ?? 0);
      }
    }, { threshold: 0.5 });
    io.observe(node);
    return { destroy: () => io.disconnect() };
  }

  // The select shows the new value straight away; re-ranking every row waits
  // for the task after that paint ($lib/schedule.js)
  function onSortByChange(e) {
    const value = e.target.value;
    trackFilterChanged('sort_by', value);
    onsortchange(value);
    afterNextPaint(() => (sortBy = value));
  }

  const FEATURE_LABELS = { vision: 'Vision', reasoning: 'Reasoning', tool_use: 'Tool use' };

  let results = $derived.by(() => {
    if (vram == null) return null;
    return bucketModels(models, vram, bandwidth, minContextK, minTokPerSec, requiredFeatures, sortBy, systemRamGB);
  });

  // Each model appears once, under the best status any of its quantizations reaches
  let byStatus = $derived(results ? groupByBestStatus(results) : { fits: [], tight: [], filteredOut: [], noFit: [] });
  let groupedFits = $derived(byStatus.fits);
  let groupedTight = $derived(byStatus.tight);
  let groupedHidden = $derived(byStatus.filteredOut);
  let groupedNoFit = $derived(byStatus.noFit);
  // "Almost fits": within ALMOST_FITS_FACTOR × the memory (VRAM plus system RAM), closest first
  let almost = $derived(splitAlmostFits(groupedNoFit, (vram ?? 0) + (systemRamGB ?? 0)));

  let pick = $derived(results && showTopPicks ? topPick(results, { bandwidthKnown: speedKnown, sortBy }) : null);

  // All quantizations of each model, for upgrade suggestions
  let variantsByName = $derived.by(() => {
    const byName = new Map();
    for (const m of models) {
      if (!byName.has(m.name)) byName.set(m.name, []);
      byName.get(m.name).push(m);
    }
    return byName;
  });

  // Models that don't run well here: the cheapest GPUs with more VRAM that run them well
  let upgradeSuggestions = $derived.by(() => {
    const out = new Map();
    if (vram == null) return out;
    for (const g of [...groupedTight, ...groupedNoFit]) {
      const picks = cheapestGpusFor(variantsByName.get(g.name), gpus, { minVramExclusive: vram });
      if (picks.length > 0) out.set(g.name, picks);
    }
    return out;
  });

  /** Why a quantization is worse than the model's listed status, for the dimmed row. */
  function otherVariantNote(v) {
    if (v.status === 'tight') {
      if (v.offloadInfo) return `Tight fit · needs ${v.offloadInfo.ramWeightGB.toFixed(1)} GB in system RAM`;
      return `Tight fit · ${v.maxCtxK > 0 ? contextLabel(v.maxCtxK) : 'no'} context`;
    }
    if (v.status === 'filteredOut') return `Hidden by your filters · ${hiddenReasons(v).join(' · ')}`;
    return `Doesn't fit · needs ${(v.weight_gb + v.kv_per_1k_gb).toFixed(1)} GB`;
  }

  /** Why an entry is hidden, one phrase per filter it fails (its hiddenBy). */
  function hiddenReasons(v) {
    const out = [];
    for (const reason of v.hiddenBy ?? []) {
      if (reason === 'features') {
        const missing = requiredFeatures.filter((f) => !(v.features ?? []).includes(f)).map((f) => FEATURE_LABELS[f] ?? f);
        out.push(`no ${missing.join(' or ').toLowerCase()}`);
      } else if (reason === 'context') {
        out.push(v.modelSupportsCtx ? `${contextLabel(v.maxCtxK)} context here, under your ${contextLabel(minContextK)}` : `trained for ${contextLabel(v.max_context_k)} context, under your ${contextLabel(minContextK)}`);
      } else if (reason === 'speed') {
        out.push(`~${v.tokPerSec} tok/s, under your ${minTokPerSec}`);
      }
    }
    return out;
  }

  let summary = $derived(results ? summarizeResults(results) : null);

  // Each group shows this many models; the rest open in a dialog
  const PREVIEW_COUNT = 3;

  let buckets = $derived([
    { key: 'fits', cls: 'fits', title: 'Runs well', list: groupedFits, far: [] },
    { key: 'tight', cls: 'tight', title: 'Tight fit', list: groupedTight, far: [] },
    { key: 'noFit', cls: 'no-fit', title: 'Almost fits', dialogTitle: "Doesn't fit", list: almost.near, far: almost.far },
  ]);

  let dialogs = $state({});

  // The "View all" dialogs hold every model, closed: about nine in ten of the
  // results' DOM nodes. Prerendered pages need them in the HTML (every model
  // link), so they hydrate built. After that, when the results change, the
  // lists are dropped and rebuilt one group at a time when the browser is
  // idle, instead of inside the tap that changed them. builtFor[key] is the
  // results object a group's list was built from.
  let builtFor = $state.raw(untrack(() => (browser && !prerendered ? {} : { fits: results, tight: results, noFit: results })));
  $effect(() => {
    const current = results;
    const cancels = [];
    const next = (keys) => {
      if (keys.length === 0) return;
      cancels.push(whenIdle(() => {
        builtFor = { ...builtFor, [keys[0]]: current };
        next(keys.slice(1));
      }));
    };
    next(untrack(() => ['fits', 'tight', 'noFit'].filter((k) => builtFor[k] !== current)));
    return () => cancels.forEach((c) => c());
  });

  async function openDialog(key) {
    if (builtFor[key] !== results) {
      builtFor = { ...builtFor, [key]: results };
      await tick();
    }
    dialogs[key]?.showModal();
  }
  let hiddenOpen = $state(false);
  // Models whose "GPUs that can run this" list has been opened (see modelItem)
  let upgradeOpened = $state.raw(new Set());

  // The dialog's content fills it, so a click landing on the dialog itself is on the backdrop
  function closeOnBackdrop(e) {
    if (e.target === e.currentTarget) e.currentTarget.close();
  }

  const mmluExplainer = 'MMLU (Massive Multitask Language Understanding) measures general knowledge across 57 subjects. Higher = more capable. Sorted best-first.';
  const sweBenchExplainer = 'SWE-bench Verified measures a model\'s ability to resolve real-world GitHub issues. Higher = better at coding tasks. Sorted best-first.';

  let benchmarkName = $derived(sortBy === 'swe-bench' ? 'SWE-Bench' : 'MMLU');
  let benchmarkExplainer = $derived(sortBy === 'swe-bench' ? sweBenchExplainer : mmluExplainer);

  let copyState = $state('idle'); // 'idle' | 'copied' | 'error'
  let copyTimeout;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      copyState = 'copied';
    } catch {
      copyState = 'error';
    }
    clearTimeout(copyTimeout);
    copyTimeout = setTimeout(() => (copyState = 'idle'), 2000);
  }
</script>

{#snippet modelHeader(g)}
  <div class="model-row">
    <div class="model-info">
      <a class="model-name" href={modelHref(g.name)}>{g.name}</a>
      <span class="badge params">{g.params_b}B</span>
      <span class="badge quality {g.tier.cls}">{g.tier.label}</span>
      {#each g.features as feat}
        <span class="badge feature feature-{feat}">{FEATURE_LABELS[feat] ?? feat}</span>
      {/each}
    </div>
    <div class="model-stats">
      <span class="stat quality-stat">
        <span class="stat-label">{benchmarkName}</span>
        <span class="stat-value">{sortBy === 'swe-bench' ? (g.swe_bench_score != null ? g.swe_bench_score : 'N/A') : g.mmlu_score}</span>
      </span>
    </div>
  </div>
{/snippet}

{#snippet fitsVariants(g)}
  <div class="variants">
    {#each g.variants as v}
      <div class="variant-row">
        <span class="badge quant">{v.quantization}</span>
        <div class="variant-stats">
          <span class="stat context">
            <span class="stat-label">Context</span>
            <span class="stat-value">{contextLabel(v.maxCtxK)}</span>
          </span>
          {#if v.tokPerSec != null}
            <span class="stat speed">
              <span class="stat-label">Speed</span>
              <span class="stat-value">{tokLabel(v.tokPerSec)}</span>
            </span>
          {/if}
        </div>
      </div>
      {#if v.ctxInfo}
        <p class="reason variant-reason ram-note">{contextLabel(v.ctxInfo.vramCtxK)} on GPU, {contextLabel(v.ctxInfo.ramCtxK)} extended via system RAM</p>
      {/if}
      {#if v.active_weight_gb}
        <p class="reason variant-reason moe-note">MoE — speed based on ~{v.active_weight_gb} GB active experts plus per-token routing overhead (full {v.weight_gb} GB loaded in VRAM)</p>
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet tightVariants(g)}
  <div class="variants">
    {#each g.variants as v}
      <div class="variant-row">
        <span class="badge quant">{v.quantization}</span>
        <div class="variant-stats">
          <span class="stat context">
            <span class="stat-label">Context</span>
            <span class="stat-value">{v.maxCtxK > 0 ? contextLabel(v.maxCtxK) : '—'}</span>
          </span>
          {#if v.tokPerSec != null}
            <span class="stat speed">
              <span class="stat-label">Speed</span>
              <span class="stat-value">{tokLabel(v.tokPerSec)}</span>
            </span>
          {/if}
        </div>
      </div>
      {#if v.offloadInfo}
        <p class="reason variant-reason offload-note">Requires {v.offloadInfo.gpuWeightGB.toFixed(1)} GB GPU + {v.offloadInfo.ramWeightGB.toFixed(1)} GB system RAM (~{v.offloadInfo.estimatedLayers} layers offloaded) — ~{v.offloadInfo.penaltyPercent}% slower</p>
      {/if}
      {#if v.ctxInfo}
        <p class="reason variant-reason ram-note">{contextLabel(v.ctxInfo.vramCtxK)} on GPU, {contextLabel(v.ctxInfo.ramCtxK)} extended via system RAM</p>
      {/if}
      {#if v.maxCtxK < TIGHT_FIT_CONTEXT_K && !v.offloadInfo}
        <p class="reason variant-reason">Only {v.maxCtxK > 0 ? contextLabel(v.maxCtxK) : 'minimal'} context — under the {contextLabel(TIGHT_FIT_CONTEXT_K)} needed to be practical</p>
      {/if}
      {#if v.active_weight_gb}
        <p class="reason variant-reason moe-note">MoE — speed based on ~{v.active_weight_gb} GB active experts plus per-token routing overhead (full {v.weight_gb} GB loaded in VRAM)</p>
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet noFitVariants(g)}
  <div class="variants">
    {#each g.variants as v}
      <div class="variant-row">
        <span class="badge quant">{v.quantization}</span>
        {#if v.shortfallGB > 0}
          <span class="variant-need">Needs {(v.weight_gb + v.kv_per_1k_gb).toFixed(1)} GB — {v.shortfallGB.toFixed(1)} GB over</span>
        {:else}
          <span class="variant-need">Weights fit, but no room left for context</span>
        {/if}
      </div>
    {/each}
  </div>
{/snippet}

{#snippet modelItem(g, key)}
  <li>
    {@render modelHeader(g)}
    {#if key === 'fits'}
      {@render fitsVariants(g)}
    {:else if key === 'tight'}
      {@render tightVariants(g)}
    {:else}
      {@render noFitVariants(g)}
    {/if}
    {#each g.otherVariants as v}
      <div class="variant-row other-variant">
        <span class="badge quant">{v.quantization}</span>
        <span class="variant-need">{otherVariantNote(v)}</span>
      </div>
    {/each}
    {#if key === 'fits' || key === 'tight'}
      {@render rowRun?.(g)}
    {/if}
    {#if key !== 'fits' && upgradeSuggestions.has(g.name)}
      <!-- The list renders once opened: closed, every card's three picks were
           about 2 KiB gzipped of each GPU page's HTML (most in the dialogs) -->
      <details class="upgrade" ontoggle={(e) => { if (e.currentTarget.open) upgradeOpened = new Set(upgradeOpened).add(g.name); }}>
        <summary>GPUs that can run this</summary>
        {#if upgradeOpened.has(g.name)}
          <CheapestGpus picks={upgradeSuggestions.get(g.name)} {pageType} placement="results_upgrade" />
        {/if}
      </details>
    {/if}
  </li>
{/snippet}

<!-- One status group: a short preview, with the full list in a dialog. The dialog
     is always rendered (closed) so prerendered pages keep every model link.
     Doesn't fit previews only the "almost fits" models; its dialog lists all,
     closest first, the far ones under their own heading. -->
{#snippet group(b)}
  {@const total = b.list.length + b.far.length}
  {#if total > 0}
    <div class="group {b.cls}" id="group-{b.key}">
      <h3>{b.title} <span class="group-count">{b.list.length}</span></h3>
      {#if b.list.length > 0}
        <ul>
          {#each b.list.slice(0, PREVIEW_COUNT) as g (g.name)}
            {@render modelItem(g, b.key)}
          {/each}
        </ul>
      {:else}
        <p class="group-empty">Nothing within {ALMOST_FITS_FACTOR}× your memory.</p>
      {/if}
      {#if total > PREVIEW_COUNT || b.far.length > 0}
        <button type="button" class="view-all" onclick={() => openDialog(b.key)}>
          View all {total}{b.far.length > 0 || b.key === 'noFit' ? " that don't fit" : ''} →
        </button>
      {/if}
    </div>
    {#if total > PREVIEW_COUNT || b.far.length > 0}
      <dialog class="group-dialog" bind:this={dialogs[b.key]} onclick={closeOnBackdrop} aria-labelledby="dialog-title-{b.key}">
        <div class="dialog-inner group {b.cls}">
          <div class="dialog-head">
            <h3 id="dialog-title-{b.key}">{b.dialogTitle ?? b.title} <span class="group-count">{total}</span></h3>
            <button type="button" class="dialog-close" onclick={() => dialogs[b.key]?.close()} aria-label="Close">✕</button>
          </div>
          {#if builtFor[b.key] === results}
          <ul class="dialog-list">
            {#each b.list as g (g.name)}
              {@render modelItem(g, b.key)}
            {/each}
            {#if b.far.length > 0}
              <li class="far-heading">Need more than {ALMOST_FITS_FACTOR}× your memory ({b.far.length})</li>
              {#each b.far as g (g.name)}
                {@render modelItem(g, b.key)}
              {/each}
            {/if}
          </ul>
          {/if}
        </div>
      </dialog>
    {/if}
  {/if}
{/snippet}

{#if results != null}
  <section class="results">
    <p class="summary" use:watchSeen={!pick && groupedFits.length === 0}>
      <strong>{summary.runs}</strong> of {summary.total} models run on
      <!-- One line of blocks: a line break between them would print a space before the ";" -->
      <strong>{vram} GB</strong>{#if systemRamGB != null}&nbsp;VRAM + <strong>{systemRamGB} GB</strong> system RAM{/if}{#if minContextK != null}{' '}with at least <strong>{contextLabel(minContextK)}</strong> context{/if}{#if minTokPerSec != null && speedKnown}{' '}at <strong>{minTokPerSec}+ tok/s</strong>{/if}{#if requiredFeatures.length > 0}{' '}with <strong>{requiredFeatures.map((f) => FEATURE_LABELS[f] ?? f).join(' + ')}</strong>{/if}{#if summary.counts.filteredOut > 0}; <a href="#group-filteredOut" onclick={() => (hiddenOpen = true)}>{summary.counts.filteredOut} hidden by your filters</a>{/if}
    </p>

    {#if pick}
      <div class="answer" use:watchSeen={true}>
        {@render answer?.(pick, modelHref(pick.entry.name))}
      </div>
    {/if}

    <ResultsSummary {summary} {showTopPicks} pickName={pick?.entry.name ?? null} {linkQuery} />
    <div class="results-meta">
      <div class="sort-control">
        <label for="sort-select">Ranked by</label>
        <select id="sort-select" value={sortBy} onchange={onSortByChange}>
          <option value="mmlu">MMLU</option>
          <option value="swe-bench">SWE-Bench</option>
        </select>
        <span class="tooltip-wrap" tabindex="0" role="button" aria-label="What is {benchmarkName}?">
          <span class="info-icon">?</span>
          <span class="tooltip">{benchmarkExplainer}</span>
        </span>
      </div>
      <button class="copy-btn" onclick={copyLink} aria-label="Copy link to clipboard">
        {#if copyState === 'copied'}
          <svg class="copy-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
          Copied
        {:else if copyState === 'error'}
          Failed
        {:else}
          <svg class="copy-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
          Copy link
        {/if}
      </button>
    </div>

    {@render group(buckets[0])}
    <!-- Optional content after the first group (the home tool's ad) -->
    {@render afterFits?.()}
    {@render group(buckets[1])}

    <!-- Models that run but fail a filter the user set: listed, collapsed, with the reason -->
    {#if groupedHidden.length > 0}
      <details class="group hidden-group" id="group-filteredOut" bind:open={hiddenOpen}>
        <summary><h3>Hidden by your filters <span class="group-count">{groupedHidden.length}</span></h3></summary>
        <ul>
          {#each groupedHidden as g (g.name)}
            <li class="hidden-item">
              <a class="model-name" href={modelHref(g.name)}>{g.name}</a>
              <span class="variant-need">{hiddenReasons(g.variants[0]).join(' · ')}</span>
            </li>
          {/each}
        </ul>
      </details>
    {/if}

    <!-- Optional content before the doesn't-fit group (the email signup on GPU pages, upgrades on the home tool) -->
    {@render beforeNoFit?.()}

    {@render group(buckets[2])}
  </section>
{/if}

<style>
  .results {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }

  .summary {
    font-size: 0.95rem;
    color: var(--text-muted);
    margin-bottom: -0.9rem;
  }

  .summary a {
    color: var(--accent);
  }

  .summary strong {
    color: var(--text);
  }

  .results-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    flex-wrap: wrap;
  }

  .sort-control {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .sort-control label {
    font-weight: 500;
    white-space: nowrap;
  }

  .sort-control select {
    padding: 0.25rem 0.5rem;
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: border-color 0.15s;
  }

  .sort-control select:focus {
    outline: none;
    border-color: var(--accent);
  }

  .sort-control select:hover {
    border-color: var(--accent);
  }

  .copy-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.3rem 0.65rem;
    font-size: 0.78rem;
    font-weight: 500;
    color: var(--text-muted);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: color 0.15s, border-color 0.15s, background 0.15s;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .copy-btn:hover {
    color: var(--text);
    border-color: var(--accent);
    background: var(--surface-hover);
  }

  .copy-icon {
    width: 0.9rem;
    height: 0.9rem;
  }

  .tooltip-wrap {
    position: relative;
    display: inline-flex;
    cursor: help;
    outline: none;
  }

  .info-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1rem;
    height: 1rem;
    border-radius: 50%;
    border: 1px solid var(--text-muted);
    font-size: 0.65rem;
    font-weight: 600;
    color: var(--text-muted);
    flex-shrink: 0;
    transition: border-color 0.15s, color 0.15s;
  }

  .tooltip-wrap:hover .info-icon,
  .tooltip-wrap:focus .info-icon {
    border-color: var(--accent);
    color: var(--accent);
  }

  .tooltip {
    display: none;
    position: absolute;
    bottom: calc(100% + 0.5rem);
    left: 50%;
    transform: translateX(-50%);
    width: max-content;
    max-width: 280px;
    padding: 0.55rem 0.75rem;
    background: var(--surface, #1e1e2e);
    border: 1px solid var(--border, #333);
    border-radius: 6px;
    font-size: 0.78rem;
    line-height: 1.45;
    color: var(--text, #e0e0e0);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
    z-index: 100;
    pointer-events: none;
  }

  .tooltip-wrap:hover .tooltip,
  .tooltip-wrap:focus .tooltip {
    display: block;
  }

  /* Groups */
  .group {
    padding: 1rem 1.25rem;
    border-radius: var(--radius);
    border: 1px solid var(--border);
  }

  .group.fits {
    background: var(--fits-dim);
    border-color: var(--fits-border);
  }

  .group.tight {
    background: var(--tight-dim);
    border-color: var(--tight-border);
  }

  .group.no-fit {
    background: var(--no-fit-dim);
    border-color: var(--no-fit-border);
  }

  .group h3 {
    font-size: 0.85rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    margin-bottom: 0.75rem;
  }

  .group h3 {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
  }

  .group-count {
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--text-muted);
  }

  .group {
    scroll-margin-top: 1rem;
  }

  .view-all {
    display: block;
    width: 100%;
    margin-top: 0.5rem;
    padding: 0.45rem;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--text);
    background: rgba(0, 0, 0, 0.2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
  }

  .view-all:hover {
    border-color: var(--accent);
    background: var(--surface-hover);
  }

  /* Full-list dialog */
  .group-dialog {
    /* app.css resets margin on everything; auto margins are what center a modal */
    margin: auto;
    width: min(760px, calc(100% - 2rem));
    max-height: 85vh;
    overflow: hidden;
    padding: 0;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }

  .group-dialog::backdrop {
    background: rgba(0, 0, 0, 0.65);
  }

  /* Lock the page behind an open dialog so only the list scrolls */
  :global(html:has(.group-dialog[open])) {
    overflow: hidden;
  }

  .dialog-inner {
    display: flex;
    flex-direction: column;
    max-height: calc(85vh - 2px); /* inside the dialog's 1px border */
    border-radius: 0;
    border: none;
  }

  .dialog-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 0.75rem;
  }

  .dialog-head h3 {
    margin-bottom: 0;
  }

  .dialog-close {
    padding: 0.2rem 0.55rem;
    font-size: 0.9rem;
    color: var(--text-muted);
    background: none;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .dialog-close:hover {
    color: var(--text);
    border-color: var(--accent);
  }

  .dialog-list {
    overflow-y: auto;
    min-height: 0;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: var(--border) transparent;
    padding-right: 0.25rem;
  }

  /* Opening a dialog lays out only the rows in view; the rest wait until
     they're scrolled to (the size they remember once laid out) */
  .dialog-list > li {
    content-visibility: auto;
    contain-intrinsic-size: auto 7rem;
  }

  .group-empty {
    font-size: 0.85rem;
    color: var(--text-muted);
  }

  /* Hidden by your filters: collapsed, neutral */
  .hidden-group {
    background: var(--surface);
  }

  .hidden-group summary {
    cursor: pointer;
    list-style-position: inside;
  }

  .hidden-group summary h3 {
    display: inline-flex;
    margin-bottom: 0;
    color: var(--text-muted);
  }

  .hidden-group[open] summary {
    margin-bottom: 0.75rem;
  }

  .hidden-item {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.75rem;
  }

  .far-heading {
    margin-top: 0.5rem;
    padding: 0.25rem 0;
    background: none;
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }

  .group.fits h3 { color: var(--fits); }
  .group.tight h3 { color: var(--tight); }
  .group.no-fit h3 { color: var(--no-fit); }

  /* List */
  ul {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  li {
    padding: 0.65rem 0.85rem;
    background: rgba(0, 0, 0, 0.2);
    border-radius: var(--radius-sm);
  }

  .model-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .model-info {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.35rem 0.5rem;
    min-width: 0;
  }

  .model-name {
    font-weight: 600;
    color: inherit;
    text-decoration: none;
  }

  .model-name:hover {
    color: var(--accent);
    text-decoration: underline;
  }

  .badge {
    font-size: 0.75rem;
    padding: 0.15rem 0.45rem;
    border-radius: 4px;
    font-weight: 500;
  }

  .badge.quant {
    background: var(--accent-dim);
    color: var(--accent);
  }

  .badge.params {
    background: rgba(255, 255, 255, 0.06);
    color: var(--text-muted);
  }

  .model-stats {
    display: flex;
    gap: 1rem;
    margin-left: auto;
    flex-shrink: 0;
  }

  .stat {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    font-size: 0.8rem;
    line-height: 1.3;
  }

  .stat-label {
    color: var(--text-muted);
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .stat-value {
    font-weight: 600;
  }

  .stat.quality-stat .stat-value {
    font-weight: 700;
  }

  .stat.context .stat-value {
    color: var(--accent);
  }

  .stat.speed .stat-value {
    color: var(--fits);
  }

  /* Quality tier badges */
  .badge.quality {
    font-size: 0.7rem;
    font-weight: 600;
    letter-spacing: 0.02em;
  }

  .badge.quality.tier-excellent {
    background: rgba(76, 175, 80, 0.15);
    color: #66bb6a;
  }

  .badge.quality.tier-great {
    background: rgba(33, 150, 243, 0.15);
    color: #42a5f5;
  }

  .badge.quality.tier-good {
    background: rgba(156, 39, 176, 0.15);
    color: #ab47bc;
  }

  .badge.quality.tier-fair {
    background: rgba(255, 167, 38, 0.15);
    color: #ffa726;
  }

  .badge.quality.tier-basic {
    background: rgba(255, 255, 255, 0.06);
    color: var(--text-muted);
  }

  .badge.quality.tier-na {
    background: rgba(255, 255, 255, 0.04);
    color: var(--text-muted);
    font-style: italic;
  }

  /* Feature badges */
  .badge.feature {
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.02em;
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

  /* Variant rows */
  .variants {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    margin-top: 0.45rem;
    padding-top: 0.4rem;
    border-top: 1px solid rgba(255, 255, 255, 0.06);
  }

  .variant-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.2rem 0.35rem;
    border-radius: 3px;
    font-size: 0.82rem;
  }

  .variant-stats {
    display: flex;
    gap: 1rem;
    margin-left: auto;
  }

  /* Upgrade suggestions under tight / doesn't-fit models */
  .upgrade {
    margin-top: 0.45rem;
    padding-top: 0.4rem;
    border-top: 1px solid rgba(255, 255, 255, 0.06);
  }

  .upgrade summary {
    cursor: pointer;
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--accent);
    margin-bottom: 0.4rem;
  }

  .upgrade:not([open]) summary {
    margin-bottom: 0;
  }

  /* A quantization that does worse than the model's listed status */
  .other-variant {
    opacity: 0.55;
  }

  .variant-need {
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .reason {
    margin-top: 0.3rem;
    font-size: 0.8rem;
    font-style: italic;
    color: var(--text-muted);
  }

  .reason.variant-reason {
    margin-top: 0;
    margin-bottom: 0.15rem;
    padding-left: 1.85rem; /* indent past the quant badge */
    font-size: 0.75rem;
  }

  .reason.offload-note {
    color: var(--tight, #ffa726);
    font-style: normal;
  }

  .reason.ram-note {
    color: var(--text-muted);
    font-style: normal;
    opacity: 0.85;
  }

  .reason.moe-note {
    color: var(--accent);
    font-style: normal;
    opacity: 0.8;
  }

  @media (max-width: 600px) {
    .model-row {
      flex-direction: column;
      align-items: flex-start;
    }

    .model-stats {
      width: 100%;
      justify-content: flex-start;
      margin-left: 0;
    }

    .stat {
      align-items: flex-start;
    }

    .group {
      padding: 0.75rem 0.85rem;
    }

    li {
      padding: 0.55rem 0.65rem;
    }

    .variant-stats {
      margin-left: 0;
    }

    .reason.variant-reason {
      padding-left: 0;
    }
  }
</style>
