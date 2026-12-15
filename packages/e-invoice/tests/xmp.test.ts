import { describe, it, expect } from "vitest";
import { facturxXmp } from "../src/xmp.ts";

describe("facturxXmp", () => {
  it("escapes a character above the BMP as one code point, never as two surrogates", () => {
    const xmp = facturxXmp({ title: "Rechnung 😀", author: "Bäckerei 𝔄" });
    expect(xmp).toContain("Rechnung &#128512;");
    expect(xmp).toContain("B&#228;ckerei &#120068;");
    // a surrogate is not a legal XML character, so its reference makes the packet invalid
    expect(xmp).not.toMatch(/&#5[5-7]\d{3};/);
  });

  it("keeps plain ASCII as it is", () => {
    expect(facturxXmp({ author: "Muster GmbH & Co. <KG>" })).toContain(
      "<rdf:li>Muster GmbH &amp; Co. &lt;KG&gt;</rdf:li>",
    );
  });
});
