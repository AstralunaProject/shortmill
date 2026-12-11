# Contributing

Bug reports and pull requests are welcome.

- Run `npm test` and `npm run typecheck` before opening a pull request. The tests render real videos with the bundled ffmpeg and take about 15 seconds.
- Changes to voices or caption timing: also run `npm run e2e:kokoro`, which downloads the Kokoro model and renders English and Portuguese samples into `out/`.
- Keep the REST and MCP interfaces compatible with short-video-maker. New fields are fine; renamed or removed ones break existing n8n workflows.
- When reporting a bad render, attach the request body and the output of `shortmill doctor`.
