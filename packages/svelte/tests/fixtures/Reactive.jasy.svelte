<script lang="ts">
  import { Box, Column, ColumnBreak, ColumnSpan, Expanded, Flow, LayoutBuilder, PageBuilder, Region, Row, SplitView, Text } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
  import { setContext } from "svelte";
  import Heading from "./Heading.jasy.svelte";
  let { items }: { items: string[] } = $props();
  setContext("theme", "#1450aa");
  const upper = $derived(items.map((i) => i.toUpperCase()));
</script>

<Doc>
  <Heading title="Order" />
  {#each upper as item (item)}<Text>{item}</Text>{/each}
  {#if false}<Text>never</Text>{/if}
</Doc>
