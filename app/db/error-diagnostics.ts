import { z } from "zod";

const driverErrorSchema = z.object({
  code: z.string().optional(),
  severity: z.string().optional(),
  routine: z.string().optional(),
  message: z.string().optional(),
  cause: z.unknown().optional(),
});

// Drizzle adds a query wrapper; inspect the driver error without logging that wrapper.
export function databaseDriverError(cause: unknown) {
  const visited = new Set<unknown>();
  let details: z.infer<typeof driverErrorSchema> | undefined;
  let code: string | undefined;
  while (cause !== undefined && !visited.has(cause)) {
    visited.add(cause);
    const parsed = driverErrorSchema.safeParse(cause);
    if (!parsed.success) break;
    if (parsed.data.code !== undefined) code = parsed.data.code;
    if (parsed.data.code !== undefined || parsed.data.message !== undefined) details = parsed.data;
    cause = parsed.data.cause;
  }
  return details && { ...details, ...(code === undefined ? {} : { code }) };
}

export function databaseDiagnosticMessage(error: { message: string; cause?: unknown }) {
  const code = databaseDriverError(error.cause)?.code;
  if (code && /^E[A-Z_]+$/u.test(code)) return `${error.message} (${code})`;
  return `${error.message}${code && /^[0-9A-Z]{5}$/u.test(code) ? ` (SQLSTATE ${code})` : ""}`;
}
