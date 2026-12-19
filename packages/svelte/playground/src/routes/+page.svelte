<script lang="ts">
  import { order } from "../lib/order.ts";

  let preview = $state<string | null>(null);
  let busy = $state(false);

  // The same component, rendered in the browser: no server involved.
  async function render() {
    busy = true;
    const [{ renderToPdf }, { default: Invoice }] = await Promise.all([
      import("@jasy/svelte"),
      import("../lib/Invoice.jasy.svelte"),
    ]);
    const pdf = await renderToPdf(Invoice, { props: { order } });
    if (preview) URL.revokeObjectURL(preview);
    preview = URL.createObjectURL(new Blob([pdf], { type: "application/pdf" }));
    busy = false;
  }
</script>

<main>
  <h1>@jasy/svelte playground</h1>
  <p>This page is rendered by SvelteKit's SSR, as before. The invoice is a Svelte component.</p>
  <p>
    <button onclick={render} disabled={busy}>Render the PDF in the browser</button>
    <a href="/invoice.pdf">Or let the server render it</a>
  </p>
  {#if preview}<iframe title="Invoice" src={preview}></iframe>{/if}
</main>

<style>
  main {
    font-family: system-ui, sans-serif;
    max-width: 52rem;
    margin: 2rem auto;
  }
  iframe {
    width: 100%;
    height: 70vh;
    border: 1px solid #ccc;
  }
</style>
