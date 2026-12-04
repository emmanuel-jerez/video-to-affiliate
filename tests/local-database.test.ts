import { expect, it } from "vitest";
import { isStaleContainer, parseDockerPort, localDatabaseName, localDatabaseArgs } from "../scripts/local-database.ts";

it("sweeps only project containers with a valid creation label older than one hour", () => {
  const now = 1_800_000_000_000;
  const owned = { "video-to-affiliate.test-database": "true" };
  const createdAt = "video-to-affiliate.test-database.created-at";
  expect(isStaleContainer({ ...owned, [createdAt]: "1799996399999" }, now)).toBe(true);
  expect(isStaleContainer({ "video-to-affiliate.test-database": "", [createdAt]: "1799996399999" }, now)).toBe(true);
  for (const labels of [
    { [createdAt]: "1799996399999" },
    { ...owned, [createdAt]: "1799996400000" },
    { ...owned, [createdAt]: "1800000000000" },
    { ...owned, [createdAt]: "1800000000001" },
    owned,
    ...["", "invalid", "1799996399999\n", "1799996399999ms", "NaN", "-1"].map((value) => ({
      ...owned,
      [createdAt]: value,
    })),
  ]) {
    expect(isStaleContainer(labels, now)).toBe(false);
  }
});

it("builds names and arguments with a pinned image, loopback binding, PG18 tmpfs, and password by name only", () => {
  expect(localDatabaseName(1_800_000_000_000, 0)).toBe("test-database-1800000000000-000000");
  expect(localDatabaseName(1_800_000_000_001, 35)).toBe("test-database-1800000000001-00000z");
  expect(localDatabaseName(1_800_000_000_000, 2_176_782_335)).toBe("test-database-1800000000000-zzzzzz");
  expect(localDatabaseArgs("test-database-1800000000000-abc123", 1_800_000_000_000)).toEqual([
    "run",
    "-d",
    "--pull=never",
    "--name",
    "test-database-1800000000000-abc123",
    "--label",
    "video-to-affiliate.test-database=true",
    "--label",
    "video-to-affiliate.test-database.created-at=1800000000000",
    "--tmpfs",
    "/var/lib/postgresql",
    "-e",
    "POSTGRES_PASSWORD",
    "-p",
    "127.0.0.1::5432",
    "postgres:18.6",
    "-c",
    "fsync=off",
    "-c",
    "synchronous_commit=off",
    "-c",
    "full_page_writes=off",
  ]);
});

it("reads the loopback IPv4 host port and ignores IPv6 bindings", () => {
  expect(parseDockerPort("[::1]:60000\n127.0.0.1:49152\n")).toBe(49152);
  expect(parseDockerPort("127.0.0.1:54321\n[::]:54321\n")).toBe(54321);
  for (const output of ["", "[::1]:5432\n", "0.0.0.0:5432\n", "127.0.0.1:0", "127.0.0.1:65536", "127.0.0.1:nope"]) {
    expect(parseDockerPort(output)).toBeUndefined();
  }
});
