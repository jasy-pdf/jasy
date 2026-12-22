<script lang="ts">
  import { getContext } from "svelte";
  import { Expanded, Region, Row } from "../../src/index.ts";
  const gap = getContext<number>("gap");
</script>

<Row {gap}><Expanded><Region /></Expanded><Expanded><Region /></Expanded></Row>
