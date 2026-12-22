<script lang="ts">
  import { getContext } from "svelte";
  import { Text } from "../../src/index.ts";
  let { title }: { title: string } = $props();
  const color = getContext<string>("theme");
  let size = $state(18);
</script>

<Text {size} {color}>{title}</Text>
