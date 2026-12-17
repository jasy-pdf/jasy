import {
  Box,
  Column,
  Divider,
  Document,
  PageBuilder,
  Padding,
  Expanded,
  Page,
  type PDFDocumentElement,
  type PDFElement,
  Row,
  Table,
  Text,
} from "@jasy/pdf";
import type {
  Contact,
  GrossPrice,
  Delivery,
  Invoice,
  LineAllowanceCharge,
  Period,
  PostalAddress,
  Seller,
} from "./invoice.ts";
import type { ComputedInvoice, VatBreakdownEntry } from "./compute.ts";
import { billed, lineTree } from "./line-kind.ts";
import { Formatters, InvoiceLabels } from "./i18n.ts";
import { resolveDiscounts } from "./skonto.ts";
import { abs, isNegative, isZero } from "@jasy/decy";
import { acAmount, hasPercentage } from "./allowance.ts";
import { cents, unitPrice } from "./money.ts";

// The built-in invoice layout: a complete, §14-UStG-aware invoice that renders everything the
// Invoice carries. That is not a promise in prose - `tests/completeness.test.ts` sets EVERY field to
// a marker and insists each one reaches the page, and the handful left off are listed there with a
// reason. It matters because a ZUGFeRD file has two halves: a value that reaches the XML and not the
// paper makes the document contradict itself, and no validator checks that. All visible chrome comes from `labels`, all amounts/dates from `fmt` (locale)
// - the invoice DATA stays in the user's language. The recipient block sits where a DIN-5008 window
// envelope expects it. Override the whole layout via `renderZugferd(invoice, { pdf })`.

const BRAND = "#1a4f8a";
const INK = "#1f2933";
const MUTED = "#7b8794";
const HAIR = "#d8dee6";
const PANEL = "#f5f8fc";

/** Address as display lines (street, "12345 City", country). */
function addressLines(a: PostalAddress): string[] {
  return [
    a.line1,
    a.line2,
    a.line3,
    [a.postCode, a.city].filter(Boolean).join(" "),
    a.subdivision,
    a.country,
  ].filter((s): s is string => Boolean(s && s.trim()));
}

/** The ids of a list of references, "A, B"; undefined when there are none. */
function ids(list: readonly { id?: string }[] | undefined): string | undefined {
  const all = (list ?? []).map((r) => r.id).filter((id): id is string => Boolean(id));
  return all.length ? all.join(", ") : undefined;
}

/** A period, or the one end of it that is known. */
function periodText(p: Period | undefined, fmt: Formatters): string | undefined {
  if (p?.start && p.end) return fmt.period(p.start, p.end);
  const day = p?.start ?? p?.end;
  return day ? fmt.date(day) : undefined;
}

/** A contact's name with its department (BT-41-0), "Erika Muster, Buchhaltung". */
function contactName(c: Contact): string | undefined {
  return [c.name, c.department].filter(Boolean).join(", ") || undefined;
}

function contactLines(contacts: Contact[] | undefined, L: InvoiceLabels): string[] {
  return (contacts ?? []).flatMap((c) =>
    [contactName(c), c.phone && `${L.phone} ${c.phone}`, c.email].filter((s): s is string =>
      Boolean(s),
    ),
  );
}

export function defaultInvoiceTemplate(
  invoice: Invoice,
  c: ComputedInvoice,
  L: InvoiceLabels,
  fmt: Formatters,
): PDFDocumentElement {
  const { seller } = invoice;

  // A label/value line right-aligned into a fixed value column (totals).
  const valueLine = (label: string, value: string, o: { strong?: boolean; size?: number } = {}) =>
    Row({ align: "start" }, [
      Expanded({ flex: 1 }, Text(label, { size: o.size ?? 9.5, color: MUTED, align: "right" })),
      Box({ width: 92 }, [
        Text(value, { size: o.size ?? 9.5, color: INK, bold: o.strong, align: "right" }),
      ]),
    ]);

  return Document([
    Page(
      {
        size: "A4",
        margin: 48,
        gap: 16,
        // header (letterhead) + legal footer are page bands → they repeat on every physical page.
        header: Column({ gap: 8 }, [sellerHeader(seller, L), Divider({ color: HAIR })]),
        footer: legalFooter(invoice, L),
      },
      [
        recipientAndMeta(invoice, L, fmt),
        Text(documentTitle(invoice, L), { size: 21, bold: true, color: INK }),
        ...deliverTo(invoice.delivery, L),
        ...notes(invoice),
        ...attachments(invoice, L),
        lineItemsTable(invoice, c, L, fmt),
        totals(invoice, c, L, fmt, valueLine),
        paymentPanel(invoice, c, L, fmt),
      ],
    ),
  ]);
}

