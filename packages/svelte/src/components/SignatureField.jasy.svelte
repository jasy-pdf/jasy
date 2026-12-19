<script lang="ts">
  import type { SignatureFieldProps } from "../types.js";
  let { children, ...props }: SignatureFieldProps = $props();
</script>

<signature-field props={{ ...props }}>{@render children?.()}</signature-field>
