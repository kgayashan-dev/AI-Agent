# Technical audit and recovery, 31 December 2026

What was wrong with NEXORA's execution pipeline, what was changed, how it was tested and what is still open.
Test evidence is in [acceptance/2026-12-31](acceptance/2026-12-31/README.md).

## 1. The reported failure

The conversation: "Can you develop a web site?", then "Business, color is maroon and white, pages including home, about, services and contact, consist of interactive elements or forms too." NEXORA answered "Great! The website is now complete and verified" and later showed the same ZIP under the unrelated message "sssss".

Confirmed from the saved session and the disk: the archive held three generated pictures (1,622 bytes) and no HTML, CSS or JavaScript. The page code had only been printed in the chat. Repeating the conversation on the code as it stood before this work took 22.6 minutes and ended unfinished (`verified: false`), with script errors about `#category-filter` and `#product-container`, elements that belong to a shop.

### Root causes

| # | Cause | Where it was |
|---|---|---|
| 1 | The model decided which files to make and when it was finished. Printing code counted as progress. | `agent/orchestrator.ts` |
| 2 | The model's own closing text was shown as the result, so "complete and verified" needed no evidence. | `agent/orchestrator.ts` |
| 3 | ZIP integrity was treated as proof that the project was finished. | `tools/builtin.ts`, `artifacts/manager.ts` |
| 4 | Prompts contained shop examples ("AURORA", `product-1.svg`), which small models copied into other projects. | `agent/prompts.ts` |
| 5 | Requirements were re-guessed each turn. The specification was not the single source for files, checks and prompts. | `agent/spec.ts`, `models/router.ts` |
| 6 | HTML, CSS and JavaScript were written in separate calls with no agreed names, so ids did not match and repairs went round in circles. | `agent/deliverableScheduler.ts` |
| 7 | Scripts were "tested" with `node:vm` and a stub DOM. That is neither a sandbox nor a browser. | `agent/validator.ts` |
| 8 | The UI appended every old artifact to the end of the conversation when it reloaded. | `apps/desktop/src/App.tsx` |

Other defects found on the way:

- The desktop preload script never loaded (an ES module in a sandboxed preload), so Open Project, Save As and Reveal did nothing.
- `src/models` was ignored by git and had never been committed.
- The local API accepted requests from any web page (`Access-Control-Allow-Origin: *`).
- Cloud models installed in Ollama could be selected in offline mode.
- `nexora chat` started a new conversation for every line.
- A disconnected client left its task running, and cancelling left approvals waiting forever.
- An approval "remembered" for `npm install` also covered `npm install && anything`.
- `nexora setup` changed the default model even when the user declined to download it, and recommended the largest model that fits instead of one already installed.

### Defects that only live runs revealed

Each of these passed the checks of the moment and now has a regression test.

| Defect | Fix |
|---|---|
| The form's id was on the section around it, so the script failed | The id is moved to the form |
| Maroon headings on a maroon header | New readability check. The app corrects the colour and tests again without a model call |
| The phone menu did not open, or showed on desktop | New menu check. The app supplies the menu's rules and script |
| A second, dead contact form on the home page | Every form on every page is tested |
| An embedded Google map, or a frame around a missing picture | Such frames become a local picture, and remote ones are rejected by the static check |
| A button's only effect was a pop-up "Get Started Now button clicked!", and the test accepted it | Pop-ups that say nothing count as a dead button. A dead "Get started" or "Order now" button becomes a link, unless the user asked for ordering or booking: then it stays a failure |
| "Service 1 – Description of Service 1." on a finished home page | Filler text a visitor would read is a defect. In 94 pages generated earlier it was found in 37, among them shops announced as verified |
| "Write a file … to /Users/Shared/notes.txt" was answered as a question, with the claim that NEXORA has no file access | Recognised as work. A location outside every project is refused with an explanation |
| "Dark green" was recorded as "green" | Shades are kept |
| **False success:** the menu was cut off at the left edge of a desktop window and the site still passed. Only the phone width was measured. Found by looking at the screenshots | Text cut off at 1280 px fails the test. NEXORA's menu rules reset the margins |
| **False success:** "Business Logo" and "Detailed descriptions of our services." passed as content | Added to the filler rules |
| A working tip calculator was refused because the page had only 12 words | A page with several controls counts as content |
| "Add a section to the services page" changed the home page, because the pattern for page names never matched. The test did not check which page changed | Pattern corrected. The test now requires that the named page changes and the home page does not |
| The phone menu stayed invisible because the model's stylesheet used `visibility: hidden`. Ten repairs went to the script and the pages, none to the stylesheet | NEXORA's menu rules reset it, and a menu that cannot be used is repaired in the stylesheet first |
| The last colour fix was applied but never tested, because the repair loop had run out of rounds | Fixes made by the application no longer use up a round |
| A finished home page without `</body></html>` made all four pages look cut off and cost up to three model calls each | Missing closing tags are added when every block is closed. A page that stops halfway still fails |
| A calculator was reported as tested although nobody had checked its results | The reply says that the results were not checked |
| A busy computer made the browser test run out of time, and the app rewrote a good page | The test is repeated with more time before any file is blamed |

