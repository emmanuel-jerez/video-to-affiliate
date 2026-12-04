import { expect, it } from "vitest";
import { endpointId, redactDatabaseOutput } from "../scripts/database-url.ts";
import {
  databaseEndpointAllowed,
  databaseName,
  isStaleDatabase,
  rewriteDatabaseUrl,
} from "../scripts/verify-database.ts";

const direct =
  "postgresql://db_owner:p%40ssword@ep-example-aaaa1111.us-east-2.aws.neon.tech/source_db?sslmode=require";

it("refuses missing, malformed, foreign, or query-overridden endpoints before connecting", () => {
  expect(databaseEndpointAllowed(direct, direct.replace("b8rbtcz0.", "b8rbtcz0-pooler."))).toBe(true);
  expect(databaseEndpointAllowed(`${direct}&application_name=verify&connect_timeout=10`, direct)).toBe(true);
  const other = direct.replace("ep-example-aaaa1111", "ep-other-123456");
  for (const url of [undefined, "", "invalid", other, `${direct}&host=localhost`, `${direct}&dbname=other`]) {
    expect(databaseEndpointAllowed(url, direct)).toBe(false);
    expect(databaseEndpointAllowed(direct, url)).toBe(false);
  }
});

it("names isolated databases and sweeps only exact verifier names older than one hour", () => {
  const now = 1_800_000_000_000;
  expect(databaseName(now, 0)).toBe("verify_1800000000000_000000");
  expect(databaseName(now, 35)).toBe("verify_1800000000000_00000z");
  expect(databaseName(now, 2_176_782_335)).toBe("verify_1800000000000_zzzzzz");
  expect(isStaleDatabase("verify_1799996399999_abc123", now)).toBe(true);
  for (const name of [
    "verify_1799996400000_abc123",
    "verify_1800000000000_abc123",
    "verify_1800000000001_abc123",
    "verify_1799990000000_ABC123",
    "verify_1799990000000_short",
    "verify_1799990000000_abc123\n",
    "verify_123_abc123",
    "other_1799990000000_abc123",
  ]) {
    expect(isStaleDatabase(name, now)).toBe(false);
  }
});

it("rewrites only the database URL path, preserving credentials, pooling, and connection options", () => {
  expect(rewriteDatabaseUrl(direct, "verify_1800000000000_abc123")).toBe(
    "postgresql://db_owner:p%40ssword@ep-example-aaaa1111.us-east-2.aws.neon.tech/verify_1800000000000_abc123?sslmode=require",
  );
  expect(rewriteDatabaseUrl("postgres://a:b@host-pooler:5432/old?sslmode=require#fragment", "new name")).toBe(
    "postgres://a:b@host-pooler:5432/new%20name?sslmode=require#fragment",
  );
});

it("identifies Neon endpoints consistently for pooled and direct URLs", () => {
  expect(endpointId(direct)).toBe("ep-example-aaaa1111");
  expect(endpointId(direct.replace("b8rbtcz0.", "b8rbtcz0-pooler."))).toBe("ep-example-aaaa1111");
  expect(endpointId("invalid")).toBe("unknown");
  expect(endpointId("postgresql://localhost/db")).toBe("unknown");
});

it("redacts URL values and their encoded and decoded components while preserving diagnostic lines", () => {
  const rewritten = direct.replace("source_db", "verify_1800000000000_abc123");
  const output = [
    direct,
    rewritten,
    "db_owner",
    "p%40ssword",
    "p@ssword",
    "source_db",
    "verify_1800000000000_abc123",
    "ep-example-aaaa1111.us-east-2.aws.neon.tech",
  ].join("\n");
  expect(redactDatabaseOutput(output, [direct, rewritten])).toBe(Array(8).fill("[redacted]").join("\n"));
  expect(redactDatabaseOutput("FAIL database\nassertion failed", [direct])).toBe("FAIL database\nassertion failed");
  expect(redactDatabaseOutput("sensitive error", ["invalid"])).toBeUndefined();
});

it.each([
  [
    "/run/secrets/db",
    "FAIL lint\n/run/secrets/db\nPASS Verified fixture",
    "FAIL lint\n[redacted]\nPASS Verified fixture",
  ],
  [
    "%2Frun%2Fsecrets%2Fdb",
    "%2Frun%2Fsecrets%2Fdb /run/secrets/db\nPASS Verified fixture",
    "[redacted] [redacted]\nPASS Verified fixture",
  ],
  ["bad%escape", "bad%escape\nFAIL Verified fixture", "[redacted]\nFAIL Verified fixture"],
])("redacts invalid URL value %s literally without suppressing verdicts", (value, output, expected) => {
  expect(redactDatabaseOutput(output, [value], "literal")).toBe(expected);
});
