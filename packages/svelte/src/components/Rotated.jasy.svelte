<script lang="ts">
  import type { RotatedProps } from "../types.js";
  let { children, ...props }: RotatedProps = $props();
</script>

<rotated props={{ ...props }}>{@render children?.()}</rotated>
