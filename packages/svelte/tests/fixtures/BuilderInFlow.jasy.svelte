<script lang="ts">
  import { Box, Column, ColumnBreak, ColumnSpan, Expanded, Flow, LayoutBuilder, PageBuilder, Region, Row, SplitView, Text } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
  let { lines }: { lines: string[] } = $props();
</script>

<Doc>
  <Flow>
    {#snippet page({ index })}
      <Column gap={4}>
        <PageBuilder>
          {#snippet children({ pageNumber })}<Text>{`part ${index + 1}, sheet ${pageNumber}`}</Text>{/snippet}
        </PageBuilder>
        <Region />
      </Column>
    {/snippet}
    {#each lines as l}<Text>{l}</Text>{/each}
  </Flow>
</Doc>
