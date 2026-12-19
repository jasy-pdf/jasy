<script lang="ts" generics="T">
  import { flushSync, onDestroy, type Snippet } from "svelte";
  import { childDescriptors, type JNode } from "@jasy/svelte/renderer";

  /**
   * An element whose content the engine asks for while it lays the document out (a Flow's page, a
   * PageBuilder's content): `render` is rendered in place, in the live tree, then read back from it.
   * Every request keeps its own rendering, so a callback the engine kept from an earlier page (a
   * PageBuilder in a Flow's page) still sees that page's arguments.
   */
  let {
    component,
    type,
    callback,
    props = {},
    render,
    children,
  }: {
    /** The public name, for the error message. */
    component: string;
    type: string;
    /** The prop the engine calls. */
    callback: string;
    props?: Record<string, unknown>;
    render: Snippet<[T]>;
    children?: Snippet;
  } = $props();

  let asked: { info: T }[] = $state.raw([]);
  let host: JNode | null = null;
  let mounted = true;
  onDestroy(() => (mounted = false));

  function request(info: T) {
    if (!mounted) {
      throw new Error(
        `@jasy/svelte: a <${component}> renders while the PDF is laid out - render the document ` +
          "with renderToPdf, which keeps it mounted until then.",
      );
    }
    asked = [...asked, { info }];
    flushSync();
    // Each request renders below the last one, so the newest rendering is the last marker.
    const markers = host!.children.filter((c) => c.type === "rendered-on-request");
    return childDescriptors(markers.at(-1)!);
  }
</script>

<svelte:element this={type} props={{ ...props, [callback]: request }} bind:this={host}>
  {#each asked as entry (entry)}
    <rendered-on-request>{@render render(entry.info)}</rendered-on-request>
  {/each}
  {@render children?.()}
</svelte:element>
