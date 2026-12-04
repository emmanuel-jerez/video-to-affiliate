import { sourceVideoInputSchema } from "../domain/records";

export function sourceLink(sourceUrl: string | null | undefined): string | null {
  return sourceUrl && sourceVideoInputSchema.shape.sourceUrl.safeParse(sourceUrl).success ? sourceUrl : null;
}
