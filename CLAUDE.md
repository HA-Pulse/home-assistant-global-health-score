# HAGHS: notes for developers and coding agents

Read `HAGHS_PHILOSOPHY.md` (vision and alignment) and `DEVELOPMENT_GUIDELINES.md`
(coding rules) before changing code. `ARCHITECTURE.md` shows how the parts fit together and how to
add a check. `CONTRIBUTING.md` and `RELEASING.md` describe the
full workflow.

## Repository facts
- Integration code lives in `custom_components/haghs/`, tests in `tests/` (pytest,
  dependencies in `requirements_test.txt`).
- CI runs Ruff (`ruff check`, `ruff format --check`), Pytest with the coverage limits
  in `.github/workflows/ci.yml`, hassfest and HACS validation.
- The runtime is local-only: no outbound network calls and no external APIs.
- User-facing text belongs in `strings.json` and `translations/*.json`, never
  hardcoded in Python.
- Verify Home Assistant APIs against the current HA Core documentation and check the
  HA release notes (https://www.home-assistant.io/blog/) for breaking changes before
  relying on config flows, coordinators, entity platforms or selectors. If something is
  not possible in Home Assistant, say so and describe the workaround.

## Workflow
- Branch from `dev` (`feat/*`, `fix/*`, `chore/*`, `release/*`). Every change lands via a
  pull request into `dev` (squash merge). `main` changes with a release (merge commit from
  `dev`); a documentation merge between releases is done by the maintainer. Never push to
  `dev` or `main` directly.
- The maintainer tries every change as a zip on a real system. After their OK to the zip the
  pull request goes into `dev` once CI is green; the merge needs no OK of its own. A change
  that users cannot notice (tests, tooling, documentation) needs no zip.
- Every new product code on `dev` gets the full test on the test instance. What it finds is
  fixed before anything else.
- Publishing a beta or a stable release needs the maintainer's explicit OK. A beta runs for
  3 days; see `RELEASING.md`.
- Roadmap: when the maintainer commits something to a version (issue comment, decision in
  a session, planning card), set the milestone `vX.Y.Z` on its issue and add one line under
  `ROADMAP.md` "Planned" > `vX.Y` (issue number and one sentence of benefit) in a docs PR
  into `dev` in the same session; one PR may carry the decisions of a day. Moved means the
  line and the milestone move; declined means an entry under "Declined" with the reason.
  At the release the finished lines move to "Completed in vX.Y" (see `RELEASING.md`).
- Update the active changelog for the next release in the same PR.
- `README.md`, `HAGHS_PHILOSOPHY.md` and `DEVELOPMENT_GUIDELINES.md` are maintained by the
  owner; propose changes instead of committing them.
- Write GitHub comments and community responses in English.
