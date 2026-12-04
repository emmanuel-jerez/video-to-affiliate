import { afterEach, expect, it, vi } from "vitest";
import { prepareBriefClipboard, writeBriefClipboard } from "../app/components/brief-clipboard.client";
import { filmingGuide } from "../app/components/filming-guide";
import { briefFixture } from "./domain-fixtures";

class ClipboardItemStub {
  data: Record<string, Blob | Promise<Blob>>;
  constructor(data: Record<string, Blob | Promise<Blob>>) {
    this.data = data;
  }
}

afterEach(() => vi.unstubAllGlobals());

it("writes HTML and plain text together in a single clipboard item", async () => {
  const write = vi.fn<(items: ClipboardItemStub[]) => Promise<void>>().mockResolvedValue();
  vi.stubGlobal("navigator", { clipboard: { write } });
  vi.stubGlobal("ClipboardItem", ClipboardItemStub);
  expect(await writeBriefClipboard({ html: "<table><tr><td>Brief</td></tr></table>", text: "Brief" })).toBe(true);
  expect(write).toHaveBeenCalledTimes(1);
  const items = write.mock.calls[0]?.[0];
  expect(items).toHaveLength(1);
  const data = items?.[0]?.data;
  const html = await data?.["text/html"];
  const text = await data?.["text/plain"];
  expect(html?.type).toBe("text/html");
  expect(await html?.text()).toBe("<table><tr><td>Brief</td></tr></table>");
  expect(text?.type).toBe("text/plain");
  expect(await text?.text()).toBe("Brief");
});

it("starts the clipboard write during the gesture while the image fetch is pending", async () => {
  let resolveResponse: (response: Response) => void = () => {
    throw new Error("Response not initialized");
  };
  const response = new Promise<Response>((resolve) => {
    resolveResponse = resolve;
  });
  const fetch = vi.fn().mockReturnValue(response);
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("ClipboardItem", ClipboardItemStub);
  const write = vi.fn(async (items: ClipboardItemStub[]) => {
    await items[0]?.data["text/html"];
  });
  vi.stubGlobal("navigator", { clipboard: { write } });
  const document = prepareBriefClipboard(
    { ...briefFixture, schemaVersion: 2 },
    filmingGuide,
    "https://briefs.example/safe-zone-reference.jpg",
  );
  const copied = writeBriefClipboard(document);
  expect(write).toHaveBeenCalledTimes(1);
  resolveResponse(new Response(new Uint8Array([255, 216, 255]), { headers: { "Content-Type": "image/jpeg" } }));
  expect(await copied).toBe(true);
  expect(fetch).toHaveBeenCalledWith("https://briefs.example/safe-zone-reference.jpg", { credentials: "same-origin" });
  const html = await write.mock.calls[0]?.[0][0]?.data["text/html"];
  expect(await html?.text()).toContain('src="data:image/jpeg;base64,/9j/"');
  const prepared = await document;
  expect(prepared.text).toContain("https://briefs.example/safe-zone-reference.jpg");
  expect(prepared.text).not.toContain("data:");
});

it.each(["network", "http", "encoding", "sso"] as const)(
  "falls back to the absolute image URL after %s failure",
  async (failure) => {
    switch (failure) {
      case "network":
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
        break;
      case "http":
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 500 })));
        break;
      case "encoding":
        vi.stubGlobal("btoa", () => {
          throw new Error("encoding failed");
        });
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(new Response("image", { headers: { "Content-Type": "image/jpeg" } })),
        );
        break;
      case "sso":
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(new Response("Sign in", { headers: { "Content-Type": "text/html" } })),
        );
        break;
      default:
        throw failure satisfies never;
    }
    const document = await prepareBriefClipboard(
      { ...briefFixture, schemaVersion: 2 },
      filmingGuide,
      "https://briefs.example/safe-zone-reference.jpg",
    );
    expect(document.html).toContain('src="https://briefs.example/safe-zone-reference.jpg"');
    expect(document.text).toContain("https://briefs.example/safe-zone-reference.jpg");
  },
);

it("keeps the embedded document available for manual selection after clipboard denial", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("abc", { headers: { "Content-Type": "image/jpeg" } })));
  vi.stubGlobal("ClipboardItem", ClipboardItemStub);
  vi.stubGlobal("navigator", { clipboard: { write: () => Promise.reject(new Error("denied")) } });
  const document = prepareBriefClipboard(
    { ...briefFixture, schemaVersion: 2 },
    filmingGuide,
    "https://briefs.example/safe-zone-reference.jpg",
  );
  expect(await writeBriefClipboard(document)).toBe(false);
  expect((await document).html).toContain('src="data:image/jpeg;base64,YWJj"');
});

it("reports a denied clipboard write so the page can offer manual selection", async () => {
  vi.stubGlobal("ClipboardItem", class {});
  vi.stubGlobal("navigator", { clipboard: { write: () => Promise.reject(new Error("Permission denied")) } });
  expect(await writeBriefClipboard({ html: "<p>Brief</p>", text: "Brief" })).toBe(false);
});

it("offers manual selection when the async clipboard API is unavailable", async () => {
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("ClipboardItem", undefined);
  expect(await writeBriefClipboard({ html: "<p>Brief</p>", text: "Brief" })).toBe(false);
});