// --- header: seller name (left) + compact contact (right) ---
function sellerHeader(seller: Seller, L: InvoiceLabels): PDFElement {
  const contact = [...addressLines(seller.address), ...contactLines(seller.contacts, L)].filter(
    (s): s is string => Boolean(s),
  );

  // The name is Expanded, NOT shrink-wrapped: a long company name would otherwise take its natural
  // single-line width and push the contact block clean off the page, where the viewer clips it.
  return Row({ align: "start", gap: 16 }, [
    Expanded(
      { flex: 1 },
      Column({ gap: 1 }, [
        Text(seller.name, { size: 18, bold: true, color: BRAND }),
        ...(seller.tradingName ? [Text(seller.tradingName, { size: 10, color: MUTED })] : []),
      ]),
    ),
    Box({ width: 220 }, [
      Column(
        { gap: 1 },
        contact.map((l) => Text(l, { size: 9, color: MUTED, align: "right" })),
      ),
    ]),
  ]);
}

/** A deliver-to party/address (BT-70 / BG-15) when goods go somewhere other than the buyer. */
function deliverTo(delivery: Delivery | undefined, L: InvoiceLabels): PDFElement[] {
  const shipTo = delivery?.shipTo;
  const location = ids(shipTo?.identifiers);
  const lines = [
    shipTo?.name,
    ...(shipTo?.address ? addressLines(shipTo.address) : []),
    location ? `${L.deliveryLocation} ${location}` : undefined, // BT-71
  ].filter((s): s is string => Boolean(s));

  // ONE element, not loose lines: the page flow has a 16pt gap and would space the address apart.
  return lines.length === 0
    ? []
    : [
        Column({ gap: 1, keepTogether: true }, [
          Text(L.deliverTo, { size: 8, bold: true, color: MUTED }),
          ...lines.map((l) => Text(l, { size: 9, color: INK })),
        ]),
      ];
}

/**
 * One label/value line of the information block.
 *
 * These are §14 UStG mandatory particulars - an invoice number or a VAT ID that is cut off is not
 * untidy, it is MISSING, and the recipient can lose the input-tax deduction over it. So the rule here
 * is absolute: never truncate. A value that does not fit beside its label takes the next line and
 * stays whole.
 *
 * It used to decide by counting characters (`value.length > 18`), which measures the wrong thing:
 * eighteen narrow digits fit easily and eighteen capitals do not, so a wide value slipped past the
 * threshold and drew straight over its label.
 *
 * The value is `Expanded` because a bare `Text` takes its natural SINGLE-LINE width - there is no
 * maxWidth to break against, so it would run over the label however the row is configured. Given the
 * leftover width it wraps at its spaces, both lines stay right-aligned on the same edge, and no
 * threshold is needed at all.
 *
 * `breakWord` covers the rest: a value with no space at all - an e-mail address, an IBAN, an invoice
 * number - has nowhere to break, and would otherwise draw straight over its label. Here completeness
 * outranks typography: a §14 field split mid-word is readable, a field painted over its neighbour is
 * not. Hyphenation is deliberately NOT switched on for these - one does not hyphenate an e-mail.
 */
function metaRow(label: string, value: string): PDFElement {
  return Row({ gap: 6, align: "start" }, [
    Text(label, { size: 9, color: MUTED }),
    Expanded(
      { flex: 1 },
      Text(value, { size: 9, color: INK, bold: true, align: "right", breakWord: true }),
    ),
  ]);
}

