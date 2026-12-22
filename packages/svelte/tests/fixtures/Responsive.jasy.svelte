<script lang="ts">
  import { Box, Column, ColumnBreak, ColumnSpan, Expanded, Flow, LayoutBuilder, PageBuilder, Region, Row, SplitView, Text } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
  const pick = (width: number) => (width > 200 ? "wide" : "narrow");
</script>

<Doc>
  <LayoutBuilder>{#snippet children({ width })}<Text>{pick(width)}</Text>{/snippet}</LayoutBuilder>
  <Box width={120}>
    <LayoutBuilder>{#snippet children({ width })}<Text>{pick(width)}</Text>{/snippet}</LayoutBuilder>
  </Box>
</Doc>
