<script lang="ts">
  import type { TextProps } from "../types.js";
  let { children, ...props }: TextProps = $props();
</script>

<text props={{ ...props }}>{@render children?.()}</text>
