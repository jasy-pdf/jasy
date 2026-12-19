<script lang="ts">
  import type { AlignProps } from "../types.js";
  let { children, ...props }: AlignProps = $props();
</script>

<align props={{ ...props }}>{@render children?.()}</align>