// --- recipient address (left, window-envelope position) + invoice meta (right) ---
function recipientAndMeta(invoice: Invoice, L: InvoiceLabels, fmt: Formatters): PDFElement {
  const { seller, buyer } = invoice;
  const returnLine = [seller.name, ...addressLines(seller.address)].join(" · ");

  const recipient = Column({ gap: 1 }, [
    Text(returnLine, { size: 7, color: MUTED }),
    Box({ height: 6 }, []),
    Text(buyer.name, { size: 11, bold: true, color: INK }),
    ...(buyer.tradingName ? [Text(buyer.tradingName, { size: 10, color: INK })] : []),
    ...addressLines(buyer.address).map((l) => Text(l, { size: 10, color: INK })),
  ]);

  const meta: [string, string | undefined][] = [
    [L.invoiceNumber, invoice.number],
    [L.invoiceDate, fmt.date(invoice.issueDate)],
    [L.servicePeriod, periodText(invoice.period, fmt)],
    [L.deliveryDate, invoice.delivery?.date ? fmt.date(invoice.delivery.date) : undefined],
    [L.dueDate, dueDates(invoice, fmt)],
    [L.customerReference, invoice.buyerReference],
    [L.orderNumber, invoice.purchaseOrder?.id],
    [L.salesOrderNumber, invoice.salesOrder?.id], // BT-14
    [L.projectReference, projectText(invoice)], // BT-11
    [L.tenderReference, ids(invoice.tenders)], // BT-17
    [L.objectReference, ids(invoice.invoicedObjects)], // BT-18
    [L.accountingReference, ids(invoice.buyerAccountingRefs)], // BT-19
    [L.contractReference, invoice.contract?.id],
    [L.despatchAdvice, invoice.delivery?.despatchAdvice?.id], // BT-16
    [L.receivingAdvice, invoice.delivery?.receivingAdvice?.id], // BT-15
    [L.taxPoint, taxPointText(invoice, L, fmt)], // BT-7 / BT-8
    // BG-3 - a credit note whose original is not named on the PAPER is unusable to the person
    // reading it, however well the XML carries it.
    [
      L.precedingInvoice,
      invoice.precedingInvoices?.length
        ? invoice.precedingInvoices
            .map((r) => (r.issueDate ? `${r.id} (${fmt.date(r.issueDate)})` : r.id))
            .join(", ")
        : undefined,
    ],
    // BT-48 belongs on the paper (§14a Abs. 1 UStG for reverse charge), but NOT under the address:
    // that block shows through a DIN 5008 window, which may hold nothing but the postal address.
    [L.buyerVatId, buyer.vatId],
    [L.registration, buyer.legalRegistration?.id],
    [L.partyIdentifier, ids(buyer.identifiers)], // BT-46
    ...(buyer.contacts ?? []).flatMap((c): [string, string | undefined][] => [
      [L.contactPerson, contactName(c)],
      [L.phone, c.phone],
      [L.email, c.email],
    ]),
  ];
  const metaBox = Box({ bg: PANEL, padding: { x: 12, y: 10 }, radius: 4, width: 210 }, [
    Column(
      { gap: 3 },
      meta
        .filter((m): m is [string, string] => Boolean(m[1]))
        .map(([label, value]) => metaRow(label, value)),
    ),
  ]);

  return Row({ align: "start" }, [Expanded({ flex: 1 }, recipient), metaBox]);
}

function notes(invoice: Invoice): PDFElement[] {
  if (!invoice.notes?.length) return [];
  return invoice.notes.map((n) => Text(n.text, { size: 10, color: INK }));
}

/**
 * BG-24 on the paper. An attachment nobody is told about is an attachment nobody opens - the file
 * sits in the PDF, but only a reader who thinks to look at the attachment pane would find it.
 */
function attachments(invoice: Invoice, L: InvoiceLabels): PDFElement[] {
  const docs = invoice.supportingDocuments ?? [];
  if (!docs.length) return [];
  const line = docs
    .map((d) => {
      const what = d.name ? `${d.name} (${d.id})` : d.id;
      return d.file ? `${what} - ${d.file.filename}` : d.url ? `${what} - ${d.url}` : what;
    })
    .join(" · ");
  return [Text(`${L.attachments}: ${line}`, { size: 9, color: MUTED })];
}

