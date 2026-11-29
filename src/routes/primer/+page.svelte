<script>
  import { base } from '$app/paths';
  import OgImage from '$lib/components/OgImage.svelte';
  import { AFFILIATE_DISCLOSURE } from '$lib/affiliate.js';
  import { DATA_UPDATED, RELEASE_NOTES_PATH, SITE_NAME, SITE_URL, jsonLdScript } from '$lib/pages.js';
  import { DATASET_DOCS_PATH, DATASET_PATHS, SCHEMA_VERSION, datasetLd } from '$lib/dataset.js';
  import { FEED_PATH } from '$lib/releases.js';
  import { PRIMER_DESCRIPTION, PRIMER_HEADING, withSiteName } from '$lib/titles.js';

  // "How it works": the primer, how the numbers are made, the open dataset
  // (once /data/) and the About page (once /about), which are stubs to #data and #about

  // From +page.server.js: the dataset's row counts only, not the dataset
  let { data } = $props();
  let { modelRows, modelCount, gpuCount } = $derived(data);

  const path = '/primer';
  const REPO = 'https://github.com/BenD10/whatmodels';
  const ISSUES = `${REPO}/issues`;
  const CALIBRATION = `${REPO}/blob/main/docs/speed-calibration.md`;
  const README_SPEED = `${REPO}#4-estimated-generation-speed`;
  // Already public on /privacy. The maintainer is named only by their GitHub handle.
  const CONTACT_EMAIL = 'hello@whatmodelscanirun.com';

  const modelsUrl = `${SITE_URL}${DATASET_PATHS.models}`;

  let datasetDescription = $derived(
    `Open JSON dataset of GGUF weight sizes, KV cache per 1K tokens, context limits and benchmarks for ${modelCount} local LLMs (${modelRows} quantizations), plus VRAM and bandwidth for ${gpuCount} GPUs. MIT licensed.`
  );

  // Only facts the repo already states: no address, founder or founding date
  let jsonLd = $derived({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        name: PRIMER_HEADING,
        url: `${SITE_URL}${path}`,
        description: PRIMER_DESCRIPTION,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_URL },
        about: { '@id': `${SITE_URL}/#organization` },
      },
      {
        '@type': 'Organization',
        '@id': `${SITE_URL}/#organization`,
        name: SITE_NAME,
        url: SITE_URL,
        logo: `${SITE_URL}/logo.png`,
        email: CONTACT_EMAIL,
        sameAs: [REPO],
      },
      datasetLd({ name: 'What Models Can I Run? LLM memory dataset', description: datasetDescription, modelCount: modelRows, gpuCount }),
    ],
  });

  const modelFields = [
    ['id', 'string', 'Stable row id, one per model per quantization (e.g. llama-3.1-8b-q4). Never reused for a different row.'],
    ['name', 'string', 'Model name, shared by all quantizations of the same model. Group rows on it.'],
    ['url', 'string', 'The model’s page on this site (all quantizations share one page).'],
    ['quantization', 'string', 'GGUF quantization: Q4_K_M, Q4_K_S, Q8_0 or fp16.'],
    ['params_b', 'number', 'Total parameters, in billions.'],
    ['weight_gb', 'number', 'Size of the GGUF weights in GB (2³⁰ bytes), summed across shards. Excludes vision projectors (mmproj), MTP and draft heads.'],
    ['gguf_repo', 'string | null', 'Hugging Face repo (owner/name) holding this row’s GGUF, checked against weight_gb. Runs as ollama run hf.co/<gguf_repo>:<quant> or llama-server -hf <gguf_repo>:<quant> (F16 for fp16). null when no source could be verified.'],
    ['gguf_shards', 'number | null', 'How many files the GGUF is split into (1 = a single file; Ollama can’t pull split GGUFs from Hugging Face). null when gguf_repo is null.'],
    ['active_weight_gb', 'number | null', 'Mixture-of-experts only: the weights read per token (total weights scaled by active ÷ total parameters), in GB. null for dense models.'],
    ['kv_per_1k_gb', 'number', 'fp16 KV cache per 1,000 tokens of context, in GB. Counts only layers whose cache grows with context (see below).'],
    ['max_context_k', 'number', 'Trained context length in units of 1,024 tokens (128 = 131,072 tokens).'],
    ['layers', 'number', 'Total transformer layers, of every kind. Used to estimate partial offload to system RAM.'],
    ['features', 'string[]', 'Sorted subset of vision, reasoning, tool_use. Identical across a model’s quantizations.'],
    ['mmlu_score', 'number | null', 'MMLU-Pro (%) for current entries; some early rows carry original MMLU (see mmlu_kind). null when not published.'],
    ['mmlu_kind', 'string | null', 'Which benchmark mmlu_score is: pro (MMLU-Pro), original (plain MMLU, which scores 10–20 points higher), or unknown (no traceable source). null when mmlu_score is null. Compare scores of the same kind only.'],
    ['swe_bench_score', 'number | null', 'SWE-bench Verified (%). null when not published. Never SWE-bench Pro or other variants.'],
    ['notes', 'string', 'Free-text architecture and sourcing notes. For people, not parsers: wording changes between releases.'],
  ];

  const gpuFields = [
    ['id', 'string', 'Stable kebab-case id (e.g. rtx-4090), also the page slug.'],
    ['name', 'string', 'Product name (e.g. GeForce RTX 4090, M4 Max).'],
    ['url', 'string', 'The GPU’s page on this site.'],
    ['manufacturer', 'string', 'NVIDIA, AMD, Intel or Apple.'],
    ['vram_gb', 'number | null', 'Memory in GB, for discrete cards. null for unified-memory parts.'],
    ['bandwidth_gbps', 'number | null', 'Peak memory bandwidth in GB/s, for discrete cards. null for unified-memory parts.'],
    ['vram_options', 'object[] | null', 'Unified-memory parts (Apple Silicon, AMD Ryzen AI Max, RTX Spark): one { vram_gb, bandwidth_gbps } per memory configuration, smallest first. null for discrete cards.'],
    ['msrp_usd', 'number | null', 'Launch price in US dollars, where known.'],
  ];

  let envelopeExample = $derived(`{
  "schema_version": ${SCHEMA_VERSION},
  "updated": "${DATA_UPDATED}",
  "license": "MIT",
  "source": "${SITE_URL}",
  "docs": "${SITE_URL}${path}",
  "count": ${modelRows},
  "models": [ … ]
}`);

  const curlExample = `curl -s ${modelsUrl} \\
  | jq '.models[] | select(.name == "Llama 3.1 8B") | {quantization, weight_gb, kv_per_1k_gb}'`;

  const jsExample = `const res = await fetch('${modelsUrl}');
const { models } = await res.json();

// VRAM for a model at a given context: weights + KV cache
const vramFor = (m, contextK) => m.weight_gb + m.kv_per_1k_gb * Math.min(contextK, m.max_context_k);

const fits24 = models.filter((m) => vramFor(m, 16) <= 24);
console.log(fits24.map((m) => \`\${m.name} \${m.quantization}\`));`;

  const pyExample = `import json, urllib.request

url = "${modelsUrl}"
models = json.load(urllib.request.urlopen(url))["models"]

vram_gb, context_k = 24, 32
for m in models:
    need = m["weight_gb"] + m["kv_per_1k_gb"] * min(context_k, m["max_context_k"])
    if need <= vram_gb:
        print(f'{m["name"]} {m["quantization"]}: {need:.1f} GB  {m["url"]}')`;
