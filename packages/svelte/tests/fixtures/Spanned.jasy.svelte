<script lang="ts">
  import { Box, Column, ColumnBreak, ColumnSpan, Expanded, Flow, LayoutBuilder, PageBuilder, Region, Row, SplitView, Text } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
  let { lines }: { lines: string[] } = $props();
</script>

<Doc>
  <SplitView gap={4}>
    {#each lines.slice(0, 8) as l}<Text>{l}</Text>{/each}
    <ColumnSpan><Text size={16}>Across</Text></ColumnSpan>
    {#each lines as l}<Text>{l}</Text>{/each}
  </SplitView>
</Doc>
