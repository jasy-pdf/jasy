<script lang="ts">
  import type { CanvasProps } from "../types.js";
  let props: CanvasProps = $props();
</script>

<canvas props={{ ...props }}></canvas>
