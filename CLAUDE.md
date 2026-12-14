# 3D-hydrology

A 3D web map of where rain goes in Israel and its neighbours. `pipeline/` (Python) derives a stream network from the Copernicus DEM on an EPSG:2039 grid and writes it with a point-to-segment lookup; `web/` (TypeScript, MapLibre) drapes it on 3D terrain and traces any point to its sea. The design is `docs/designs/3d-hydrology.md`; decisions are in `docs/brain/DECISIONS.md`; terms are in `GLOSSARY.md`. Read all three before changing anything.

## Commands

```bash
bash .factory/check.sh                                                # the gate: everything below
cd pipeline && uv run ruff check . && uv run mypy && uv run pytest    # pipeline
cd pipeline && uv run hydro3d fixture --out ../web/public/fixture     # synthetic data, offline
cd pipeline && uv run hydro3d build --out ../web/public/data          # real data; needs the network unless .cache/ is filled
cd pipeline && uv run pytest -q -m slow                               # checks on the output of a real build
cd web && npm run check                                               # typecheck, colour lint, tests, build
cd web && npm run dev                                                 # reads public/data, else public/fixture
cd web && npm run verify:data                                         # contract checks on public/data; fails on synthetic data
cd web && npm run build && npx vite preview --port 4173               # the site as deployed
cd web && npm run verify:site -- http://127.0.0.1:4173/               # headless Chromium on a served site
```

The gate is offline and reads only the fixture. `verify:data` and `verify:site` are outside it; `pages.yml` runs the gate with the real data present, then both.

## Invariants

- Hydrology is computed on the EPSG:2039 grid. Everything handed to the web app is EPSG:4326, `[lng, lat]`. Conversions use `always_xy=True` at a named boundary.
- Lengths, areas and tolerances are metric, from the pipeline. The web app does no metric geometry and never measures in degrees.
- The network is a forest: `next` chains end at an outlet, upstream area never decreases downstream, destination is constant along a chain.
- The map, the trace and the numbers read the same files. The binary layouts in the design's "Data contract" are the interface: change the doc, the Python writer, the TypeScript reader and the contract test together.
- Validation uses data the network was not built from. Stream burning stays off until a spatial hold-out exists.
- No govmap data is fetched, stored or shipped; the app only links to it.
- Colours come from Cartowolf tokens (`web/src/design/`, copied from `Zeevmala/factory/design`). No hand-written colours; the colour lint enforces it.
- No API keys in the web app. Its only external service is the keyless AWS Terrarium terrain tiles.
- No data or credentials in git. Pipeline outputs are release assets. Synthetic data is labelled on screen and never deployed.
- Interface text exists in Hebrew and English. Names from data reach the page through `textContent`.

<!-- factory:start -->
## Factory

This repo is built by a design-gated factory. Humans approve designs and merge pull requests. Unattended runs build one ticket at a time and give it a first review.

- Approved designs live in `docs/designs/`, indexed by `docs/designs/SITEMAP.md`. A ticket implements one slice of one design and links it.
- EGM artifact directory: docs/designs/drafts
- The gate is `bash .factory/check.sh`.
- Ticket labels: `needs-triage`, `needs-info`, `ready-for-agent`, `agent-in-progress`, `in-review`, `ready-for-human`.

### Brain
Shared context lives in the factory repository's `brain/` (unattended runs get a copy in `.factory-run/brain/`); this project's own is `docs/brain/`.
- Read `brain/FACTS.md`, `brain/PRINCIPLES.md`, `brain/STACK.md` and the playbook for your role before any task, and `docs/brain/DECISIONS.md` and `docs/brain/lessons/` before changing this project. Search the decisions and lessons for the ticket's key terms before you design anything. Unattended runs also get `.factory-run/decisions-current.md` (decisions in force) and `.factory-run/lessons-index.md` (one line per lesson), compiled from these files at the start of the run.
- Never overwrite a brain entry. Add a new dated entry that says what it replaces: `(replaces YYYY-MM-DD)`, plus that entry's opening words when the date has more than one. Replace a shared decision from this project only when the ticket asks for it.
- Always date: entries start with `YYYY-MM-DD`; new lesson files are named `docs/brain/lessons/YYYY-MM-DD-issue-N.md` and start with YAML frontmatter (`date`, `ticket`, `tags`).
- State facts about the owner or the project only if they are in `brain/FACTS.md` or provable from the code. Otherwise leave them out.

### Always
- Write the failing test before the code that makes it pass.
- Run the gate commands and report what they printed before saying anything passes.
- Use the terms in `GLOSSARY.md` for names. Keep changes inside the ticket.

### Ask first
In a session with a person, ask. In an unattended run, write the question to `.factory-run/BLOCKED.md` and stop.
- Adding or upgrading a dependency the design does not name.
- Changing a public interface, a database schema, or a data format.
- Anything the ticket and the design disagree about.

### Never
- Edit `.github/` or `.factory/` from an unattended run.
- Weaken or delete a test, lint rule or type check to get to green.
- Commit credentials, `.env` files, model weights or data files.
- Push to the default branch or merge a pull request.
<!-- factory:end -->
