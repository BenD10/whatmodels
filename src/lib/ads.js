/**
 * Hand-placed AdSense units (AdSlot.svelte). Their space is reserved in the
 * page's own layout, so a late ad never moves the content, unlike the ones
 * Auto ads inserts (measured 2026-12: shifts of 0.27 on / and 0.48 on GPU pages).
 *
 * Each placement is off until its ad unit's `data-ad-slot` number is set here:
 * AdSlot then renders nothing and reserves nothing. Slot numbers are public
 * (they're in the page's HTML), so they belong in the repo. One unit per
 * placement, so AdSense reports earnings for each.
 */

/** The AdSense publisher ID, as in the loader in src/app.html (ads.test.js checks they agree). */
export const AD_CLIENT = 'ca-pub-1518940644237605';

/** @type {Record<'home_start'|'home_results'|'model', string|null>} */
export const AD_SLOTS = {
  home_start: '8644457833', // home, under "Select a GPU…", before any hardware is set
  home_results: '9131542990', // home, after the "Runs well" group
  model: '7818461323', // model pages, after the run commands
};

/** A unit is requested once it's this close to the screen: ads nobody scrolls to aren't loaded. */
export const AD_ROOT_MARGIN = '300px';

/**
 * Ask AdSense to fill the next unfilled unit on the page. Before adsbygoogle.js
 * has loaded, the request waits in a plain array that the script reads.
 * Returns a function that takes the request back if it's still waiting: a
 * request without its unit on the page makes AdSense throw.
 * @param {Window} win
 * @returns {() => void}
 */
export function requestAd(win) {
  const request = {};
  const queue = (win.adsbygoogle ??= []);
  try {
    queue.push(request);
  } catch {
    // AdSense throws for a unit it can't fill; the space stays empty
  }
  return () => {
    if (!Array.isArray(queue)) return;
    const i = queue.indexOf(request);
    if (i !== -1) queue.splice(i, 1);
  };
}
