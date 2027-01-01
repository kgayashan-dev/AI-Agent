# NEXORA AI ENGINEER

A local, offline-first AI software engineering app. It runs models on your own computer through Ollama (or another local backend), writes the files itself, tests the result in a real browser, and gives you a ZIP only when the checks pass. TypeScript, Node.js, Electron, React and Tailwind CSS.

## What it does

- **Talks normally.** Questions and creative requests get a plain reply. They never create a project.
- **Builds websites over several messages.** Your requirements are collected into one specification and one project. Every page, link, form, filter, cart and menu is then tried out in Chromium at desktop and phone size.
- **Changes existing projects.** The same folder is reused. A change that breaks a working site is undone.
- **Reports honestly.** A task ends as completed, incomplete, failed or cancelled. The app writes that result from recorded checks, not the model. Say `continue` to resume an unfinished one.
- **Other software.** Scripts and small programs are written through a tool loop and judged by the files on disk and the commands that ran. This is tested far less deeply than websites.
- **Stays local.** Offline by default. Models that Ollama runs remotely are blocked.

Operating modes: Chat, Ask, Plan, Agent, Autonomous and Review. Ask, Plan and Review cannot change files.

## Quick start

Requires Node.js 22.6 or later and [Ollama](https://ollama.com) with at least one model. `qwen2.5-coder:7b` is the one tested on a 16 GB Mac.

```bash
npm install
```

Browser testing needs Chromium once. Without it, websites can be written but never marked as completed.

```bash
npx playwright install chromium
```

```bash
npm run build
```

```bash
npm --workspace=@nexora/desktop run start
```

Check hardware and installed runtimes:

```bash
node packages/cli/dist/index.js doctor
```

## Tests

```bash
npm test
```

The live acceptance scenarios use a real model and take minutes. See [docs/acceptance](docs/acceptance/2026-12-31/README.md) for how to run them and for the recorded results.

## Good to know

- Generated projects are stored in `~/NEXORA-Workspace/Projects`, settings and conversations in `~/.nexora`.
- If the model fails twice on a stylesheet or script, NEXORA uses its own standard version and says so in the reply.
- New sites start from NEXORA's own stylesheet, in your colours. To restyle one by hand, change the design settings at the top of its stylesheet.
- A site made by an earlier version keeps its old look until you say `redesign this website`. Its text stays as it is.
- Add your own pictures with the picture button, by pasting, or by dropping them on the window (JPEG, PNG, WebP or GIF, up to 20 per message). The description you give decides where a picture goes, because the model cannot see it. Without a fitting picture, a site shows a generated pattern.
- Added pictures are stored in `~/NEXORA-Workspace/Asset-Library/photos`. They are redrawn first, which removes hidden data such as the location. Only pictures that a page shows are in the ZIP.
- To get a website like a picture of a page (a screenshot or a UI design), add it and choose **Design to follow**. NEXORA reads it with a local model that can see, shows you the sections, colours and texts it found, and builds only after you agree. You can correct the list in plain words first, for example "remove section 2". The result is similar, not an exact copy. This needs a model such as `qwen3.5:9b` (`ollama pull qwen3.5:9b`, about 8 GB).
- After the browser tests, NEXORA also measures how the pages look (contrast, text size, overlaps, blurred pictures and more) and lists what may look wrong. This never decides whether a site passes.
- Contact details on generated pages are made-up examples.
- Commands are confined by the operating system on macOS only. On Linux and Windows, commands that run project code always ask first.
- Known limits and open work: [docs/TECHNICAL_AUDIT.md](docs/TECHNICAL_AUDIT.md).