</script>

<svelte:head>
  <title>{withSiteName(PRIMER_HEADING)}</title>
  <meta name="description" content={PRIMER_DESCRIPTION} />
  <link rel="canonical" href="{SITE_URL}{path}" />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="{SITE_URL}{path}" />
  <meta property="og:title" content={PRIMER_HEADING} />
  <meta property="og:description" content={PRIMER_DESCRIPTION} />
  <meta property="og:site_name" content={SITE_NAME} />
  <meta name="twitter:title" content={PRIMER_HEADING} />
  <meta name="twitter:description" content={PRIMER_DESCRIPTION} />
  {@html jsonLdScript(jsonLd)}
</svelte:head>

<OgImage />

<article class="prose">
  <h1>How it works: running LLMs locally</h1>
  <p class="lead">
    What Models? answers one question: given my GPU or Mac, which open-weight LLMs can I run locally, with how much
    context, and how fast? Pick your hardware in the <a href="{base}/">tool</a> and every model in the database is
    sorted into runs well, tight fit or doesn't fit. This page explains the ideas behind it, how the numbers are made,
    the open data they come from, and who runs the site.
  </p>

  <nav class="toc" aria-label="On this page">
    <a href="#basics">Running LLMs locally</a>
    <a href="#numbers">How the numbers are made</a>
    <a href="#limits">What the estimates don't cover</a>
    <a href="#data">The data</a>
    <a href="#about">About</a>
  </nav>

  <section id="basics" aria-labelledby="basics-title">
    <h2 id="basics-title">Running LLMs locally: the basics</h2>
    <h3>What is a large language model?</h3>
    <p>
      A large language model (LLM) is a neural network trained to predict and generate text. It
      learns patterns from enormous amounts of data, which lets it answer questions, write code,
      summarise documents, and hold conversations. Unlike cloud AI services, open-weight models
      like Llama, Mistral, and Qwen can be downloaded and run entirely on your own hardware —
      no internet connection required during inference, no data leaving your machine.
    </p>

    <h3>Why VRAM is the bottleneck</h3>
    <p>
      A model's weights — the billions of learned numerical values that define its behaviour —
      must be loaded into GPU memory (VRAM) before it can run. There is no streaming from disk
      during generation; the full model must fit. A 7B parameter model at 16-bit precision
      occupies roughly 14 GB of VRAM, which is more than most consumer GPUs have. This is where
      quantization comes in.
    </p>

    <h3>Quantization: trading precision for size</h3>
    <p>
      Quantization compresses model weights by storing them at lower precision. Instead of a
      16-bit float per weight, you might use 4 or 8 bits. The most widely used formats are:
    </p>
    <ul>
      <li>
        <strong>Q4_K_M</strong> — approximately 4 bits per weight. A 7B model shrinks to around
        4.4 GB, fitting comfortably on an 8 GB GPU. Output quality is slightly reduced but
        usually indistinguishable from 16-bit for everyday tasks.
      </li>
      <li>
        <strong>Q8_0</strong> — approximately 8 bits per weight. The same 7B model is about
        7.7 GB. Quality is very close to full precision, at the cost of needing more VRAM.
      </li>
    </ul>
    <p>
      Models on this site are stored in the GGUF format, and the VRAM figures shown are the
      actual file sizes — what you'll download and load into memory.
    </p>

    <h3>Memory bandwidth determines speed</h3>
    <p>
      Once a model fits in VRAM, how fast it generates tokens is almost entirely determined by
      your GPU's memory bandwidth — not its compute throughput. During each generation step, the
      GPU reads the entire set of model weights once. A GPU with 1000 GB/s bandwidth reading a
      5 GB model can generate roughly 200 tokens per second. Compute cores sit idle most of the
      time during inference; the bottleneck is how quickly data can move between memory and
      the processor.
    </p>
    <p>
      This is why an RTX 4090 (1008 GB/s) runs models significantly faster than a GPU with the
      same VRAM but half the bandwidth. It's also why Apple Silicon performs so well for local
      inference: unified memory means both CPU and GPU share the same high-bandwidth pool.
    </p>

    <h3>Context windows and the KV cache</h3>
    <p>
      The context window is the maximum amount of text a model can "see" at once — both your
      input and its own previous output. A 32K context window lets you feed in long documents or
      maintain extended conversations. However, storing the context requires additional VRAM in
      the form of a KV cache. The larger the context, the more VRAM it consumes — which is why
      a model might technically fit in your VRAM but only support a 4K context when you need
      32K.
    </p>

    <h3>System RAM offloading</h3>
    <p>
      If a model is too large for your VRAM alone, runtimes like llama.cpp, Ollama, and LM
      Studio can offload some layers to system RAM, processing them on the CPU. This makes
      larger models technically runnable on modest hardware. The trade-off is speed: CPU memory
      bandwidth is typically 50–100 GB/s, versus 500–1000+ GB/s on a modern GPU. A model
      running with heavy offload can drop from 60+ tokens/sec to single digits.
    </p>

    <h3>Multi-GPU setups</h3>
    <p>
      Multiple GPUs pool their VRAM, letting you run models that no single card could hold.
      A pair of RTX 3090s gives you 48 GB of combined VRAM — enough for a 70B model at Q4_K_M.
      The bandwidth doesn't double cleanly though: PCIe interconnects between cards add
      overhead, so real-world throughput is typically 70–85% of the theoretical combined
      bandwidth. NVLink (available on some workstation cards) performs closer to the upper end
      of that range.
    </p>

    <h3>Choosing the right model</h3>
    <p>
      The right model depends on what you're doing. A few rules of thumb:
    </p>
    <ul>
      <li>For general chat and writing, Q4_K_M quality is fine. Use the largest model that fits.</li>
      <li>For coding tasks, prioritise models with a high SWE-Bench score — sort by SWE-bench in the tool.</li>
      <li>For knowledge-heavy tasks (research, summarisation), MMLU score is a better proxy — sort by MMLU.</li>
      <li>If generation speed matters, aim for at least 15–20 tokens/sec. Below 10 tok/s feels noticeably slow.</li>
      <li>If you need long documents or extended context, filter by minimum context window first.</li>
    </ul>
  </section>

  <section id="numbers" aria-labelledby="numbers-title">
    <h2 id="numbers-title">How the numbers are made</h2>
    <p>
      Every number comes from two open JSON files, the models and the GPUs (<a href="#data">the data</a>), using the
      same calculations for every page: the tool runs them in your browser, and the GPU and model pages are worked out
      when the site is built.
    </p>
    <ul>
      <li>
        <strong>Model size</strong> is the real GGUF file size on Hugging Face (from the model's official GGUF repo or
        a widely used quantizer such as bartowski or unsloth), in GiB, summed across every shard of a split download.
        Vision projectors (mmproj), multi-token-prediction and draft-model files are left out. Each row records the
        repo it was measured from.
      </li>
      <li>
        <strong>Context</strong> is the memory left after the weights, divided by the KV cache each 1K tokens needs:
        <code>2 × layers × kv_heads × head_dim × 2 bytes × 1000 ÷ 2³⁰</code> for fp16 keys and values, from the
        model's <code>config.json</code>. Only layers whose cache grows with the context count: most 2026 models are
        hybrids whose sliding-window, linear-attention or convolution layers hold a fixed-size state, and
        multi-head latent attention models (DeepSeek, GLM-5, Mistral Large 3) store one compressed entry per token
        per layer, so there is no ×2 for keys and values.
      </li>
      <li>
        <strong>Speed</strong> is memory bandwidth divided by the bytes read for each token, plus a small fitted
        overhead. Mixture-of-experts models only read their active experts per token, so their speed uses the active
        share of the weights (<code>active_weight_gb</code>); all the weights still have to fit in memory. Apple Ultra
        chips get 70% of their quoted bandwidth, since one decode stream doesn't reach the combined figure of both
        dies. The constants are calibrated against published <code>llama-bench</code> runs on NVIDIA, AMD and Apple
        hardware: see the <a href={README_SPEED} target="_blank" rel="noopener">speed section of the README</a> and
        the full <a href={CALIBRATION} target="_blank" rel="noopener">calibration data</a>.
      </li>
      <li>
        <strong>Benchmarks</strong> are MMLU-Pro for general knowledge and SWE-bench Verified for coding, taken from
        model cards and public leaderboards. They are left blank rather than guessed.
      </li>
      <li><strong>GPUs</strong>: memory and bandwidth from manufacturer specifications and datasheets.</li>
    </ul>
    <p>
      Rows are added by a script that flags weight sizes far from what the parameter count and quantization imply
      (the usual sign of a missing shard or a stray auxiliary file), and every release passes the same validation
      tests that guard the site, such as identical features across a model's quantizations and lighter quantizations
      being smaller. The scripts that build the data are in the
      <a href="{REPO}/tree/main/scripts" target="_blank" rel="noopener">GitHub repo</a>.
    </p>
  </section>

  <section id="limits" aria-labelledby="limits-title">
    <h2 id="limits-title">What the estimates don't cover</h2>
    <p>These are estimates from specs, not measurements on your machine. In particular:</p>
    <ul>
      <li>
        <strong>No prompt-processing or time-to-first-token estimate.</strong> That depends on compute, not bandwidth,
        and a long prompt on a slow GPU can take far longer than the tokens/sec figure suggests.
      </li>
      <li><strong>Speeds are for a short context.</strong> Generation slows as the context fills up.</li>
      <li><strong>fp16 KV cache only.</strong> A quantized cache fits more context than the site shows.</li>
      <li>
        <strong>Software matters.</strong> The figures assume a recent llama.cpp build; older bundled runtimes can be
        noticeably slower.
      </li>
    </ul>
    <p>
      If a number looks wrong for your hardware, or a model or GPU is missing, please
      <a href={ISSUES} target="_blank" rel="noopener">report an issue</a>. Benchmarks of your own are especially
      welcome: they are how the speed formula gets checked.
    </p>
  </section>

  <section id="data" aria-labelledby="data-title">
    <h2 id="data-title">The data</h2>
    <p>
      The data behind this site is open, as two JSON files: {modelRows} model rows ({modelCount} models, one row per
      quantization) and {gpuCount} GPUs. MIT licensed, updated {DATA_UPDATED}.
    </p>
    <div class="downloads">
      <a href="{base}{DATASET_PATHS.models}" class="download">
        <span class="file">{DATASET_PATHS.models}</span>
        <span class="meta">{modelRows} rows · weights, KV cache, context, benchmarks</span>
      </a>
      <a href="{base}{DATASET_PATHS.gpus}" class="download">
        <span class="file">{DATASET_PATHS.gpus}</span>
        <span class="meta">{gpuCount} rows · VRAM, bandwidth, price</span>
      </a>
    </div>

    <h3>What it’s for</h3>
    <p>
      Answering “will this model fit on that GPU, and with how much context?” needs two numbers per model that
      are hard to find in one place: the real size of the quantized weights, and how much memory each token of
      context costs. This dataset has both for every model the site tracks, measured the same way, so you can
      use them in your own tool, script or comparison.
    </p>
    <p>
      Memory needed at a context of <em>C</em> thousand tokens is
      <code>weight_gb + kv_per_1k_gb × min(C, max_context_k)</code>. The site adds about 1 GB of runtime
      overhead when estimating speed, and treats under 16K of usable context as a tight fit.
    </p>

    <h3>Format</h3>
    <p>Each file is one JSON object: a small envelope, then the rows under <code>models</code> or <code>gpus</code>.</p>
    <pre><code>{envelopeExample}</code></pre>
    <p>
      Rows are sorted by <code>id</code> and every row has every field, with <code>null</code> where a value doesn’t
      apply, so a diff between two releases shows only what changed. GB means 2³⁰ bytes throughout.
    </p>

    <h4>Model fields</h4>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Field</th><th>Type</th><th>Meaning</th></tr></thead>
        <tbody>
          {#each modelFields as [name, type, meaning]}
            <tr><td><code>{name}</code></td><td class="type">{type}</td><td>{meaning}</td></tr>
          {/each}
        </tbody>
      </table>
    </div>

    <h4>GPU fields</h4>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Field</th><th>Type</th><th>Meaning</th></tr></thead>
        <tbody>
          {#each gpuFields as [name, type, meaning]}
            <tr><td><code>{name}</code></td><td class="type">{type}</td><td>{meaning}</td></tr>
          {/each}
        </tbody>
      </table>
    </div>

    <h3>Examples</h3>
    <h4>curl and jq</h4>
    <pre><code>{curlExample}</code></pre>
    <h4>JavaScript</h4>
    <pre><code>{jsExample}</code></pre>
    <h4>Python</h4>
    <pre><code>{pyExample}</code></pre>

    <h3>Updates and versioning</h3>
    <p>
      The data is refreshed about every two weeks, and never more than a month apart; <code>updated</code> is the
      date of the release. URLs stay the same, so fetch them fresh rather than caching for long.
    </p>
    <p>
      <code>schema_version</code> is {SCHEMA_VERSION}. Additive changes (new rows, new fields, new values in
      <code>features</code> or <code>quantization</code>) keep the version, so ignore fields you don’t know.
      Breaking changes (renaming or removing a field, or changing its unit or meaning) bump it. Corrections to
      values are ordinary updates.
    </p>

    <h3>Licence and attribution</h3>
    <p>
      The dataset is MIT licensed, like the <a href="https://github.com/BenD10/whatmodels" target="_blank" rel="noopener">site’s code</a>.
      Use it in anything, commercial or not. Attribution is appreciated: a link to
      <a href="{base}/">whatmodelscanirun.com</a> (or to a row’s <code>url</code>) helps other people find the
      full tool.
    </p>
    <p>
      Spotted a wrong number? <a href="https://github.com/BenD10/whatmodels/issues" target="_blank" rel="noopener">Open an issue</a>
      with the source and it will be fixed in the next release.
    </p>
  </section>

  <section id="about" aria-labelledby="about-title">
    <h2 id="about-title">About</h2>

    <h3>Who runs it</h3>
    <p>
      What Models? is an independent project, built and maintained by one person and not affiliated with any GPU or
      model maker. The code and data are open source under the MIT licence on
      <a href={REPO} target="_blank" rel="noopener">GitHub</a>, where the maintainer works as
      <a href="https://github.com/BenD10" target="_blank" rel="noopener">BenD10</a>. Corrections and requests go to
      <a href={ISSUES} target="_blank" rel="noopener">GitHub Issues</a>; anything else to
      <a href="mailto:{CONTACT_EMAIL}">{CONTACT_EMAIL}</a>.
    </p>

    <h3>How often it's updated</h3>
    <p>
      A data release comes about every two weeks, adding new open-weight models and
      GPUs and fixing anything that was wrong. Each one is in the <a href="{base}{RELEASE_NOTES_PATH}">release notes</a>,
      which also have an <a href="{base}{FEED_PATH}">RSS feed</a>. To hear when new models fit your card, pick your GPU
      in the <a href="{base}/">tool</a> and sign up for the email alerts.
    </p>

    <h3>How it's funded</h3>
    <p>
      The site is paid for by Google AdSense ads and Amazon affiliate links on GPU suggestions. {AFFILIATE_DISCLOSURE}
      Neither affects which models or GPUs are shown or how they're ranked: the results come from the same calculations
      for every card. How ads, analytics and the email alerts handle your data is in the
      <a href="{base}/privacy">privacy policy</a>.
    </p>
  </section>
</article>

<style>
  .prose {
    color: var(--text-muted);
    line-height: 1.75;
  }

  .prose h1 {
    font-size: 1.2rem;
    font-weight: 600;
    color: var(--text);
    margin-bottom: 0.5rem;
  }

  .lead {
    font-size: 0.95rem;
    margin-bottom: 1rem;
    max-width: 70ch;
  }

  .toc {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 1.25rem;
    font-size: 0.88rem;
    padding: 0.75rem 1rem;
    margin-bottom: 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: rgba(0, 0, 0, 0.2);
  }

  section {
    scroll-margin-top: 1rem;
  }

  .prose h2 {
    font-size: 1.1rem;
    font-weight: 700;
    color: var(--text);
    margin: 2.25rem 0 0.5rem;
    padding-top: 1rem;
    border-top: 1px solid var(--border);
  }

  .prose h3 {
    font-size: 1rem;
    font-weight: 600;
    color: var(--text);
    margin: 1.5rem 0 0.5rem;
  }

  .prose h4 {
    font-size: 0.92rem;
    font-weight: 600;
    color: var(--text);
    margin: 1.25rem 0 0.4rem;
  }

  .prose p {
    font-size: 0.95rem;
    margin-bottom: 0.75rem;
  }

  .prose ul {
    padding-left: 1.25rem;
    margin-bottom: 0.75rem;
  }

  .prose li {
    font-size: 0.95rem;
    margin-bottom: 0.4rem;
  }

  .prose strong {
    color: var(--text);
  }

  /* Links in body text are underlined so they aren't told apart by colour alone */
  .prose a {
    color: var(--accent);
    text-decoration: underline;
    text-underline-offset: 2px;
    overflow-wrap: anywhere;
  }

  .prose a:hover {
    opacity: 0.85;
  }

  .prose a.download {
    text-decoration: none;
  }

  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.85em;
    color: var(--text);
  }

  pre {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 0.85rem 1rem;
    margin-bottom: 1rem;
    overflow-x: auto;
    line-height: 1.5;
  }

  pre code {
    font-size: 0.8rem;
    white-space: pre;
  }

  .downloads {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 0.75rem;
    margin-bottom: 0.5rem;
  }

  .download {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    padding: 0.75rem 1rem;
    background: var(--accent-dim);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    text-decoration: none;
    transition: background 0.15s;
  }

  .download:hover {
    background: var(--surface-hover);
  }

  .download .file {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.9rem;
    color: var(--accent);
    font-weight: 600;
  }

  .download .meta {
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .table-wrap {
    overflow-x: auto;
    margin-bottom: 1rem;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.85rem;
    line-height: 1.5;
  }

  th,
  td {
    text-align: left;
    vertical-align: top;
    padding: 0.45rem 0.6rem;
    border-bottom: 1px solid var(--border);
  }

  th {
    color: var(--text);
    font-weight: 600;
  }

  td:first-child {
    white-space: nowrap;
  }

  .type {
    white-space: nowrap;
    font-size: 0.8rem;
  }

  @media (max-width: 600px) {
    table {
      font-size: 0.8rem;
    }

    .type {
      white-space: normal;
    }
  }
</style>
