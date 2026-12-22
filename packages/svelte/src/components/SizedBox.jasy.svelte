<script lang="ts">
  import type { SizedBoxProps } from "../types.js";
  let { children, ...props }: SizedBoxProps = $props();
</script>

<sized-box props={{ ...props }}>{@render children?.()}</sized-box>
