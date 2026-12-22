<script lang="ts">
  import type { PushButtonProps } from "../types.js";
  let { children, ...props }: PushButtonProps = $props();
</script>

<push-button props={{ ...props }}>{@render children?.()}</push-button>
