<script lang="ts">
  import type { CheckboxProps } from "../types.js";
  let { children, ...props }: CheckboxProps = $props();
</script>

<checkbox props={{ ...props }}>{@render children?.()}</checkbox>
