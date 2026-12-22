<script lang="ts">
  import { Box, Column, ColumnBreak, ColumnSpan, Expanded, Flow, LayoutBuilder, PageBuilder, Region, Row, SplitView, Text } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
  import { setContext } from "svelte";
  import Columns from "./Columns.jasy.svelte";
  let { lines }: { lines: string[] } = $props();
  setContext("gap", 30);
</script>

<Doc>
  <Flow>
    {#snippet page()}<Columns />{/snippet}
    {#each lines as l}<Text>{l}</Text>{/each}
  </Flow>
</Doc>
