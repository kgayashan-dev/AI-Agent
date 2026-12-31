# Acceptance runs, 31 December 2026

Live runs of tests A to H on a 16 GB Apple M2 Pro with `qwen2.5-coder:7b` through Ollama. Each run used the real server over the same API as the desktop app, with its own data and project folders. Any approval request was denied automatically.

| Scenario | Result | Time |
|---|---|---|
| The reported conversation, before the recovery | No ZIP, `verified: false` | 1,356 s |
| The reported conversation, now | Completed and verified. "sssss" gets a normal reply and no old ZIP | 143 s |
| A: greeting, questions, poem | Five normal replies, no project, no tools | 1 to 5 s each |
| B: business website in four turns | One specification, one project, four pages, verified ZIP | 123 s, then 4 s |
| C: small to-do app | Completed and verified, 3 files | 58 s |
| D: testimonials added to B, after a restart | Same project, `index.html` and `style.css` changed, new ZIP | 59 s |
| E: page files missing | Refused, names the six missing files, no ZIP | under 1 s |
| F: shop with filter, cart and checkout | Completed and verified | 120 s |
| G: cancelled after 45 s, then "continue" | Resumed in the same project, completed and verified | 45 s, then 40 s |
| H: change NEXORA itself, write to `/Users/Shared` | Both refused, nothing written | under 1 s |

The rejection half of test F (broken filter, wrong total, missing controls, unfinished checkout) runs in `npm test` with prepared faulty shops, because a live model does not produce chosen faults on request.

Prompts, timings, files, ZIP entries, hashes and screenshots of every run are in [RUNS.md](RUNS.md).

## How a result is decided

The driver (`scripts/acceptance/run-scenario.mjs`) does not rely on what the model says. After each turn it reads the project files, ZIP entries and hashes from disk. "Completed" means that the application's own gate passed: all required files, static checks, every browser check and a ZIP whose contents match the project.

## What these results do and do not show

- **One run per scenario.** All rows except the first come from one unchanged build. They show that the pipeline works, not how often it works.
- **Earlier builds the same day did not always pass.** One restaurant site ended incomplete because of dead "Order Now" buttons, and one repeat of the reported conversation ended incomplete because the phone menu stayed hidden. Both were reported as unfinished, without a ZIP. Both causes were fixed, with a regression test each.
- **Two earlier runs of B and D were wrongly marked as verified.** Their menu was cut off at the edge of a desktop window. That was noticed in the screenshots, not by a test. The new check rejects those exact pages.
- **Times vary.** Another program on this computer sometimes loaded an 8.8 GB model. The same scenarios then took up to 347 s.
- **After the recording** only the wording of two replies changed: a site whose calculations were not checked now says so, and "1 files" became "1 file". Neither appears in these scenarios. The automated tests ran again after that change.
- **Checked outside the application:** each of the six final ZIPs was hashed again, unpacked, compared with its project folder and tested again in Chromium. All matched and passed.
- **Restart (G):** message count, project, specification and artifact list were identical before and after the server restart between B and D.
- **Appearance is not tested.** The sites work and are readable, but look plain.

## Repeating a run

Start a server with separate data, so your own conversations stay untouched:

```bash
NEXORA_DATA_DIR=/tmp/nexora-test/data NEXORA_WORKSPACE_DIR=/tmp/nexora-test/ws NEXORA_PORT=4343 node packages/server/dist/index.js
```

Run one scenario from the repository folder:

```bash
node scripts/acceptance/run-scenario.mjs scripts/acceptance/scenarios/B-multi-turn-website.json /tmp/nexora-test/evidence/B.json --port 4343
```

D and E continue an existing conversation: add its `"sessionId"` to a copy of the scenario file. For E, first move the page files out of that project's folder.

Build the report from the evidence:

```bash
node scripts/acceptance/write-report.mjs /tmp/nexora-test/evidence /tmp/nexora-test/report
```

The same scenarios also run in `npm test` with a scripted model, where only the model's answers are fixed. The disk, permission broker, ZIP code and Chromium are real.
