<script lang="ts">
  import {
    Box,
    Column,
    Document,
    Expanded,
    Flow,
    Page,
    PageBuilder,
    Region,
    Row,
    Table,
    TableCell,
    TableRow,
    Text,
  } from "@jasy/svelte";
  import { money, type Order } from "./order.ts";

  let { order }: { order: Order } = $props();
  const total = $derived(order.lines.reduce((sum, l) => sum + l.quantity * l.price, 0));
  const terms = Array.from(
    { length: 40 },
    (_, i) =>
      `${i + 1}. Goods remain our property until paid in full. Payment is due within 14 days of the invoice date, without deduction.`,
  );
</script>

<Document size={10}>
  <Page size="A4" margin={48}>
    {#snippet footer()}
      <PageBuilder>
        {#snippet children({ pageNumber, pageCount })}
          <Text size={8} color="#666" align="right">Page {pageNumber} of {pageCount}</Text>
        {/snippet}
      </PageBuilder>
    {/snippet}

    <Column gap={18}>
      <Row>
        <Expanded><Text size={22} bold color="#1450aa">Invoice {order.number}</Text></Expanded>
        <Text color="#666">Northwind Coffee Supply</Text>
      </Row>
      <Text>Billed to {order.customer}</Text>

      <Table columns={["1fr", "auto", "auto"]} cellBorder="#ddd" cellPadding={6}>
        <TableRow header>
          <TableCell><Text bold>Item</Text></TableCell>
          <TableCell><Text bold>Qty</Text></TableCell>
          <TableCell><Text bold>Amount</Text></TableCell>
        </TableRow>
        {#each order.lines as line (line.item)}
          <TableRow>
            <TableCell>{line.item}</TableCell>
            <TableCell>{line.quantity}</TableCell>
            <TableCell>{money(line.quantity * line.price)}</TableCell>
          </TableRow>
        {/each}
      </Table>

      <Row>
        <Expanded><Text></Text></Expanded>
        <Box bg="#eef3fb" padding={10}><Text bold size={12}>Total {money(total)}</Text></Box>
      </Row>

      <Text bold>Terms and conditions</Text>
      <Flow balance>
        {#snippet page()}
          <Row gap={24}><Expanded><Region /></Expanded><Expanded><Region /></Expanded></Row>
        {/snippet}
        {#each terms as term (term)}<Text color="#444">{term}</Text>{/each}
      </Flow>
    </Column>
  </Page>
</Document>
