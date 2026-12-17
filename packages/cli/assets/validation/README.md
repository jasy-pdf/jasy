# Vendored validation rules

The official **EN 16931 / XRechnung Schematron** business rules, compiled to SaxonJS SEF
(`.sef.json`, gzipped) so the CLI validates invoices **locally** via `saxon-js` — no upload, DSGVO-safe.
This covers the XML conformance (the legally decisive part); full ISO 19005 (PDF/A) is the optional
veraPDF adapter (`jasy verapdf`), with our own structural checks (`core/pdfa.ts`) as the default.

`validate.ts` picks the rule set from what `detect()` found. **XRechnung is a CIUS on top of EN 16931**,
so its files carry only the BR-DE delta — an XRechnung is validated against the EN 16931 base **and**
the XRechnung rules, and the findings are merged. **Factur-X Minimum, Basic WL and Extended** are checked
by their own profile's rules alone: EN 16931's do not fit them (no lines, or group lines that hold the sum
of their details) and would call a valid file invalid.

| File                        | Rules                                             | Upstream                                                                                                                                                   |
| --------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `en16931-cii.sef.json.gz`   | EN 16931 — UN/CEFACT **CII** (ZUGFeRD / Factur-X) | [ConnectingEurope/eInvoicing-EN16931](https://github.com/ConnectingEurope/eInvoicing-EN16931) (Apache-2.0), `cii/xslt/EN16931-CII-validation.xslt`         |
| `en16931-ubl.sef.json.gz`   | EN 16931 — OASIS **UBL** (PEPPOL)                 | same repo, `ubl/xslt/EN16931-UBL-validation.xslt`                                                                                                          |
| `xrechnung-cii.sef.json.gz` | XRechnung 3.0 BR-DE delta — **CII**               | [itplr-kosit/xrechnung-schematron](https://github.com/itplr-kosit/xrechnung-schematron) v2.6.0 (Apache-2.0), `schematron/cii/XRechnung-CII-validation.xsl` |
| `xrechnung-ubl.sef.json.gz` | XRechnung 3.0 BR-DE delta — **UBL**               | same release, `schematron/ubl/XRechnung-UBL-validation.xsl`                                                                                                |
| `facturx-*.sef.json.gz`     | Factur-X 1.10 Minimum, Basic WL, Extended (CII)   | the ZUGFeRD 2.6.0 information package of FeRD / FNFE-MPE (Apache-2.0), `Schema/*/_XSLT_*/FACTUR-X_*.xslt`, built by `scripts/build-facturx-rules.mjs`      |

**To refresh / add a profile:** fetch the upstream `.xslt`/`.xsl`, then
`xslt3 -xsl:<file> -export:<out>.sef.json -nogo` and `gzip` the result into this folder.
(`xslt3` is the SaxonJS compiler, a devDependency.) The Factur-X rules read a code list file at run time;
`node scripts/build-facturx-rules.mjs <package>/Schema` inlines it and compiles all three.
