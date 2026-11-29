<script>
  import { runCommands } from '$lib/runCommands.js';
  import { rowId } from '$lib/projections.js';
  import { trackRunCommandCopied } from '$lib/analytics.js';
  import RunCommand from './RunCommand.svelte';

  /**
   * Compact "Run" disclosure on a home result card: the commands for each of
   * the card's quantizations that has a verified GGUF repo.
   * group: a groupVariants() group.
   */
  let { group } = $props();

  let runnable = $derived(group.variants.map((v) => ({ v, run: runCommands(v) })).filter((x) => x.run));
</script>

{#if runnable.length > 0}
  <details class="row-run">
    <summary>Run</summary>
    {#each runnable as { v, run } (v.quantization)}
      <div class="variant">
        {#if runnable.length > 1}<span class="quant">{v.quantization}</span>{/if}
        {#each run.commands as c (c.tool)}
          <RunCommand
            label={c.label}
            command={c.command}
            context="{group.name} {v.quantization}"
            oncopy={() => trackRunCommandCopied(rowId(v), c.tool, 'home', 'result_row')}
          />
        {/each}
      </div>
    {/each}
  </details>
{/if}

<style>
  .row-run {
    margin-top: 0.4rem;
  }

  summary {
    display: inline-block;
    cursor: pointer;
    padding: 0.1rem 0.55rem;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--accent);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  summary:hover {
    border-color: var(--accent);
  }

  .row-run[open] summary {
    margin-bottom: 0.4rem;
  }

  .variant {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin-bottom: 0.4rem;
  }

  .quant {
    align-self: flex-start;
    font-size: 0.75rem;
    font-weight: 500;
    padding: 0.15rem 0.45rem;
    border-radius: 4px;
    background: var(--accent-dim);
    color: var(--accent);
  }
</style>