// --- line items: No | Description | Qty | Unit price | VAT | Amount ---
function lineItemsTable(
  invoice: Invoice,
  c: ComputedInvoice,
  L: InvoiceLabels,
  fmt: Formatters,
): PDFElement {
  const right = (s: string, bold = false) => Text(s, { size: 9.5, align: "right", bold });
  const head = (s: string, align: "left" | "right" = "left") =>
    Text(s, { size: 9, bold: true, color: BRAND, align });

  // Lines of a group are indented under it. A group's amount is the sum of its lines and an
  // information line is not billed: neither is drawn like an amount that adds up to the total.
  const tree = lineTree(invoice.lines);
  const rows = invoice.lines.map((line, i) => {
    const kind = tree.kinds[i];
    const itemIds = [line.sellerItemId, line.buyerItemId, line.standardItemId?.id]
      .filter((s): s is string => Boolean(s))
      .join(" · ");
    // BT-97/BT-104: a discount has to say WHY. §14 Abs. 4 Nr. 7 wants an agreed reduction named.
    const lineAdjustments = (line.allowancesCharges ?? []).map(
      (ac) =>
        `${ac.reason ?? (ac.isCharge ? L.charge : L.allowance)}${acPercentSuffix(ac, L, fmt)}  ${ac.isCharge ? "" : "-"}${fmt.money(acAmount(ac))}`,
    );
    const sub = (t: string) => Text(t, { size: 8, color: MUTED });

    // BG-26: the period THIS line covers, shown only when it says something the document period
    // does not - repeating an identical span on every row is noise, and the header already has it.
    const ownPeriod =
      line.period &&
      (line.period.start !== invoice.period?.start || line.period.end !== invoice.period?.end)
        ? periodText(line.period, fmt)
        : undefined;
    const linePeriod = ownPeriod && `${L.servicePeriod} ${ownPeriod}`;
    const objects = ids(line.objectRefs);
    const accounts = ids(line.buyerAccountingRefs);

    const item = Column({ gap: 1 }, [
      Text(line.name, { size: 9.5, color: INK, bold: kind === "GROUP" }),
      ...(line.description ? [sub(line.description)] : []),
      ...(linePeriod ? [sub(linePeriod)] : []),
      ...(itemIds ? [sub(`${L.itemNumber} ${itemIds}`)] : []),
      ...(line.notes ?? []).map((n) => sub(n.text)), // BT-127
      ...(line.purchaseOrder?.lineId ? [sub(`${L.orderLine} ${line.purchaseOrder.lineId}`)] : []), // BT-132
      ...(objects ? [sub(`${L.objectReference} ${objects}`)] : []), // BT-128
      ...(accounts ? [sub(`${L.accountingReference} ${accounts}`)] : []), // BT-133
      ...(line.originCountry ? [sub(`${L.originCountry} ${line.originCountry}`)] : []), // BT-159
      ...(line.classifications ?? []).map((c) => {
        const scheme = [c.scheme, c.schemeVersion].filter(Boolean).join(" ");
        return sub(`${L.classification} ${c.code}${scheme ? ` (${scheme})` : ""}`); // BT-158
      }),
      ...(line.attributes ?? []).map((a) => sub(`${a.name}: ${a.value}`)), // BG-32
      ...(line.grossPrice ? [sub(grossPriceText(line.grossPrice, L, fmt))] : []), // BT-148 / BT-147
      ...lineAdjustments.map(sub),
    ]);
    const depth = tree.depths[i]!;
    const descr = depth ? Padding({ left: 10 * depth }, item) : item;
    const price = line.netUnitPrice;
    const amount = fmt.money(c.lineNets[i]);
    const priced = line.quantity !== undefined && price !== undefined;
    return [
      Text(line.id ?? String(i + 1), { size: 9.5, color: MUTED }),
      descr,
      right(line.quantity === undefined ? "" : `${fmt.number(line.quantity)} ${line.unit ?? ""}`),
      right(
        price === undefined
          ? ""
          : line.priceBaseQuantity && line.priceBaseQuantity !== 1
            ? `${fmt.price(unitPrice(price))} ${L.perQuantity} ${fmt.number(line.priceBaseQuantity)} ${line.unit ?? ""}`
            : fmt.price(unitPrice(price)),
      ),
      right(line.vat ? fmt.percent(line.vat.ratePercent ?? 0) : ""),
      billed(kind)
        ? right(amount, true)
        : kind === "GROUP" || priced || line.totals?.net !== undefined
          ? Text(amount, { size: 9.5, align: "right", color: MUTED })
          : right(""),
    ];
  });

  return Table(
    {
      // A line id is one unbreakable word: the column grows to fit it instead of drawing it over the item.
      columns: ["minmax(40, auto)", "1fr", 70, 80, 50, 84],
      header: [
        head(L.position),
        head(L.description),
        head(L.quantity, "right"),
        head(L.unitPrice, "right"),
        head(L.vat, "right"),
        head(L.amount, "right"),
      ],
      cellBorder: HAIR,
      cellPadding: { x: 6, y: 5 },
    },
    rows,
  );
}

