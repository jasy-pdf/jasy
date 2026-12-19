<script lang="ts">
  import type { BoxProps } from "../types.js";
  let { children, ...props }: BoxProps = $props();
</script>

<box props={{ ...props }}>{@render children?.()}</box>
