<script>
  // Home results: what the next GPUs up would add for the same filters
  import { base } from '$app/paths';
  import { upgradeGainsFor } from '$lib/calculations.js';
  import { gpuShortName } from '$lib/site.js';
  import AmazonButton from './AmazonButton.svelte';
  import AffiliateDisclosure from './AffiliateDisclosure.svelte';

  /** @type {{ models: Array, gpus: Array, hardware: Parameters<typeof upgradeGainsFor>[2], filters: Parameters<typeof upgradeGainsFor>[3] }} */
  let { models, gpus, hardware, filters } = $props();

  let upgrades = $derived(upgradeGainsFor(models, gpus, hardware, filters));
</script>

{#if upgrades.length > 0}
  <section class="home-upgrade" aria-labelledby="home-upgrade-title">
    <h3 id="home-upgrade-title">What more VRAM would add</h3>
    <p class="muted">The cheapest cards at the next sizes up, by launch MSRP.</p>
    <ul>
      {#each upgrades as u (u.gpu.id)}
        <li>
          <div class="info">
            <a href="{base}/gpu/{u.gpu.id}">{gpuShortName(u.gpu)}</a>
            <span class="meta">
              <strong>+{u.gain} {u.gain === 1 ? 'model' : 'models'}</strong> that run well · {u.gpu.vram_gb} GB ·
              Launch MSRP ${u.gpu.msrp_usd.toLocaleString('en-US')}
            </span>
          </div>
          <AmazonButton gpu={u.gpu} pageType="home" placement="home_upgrade" compact />
        </li>
      {/each}
    </ul>
    <AffiliateDisclosure />
  </section>
{/if}

<style>
  h3 {
    font-size: 1rem;
    font-weight: 600;
  }

  .muted,
  .meta {
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .muted {
    margin-bottom: 0.5rem;
  }

  .meta strong {
    color: var(--text);
  }

  ul {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.55rem 0.75rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .info {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .info a {
    font-weight: 600;
    font-size: 0.9rem;
    color: var(--accent);
    text-decoration: none;
  }

  .info a:hover {
    text-decoration: underline;
  }

  @media (max-width: 600px) {
    li {
      flex-direction: column;
      align-items: stretch;
    }
  }
</style>