// --- totals + VAT breakdown, right-aligned ---
function totals(
  invoice: Invoice,
  c: ComputedInvoice,
  L: InvoiceLabels,
  fmt: Formatters,
  valueLine: (l: string, v: string, o?: { strong?: boolean; size?: number }) => PDFElement,
): PDFElement {
  const lines: PDFElement[] = [];
  const hasDocAC =
    !isZero(c.allowanceTotal) || !isZero(c.chargeTotal) || !!invoice.logisticsCharges?.length;

  if (hasDocAC) {
    lines.push(valueLine(L.subtotal, fmt.money(c.lineTotal)));
    // One line EACH, carrying its reason (BT-97 / BT-104). Two anonymous sums hid why money moved.
    for (const ac of invoice.allowancesCharges ?? []) {
      lines.push(
        valueLine(
          `${ac.reason ?? (ac.isCharge ? L.charge : L.allowance)}${acPercentSuffix(ac, L, fmt)}`,
          `${ac.isCharge ? "" : "-"}${fmt.money(acAmount(ac))}`,
        ),
      );
    }
    // BG-X-42: a logistics service charge is a charge with a name of its own.
    for (const l of invoice.logisticsCharges ?? []) {
      lines.push(valueLine(l.description, fmt.money(cents(l.amount))));
    }
  }
  lines.push(valueLine(L.netTotal, fmt.money(c.taxBasisTotal)));

  if (hasVatBreakdown(c)) {
    lines.push(valueLine(L.vat, fmt.money(c.taxTotal)));
  } else {
    for (const v of c.vatBreakdown)
      lines.push(valueLine(vatLabel(v, L, fmt), fmt.money(v.taxAmount)));
  }

  lines.push(Divider({ color: HAIR, margin: { y: 2 } }));
  lines.push(valueLine(L.grandTotal, fmt.money(c.grandTotal), { strong: true, size: 11 }));
  // BT-113 may be negative; with its sign, like the rounding below, so the payable adds up on paper.
  if (!isZero(c.paidAmount)) {
    const sign = isNegative(c.paidAmount) ? "+" : "-";
    lines.push(valueLine(L.alreadyPaid, `${sign}${fmt.money(abs(c.paidAmount))}`));
  }
  // BT-114. A payable that does not equal the total minus what was paid looks like an arithmetic
  // error unless the difference is named, so the line is printed with its sign.
  if (!isZero(c.roundingAmount)) {
    const sign = isNegative(c.roundingAmount) ? "-" : "+";
    lines.push(valueLine(L.rounding, `${sign}${fmt.money(abs(c.roundingAmount))}`));
  }
  lines.push(valueLine(L.amountDue, fmt.money(c.duePayable), { strong: true, size: 12 }));
  // BT-111. The whole reason the field exists is that a tax office wants this figure on the
  // PAPER, so an XML-only implementation would miss the point of it.
  if (invoice.taxCurrency && invoice.taxTotalInTaxCurrency !== undefined) {
    lines.push(
      valueLine(
        `${L.vatIn} ${invoice.taxCurrency}`,
        fmt.moneyIn(cents(invoice.taxTotalInTaxCurrency), invoice.taxCurrency),
      ),
    );
  }
  lines.push(
    Text(`${L.amountsIn} ${fmt.currencyName()} (${invoice.currency})`, {
      size: 7.5,
      color: MUTED,
      align: "right",
    }),
  );

  return Row({ align: "start", gap: 16 }, [
    Expanded({ flex: 1 }, Column({ gap: 2 }, vatBreakdown(c, L, fmt))),
    Box({ width: 250 }, [Column({ gap: 3 }, lines)]),
  ]);
}

