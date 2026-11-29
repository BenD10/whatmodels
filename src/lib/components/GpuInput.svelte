<script>
  import { onMount, onDestroy, tick, untrack } from 'svelte';
  import gpus from '$lib/data/gpus.json';
  import SearchSelect from './SearchSelect.svelte';
  import MultiSelect from './MultiSelect.svelte';
  import { trackGpuSelected, trackManualVram, trackFilterChanged, createInputTracker } from '$lib/analytics.js';
  import { calcMultiGpuResources, effectiveBandwidth } from '$lib/calculations.js';
  import { activeFilterCount } from '$lib/hardware.js';

  const gpuItems = gpus.map((g) => ({
    id: g.id,
    label: g.vram_options
      ? g.name
      : `${g.name} (${g.vram_gb} GB)`,
    group: g.manufacturer,
  }));

  const CONTEXT_OPTIONS = [
    { value: null, label: 'Any' },
    { value: 32, label: '32K' },
    { value: 64, label: '64K' },
    { value: 128, label: '128K' },
    { value: 200, label: '200K' },
  ];

  const SPEED_OPTIONS = [
    { value: null, label: 'Any' },
    { value: 5, label: '5 tok/s' },
    { value: 10, label: '10 tok/s' },
    { value: 20, label: '20 tok/s' },
    { value: 30, label: '30 tok/s' },
    { value: 50, label: '50 tok/s' },
    { value: 100, label: '100 tok/s' },
  ];

  // Common VRAM sizes as one-tap chips; "Other" opens a box for any value
  const VRAM_CHIPS = [6, 8, 12, 16, 24, 32, 48, 64, 96, 128];
  // System RAM sizes; "Other" opens a box for any value
  const RAM_CHOICES = [16, 32, 64, 96, 128];
  const QUANTITY_CHOICES = [1, 2, 3, 4, 5, 6, 7, 8];

  const FEATURE_OPTIONS = [
    { id: 'vision', label: 'Vision' },
    { id: 'reasoning', label: 'Reasoning' },
    { id: 'tool_use', label: 'Tool use' },
  ];

  let {
    vram = $bindable(null),
    bandwidth = $bindable(null),
    minContextK = $bindable(null),
    minTokPerSec = $bindable(null),
    requiredFeatures = $bindable([]),
    systemRamGB = $bindable(null),
    initialGpuId = '',
    initialMemIdx = '',
    initialManualVram = '',
    initialContextK = '',
    initialSpeed = '',
    initialFeatures = [],
    initialSystemRam = '',
    initialGpuQuantity = '1',
    // Opened with the hardware already set (a shared link): phones see hwSummary
    // and the results instead of the form, until "Change"
    presetFromUrl = false,
    hwSummary = null,
    // The use-case chip raises the context minimum above this field's: say so
    // under it ("Coding asks for at least 128K")
    contextNote = null,
    onstatechange = () => {},
    // A GPU (or a chip's memory size) was picked: the page can bring the results into view
    onhardwarepicked = () => {},
  } = $props();

  let folded = $state(untrack(() => presetFromUrl));
  let filtersOpen = $state(false);
  let formBody;

  // The head script in +page.svelte folds the form before first paint (html.hw-preset);
  // from here on `folded` decides, so drop the class
  onMount(() => document.documentElement.classList.remove('hw-preset'));

  // Show the form; focus moves to it (not into the GPU search, whose list and
  // keyboard would cover the other fields)
  async function unfold() {
    folded = false;
    await tick();
    formBody?.focus();
  }

  // Seeded once from the URL-derived initial* props; after that the user owns these
  let selectedGpuId = $state(untrack(() => initialGpuId));
  let manualVram = $state(untrack(() => initialManualVram));
  let contextSelection = $state(untrack(() => (initialContextK !== '' ? Number(initialContextK) : '')));
  let speedSelection = $state(untrack(() => (initialSpeed !== '' ? Number(initialSpeed) : '')));
  let selectedMemoryIdx = $state(untrack(() => (initialMemIdx !== '' ? Number(initialMemIdx) : '')));
  let featureSelection = $state(untrack(() => (initialFeatures.length > 0 ? [...initialFeatures] : [])));
  let systemRamInput = $state(untrack(() => initialSystemRam));
  let gpuQuantity = $state(untrack(() => initialGpuQuantity !== '' ? Number(initialGpuQuantity) : 1));

  // A VRAM that isn't one of the chips (from the URL, or typed) shows in the Other box
  let vramOther = $state(untrack(() => initialManualVram !== '' && !VRAM_CHIPS.includes(Number(initialManualVram))));
  let vramOtherInput = $state();
  // The RAM select: '' (none), one of RAM_CHOICES, or 'other' with systemRamInput typed
  let ramChoice = $state(untrack(() => {
    if (initialSystemRam === '') return '';
    return RAM_CHOICES.includes(Number(initialSystemRam)) ? String(Number(initialSystemRam)) : 'other';
  }));
  let ramOtherInput = $state();
  // The GPU count stays behind "+ I have more than one" unless the link has several
  let quantityOpen = $state(untrack(() => Number(initialGpuQuantity) > 1));

  // Number inputs update the results on every keystroke, but are tracked once per
  // change: after a quiet period, or straight away on blur (see createInputTracker).
  const manualVramTracker = createInputTracker((v) => trackManualVram(v));
  const systemRamTracker = createInputTracker((v) => trackFilterChanged('system_ram', v), {
    initial: untrack(() => {
      const val = parseFloat(initialSystemRam);
      return !Number.isNaN(val) && val > 0 ? val : null;
    }),
  });
  const quantityTracker = createInputTracker((v) => trackFilterChanged('gpu_quantity', v), {
    initial: untrack(() => gpuQuantity),
  });

  // Don't lose a pending event on client-side navigation
  onDestroy(() => {
    manualVramTracker.flush();
    systemRamTracker.flush();
    quantityTracker.flush();
  });

  // Track per-GPU base VRAM/bandwidth so we can recalculate when quantity changes
  let baseVram = $state(null);
  let baseBandwidth = $state(null);

  // Derived: does the selected GPU have configurable memory?
  let selectedGpu = $derived(gpus.find((g) => g.id === selectedGpuId) ?? null);
  let hasMemoryOptions = $derived(!!selectedGpu?.vram_options);

  /** Recalculate effective VRAM/bandwidth from base values and GPU quantity. */
  function applyMultiGpu() {
    if (baseVram == null) {
      vram = null;
      bandwidth = null;
      return;
    }
    const res = calcMultiGpuResources(baseVram, baseBandwidth, gpuQuantity);
    vram = res.vram;
    bandwidth = res.bandwidth;
  }

  function fireStateChange() {
    onstatechange({
      gpuId: selectedGpuId,
      memIdx: selectedMemoryIdx,
      manualVram,
      contextK: contextSelection,
      speed: speedSelection,
      features: featureSelection,
      systemRam: systemRamInput,
      gpuQuantity: String(gpuQuantity),
    });
  }

  function onGpuChange() {
    manualVram = '';
    vramOther = false;
    selectedMemoryIdx = '';
    const gpu = selectedGpu;
    if (!gpu) {
      baseVram = null;
      baseBandwidth = null;
    } else if (gpu.vram_options) {
      // Two-step: wait for memory selection
      baseVram = null;
      baseBandwidth = null;
    } else {
      baseVram = gpu.vram_gb;
      baseBandwidth = effectiveBandwidth(gpu);
      trackGpuSelected(gpu.name, gpu.vram_gb, gpu.bandwidth_gbps);
    }
    applyMultiGpu();
    fireStateChange();
    if (vram != null) onhardwarepicked();
  }

  function onMemoryChange() {
    if (selectedMemoryIdx === '' || !selectedGpu?.vram_options) {
      baseVram = null;
      baseBandwidth = null;
      applyMultiGpu();
      fireStateChange();
      return;
    }
    const idx = Number(selectedMemoryIdx);
    const opt = selectedGpu.vram_options[idx];
    if (!opt) {
      baseVram = null;
      baseBandwidth = null;
      applyMultiGpu();
      fireStateChange();
      return;
    }
    baseVram = opt.vram_gb;
    baseBandwidth = effectiveBandwidth(selectedGpu, opt);
    trackGpuSelected(selectedGpu.name, opt.vram_gb, opt.bandwidth_gbps);
    applyMultiGpu();
    fireStateChange();
    onhardwarepicked();
  }

  function onManualInput() {
    selectedGpuId = '';
    const val = parseFloat(manualVram);
    baseVram = !Number.isNaN(val) && val > 0 ? val : null;
    baseBandwidth = null; // unknown for manual entry
    applyMultiGpu();
    manualVramTracker.update(vram);
    fireStateChange();
  }

  // A chip is the same as typing that VRAM by hand, sent as one event
  function pickVram(v) {
    vramOther = false;
    manualVram = String(v);
    onManualInput();
    manualVramTracker.flush();
  }

  async function pickVramOther() {
    vramOther = true;
    await tick();
    vramOtherInput?.focus();
  }

  function onRamChoice() {
    if (ramChoice === 'other') {
      onSystemRamInput();
      tick().then(() => ramOtherInput?.focus());
      return;
    }
    systemRamInput = ramChoice;
    onSystemRamInput();
    systemRamTracker.flush();
  }

  async function openQuantity() {
    quantityOpen = true;
    await tick();
    document.getElementById('gpu-quantity')?.focus();
  }

  function onContextChange() {
    minContextK = contextSelection === '' ? null : Number(contextSelection);
    trackFilterChanged('min_context', minContextK);
    fireStateChange();
  }

  // Speed needs the GPU's bandwidth: with VRAM entered by hand the filter can't apply
  let speedApplies = $derived(vram == null || bandwidth != null);
  // The GPU count is part of the hardware now, not a filter
  let filterCount = $derived(activeFilterCount({ minContextK, minTokPerSec, speedApplies, requiredFeatures, systemRamGB }));

  function onSpeedChange() {
    minTokPerSec = speedSelection === '' ? null : Number(speedSelection);
    trackFilterChanged('min_speed', minTokPerSec);
    fireStateChange();
  }

  function onFeaturesChange() {
    requiredFeatures = [...featureSelection];
    trackFilterChanged('features', featureSelection.join(','));
    fireStateChange();
  }

  function onSystemRamInput() {
    const val = parseFloat(systemRamInput);
    systemRamGB = !Number.isNaN(val) && val > 0 ? val : null;
    systemRamTracker.update(systemRamGB);
    fireStateChange();
  }

  function onQuantityChange() {
    gpuQuantity = Math.max(1, Math.min(8, Math.floor(Number(gpuQuantity) || 1)));
    applyMultiGpu();
    quantityTracker.update(gpuQuantity);
    quantityTracker.flush();
    fireStateChange();
  }

  // Apply initial values on mount (from URL query params)
  onMount(() => {
    if (initialGpuId) {
      const gpu = gpus.find((g) => g.id === initialGpuId) ?? null;
      if (gpu) {
        if (gpu.vram_options) {
          if (initialMemIdx !== '') {
            const opt = gpu.vram_options[Number(initialMemIdx)];
            if (opt) {
              baseVram = opt.vram_gb;
              baseBandwidth = effectiveBandwidth(gpu, opt);
            }
          }
        } else {
          baseVram = gpu.vram_gb;
          baseBandwidth = effectiveBandwidth(gpu);
        }
      }
    } else if (initialManualVram) {
      const val = parseFloat(initialManualVram);
      if (!Number.isNaN(val) && val > 0) {
        baseVram = val;
        baseBandwidth = null;
      }
    }

    // Parse initial GPU quantity
    if (initialGpuQuantity !== '' && initialGpuQuantity !== '1') {
      const qty = Number(initialGpuQuantity);
      if (Number.isInteger(qty) && qty >= 1 && qty <= 8) {
        gpuQuantity = qty;
      }
    }

    // Apply multi-GPU resources
    applyMultiGpu();

    if (initialContextK !== '') {
      minContextK = Number(initialContextK);
    }
    if (initialSpeed !== '') {
      minTokPerSec = Number(initialSpeed);
    }
    if (initialFeatures.length > 0) {
      requiredFeatures = [...initialFeatures];
    }

    if (initialSystemRam !== '') {
      const val = parseFloat(initialSystemRam);
      if (!Number.isNaN(val) && val > 0) {
        systemRamGB = val;
      }
    }
  });
