<script lang="ts">
  import { Document, Page, Row, SubPageCount, SubPageNumber, Text } from "../../src/index.ts";
  let { first, second }: { first: string[]; second: string[] } = $props();
  const opts = { size: { width: 300, height: 260 }, margin: 20 };
</script>

{#snippet footer()}<Row><SubPageNumber size={8} /><Text>/</Text><SubPageCount size={8} /></Row>{/snippet}

<Document>
  <Page {...opts} {footer}>{#each first as l}<Text>{l}</Text>{/each}</Page>
  <Page {...opts} {footer}>{#each second as l}<Text>{l}</Text>{/each}</Page>
</Document>
