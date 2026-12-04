# Video to Affiliate Brief

## What it is

An internal web app that turns a video you like into a filming brief for one of Beauty Co.'s products. An affiliate (an outside creator paid to make videos for the brand) can then film their own version from that brief.

## Why it exists

The marketing team often finds a social video that works well and wants creators to make something similar for a Beauty Co. product. Doing that by hand means watching the video, writing down what is said and shown, and rewriting it all for the new product. It is slow, and briefs come out inconsistent.

This app does the first draft for you. It keeps what made the original video work (the hook, the pacing, the before-and-after shot) and swaps in the product's real facts and the brand's rules.

## Who uses it and what it produces

- **Marketing team members** upload reference videos, keep product profiles up to date, and create, edit, and approve briefs.
- **Affiliates** receive the finished brief and film from it.

The app produces two things:

- **A video breakdown:** a transcript and a scene-by-scene description of the reference video. It names the type of hook (the opening that grabs attention), the format (for example, a tutorial or a before-and-after), and why the video likely works. This is an interpretation, not measured performance.
- **A filming brief:** an overview, a pre-filming setup, a scene-by-scene table of actions and suggested talking points, and a filming guide. Creators say the lines in their own words; it is not a word-for-word script.

The first product is the Instant Lift Eye Gel, but any product can be added.

## How it works

1. **Sign in.** Access is by invitation only, with Google sign-in.
2. **Add a reference video.** Upload a video file (MP4, MOV, or WebM, up to 3 minutes and 500 MB).
3. **AI analysis.** Google's Gemini AI model watches the video and writes the breakdown. This runs in the background, so you can leave the page and come back.
4. **Pick a product.** Choose a saved product profile. Each profile holds the product's facts, approved claims, things creators must say or avoid, and approved brief angles (the main selling idea, such as "needle-free alternative").
5. **Generate the brief.** The AI adapts the reference to the product, picks the best-fitting angle, and explains why. You can add an ad code, creator type, offer wording (such as "67% off"), and whether to suggest on-screen text.
6. **Review and edit.** The app flags possible problems, such as long lines or banned phrases. You can edit any part. Every save is kept as a new version, and AI regeneration never overwrites your edits.
7. **Copy into a Google Doc.** One button copies the whole brief, formatted, ready to paste into a Google Doc and send to creators.

### Brand rules for eye gel briefs

These rules were approved for the Instant Lift Eye Gel. The app shows a warning when a brief seems to break the product's must-say or must-avoid lines, but a person still checks every brief.

- Suggested talking points, never a script.
- Under-eye bags come from natural aging, never from being tired.
- Describe how skin looks, not what it physically does.
- Correct product facts: name, amount, 5 minutes expressionless while it dries, and a link to Beauty Co.'s site.
- Audience: women 45 to 65, with the creator's age said in the first 3 seconds.
- Expressionless face in every shot of the face.
- Approved claims only.
- The chosen angle fits the reference, and the brief says why.

