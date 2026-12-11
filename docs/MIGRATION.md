# Moving from short-video-maker to shortmill

shortmill answers the same requests as short-video-maker 1.3.x on the same paths, with the same JSON. Most setups only change the image or package name.

## 1. Swap the image or package

| Before | After |
| --- | --- |
| `gyoridavid/short-video-maker:latest-tiny` | `ghcr.io/astralunaproject/shortmill` |
| `gyoridavid/short-video-maker:latest` | `ghcr.io/astralunaproject/shortmill` |
| `gyoridavid/short-video-maker:latest-cuda` | `ghcr.io/astralunaproject/shortmill` (it renders on the CPU; a GPU isn't needed) |
| `npx short-video-maker` | `npx shortmill` |

Port 3123 and `PEXELS_API_KEY` stay the same.

## 2. Keep your old videos (optional)

short-video-maker kept its files in `~/.ai-agents-az-video-generator` (npm) or `/app/data` (Docker). Point shortmill at the same folder and the old videos stay reachable by their ids:

```bash
# npm
DATA_DIR_PATH=~/.ai-agents-az-video-generator npx shortmill

# Docker: mount the old volume at /data
docker run -p 3123:3123 -v old-volume:/data ghcr.io/astralunaproject/shortmill
```

Old videos show as `ready` in `/api/short-videos` and download as before.

## 3. Environment variables

| short-video-maker | shortmill |
| --- | --- |
| `PEXELS_API_KEY` | same |
| `PORT` | same |
| `LOG_LEVEL` | same (`debug`, `info`, `warn`, `error`) |
| `DATA_DIR_PATH` | same |
| `KOKORO_MODEL_PRECISION` | same, default `q8` |
| `CONCURRENCY` | now the number of videos rendered at once (it used to be Chrome tabs per render); default `1` |
| `WHISPER_MODEL` | still read. Only used for captions when the voice is not Kokoro; the old whisper.cpp names map to the matching ONNX model |
| `DOCKER`, `DEV` | same |
| `VIDEO_CACHE_SIZE_IN_BYTES` | ignored (there is no Remotion cache) |
| `WHISPER_VERBOSE` | ignored |

New variables are listed in the README under Configuration.

## 4. REST API

| Route | Difference |
| --- | --- |
| `POST /api/short-video` | Same body and `201 { videoId }`. Scenes may also carry `video`, `image` and `durationMs`; config may also carry `speed`, `captions` and `captionTextColor`. |
| `GET /api/short-video/:id/status` | Same `status` field. Adds `progress`, `stage` and, for failed videos, `error`. An unknown id returns 404 with `{ status: "failed" }`. |
| `GET /api/short-video/:id` | Same, now with range requests, so large files don't stall. |
| `GET /api/short-videos` | Same. |
| `DELETE /api/short-video/:id` | Same. |
| `GET /api/voices` | Same list format. More voices when espeak-ng is installed. |
| `GET /api/music-tags` | Same moods. |
| `GET /api/tmp/:file` | Removed. It served temporary files and allowed path traversal. |
| `GET /api/music/:file` | Kept, but only serves the known music files. |

## 5. MCP

The SSE endpoints `/mcp/sse` and `/mcp/messages` are unchanged, and so are the tool names `create-short-video` and `get-video-status`. shortmill adds `list-voices` and `list-music-tags`, and the Streamable HTTP transport at `/mcp`.

## 6. Things that look different

- Captions use their own style: a bold condensed font and a rounded highlight behind the spoken word. `captionBackgroundColor` and `captionPosition` work as before.
- Captions always show the text you sent. short-video-maker showed what Whisper heard, which sometimes differed.
- A scene whose stock footage can't be found falls back to your clip folder, then fails with a clear error instead of staying in `processing`.
