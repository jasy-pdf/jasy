<script lang="ts">
  import type { Snippet } from "svelte";
  import { Document, Page } from "../../src/index.ts";

  // The page every test document is drawn on, as the TypeScript side's `tsDoc`.
  let {
    children,
    header,
    footer,
    document = {},
  }: { children: Snippet; header?: Snippet; footer?: Snippet; document?: Record<string, any> } =
    $props();
</script>

<Document {...document}>
  <Page size={{ width: 300, height: 260 }} margin={20} {header} {footer}>{@render children()}</Page>
</Document>
