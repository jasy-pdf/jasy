<script lang="ts">
  import { Box, Column, ColumnBreak, ColumnSpan, Expanded, Flow, LayoutBuilder, PageBuilder, Region, Row, SplitView, Text } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
  let { lines }: { lines: string[] } = $props();
</script>

<Doc>
  <Flow gap={4}>
    {#snippet page({ index })}
      <Row gap={12}>
        <Expanded><Region /></Expanded>
        {#if index === 0}<Expanded><Region /></Expanded>{:else}<Region width={60} />{/if}
      </Row>
    {/snippet}
    {#each lines as l}<Text>{l}</Text>{/each}
    <ColumnBreak />
    <Text>after</Text>
  </Flow>
</Doc>
