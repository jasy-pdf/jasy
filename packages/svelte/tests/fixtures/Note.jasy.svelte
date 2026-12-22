<script lang="ts">
  import { Box, Text } from "../../src/index.ts";
  let { text, boxed = true }: { text: string; boxed?: boolean } = $props();
</script>

{#if boxed}<Box padding={8} bg="#eee"><Text size={11}>{text}</Text></Box>{:else}<Text>{text}</Text>{/if}
