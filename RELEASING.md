# Releasing HAGHS

This document describes the release flow. It builds on the branching model
in [`CONTRIBUTING.md`](./CONTRIBUTING.md): feature work lands on `dev` via
squash-merged pull requests, and `main` receives release PRs from `dev` and,
between releases, documentation merges by the maintainer (see "Roadmap between
releases").

## Overview

Before step 1, the maintainer checks the repository documents (README, ROADMAP,
changelogs, templates, `hacs.json`, `manifest.json`) against the code; factual
corrections go into a separate docs PR into `dev`.

1. Prepare the release on a `release/vX.Y.Z` branch cut from `dev`.
2. The maintainer tries exactly this code as a zip on a real system and gives the
   OK to the zip.
3. Merge that branch into `dev` via PR (squash merge). The full test runs for this code.
4. Merge `dev` into `main` through a release PR (merge commit, not squash) and
   publish the pre-release `vX.Y.ZbN` from `main`; announce it to beta testers.
5. After 3 days publish the stable release `vX.Y.Z` with the code of the last beta.

The maintainer gives an explicit OK twice: to the zip (step 2) and to each
publication (steps 4 and 5). Everything else, the merges into `dev` and the
release PR included, runs without further confirmation.

A publication also needs green checks on `dev`, a passed full test for exactly
this product code and a zip with exactly this product code. "Product code" is
everything under `custom_components/haghs/` except the version number.

## 1. Prepare the release branch

- Cut `release/vX.Y.Z` from the latest `dev`.
- Bump `version` in `custom_components/haghs/manifest.json` to `X.Y.Z`.
- Check that `custom_components/haghs/breaking_changes.json` has every monthly version of
  Home Assistant whose beta or release is out. Add a missing one from its release notes
  (section "Backward-incompatible changes"): the integrations, one sentence in English and
  German, the link. A version without such changes gets an empty list.
- Finish the changelog for this version: the `Unreleased` section at the
  top of `CHANGELOG.md` becomes `vX.Y.Z - <date>` (if no change added the
  section since the last release, create it first).
- Move the finished entries in `ROADMAP.md` from "Planned" to "Completed in
  vX.Y". The milestone `vX.Y.Z` is closed with the stable release (section "4. Stable release").
- Open a PR into `dev`. CI (Ruff, Pytest, Hassfest, HACS validation) must
  be green before merge.
- The full test covers the start and the update on the oldest supported, the
  current and, while there is one, the beta version of Home Assistant, the score
  against independently calculated values, the panel in light and dark on phone
  and desktop, and the bulk actions.

## 2. Release PR into main

- Open a PR from `dev` into `main`, titled `Release vX.Y.Z`.
- Merge with a **merge commit** (not squash) so the `dev` history stays
  intact on `main`.
- Never push to `main` directly; the branch ruleset rejects it anyway.

## 3. Pre-release (beta)

- A release gets a beta when the score, the detection, a write into Home
  Assistant or much of the interface changes. Small corrections go out without
  one, with the reason noted.
- A beta runs for 3 days, not longer. A correction means a new beta, which runs
  for at least 1 day.
- An error that users notice gets the label `bug` and the milestone `vX.Y.Z`;
  while it is open, there is no stable release.
- Publish a GitHub pre-release with tag `vX.Y.Zb1` on `main`.
  `manifest.json` already contains `X.Y.Z`; the release workflow verifies
  that the tag base fits the manifest version and allows the `bN` suffix.
- Pre-releases reach only users who opt in for the repository (off by
  default). The announcement for testers must explain both ways:
  - Home Assistant 2026.11 and later (built-in Marketplace): **Settings >
    Devices & Services > Marketplace**, the HAGHS device, enable the
    **Pre-release** entity (disabled by default) and turn it on. The
    Marketplace checks for new versions every 6 hours.
  - 2026.6 to 2026.10 (HACS): HAGHS in HACS, three-dot menu, **Redownload**,
    **Show beta versions**, pick the version, restart Home Assistant.

## 4. Stable release

- When the beta time is over and no `bug` is open in the milestone, publish
  `vX.Y.Z` (regular release, not marked as pre-release) with exactly the product
  code of the last beta.
- Draft the release notes from the changelog.
- The release workflow attaches the ZIP asset (`haghs.zip`, for manual
  installs) to the release automatically. The Marketplace and HACS install
  from the repository content.
- Afterwards: close the completed issues and the milestone `vX.Y.Z`, and
  post the announcement (community forum / Reddit).

## 5. Documentation-only release

The Marketplace shows the README of the installed or latest released
version, so a documentation fix reaches its users only with a release.

- Allowed only when `git diff vX.Y.Z..dev -- custom_components/` changes
  nothing but `version` in `manifest.json`. Code waiting on `dev` blocks it.
- Patch version (`vX.Y.Z+1`), no beta.
- Slim release check: CI green, link check (`tests/test_docs_layout.py` and
  every README/docs link after the merge into `main`), and a documentation
  audit of every changed statement. The product code is unchanged, so the
  passed full test of the last release still counts.
- Sections 1, 2 and 4 otherwise unchanged.

## Roadmap between releases

Every version commitment gets its milestone `vX.Y.Z` and a line under
"Planned" in `ROADMAP.md` when it is made, not at the release; the
milestones show the live state. `main` follows with the next release. While no
code waits on `dev` (`git diff origin/main..origin/dev -- custom_components/`
is empty), the maintainer can merge `dev` into `main` earlier (merge commit).

## Tag and version check

The release workflow checks the tag against the `version` field in
`custom_components/haghs/manifest.json`. The check runs after the release is
published: on mismatch the job fails and the `haghs.zip` asset is not
attached, but the release itself is already live. Verify the tag before
publishing.

- `v2.4.0` matches version `2.4.0`.
- `v2.4.0b1` matches version `2.4.0` (the beta suffix is allowed).
- `v2.4.1` against version `2.4.0` fails the check.
