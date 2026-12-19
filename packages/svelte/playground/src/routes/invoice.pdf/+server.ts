import { renderToPdf } from "@jasy/svelte";
import Invoice from "../../lib/Invoice.jasy.svelte";
import { order } from "../../lib/order.ts";

export async function GET() {
  const pdf = await renderToPdf(Invoice, { props: { order } });
  return new Response(pdf, { headers: { "content-type": "application/pdf" } });
}
