import "server-only";
import { getEnv, voiceConfig } from "@/server/config/env";
import { getSetting } from "@/server/settings/store";
import { createElevenLabsClient, type ElevenLabsClient } from "./elevenlabs";

export type VoiceRuntime = { client: ElevenLabsClient; defaultVoiceId: string };

let runtime: VoiceRuntime | undefined;

/** The voice runtime, or the names of the missing variables when voice isn't configured. */
export function getVoice(): VoiceRuntime | { missing: string[] } {
  if (runtime) return runtime;
  const result = voiceConfig(getEnv());
  if ("missing" in result) return result;
  runtime = { client: createElevenLabsClient(result.config), defaultVoiceId: result.config.defaultVoiceId };
  return runtime;
}

/** The owner's chosen voice, falling back to ELEVENLABS_VOICE_ID (George by default). */
export async function selectedVoiceId(voice: VoiceRuntime): Promise<string> {
  try {
    return (await getSetting("voice.id")) ?? voice.defaultVoiceId;
  } catch {
    return voice.defaultVoiceId;
  }
}

export { VoiceProviderError } from "./elevenlabs";
export type { Voice } from "./elevenlabs";
