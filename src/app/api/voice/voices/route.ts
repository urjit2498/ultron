import { z } from "zod";
import { guard } from "@/server/http/guard";
import { writeAudit } from "@/server/audit/log";
import { setSetting } from "@/server/settings/store";
import { getVoice, selectedVoiceId, voiceSettingKey, VoiceProviderError } from "@/server/voice";
import { voiceErrorMessage } from "@/server/voice/limits";

export const runtime = "nodejs";

/** The voices the key can see plus the current selection. */
export async function GET(request: Request) {
  const denied = await guard(request, "voices");
  if (denied) return denied;
  const voice = getVoice();
  if ("missing" in voice) return Response.json({ error: "Voice is not configured", problems: voice.missing.map((n) => `${n} is missing`) }, { status: 503 });

  const selected = await selectedVoiceId(voice);
  try {
    return Response.json({ selected, defaultVoiceId: voice.defaultVoiceId, provider: voice.provider, voices: await voice.client.listVoices() });
  } catch (error) {
    const status = error instanceof VoiceProviderError ? error.status : 500;
    const reason = error instanceof VoiceProviderError ? error.reason : null;
    // Still return the selection so the picker can show what's in use.
    return Response.json({ selected, defaultVoiceId: voice.defaultVoiceId, provider: voice.provider, voices: [], error: voiceErrorMessage(status, reason) });
  }
}

const putSchema = z.object({ voiceId: z.string() });

export async function PUT(request: Request) {
  const denied = await guard(request, "voices");
  if (denied) return denied;
  const body = putSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const voice = getVoice();
  if ("missing" in voice) return Response.json({ error: "Voice is not configured" }, { status: 503 });
  try {
    await setSetting(voiceSettingKey(voice), body.data.voiceId);
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: "Not a valid voice id" }, { status: 400 });
    throw error;
  }
  await writeAudit({ actor: "owner", action: "settings.voice", outcome: "success", summary: `Voice set to ${body.data.voiceId}` });
  return Response.json({ selected: body.data.voiceId });
}
