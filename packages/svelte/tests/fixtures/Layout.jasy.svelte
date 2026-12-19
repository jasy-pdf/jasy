<script lang="ts">
  import { Align, Anchor, Bookmark, Box, Canvas, Center, Checkbox, Column, ColumnBreak, ColumnSpan, DefaultTextStyle, Divider, Dropdown, Expanded, Flow, Image, KeepTogether, LayoutBuilder, Link, ListBox, Padding, PageBreak, PageBuilder, PageCount, PageNumber, Paragraph, Positioned, PushButton, RadioGroup, Region, Rotated, RotatedBox, Row, SignatureField, SizedBox, Spacer, Span, SplitView, SubPageCount, SubPageNumber, Svg, Table, TableCell, TableRow, Text, TextField, VerticalDivider } from "../../src/index.ts";
  import Doc from "./Doc.jasy.svelte";
</script>

<Doc>
  <Row gap={8}>
    <Expanded flex={2}><Box bg="#eef" padding={6}><Text>wide</Text></Box></Expanded>
    <Spacer />
    <Box width="30%" border="#333" radius={4}><Text>box</Text></Box>
  </Row>
  <Divider color="#ccc" />
  <Padding insets={{ left: 10 }}><Text>indented</Text></Padding>
  <Column gap={4} align="center"><Text>a</Text><Text>b</Text></Column>
</Doc>
