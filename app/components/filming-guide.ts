export type FilmingGuide = {
  title: string;
  sections: ReadonlyArray<{
    title: string;
    introduction: string;
    items: ReadonlyArray<{ title: string; detail: string }>;
  }>;
  image: { path: string; alt: string; width: number; height: number };
};

// Fixed creator guidance from Kai's template, shared by the page and clipboard.
export const filmingGuide: FilmingGuide = {
  title: "CREATOR FILMING GUIDE: 4:5 FEED SAFE ZONE & SUBTITLES",
  sections: [
    {
      title: "The 4:5 Safe Zone Standard",
      introduction:
        "While your video is shot in standard 9:16 vertical video, it will often be displayed in mobile feeds cropped to a 4:5 ratio (1080 x 1350 px).",
      items: [
        {
          title: "The Center Window",
          detail: "Frame your face, your demonstrations, and the product strictly within the center of the screen.",
        },
        {
          title: "Top 250px Out-of-Bounds",
          detail:
            "Keep the top area completely clear of your face, text overlays, and product logos. This zone gets covered by platform search bars, back buttons, and profile headers.",
        },
        {
          title: "Bottom 250px Out-of-Bounds",
          detail:
            'Never hold the product or demonstrate results low on your chest. This lower area is obscured by your caption copy, sound title, account tag, and the platform "Shop Now" or cart button.',
        },
        {
          title: "Sides (8% Padding)",
          detail:
            "Avoid pushing demonstrations to the extreme edges—especially the right side where the Like, Comment, and Share icons sit.",
        },
      ],
    },
    {
      title: "Caption & Subtitle Standards",
      introduction: "",
      items: [
        {
          title: "Font Style",
          detail: "You can use any modern, clean, sans-serif font, as long as it is highly legible on mobile screens.",
        },
        {
          title: "Font Size",
          detail:
            "Make the text pretty big and bold so viewers can read it easily without squinting. Keep each subtitle to a maximum of 1 to 2 lines per screen.",
        },
        {
          title: "Color & Contrast",
          detail:
            "Ensure high contrast against your clothing and background. White text with a black outline or drop-shadow is strongly recommended so it never fades into light backgrounds.",
        },
        {
          title: "Placement",
          detail:
            "Position all subtitles directly in the lower third of the Safe Zone (around chest level). Crucial: Subtitles must sit comfortably ABOVE the bottom out-of-bounds boundary line so platform captions never overlap them.",
        },
      ],
    },
    {
      title: "Visual Reference Guide",
      introduction:
        "Please use the visual blueprint below as your exact standard for camera framing, boundary lines, and subtitle sizing:",
      items: [],
    },
  ],
  image: {
    path: "/safe-zone-reference.jpg",
    alt: "Example vertical video with a creator centered between shaded top and bottom out-of-bounds areas and large outlined subtitles inside the safe zone.",
    width: 600,
    height: 1062,
  },
};
