<script>
  // The home tool's answer: the results, top pick and run commands, with the
  // model rows they read. The home page loads this module on demand
  // ($lib/homeResults.js) so its first paint ships only the hardware form:
  // the model data and results code are about half of the tool's JavaScript.
  // models.json cut to the fields the results read, at build time (vite.config.js)
  import models from 'virtual:result-models';
  import gpus from '$lib/data/gpus.json';
  import ModelResults from '$lib/components/ModelResults.svelte';
  import TopPick from '$lib/components/TopPick.svelte';
  import RowRun from '$lib/components/RowRun.svelte';
  import AdSlot from '$lib/components/AdSlot.svelte';
  import HomeUpgrade from '$lib/components/HomeUpgrade.svelte';

  // hwName: the hardware in a few words for the top pick ("RTX 4090");
  // gpuId / gpuName: for the email signup; the rest as ModelResults takes them
  let {
    vram, bandwidth, minContextK, minTokPerSec, requiredFeatures, systemRamGB,
    sortBy = $bindable('mmlu'), onsortchange, onseen, linkQuery, hwName, gpuId, gpuName,
  } = $props();

  // A graphics card is no upgrade for a Mac
  let canUpgrade = $derived(gpus.find((g) => g.id === gpuId)?.manufacturer !== 'Apple');
</script>

<ModelResults {models} {gpus} {vram} {bandwidth} {minContextK} {minTokPerSec} {requiredFeatures} {systemRamGB} bind:sortBy {onsortchange} {onseen} {linkQuery}>
  {#snippet answer(pick, href)}
    <TopPick {pick} hardware={hwName} {href} speedKnown={bandwidth != null} {sortBy} />
  {/snippet}
  {#snippet rowRun(group)}
    <RowRun {group} />
  {/snippet}
  {#snippet afterFits()}
    <AdSlot placement="home_results" />
  {/snippet}
  {#snippet beforeNoFit()}
    {#if canUpgrade}
      <HomeUpgrade {models} {gpus} hardware={{ vram, bandwidth, systemRamGB }} filters={{ minContextK, minTokPerSec, requiredFeatures }} />
    {/if}
  {/snippet}
</ModelResults>
{#if vram != null}
  <!-- The email alert: one line after the whole answer, never in the first
       screen, so its code loads separately again -->
  {#await import('$lib/components/NotifySignup.svelte') then { default: NotifySignup }}
    <NotifySignup {vram} gpuId={gpuId || null} {gpuName} pageType="home" compact />
  {/await}
{/if}
