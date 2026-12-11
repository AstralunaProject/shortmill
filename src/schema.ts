import { z } from "zod";

/*
 * Request schemas. Field names, enum values and descriptions follow
 * short-video-maker so existing n8n flows and MCP clients keep working;
 * everything new is optional.
 */

export enum MusicMoodEnum {
  sad = "sad",
  melancholic = "melancholic",
  happy = "happy",
  euphoric = "euphoric/high",
  excited = "excited",
  chill = "chill",
  uneasy = "uneasy",
  angry = "angry",
  dark = "dark",
  hopeful = "hopeful",
  contemplative = "contemplative",
  funny = "funny/quirky",
}

export enum CaptionPositionEnum {
  top = "top",
  center = "center",
  bottom = "bottom",
}

export enum OrientationEnum {
  landscape = "landscape",
  portrait = "portrait",
}

export enum MusicVolumeEnum {
  muted = "muted",
  low = "low",
  medium = "medium",
  high = "high",
}

export const sceneInput = z.object({
  text: z.string().describe("Text to be spoken in the video"),
  searchTerms: z
    .array(z.string())
    .default([])
    .describe(
      "Search term for video, 1 word, and at least 2-3 search terms should be provided for each scene. Make sure to match the overall context with the word - regardless what the video search result would be.",
    ),
  video: z
    .string()
    .optional()
    .describe(
      "Optional. URL of a background video for this scene (or a file name inside LOCAL_VIDEOS_DIR). Skips the stock video search.",
    ),
  image: z
    .string()
    .optional()
    .describe(
      "Optional. URL of a background image for this scene (or a file name inside LOCAL_VIDEOS_DIR). It gets a slow zoom (Ken Burns).",
    ),
  durationMs: z
    .number()
    .int()
    .positive()
    .max(600_000)
    .optional()
    .describe("Optional. Minimum length of the scene in milliseconds. Needed when the voice is 'none' and the text is empty."),
});
export type SceneInput = z.infer<typeof sceneInput>;

export const renderConfig = z.object({
  paddingBack: z
    .number()
    .min(0)
    .max(60_000)
    .optional()
    .describe(
      "For how long the video should be playing after the speech is done, in milliseconds. 1500 is a good value.",
    ),
  music: z.nativeEnum(MusicMoodEnum).optional().describe("Music tag to be used to find the right music for the video"),
  captionPosition: z.nativeEnum(CaptionPositionEnum).optional().describe("Position of the caption in the video"),
  captionBackgroundColor: z
    .string()
    .optional()
    .describe("Background color of the caption, a valid css color, default is blue"),
  voice: z
    .string()
    .optional()
    .describe(
      "Voice to be used for the speech, default is af_heart. English: af_*, am_*, bf_*, bm_*. Portuguese (Brazil): pf_dora, pm_alex, pm_santa. Spanish: ef_dora, em_alex, em_santa. French: ff_siwis. Italian: if_sara, im_nicola. Hindi: hf_alpha, hf_beta, hm_omega, hm_psi. Use 'none' for a silent video. GET /api/voices lists what this server offers.",
    ),
  orientation: z.nativeEnum(OrientationEnum).optional().describe("Orientation of the video, default is portrait"),
  musicVolume: z.nativeEnum(MusicVolumeEnum).optional().describe("Volume of the music, default is high"),
  speed: z.number().min(0.5).max(2).optional().describe("Optional. Speech speed, 1 is normal, 0.5 to 2."),
  captions: z.boolean().optional().describe("Optional. Set to false to render without burned-in captions."),
  captionTextColor: z.string().optional().describe("Optional. Caption text color, a valid css color, default is white."),
});
export type RenderConfig = z.infer<typeof renderConfig>;

export const createShortInput = z.object({
  scenes: z.array(sceneInput).min(1).max(50).describe("Each scene to be created"),
  config: renderConfig.default({}).describe("Configuration for rendering the video"),
});
export type CreateShortInput = z.infer<typeof createShortInput>;

export type VideoStatus = "processing" | "ready" | "failed";

export interface WordTiming {
  text: string;
  startMs: number;
  endMs: number;
}

/** Same shape short-video-maker returned for validation errors. */
export function formatZodError(error: z.ZodError): { message: string; missingFields: Record<string, string> } {
  const missingFields: Record<string, string> = {};
  for (const issue of error.errors) missingFields[issue.path.join(".")] = issue.message;
  const paths = Object.keys(missingFields);
  return { message: `Validation failed for ${paths.length} field(s): ${paths.join(", ")}`, missingFields };
}
