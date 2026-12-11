import "server-only";
import { getEnv, selectedVoiceConfig } from "@/server/config/env";
import { getSetting } from "@/server/settings/store";
import { createElevenLabsClient } from "./elevenlabs";
import { createOpenAICompatibleSpeech } from "./openai-compatible";
import type { SpeechProvider } from "./types";

export type VoiceRuntime = { client: SpeechProvider; defaultVoiceId: string; provider: "elevenlabs" | "openai-compatible" };

let runtime: VoiceRuntime | undefined;

/** The voice runtime chosen by ULTRON_VOICE_PROVIDER, or the names of the missing variables. */
export function getVoice(): VoiceRuntime | { missing: string[] } {
  if (runtime) return runtime;
  const result = selectedVoiceConfig(getEnv());
  if ("missing" in result) return result;
  runtime =
    result.provider === "elevenlabs"
      ? { provider: "elevenlabs", client: createElevenLabsClient(result.config), defaultVoiceId: result.config.defaultVoiceId }
      : { provider: "openai-compatible", client: createOpenAICompatibleSpeech(result.config), defaultVoiceId: result.config.defaultVoiceId };
  return runtime;
}

/** The setting key for the chosen voice. Kept per provider so switching never sends a foreign voice id. */
export const voiceSettingKey = (voice: Pick<VoiceRuntime, "provider">) => (voice.provider === "elevenlabs" ? "voice.id" : "voice.local.id");

/** The owner's chosen voice, falling back to the provider's default (George by default). */
export async function selectedVoiceId(voice: VoiceRuntime): Promise<string> {
  try {
    return (await getSetting(voiceSettingKey(voice))) ?? voice.defaultVoiceId;
  } catch {
    return voice.defaultVoiceId;
  }
}

export { VoiceProviderError } from "./types";
export type { SpeechProvider, Voice } from "./types";
