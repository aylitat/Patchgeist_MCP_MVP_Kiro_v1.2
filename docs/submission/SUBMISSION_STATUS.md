# Kiroween 2026 submission: rules and status

Source for the rules: `https://kiroween.devpost.com/rules`, read on 2026-12-02 (the page says it was last updated 2026-11-16). This file summarises the rules that apply to Patchgeist and lists what is still to do. If the official page differs from this summary, the official page wins.

## 1. Dates

| Item | Date |
|---|---|
| Registration period | 2026-10-13 to 2026-12-04, 2:00 pm Pacific |
| Submission period | 2026-10-30 to 2026-12-04, 2:00 pm Pacific. No extensions. Late submissions are not accepted. |
| Judging period | 2026-12-16 to 2027-01-29 |
| Winners announced | About 2027-02-03 |

Pacific 2:00 pm on 2026-12-04 is 6:00 am on 2026-12-05 in Beijing (UTC+8).

## 2. Eligibility and project rules

- Individuals, teams of up to three, or organisations may enter.
- The project must be newly created after the submission period starts (2026-10-30). Patchgeist's first commit is 2026-11-16. There is no migrated code. "v1.1" is a document version label only.
- Standard frameworks and libraries are allowed. Any other pre-existing code must be disclosed. None is known.
- The project must work on the platform it is meant for and match the video and the text.
- Third-party SDKs, APIs and data must be used under their terms. This applies to GSAP (see `docs/evidence/T09-release-check.md`, section 3).

## 3. Submission requirements

| Requirement | Status |
|---|---|
| A working project built with Kiro, in one category | Built with Kiro IDE. Category not chosen yet (see section 5). |
| A URL to a functional application, with test credentials if needed, and testing instructions | Public demo not live yet (HTTP 404 at the last check). Release package exists. Instructions: `docs/submission/TESTING_FOR_JUDGES.md`. |
| Testing access free of charge until judging ends | The demo is read-only. The release package requires the judge to run it locally or on a host. **Decide before submitting** how judges reach a working instance. |
| Text description of features and functionality | English draft: `docs/submission/PROJECT_DESCRIPTION.md`. |
| Demonstration video under three minutes, shows the project on its device, public on YouTube, no third-party trademarks or unlicensed music | Not recorded. Brief: `VIDEO_BRIEF.md`. Steps: `VIDEO_RECORDING.md`. |
| A public GitHub repository, not GitLab or Bitbucket, with an open-source license detectable and visible in the About section | Repository is public (checked). MIT license file is in the repository. **Check the About section shows the license.** |
| The `/.kiro` directory at the repository root, not in `.gitignore` | Done. `.gitignore` does not list `.kiro`. |
| Category and bonus category | Not chosen. See section 5. |
| Write-up on how Kiro was used (IDE, CLI, Web, Crew; custom agents; hooks; spec-driven development; steering; MCP; property-based testing; powers) | English draft: `docs/submission/KIRO_WRITEUP.md`. It states what was not used. |
| Language: English for all materials, or an English translation | Description, write-up, video brief and testing notes are in English. The repository's own README and design docs are in Chinese. Judges may read them; the Devpost text must stand alone. |

## 4. Judging

- Stage one is pass or fail: the idea must reasonably fit the theme and reasonably use Kiro.
- Stage two scores five equally weighted criteria, each out of 10: potential impact, technological implementation, design, innovation, and presentation.
- Technological implementation asks how thoroughly Kiro was used, and whether a variety of Kiro tools were used with impact. The write-up answers this directly, so every claim in it must match the repository.

## 5. Decisions needed from you

1. **Category.** Costume Contest fits the Halloween admin UI and the rule that asks for "a haunting user interface that's polished and unforgettable". Resurrection, Frankenstein and Skeleton Crew do not fit as well. Skeleton Crew would also need two application folders.
2. **How judges test.** Options: (a) a hosted instance of the service with a judge token and written instructions, (b) the release package plus `TESTING_FOR_JUDGES.md`. Option (b) needs judges to run Node 24 locally. Option (a) needs a server you control.
3. **Bonus prizes.** Optional ones that need extra work: a blog post that says it is written for Kiroween 2026, or a social post with `#KiroweenHackathon26` at the start. Neither is required.
4. **Student or startup bonuses** apply only if they are true for you. Do not claim them otherwise.

## 6. Remaining work

| # | Item | Owner | State |
|---|---|---|---|
| 1 | Confirm the Pages deployment. The demo URL returned HTTP 404 at the last check. | You (check Actions) | Open |
| 2 | Run the demo test plan and record results: `DEMO_TEST_PLAN.md`. | You, then me on request | Open |
| 3 | Run the Kiro IDE two-chat test: `docs/IDE_TEST_PROCEDURE.md`. Record the result in `docs/evidence/`. | You (needs the IDE) | Open |
| 4 | Confirm the Kiro hook appears in the Hooks panel. | You | Open |
| 5 | Record the video following `VIDEO_BRIEF.md` and `VIDEO_RECORDING.md`. Upload to YouTube as public. | You | Open |
| 6 | Re-read the write-up. Keep only claims that are true of the repository. | Both | Open |
| 7 | Choose the category (section 5). | You | Open |
| 8 | Decide how judges reach a working instance (section 5). | You | Open |
| 9 | Check the GitHub About section shows the MIT license. | You | Open |
| 10 | Fill the Devpost form: title, description, category, video URL, repository URL, demo URL, testing instructions. | You | Open |
| 11 | Optional bonus material (blog, social post). | You | Optional |
| 12 | Check the Linux Actions runs for `v0.1.1`: `Release package` passed (the release exists). Confirm `Public demo (GitHub Pages)` passes. | You | Open |

## 7. Done

- Public, read-only demo built from simulated data; workflow `pages.yml` (needs Pages Source = GitHub Actions; the source is saved).
- Release workflow and package: `release.yml`, tag `v0.1.1`, release exists.
- English submission drafts: description, write-up, video brief, testing notes.
- Build guide: `docs/BUILD.md`.
- Property-based tests (132 tests pass), one Kiro hook added, `cross-spawn` vulnerability fixed.
- CI fix for web dependencies applied to both workflows (`npm ci --prefix web`). The release run succeeded; the Pages run is not yet confirmed (see section 6).
