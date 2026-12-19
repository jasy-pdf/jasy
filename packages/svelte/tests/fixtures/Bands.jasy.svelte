<script lang="ts">
  import { Align, Anchor, Bookmark, Box, Canvas, Center, Checkbox, Column, ColumnBreak, ColumnSpan, DefaultTextStyle, Divider, Dropdown, Expanded, Flow, Image, KeepTogether, LayoutBuilder, Link, ListBox, Padding, PageBreak, PageBuilder, PageCount, PageNumber, Paragraph, Positioned, PushButton, RadioGroup, Region, Rotated, RotatedBox, Row, SignatureField, SizedBox, Spacer, Span, SplitView, SubPageCount, SubPageNumber, Svg, Table, TableCell, TableRow, Text, TextField, VerticalDivider } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
</script>

<Doc>
  {#snippet header()}<Text bold>Report</Text>{/snippet}
  {#snippet footer()}<Row><PageNumber size={8} /><Text>{" / "}</Text><PageCount size={8} /></Row>{/snippet}
  <Text>one</Text>
  <PageBreak />
  <KeepTogether><Text>two</Text><Text>three</Text></KeepTogether>
</Doc>
