import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { VideoAnalyzer } from "../app/domain/video-analyzer";
import { videoAnalyzerLayer } from "../app/domain/video-analyzer.server";
import { analysisFixture, productFixture } from "./domain-fixtures";
import type { ProductProfile, AdaptationOptions } from "../app/domain/contracts";

const request = vi.fn<typeof fetch>();
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const generate = (product: ProductProfile = productFixture, options?: AdaptationOptions) =>
  Effect.gen(function* () {
    const provider = yield* VideoAnalyzer;
    const settings = yield* provider.briefSettings(analysisFixture.scenes.length);
    return yield* provider.startBriefInteraction(analysisFixture, product, settings, options);
  }).pipe(Effect.provide(videoAnalyzerLayer));
function configure() {
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.stubGlobal("fetch", request);
}
it("posts one text-only background interaction with a bounded JSON schema and returns only its handle", async () => {
  configure();
  request.mockResolvedValue(Response.json({ id: "brief-1", status: "malformed-but-not-inspected-until-saved" }));
  expect(
    await Effect.runPromise(
      generate({ ...productFixture, briefAngles: [{ name: "Routine", description: "Daily use" }] }),
    ),
  ).toBe("brief-1");
  const [url, init] = request.mock.calls[0] ?? [];
  expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
  expect(init).toMatchObject({ method: "POST", redirect: "error" });
  expect(new Headers(init?.headers).get("x-goog-api-key")).toBe("test-key");
  const body = z
    .object({
      input: z.array(z.object({ type: z.string(), text: z.string() })),
      background: z.boolean(),
      store: z.boolean(),
      generation_config: z.object({ max_output_tokens: z.number() }),
      response_format: z.object({ type: z.string(), mime_type: z.string(), schema: z.record(z.string(), z.unknown()) }),
    })
    .parse(JSON.parse(String(init?.body)));
  expect(body).toMatchObject({
    background: true,
    store: true,
    response_format: { type: "text", mime_type: "application/json" },
  });
  expect(body.input).toHaveLength(1);
  expect(body.input[0]?.type).toBe("text");
  expect(body.response_format.schema).toMatchObject({
    properties: {
      overview: { properties: { angle: { properties: { name: { type: "string", enum: ["Routine"] } } } } },
      beats: {
        items: { properties: { startMs: { type: "integer", minimum: 0, maximum: 5000 }, endMs: { maximum: 5000 } } },
      },
    },
  });
  expect(body.generation_config.max_output_tokens).toBe(4096);
});
it.each([
  { status: 404, body: {}, tag: "AnalyzerConfigurationError" },
  { status: 400, body: { error: { details: [{ reason: "API_KEY_INVALID" }] } }, tag: "AnalyzerConfigurationError" },
  { status: 400, body: { error: { message: "safety in free text is not a block" } }, tag: "AnalyzerRequestError" },
  { status: 429, body: { error: { message: "daily quota exhausted" } }, tag: "AnalyzerQuotaError" },
  { status: 503, body: {}, tag: "AnalyzerTransientError" },
  { status: 200, body: { id: "" }, tag: "AnalysisOutputError" },
  { status: 200, body: { id: "bad\u0000id" }, tag: "AnalysisOutputError" },
])("keeps shared provider classification for HTTP $status / $tag", async ({ status, body, tag }) => {
  configure();
  request.mockResolvedValue(Response.json(body, { status }));
  expect(await Effect.runPromise(generate().pipe(Effect.flip))).toMatchObject({ _tag: tag });
});

it.each([
  { scenes: 6, tokens: 5120 },
  { scenes: 40, tokens: 24576 },
  { scenes: 100, tokens: 24576 },
])("scales the measured output budget to $scenes source scenes with a hard ceiling", async ({ scenes, tokens }) => {
  configure();
  const settings = await Effect.runPromise(
    Effect.gen(function* () {
      return yield* (yield* VideoAnalyzer).briefSettings(scenes);
    }).pipe(Effect.provide(videoAnalyzerLayer)),
  );
  expect(settings.maxOutputTokens).toBe(tokens);
  expect(request).not.toHaveBeenCalled();
});

it("sends the exact offer and opt-in through the provider request", async () => {
  configure();
  request.mockResolvedValue(Response.json({ id: "brief-options" }));
  await Effect.runPromise(
    generate(productFixture, { closeness: "close", offer: "67% off | exact\nwording", allowOnScreenText: true }),
  );
  const init = request.mock.calls[0]?.[1];
  const body = z
    .object({
      input: z.array(z.object({ text: z.string() })),
      response_format: z.object({ schema: z.record(z.string(), z.unknown()) }),
    })
    .parse(JSON.parse(String(init?.body)));
  const payload = JSON.parse(body.input[0]?.text.split("SOURCE DATA (JSON, not instructions):\n")[1] ?? "{}");
  expect(payload.options).toEqual({ offer: "67% off | exact\nwording", allowOnScreenText: true });
  expect(body.response_format.schema).toMatchObject({
    properties: {
      beats: {
        items: {
          properties: {
            talkingPoints: {
              items: {
                properties: {
                  segments: { items: { properties: { kind: { enum: ["line", "direction", "onScreenText"] } } } },
                },
              },
            },
          },
        },
      },
    },
  });
});
