<script lang="ts">
  import type { TextProps } from "../types.js";
  let { children, ...props }: TextProps = $props();
</script>

<paragraph props={{ ...props }}>{@render children?.()}</paragraph>
