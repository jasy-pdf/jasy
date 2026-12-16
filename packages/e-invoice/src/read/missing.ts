import { registerProblems } from "../register-check.ts";
import type { ReadWarning } from "./warnings.ts";

/**
 * Reports every term the file's profile requires and the file does not carry - from the register, as
 * the pre-flight does. The invoice is returned without it: a broken file is still read.
 */
export function reportMissing(invoice: object, profile: string, warnings: ReadWarning[]): void {
  for (const problem of registerProblems(invoice, profile)) {
    if (problem.kind === "missing") {
      warnings.push({ code: "missing-term", message: problem.message, path: problem.path });
    }
  }
}
