import { guard } from "@/server/http/guard";
import { writeAudit } from "@/server/audit/log";
import { getSpendGuard, SpendLimitError } from "@/server/usage";
import { getVoice, VoiceProviderError } from "@/server/voice";
import { checkAudio, voiceErrorMessage } from "@/server/voice/limits";
import { cleanTranscript } from "@/server/voice/transcript";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const denied = await guard(request, "transcribe");
  if (denied) return denied;

  const voice = getVoice();
  if ("missing" in voice) return Response.json({ error: "Voice is not configured", problems: voice.missing.map((n) => `${n} is missing`) }, { status: 503 });

  const form = await request.formData().catch(() => null);
  const audio = form?.get("audio");
  const check = checkAudio(audio);
  if (!check.ok) return Response.json({ error: check.error }, { status: check.status });

  try {
    await getSpendGuard().reserve("stt_requests");
  } catch (error) {
    if (error instanceof SpendLimitError) return Response.json({ error: error.message }, { status: 429 });
    throw error;
  }

  try {
    const { text: raw } = await voice.client.transcribe(audio as Blob, check.filename);
    const text = cleanTranscript(raw);
    await writeAudit({ actor: "owner", action: "voice.transcribe", outcome: "success", summary: `${(audio as Blob).size} bytes` });
    return Response.json({ text });
  } catch (error) {
    const status = error instanceof VoiceProviderError ? error.status : 500;
    const reason = error instanceof VoiceProviderError ? error.reason : null;
    await writeAudit({ actor: "owner", action: "voice.transcribe", outcome: "failure", summary: error instanceof Error ? error.message.slice(0, 300) : undefined });
    return Response.json({ error: voiceErrorMessage(status, reason) }, { status: 502 });
  }
}
