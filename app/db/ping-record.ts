import { z } from "zod";

export const pingRecordSchema = z.object({
  id: z.uuid(),
  runId: z.string().min(1),
  name: z.string(),
  createdAt: z.iso.datetime(),
});

export type PingRecord = z.infer<typeof pingRecordSchema>;

export const savePingRecordInputSchema = pingRecordSchema.pick({ runId: true, name: true });
export type SavePingRecordInput = z.infer<typeof savePingRecordInputSchema>;
