<script lang="ts">
  import { Align, Anchor, Bookmark, Box, Canvas, Center, Checkbox, Column, ColumnBreak, ColumnSpan, DefaultTextStyle, Divider, Dropdown, Expanded, Flow, Image, KeepTogether, LayoutBuilder, Link, ListBox, Padding, PageBreak, PageBuilder, PageCount, PageNumber, Paragraph, Positioned, PushButton, RadioGroup, Region, Rotated, RotatedBox, Row, SignatureField, SizedBox, Spacer, Span, SplitView, SubPageCount, SubPageNumber, Svg, Table, TableCell, TableRow, Text, TextField, VerticalDivider } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
</script>

<Doc>
  <Box relative padding={12}>
    <Text>body</Text>
    <Positioned top={-6} right={-6} zIndex={1}><Text size={8}>NEW</Text></Positioned>
  </Box>
  <Rotated angle={-12}><Text>PAID</Text></Rotated>
  <RotatedBox turns={1}><Text>side</Text></RotatedBox>
  <Bookmark title="Start"><Anchor name="start"><Text>Start</Text></Anchor></Bookmark>
  <Link href="https://jasy.dev"><Text>jasy.dev</Text></Link>
  <Link to="start"><Text>back</Text></Link>
</Doc>