## 2. How it works now

```
message ─► intent (rules, model only as tie-break) ─► conversation: plain reply, no tools
                    │
                    ▼
          specification (built from the user's words, kept across turns)
                    │  enough known, or the user says go ahead
                    ▼
          one project folder + record ─► SitePipeline ─► browser test ─► ZIP ─► reply
                                            ▲   one file per step   │
                                            └── repair, max 3 tries ┘
```

| Part | File (`packages/core/src`) | Responsibility |
|---|---|---|
| Intent | `agent/intent.ts` | Decides what a message is. A model may break ties but can never start a project. |
| Specification | `agent/spec.ts` | Merges each message into pages, colours, features and files. Keeps the user's sentences and lists every default NEXORA chose. |
| Projects | `agent/projects.ts` | One folder and one record per project, with its task history. |
| Contract | `agent/site/contract.ts` | Element ids and reference behaviour shared by HTML, CSS and JavaScript. |
| Generation | `agent/site/pipeline.ts`, `generate.ts`, `normalize.ts` | One bounded model call per file, mechanical corrections, repair, restore after a failed change. |
| Checks | `agent/site/checks.ts`, `browser/qa.ts` | Files on disk, then real Chromium at 1280 px and 390 px. |
| Evidence | `agent/requirements.ts`, `agent/report.ts` | Status per requirement. The application writes the final reply from it. |
| Other software | `agent/toolLoop.ts` | Tool loop for non-website work, judged by files on disk and commands that really ran. |
| Packaging | `artifacts/zip.ts`, `artifacts/manager.ts` | ZIP from the exact project files, each entry hashed against its source, published only after verification. |

### Rules the application enforces

- **Completed** requires every required file, all static checks, all browser checks and, for a ZIP, matching hashes. Anything else is *incomplete*, *failed* or *cancelled*, and the reply lists what is outstanding.
- A check that did not run is `not_executed`, never passed. Without Chromium a website cannot be completed.
- The ZIP tool is not offered to the model. The application packages after verification.
- A change that cannot be verified is undone if the site worked before it.
- Filler text that an older project already contained is mentioned in the reply, not rewritten.
- For a visual change that no check can measure, the reply says that it was made but not independently confirmed.

### When the model fails

Generated sites are not always entirely the model's work. This is deliberate, and visible here:

- The navigation (markup, styles and script) always comes from the application, and text that cannot be read against its background is recoloured by it.
- The look of a new site comes from `stylesheet.ts`: design settings worked out from the requested colours, style and purpose, with calculated contrast, and base styles in a cascade layer. The model is asked only for rules about classes the base does not cover, or for a look the settings cannot express. A wish such as "modern animations" lets it decorate what the base covers, not change spacing or sizes. Its other rules are dropped, and it never sees or rewrites the base.
- A change of colours replaces the settings and redraws the generated pictures, without a model call. Other styling changes are added after the base. A site with a stylesheet from elsewhere, or from an earlier version, is still edited as a whole file.
- A request for a new look of the whole site moves a site from an earlier version to the base stylesheet (`redesign.ts`). Items of one kind become cards, text with one picture stands beside it, and NEXORA's own pictures are redrawn in the site's colours. This is done by rule, and a page whose words would change is left alone. If such a site looks wrong after another change, the reply mentions the option.
- If the model fails twice on the script or stylesheet, the third attempt uses known-good code from `contract.ts`, or the base stylesheet without added rules, and the reply names those files.
- Pictures are the user's own where one fits, otherwise generated SVG patterns in the site's colours. A pattern does not show the product or person it stands for.

### The user's own pictures

- The window redraws each picture (at most 1920 pixels wide, WebP; long page pictures keep up to 7000 pixels of height so that their text stays readable), which removes hidden data such as the location, and uploads it to the local library. The server accepts PNG, JPEG, WebP and GIF by content, up to 10 MB. A request names pictures by id, never by path.
- Pictures belong to the conversation and project they were added to. Nothing offers them to another project.
- No model sees a picture that goes onto a site. `pictures.ts` compares the description with the alternative text and file name on the page, and all words of the shorter one must occur in the longer one. A picture without a description can only become the top picture of the home page.
- A picture is copied into the project only when a page shows it. The reply names the pictures that were used and those that found no place.
- A request about nothing but pictures changes the pages without a model call.

### A picture of a page as the design

