# Video recording steps

This is the production procedure. The content, script, and labelling rules are in `VIDEO_BRIEF.md`. The result must be under three minutes, public on YouTube, and labelled where it shows simulated data.

## 1. Decide what is recorded

Choose one source before you start. Do not mix them without a label on screen.

- **Public demo** (read-only, simulated). Good for the admin UI tour. Label it.
- **Local service from the release package** (real service, your own test data). Good for the join, issue, and approval flow. Label the data as test data.
- **Scripted run** (`node scripts/e2e-demo.mjs`). Good for the terminal part. Label it as scripted and simulated.
- **Kiro IDE chats**. Only after the manual test in `docs/IDE_TEST_PROCEDURE.md` has been run and recorded. Until then, do not describe the IDE as the place where the join happened.

## 2. Prepare the environment

1. Create a clean Windows user profile, or a clean browser profile with no bookmarks, no accounts, and no personal tabs.
2. Set the screen to 1920 x 1080. Close notifications. Turn off system audio capture.
3. Start the service from the release package on `127.0.0.1:7820`, with a fresh database file (for example `data/video.sqlite`) and a demo token. Do not use the database `IDE test project` for the recording.
4. Keep the demo token out of frame. Put `.env` out of the capture window.
5. Run the scripted run once beforehand to confirm it finishes: `node scripts/e2e-demo.mjs`.

## 3. Capture

- Use OBS Studio (or any recorder that writes MP4 at 1920 x 1080, 30 or 60 fps).
- Record each scene separately (see the scene table in `VIDEO_BRIEF.md`). Keep each clip short, then assemble.
- Keep the mouse movement slow. Pause for one second after each click so the viewer can read the result.
- Record the narration separately (a clean microphone, a quiet room) or write the narration as captions only if you cannot record audio. Captions must be in English either way.

## 4. Labels to add (in the editor)

- First five seconds: the label card from `VIDEO_BRIEF.md`.
- Each scene that shows simulated or test data: a small caption in the lower left corner.
- End card: the repository link, the release link, and the public demo link (if it is live).

## 5. Export and upload

1. Export MP4, H.264, under 300 MB. Check the length: it must be under 3 minutes (180 seconds) in the final file.
2. Make an SRT caption file that matches the narration. Upload it with the video.
3. Upload to YouTube. Set the visibility to Public. Do not use unlisted or private, because the rules require public visibility.
4. Copy the YouTube link into the Devpost submission form.

## 6. Check before submitting

- [ ] Length under 3 minutes.
- [ ] Every simulated scene is labelled.
- [ ] No token, no `.env`, no personal account name on screen.
- [ ] No third-party logos or music without permission.
- [ ] The video plays in a private browser window (not logged in to YouTube) and shows the Public status.
- [ ] The narration and captions are in English.
