import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * A Deposit never writes an Entry (ADR 0008).
 *
 * Money moved into savings is not spending, so the מאזן never hears of it: its
 * Saving is `הכנסות − הוצאות` and stays that. A Deposit moves balances on מיפוי and
 * nothing else. The domain cannot write anything (ADR 0004); this reads the area's
 * persistence, actions and page off disk and asserts that none of it writes the
 * ledger's tables or imports the ledger's writers.
 */

const REPOSITORY_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const path = (...parts: string[]) => join(REPOSITORY_ROOT, ...parts);

const SAVINGS_DIR = path("src", "app", "savings");
const SAVINGS_SOURCES = [
  path("src", "db", "savings.ts"),
  ...readdirSync(SAVINGS_DIR, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => join(SAVINGS_DIR, name)),
];

const LEDGER_TABLES = ["entries", "personal_categories", "household_categories", "category_assignments"];

function writesTo(source: string, table: string): boolean {
  return [
    new RegExp(`insert\\s+into\\s+${table}\\b`, "i"),
    new RegExp(`update\\s+${table}\\b`, "i"),
    new RegExp(`delete\\s+from\\s+${table}\\b`, "i"),
  ].some((pattern) => pattern.test(source));
}

describe("חסכונות writes nothing the מאזן counts", () => {
  it("finds the area on disk", () => {
    expect(SAVINGS_SOURCES.length).toBeGreaterThan(2);
    // The actions and the dialogs that call them; the folder is read recursively, so
    // a route nested under it later is read too.
    expect(SAVINGS_SOURCES.some((file) => file.endsWith("actions.ts"))).toBe(true);
    expect(SAVINGS_SOURCES.some((file) => file.endsWith("plan-dialogs.tsx"))).toBe(true);
  });

  it.each(SAVINGS_SOURCES)("%s writes no ledger table", (file) => {
    const source = readFileSync(file, "utf8");
    expect(LEDGER_TABLES.filter((table) => writesTo(source, table))).toEqual([]);
  });

  it.each(SAVINGS_SOURCES)("%s imports no ledger writer", (file) => {
    const source = readFileSync(file, "utf8");
    expect(source).not.toMatch(/import\s*\{[^}]*\b(save|insert|update|delete|apply|close)\w*[^}]*\}\s*from\s*["']@\/db\/(ledger|categories|import)["']/);
  });
});