/**
 * The VAT breakdown (BG-23) as a block of its own, with each category's REASON directly beneath it.
 *
 * §14 Abs. 4 Nr. 8 UStG wants the rate and the tax amount on the entgelt; with two rates in play the
 * running totals column cannot show the taxable base per rate, only the tax. A single ordinary rate
 * needs none of this - the totals column already says everything - so the block appears only when it
 * carries information: several rates, or a category (AE/K/E/…) whose exemption reason must be read.
 */
function vatBreakdown(c: ComputedInvoice, L: InvoiceLabels, fmt: Formatters): PDFElement[] {
  const exemptions = c.vatBreakdown
    .filter((v) => v.exemption?.text)
    .map((v) => Text(`${v.category}: ${v.exemption!.text}`, { size: 8, color: MUTED }));

  if (!hasVatBreakdown(c)) return exemptions;

  const cell = (t: string, w: number, bold = false) =>
    Box({ width: w }, [Text(t, { size: 8.5, color: bold ? INK : MUTED, bold, align: "right" })]);
  const row = (label: string, base: string, tax: string, bold = false) =>
    Row({ gap: 8, align: "start" }, [
      Expanded({ flex: 1 }, Text(label, { size: 8.5, color: bold ? INK : MUTED, bold })),
      cell(base, 74, bold),
      cell(tax, 62, bold),
    ]);

  return [
    Column({ gap: 3 }, [
      Text(L.vatBreakdown, { size: 9, bold: true, color: INK }),
      row("", L.taxableBase, L.taxAmount),
      Divider({ color: HAIR }),
      ...c.vatBreakdown.map((v) =>
        row(vatLabel(v, L, fmt), fmt.money(v.taxableAmount), fmt.money(v.taxAmount), true),
      ),
      ...(exemptions.length > 0 ? [Box({ height: 2 }, []), ...exemptions] : []),
    ]),
  ];
}

/** Whether the breakdown earns its own block, rather than being said once in the totals column. */
function hasVatBreakdown(c: ComputedInvoice): boolean {
  return c.vatBreakdown.length > 1 || c.vatBreakdown.some((v) => v.category !== "S");
}

function vatLabel(v: VatBreakdownEntry, L: InvoiceLabels, fmt: Formatters): string {
  if (v.category === "S") return `${L.plusVat} ${fmt.percent(v.ratePercent)}`;
  return `${L.vat} ${fmt.percent(v.ratePercent)} (${v.category})`;
}

/**
 * " (10 % of 1.200,00 EUR)" when the allowance was stated as a rate, "" otherwise.
 *
 * The percentage reaches the XML (BT-94), so it has to reach the paper: a reader who sees only
 * "-120,00" cannot tell what it was 10 % of, and the two halves of the file would say different
 * things - the one defect no validator looks for.
 */
function acPercentSuffix(ac: LineAllowanceCharge, L: InvoiceLabels, fmt: Formatters): string {
  return hasPercentage(ac)
    ? ` (${fmt.percent(ac.percent)} ${L.percentOf} ${fmt.money(cents(ac.baseAmount))})`
    : "";
}