</script>

<section class="gpu-input" class:folded>
  <!-- One line instead of the form, on phones, when the link set the hardware.
       Always in the markup so it holds its height from the first paint. -->
  <div class="hw-summary">
    <span class="hw-text">{#if hwSummary}<span class="hw-label">Your hardware:</span> <strong>{hwSummary}</strong>{/if}</span>
    <button type="button" class="change-btn" onclick={unfold} aria-label="Change hardware">Change</button>
  </div>

  <div class="form-body" bind:this={formBody} tabindex="-1">
    <div class="row gpu-row">
      <div class="field gpu-field">
        <label for="gpu-select">Select your GPU</label>
        <SearchSelect
          id="gpu-select"
          items={gpuItems}
          bind:value={selectedGpuId}
          placeholder="Search GPUs…"
          onchange={onGpuChange}
        />
      </div>

      {#if hasMemoryOptions}
        <div class="field memory-field">
          <label for="memory-select">Memory</label>
          <select id="memory-select" bind:value={selectedMemoryIdx} onchange={onMemoryChange}>
            <option value="">Select memory…</option>
            {#each selectedGpu.vram_options as opt, i}
              <option value={i}>{opt.vram_gb} GB</option>
            {/each}
          </select>
        </div>
      {/if}

    </div>

    <div class="field vram-field" role="group" aria-labelledby="vram-label">
      <span class="label" id="vram-label">Or pick your VRAM (GB)</span>
      <div class="chips">
        {#each VRAM_CHIPS as v}
          <button
            type="button"
            class="chip"
            aria-pressed={!vramOther && manualVram !== '' && Number(manualVram) === v}
            aria-label="{v} GB VRAM"
            onclick={() => pickVram(v)}
          >{v}</button>
        {/each}
        <button type="button" class="chip" aria-pressed={vramOther} aria-label="Other VRAM amount" onclick={pickVramOther}>Other</button>
        {#if vramOther}
          <span class="other-wrap">
            <input
              id="vram-manual"
              type="number"
              min="0"
              step="0.5"
              placeholder="e.g. 20"
              aria-label="VRAM in GB"
              bind:this={vramOtherInput}
              bind:value={manualVram}
              oninput={onManualInput}
              onblur={manualVramTracker.flush}
            />
            <span class="input-suffix">GB</span>
          </span>
        {/if}
      </div>
    </div>

    <div class="quantity-row">
      {#if quantityOpen}
        <div class="field quantity-field">
          <label for="gpu-quantity">Number of GPUs</label>
          <div class="quantity-wrap">
            <select id="gpu-quantity" bind:value={gpuQuantity} onchange={onQuantityChange}>
              {#each QUANTITY_CHOICES as n}
                <option value={n}>×{n}</option>
              {/each}
            </select>
            {#if gpuQuantity > 1 && vram != null}
              <span class="quantity-hint">= {vram} GB</span>
            {/if}
          </div>
        </div>
      {:else}
        <button type="button" class="more-gpus" aria-expanded="false" onclick={openQuantity}>+ I have more than one</button>
      {/if}
    </div>

    <!-- On phones the filters fold behind this button; on wider screens they always show -->
    <button
      type="button"
      class="filters-toggle"
      aria-expanded={filtersOpen}
      aria-controls="filters"
      onclick={() => (filtersOpen = !filtersOpen)}
    >
      <span>{filterCount > 0 ? `Filters (${filterCount})` : 'Filters'}</span>
      <span class="chevron" aria-hidden="true">{filtersOpen ? '▴' : '▾'}</span>
    </button>

    <div class="row filters" id="filters" class:open={filtersOpen}>
      <div class="field">
        <label for="context-select">Minimum context window</label>
        <select id="context-select" aria-describedby={contextNote ? 'context-hint' : undefined} bind:value={contextSelection} onchange={onContextChange}>
          {#each CONTEXT_OPTIONS as opt}
            <option value={opt.value ?? ''}>{opt.label}</option>
          {/each}
        </select>
        {#if contextNote}
          <span class="field-hint" id="context-hint">{contextNote}</span>
        {/if}
      </div>

      <div class="field">
        <label for="speed-select">Minimum tokens/sec</label>
        <select id="speed-select" bind:value={speedSelection} onchange={onSpeedChange} disabled={!speedApplies} aria-describedby={speedApplies ? undefined : 'speed-hint'}>
          {#each SPEED_OPTIONS as opt}
            <option value={opt.value ?? ''}>{opt.label}</option>
          {/each}
        </select>
        {#if !speedApplies}
          <span class="field-hint" id="speed-hint">Pick your GPU to see speeds</span>
        {/if}
      </div>

      <div class="field">
        <label for="features-select">Required features</label>
        <MultiSelect
          id="features-select"
          items={FEATURE_OPTIONS}
          bind:selected={featureSelection}
          placeholder="Any"
          onchange={onFeaturesChange}
        />
      </div>

      <div class="field ram-field">
        <label for="system-ram-select">
          System RAM
          <span class="optional-label">(optional)</span>
          <span class="tooltip-wrap" tabindex="0" role="button" aria-label="What is system RAM offloading?">
            <span class="info-icon">?</span>
            <span class="tooltip">Enter your system RAM to enable offloading. Models can use system memory to extend context windows or run larger models at reduced speed.</span>
          </span>
        </label>
        <div class="ram-input-wrap">
          <select id="system-ram-select" bind:value={ramChoice} onchange={onRamChoice}>
            <option value="">None</option>
            {#each RAM_CHOICES as r}
              <option value={String(r)}>{r} GB</option>
            {/each}
            <option value="other">Other…</option>
          </select>
          {#if ramChoice === 'other'}
            <input
              id="system-ram"
              type="number"
              min="0"
              step="1"
              placeholder="e.g. 48"
              aria-label="System RAM in GB"
              bind:this={ramOtherInput}
              bind:value={systemRamInput}
              oninput={onSystemRamInput}
              onblur={systemRamTracker.flush}
            />
            <span class="input-suffix">GB</span>
          {/if}
        </div>
      </div>
    </div>

  </div>
</section>

<style>
  .gpu-input,
  .form-body {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .form-body:focus {
    outline: none;
  }

  .gpu-input {
    padding: 1.25rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 1rem;
  }

  .gpu-row {
    justify-content: space-between;
  }

  /* Top-aligned, so a hint under one filter doesn't push the others down */
  .filters {
    align-items: flex-start;
  }

  .gpu-field {
    flex: 1;
    min-width: 0;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }

  .chip {
    min-width: 2.75rem;
    min-height: 2.25rem;
    padding: 0.35rem 0.6rem;
    font-size: 0.9rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
  }

  .chip:hover,
  .chip:focus-visible {
    border-color: var(--accent);
  }

  .chip:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .chip[aria-pressed='true'] {
    color: var(--accent);
    background: var(--accent-dim);
    border-color: var(--accent);
  }

  .other-wrap {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }

  .other-wrap input[type="number"] {
    width: 6.5rem;
  }

  .quantity-row {
    display: flex;
  }

  .more-gpus {
    padding: 0.2rem 0;
    font-size: 0.85rem;
    font-weight: 500;
    color: var(--accent);
    background: none;
    border: none;
    cursor: pointer;
  }

  .more-gpus:hover {
    text-decoration: underline;
  }

  .quantity-field select {
    min-width: 0;
    width: 5.5rem;
  }

  .quantity-wrap {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .quantity-hint {
    font-size: 0.8rem;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  label,
  .label {
    font-size: 0.8rem;
    font-weight: 500;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  select, input {
    padding: 0.55rem 0.75rem;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    transition: border-color 0.15s;
  }

  select:focus, input:focus {
    outline: none;
    border-color: var(--accent);
  }

  select {
    min-width: 180px;
    cursor: pointer;
  }

  input[type="number"] {
    width: 110px;
  }

  .optional-label {
    font-weight: 400;
    font-size: 0.7rem;
    color: var(--text-muted);
    text-transform: none;
    letter-spacing: normal;
  }

  .tooltip-wrap {
    position: relative;
    display: inline-flex;
    cursor: help;
    outline: none;
    vertical-align: middle;
  }

  .info-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 0.85rem;
    height: 0.85rem;
    border-radius: 50%;
    border: 1px solid var(--text-muted);
    font-size: 0.55rem;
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
    max-width: 260px;
    padding: 0.55rem 0.75rem;
    background: var(--surface, #1e1e2e);
    border: 1px solid var(--border, #333);
    border-radius: 6px;
    font-size: 0.78rem;
    font-weight: 400;
    line-height: 1.45;
    color: var(--text, #e0e0e0);
    text-transform: none;
    letter-spacing: normal;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
    z-index: 100;
    pointer-events: none;
  }

  .tooltip-wrap:hover .tooltip,
  .tooltip-wrap:focus .tooltip {
    display: block;
  }

  .ram-field {
    flex-shrink: 0;
  }

  .ram-input-wrap {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }

  .ram-input-wrap select {
    min-width: 0;
    width: 7.5rem;
  }

  .ram-input-wrap input[type="number"] {
    width: 6.5rem;
  }

  .input-suffix {
    font-size: 0.85rem;
    color: var(--text-muted);
    padding-bottom: 0.1rem;
  }

  /* The one-line hardware summary and the filters button are for phones only */
  .hw-summary,
  .filters-toggle {
    display: none;
  }

  .hw-summary {
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-height: 2.25rem;
    font-size: 0.9rem;
  }

  .hw-text {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .hw-label {
    color: var(--text-muted);
  }

  .hw-text strong {
    color: var(--accent);
  }

  .change-btn,
  .filters-toggle {
    padding: 0.45rem 0.8rem;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .change-btn {
    flex-shrink: 0;
    color: var(--accent);
  }

  .change-btn:hover,
  .filters-toggle:hover {
    border-color: var(--accent);
  }

  .filters-toggle {
    align-items: center;
    justify-content: space-between;
    width: 100%;
  }

  .field-hint {
    font-size: 0.75rem;
    color: var(--text-muted);
  }

  select:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  @media (max-width: 600px) {
    .gpu-input {
      padding: 1rem;
    }

    .filters-toggle {
      display: flex;
    }

    .filters:not(.open) {
      display: none;
    }

    /* Folded (shared link): the summary line instead of the form. Before
       hydration the head script's html.hw-preset does the same. */
    .gpu-input.folded .hw-summary,
    :global(html.hw-preset) .hw-summary {
      display: flex;
    }

    .gpu-input.folded .form-body,
    :global(html.hw-preset) .form-body {
      display: none;
    }

    .gpu-input.folded,
    :global(html.hw-preset) .gpu-input {
      padding: 0.6rem 0.75rem 0.6rem 1rem;
    }

    .row {
      flex-direction: column;
      align-items: stretch;
    }

    .gpu-field {
      width: 100%;
    }

    select {
      min-width: 0;
      width: 100%;
    }

    input[type="number"] {
      width: 100%;
    }

    .ram-input-wrap select {
      flex: 1;
      width: auto;
    }

    .ram-input-wrap input[type="number"] {
      flex: 1;
      width: auto;
      min-width: 0;
    }

    .quantity-field select {
      width: 5.5rem;
    }

    .field {
      width: 100%;
    }

    .ram-field {
      flex-shrink: 1;
    }
  }
</style>
