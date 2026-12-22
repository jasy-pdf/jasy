<script lang="ts">
  import type { AnchorProps } from "../types.js";
  let { children, ...props }: AnchorProps = $props();
</script>

<anchor props={{ ...props }}>{@render children?.()}</anchor>
