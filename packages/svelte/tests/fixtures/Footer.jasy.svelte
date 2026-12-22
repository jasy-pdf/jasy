<script lang="ts">
  import { Box, Column, ColumnBreak, ColumnSpan, Expanded, Flow, LayoutBuilder, PageBuilder, Region, Row, SplitView, Text } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
  let { lines }: { lines: string[] } = $props();
</script>

<Doc>
  {#snippet footer()}
    <PageBuilder>
      {#snippet children({ pageNumber, pageCount })}<Text size={8}>Page {pageNumber} of {pageCount}</Text>{/snippet}
    </PageBuilder>
  {/snippet}
  {#each lines as l}<Text>{l}</Text>{/each}
</Doc>
