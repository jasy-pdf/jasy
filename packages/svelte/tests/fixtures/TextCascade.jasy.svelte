<script lang="ts">
  import { Align, Anchor, Bookmark, Box, Canvas, Center, Checkbox, Column, ColumnBreak, ColumnSpan, DefaultTextStyle, Divider, Dropdown, Expanded, Flow, Image, KeepTogether, LayoutBuilder, Link, ListBox, Padding, PageBreak, PageBuilder, PageCount, PageNumber, Paragraph, Positioned, PushButton, RadioGroup, Region, Rotated, RotatedBox, Row, SignatureField, SizedBox, Spacer, Span, SplitView, SubPageCount, SubPageNumber, Svg, Table, TableCell, TableRow, Text, TextField, VerticalDivider } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
  let { n }: { n: number } = $props();
</script>

<Doc document={{ size: 13, color: "#222" }}>
  <Text bold>Total: {n}</Text>
  <Text><Span>Hello{" "}</Span><Span color="red" underline>world</Span></Text>
  <DefaultTextStyle italic><Paragraph>Inherits italic.</Paragraph></DefaultTextStyle>
</Doc>
