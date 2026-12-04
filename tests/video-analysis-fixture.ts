export const modelAnalysis = {
  durationMs: 12000,
  transcript: [],
  scenes: [
    {
      id: "scene-1",
      startMs: 0,
      endMs: 12000,
      role: "other",
      dialogue: "",
      onScreenText: [{ text: "TEST CLIP", startMs: 0, endMs: 12000 }],
      visualDescription: "A blue background",
      framing: "Static full frame",
      action: "No movement",
      editingNotes: "A steady audio tone",
      uncertain: false,
    },
  ],
  reviewNotes: [],
  creative: {
    hook: { type: "other", secondaryTypes: [], line: "", observation: "Title over a blue background" },
    format: { type: "other", style: "text_on_screen", observation: "A static title card" },
    whyItWorks: [{ reason: "Interpretation: the contrast may make the title legible.", sceneIds: ["scene-1"] }],
  },
};
