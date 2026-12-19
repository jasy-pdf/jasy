<script lang="ts">
  import { Box, Column, ColumnBreak, ColumnSpan, Expanded, Flow, LayoutBuilder, PageBuilder, Region, Row, SplitView, Text } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
  import Broken from "./Broken.jasy.svelte";
</script>

<Doc>
  <Flow>
    {#snippet page()}<Broken />{/snippet}
    <Text>content</Text>
  </Flow>
</Doc>
