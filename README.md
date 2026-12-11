# shortmill

**Text in, captioned vertical video out.** Send a few lines of text and get back a TikTok / Reels / Shorts video with a natural voice, word-by-word animated captions, background footage and music. It runs on your own machine, it's free, and you can drive it over a REST API, MCP or the built-in web page.

shortmill is a maintained, drop-in successor to [short-video-maker](https://github.com/gyoridavid/short-video-maker), which its author has archived. It accepts the same requests on the same endpoints and exposes the same MCP tools, so existing n8n workflows and agents keep working. The renderer underneath is new: ffmpeg in place of Remotion and headless Chrome.

<p align="center">
  <img src="docs/demo.gif" alt="A short rendered by shortmill: narration with word-by-word captions over moving footage" width="300">
</p>

```bash
docker run -it --rm -p 3123:3123 -e PEXELS_API_KEY=your_key ghcr.io/astralunaproject/shortmill
```

Open http://localhost:3123 and make a video, or point your n8n workflow or MCP client at it.

## Why it exists

short-video-maker showed that a free, local "faceless video" generator is something a lot of people want. Its issue tracker also shows where people got stuck. Each of those problems has a fix in shortmill:

| Problem in short-video-maker | What shortmill does instead |
| --- | --- |
| Remotion + headless Chrome needed several GB of RAM and crashed on small servers | Renders with ffmpeg. No browser and no Remotion licence |
| whisper.cpp had to be compiled at install time, which broke on Windows | Nothing to compile; Windows, macOS and Linux all run in CI |
| Captions sometimes showed phonetic spellings instead of your text | Captions always show your exact words, timed by the voice model itself |
| English only | Kokoro voices in English, Brazilian Portuguese, Spanish, French, Italian and Hindi, plus any OpenAI-compatible TTS |
| Pexels searches failed with HTTP 500 | Uses the Pexels v1 API without the parameter that triggered the 500, and retries with fallback terms |
| A failed render stayed "processing" forever | Status turns `failed` and carries the reason |
| No way to use your own footage | Each scene can take its own video or image (URL or local file), or pick clips from a local folder |
| No silent mode | Set `voice: "none"` for music-only videos with captions |
| Path traversal on `/api/tmp` and `/api/music` | Only known files are served |
| Downloads stalled on large files | Videos are streamed with HTTP range support |

## Quick start

### Docker (recommended)

```bash
docker run -it --rm -p 3123:3123 \
  -e PEXELS_API_KEY=your_key \
  -v shortmill-data:/data \
  ghcr.io/astralunaproject/shortmill
```

The image already contains the voice model, the music, ffmpeg and espeak-ng, so the first video doesn't wait on downloads. A [docker-compose.yml](docker-compose.yml) is included.

The Pexels key is optional and free ([get one here](https://www.pexels.com/api/)). Without it, scenes use your own footage or a plain background.

### npm

```bash
npx shortmill
```

You need Node.js 20.10 or newer. ffmpeg is bundled through `ffmpeg-static`. The English voices work out of the box. The other languages also need `espeak-ng` on your PATH (`apt install espeak-ng`, `brew install espeak-ng`, or the Windows installer from the espeak-ng releases). The voice model (about 90 MB) downloads on first use; run `npx shortmill warmup` to fetch it ahead of time.

Run `npx shortmill doctor` to check what's installed and configured.

## Make a video

### REST

```bash
curl -X POST localhost:3123/api/short-video \
  -H 'content-type: application/json' \
  -d '{
    "scenes": [
      { "text": "Octopuses have three hearts.", "searchTerms": ["octopus", "ocean"] },
      { "text": "Two pump blood to the gills, one to the rest of the body.", "searchTerms": ["coral reef"] }
    ],
    "config": { "voice": "af_heart", "music": "chill", "captionPosition": "bottom", "paddingBack": 1500 }
  }'
# -> { "videoId": "cm4x..." }

curl localhost:3123/api/short-video/cm4x.../status
# -> { "status": "processing", "progress": 0.42, "stage": "rendering" }  ...then "ready"

curl -o short.mp4 localhost:3123/api/short-video/cm4x...
```

### MCP

shortmill speaks both MCP transports:

| Transport | URL |
| --- | --- |
| Streamable HTTP (current) | `http://localhost:3123/mcp` |
| HTTP + SSE (what short-video-maker used) | `http://localhost:3123/mcp/sse` |

Tools: `create-short-video`, `get-video-status`, `list-voices`, `list-music-tags`.

For desktop clients that only speak stdio, bridge with [mcp-remote](https://www.npmjs.com/package/mcp-remote):

```json
{
  "mcpServers": {
    "shortmill": { "command": "npx", "args": ["-y", "mcp-remote", "http://localhost:3123/mcp"] }
  }
}
```

In **n8n**, use the *MCP Client Tool* node with `http://<host>:3123/mcp/sse` (or `/mcp` with the HTTP Streamable option), or the HTTP Request node against the REST API. Workflows built for short-video-maker work without changes.

### Command line

```bash
shortmill render input.json -o short.mp4
```

`input.json` is the same body you would POST to `/api/short-video`. The captions are written next to the video as `short.srt`.

### Web page

http://localhost:3123 has a small editor for scenes and settings, plus a list of your videos with progress, preview and download.

## Request reference

### Scene

| Field | Description |
| --- | --- |
| `text` | What the voice says, and what the captions show. |
| `searchTerms` | Keywords for the background footage. Used for Pexels and for matching file names in `LOCAL_VIDEOS_DIR`. |
| `video` | Optional. This scene's own background: an http(s) URL, or a path inside `LOCAL_VIDEOS_DIR`. |
| `image` | Optional. A still image (URL or local path) shown with a slow zoom. |
| `durationMs` | Optional. Minimum scene length. Required for a scene with empty text. |

### Config

| Field | Description | Default |
| --- | --- | --- |
| `voice` | Voice id from `GET /api/voices`, or `none` for no narration. | `af_heart` |
| `music` | Music mood from `GET /api/music-tags`. | random |
| `musicVolume` | `muted`, `low`, `medium`, `high` | `high` |
| `captionPosition` | `top`, `center`, `bottom` | `center` |
| `captionBackgroundColor` | Colour of the highlight behind the spoken word. Any CSS colour. | `blue` |
| `captionTextColor` | Caption text colour. | `white` |
| `captions` | `false` turns captions off. | `true` |
| `orientation` | `portrait` (1080×1920) or `landscape` (1920×1080) | `portrait` |
| `paddingBack` | Milliseconds of video after the narration ends. | `0` |
| `speed` | Speaking speed, 0.5 to 2. | `1` |

## API

| Method | Path | |
| --- | --- | --- |
| `POST` | `/api/short-video` | Queue a video. Returns `201 { videoId }`. Bad input returns `400 { error, message, missingFields }`. |
| `GET` | `/api/short-video/:id/status` | `{ status: "processing" \| "ready" \| "failed", progress, stage, error }` |
| `GET` | `/api/short-video/:id` | The MP4, with HTTP range support. |
| `GET` | `/api/short-video/:id/captions.srt` | The captions as SRT. |
| `DELETE` | `/api/short-video/:id` | Delete a video. |
| `GET` | `/api/short-videos` | All videos and their status. |
| `GET` | `/api/voices` | Voice ids (`/api/voices/details` adds language and gender). |
| `GET` | `/api/music-tags` | Music moods. |
| `GET` | `/health` | `{ status: "ok", version }` |

If `API_KEY` is set, `/api` and `/mcp` require it as `Authorization: Bearer <key>`, `X-API-Key: <key>`, or `?key=<key>` (for SSE clients that can't send headers).

## Voices and languages

| Language | Voices | Needs espeak-ng |
| --- | --- | --- |
| American English | 20 (`af_*`, `am_*`) | no |
| British English | 8 (`bf_*`, `bm_*`) | no |
| Brazilian Portuguese | `pf_dora`, `pm_alex`, `pm_santa` | yes |
| Spanish | `ef_dora`, `em_alex`, `em_santa` | yes |
| French | `ff_siwis` | yes |
| Italian | `if_sara`, `im_nicola` | yes |
| Hindi | `hf_alpha`, `hf_beta`, `hm_omega`, `hm_psi` | yes |

The voices come from [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) running on the CPU. shortmill uses the timestamped export of the model, so every caption word is placed where the voice actually says it, with no speech-recognition pass.

To use a hosted voice instead, set `TTS_PROVIDER=openai`. This works with OpenAI and with any server that implements `/v1/audio/speech` (Kokoro-FastAPI, OpenedAI-Speech, LocalAI, and others). Captions for those voices are timed with a local Whisper model, or by the audio's pauses if you set `WHISPER_MODEL=none`.

## Configuration

All settings are environment variables. The names that short-video-maker used still work.

| Variable | Description | Default |
| --- | --- | --- |
| `PORT` | HTTP port | `3123` |
| `HOST` | Bind address | `0.0.0.0` |
| `PEXELS_API_KEY` | Free key for stock footage | none |
| `API_KEY` | Require this key on `/api` and `/mcp` | none |
| `DATA_DIR_PATH` | Videos, jobs, models and music | `~/.shortmill` (`/data` in Docker) |
| `LOCAL_VIDEOS_DIR` | Folder of your own clips. Scenes pick a clip whose name or folder matches a search term. | none |
| `ALLOW_REMOTE_MEDIA` | Let scenes download `video`/`image` URLs | `true` |
| `CONCURRENCY` | Videos rendered at the same time | `1` |
| `LOG_LEVEL` | `debug`, `info`, `warn`, `error` | `info` |
| `TTS_PROVIDER` | `kokoro`, `openai` or `none` | `kokoro` |
| `KOKORO_MODEL_PRECISION` | `fp32`, `fp16`, `q8`, `q4`, `q4f16` | `q8` |
| `KOKORO_MODEL` | Hugging Face id of the Kokoro ONNX model | `onnx-community/Kokoro-82M-v1.0-ONNX-timestamped` |
| `OPENAI_TTS_BASE_URL` | Base URL for `TTS_PROVIDER=openai` | `https://api.openai.com/v1` |
| `OPENAI_TTS_API_KEY` | Key for it (falls back to `OPENAI_API_KEY`) | none |
| `OPENAI_TTS_MODEL` | TTS model name | `gpt-4o-mini-tts` |
| `OPENAI_TTS_VOICES` | Comma-separated voice list to offer | OpenAI's voices |
| `WHISPER_MODEL` | Whisper used to time captions for non-Kokoro voices. short-video-maker names (`base.en`, `medium.en`...) map to ONNX models; `none` turns it off. | `base` |
| `MODELS_DIR` / `MUSIC_DIR` | Where models and music are kept | inside `DATA_DIR_PATH` |
| `FFMPEG_PATH` / `ESPEAK_PATH` | Use a specific ffmpeg or espeak-ng binary | bundled ffmpeg, `espeak-ng` |

## Moving from short-video-maker

Change the image name or the npm package and keep everything else. The details are in [docs/MIGRATION.md](docs/MIGRATION.md). In short:

| short-video-maker | shortmill |
| --- | --- |
| `gyoridavid/short-video-maker:latest-tiny` | `ghcr.io/astralunaproject/shortmill` |
| `npx short-video-maker` | `npx shortmill` |
| `/mcp/sse`, `/mcp/messages` | same, plus `/mcp` (Streamable HTTP) |
| `POST /api/short-video` and the other REST routes | same paths, same bodies, same answers |
| `~/.ai-agents-az-video-generator` | `~/.shortmill`, or set `DATA_DIR_PATH` to the old folder to keep your videos |
| `WHISPER_MODEL`, `KOKORO_MODEL_PRECISION`, `CONCURRENCY` | still read |
| `VIDEO_CACHE_SIZE_IN_BYTES`, `WHISPER_VERBOSE` | no longer needed, ignored |
| `-tiny`, `-cuda` image variants | one image; it runs comfortably on a small CPU server |

## How it works

1. **Voice.** Each scene's text goes through Kokoro. The model's per-phoneme durations give the start and end of every word.
2. **Footage.** Each scene gets its own clip: the scene's URL or file, a Pexels search, a matching file in your clip folder, or a plain background, in that order.
3. **Captions.** Words are grouped into short pages and written as an ASS subtitle with three layers: the highlight behind the spoken word, a soft glow, and the text.
4. **Render.** ffmpeg cuts and loops each clip to its scene's length, joins them, mixes the narration with the music (faded out at the end), and burns in the captions.

The render is a plain ffmpeg command line, which is why it's fast and light. Set `DEV=true` to keep the working folder of each job and inspect it.

## Development

```bash
npm install
npm run dev          # server with reload
npm test             # unit + integration tests (needs ffmpeg, bundled)
npm run typecheck
npm run e2e:kokoro   # real voices in English and Portuguese; downloads the model
```

## Credits

- [short-video-maker](https://github.com/gyoridavid/short-video-maker) by David Gyori (MIT): the API design, request format, caption paging and music catalogue that shortmill keeps compatible with.
- [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) by hexgrad (Apache-2.0), run through [kokoro-js](https://github.com/hexgrad/kokoro) (Apache-2.0). shortmill's phoneme preprocessing is adapted from kokoro-js, and the espeak-to-Kokoro symbol table comes from [misaki](https://github.com/hexgrad/misaki) (Apache-2.0).
- [Barlow](https://github.com/jpt/barlow) font by The Barlow Project Authors (SIL Open Font License), bundled in `assets/fonts`.
- [ffmpeg](https://ffmpeg.org), [espeak-ng](https://github.com/espeak-ng/espeak-ng), [transformers.js](https://github.com/huggingface/transformers.js), [Pexels](https://www.pexels.com).

ffmpeg and espeak-ng run as separate programs and keep their own (LGPL/GPL) licences. See [NOTICE](NOTICE) for what is derived from where.

The background music is the catalogue that short-video-maker shipped. It downloads from that repository on first use and isn't stored in this one. Check each track's licence before you publish a video commercially.

## License

[MIT](LICENSE). Parts derived from short-video-maker keep David Gyori's copyright notice.