// --- payment terms + bank details + remittance reference ---
function paymentPanel(
  invoice: Invoice,
  c: ComputedInvoice,
  L: InvoiceLabels,
  fmt: Formatters,
): PDFElement {
  const p = invoice.payment;
  const reference = p?.reference ?? invoice.number;
  // Skonto reaches the XML through BT-20, so it has to reach the paper too - the two halves of a
  // ZUGFeRD file saying different things is the one defect no validator catches.
  const terms = p?.terms ?? [];
  const discounts = resolveDiscounts(
    terms.flatMap((t) => t.cashDiscounts ?? []),
    invoice.issueDate,
    c.grandTotal,
  );
  const due = dueDates(invoice, fmt);
  const means = p?.means ?? [];
  const mandates = terms.map((t) => t.mandateReference).filter((m): m is string => Boolean(m));
  const debited = means.map((m) => m.debitedAccount?.iban).filter((d): d is string => Boolean(d));
  const directDebit = mandates.length > 0 || p?.creditorId !== undefined || debited.length > 0;
  const left: PDFElement[] = [
    Text(L.payment, { size: 10, bold: true, color: INK }),
    ...(due ? [Text(`${L.payableBy} ${due}`, { size: 9, color: INK })] : []),
    ...means.flatMap((m) =>
      m.text ? [Text(`${L.paymentMeans}  ${m.text}`, { size: 9, color: INK })] : [],
    ),
    // BG-19. A collection nobody was told about looks like an unauthorised debit on a statement,
    // so the mandate and the creditor id belong on the paper, not only in the XML.
    ...(directDebit
      ? [
          Text(L.directDebit, { size: 9, bold: true, color: INK }),
          ...mandates.map((m) => Text(`${L.mandateReference}  ${m}`, { size: 9, color: INK })),
          ...(p?.creditorId
            ? [Text(`${L.creditorId}  ${p.creditorId}`, { size: 9, color: INK })]
            : []),
          ...debited.map((d) => Text(`${L.debitedAccount}  ${d}`, { size: 9, color: INK })),
        ]
      : []),
    ...terms.flatMap((t) =>
      t.description ? [Text(t.description, { size: 9, color: MUTED })] : [],
    ),
    ...discounts.map((d) =>
      Text(
        `${L.cashDiscount} ${fmt.percent(d.percent)} ${L.cashDiscountUntil} ${fmt.date(d.deadline)}` +
          // An arrow, not "saving X - paying Y": two amounts joined by a dash read as a range.
          `  ${fmt.money(d.baseAmount)} \u2192 ${fmt.money(d.discountedTotal)}`,
        { size: 9, color: INK },
      ),
    ),
  ];
  const payee = invoice.payee;
  const payeeIds = ids(payee?.identifiers);
  const right: PDFElement[] = [
    Text(L.bankDetails, { size: 10, bold: true, color: INK }),
    ...(payee?.name ? [Text(`${L.payee}  ${payee.name}`, { size: 9, color: INK })] : []),
    ...(payeeIds ? [Text(`${L.partyIdentifier}  ${payeeIds}`, { size: 9, color: MUTED })] : []), // BT-60
    ...(payee?.legalRegistration
      ? [
          Text(`${L.registration}  ${payee.legalRegistration.id}`, {
            size: 9,
            color: MUTED,
          }),
        ]
      : []), // BT-61
    // One block per way to pay: two accounts listed line by line would read as one.
    ...means.flatMap((m, i) => {
      const a = m.account;
      const card = [m.card?.number, m.card?.holder].filter(Boolean).join(" · ");
      const rows = [
        ...(card ? [Text(`${L.card}  ${card}`, { size: 9, color: INK })] : []), // BG-18
        ...(a?.name ? [Text(a.name, { size: 9, color: INK })] : []),
        ...(a?.iban ? [Text(`IBAN  ${a.iban}`, { size: 9, color: INK })] : []),
        ...(a?.accountNumber
          ? [Text(`${L.accountNumber}  ${a.accountNumber}`, { size: 9, color: INK })]
          : []),
        ...(a?.bic ? [Text(`BIC  ${a.bic}`, { size: 9, color: INK })] : []),
      ];
      return rows.length ? [Box({ padding: { top: i ? 6 : 0 } }, [Column({ gap: 2 }, rows)])] : [];
    }),
    Text(`${L.remittance}  ${reference}`, { size: 9, color: MUTED }),
  ];

  return Box({ bg: PANEL, padding: { x: 14, y: 12 }, radius: 4, keepTogether: true }, [
    Row({ gap: 24, align: "start" }, [
      Expanded({ flex: 1 }, Column({ gap: 2 }, left)),
      Expanded({ flex: 1 }, Column({ gap: 2 }, right)),
    ]),
  ]);
}

