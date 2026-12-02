# Demonstration video: production brief

## Hard requirements (Kiroween 2026 official rules, from the rules page read on 2026-12-02)

- Shorter than three minutes. Judges are not required to watch past three minutes, so the important part must come first.
- Shows the project working on the device it was built for: the admin UI in a desktop browser, and the Kiro IDE with the chats.
- Uploaded to YouTube and publicly visible. Link it on the Devpost submission form.
- No third-party trademarks and no copyrighted music or material unless you have permission. Use only original music or royalty-free music you are licensed to use, and do not show third-party logos on screen beyond what you can justify.

## Labelling (requirement R08.2 in this repository)

Any part that is simulated must say so on screen. See `docs/evidence/R08.2-demo-labeling-plan.md`.

- First five seconds: a card that reads "Scripted multi-chat run and simulated data. Not a live Kiro IDE session." Replace with the live-IDE wording only after the IDE test has been run and recorded.
- Terminal or script output: a small "simulated" caption in the corner.
- Admin UI: keep the "Public demo, read-only" banner in frame, or record from the local service and say the data is test data.
- End card: repeat the labelling and the repository link.
- Do not say "real multi-agent test" or "live end-to-end" for the scripted run.

## Format

- Resolution 1920 x 1080, 30 or 60 fps, MP4 (H.264), under 300 MB.
- English narration with English captions (SRT file included with the upload).
- Desktop capture only. Use a clean browser profile with no personal bookmarks or account names on screen.
- Hide the admin token. Do not show `.env` or any terminal line that prints a token. Use a demo token and rotate it afterwards.

## Script (target 2 minutes 40 seconds)

| Time | Scene | What is on screen | Narration (summary) |
|---|---|---|---|
| 0:00-0:15 | Label card, then the problem | Card from the labelling rule; a list of three AI chats with conflicting claims | Several AI chats on one codebase lose track of who owns what. |
| 0:15-0:35 | Join | Admin creates a single-use invitation; the chat joins and gets its own member record | Each chat joins as its own member, even when it uses the same model. |
| 0:35-1:10 | Work and owner | Issue board; owner accepts and submits; an approver reviews | Only the current owner can change an issue, and each change is checked in the database. |
| 1:10-1:40 | Handover | Takeover; the predecessor's write is refused with a clear error | After a handover, the old owner's later write is refused. |
| 1:40-2:05 | Proposals and approval | A member without permission files a proposal; the approver decides; the member cannot decide their own proposal | Permission changes need a human approver. |
| 2:05-2:30 | Kiro | Specs folder, steering file, hook file, dev-log entry | How Kiro was used: spec-driven development, steering, a hook, MCP, property tests. |
| 2:30-2:40 | End card | Repository link, public demo link, labelling | Scripted run and simulated data, with the paths to the evidence. |

## Production checklist

- [ ] Re-read `docs/submission/KIRO_WRITEUP.md` and check every claim against the screen.
- [ ] Record the scripted demo with `node scripts/e2e-demo.mjs` and the admin UI on the local service, or on the public demo.
- [ ] If the Kiro IDE test has been run, record the IDE part and change the first card to the live-IDE wording.
- [ ] Add captions (SRT) and the label cards.
- [ ] Check the total length is under three minutes in the final export.
- [ ] Upload to YouTube as public; copy the link into the Devpost form.