Rules on sales language and the age callout are under review; see [Decided on 2026-10-20](#decided-on-2026-10-20).

### Status

As of the last update (2026-10-20): uploading, AI analysis, AI brief writing, editing, and copying to Google Docs all work. Not built yet: creating the Google Doc automatically (it needs access to Beauty Co.'s Google Workspace), and running the full rule checks automatically on every generated brief.

---

## For developers

This section holds the stack, setup, commands, architecture, and the project's decision history. [AGENTS.md](AGENTS.md) covers how to verify and commit changes and the rules for domain code.

**Stack:** TypeScript 7, Zod, Effect, React Router 8 (through Nitro), Neon Postgres with Drizzle, Gemini, Vercel Workflows, Vercel Blob, and Clerk for sign-in, deployed on Vercel. Vercel Sandbox is planned but not installed. Keep products as data; never hard-code one. Keep sample data clearly labeled.

Quick start:

```sh
pnpm install --frozen-lockfile
bws run -- pnpm db:migrate     # secrets come from Bitwarden Secrets Manager (BWS)
bws run -- pnpm dev            # http://localhost:5173
```

See [Development commands](#development-commands) for the full list and [Git hooks and verification](#git-hooks-and-verification) for the checks.

**Owner's goal:** turn a reference video's words and visuals into a product-specific brief that an affiliate can actually film.

### 2. Historical context and reasons for creating this

#### The original request

Kai Morgan asked for the tool in Slack. This handoff was first written without those messages, so it missed the eye gel and the request to explain why a video works. They were added on 2026-10-15.

The request asks for three things:

- **Duplicate a video for a product.** Keep the reference's words and visuals, swap in the eye gel or any other product, and produce a brief or script.
- **Hand the brief to affiliates,** who film the new video.
- **Explain the reference:** why it works, what kind of hook it uses, and what format it is in.

#### The original business problem

The owner wants to take a video they like, have AI understand its words and visuals, and recreate its approach for a particular product. The intended output is a brief or script that the owner can send to affiliates who will film the adapted video.

The original request described this as being able to take essentially any video, have AI read it, and “dupe it” into a brief for a specific product while keeping the reference's words and visual approach in mind.

The central need is fidelity to the reference: a generic marketing script would not satisfy the request. The application must connect the original dialogue and visual sequence to concrete instructions for the new product.

The expected business value is to:

- Reduce the manual work of transcribing videos and writing creator instructions.
- Preserve useful hooks, pacing, demonstrations, and shot sequences from references.
- Adapt a reference to different products without starting the analysis over.
- Give affiliates consistent, practical directions they can film independently.
- Build a reusable library of references, product profiles, and briefs.

These are intended benefits. No time savings, conversion improvements, or financial results have been measured.

#### How the idea developed

1. **Reference video to product-specific affiliate brief.** The initial proposal was to extract both speech and visuals, adapt them to a product, and export a creator brief.
2. **Side-by-side comparison became central.** The proposed editing experience compares the original words and shots with the adapted version, making the connection to the reference visible.
3. **The owner said the product was “undecided.”** The design therefore needs to work across products and brands. Reference analysis must be usable before a product is chosen. *Corrected on 2026-10-15:* the [original request](#the-original-request) names an eye gel as the first product, with any product as the wider scope. Multi-product support stands.
4. **Gemini was evaluated as an initial AI provider.** It was recommended because it accepts video and can reason about audio, visuals, and timestamps. The discussion did not establish it as the best model through testing. TwelveLabs and text/image models were discussed as possible future comparisons.
5. **An initial stack was suggested.** That suggestion used Next.js, Supabase, Trigger.dev, FFmpeg, Gemini, and Vercel. It was a proposal, not an existing codebase.
6. **The owner supplied a different preferred stack.** They asked for latest TypeScript, Zod, Effect, React Router, Neon, Gemini, Vercel Workflows, Vercel Sandbox, and Vercel Blob. This is the stack to use for the implementation.
7. **The original Slack request resurfaced on 2026-10-15,** after step 5 and before the owner's review. It added two requirements this handoff lacked: the first product is an eye gel, and the analysis must explain the reference's hook, format, and why it works. The [creative breakdown](#creative-breakdown) and the eye gel sample data came from it.

#### What “adapting the video” means here

Preserve and make explicit the reference's relevant creative structure:

- Opening hook and the role it plays.
- Order and approximate duration of scenes.
- Spoken dialogue and delivery notes.
- Framing, camera angle, setting, props, and actions.
- Product introduction and demonstration format.
- On-screen text, transitions, and editing rhythm. The brief keeps the transitions and rhythm and suggests on-screen text only when a brief opts in (see [Decided on 2026-10-20](#decided-on-2026-10-20)).
- Closing offer and call to action.

Explain the structure as well as preserving it: name the hook type, the video's format and production style, the role each scene plays, and the likely reasons it works. Affiliates film better when they know why a shot is there.

Adapt the product-specific material using the selected product's actual information. A demonstration or claim that belongs to the original product may need to change to fit the new one.

The sample data shows the intended transformation. A reference for under-eye patches becomes an Instant Lift Eye Gel brief. The reference's structure stays: an audience callout, the concealer problem, a quick demo and a same-light before-and-after. Its framing changes. The reference opens on "If your under-eyes look this tired at 7 a.m.", and the brief has the creator say their age instead and frames the bags as natural aging, as Kai's rules require. The patches' ten-minute wait becomes the gel's five-minute dry time, and the demo shows the gel's real directions: a grain-of-rice amount and an expressionless face while it dries.

The initial deliverable is a **filming brief with suggested lines**, not a word-for-word script (see [Decided on 2026-10-16](#decided-on-2026-10-16)). Automatically generating a finished replacement video is outside the initial scope.

### 3. Decision status

#### Confirmed by the owner

- The product should turn reference videos into product-specific affiliate scripts and briefs.
- Both words and visuals matter.
- The output is intended to be sent to affiliates.
- The analysis explains why the reference works, what kind of hook it uses, and what format it is in ([original request](#the-original-request), 3:30 PM).
- The first product is an eye gel; any product must work ([original request](#the-original-request), 11:01 AM). This replaces the earlier "product or brand is currently undecided".
- Use the latest versions of the specified TypeScript / Zod / Effect / React Router / Neon / Gemini / Vercel stack.
- Preserve the historical context and stack decisions in this handoff.

#### Decided on 2026-10-13

- **Repository:** `gitlab.com:beauty-co/video-to-affiliate`, default branch `main`. Steps 1 and 2 of [Implementation order](#11-implementation-order) are done: the repository holds a minimal scaffold with pinned dependencies (see [Selected versions](#selected-versions-verified-2026-10-13)). Step 3 deploys it to Vercel with a workflow that writes and reads a Neon record (see [Vercel verification](#vercel-verification-step-3)).
- **Authentication:** Clerk, because the owner already uses it. Keep workspace and membership records in Neon, keyed by Clerk user IDs, so the application enforces its own permissions instead of relying only on Clerk.
- **Database tooling:** Drizzle, with SQL migrations committed to the repository.
- **First milestone:** stop after steps 1–3 of [Implementation order](#11-implementation-order). That means pinned dependencies and a deployed React Router app on Vercel whose Workflow writes a Neon record and reads it back. Review with the owner before continuing. *Superseded on 2026-10-14:* steps 1–3 left too little to review, so the owner review moves to after step 5, when the app can be clicked through end to end with labeled sample data.
- **Secrets:** stored in Bitwarden Secrets Manager (BWS).
- **Schemas and services:** Zod defines every data schema. Effect handles everything else, including services, dependency injection, typed errors, configuration, retries, timeouts, and resource cleanup. Effect diagnostics come from [`@effect/tsgo`](https://github.com/Effect-TS/tsgo).

#### Decided on 2026-10-14

- **Pre-release features:** the owner accepted Nitro 3 beta and Workflow's `queue/v2beta` trigger, a Vercel preview feature, for production use.
- **Clerk comes after step 3.** Step 3 proved the deployment path without sign-in. Clerk was wired up next, on 2026-10-14 (see [Authentication](#authentication)).
- **No custom domain.** The app is an internal company tool and stays on its `*.vercel.app` addresses. A Clerk production instance requires a domain the owner controls, so Production and Preview both use the Clerk development instance. Accepted trade-offs: the sign-in form shows a "Development mode" badge, development instances have lower limits and Clerk does not support them for production use, and Google sign-in uses Clerk's shared development OAuth credentials. A company subdomain pointed at Vercel would remove these if they ever matter.
- **Invitation-only sign-up.** Only invited users can create an account. The Clerk instance runs in Restricted sign-up mode, a dashboard setting.
- **One shared company workspace.** Being invited means being a colleague, so every signed-in user joins the same workspace and sees the same reference library, products, and briefs. The schema supports several workspaces; the app uses only `default` for now (see [Workspaces and data model](#workspaces-and-data-model)).
- **Gemini model for testing:** Gemini 3.8 Flash (`gemini-3.8-flash`), the most capable model on the free tier. Gemini 4 Argon (`gemini-4-argon`, released 2026-10-13) is paid only; compare it with 3.8 Flash on representative videos once billing is set up. Short social clips suit Gemini's static video processing with a raised frame rate (`processing.fps`); Google recommends its agentic video mode for long videos rather than clips under about five minutes. Keep the model ID configurable.
- **Region:** the Neon project is in AWS `us-east-1` (Washington, D.C.), matching Vercel's `iad1` function region. Keep the two in the same region.
- **Neon branches:** production uses the Neon `main` branch. Each Vercel preview deployment gets its own branch, created by the Neon integration. Local development uses a long-lived `dev` branch. BWS holds only the `dev` URLs, and production's URLs live only in Vercel. Recommendation: once production holds real data, rebuild `dev` from a schema-only or anonymized branch instead of copying `main`.

#### Decided on 2026-10-15

- **Creative breakdown before the owner review.** The request to explain each reference's hook, format, and appeal changes the analysis contract and the prompt that step 7 builds. It is cheap to add now and costly after the Gemini integration, so it was added to the analysis (schema version 2) and the sample data before the click-through review (see [Creative breakdown](#creative-breakdown)).
- **Sample data matches the real use case.** The sample reference is a fictional under-eye patches video, and the sample product is the Instant Lift Eye Gel. Its facts were copied from Beauty Co.'s Shopify data and product page on 2026-10-15. The sample product stays a fixture labeled as sample data, so the click-through works without anyone typing in a product first. Its must-say and must-avoid lines are proposals, not brand-approved rules. The price is left out because it would go stale. *Updated on 2026-10-16:* the lines that carry Kai's decisions have his approval; the others are still proposals (see [Decided on 2026-10-16](#decided-on-2026-10-16)).
- **Performance numbers deferred.** Recording a reference's views, likes, or post date was considered and deferred. The request didn't ask for them, nothing would use them yet, and a count is unverified and changes over time. Revisit when step 7's prompt can use them (see [Still open](#still-open)).

#### Decided on 2026-10-16

Kai Morgan, who made the [original request](#the-original-request), answered the open questions about briefs in Slack. He already writes affiliate briefs with a Gemini Gem, and he shared its prompt, one brief he loved and one he rejected. The owner asked that Kai's answers be treated as final.

- **Who decides.** Kai approves claims and must-say lines before a brief reaches affiliates. He hasn't yet reviewed the wording of the sample product's claims, including those copied from the product page. Until he does, check 8 below counts a claim as approved when it is recorded on the product version with its source.
- **Eye gel only for now.** Every rule below is recorded for the Instant Lift Eye Gel. Rules for all products wait until a second product arrives.
- **Product facts:**
  - The name is "Instant Lift Eye Gel", as in Shopify and on the tube. His prompt said "Instant Eye Lift Gel"; he is correcting it.
  - The amount is a tiny, grain-of-rice amount per eye, as Beauty Co.'s own How to Use image says. His prompt said pea-sized; he is correcting that too. A pea is several times more gel, and too much product causes the white residue the rule is meant to prevent.
  - Creators stay expressionless for the full 5 minutes while the gel dries.
  - The call to action sends viewers to Beauty Co.'s site, not Target or TikTok Shop.
  - The 60-day money-back guarantee may be mentioned. Sales, discounts, promo codes, limited-time offers and stock urgency may not.
  - Briefs may cover the 11 lines between the brows and hooded lids. The product page doesn't mention either; Kai approved covering them. The sample product's wording for these two claims is a draft in appearance-only language that he hasn't reviewed, and their recorded source says so.
- **Audience:** women 45 to 65. The creator says their age in the first 3 seconds.
- **One brief for every creator.** Each creator gives it their own spin, so the app makes one brief per reference and product, and no angle rotation across affiliates is needed.
- **Suggested dialogue, never a script.** A brief gives directions, with at most one short example line per point, and some points have no line at all. Kai rejected a brief because it read as a script: about three 15–25-word quoted lines per beat, which read straight through as a monologue. *Changed on 2026-10-20:* his new template puts several short spoken lines in one point, so briefs in layout version 3 may too (see [Decided on 2026-10-20](#decided-on-2026-10-20)).
- **No on-screen text suggestions.** Briefs don't propose text overlays. The analysis still records the reference's on-screen text. *Changed on 2026-10-20:* the app no longer shows it either (see [Decided on 2026-10-19](#decided-on-2026-10-19)). *Changed again on 2026-10-20:* a brief may opt in to on-screen text; it is off by default (see [Decided on 2026-10-20](#decided-on-2026-10-20)).
- **The AI picks the angle.** It chooses the angle that best matches the reference video and says why. Kai's angles are: needle-free or med-spa; concealer and canvas prep; only hydrates ("if your eye cream only hydrates"); and physical contrast or aging milestone.
- **Brief layout.** Kai's briefs have four parts: an overview (product, concept, angle, format, audience, tone, hook), pre-filming setup (lighting, one eye treated 5 minutes before filming for a side-by-side, props and framing), a table of beats (timing, visual action and framing, talking points), and numbered non-negotiables. Each non-negotiable says why it matters, for example "the countdown spikes retention right before the payoff". *Superseded on 2026-10-20* by his "Fifth Round" template (see [Decided on 2026-10-20](#decided-on-2026-10-20)).
- **Delivery as a Google Doc link.** This replaces the share page and PDF that the plan proposed for step 9. It needs access to Beauty Co.'s Google Workspace (see [Pending access](#pending-access)).
- **Nine checks for every eye gel brief.** Kai approved these. Step 8 runs them on generated eye gel briefs before anyone sees them, and the sample brief passes them. Checks 5 and 6 name the gel's own facts and audience; which checks apply to other products is decided when one arrives:
  1. Suggested dialogue, not a script, as described above.
  2. Aging, never sleep: under-eye bags and lines come from natural aging and lost elasticity, never from tiredness. No "tired", "never slept", "look rested", "look awake" or "morning eyes".
  3. Language about how skin looks, never what it physically does: no "physically", "structural", "eliminate", "fix" or "repair".
  4. No sales: no "sale", "limited-time", "free shipping", "sells out" or "in stock". The guarantee is fine. *Changed on 2026-10-20:* Kai wants the offer, such as a discount, typed per brief; the brief then uses that wording (see [Decided on 2026-10-20](#decided-on-2026-10-20)).
  5. Correct product facts: the name, the grain-of-rice amount, 5 minutes expressionless, and the link to Beauty Co.'s site.
  6. Women 45 to 65, with an age callout in the first 3 seconds.
  7. Expressionless throughout, with no smiling, squinting or raised brows in any shot of the face. Kai's favorite brief asks the same and explains why: smiling or squinting alters the skin and ruins the contrast.
  8. Approved claims only. "Doesn't crack" and "stays flexible all day", from the rejected brief, aren't approved.
  9. The angle matches the reference, and the brief says why.
- **Why these rules exist.** Kai's Gem kept making two mistakes. It framed under-eye bags as lack of sleep, and it chose the concealer angle even when another angle fit better. His prompt's rules came from correcting them, and his rejected brief shows nearly every failure the checks catch. A close adaptation keeps the reference's structure (beats, pacing, the proof shot) and replaces its framing with the brand's.
- **His time today.** He made about three briefs in 30 minutes with the Gem. The app has to beat that on fewer fixes, not on speed: Kai's main hand work is checking that the dialogue makes sense and the product facts are right.
- **His two example briefs** are in the Slack conversation, not in this repository. Both predate his corrections: they say pea-sized, "Instant Eye Lift Gel" and TikTok Shop. Kai is making a corrected copy of the one he loved, to serve as the example a generated brief should match. *Updated on 2026-10-19:* the Google Doc he shared that day as his layout template still says pea-sized, "Instant Eye Lift Gel", TikTok Shop and "get it while in stock" (see [Decided on 2026-10-19](#decided-on-2026-10-19)).

The owner made two decisions for step 6 the same day:

- **Videos arrive as uploaded files only.** A reference's source link stays a recorded link that the app never fetches. Supporting TikTok or Instagram links would mean choosing platforms and a download method, and platforms generally don't offer an official way to download other people's videos.
- **A labeled sample analysis stands in until Gemini.** Until step 7 connects Gemini, an analysis job on an uploaded video finishes by attaching a hand-written sample analysis, labeled as sample data. This lets the whole flow be clicked through, from upload to job to analysis to brief. It relaxes the step 5 rule that sample analyses never attach to the user's own references. Step 7 removed it on 2026-10-16 (see [Video analysis](#video-analysis-step-7)).

#### Decided on 2026-10-19

Kai clicked through the deployed app with the owner in a huddle and gave feedback on briefs. Afterwards he shared his layout template as a Google Doc ("Beauty Co. Eye Gel Creator Brief", the "Split-Face Reveal" brief). What Kai asked for:

- **Edit and save.** He wants to change a generated brief himself and have the change saved.
- **His layout.** Briefs look like his template: (1) campaign overview and key requirements, (2) pre-filming setup, (3) a scene-by-scene table with the columns *Beat / Timeline*, *Visual Action & Camera Framing* and *Guided Talking Points (Use Your Own Voice)*, (4) numbered non-negotiables, each with why it matters, and (5) a creator filming guide for the 4:5 feed safe zone and subtitles, with a reference image. *Superseded on 2026-10-20* by his "Fifth Round" template (see [Decided on 2026-10-20](#decided-on-2026-10-20)). Section 5 is the same in every brief; he copies it into each one. He sends briefs straight to creators without editing them, so the guide tells creators where to frame themselves and how their captions should look.
- **Less per scene.** Drop the per-scene props, editing notes and staging suggestions, supporting claims and on-screen text. Creators watch the reference video themselves, so the brief doesn't need to repeat it.
- **Keep the original.** He liked seeing the original reference scene beside each adapted scene.
- **Fuller talking points.** Key points with a little more context for the creator to read, each with a suggested line, and more suggested lines that match what the reference's creator said.
- **Delivery.** At minimum, a format he can copy and paste into a Google Doc. Generating the Doc itself would be nice to have, not required.

The owner decided two things the same day:

- **Product facts follow the 2026-10-19 template.** Where Kai's template differs from his corrections of 2026-10-16 (pea-sized versus a grain-of-rice amount, "Instant Eye Lift Gel" versus "Instant Lift Eye Gel", a TikTok Shop link versus Beauty Co.'s site, and "get it while in stock" versus no stock urgency), the template wins. Kai hasn't confirmed this reversal of his own corrections. Beauty Co.'s How to Use image still says a grain-of-rice amount, and its white-cast image says too much product causes residue. The code holds no product fact: generated briefs take every fact from the product version, so applying the template means editing the product in the app. The sample product and the hand-written sample brief keep the 2026-10-16 facts, because the sample fixtures' content stays fixed (see `AGENTS.md`).
- **All of it at once.** Layout, editing, copying and Gemini generation were built in parallel in one change, rather than the layout first.

On 2026-10-20 the owner accepted the agent's recommendations for the gaps left after that change: add **Generate again with AI** as a new version of the same brief, embed the copied filming-guide image instead of linking it, refuse to copy old-layout briefs, make the must-say and must-avoid flags match words rather than whole sentences, limit the chosen angle to the product's own, and run independent database tests concurrently. [Briefs in Kai's layout](#briefs-in-kais-layout-step-8) describes each.

Also on 2026-10-20, the owner decided to hide each reference scene's on-screen text from the app: the analysis page and the brief editor's **Original reference** column no longer show it. The analysis still extracts and stores it, so the decision can be reversed without analyzing videos again.

Generating the Google Doc itself still waits for access to Beauty Co.'s Google Workspace (see [Pending access](#pending-access)).

#### Decided on 2026-10-20

Kai shared a new template as a Google Doc, the "Fifth Round" price-guess brief, and asked whether generated briefs could look like it. Asked about its differences, he decided:

- **The file name code is typed in.** The code in the Deliverables line, such as `EG-051` and `Retainer` in `EG-051_Retainer_CreatorName_v1`, comes from the brief's row in his EYE CREATIVE PIPELINE Google Sheet. The app can't read the sheet, so the user types both parts.
- **On-screen text only when a brief asks for it.** He wants text overlays, such as the template's guess pop-ups ("$25?"), for this brief but not in general.
- **Rules move into the beats.** The separate non-negotiables section goes; each beat carries its own "don't" rules.
- **The offer is typed per brief,** such as "67% off". The template also says "free shipping" and gives no age callout in its first 3 seconds; he hasn't said whether checks 4 and 6 of [Decided on 2026-10-16](#decided-on-2026-10-16) still hold otherwise.
- **The filming guide is section 3,** not 5.

The agent derived the rest of the layout from the template, without Kai reviewing each point: the title line `<product> — '<concept>' <video type>`, an `EXAMPLE LINK:` line with the reference's link, the overview reduced to product, concept, angle, pre-filming setup and deliverables, the section 2 heading `Script Option: <concept> (<summary>)` with a sentence saying the lines are suggestions, the column title *Guided Talking Points (Deliver in Natural Voice)*, hook options listed inside Beat 1, and no separate call-to-action heading. [Briefs in Kai's layout](#briefs-in-kais-layout-step-8) describes how the app implements it.

#### Pending access

As of 2026-10-16:

- **Available:**
  - Neon, installed through the Vercel Marketplace with the environment variable prefix `DATABASE`. Its variables are sensitive and scoped to Production and Preview.
  - The `dev` branch's `DATABASE_URL` and `DATABASE_URL_UNPOOLED`, in the machine's default BWS project.
  - The Clerk development instance's `CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`, in the same BWS project and in Vercel for Production and Preview (see [Decided on 2026-10-14](#decided-on-2026-10-14)).
  - The same instance's JWT public key as `CLERK_JWT_KEY`, in Vercel for Production and Preview. After the production redeploy, a signed-out request to `/` redirected to `/sign-in` rather than returning the generic 500 that a malformed key causes, and the owner signed out and back in. Local development doesn't need it (see [Authentication](#authentication)).
  - The Vercel project `video-to-affiliate`, linked to the GitLab repository, with system environment variables enabled, function region `iad1`, and Workflows available.
  - A Gemini API key as `GEMINI_API_KEY`, in BWS and in Vercel for Production and Preview. It is on the free tier for now. Google may use free-tier inputs to improve its products; the owner accepted those terms on 2026-10-14. Gemini 4 Argon (`gemini-4-argon`) needs a paid key.
  - A Vercel Blob store, `video-to-affiliate-blob`, created by the owner on 2026-10-16. It is in region `iad1` with private access, uses the default `BLOB` variable prefix, and has no read-write token variable. On 2026-10-16, Vercel's environment variable listing showed `BLOB_STORE_ID` and `BLOB_WEBHOOK_PUBLIC_KEY` for Production and Preview, and no Blob variable for Development. Vercel's Blob documentation ("Connecting a store to your projects", "OIDC access by default") says connected projects authenticate with short-lived OIDC tokens, which the SDK reads itself. It also says `BLOB_WEBHOOK_PUBLIC_KEY` is a public value, not a secret. Local development has no Blob access, so `pnpm dev` shows that uploads aren't configured (see [Uploads and analysis jobs](#uploads-and-analysis-jobs-step-6)).
- **Later milestones:** billing on the Gemini key, Vercel Sandbox access, and, for step 9, access to Beauty Co.'s Google Workspace so the app can create Google Docs (see [Decided on 2026-10-16](#decided-on-2026-10-16)).

Until the remaining access arrives, scaffolding, schemas, and fixture-based work can go ahead. Update this section as access becomes available.

#### Recommended implementation defaults from the discussion

These are sensible starting points, not separate explicit owner commitments:

- Begin with file uploads and short social-style videos.
- Save video analyses independently of product adaptations.
- Provide reusable product profiles and a reference library.
- Use a side-by-side scene and brief editor.
- Produce a shareable brief and PDF export. *Superseded on 2026-10-16:* briefs are delivered as Google Doc links.
- Keep analysis and writing behind replaceable provider interfaces.
- Use clearly labeled sample products for development.
- Offer a close-reference adaptation first; add alternative hooks or broader creative variations after the core flow works.

#### Still open

- Product name, branding, and visual identity of the application.
- Real reference videos to test with, ideally eye-care videos chosen by the requester, and the products after the eye gel.
- Expected upload volume, maximum video duration, and operating budget. Step 7 analyzes videos up to 3 minutes long. That limit is an implementation default, not an owner decision: Google recommends static processing for clips under about 5 minutes, and a free-tier analysis has to fit the output cap. Raising it needs a new measurement of output tokens (see [Video analysis](#video-analysis-step-7)).
- **The Gemini free tier's daily quota.** On 2026-10-16 it ran out after about 15 test analyses. Real use needs billing on the key, or few enough analyses a day; a job that hits it fails with a retryable `ANALYZER_QUOTA` error.
- **Whether to record a reference's performance** (views, likes, post date), so "why it's successful" rests on numbers rather than on the requester's choice of video. See [Decided on 2026-10-15](#decided-on-2026-10-15).

Make ordinary implementation decisions using this document. Ask for missing access or a consequential business decision when needed.

### 4. Agreed technology stack

| Technology | Intended responsibility | Implementation direction |
| --- | --- | --- |
| TypeScript | Application language and shared types | Use strict checking across the UI, server code, and workflows. |
| Zod | Runtime validation and shared data contracts | Validate form submissions, server inputs, product profiles, source analyses, and generated briefs. Infer TypeScript types from schemas. |
| Effect | Application services and execution within a request or step | Use typed errors, dependency injection, timeouts, resource cleanup, and bounded concurrency where they improve reliability. |
| React Router | Full-stack web framework | Use Framework Mode with Vite, loaders, actions, server rendering, and route error handling. Deploy with the appropriate Vercel integration. |
| Neon | Managed PostgreSQL | Store application records, products, source analyses, brief versions, permissions, and processing-job metadata. |
| Gemini | Initial AI provider | Analyze video and generate product-specific briefs with suggested lines and filming instructions. Use a current production model with the required video capabilities. |
| Vercel Workflows | Durable orchestration | Coordinate processing stages, persist progress, wait for remote operations, retry eligible failures, and resume interrupted jobs. |
| Vercel Sandbox | Media-processing compute | Run FFmpeg/FFprobe and other required media tools in an isolated environment when the job needs them. |
| Vercel Blob | Durable file storage | Store original videos, product images, derived screenshots/clips, and exported documents. Use private storage for workspace assets. |
| Vercel | Application deployment | Host the React Router application and its server endpoints alongside the selected Vercel services. |

#### What “latest” means for implementation

- Resolve the current stable package releases from official documentation and package registries at implementation time.
- Check peer dependencies, supported Node.js runtimes, and framework/plugin compatibility together.
- Pin the selected versions and commit the lockfile so deployments are reproducible.
- Use stable APIs by default. Identify any integration that actually requires a preview feature.
- For Neon, choose a currently supported production Postgres version; the managed service and its client SDK are separate version choices.
- For Gemini, configure an explicit supported model ID. Record the model and prompt/schema versions on each analysis or generated brief.
- Do not treat version numbers mentioned earlier in conversation as a tested compatibility matrix. No integrated build has validated them.
- Verify a minimal deployed React Router → Workflow → Neon operation before investing heavily in the full pipeline.

#### Selected versions (verified 2026-10-13)

Step 2 of [Implementation order](#11-implementation-order) resolved and pinned these exact versions in `package.json` and `pnpm-lock.yaml`; Oxlint and, on 2026-10-14, Biome were added afterwards. They install together on Node 24 with pnpm 12.11.2 without peer-dependency conflicts. The framework, workflow, Effect, and Zod packages are also exercised by type-checking, tests, builds, and a local workflow run. Step 3 put the database packages to use: migrations, the workflow, and `pnpm test:db` all run against a real Neon branch. Clerk protects every route since 2026-10-14.

| Area | Packages |
| --- | --- |
| Runtime | Node.js `24.x` on Vercel (`engines.node`) |
| Web framework | `react-router`, `@react-router/node`, `@react-router/dev` 8.4.0; `react`, `react-dom` 19.3.0; `isbot` 5.2.2; `vite` 8.3.4 |
| Workflows | `workflow` 5.2.1; `nitro` 3.0.260903-beta |
| Language | `typescript` 7.0.2; `@effect/tsgo` 0.52.0 |
| Schemas and services | `zod` 4.6.7; `effect` 4.0.4 |
| Database | `drizzle-orm` 0.45.4; `drizzle-kit` 0.31.11; `pg` 8.23.1; `@vercel/functions` 3.10.1 |
| Authentication | `@clerk/react-router` 3.6.33 |
| Media storage | `@vercel/blob` 2.8.1 |
| Tests | `vitest` 5.0.4 |
| Lint and format | `oxlint` 1.88.0; `@biomejs/biome` 2.5.15 |

These choices differ from what the stack list alone would suggest:

- **React Router 8 runs through Nitro, not `@vercel/react-router`.** The Workflow SDK supports React Router only through Nitro v3, so Nitro is required either way, and Nitro produces the Vercel Build Output itself. Nitro v3 has no stable release yet (`3.0.260903-beta`), which departs from the stable-by-default rule above. The owner accepted it on 2026-10-14. With Nitro in place, Vercel's React Router preset isn't needed, which also frees the project from React Router 7: the preset supports only React Router 7 ([vercel/vercel#16730](https://github.com/vercel/vercel/issues/16730)), and React Router 7 does not accept TypeScript 7. `vercel.json` sets `"framework": null` so Vercel uses Nitro's output.
- **Nitro output bridge.** `vite.config.ts` keeps Nitro's preset output paths and copies only React Router's client manifest to where React Router expects it, following [vercel/workflow#2930](https://github.com/vercel/workflow/pull/2930). Remove this bridge when that fix ships in the Workflow SDK guide.
- **TypeScript 7 with Effect's compiler.** The `prepare` script patches the project-local TypeScript with `@effect/tsgo`, so one `tsc --noEmit` pass checks both types and Effect diagnostics. `pnpm typecheck` runs React Router type generation and then that pass. Effect errors and warnings both fail it, and a floating (never-run) Effect is an error everywhere in the project. `.vscode/settings.json` points the editor at the same compiler through VS Code's experimental `js/ts.experimental.useTsgo` setting.
- **Strictest TypeScript settings.** `tsconfig.json` applies every option from `@tsconfig/strictest` 2.0.8 that TypeScript 7 supports, plus `erasableSyntaxOnly`, `noUncheckedSideEffectImports`, and `checkJs`. `skipLibCheck` stays `true`, as in `@tsconfig/strictest`; turning it off produces 74 errors, all in third-party declaration files from Workflow, Nitro, and their dependencies. `isolatedDeclarations` is off because it requires declaration output and conflicts with `checkJs`. Don't use `any`, non-null assertions, or `@ts-ignore` to satisfy the compiler.
- **Oxlint for linting, without type information.** `.oxlintrc.json` enables only Oxlint's `correctness` category, as errors, for its built-in ESLint rules and the TypeScript, Unicorn, Oxc, React, and import plugins. React's rules-of-hooks rule belongs to a category that is off, so it is enabled by name. The `suspicious` category stays off because it rejected correct code, such as a React state updater whose parameter shadows the state variable, or `import "dotenv/config"`. Files under `tests/` also get eight Vitest rules that catch real mistakes, such as focused or skipped tests and tests without assertions; the override's repeated plugin list is what keeps Vitest to those eight. `require-yield` stays on, so an `Effect.gen` body with no `yield*` fails; use `Effect.succeed` or `Effect.sync` instead. Files under `app/domain/` may not import `react-router`, `@react-router/*`, `@clerk/*`, or `@vercel/blob/client`, and the only relative imports that leave `app/domain/` may go into `app/db/` (`no-restricted-imports`). That way workflow code can use the domain without loading the web framework; code that needs it belongs in `app/http/`. The rule also rejects any relative path with a later `..` segment, such as `./../http/...` or `../db/../http/...`. It assumes every domain file sits directly in `app/domain/`; adjust the patterns if the folder ever gets subfolders. `pnpm lint` treats warnings as failures. Type-aware linting (`oxlint-tsgolint`) is not set up. Effect diagnostics stay in `pnpm typecheck`, so the `prepare` script keeps `--no-oxlint` and does not patch Oxlint with `@effect/tsgo`'s experimental integration.
- **Biome for formatting only.** `biome.json` turns off Biome's linter and assists (including import sorting), so Oxlint stays the only linter. It formats TypeScript, JSON, and CSS with two-space indents, 120-column lines, double quotes, semicolons, and trailing commas. Biome skips `drizzle/`, because drizzle-kit writes those files and the migration drift check compares them byte for byte, and it also skips the lockfile, Markdown, and generated directories. Biome was chosen over Prettier for speed, since every commit runs it, and because it is a single binary with no plugins. The whole codebase was reformatted once, on 2026-10-14.
- **Clerk is bundled into the development server's SSR build.** `vite.config.ts` sets `ssr.noExternal: ["@clerk/react-router"]`. Without it, `pnpm dev` loads Clerk through Node, which resolves React Router's production build while the app uses the development build. Clerk then cannot see the app's router, and the sign-in page fails with a `useNavigate()` error. `tests/clerk-ssr.test.ts` renders the sign-in route through the real Vite configuration to catch a regression. Production builds bundle a single React Router either way.
- **Tests use plain Vitest.** Effect programs run through `Effect.runPromise` inside ordinary Vitest tests. `@effect/vitest` is not used, because it relies on APIs Effect marks unstable, and Effect's warnings for those fail `pnpm typecheck`.
- **Drizzle stays on the 0.45 stable line.** Drizzle 1.0 is still a release candidate, and Effect 4 has no working Drizzle integration (`@effect/sql-drizzle` was removed in v4). Wrap Drizzle in an application-owned Effect service with typed errors. Neon's recommended Vercel setup uses `pg` with `drizzle-orm/node-postgres` and `attachDatabasePool` over the pooled connection string. Migrations use the direct (unpooled) connection string. Create the Neon project on Postgres 18, Neon's default for new projects since June 2026.
- **pnpm build scripts and release age.** `pnpm-workspace.yaml` allows only `esbuild` build scripts. It also exempts the recently published versions in this lockfile from a minimum release age. That age policy is set in the development machine's pnpm configuration, not in this repository, so the exemptions only matter where that policy applies; Vercel and fresh machines don't enforce it. Remove exemptions once those versions are older than the policy's window.
- **Blob stays on `@vercel/blob` 2.8.1 for now.** Step 6 added it on 2026-10-16. The newer 2.8.2, published 2026-10-14, was still inside the machine's seven-day release-age window, and its changelog lists one fix: `head`, `copy`, `rename`, `del` and `list` on pathnames that contain `.` or `..` segments. The app's upload pathnames never contain those segments, so no exemption was added. Upgrade once 2.8.2 is outside the window.

- **Gemini uses no SDK.** Step 7 calls Gemini's REST API with `fetch` instead of installing `@google/genai`. On 2026-10-16, the SDK's `files.upload` in 2.28.0 accepted only a file path or an in-memory `Blob`, per its type definitions, so a 500 MB upload would have to be buffered or written to disk first. The REST resumable upload takes the video in chunks straight from Blob's stream (see [Video analysis](#video-analysis-step-7)).
- **Sandbox** belongs to a later milestone, so it is not installed yet. Its version was current on 2026-10-13; recheck it before installing: `@vercel/sandbox` 3.8.0.

#### Development commands

| Command | Purpose |
| --- | --- |
| `pnpm install --frozen-lockfile` | Install the pinned dependencies, patch the local TypeScript compiler, and point Git at the tracked hooks in `.githooks/` (see [Git hooks and verification](#git-hooks-and-verification)). |
| `pnpm dev` | Run the development server on port 5173, which it requires. Workflows use the local world and store runs in `.workflow-data/`. It needs the Clerk keys from BWS, and it turns off Clerk's keyless mode (see [Authentication](#authentication)). |
| `pnpm typecheck` | Generate route types and run one strict TypeScript pass that includes Effect diagnostics. |
| `pnpm lint` | Run Oxlint; any warning or error fails. |
| `pnpm format` and `pnpm format:check` | Format the code with Biome, or only check it; the check fails on any unformatted file. |
| `pnpm test` | Run the Vitest suite. |
| `pnpm verify` | Run the hooks' snapshot checks, including the Vercel build and the local database tests, on a snapshot of the working tree. It skips the staged-whitespace check and the commit-message rules, which only make sense at commit time. `pnpm verify <commit>` checks a commit; `pnpm verify --merged-with origin/main` checks the result of merging the current branch into `main`, adding the Neon database tests when that merge changes database code. `--database` forces the Neon database tests in any mode. |
| `pnpm build` and `pnpm start` | Build and serve the Node output from `.output/`. |
| `NITRO_PRESET=vercel pnpm build` | Produce the Vercel Build Output in `.vercel/output/`. |
| `pnpm db:generate` | Generate a SQL migration in `drizzle/` from `app/db/schema.ts`. It needs no database connection. Commit the generated files. |
| `pnpm db:migrate` | Apply pending migrations to the database in `DATABASE_URL_UNPOOLED`. |
| `pnpm test:db:local` | Run the database tests in `tests/db/` against a throwaway local PostgreSQL 18 server in Docker: it starts the server, runs `pnpm db:migrate` and `pnpm test:db`, and removes the server. It needs Docker but no secrets, and takes about 3 seconds. Extra arguments go to Vitest, for example `pnpm test:db:local -t "claims"`. See [Git hooks and verification](#git-hooks-and-verification). |
| `pnpm test:db` | Run the database tests in `tests/db/` against `DATABASE_URL`. Run `pnpm db:migrate` first. `pnpm test` excludes these tests and needs no database. |
| `pnpm smoke:gemini <video>` | Analyze a local video file with the real Gemini API through the same adapter, parser and checks as the workflow, then delete the Gemini file. It prints the file's state, one summary line (scene count, roles, hook type, duration, elapsed time, token usage and status) and the cleanup result, never the analysis itself. It needs `GEMINI_API_KEY`, so run it with `bws run`. Each run uses the key's daily quota; no hook or `pnpm verify` runs it. |
| `pnpm smoke:brief` | Generate a brief for the sample analysis and the sample product with the real Gemini API, through the same adapter, parser and checks as the `generate_brief` workflow. It prints only a summary (beat count, review flags, token usage, status and elapsed time), never the brief. Run it with `bws run` for `GEMINI_API_KEY`; each run uses the daily quota. |
| `pnpm repos [names]` | Shallow-clone the upstream repositories of key libraries into the gitignored `repos/` directory, at the tags matching `package.json`, as read-only reference for coding agents. Rerun after changing those versions. `AGENTS.md` explains when to use it. |

Commands that need the database or Clerk get the `dev` branch's URLs and the Clerk development keys from BWS:

```sh
bws run -- pnpm db:migrate
bws run -- pnpm dev
```

Never point `pnpm test:db` at production: it writes a row and then deletes it.

The `/ping` page, linked from the home page, starts a sample `ping` workflow and shows its status. The workflow has two steps:

1. The first step saves a `ping_records` row keyed by the workflow run ID. A retried step finds the existing row instead of inserting a second one.
2. The second step reads the row back.

Once the run completes, the page also reads the row directly in its loader. That way, both the workflow functions and the request function prove that they can reach Neon.

Invalid input and missing database configuration fail the workflow permanently (Workflow's `FatalError`). Workflow retries database query errors, and it also retries the read-back step when the row is not there yet. The root route has an error page that never shows error details. `ping_records` exists only to prove the deployment path. Step 4 kept it so migrations stay backward compatible; remove the table, the workflow, and the `/ping` demo in a later deployment.

#### Git hooks and verification

The project has no CI, by the owner's choice. Instead, the Git hooks in `.githooks/` run the checks CI would run, at commit and push time, so the agent that made a change fixes what fails while it still has the context. `pnpm install` points Git at the hooks by setting `core.hooksPath` in the `prepare` script. Every worktree of a clone shares that setting, so new worktrees run the hooks too. Until `pnpm install --frozen-lockfile` has run in a worktree, its hooks fail rather than being skipped. Don't bypass them with `--no-verify`.

| Hook | What it checks |
| --- | --- |
| `pre-commit`, `pre-merge-commit` | Whitespace errors and conflict markers in the staged changes (`git diff --cached --check`), then formatting, lint, typecheck, tests, and migration drift on exactly the staged content. For a merge, that content is the merge result. |
| `commit-msg` | The subject is capitalized, at most 90 characters (`Merge` subjects excepted), and has no trailing period, Conventional Commit prefix, `WIP`, `fixup!`, `squash!`, or `amend!`. A body follows a blank line. |
| `pre-push` | Refuses to push to or delete the default branch, then runs every check, including the Vercel build and the local database tests, on each pushed branch tip. |

- **Checks run on a snapshot.** `scripts/verify.ts` extracts the tree being checked into a temporary directory under `~/.cache/video-to-affiliate/verify/` (`$XDG_CACHE_HOME/video-to-affiliate/verify/` when that variable is set). It installs dependencies there from the local pnpm store with `pnpm install --frozen-lockfile --offline`, then runs the checks. The result reflects what is committed or pushed, not the working tree. A file that was created but never staged fails, and so does a lockfile that disagrees with `package.json`. The snapshot never touches the working tree or the index. It is deleted when the check finishes or is interrupted. A snapshot left behind by a killed process is removed by a later run once it is an hour old. The cache must be on the same filesystem as the pnpm store.
- **The checks:**
  - `format` (fix a failure with `pnpm format`), `lint`, `typecheck`, and `test`.
  - `migrations`: runs `pnpm db:generate` in the snapshot. It fails if that writes a file, which means `app/db/schema.ts` changed without a committed migration.
  - `build`, for `pre-push` and `pnpm verify` only: builds with `NITRO_PRESET=vercel`, as Vercel does.
  - `local-database`, for `pre-push` and `pnpm verify` only: runs `pnpm db:migrate` and `pnpm test:db` against a throwaway local PostgreSQL server, as described below. Reproduce it with `pnpm test:db:local`.

  The first five run concurrently, except that `test` starts only after `typecheck` finishes. Both rewrite `.react-router/types/`: `typecheck` runs React Router's type generation, and `tests/clerk-ssr.test.ts` starts a Vite development server, whose React Router plugin regenerates the same types. Run together, they deleted each other's files and failed intermittently. `test` still runs when `typecheck` fails, so every failure is still reported at once. A new check that writes the same files must run in sequence with them too. The build and `local-database` run together after them. A failed check prints its output, with paths pointing into the repository, and the command that reproduces it.
- **Timing, measured 2026-10-15:** about 8 seconds for `pre-commit`, and about 11 seconds per branch tip for `pre-push` and `pnpm verify`, of which `local-database` takes about 3 seconds alongside the build. The Neon `database` check, when it runs, adds about three minutes (169 seconds on 2026-10-15, with the test files running in parallel).
- **`pnpm verify`:**
  - With no argument, it checks the working tree, including untracked files that aren't ignored.
  - `pnpm verify <commit>` checks a commit or tree.
  - `pnpm verify --merged-with origin/main` checks the result of merging the checked-out commit (`HEAD`, not uncommitted changes) into `main`, without changing either branch. It fails on merge conflicts.
- **Database tests run in two places.** A local server runs them on every push, and Neon confirms them before merging.
- **Local database tests (`local-database` and `pnpm test:db:local`):**
  - Each run starts its own PostgreSQL container (`postgres:18.6`, the production major version) and removes it afterwards, including after a failure or an interruption. Concurrent runs from several worktrees or agents never share a server.
  - The container listens only on `127.0.0.1`, on a random port, with a random password. Its data directory is a `tmpfs`, and it runs with `fsync`, `synchronous_commit` and `full_page_writes` off. That is safe because the server exists for one run only.
  - The image is pulled on first use, before any container starts, so a slow download can still be interrupted.
  - A run that was killed outright can leave its container behind. The next run removes any container carrying the `video-to-affiliate.test-database` label that is more than an hour old. It never touches other containers.
  - The check needs Docker and fails when it can't reach it, because the hooks are the project's only gate. On Ubuntu, install `docker.io` from apt and add your user to the `docker` group. A session started before that group change keeps getting "permission denied" until you log in again; until then, run commands through `sg docker -c '...'`.
  - Both `DATABASE_URL` and `DATABASE_URL_UNPOOLED` point at the same direct connection. The local server has no connection pooler, so PgBouncer behavior is only covered on Neon.
  - Time limits: 10 minutes for a first-time image pull, 60 seconds each to start the container and for it to accept connections, and 2 minutes each for `pnpm db:migrate` and `pnpm test:db`.
- **Neon database tests run before merging, not in the hooks.** Hooks never receive secrets, and only Neon has the pooled (PgBouncer) connection string and the hosted Postgres build.
  - `pnpm verify --merged-with origin/main` adds a `database` check when the merge changes database code. That means anything under `app/db/`, `app/domain/`, `drizzle/`, or `tests/db/`, or any of `tests/domain-fixtures.ts`, `scripts/migrate.ts`, `scripts/database-url.ts`, `scripts/verify-database.ts`, `vitest.db.config.ts`, `drizzle.config.ts`, `package.json`, and `pnpm-lock.yaml`. `pnpm verify --database` forces the check in any mode.
  - The check needs `DATABASE_URL` and `DATABASE_URL_UNPOOLED` from BWS, so run it with BWS-injected secrets (see `AGENTS.md`). Without them it fails and explains how.
  - It refuses any endpoint other than the `dev` branch's (`ep-example-aaaa1111`) before connecting. It creates a throwaway database named `verify_<epoch ms>_<random>` on that branch and runs `pnpm db:migrate` and `pnpm test:db` against it, with a five-minute limit each. It drops the database afterwards, including after a failure or an interruption, and also drops any of its own databases that are more than an hour old. A run takes about three minutes (169 seconds on 2026-10-15; on 2026-10-20 the whole step took 183 seconds, down from 245 the day before, after independent tests in each file started running concurrently), most of it `pnpm test:db`. The test files run in parallel to stay under the five-minute limit. Keep new database tests cheap to set up, and split a file further when its run time grows; raise the limit only deliberately.
  - Every other check runs with secrets removed from its environment, and all output has the BWS database URLs, hosts, user names, and passwords redacted. The local check's loopback URL isn't added to that list, because redacting `127.0.0.1` and `postgres` would garble the build's output; only its random password is removed from its output.
  - `pre-push` prints a `NOTE` line as a reminder when a push changes database code. The note never blocks the push.
- **Direct pushes to `main`:** all changes go through merge requests. `ALLOW_PUSH_TO_MAIN=1 git push` overrides the refusal, including for deleting the branch. Use it only when the owner asks for a direct push.
- **Claude Code guard:** `.claude/settings.json` runs the project's `.claude/hooks/hook-bypass-guard.ts` before every Bash command Claude Code runs here. It needs no dependencies. It blocks common direct attempts to skip the hooks: `--no-verify` and its abbreviations, `git commit -n`, changes to `core.hooksPath`, and mentions of `ALLOW_PUSH_TO_MAIN`, including inside `bash -c` strings and `$(...)`. `tests/hook-bypass-guard.test.ts` records exactly which commands it blocks and allows.
  - It is a backstop, not a security boundary. Git aliases, other option abbreviations, `git-<command>` programs, commands built from variables, and scripts on disk can get past it.
  - It also over-blocks: a command that merely mentions a guarded flag, such as a commit message passed with `-m`, is refused. Write the message to a file and commit with `git commit -F <file>`.
  - The Git hooks remain the gate, and the rule never to bypass them applies whether or not the guard notices. A direct push to `main` that the owner asks for has to come from the owner's own terminal.
- **`optimisticRepeatInstall: false`** in `pnpm-workspace.yaml` makes every `pnpm install` run `prepare` again, which re-applies `core.hooksPath` and the TypeScript patch. An install with nothing to change still takes about 0.4 seconds.

#### Database and migrations

- **Connection strings:** the app connects through `DATABASE_URL`, Neon's pooled connection string. It uses `pg` and Drizzle and attaches the pool to Vercel's function lifecycle with `attachDatabasePool`. Migrations use `DATABASE_URL_UNPOOLED`, the direct connection, because they need a session.
- **Changing the schema:** edit `app/db/schema.ts`, run `pnpm db:generate`, and commit the files it writes to `drizzle/`.
- **Deployments migrate their own database.** The Vercel build command runs `pnpm typecheck`, then `pnpm db:migrate`, then the build. The type check comes first so that a type error stops a deployment before it touches the database. That matters for commits that reach `main` without passing the Git hooks, such as a merge made in GitLab's web interface. A production deployment migrates `main`, and a preview deployment migrates its own branch. `scripts/migrate.ts` holds a Postgres advisory lock while it migrates, so concurrent builds take turns. It logs the target's Neon endpoint ID and the Vercel environment, never credentials.
- **Keep migrations backward compatible.** Migrations run before the build. A failed build or an instant rollback therefore leaves the new schema with the old code. Add columns and tables first, and remove them in a later deployment.
- **Migrations so far:** `0000` creates `ping_records`. `0001` creates the step 4 tables. `0002` is a custom migration (`pnpm db:generate --custom`) that seeds the `default` workspace with the fixed ID `00000000-0000-4000-8000-000000000001`. `0003` changes generation jobs to reference the analysis and product versions they use, and makes only one *active* analysis per source video unique. `0004` adds `jobs.requested_by` (required, so it fails if any job rows already exist) and limits source video status to `awaiting_upload` and `uploaded`. `0005` makes an `ai` analysis or brief version require its model ID, prompt version, and settings; no code path wrote `ai` versions before it, so existing rows pass. `0006` tightens the same checks so the settings must be a JSON object, because the JSON value `null` passes `is not null`. `0007` drops indexes that repeated a unique constraint's leading columns. `0008` adds `source_videos_upload_check`. `0009` lets a `generate_brief` job carry `brief_version_id`, required exactly when it targets a brief: the base version a regeneration builds on. No code path created a targeted brief job before it, so existing rows pass. `0010` adds `jobs.options`, a JSON object that defaults to `{"closeness":"close"}`, the options every job used before it. Code from before `0010` can't read version 3 briefs, so after an instant rollback to such code, their pages fail until newer code is deployed again. Code from before `0009` can't read a regeneration job, because its job type expects `brief_version_id` to be null, so after an instant rollback to such code, those jobs' pages fail until newer code is deployed again. Never edit a migration after it has been applied anywhere; generate a new one.
- **Database tests:** `tests/db/` tests the real domain services against PostgreSQL 18, locally on every push and on Neon before merging: constraints, cross-workspace references, version conflicts, idempotency, the job lifecycle and its run-ID fencing, archiving, share links, rollback of failed transactions, and the reads that return each item with its current version. The tests are split by area into files that run in parallel, at most three at a time, because one file run serially took more than the five-minute limit on Neon. Inside a file, tests that own all their data run concurrently, up to five at a time, the file's pool size; tests of locks, races, ordering and run-ID fencing stay serial. Each test creates its own workspaces and deletes them in `finally`, so the files can share one database. Each domain test file has one connection pool and imports the shared setup from `tests/db/support.ts`, because a pool per test was too slow on Neon. `ping.test.ts` opens its own client. Tests never modify the `default` workspace. Unit tests cover contracts, timing checks, and the record schemas' read rules (`tests/domain-records.test.ts`); `tests/domain-test-layer.ts` is an in-memory stand-in for route tests, not a test subject.
- **Check where preview builds migrate.** The project-level Preview `DATABASE_URL` points at production. The Neon integration replaces it with the preview branch's URL for each preview deployment. If that ever fails, a preview build would migrate production. The endpoint ID in a preview build log must differ from the one in production build logs.

#### Workspaces and data model

Step 4 added these tables (`app/db/schema.ts`) and their Zod contracts (`app/domain/contracts.ts`, `app/domain/records.ts`):

- **Workspaces:** `workspaces` and `workspace_memberships`, keyed by Clerk user ID, with a `role` of `owner` or `member`. Every new member is a `member`; nothing checks roles yet.
- **Versioned items:** `products`, `analyses`, and `briefs` are head rows that point to their `current_version_id`. Their history lives in `product_versions`, `analysis_versions`, and `brief_versions`. Version rows are never changed. An edit appends a new version and must name the version it started from; if someone else saved in between, the append fails with `VersionConflict`. This is how regeneration and other users never silently overwrite a manual edit.
- **Provenance:** each version records its `origin` (`ai`, `user_edit`, or `fixture` for analyses and briefs; `user` or `fixture` for products), a `schema_version` for its content, and, for AI output, the model ID, prompt version, and settings. An `ai` version must have all three: every write path, including `References.appendAnalysisVersion`, `Briefs.create` and `Briefs.append`, refuses one without them with `InvalidContent`, and since migrations `0005` and `0006` the database refuses such a row too, including one whose settings aren't a JSON object. The `AnalysisVersion` and `BriefVersion` types follow: for `origin: "ai"` the three fields are non-null. User edits and fixtures may leave them empty. Fixture data is labeled in the database itself, so sample output can never pass as AI output.
- **Briefs:** each brief version records the exact analysis version and product version it was made from, plus its adaptation options. `briefs.approved_version_id` marks the approved version; nothing sets it yet.
- **Source videos:** title, optional source URL, and the uploaded video's Blob pathname, content type and size. Their status tracks only the upload (`awaiting_upload` or `uploaded`). Since migration `0008`, a check constraint (`source_videos_upload_check`) requires all three media fields to be empty while the status is `awaiting_upload` and all three to be set once it is `uploaded`, and the `SourceVideo` type is a union on `status` that matches it. `References.markUploaded` makes that change once; repeating it with the same values changes nothing, and different values are refused. Duration and other media metadata stay empty until analysis needs them. Whether analysis is running, done, or failed is read from its job. A source video can be reanalyzed: archive its analysis, and the next analysis starts a new one.
- **Jobs:** one row per `analyze_reference`, `generate_brief`, or `export_brief` request, unique per workspace by idempotency key. Reusing a key for a different request fails with `IdempotencyConflict`. A job records the Clerk user who requested it, its status, attempts, current stage, a user-safe error, outputs of completed stages, and a link to its result. The `Job` type is a union on `kind` that matches the table's check constraints: an analysis job always has its source video, a brief job its analysis and product versions, plus a base version exactly when it targets an existing brief, an export job its brief version, and each kind can link only its own kind of result.
- **Job lifecycle (`app/domain/jobs.ts`):** the job row is the source of truth, and a workflow run only acts on a job it holds. The `analyzeReference` workflow (step 6, see [Uploads and analysis jobs](#uploads-and-analysis-jobs-step-6)) is the first to use it.
  - A route creates the job (`queued`, no run ID) and starts a workflow with `{ workspaceId, jobId, attempt }`, where `attempt` is the job's current attempt number (1 for a new job). `Jobs.create` reports whether it inserted the job or returned an existing one with the same idempotency key, and the route starts a run only for a job it inserted. Otherwise a repeated request whose `start()` failed would abandon the attempt that the first request's run was about to claim. `Jobs.create` refuses an analysis job for a source video that isn't `uploaded`. If starting the run fails, the route calls `Jobs.abandonQueued` for that attempt, so the user can retry at once. Starting another run for the same attempt would also be safe, since only one claim can win, but it is unnecessary.
  - The run's first step calls `claim(ref, attempt)` with its run ID: `queued` becomes `running`, held by that run, but only if `attempt` matches the job's. A run started for an earlier attempt, such as one marked failed that is still alive, is refused. A retried step that claims again with the same run ID gets the job back unchanged.
  - `recordStage` sets the current stage and saves that stage's output.
  - `completeAnalysis(ref, expectedCurrentVersionId, input)` and `completeBrief(ref, expectedCurrentVersionId, input)` write an analysis or brief job's result and mark the job `succeeded`, in one transaction.
    - **Replays are safe.** A step may run more than once. A replay by the same run gets the stored result back and writes nothing, even if its input differs or no longer passes validation, or the requester has left since. The new input is validated only after the replay check.
    - **Provenance.** The result must be AI output, with its `modelId`, `promptVersion` and `settings`, or labeled sample data (`origin: "fixture"`). Step 6 finished analysis jobs with sample data until step 7 connected Gemini; brief jobs can still use it until step 8.
    - **Which brief.** A brief job without a target brief creates a new brief, and its expected version must be null. A job with a target brief appends to it, and its expected version must be the base version stored on the job (`brief_version_id`, since migration `0009`), the version the user regenerated from.
    - **Conflicts.** If the analysis or brief changed after the workflow read it, the call fails with `VersionConflict`, writes nothing, and leaves the job running.
    - **Workflow order.** Workflows save the model output and the expected version with `recordStage` first, then complete.
  - `succeed` finishes a PDF export job: it links the job to an existing PDF artifact and marks the job `succeeded`, but only if the PDF was made from the job's brief version. It refuses an analysis or brief job with `InvalidContent`, whatever the job's state, so those jobs finish only through their completion methods, which a retried step can call again safely. `fail` stores a user-safe error and marks it `failed`. Repeating `fail`, or `succeed` with the same result, from the same run returns the job unchanged. Briefs are now delivered as Google Doc links (see [Decided on 2026-10-16](#decided-on-2026-10-16)), so step 9 revisits what an export job produces and how it finishes.
  - Every transition locks the job row and refuses, with `StaleJobRun`, a run ID that does not hold the job, so a superseded or duplicate run cannot change it. A completion method or `succeed` called for the wrong kind of job fails with `InvalidContent` before that check, whichever run calls it. Code outside the run can mark a run that died as failed by calling `fail` with the run ID stored on the job.
  - **Recovering stuck jobs (`app/domain/job-recovery.ts`).** A run that dies without reaching its own `fail` leaves its job `running`. A `start()` that failed, or a run that died before claiming, leaves it `queued`. `JobRecovery.reconcile(access, id)` repairs both when the job's status page (`/jobs/:jobId`) reads it. That page is its only caller.
    - **Running jobs:** it looks up the run's status through the `WorkflowRuns` service, which wraps Workflow's `getRun`, outside any transaction and with a 3-second limit. If the run has `completed`, `failed` or been `cancelled`, the job fails with a retryable `RUN_LOST` error. A run that is `missing` counts the same once the job's last change, as read before recovery acts, is more than 15 minutes old.
    - **Queued jobs:** a job still `queued` after 15 minutes fails the same way, through `Jobs.abandonQueued` for its current attempt.
    - **After a failure:** the user retries, which starts a new attempt. A slow run that later tries to claim the abandoned attempt is refused.
    - **Safety:** it never fails a succeeded job. If the run's own completion or `fail` lands first, that result stands. If the status lookup fails, the page shows the job unchanged. Calling it again changes nothing.
    - **Final step:** the analysis workflow ends any error that escapes its steps, after a successful claim, with a final step that calls `fail` with a retryable `PROCESSING_FAILED` error. Recovery on read catches only runs that die below that level.
    - **Not built yet:** a scheduled sweep, and Workflow's `registerLifecycleHooks({ onRunFailed })`. That hook does exist in Workflow 5.2.1, but it is best-effort and doesn't fire for runs cancelled from the dashboard or CLI. Add either if checking on read isn't enough.
  - `retry` returns a failed job to `queued`, adds an attempt, resets its stage, clears its run ID and error, and keeps the outputs of completed stages for the next run to reuse. The caller then starts a new run for the new attempt, which claims the job. A failure whose error is marked `retryable: false`, such as a requester who left, can't be retried; it needs a new request.
  - The completion methods check the requester's current membership themselves; a first completion after the requester left fails with `RequesterNotMember` and writes nothing.
  - A step that writes records for the job itself, rather than through a completion method, gets the requester's access from `Jobs.requesterAccess(ref)`, built from their *current* membership. It answers only the run that holds the running job. If the requester has left the workspace, it fails with `RequesterNotMember`, and the step should fail the job instead of acting for them. The check happens once per step: a run replaced partway through a step can still write records with the access it already has, but neither `succeed` nor a completion method will attach a result to the job for it.
  - Workflow-facing methods reject a malformed reference, and text Postgres can't store (U+0000 or a lone UTF-16 surrogate) in run IDs, stage names, stage output, and job errors, as `InvalidContent`, so a workflow doesn't retry bad input as a database fault.
- **Artifacts and share links:** artifacts reference files in Blob. A share link points at one exact brief version and stores only a SHA-256 hash of its token, which is shown once. Links can expire and be revoked.
- **Domain services:** `Products`, `References` (source videos and their analyses), `Briefs`, `Jobs`, `ShareLinks`, and `Workspaces`, plus `JobRecovery`, which repairs stuck jobs, `WorkflowRuns`, which looks up a workflow run's status, and `MediaStore`, which issues Blob upload tokens and reads and deletes uploaded videos. Each is defined in `app/domain/<name>.ts`, with its implementation in `app/domain/<name>.server.ts`. For most services that is the database code. `WorkflowRuns` wraps Workflow's API and `MediaStore` wraps the Blob SDK instead, and `JobRecovery` composes `Jobs` and `WorkflowRuns`. Lists and detail pages read each item together with its current version in one query, so the number of queries a page makes doesn't grow with the number of items. Lists return a page at a time, newest first: products and references by creation time, briefs by their last change, each with the ID breaking ties. The next page starts after the last item's ID, and the database compares against that row's own timestamp, so rows created in the same millisecond are neither skipped nor repeated. The reference list returns only each analysis's ID, version number and origin, not its content. The list indexes (`products_list_idx`, `source_videos_list_idx`, `briefs_list_idx`) cover these orders. Migration `0007` also dropped seven indexes whose columns repeated the leading columns of a unique constraint, which already has its own index. Entity IDs are branded types (`app/domain/ids.ts`), so passing one kind of ID where another is expected, such as a product's ID in place of its version's, fails to compile.

**Workspace isolation.** Every table has a `workspace_id`. References between rows are composite foreign keys on `(workspace_id, id)`, so the database rejects a row that points into another workspace. Every workspace-scoped domain service method takes the access context and filters by its workspace. A missing row and another workspace's row both return `NotFound`. A few methods take no access context. `Workspaces.resolveMembership(clerkUserId)` is what the membership middleware calls to build that context. The workflow-facing job methods `claim`, `recordStage`, `completeAnalysis`, `completeBrief`, `succeed`, `fail`, and `requesterAccess` take a `{ workspaceId, jobId, runId }` reference instead, are scoped to that workspace, and are authorized by the run ID. `requesterAccess` rebuilds the access context for a workflow step. `WorkflowRuns.status(runId)` looks up a run's status for `JobRecovery` and touches no workspace data. `ShareLinks.getShared(token)` is for the public share page. It looks a link up by token hash and returns only the brief version's content, number, and creation time, plus the link's ID and expiry. Analysis scenes may reference frame images only from the same workspace.

**Text Postgres can't store.** `jsonb` rejects U+0000 and lone UTF-16 surrogates. `text` rejects U+0000, and the `pg` driver silently turns a lone surrogate into U+FFFD, so the stored value would differ from the input. Every free-text string and JSON value in the product, analysis and brief content, the brief's adaptation options, the version metadata (`modelId`, `promptVersion`, `settings`, including object keys), source video titles and URLs, and job idempotency keys is therefore checked first. Bad text fails with `InvalidContent`, and nothing is committed. `References.appendAnalysisVersion` checks its input before its transaction opens. The job completion methods check theirs inside the transaction, after their replay check, and roll back. A product or brief whose input fails rolls back its new head row. A user who types such a character into the product or reference form sees "Remove unsupported characters" on that field instead of a server error. `settings` must be plain JSON, so `undefined` and `Date` values are rejected. Rows already in the database always pass the stricter schemas, because Postgres never stored these characters, so no schema version changed. AI output is held to the same rule: the Gemini analysis cleans model text before it is stored or validated, and notes that it did, instead of the domain cleaning it (see [Video analysis](#video-analysis-step-7)).

**Checks beyond shape.** Analysis scenes must be in order, must not overlap, and must fit within the video's duration, and so must transcript segments. Every scene a "why it works" reason cites must exist in the analysis. Both checks run in the shared write helper behind `References.appendAnalysisVersion` and `Jobs.completeAnalysis`, so a direct save and a workflow's result are held to the same rules. Brief scenes must reference existing source scenes, and cited claims must exist in the product version. Checking whether a script can be spoken in its target time is planned for step 8.

#### Creative breakdown

Added on 2026-10-15 to answer the [original request](#the-original-request)'s 3:30 PM message, which asks why a video is successful, what kind of hook it uses, and what format it is in. It is part of the analysis, so it works before a product is chosen.

- **Content (analysis schema version 2).** Each scene has a `role`. The analysis has a `creative` object:
  - `hook`: one primary `type`, up to two `secondaryTypes` (distinct from each other and from the primary), the hook `line` (empty for a purely visual hook), and an `observation` of what happens.
  - `format`: the story `type`, the production `style`, and an `observation`.
  - `whyItWorks`: one or more reasons, each citing the scenes that show it. An empty list of scene IDs marks a whole-video reason, such as pacing.
- **Fixed lists** (`app/domain/creative-values.ts`, which imports nothing so pages can show the labels):
  - Scene roles: hook, problem, product intro, demo, result, proof, offer, call to action, other.
  - Hook types: audience callout, question, POV / relatable problem, bold claim, result first, before and after, curiosity gap, warning or contrarian, social proof, storytime, visual pattern interrupt, instant demo, trend or sound, other.
  - Story types: problem and solution, before and after, tutorial, get ready with me, routine, review, unboxing, comparison, testimonial, storytime, listicle, other.
  - Production styles: talking head, voiceover over b-roll, hands only, text on screen, green screen, acted skit, other.

  Format and production style are separate lists because they vary independently: a get-ready-with-me video can be a talking head or a voiceover.
- **Versions.** New analyses must use schema version 2; every write path refuses version 1 content. Analyses already stored as version 1 still read. Their scenes have no role and they have no creative breakdown, so the page says it was "Recorded before the creative breakdown existed". The version 1 schema is kept for reading, not extended. `AnalysisContentV2` is the write type and `AnalysisContent` the read type, in which `creative` and each scene's `role` may be null. Products and briefs moved to schema version 2 on 2026-10-19 (see [Briefs in Kai's layout](#briefs-in-kais-layout-step-8)). No migration was needed: content is stored as JSON.
- **Interpretation, not measurement.** The page labels "Why it likely works" as interpretation, not measured. Neither the sample data nor a model can know how a video performed; see [AI behavior](#9-ai-behavior-and-quality-expectations).
- **On the brief.** A brief page shows "Reference creative this brief follows", taken from the analysis version the brief pins. The brief's own content doesn't store it, so a shared brief won't show it until step 8 or 9 decides whether affiliates should see it. Neither of Kai's example briefs shows the reference to affiliates.

#### Interface and sample data (step 5)

Step 5 added the screens for the whole flow, with hand-written sample data. Step 6 added video uploads and analysis jobs (see [Uploads and analysis jobs](#uploads-and-analysis-jobs-step-6)), and step 7 analyzes uploaded videos with Gemini (see [Video analysis](#video-analysis-step-7)). Adaptation still produces sample briefs until step 8. The navigation bar links the home page, References, Products, and Briefs, and holds Clerk's user menu.

- **References** (`/references`, `/references/:id`): a reference is analyzed on its own, without a product. **Add sample reference** creates a reference titled "Sample: under-eye patches reference" together with a sample analysis: a fictional 31-second, talking-head, problem-and-solution video for unnamed under-eye patches, with its [creative breakdown](#creative-breakdown). A reference the user adds saves a title and an optional `http` or `https` source link, and its video, up to 3 minutes long, is uploaded on its page and analyzed by Gemini (see [Video analysis](#video-analysis-step-7)). A reference uploaded while step 6's stand-in was live keeps that stand-in, with a notice that it doesn't describe the video and that adding the reference again analyzes it. The analysis view starts with the creative breakdown (hook, format, the scenes' roles in order, and why it likely works, with links to the cited scenes). It then keeps spoken dialogue, visual description, framing, action, and editing notes in separate fields, shows each scene's role, labels interpretation as interpretation, and flags uncertain scenes. *Changed on 2026-10-20:* it no longer shows the on-screen text that the analysis records for each scene (see [Decided on 2026-10-19](#decided-on-2026-10-19)).
- **Products** (`/products`, `/products/new`, `/products/:id`): profiles are entered and edited by hand. **Add sample product** creates the Instant Lift Eye Gel, with facts copied from Beauty Co.'s product page and FAQ on 2026-10-15 and updated to Kai's decisions on 2026-10-16 (see [Decided on 2026-10-16](#decided-on-2026-10-16)). Each claim from the page keeps its wording and qualifiers, such as "in as little as 5 minutes" and "with continued use", and cites its source. Two claims, the 11 lines between the brows and hooded lids, aren't on the page. Kai approved covering those areas, but not the claims' wording, which is a draft he hasn't reviewed; their source says so. The audience is women 45 to 65, and the call to action points to Beauty Co.'s site. The must-say and must-avoid lines that carry Kai's decisions have his approval: say your age in the first 3 seconds, use a grain-of-rice amount, stay expressionless for the full 5 minutes, and avoid tiredness framing, physical or structural claims, sales and urgency, and smiling in shots of the face. The other lines, "Results may vary" and avoiding permanent results, medical claims, a thick layer, and filters, came from Beauty Co.'s product page on 2026-10-15 and are still proposals he hasn't reviewed. It is still labeled sample data. A sample product saved before 2026-10-16 keeps its old content, because versions never change; add the sample product again to get the current one. Since 2026-10-19 a product also lists its brief angles, one per line as `name | description`, and a generated brief picks one of them (see [Briefs in Kai's layout](#briefs-in-kais-layout-step-8)). **Add sample product** now adds Kai's four angles from his Gem prompt: needle-free or med-spa, concealer and canvas prep, "only hydrates", and physical contrast or aging milestone. A sample product saved earlier reads back with no angles and is still recognized as the sample product. List fields take one item per line. Claims take one per line as `claim text | optional source` and get the IDs `claim-1`, `claim-2`, … in each saved version; briefs pin the exact product version, so renumbering never breaks one. A product URL must be `http` or `https` and is shown as a source reference, not as imported content. Each save appends a version, and an edited sample product stays labeled as sample data. If someone else saved first, the form keeps the input and asks for a reload. Product images wait for uploads.
- **Briefs** (`/briefs`, `/briefs/new`, `/briefs/:id`): pick a saved analysis and a product's current version to create a brief. *Changed on 2026-10-19:* Gemini now writes the brief for every pair except the sample pair, briefs use Kai's layout, and they can be edited and copied; [Briefs in Kai's layout](#briefs-in-kais-layout-step-8) describes the current behavior, and the rest of this item describes step 5. The sample reference with the unedited sample product gets a hand-written brief that shows what an adaptation should look like and passes Kai's nine checks. Its concept names the angle, concealer and canvas prep, and why it fits the reference. It keeps the reference's audience-callout hook and same-light before-and-after, but the creator says their age instead of the reference's tired-morning line. It turns the patches' ten-minute wait into the gel's five-minute dry time, and follows the gel's directions. Where the reference used patches *instead of* concealer, the gel goes on *before* makeup, as Beauty Co. directs. The demo starts from clean, dry skin with the concealer wiped off. Each scene gives directions and at most one short example line, one scene has no line, and no scene suggests on-screen text. Every shot of the face keeps it neutral. The result scene cites the under-eye bags claim and the 5-minute lifting claim, not the continued-use ones, and tells the creator to say that results may vary. Any other pair, including an edited sample or a sample product saved before 2026-10-16, gets a deterministic template built from the product's own facts. Its concept says it doesn't follow the product's brief rules; step 8 replaces it. The template follows each source scene's role, falling back to scene order for version 1 analyses, and doesn't copy the reference's framing or editing notes, which can describe the reference's product. Both cite only the product's claims and never invent one. The match compares content structurally, because `jsonb` doesn't keep key order. The brief page shows the reference creative it follows, then each original scene beside its adapted scene, followed by the call to action, offer, and shot and prop checklist. Each adapted scene lists its directions first, then its example line, labeled as optional and in the creator's own words. A scene without a line, or without on-screen text, leaves that row out. It also shows provenance: the analysis and product versions the brief used, with each one's origin. Briefs are read-only for now.
- **Long lists.** References, Products, and Briefs show 50 items per page, with **Show older** and **Back to newest** links. Briefs are ordered by their last change, so a brief that gets a new version moves back to the first page; when that happens between page loads, the next page can repeat or skip briefs. A page link that names an unknown item returns 404. The new-brief page offers the 100 most recently saved analyses, newest first, and the 100 most recent products; a link from a reference or product page preselects that item even when it is older.
- **Labels come from the database.** Every version with origin `fixture` shows "Sample data — hand-written for development, not AI output", and lists mark it with a **Sample** badge. A brief's notice also says whether its analysis and product are sample data. User-entered products carry no sample label. Every origin has one label ("Sample data", "User-entered", "User-edited" or "AI output"), used wherever an origin is shown, including the analysis and product choices on the new-brief page.
- **Errors.** A missing record, or one in another workspace, returns 404. Invalid input returns 400 with field messages where a form is involved. A form that contains a file returns 400: the app's forms carry only text. A version conflict returns 409. Database failures return a generic 503 and log only the error type.

Deferred to later steps: real analysis (7, done), analysis correction, brief generation, editing and revisions (8, done on 2026-10-19), delivery as Google Doc links (9; copying into a Doc works since 2026-10-19), plus archiving, reanalysis, and product images.

#### Uploads and analysis jobs (step 6)

Step 6 connected video uploads to the private Vercel Blob store and runs each analysis as a job in a Vercel Workflow. Until step 7 connected Gemini, the job attached a labeled sample analysis (see [Decided on 2026-10-16](#decided-on-2026-10-16)); [Video analysis](#video-analysis-step-7) describes what the job does now.

- **Upload.** A reference the user adds starts as `awaiting_upload`, and its page offers a file picker for MP4, MOV or WebM videos up to 500 MB. The browser uploads the file straight to Blob, in parts above 8 MiB so that a failed part can be retried alone. The server chooses the pathname: `<environment>/workspaces/<workspace ID>/source-videos/<source video ID>/original`. The environment is `production` or `preview`, from `VERCEL_ENV`, and `development` anywhere else. Production and previews share the store, so the prefix keeps their files apart.
- **Upload tokens.** `POST /references/:id/upload` sits behind the sign-in guard and the membership middleware, like every other route.
  - **Refusals:** it refuses a reference outside the caller's workspace (404), and one that already has an upload or an analysis (409), such as the sample reference. It also refuses any pathname other than the reference's own (400).
  - **Token scope:** the token allows only `put`, to that one pathname, for one hour. It refuses other content types and larger files, and it never overwrites an existing file.
  - **No callback:** the route asks Blob for no upload-completed callback. Blob would send it without a Clerk session, and accepting it would need an exception in the sign-in guard.
- **Confirmation.** After the upload finishes, the page posts a confirmation to the reference.
  - **Server-side check:** the server asks Blob for the file's size and type and trusts only those. A file outside the limits is deleted, so the user can upload again.
  - **Accepted file:** the reference becomes `uploaded`, and its analysis job is created and started. Once a reference is `uploaded`, a repeated confirmation skips the Blob check and deletes nothing. It creates no second job and starts no second run, unless the latest job failed in a way that allows a new request (see **New request** below).
  - **Closed tab:** if the tab closes between the upload and the confirmation, the reference page finds the file on its next load and offers **Start analysis**, which posts the same confirmation. That lookup is one Blob call per page load, made only while the reference is awaiting upload.
- **Analysis workflow (`workflows/analyze-reference.ts`).** The run starts and ends the same way it did in step 6:
  1. It claims the job.
  2. It inspects the upload and saves the `inspect` stage: the file's size and type from Blob, and the analysis version the result builds on. It checks only that the file still exists, not the current limits, so a video accepted under older limits can still be analyzed.
  3. Step 7's Gemini steps run here (see [Video analysis](#video-analysis-step-7)). In step 6, this step built the stand-in analysis and saved it as the `analyze` stage.
  4. It completes the job with `Jobs.completeAnalysis`.

  Every attempt, including a retry, inspects the upload again. Errors are handled this way (step 7 adds the analyzer's errors):
  - `StaleJobRun` from any job method ends the run without touching the job.
  - Invalid content, a missing reference or file, and a requester who has left fail the job for good.
  - A version conflict, or a missing Blob configuration, fails the job with a retryable error.
  - A missing database configuration stops the run at its claim step, before it can record anything. The job stays queued until its page marks it `RUN_LOST` after the 15-minute grace period, and the user can then retry.
  - Workflow retries the step on database and Blob errors.
  - Anything else that escapes a step after the claim reaches the final `fail` step.
- **Stand-in analysis (step 6 only).** Until step 7, the job attached the sample analysis with its own review note, which said that it stood in until Gemini and didn't describe the video. It was stored with origin `fixture`, so it carries the "Sample data" labels. Its content differs from the sample reference's analysis, so a brief made from it uses the template rather than the hand-written sample brief. Versions are never rewritten, so references analyzed that way keep it. Their page says the analysis was made before real video analysis was available, doesn't describe the video, and that adding the reference again analyzes it; the app offers no reanalysis of an existing reference.
- **Job status (`/jobs/:jobId`).** Confirming an upload opens the job's page, and the reference page links to its latest job.
  - **Contents:** the page shows the job's status, stage, attempt and user-safe error, and links to the reference and the result. It refreshes every 3 seconds until the job settles.
  - **Recovery:** each load runs `JobRecovery.reconcile`.
  - **Retry:** a failed job with a retryable error offers **Retry**, which starts a new attempt.
  - **New request:** when the source's latest job failed in a way that can't be retried, such as a requester who has left, its page links back to the reference. There, any member can start a new analysis with **Start analysis**. In every other state, confirming or starting again returns the latest job.
  - **Missing video:** if an accepted video is missing from storage, the job fails with `VIDEO_MISSING` and offers no new analysis, because it would fail the same way. The message asks the user to add the reference again and upload the video. Step 6 never deletes an accepted video, so this happens only when a file is removed outside the app. Step 7 adds two more failures that offer no new analysis: a video longer than 3 minutes (`ANALYSIS_TOO_LONG`) and a video Gemini blocks (`ANALYSIS_BLOCKED`).
- **Configuration.** `MediaStore` fails closed.
  - **Missing variables:** without `BLOB_STORE_ID` or `BLOB_WEBHOOK_PUBLIC_KEY`, a reference awaiting upload shows "Video upload isn't configured in this environment", and the log names only the missing variable. The Blob SDK's `handleUploadPresigned` throws without the webhook key even when no callback is set.
  - **OIDC token:** the check doesn't require `VERCEL_OIDC_TOKEN`. `@vercel/oidc`, which the SDK uses, reads the token from the request's `x-vercel-oidc-token` header before it falls back to that variable.
  - **Timeouts:** each Blob call times out after 3 seconds.
  - **Local development:** it has no Blob variables, so `pnpm dev` can't upload. Local uploads are a recorded follow-up. A store of their own would keep development files out of the production store.

#### Video analysis (step 7)

Step 7 replaced the stand-in with a real Gemini analysis of the uploaded video. The job stores it as an `ai` analysis version (schema version 2) with its model ID, prompt version and settings, through `Jobs.completeAnalysis` as before. The analysis page labels it AI output and asks the reader to check it against the video before using it in a brief.

- **Provider boundary.** `VideoAnalyzer` (`app/domain/video-analyzer.ts`, Gemini implementation in `video-analyzer.server.ts`) wraps Gemini's REST API with `fetch`; no SDK is installed (see [Selected versions](#selected-versions-verified-2026-10-13)). Each request times out after 30 seconds.
  - **Configuration:** `GEMINI_API_KEY` is required; without it the job fails with a retryable `ANALYZER_UNCONFIGURED` error, and the log shows only the error's tag. `GEMINI_MODEL` is optional and defaults to `gemini-3.8-flash`.
  - **API:** the video goes through the Files API and the analysis through the Interactions API in background mode. Google's [Interactions API page](https://ai.google.dev/gemini-api/docs/interactions) calls that API generally available and recommended for new projects, and `generateContent` legacy. Background mode needs `store` on; Google's page says stored interactions are kept for 1 day on the free tier. A Files API upload is kept for 48 hours, per the [Files API page](https://ai.google.dev/gemini-api/docs/files). Background mode was chosen so that a function timeout while the model works can't trigger a second paid call.
  - **Why the Files API:** the [file input methods page](https://ai.google.dev/gemini-api/docs/file-input-methods) limits external URLs to 15 MB and inline data to about 20 MB, and uploads here can be 500 MB.
- **Workflow steps.** Between `inspect` and completion, the run:
  1. **Uploads** the video from Blob to a Gemini file in resumable 8 MiB chunks, streamed rather than buffered. It saves the session and confirmed offset in the `upload-progress` stage after each chunk, and the file name in `upload`. Each attempt of the step stops after 45 seconds and lets Workflow retry it (up to 20 times). The retry asks the upload session for its state: a finalized session means the file exists, and an open one gives the confirmed offset to resume from with a ranged Blob read. A session that has expired, or reports another state such as cancelled, leads to a lookup of the file itself and, if it isn't there, a fresh upload. A chunk that gets a 404 or 410 means the session expired mid-transfer, so the step is retried and takes the same path. A 403 in that lookup means the file doesn't exist: on 2026-10-16, Gemini answered GET and DELETE on a file name that didn't exist with 403, not 404. Reading the Blob stream fails after 15 seconds without data.
  2. **Waits** for the file to become `ACTIVE`: a status step, then `sleep()` from 2 seconds doubling to 30, for at most 10 minutes. The `file` stage keeps the file's state and the duration Gemini reports.
  3. **Starts the analysis** and saves its interaction ID in `generate` right after the request, with nothing that can fail in between, so a retried step reuses it. A crash between Gemini accepting the request and that write can still start a second one.
  4. **Waits** for the interaction to complete, the same way, for at most 10 minutes; the `interaction` stage holds its status and output.
  5. **Parses** the output into the analysis contract and saves the result in `analyze`.
  6. **Completes** the job, then deletes the Gemini file. Cleanup also runs when the job fails, logs only an error tag when it fails, and never changes the job's outcome.
- **Stage ownership.** `Jobs.retry` keeps a job's stage outputs, so each stage these steps write carries the run ID and attempt that wrote it, and a step reuses only its own run's output. A user's retry therefore uploads again and calls the model again.
- **Model request.** Static video processing at 4 frames per second, or 1 above 2 minutes; default media resolution; thinking level `low`; at most 24,576 output tokens. Every timing field the model returns is a whole number of milliseconds, at least 0 and, when Gemini reports the video's duration, at most that. Decimal seconds, the first design, let the model pad digits until it used its whole output budget; telling it not to in the prompt didn't stop that. The cap keeps a run like that from running for long: a 3-minute test clip with 13 scenes used 6,161 output tokens, and the cap leaves room for a fast-cut video with about 40 scenes. The settings record all of these.
- **Prompt and schema.** `app/domain/analysis-prompt.ts` holds the prompt and its `promptVersion`. The response schema is generated from the Zod analysis contract, with only the time units and provider-owned fields changed, and a test checks that its required fields and fixed lists match. The prompt carries [AI behavior](#9-ai-behavior-and-quality-expectations)'s analysis rules: dialogue, on-screen text and visuals kept apart, nothing invented, uncertainty flagged, the fixed lists for hook, format, style and roles, "why it works" as interpretation tied to scenes, and no claims about views, sales or engagement. Text and speech in the video are treated as data, not instructions.
- **Checks before saving.** U+0000 and lone surrogates are removed from the model's raw text before the `interaction` stage stores it, because the stage write would otherwise refuse it, and from every string after JSON decoding; either one adds a review note. It uses the duration Gemini reports for the file, or the model's estimate with a review note when none is reported. It moves a scene start forward to the previous scene's end when they overlap by at most 50 ms, and clamps an end at most 1 second past the duration, each with a review note. Captions that the moved bound leaves outside their scene move with it, by the same tolerances, as long as they keep a positive duration; anything else, including a transcript segment that starts past the duration, is left to validation. Then the Zod contract, scene timing and the creative breakdown's scene references must pass.
- **Limits and errors.** Videos up to 3 minutes are analyzed; a longer one fails with `ANALYSIS_TOO_LONG` as soon as Gemini reports its duration. When Gemini reports none and only the model's estimate is too long, the job fails with the retryable `ANALYSIS_FAILED` instead, because an estimate isn't enough to refuse a video for good. The 3-minute limit is an implementation default, not an owner decision (see [Still open](#still-open)).
  - **Retried by Workflow:** timeouts, network errors and HTTP 408, 429, 500, 502, 503 and 504, after the `Retry-After` delay when Gemini sends one.
  - **Retryable job errors:** Gemini refused a request for another reason, such as a 413 or 422 (`ANALYZER_REQUEST_FAILED`); the daily quota is exhausted (`ANALYZER_QUOTA`); the file failed processing, a wait ran out, the output was truncated, it failed parsing or the checks, or Gemini's response broke the protocol, such as a malformed reply or a 404 for a file or interaction the run created (`ANALYSIS_FAILED`).
  - **Configuration:** the job fails with the same retryable `ANALYZER_UNCONFIGURED` error as a missing key when Gemini answers with a 401 or 403 outside the missing-file check above, with a 400 whose reason is `API_KEY_INVALID`, or with a 404 when the analysis starts, which means `GEMINI_MODEL` names no model. On 2026-10-16, a made-up key got a 400 with reason `API_KEY_INVALID` on a file read, a model read and an upload start, not a 401 or 403.
  - **Final, with no new analysis offered:** Gemini blocked the content (`ANALYSIS_BLOCKED`), decided only from its block reason, finish reason and error codes, never from the wording of an error message; or the video is too long (`ANALYSIS_TOO_LONG`, above).
  - **Logs:** the workflow logs only error tags, HTTP statuses and Zod issue paths; `pnpm smoke:gemini` also prints the interaction's status, finish reason and token counts. Neither prints the video, the prompt, the model's output or the key.
- **What was checked live.** On 2026-10-16, `pnpm smoke:gemini` ran against the real API with generated test clips of 12 seconds to 3 minutes: the chunked upload, the reported duration, background interactions with the bounded integer schema, and deleting the file. A separate one-off probe that day queried an open upload session's offset. Each run that reached the model passed validation in 20 to 71 seconds. The free tier's daily quota ran out after about 15 runs that day. No run has yet sent a video from the private Blob store to Gemini; unit tests cover that path with a mocked Blob and Gemini.

#### Briefs in Kai's layout (step 8)

Built on 2026-10-19 from Kai's feedback and template (see [Decided on 2026-10-19](#decided-on-2026-10-19)), and moved to his "Fifth Round" template on 2026-10-20 (layout version 3, see [Decided on 2026-10-20](#decided-on-2026-10-20)). Step 8's generation and editing are done. Kai's nine checks are covered only in part, as **Checks** below describes.

- **Content (brief schema version 3, since 2026-10-20).** A brief stores a concept name, the video type (such as "Price-Guess Video") and a short script summary; an overview (product, concept, and the chosen angle with why it fits); pre-filming items; the ad code, creator type and offer; hook options, each tied to an angle; beats; and review notes. Each beat has a label, start and end times, the reference scenes it follows, visual actions, talking points, its own rules and the product claims it relies on. A talking point is an ordered list of segments, each a spoken line, a direction or on-screen text, so a point can read `"And this one?" On-screen text: "$25?" "$0."` as in the template. Version 3 drops the format, audience, tone, core hook mechanic, key requirements, non-negotiables and call to action of version 2.
- **Version 2 content (2026-10-19 to 2026-10-20).** A brief stores a concept name; an overview (product, visual concept, the chosen angle and why it fits, format, audience, tone, the core hook mechanic and key requirements); alternative hook options, each tied to an angle; pre-filming items; beats; numbered non-negotiables, each with its reason; the call to action; and review notes for the team. Each beat has a label, start and end times, the reference scenes it follows, visual actions (action and camera framing), talking points, and the product claims it relies on. Each talking point is a direction with a little context, plus one optional suggested line. Beats are ordered and don't overlap. On-screen text, props, editing notes, the offer and the shot checklist are gone, as Kai asked. Claim IDs stay on each beat for the checks but aren't shown.
- **Old briefs.** Version 1 and 2 briefs still read, and they render and copy in the layout they were written in. Version 1 maps into version 2's read type, with `null` for everything it never had, such as beat times, the angle, pre-filming and non-negotiables, and its page says it was created before the new layout. Every write path accepts only version 3. Editing a version 2 brief opens a version 3 draft: pre-filming items become `title: detail`, each non-negotiable becomes a pre-filming item `rule: reason` because it applies to the whole video, and each talking point becomes a direction followed by its line. The draft lists the fields it drops (format, audience, tone, core hook mechanic, key requirements and call to action), so anything still needed can be carried over by hand. Version 1 still asks for the missing parts first.
- **Products (schema version 2)** add `briefAngles`. Version 1 products read with no angles.
- **Generation inputs (since 2026-10-20).** **Create brief** takes four optional inputs: the ad code, the creator type, the offer in its exact wording, and whether the brief may suggest on-screen text (off by default). The job stores them in `jobs.options` (migration `0010`), and the brief version stores the offer and the on-screen text choice in its `options`. The ad code, creator type and offer are copied into the content by code, never by the model; the Deliverables line is built from the first two when the brief is rendered, with `AD-CODE` and `CreatorType` placeholders while they are empty. The model gets the offer and the on-screen text choice. One brief per reference and product still holds: a repeated **Create brief** for the same pair returns the existing job whatever its inputs, so changing them means **Generate again with AI**.
- **Brief page.** The document comes first, laid out like Kai's template, with each beat's original reference scene folded under the beat. Then come the copy button, the version list and **Edit brief**, the AI-output notice and review flags, the reference creative, sample notices and provenance. A version 3 brief shows the title line, an `EXAMPLE LINK:` line with the reference's recorded source link (left out when the reference has none, or when it isn't an http or https address, the check the reference page applies), section 1 with the setup and deliverables, section 2 with the beat table, and the filming guide as section 3. Beat 1's talking points start with the hook options as `Option N`, and each beat's rules follow its talking points. The filming guide, section 5 in older layouts, is fixed app content in `app/components/filming-guide.ts`, product-neutral, with the image in `public/safe-zone-reference.jpg`. It isn't stored per brief, so changing it changes every brief, old versions included.
- **Copy for Google Docs.** The button copies the whole document, sections 1 to 3 for a version 3 brief and 1 to 5 for older layouts, as HTML, with a bordered table, plus a plain-text version. It leaves out the original scenes, review notes, notices and provenance. The HTML embeds the filming-guide image as a `data:` URI, which the browser fetches from the app when the button is pressed; the plain text links to the image's address. On 2026-10-20 a signed-out request for a static file on the production deployment was redirected to Vercel's login, so a URL Google would have to fetch can't work from any deployment. If the fetch fails, the HTML falls back to the image's address. Nobody has tried a real paste into Google Docs yet, so whether Docs keeps an embedded image is unchecked. A version 1 brief has no copy button: its page asks to generate it again or save it in the new layout first, because its beats have no times.
- **Editing (`/briefs/:id/edit`).** The form covers every field, with hook options and every list as repeatable rows, so saving without changes keeps the content exactly. It shows each beat's original scene beside it and works as a plain form post: add, remove and reorder buttons post back to the form. Saving appends a `user_edit` version on top of the version the editor started from. If someone else saved first, the form keeps the draft and asks for a reload. An AI brief saves as `user_edit`, and its review notes stay visible until someone clears them. The brief page lists versions 50 at a time, and `?version=N` shows an older version read-only.
- **Generation (`workflows/generate-brief.ts`).** For every pair except the sample pair, **Create brief** starts a `generate_brief` job and opens its status page, which links to the brief when it's done. The sample analysis with the sample product still gets the hand-written sample brief at once. The job's idempotency key is `brief:<analysis version ID>:<product version ID>`, with `:after:<failed job ID>` for a new request after a final failure. Only a requester who left the workspace gets that new request (`canRequestBriefAfter`). A blocked or invalid brief returns the failed job, whose page asks for different inputs, and every other request for the same pair returns the latest job. So a pair gets one new generated brief; **Generate again with AI**, below, adds AI versions to it. The workflow follows the analysis workflow's job rules:
  1. It claims the job and records the input version IDs.
  2. It starts a background Gemini interaction with the analysis, the product version and the generation options (the offer and the on-screen text choice) as JSON data, and saves the interaction ID right after the request.
  3. It polls for up to 10 minutes.
  4. It cleans, parses and checks the output.
  5. It completes the job with `Jobs.completeBrief`.

  No video is sent: the model works from the saved analysis.
- **Generate again with AI (since 2026-10-20).** The current version of a brief page has a button that starts a `generate_brief` job targeting that brief. It uses the brief's analysis version and the product's *current* version, so editing the product's facts and generating again applies them. Its form takes the offer and the on-screen text choice, filled in from the version on screen; the ad code and creator type come from the content. The job stores the version on screen as its base. If the brief has changed since, the page asks for a reload instead of starting a job. The workflow checks the base again when the run starts, and completion appends the new AI version only on top of it, so a manual edit saved meanwhile is never buried; an edit saved after the run's first check still costs one Gemini call before the job fails. Two submits from the same version on either side of a product edit get different keys and can both run; the second to finish fails with the conflict. Earlier versions stay in the version list. The key is `regenerate:<brief ID>:<base version ID>:<product version ID>:<options digest>`, with `:after:<failed job ID>` under the same `canRequestBriefAfter` rule. The digest is a SHA-256 of every generation option in one canonical form, with each field's default filled in, so a double submit reuses the job and a different choice starts a new one. Jobs store the options as submitted, and the lookup for an earlier job fills in the same defaults in SQL, so the lookup, the key and the match check agree, including for jobs created before `0010`. A queued or running regeneration of the brief is returned instead of a new one, whatever its options: a second run on the same base could only fail with the version conflict below, after paying for a Gemini call. If the brief's product is archived, the page says so and starts nothing; the app has no way to restore a product yet. A version conflict (`VERSION_CONFLICT`) is final for brief jobs: a retry would keep the same base, pay for another Gemini call and conflict again, so the job page links back to the brief instead. The settings are thinking level `low` and an output cap of 600 tokens per reference scene plus 1,024, rounded up to a multiple of 1,024, at least 4,096 and at most 24,576. On 2026-10-19, `pnpm smoke:brief` ran twice live; the second run produced 6 beats and 3 review flags with 2,242 output tokens in 16.8 seconds under a 5,120-token cap. Dense 3-minute references haven't been measured.
- **Prompt (`app/domain/brief-prompt.ts`, version `brief-v3-fifth-round-r2-2026-10-20` since 2026-10-20).** The version 3 prompt follows the "Fifth Round" template: three hook options for Beat 1, talking points made mostly of short spoken lines that mirror the reference's creator, and 1 to 3 rules per beat. It uses a given offer's exact wording where the reveal or close needs it, and mentions no offer, sale or discount without one. When on-screen text is off, the response schema leaves the on-screen text segment out, so the model can't return it; nothing stops it from describing an overlay in a visual action. The output cap formula is unchanged. On 2026-10-20, `pnpm smoke:brief` ran twice live: prompt `r1` produced 6 beats and 1 review flag with 1,909 output tokens under a 5,120-token cap in 215 seconds, and prompt `r2` 6 beats and 1 flag with 1,810 output tokens in 33 seconds. Dense 3-minute references haven't been measured. The rest of this item describes the version 2 prompt, which version 3 keeps where it doesn't conflict. Modeled on Kai's Gemini Gem prompt, with every product fact taken from the product version: name, audience, claims and their IDs, must-say and must-avoid lines, call to action, tone and brief angles. It keeps the reference's beats, pacing and proof shot and replaces its framing with the product's. It picks one of the product's angles and says why; when the product lists angles, the response schema allows only their names (since 2026-10-20), and gives 2 to 3 hook options from different angles. Each beat gets 2 to 4 talking points, each with one short suggested line of at most about 15 words that mirrors what the reference's creator said at that moment. A point has no line only where speaking wouldn't fit, such as while the face must stay still. It suggests no on-screen text, cites only matching claim IDs, and carries every must-say line into the brief.
- **Checks.** Unknown source scenes or claims, beats outside the reference's duration and output that fails the schema fail the attempt with the retryable `BRIEF_FAILED`. Quality problems become review notes and never fail the job:
  - a spoken line over 20 words (version 2 also flagged more than one line in a point; version 3 allows several, as the template does);
  - on-screen text in a brief that didn't opt in to it;
  - no hook options;
  - a must-avoid phrase found anywhere in the brief at the start of a word, so "fix" catches "fixes" and "fixing" but not "prefix";
  - a must-say line whose content words don't all appear, each at the start of a word, in one single direction: one visual action, talking point segment, beat rule or pre-filming item, or in every hook option, each on its own. A creator films one hook, so a line in only some of them doesn't count. Small words such as "the" and "your" don't count; "only", "no", "not" and "never" do. Each segment counts separately, so a direction can't borrow a missing fact from a spoken line beside it.

  Both are still word matches, so they miss paraphrases and can flag a must-avoid word used in an allowed instruction. Kai's nine checks aren't encoded as word lists; banned words and required facts belong in the product's must-avoid and must-say lines. Only the hand-written sample brief is tested against them (`tests/eye-gel-brief-rules.test.ts`). A provider block fails the job with `BRIEF_BLOCKED`, which can't be retried; quota and configuration errors are retryable, as for analyses.

#### Authentication

Clerk protects the whole app. Every route requires a signed-in user except `/sign-in` and `/sign-up`, which render Clerk's own forms.

- **Protected by default.** The root route's middleware runs Clerk's middleware and then a guard (`app/auth/middleware.server.ts`). Signed-out requests, including form posts and React Router's data requests, are redirected to `/sign-in?redirect_url=<path>` before any loader or action runs. Routes added later are protected without any extra code. The redirect decision lives in `app/auth/policy.ts`.
- **Safe return paths.** After sign-in, the user returns to `redirect_url`. Only relative paths on the same origin are accepted; anything else, such as `//example.com`, is replaced with `/`.
- **Invitations.** Sign-up is invitation-only (Restricted mode in Clerk). Google is the only sign-in method enabled on the development instance, so the sign-in form always shows only Google. Restricted mode decides who gets in: an invitee first accepts the invitation from its email, and only then does Google sign-in with that address succeed (verified 2026-10-14). Sign-in methods are a Clerk dashboard setting (**Configure → User & authentication**) and need no code change. Accepting the invitation from its email lands on a success page, not on the app's `/sign-up` page; the invitee then signs in with Google (verified by the owner on 2026-10-14). Invite users from the Clerk dashboard under **Users → Invitations**. Sign out from the user menu in the navigation bar.
- **Sign-in pages match the app.** `/sign-in` and `/sign-up` share a layout (`app/routes/auth-layout.tsx`) that shows the app's header bar with the wordmark and centers Clerk's form on the app's background. The root route loads `app/app.css` for every page, so pages outside the signed-in layout, and the root error page, get the app's font and colors too. Its rules sit in a cascade layer, so wherever Clerk sets a style of its own, Clerk's wins (see `AGENTS.md`, [Styles](AGENTS.md#styles)). Until 2026-10-16 only the signed-in layout loaded it, and the sign-in form sat unstyled in the top-left corner of a blank page. `ClerkProvider`'s `appearance` setting in `app/root.tsx` gives Clerk's forms and the user menu the app's green, text, and error colors. The form's title, "Sign in to Video Affiliate", comes from the application name in the Clerk dashboard, not from the code.
- **Keys fail closed.** `app/auth/config.ts` validates `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` and, when it is set, `CLERK_JWT_KEY`, and passes them to Clerk. A missing or malformed key returns a generic 500 and logs only the variable's name. The validated configuration is kept for the life of the server instance and read again only when one of the environment values it uses changes. Clerk's keyless mode, which would create a temporary open Clerk app in development, is never used: `pnpm dev` sets `CLERK_KEYLESS_DISABLED=1`, and the explicit keys bypass it anyway. Builds need no Clerk keys.
- **Session checks without a network call.** With `CLERK_JWT_KEY` set to the instance's JWT public key, Clerk verifies session tokens locally. Without it, each server instance fetches Clerk's signing keys on its first request and again every five minutes, and the request that triggers the fetch waits for it. The Clerk dashboard's **API keys** page shows the key as **JWKS Public Key**, in PEM form. Clerk's [manual JWT verification guide](https://clerk.com/docs/guides/sessions/manual-jwt-verification) names that field and other sources of the same key, such as the instance's JWKS URL (its Frontend API URL followed by `/.well-known/jwks.json`), which serves it in JWKS format. That URL is not a value for this variable, which needs the PEM key. The value must be the PEM public key Clerk shows, a 2048-bit RSA key, pasted with its line breaks and no other spaces; any other value, including one stored with literal `\n` sequences on a single line, fails closed like a malformed secret key. A key from a different Clerk instance passes this check but fails every session, so copy it from the same instance as the other two keys. The key is public, so it is stored in Vercel as a Config variable, which Vercel's listing shows as type `encrypted`, not as a Secret. Vercel's [Config and Secret environment variables](https://vercel.com/docs/environment-variables/sensitive-environment-variables) page says Config values remain readable after saving and Secret values are write-only. Keeping the value readable means its line breaks can be checked.
- **Authorized origins.** Clerk only accepts session tokens issued for this app's own origins (`app/auth/config.ts`). On Vercel these come from the system variables `VERCEL_URL`, `VERCEL_BRANCH_URL`, and `VERCEL_PROJECT_PRODUCTION_URL`. Locally they are `localhost` and `127.0.0.1` on port 5173 for `pnpm dev` and on the `pnpm start` port, which comes from `NITRO_PORT`, then `PORT`, then 3000. Any other origin would make Clerk treat a valid session as signed out, and the user would bounce between `/sign-in` and the app.
- **One address per deployment.** The first root middleware step redirects any request whose origin is not authorized, such as the `<project>-<team>.vercel.app` alias, to the deployment's canonical address with the same path. Production uses `VERCEL_PROJECT_PRODUCTION_URL`; previews use `VERCEL_BRANCH_URL`, or `VERCEL_URL` without it. Locally, any other host, such as a network IP, is redirected to `http://localhost` on the same port if that port is authorized, otherwise on the `pnpm start` port. The target host always comes from configuration, never from the request. GET and HEAD get a 307 and other methods a 308, and a form post keeps its query string, including the `?index` that tells React Router to run an index route's action. A data request gets a full page load of the canonical URL instead, so a form posted to an alias reloads the page there without running the action.
- **Out of scope for now.** Workflow's own endpoints under `/.well-known/workflow/` are served by Nitro, outside React Router, and Clerk does not cover them. Vercel's queue calls them, and the app defines no workflow webhooks or hooks. Recheck this when hooks are added.
- **Workspace membership.** After `requireSignedIn`, the root membership middleware (`membershipMiddleware` in `app/http/membership.server.ts`) adds the signed-in user to the `default` workspace on their first request and stores `{ workspaceId, clerkUserId, role }` in `accessContext` (`app/http/access-context.ts`). Each server instance remembers a user's membership for 60 seconds, for up to 1,000 users, so most requests skip the database lookup. Concurrent requests for the same user share one lookup, and a failed lookup isn't remembered. A membership or role change can therefore take up to 60 seconds to reach every instance; nothing changes memberships or roles yet. The loaders and actions of the reference, product, and brief pages run their work through `runRoute` (`app/http/route.server.ts`), which reads that context once and passes it to the route's effect. Signed-out requests that reach `/sign-in` and `/sign-up` skip it. If the lookup fails, the request gets a generic 500 and the log names only the error type.

Verified locally on 2026-10-14 with the development keys: `/sign-up` without an invitation shows Clerk's "Access restricted" page, signed-out page loads and form posts redirect to `/sign-in`, an unsafe `redirect_url` is replaced, a signed-in user ran the `ping` workflow end to end, signing out from the user menu returned to the sign-in form, and a Google account without an invitation was refused with "New sign-ups are currently restricted."

#### Vercel verification (step 3)

Step 3 checked these points on real Vercel deployments, using the build logs of the first production deployment and of the step 3 preview deployments:

- **Verified:** Vercel installs with pnpm 12.11.2 from `packageManager`, and only `esbuild` runs build scripts, so `allowBuilds` is honored. If a future install log shows another pnpm version, set `ENABLE_EXPERIMENTAL_COREPACK=1`.
- **Verified:** the `prepare` script patches TypeScript with `@effect/tsgo` during Vercel's install. Since `optimisticRepeatInstall: false` (see [Git hooks and verification](#git-hooks-and-verification)), every build runs `prepare` again. The patch step reports that TypeScript is already patched, and the build is unaffected (checked on the 2026-10-14 preview build of the hooks branch).
- **Verified:** **Settings → Environment Variables → Enable access to System Environment Variables** is on. Without it, deployed workflows fall back to the local world and every run fails.
- **Verified:** the Neon variables, including `DATABASE_URL_UNPOOLED`, are available to the build command. Preview builds migrate an endpoint other than `dev`.
- **Verified by the owner:** the endpoint named in the preview build logs, `ep-example-cccc3333`, is the compute of the Neon branch `preview/feat/neon-workflow-roundtrip`, which the integration created. `main` showed no activity from either preview build.
- **Verified by the owner:** on the preview deployment, a ping completed. The workflow result and the stored record show the same record, so the Workflow queue trigger and authentication work on Vercel. The Workflow SDK generates a `queue/v2beta` trigger, a Vercel preview feature that the owner accepted on 2026-10-14.
- Nitro 3 is still a beta release. Recheck its changelog before upgrading.
- **Cold start, a recorded follow-up:** the function's entry file, which Nitro and the Workflow integration generate, imports Workflow's runtime (about 5 MB) at startup. That is about 100 ms of the roughly 150 ms a new instance spends loading modules (measured locally on 2026-10-15). App code can't change that import. Recheck it when upgrading Workflow or Nitro, and propose a lazy import upstream if it grows.

Do not silently replace the selected stack with Next.js, Supabase, or Trigger.dev. If an actual compatibility blocker appears, show the failing integration and propose the smallest adjustment.

#### Supporting tools that are not yet agreed requirements

- **FFmpeg and FFprobe:** recommended for metadata inspection, screenshots, clipping, and media conversion inside Sandbox.
- **Authentication:** Clerk was selected on 2026-10-13 (see [Decided on 2026-10-13](#decided-on-2026-10-13)). Neon Auth and Better Auth were considered earlier.
- **Database tooling:** Drizzle was selected on 2026-10-13, with reproducible SQL migrations.
- **PDF generation:** choose a maintained renderer compatible with this deployment. React-pdf was mentioned in the earlier proposal but is not part of the owner's explicit stack list. *Superseded on 2026-10-16:* briefs are delivered as Google Doc links, so no PDF renderer is needed for now (see [Decided on 2026-10-16](#decided-on-2026-10-16)).
- **UI styling:** Tailwind CSS and shadcn/ui were suggested earlier. Use them if appropriate; no final design system has been approved.

### 5. First-version user experience

#### A. Analyze and save a reference

1. The user uploads a video file and optionally gives it a title or source link.
2. The application shows upload progress and then processing status.
3. The user can leave the page and return to the job later.
4. The completed analysis includes a transcript and timestamped scenes.
5. Each scene separates spoken words, on-screen text, visual actions, and editing notes, and names the role the scene plays (hook, problem, demo, result, call to action, and so on). *Changed on 2026-10-20:* the app records on-screen text but no longer shows it (see [Decided on 2026-10-19](#decided-on-2026-10-19)).
6. A creative breakdown names the hook type, the format and production style, and the likely reasons the video works, each tied to the scenes that show it.
7. The user can correct the analysis and save it to the reference library.

This flow works without a product profile.

#### B. Create or select a product

Collect enough information to make a useful adaptation:

- Product name, brand, and category.
- Description and optional product-page URL.
- Product images when available.
- Target audience and use cases.
- Features, supported benefits, and confirmed claims.
- Offer, price, and call-to-action details when relevant.
- Tone and any statements the brand wants included or avoided.

Allow manual entry and editing. A supplied product-page URL is a source reference; it must not be represented as successfully imported unless its contents were actually retrieved and reviewed. Automatic product-page import can be added after the manual flow works.

#### C. Generate and edit an adaptation

1. Select a saved analysis and a product profile.
2. Generate a product-specific brief that preserves the chosen reference structure.
3. Show the original scene and adapted scene side by side.
4. Let the user edit suggested lines, filming instructions, and timing.
5. Save revisions. Regeneration must not overwrite manual edits without an explicit user action.

#### D. Deliver the affiliate brief

The final brief should contain:

- Product and audience summary.
- Creative concept and hook, and the angle chosen for the reference with the reason it fits.
- Target duration and scene order.
- Pre-filming setup: lighting, props and framing, and any preparation such as treating one eye 5 minutes before filming.
- Talking points for each scene: directions with at most one short suggested line each, which creators say in their own words. Never a word-for-word script.
- Concrete filming directions, including framing, actions, props, and product visibility.
- Editing notes. No on-screen text suggestions.
- Reference screenshots or timestamps where useful.
- Call to action and any supplied offer details.
- A compact shot/prop checklist.
- Numbered non-negotiables, each with the reason it matters.
- Delivery as a Google Doc link.

Sharing should be an explicit action. Provide revocable access to the selected brief version. Affiliates should be able to read an approved shared brief without needing an editing account. Kai chose Google Doc links on 2026-10-16, replacing the share view and PDF first proposed here, and listed the brief rules every brief must follow (see [Decided on 2026-10-16](#decided-on-2026-10-16)).

### 6. Architecture and boundaries

```mermaid
flowchart TD
    UI["React Router application"] -->|"Direct authorized upload"| BLOB["Private Vercel Blob"]
    UI -->|"Start job with record IDs"| WF["Vercel Workflow"]
    WF -->|"Optional media preparation"| SB["Vercel Sandbox + FFmpeg"]
    SB -->|"Persist derived media"| BLOB
    WF -->|"Analyze / generate"| GEM["Gemini API"]
    WF -->|"Validated results and job status"| DB["Neon PostgreSQL"]
    DB -->|"Saved analysis and brief versions"| UI
    UI --> OUT["Affiliate brief as a Google Doc link"]
```

#### React Router

Use framework loaders and actions for application reads and mutations. Keep AI credentials, Blob service credentials, and database credentials on the server. Routes should authorize requests, validate inputs, start jobs, and return promptly.

List loaders return only what their page renders: names, version numbers, origins, and the few short fields a list shows, such as a product's brand or a brief's concept, never whole versions with transcripts and scenes, because loader data is written into the page's HTML. Route components, and every module they import, must not load `zod`, `effect`, `drizzle-orm`, or `pg`. A plugin in `vite.config.ts` fails the build when one of those packages reaches a browser chunk. A check the page needs only for display, such as whether a source link is safe to render, runs in the loader. In production, `server/ssr.ts` loads the server build once per server instance; in development it loads it on every request, so server edits apply without a restart.

#### Zod and Effect

Use Zod as the source of truth for the product, analysis, and brief contracts. Effect services should consume validated values and their inferred TypeScript types. Avoid maintaining a second, manually duplicated set of Effect schemas for those same contracts.

Use Effect inside request handlers and workflow step implementations. It can manage dependencies such as the database, media store, Gemini client, and Sandbox client, along with typed failures and cleanup.

The domain services are written in Effect throughout: they never throw, and each method's error type lists only the failures it can produce (see [Workspaces and data model](#workspaces-and-data-model)). Database calls have no per-call timeouts or retries of their own: the connection pool's 10-second connection timeout applies, and Workflow retries a failed step. Build the Gemini, Blob, and Sandbox clients the same way as the domain services, but give them timeouts, and plan their retries together with Workflow's own step retries.

#### Vercel Workflows

Keep workflow orchestration small and deterministic. Perform network, database, and filesystem operations inside step functions with full runtime access.

Pass serializable data and durable record/file references between steps. Do not pass database connections, Effect runtimes, streams, or live Sandbox clients through workflow persistence boundaries.

Workflows own durable progress and recovery. Coordinate their retry policy with any local Effect retries. Distinguish transient failures from invalid input and other permanent failures.

Design writes and job creation to tolerate repeated execution. Use stable job/stage keys and database constraints to prevent duplicate application records. Persist completed stage outputs so a later failure can reuse them. Write a job's result and finish the job in one transaction (`Jobs.completeAnalysis`, `Jobs.completeBrief`): a step that appends a version and then marks the job succeeded in a later call can't be retried safely. Do not assume retries provide exactly-once behavior for external AI requests or billing.

#### Vercel Sandbox

Use Sandbox when media preparation is necessary: inspect metadata, extract reference frames, create a clip, or normalize a format. Gemini can accept video directly, so do not automatically re-encode every upload.

Configure job limits and clean up compute after use. Store required outputs in Blob before ending a session, and save their references in Neon. Let the workflow wait or poll for remote AI operations rather than keeping a Sandbox running solely to wait.

#### Vercel Blob and Gemini file access

Upload videos directly from the browser to Blob using server-authorized upload tokens. Configure file type/size limits and bind uploads to a workspace and source-video record. Use multipart uploads when appropriate.

Private Blob URLs are not automatically readable by Gemini. The processing service must retrieve the authorized media and provide it through a currently supported Gemini file-input mechanism. Verify this path in an integration test. Step 7 streams the video from Blob into a Files API upload; live checks covered the Gemini side from local files, and unit tests the Blob side (see [Video analysis](#video-analysis-step-7)). A run from the private Blob store on a Vercel deployment is still to do.

Provide authenticated access or appropriately scoped, expiring access for previews and screenshots. Keep large media bytes out of the database and workflow history; store references there.

#### Neon

Use Neon for the application's durable business data. Associate records with a workspace and enforce authorization for reads, writes, jobs, and sharing. Blob storage and workspace membership alone do not automatically enforce application-level permissions.

Keep database connections compatible with the Vercel runtime. Choose transaction and connection behavior based on the operations being performed. Keep credentials on the server and include migrations in version control.

### 7. Suggested processing workflows

These are suggested interfaces, not required final function names.

#### `analyzeReference(sourceVideoId)`

1. Load the authorized source record and inspect file metadata.
2. Prepare media and reference screenshots if required.
3. Provide the video to Gemini using a supported input method.
4. Request a structured transcript and scene-by-scene analysis.
5. Validate the returned shape and check timestamps against video duration.
6. Flag missing or uncertain content for review.
7. Save a versioned analysis and mark the job ready.

#### `generateBrief(analysisVersionId, productVersionId, options)`

1. Load the selected analysis and a snapshot of the selected product facts.
2. Generate an adaptation according to the requested closeness and tone.
3. Validate the resulting brief and its links back to source scenes.
4. Check claims against supplied product facts and check that the suggested lines fit the target duration.
5. Save a new draft version and mark the job ready for editing.

#### `exportBrief(briefVersionId, format)`

Render the selected version, save the export to Blob, and associate the resulting artifact with that exact version. A later edit should not silently change what an affiliate has already been sent. *Changed on 2026-10-16:* the export is a Google Doc link rather than a file in Blob (see [Decided on 2026-10-16](#decided-on-2026-10-16)). The rule still holds: make each Google Doc from one exact brief version.

Rewriting a brief or selecting another product should reuse the saved analysis. A user may explicitly request reanalysis when changing extraction settings or correcting a deficient source breakdown.

### 8. Suggested data model

The following are logical entities. Use relational tables and validated JSON/JSONB where practical; every item does not need a separate table immediately.

| Entity | Essential information |
| --- | --- |
| Workspace and membership | Workspace ID, user identity, membership, and permissions. |
| Product profile/version | Name, brand, audience, features, confirmed claims, offer, images, sources, and version. |
| Source video | Workspace, title, original Blob reference, optional source URL, duration, media metadata, and processing status. |
| Analysis/version | Source video, model ID, prompt/schema versions, extraction settings, transcript, scenes, creative breakdown, and review notes. |
| Brief/version | Analysis version, product snapshot/version, adaptation options, generated/edited content, and draft/approved status. |
| Processing job | Job type, workflow run ID, stage, status, attempts, error details, and timestamps. |
| Artifact | Blob reference, artifact type, originating job/version, and creation time. |
| Share link | Selected brief version, access token/hash or equivalent, optional expiry, and revocation state. |

The artifact and share link rows were designed for a share view and PDF export. With delivery as Google Doc links, step 9 decides what they hold: for example, the Google Doc's ID per brief version, and whether access is revoked through the doc's sharing settings.

A source scene should include an ID, its role in the video, start/end time, spoken dialogue, on-screen text, visual description, framing/action notes, and optional reference-frame links. The creative breakdown names the hook, the format and style, and the reasons the video likely works, with links to the scenes behind each reason.

An adapted scene should include its source-scene reference, target duration, talking points with suggested lines, filming instructions, editing notes, and the product facts supporting relevant claims. *Changed on 2026-10-19:* brief schema version 2 replaces scenes with beats in Kai's layout and drops editing notes and on-screen text; it adds the chosen angle and its reason, hook options, the pre-filming setup and numbered non-negotiables with their reasons (see [Briefs in Kai's layout](#briefs-in-kais-layout-step-8)).

Preserve provenance: distinguish source observations, AI interpretations, generated instructions, and user edits.

### 9. AI behavior and quality expectations

- Request structured output with a defined contract, then validate it with Zod at runtime.
- Keep spoken dialogue separate from captions and other visible text.
- Do not fabricate missing speech, product capabilities, offers, reviews, or results. Mark uncertainty or missing information explicitly.
- Preserve the reference's useful structure while adapting demonstrations and claims to the selected product.
- When citing a product claim, keep its qualifiers, such as "in as little as 5 minutes" or "with continued use", and cite the claim that matches what the scene shows. An instant result must not cite a continued-use claim, and the story must not imply a benefit no claim covers, such as a problem scene that suggests the product fixes something it isn't claimed to.
- Carry every must-say line of the product version into the brief, in its talking points or filming directions (briefs don't suggest on-screen text), and stage the product's directions from their starting state, such as clean, dry skin. The brief page doesn't list the product's must-say lines, so an affiliate filming from the brief can't notice one is missing.
- Follow the product's own directions even where the reference used its product differently. If the reference's product replaced a step (patches *instead of* concealer) and the new product goes before that step (gel *before* makeup), change the script, not the directions. Check each spoken line against them too: a line delivered while the face must stay still becomes a voiceover. Apply must-avoid rules to every shot they cover. A rule about before and after shots covers every shot that shows the face, because each one is a before or an after.
- Follow the brief rules Kai approved on 2026-10-16 and run his nine checks on every generated eye gel brief before anyone sees it (see [Decided on 2026-10-16](#decided-on-2026-10-16)). The checks can scan for banned framing, such as tiredness, physical or structural claims and sales urgency, and for the required product facts. A banned word can also appear in an allowed instruction, such as "no smiling", so treat a match as a flag to review, not as proof of a violation. *Status on 2026-10-19:* generated briefs get product-driven flags, not the nine checks themselves (see [Briefs in Kai's layout](#briefs-in-kais-layout-step-8)).
- Keep the reference's structure and replace its framing with the brand's. A reference often frames under-eye bags as tiredness, and a close adaptation tends to copy that framing along with the structure; the hand-written sample brief did exactly that until 2026-10-16. The brief keeps the beats, pacing and proof shot, and uses the product's own framing.
- Write talking points, not a script: a direction for each point, with at most one short example line, and some points with no line. Kai rejected a brief whose beats each had about three 15–25-word quoted lines.
- Choose the angle that best fits the reference from the product's approved angles, and say why. Left to itself, Kai's Gem kept choosing the concealer angle.
- Validate that scene times are ordered and fall within the actual video duration.
- Treat AI timing estimates as estimates. Use media metadata and inspection when precision matters.
- Inspect fast cuts and brief captions with suitable sampling or additional frame extraction. Default video sampling can miss short events.
- Ensure the suggested lines can plausibly be spoken within the target duration.
- Separate observed source facts from explanations about why a hook or scene might be effective.
- Classify the hook, format, and production style only with the fixed lists in the [creative breakdown](#creative-breakdown), choosing `other` and describing it in the observation rather than inventing a value. Tie each "why it works" reason to the scenes that show it, or mark it as a whole-video reason such as pacing. A whole-video reason must still match what every scene records: one scene's fast cuts don't make the whole video fast.
- Present "why it works" as interpretation of the video's content. The model can't see how the video performed, so never state or imply views, sales, or engagement.
- Record model ID, prompt version, schema version, and relevant settings so outputs can be reproduced and compared.
- Keep model selection configurable behind a small provider boundary.

Zod validates the data's structure. Additional application checks are needed for factual grounding, scene timing, and brief usefulness.

Gemini is the initial provider because its video capabilities fit this workflow. Model superiority has not been established. A later evaluation can compare providers on representative videos without changing the product's core data contracts.

### 10. Scope boundaries

#### Include in the first useful version

- Workspace access and authorized file uploads.
- Reference analysis without a product.
- Reference library and reusable product profiles.
- Product-specific brief and shot-list generation.
- Side-by-side review and editing.
- Durable jobs with visible status and actionable failure messages.
- Saved brief versions, delivered as Google Doc links.

#### Defer unless requested or clearly necessary

- Importing from every social platform or accepting arbitrary inaccessible video URLs.
- Automatically creating finished videos, avatars, cloned voices, or replacement footage.
- Automated sending of messages to affiliates.
- Affiliate account management, payments, commissions, or campaign attribution.
- Billing subscriptions, extensive team administration, and complex approval hierarchies.
- Batch processing, advanced library search, and broad model-routing systems.
- Fine-tuning or training custom models.

The original aspiration was “any video.” Treat that as a direction for broader support, not a promise that the first version can ingest every platform, format, duration, or access-controlled link.

### 11. Implementation order

1. **Inspect the destination repository.** Read its instructions, identify existing work, and determine whether this is a new app or an addition. Do not assume a repository from the original conversation.
2. **Resolve and pin dependencies.** Verify the selected stable versions, runtime support, React Router deployment integration, and Workflow integration.
3. **Prove the deployment path.** Deploy a minimal React Router application with a workflow that writes and reads a Neon record. Verify the runtime and environment configuration.
4. **Define schemas and migrations.** Establish product, source analysis, brief, job, and permission boundaries before generating loosely structured AI output. Done on 2026-10-14 (see [Workspaces and data model](#workspaces-and-data-model)).
5. **Build the interface with labeled fixtures.** Support reference analysis and product adaptation as separate experiences. Fixture output must be visibly identified as sample data. Done on 2026-10-14 (see [Interface and sample data](#interface-and-sample-data-step-5)). On 2026-10-15 the [creative breakdown](#creative-breakdown) and the eye gel sample data were added from the [original request](#the-original-request). The owner's click-through review was planned next; the owner asked for step 6 on 2026-10-16.
6. **Connect Blob uploads and job status.** Verify an authorized upload, storage reference, job creation, and return-to-job experience. Done on 2026-10-16 (see [Uploads and analysis jobs](#uploads-and-analysis-jobs-step-6)).
7. **Implement actual video analysis.** Connect Gemini file ingestion, optional Sandbox preparation, structured extraction, validation, and persistence. The structured output includes the [creative breakdown](#creative-breakdown) and each scene's role. Done on 2026-10-16 without Sandbox preparation (see [Video analysis](#video-analysis-step-7)); frame extraction and reference screenshots remain open.
8. **Implement adaptation and editing.** Generate from the saved analysis and product facts, preserve revisions, and make individual scenes editable. Briefs follow Kai's layout and pass his nine checks before anyone sees them (see [Decided on 2026-10-16](#decided-on-2026-10-16)). Done on 2026-10-19 except the nine checks, which generated briefs get only as review flags (see [Briefs in Kai's layout](#briefs-in-kais-layout-step-8)).
9. **Implement delivery.** Deliver a selected brief version as a Google Doc link, with revocable access. This needs access to Beauty Co.'s Google Workspace. Until then, **Copy for Google Docs** puts the brief on the clipboard for pasting into a Doc (since 2026-10-19).
10. **Exercise recovery and realistic examples.** Fix failures that prevent a creator from obtaining a complete, usable brief.

If credentials are unavailable, complete the schema, interface, provider boundaries, and fixture-based development that can proceed independently. Clearly identify the remaining live integration work. Never present fixture output as a successful AI analysis.

### 12. Acceptance criteria and verification

The first useful version is complete when:

- A user can upload a supported video and receive a persisted transcript and scene breakdown without choosing a product.
- The analysis names the reference's hook type, format, and production style, and explains why it likely works, citing the scenes behind each reason.
- A user can create/select a product and generate an adapted brief from that saved analysis.
- The interface makes the original and adapted dialogue/visuals easy to compare and edit.
- The brief contains sufficiently specific talking points, shots, props, and editing directions for an affiliate to film it. An eye gel brief passes the nine checks in [Decided on 2026-10-16](#decided-on-2026-10-16).
- Changing products or revising a brief reuses the existing analysis unless reanalysis is explicitly requested.
- Processing continues independently of an open browser page, and the user can return to the current job status.
- Failed stages provide useful errors and can be retried without duplicating completed application records.
- Manual edits survive subsequent navigation and are preserved in version history.
- A user can deliver a selected brief version as a Google Doc link, and revoke access to it.
- Workspace assets, database records, job endpoints, and private media enforce appropriate access.
- The application is deployed with reproducible dependencies and documented environment setup.

Use meaningful checks for the actual risks: schema rejection, invalid AI output, media/file access, workspace isolation, job replay, transient API failure, duplicate callbacks, and version preservation. Include at least one real end-to-end test from uploaded video to a delivered Google Doc when credentials and a suitable video are available.

Evaluate a small representative set of videos when real references are supplied. Suggested dimensions are transcript accuracy, caption/shot coverage, timing fidelity, product grounding, affiliate usability, latency, and processing cost. Do not claim these qualities were already measured in the planning conversation.

### 13. Reference documentation

These are starting points. Verify the current documentation and supported releases when implementing.

- TypeScript: https://www.typescriptlang.org/docs/
- Zod: https://zod.dev/
- Effect: https://effect.website/docs/
- React Router modes: https://reactrouter.com/start/modes
- React Router releases: https://reactrouter.com/changelog
- React Router on Vercel: https://vercel.com/docs/frameworks/frontend/react-router
- Neon: https://neon.com/docs
- Gemini video understanding: https://ai.google.dev/gemini-api/docs/video-understanding
- Gemini current model guidance: https://ai.google.dev/gemini-api/docs/latest-model
- Workflow SDK setup: https://workflow-sdk.dev/docs/getting-started
- Workflow execution boundaries: https://workflow-sdk.dev/docs/foundations/workflows-and-steps
- Vercel Sandbox: https://vercel.com/docs/sandbox
- Vercel Blob private storage: https://vercel.com/docs/vercel-blob/private-storage
- Vercel Blob client uploads: https://vercel.com/docs/vercel-blob/client-upload
