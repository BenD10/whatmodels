<script>
  import { TOP_PICK_MIN_TOK_PER_SEC, TOP_PICK_FALLBACK_POOL } from '$lib/calculations.js';
  import { contextLabel } from '$lib/format.js';
  import { runCommands } from '$lib/runCommands.js';
  import { trackRunCommandCopied } from '$lib/analytics.js';
  import { rowId } from '$lib/projections.js';
  import RunCommand from './RunCommand.svelte';

  /**
   * The one model to start with on this hardware (topPick() in calculations.js),
   * why, and the command to run it.
   * pick: { entry, reason }; hardware: short name ("RTX 4060", "12 GB");
   * href: the model page link (carrying the hardware); speedKnown: false for VRAM entered by hand.
   */
  let { pick, hardware, href, speedKnown = true, sortBy = 'mmlu' } = $props();

  let e = $derived(pick.entry);
  // One command: Ollama's, or llama.cpp's for a split GGUF Ollama can't pull.
  // The result row's "Run" and the model page have both.
  let primary = $derived(runCommands(e)?.commands[0] ?? null);

  /** The score that ranked it, named for what it is (mmlu_kind). */
  let scoreLabel = $derived.by(() => {
    if (sortBy === 'swe-bench' && e.swe_bench_score != null) return `SWE-bench Verified ${e.swe_bench_score}`;
    if (e.mmlu_score == null) return null;
    return `${e.mmlu_kind === 'pro' ? 'MMLU-Pro' : 'MMLU'} ${e.mmlu_score}`;
  });
</script>

<section class="top-pick" aria-labelledby="top-pick-title">
  <p class="eyebrow" id="top-pick-title">Top pick for your {hardware}</p>
  <div class="name-row">
    <a class="name" {href}>{e.name}</a>
    <span class="badge quant">{e.quantization}</span>
  </div>
  <p class="why">
    Runs well with <strong>{contextLabel(e.maxCtxK)}</strong> context{#if e.tokPerSec != null}{' '}at <strong>~{e.tokPerSec} tok/s</strong>{/if}{#if scoreLabel}{' '}· {scoreLabel}{/if}
  </p>
  {#if pick.reason === 'fastest-of-best'}
    <p class="note">Nothing in the top results reaches {TOP_PICK_MIN_TOK_PER_SEC} tok/s here, so this is the fastest of the {TOP_PICK_FALLBACK_POOL} best.</p>
  {:else if !speedKnown}
    <p class="note">Pick your GPU to see speeds.</p>
  {/if}
  {#if primary}
    <RunCommand
      label={primary.label}
      command={primary.command}
      context="{e.name} {e.quantization}"
      oncopy={() => trackRunCommandCopied(rowId(e), primary.tool, 'home', 'top_pick')}
    />
  {/if}
  <a class="how" {href}>{primary ? 'More ways to run it' : 'How to run it'} →</a>
</section>

<style>
  .top-pick {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    padding: 0.9rem 1.1rem;
    background: var(--fits-dim);
    border: 1px solid var(--fits-border);
    border-radius: var(--radius);
  }

  .eyebrow {
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--fits);
  }

  .name-row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
  }

  .name {
    font-size: 1.25rem;
    font-weight: 700;
    color: var(--text);
    text-decoration: none;
    overflow-wrap: anywhere;
  }

  .name:hover {
    color: var(--accent);
    text-decoration: underline;
  }

  .badge.quant {
    font-size: 0.75rem;
    font-weight: 500;
    padding: 0.15rem 0.45rem;
    border-radius: 4px;
    background: var(--accent-dim);
    color: var(--accent);
  }

  .why {
    font-size: 0.9rem;
    color: var(--text-muted);
  }

  .why strong {
    color: var(--text);
  }

  .note {
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .how {
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--accent);
    text-decoration: none;
  }

  .how:hover {
    text-decoration: underline;
  }
</style>
