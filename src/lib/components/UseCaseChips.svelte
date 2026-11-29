<script>
  import { USE_CASES } from '$lib/useCases.js';

  // "What will you use it for?": one chip pressed at a time. What each chip
  // does to the results is in $lib/useCases.js; the page owns the state and URL.
  let { value = 'general', onchange = () => {} } = $props();
</script>

<div class="use-cases" role="group" aria-labelledby="use-case-label">
  <span class="label" id="use-case-label">What will you use it for?</span>
  <div class="chips">
    {#each USE_CASES as u}
      <button
        type="button"
        class="chip"
        aria-pressed={value === u.id}
        onclick={() => { if (value !== u.id) onchange(u.id); }}
      >{u.label}</button>
    {/each}
  </div>
</div>

<style>
  .use-cases {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
    margin-bottom: 1rem;
  }

  .label {
    font-size: 0.85rem;
    font-weight: 500;
    color: var(--text-muted);
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }

  .chip {
    min-height: 2.25rem;
    padding: 0.35rem 0.85rem;
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 999px;
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
  }

  .chip:hover {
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

  @media (max-width: 600px) {
    .use-cases {
      gap: 0.4rem;
      margin-bottom: 0.75rem;
    }

    /* Four across, one row, at phone width */
    .chips {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      width: 100%;
    }

    .chip {
      padding: 0.3rem 0.25rem;
      font-size: 0.85rem;
    }
  }
</style>
