<script lang="ts">
  import type { RotatedBoxProps } from "../types.js";
  let { children, ...props }: RotatedBoxProps = $props();
</script>

<rotated-box props={{ ...props }}>{@render children?.()}</rotated-box>
