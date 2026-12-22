<script lang="ts">
  import type { DefaultTextStyleProps } from "../types.js";
  let { children, ...props }: DefaultTextStyleProps = $props();
</script>

<default-text-style props={{ ...props }}>{@render children?.()}</default-text-style>
