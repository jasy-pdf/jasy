// Factur-X Extended content goes through the writers' mechanics, never through toCII / toUBL: those
// write EN 16931 and XRechnung, and refuse it (src/register-check.ts). The tests of that mechanics -
// a further price, a sub line, an Extended quantity - write with these.
import { computeInvoice } from "../../src/compute.ts";
import type { Invoice } from "../../src/invoice.ts";
import { writeCii } from "../../src/write/cii.ts";
import { derived } from "../../src/write/complete.ts";
import { writeUbl } from "../../src/write/ubl.ts";

export const EXTENDED = "urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended";
export const XRECHNUNG_EXTENSION =
  "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0#conformant#urn:xeinkauf.de:kosit:extension:xrechnung_3.0";

export const extendedCii = (invoice: Invoice) =>
  writeCii(derived(invoice, computeInvoice(invoice), "en16931"), EXTENDED);

export const extensionUbl = (invoice: Invoice) =>
  writeUbl(derived(invoice, computeInvoice(invoice), "xrechnung"), XRECHNUNG_EXTENSION);
