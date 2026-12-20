<script>
  import { onMount } from 'svelte';
  import { AD_CLIENT, AD_ROOT_MARGIN, AD_SLOTS, requestAd } from '$lib/ads.js';

  /** @type {{ placement: keyof typeof AD_SLOTS }} */
  let { placement } = $props();

  let slot = $derived(AD_SLOTS[placement]);
  let box = $state();
  let unit = $state();
  // An ad blocker that hides ad units leaves a hole: close it (still off screen, see below)
  let blocked = $state(false);

  onMount(() => {
    if (!box || typeof IntersectionObserver === 'undefined') return;
    let takeBack = () => {};
    // Runs before the unit is on screen, unless the page opens with it there
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      if (getComputedStyle(unit).display === 'none') blocked = true;
      else takeBack = requestAd(window);
    }, { rootMargin: AD_ROOT_MARGIN });
    io.observe(box);
    return () => {
      io.disconnect();
      takeBack();
    };
  });
</script>

{#if slot && !blocked}
  <div class="ad-slot" data-placement={placement} bind:this={box}>
    <span class="ad-label">Advertisements</span>
    <!-- Sized by the CSS below, not by AdSense: no data-ad-format -->
    <ins class="adsbygoogle ad-unit" data-ad-client={AD_CLIENT} data-ad-slot={slot} bind:this={unit}></ins>
  </div>
{/if}

<style>
  /* The label and unit keep their height whether or not an ad arrives */
  .ad-slot {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.25rem;
    margin: 1.25rem 0;
  }

  .ad-label {
    font-size: 0.7rem;
    line-height: 1rem;
    color: var(--text-muted);
    visibility: hidden;
  }

  /* No label over an empty box */
  .ad-slot:has(:global(.ad-unit[data-ad-status='filled'])) .ad-label {
    visibility: visible;
  }

  /* Standard sizes that fit inside the card: 300 px needs a 360 px phone */
  .ad-unit {
    display: inline-block;
    width: 300px;
    height: 250px;
    overflow: hidden;
  }

  @media (max-width: 359px) {
    .ad-unit {
      width: 250px;
    }
  }

  @media (min-width: 840px) {
    .ad-unit {
      width: 728px;
      height: 90px;
    }
  }
</style>
