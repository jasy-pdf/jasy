<script lang="ts">
  import { Box, Column, ColumnBreak, ColumnSpan, Expanded, Flow, LayoutBuilder, PageBuilder, Region, Row, SplitView, Text } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
  import { setContext, getContext } from "svelte";
  let { lines }: { lines: string[] } = $props();
  setContext("accent", "#1450aa");
  const accent = getContext<string>("accent");
</script>

<Doc>
  {#snippet header()}
    <PageBuilder>
      {#snippet children({ pageNumber })}{#if pageNumber > 1}<Text color={accent}>continued</Text>{/if}{/snippet}
    </PageBuilder>
  {/snippet}
  {#each lines as l}<Text>{l}</Text>{/each}
</Doc>