- A picture marked as a design is never part of the site. It is read once by a model installed on this computer that can see (`qwen3.5:9b` in the recorded runs). Models that run on a remote server are not used for this. Without a fitting model, NEXORA says so.
- `design.ts` turns the answer into a bounded description: at most 12 sections, each with one of 19 known layouts. Models name colours only roughly, so the exact ones are measured in the picture (`browser/picture.ts`). Text from the picture is treated as untrusted.
- NEXORA shows the description and waits. Corrections in plain words are applied by rule, and an instruction that fits nothing in the plan is named. Nothing is written to disk before the user agrees.
- `designPage.ts` builds the page, so the sections, their order and their counts do not depend on the coding model. That model only writes the texts. Titles, prices and the currency seen in the picture are kept. The script is the reference code.
- The page then goes through the same static checks, browser tests and packaging as every other site, plus one requirement: the sections of the design in the same order.
- Limits: where a tinted band covers more of the picture than the page itself, its colour can be taken for the page colour (seen with the restaurant design). The user sees the colours before the build and can correct them. One page per picture, one picture at a time. Fonts, spacing, icons and photos are not copied.

### How pages look

`appearance.ts` measures the finished pages at 1280 and 390 pixels: text at the edge, overlaps, faint or tiny text, small or unstyled controls, stretched or blurred pictures, long lines, uneven grids, plain links and flat headings. The result never changes whether a site passes. On a new site the model gets one attempt to correct serious findings in the stylesheet. It is kept only if every test still passes and fewer serious findings are left, otherwise the tested version is put back. What remains is listed in the reply.

## 3. Security

| Area | State |
|---|---|
| Tool calls | All go through `ExecutionBroker`: mode limits, path checks, command inspection, approval, audit log. |
| Commands | Listed routine commands run without asking, confined by macOS `sandbox-exec`: writes only in the project and temp folders, no credential files, no network except localhost, filtered environment. Everything else asks. |
| Generated websites | Run only in Chromium with its sandbox on, served from a loopback port, with all other network blocked. `node:vm` is used only to compile code for syntax errors, never to run it. |
| Local API | Bound to 127.0.0.1. Requests from browsers need a per-launch token that only the desktop window has. The Host header is checked. Only user-editable settings can be changed. |
| Offline policy | Models that Ollama runs remotely are blocked for chat and embeddings and never selected automatically. |
| NEXORA's own source | Never modified by a task. Without an open project the user is told to open one. |

Known limits:

- Confinement uses `sandbox-exec`, which exists only on macOS. On Linux and Windows, commands that run project code need approval instead.
- A command the user approves runs with the user's own rights, outside the confinement.
- Local programs running as the same user can call the API without a token. They could already read the same files.

## 4. How it is tested

| Level | What runs | Where |
|---|---|---|
| Unit | Intent, specification, command policy, ZIP and artifact rules, chat timeline | `intent.test.ts`, `core.test.ts`, `artifacts.test.ts`, `chatTimeline.test.ts` |
| Integration | Tests A to H with a scripted model. Disk, permission broker, ZIP code and Chromium are real | `acceptance.test.ts`, `acceptance.website.test.ts` |
| API | Access rules, settings whitelist, concurrent runs, disconnects | `packages/server/src/server.test.ts` |
| Live model | The scenarios in `scripts/acceptance/scenarios` | [Recorded runs](acceptance/2026-12-31/README.md) |
| Desktop | The real Electron window, driven by `scripts/acceptance/desktop-check.mjs` | By hand, not part of `npm test` |

The good and bad example shops in `core.test.ts` guard the browser test itself: a correct shop must pass, and broken filters, wrong cart totals, missing controls and an unimplemented checkout must each fail.

## 5. Technical debt

- The desktop window has automated tests for its timeline and diff logic only. Clicking through the window is done with `desktop-check.mjs`, by hand.
- After a refused file change the website pipeline tries again, so the same question can come up to three times. "Deny and stop the task" ends it at once.
- Specification parsing is mostly English, with basic Sinhala support. Other languages get model-written questions but weaker extraction.
- `requirements.ts` reports on websites in detail, on other software only at file level.
- Browser checks measure function, readability and overflow. The appearance check finds measurable flaws only. Nothing judges whether a design looks good, or whether a picture shows what its description says. The base stylesheet was judged by eye, on sample pages and recorded runs.
- There are no installers.
- Small models vary from run to run. The same request can pass at once, need repairs or end as incomplete. No success rate has been measured.
- The VS Code extension was exercised against a stand-in server only, not inside VS Code.
- Multi-agent mode reports its files honestly, but their behaviour is not tested.

## 6. Roadmap

See [DEVELOPMENT_PROGRESS.md](../DEVELOPMENT_PROGRESS.md#roadmap). Model comparison (P4) and deeper work on existing repositories (P5) have not been started.
