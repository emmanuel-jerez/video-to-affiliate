import { Link } from "react-router";

export default function Home() {
  return (
    <main>
      <p className="eyebrow">Reference → product → filming brief</p>
      <h1>Build an affiliate brief</h1>
      <p className="intro">Study a reference on its own, or use its structure to plan a video for your product.</p>
      <aside className="sample-notice">
        <strong>Development preview</strong>
        <p>
          Upload a video up to 3 minutes long for AI analysis. Product adaptation still uses hand-written sample data.
        </p>
      </aside>
      <div className="entry-grid">
        <Link className="entry" to="/references">
          <span className="eyebrow">Start with a video</span>
          <h2>Reference library</h2>
          <p>Explore transcript and scene breakdowns. No product needed.</p>
        </Link>
        <Link className="entry" to="/products">
          <span className="eyebrow">Start with a product</span>
          <h2>Product adaptation</h2>
          <p>Save product facts, then create a sample brief from a reference.</p>
        </Link>
      </div>
      <p>
        <Link to="/briefs">View saved briefs</Link> · <Link to="/ping">Workflow connection demo</Link>
      </p>
    </main>
  );
}