/** The project reference, with its name when it has one of its own (BT-11, BT-11-0). */
function projectText(invoice: Invoice): string | undefined {
  const p = invoice.project;
  if (!p) return undefined;
  return p.name && p.name !== p.id ? `${p.name} (${p.id})` : p.id;
}

/** BT-7, or what BT-8 says the tax point is. */
function taxPointText(invoice: Invoice, L: InvoiceLabels, fmt: Formatters): string | undefined {
  if (invoice.taxPointDate) return fmt.date(invoice.taxPointDate);
  const code = invoice.taxPointDateCode;
  return code ? (L.taxPointCodes[code as keyof InvoiceLabels["taxPointCodes"]] ?? code) : undefined;
}

/** "Gross price 26.00 €, less 1.00 €" - the net price is only checkable with both. */
function grossPriceText(gross: GrossPrice, L: InvoiceLabels, fmt: Formatters): string {
  const changes = (gross.allowancesCharges ?? []).map(
    // A price discount is a unit price too: it keeps its decimals, like the price it reduces.
    (ac) =>
      `${ac.isCharge ? "+" : "-"}${ac.amount !== undefined ? fmt.price(unitPrice(ac.amount)) : fmt.percent(ac.percent!)}`,
  );
  return [`${L.grossPrice} ${fmt.price(unitPrice(gross.amount))}`, ...changes].join("  ");
}

/** The due dates of the payment terms (BT-9). */
function dueDates(invoice: Invoice, fmt: Formatters): string | undefined {
  const dates = (invoice.payment?.terms ?? [])
    .map((t) => t.dueDate)
    .filter((d): d is string => Boolean(d));
  return dates.length ? dates.map((d) => fmt.date(d)).join(", ") : undefined;
}

// --- legal footer band: identity + tax ids + register + bank ---
/** "Rechnung RE-2026-118" / "Gutschrift …" - BT-3 decides the word (§14 Abs. 4 Nr. 10 UStG).
 *  Exported because the heading and the page footer must never drift apart. */
export function documentTitle(invoice: Invoice, L: InvoiceLabels): string {
  return `${invoice.type === 381 ? L.creditNote : L.invoice} ${invoice.number}`;
}

function legalFooter(invoice: Invoice, L: InvoiceLabels): PDFElement {
  const { seller } = invoice;
  const sellerIds = ids(seller.identifiers);
  const col = (items: (string | false | undefined)[]) =>
    Expanded(
      { flex: 1 },
      Column(
        { gap: 1 },
        items
          .filter((s): s is string => Boolean(s))
          .map((s) => Text(s, { size: 7.5, color: MUTED })),
      ),
    );

  const rep = invoice.sellerTaxRepresentative;
  const representative = rep && [
    `${L.taxRepresentative}:`,
    [
      rep.name,
      ...(rep.address ? addressLines(rep.address) : []),
      rep.vatId && `${L.vatId} ${rep.vatId}`,
    ]
      .filter(Boolean)
      .join(", "),
  ];
  return Column({ gap: 4 }, [
    Divider({ color: HAIR }),
    ...(representative ? [Text(representative.join(" "), { size: 7.5, color: MUTED })] : []), // BG-11
    Row({ gap: 16, align: "start" }, [
      col([seller.name, ...addressLines(seller.address)]),
      col([
        seller.vatId && `${L.vatId} ${seller.vatId}`,
        sellerIds && `${L.partyIdentifier} ${sellerIds}`, // BT-29
        seller.taxNumber && `${L.taxNumber} ${seller.taxNumber}`,
        seller.legalRegistration && `${L.registration} ${seller.legalRegistration.id}`,
        seller.description, // BT-33
      ]),
      col([
        ...(seller.contacts ?? []).flatMap((c) => [c.phone && `${L.phone} ${c.phone}`, c.email]),
        seller.electronicAddress?.id,
      ]),
    ]),
    PageBuilder(({ pageNumber, pageCount }) =>
      Text(`${documentTitle(invoice, L)} · ${L.page} ${pageNumber} ${L.pageOf} ${pageCount}`, {
        size: 7.5,
        color: MUTED,
        align: "right",
      }),
    ),
  ]);
}
