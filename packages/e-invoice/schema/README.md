# Vendored schemas

`cii/` holds the **UN/CEFACT Cross Industry Invoice** XSD set for the **Factur-X 1.10.0 / ZUGFeRD 2.6.0,
EN16931 profile** — used to XSD-validate the XML produced by `toCII`.

- `Factur-X_1.10.0_EN16931.xsd` — entry point; imports the three modules below by filename.
- `…ReusableAggregateBusinessInformationEntity_100.xsd`, `…QualifiedDataType_100.xsd`,
  `…UnqualifiedDataType_100.xsd`

**Origin / licence:** the ZUGFeRD 2.6.0 information package published by FeRD and FNFE-MPE
(2026-12-02, `Schema/3_Factur-X_1.10.0_EN16931/`), Apache License 2.0 per the Factur-X 1.10
specification; the schemas derive from UN/CEFACT CII D25A-1.
Kept verbatim (the exact filenames matter — the entry XSD imports the others by name).

The business rules are not here: the EN 16931 and XRechnung schematron ship compiled with `@jasy/cli`
(`validate`), and CI runs the full KoSIT validator and veraPDF over a validation set
(`scripts/validators.mjs`).
