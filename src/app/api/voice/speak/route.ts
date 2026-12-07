import { z } from "zod";
import { writeAudit } from "@/server/audit/log";
import { getOwner } from "@/server/auth/auth";
import { getVoice, selectedVoiceId, VoiceProviderError } from "@/server/voice";
import { MAX_SPEAK_CHARS, voiceErrorMessage } from "@/server/voice/limits";

export const runtime = "nodejs";
export const maxDuration = 60;

const bodySchema = z.object({ text: z.string().trim().min(1).max(MAX_SPEAK_CHARS) });

export async function POST(request: Request) {
  if (!(await getOwner())) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const voice = getVoice();
  if ("missing" in voice) return Response.json({ error: "Voice is not configured", problems: voice.missing.map((n) => `${n} is missing`) }, { status: 503 });

  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Invalid request" }, { status: 400 });

  try {
    const audio = await voice.client.synthesize(body.data.text, await selectedVoiceId(voice), request.signal);
    return new Response(audio, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    const status = error instanceof VoiceProviderError ? error.status : 500;
    const reason = error instanceof VoiceProviderError ? error.reason : null;
    await writeAudit({ actor: "assistant", action: "voice.speak", outcome: "failure", summary: error instanceof Error ? error.message.slice(0, 300) : undefined });
    return Response.json({ error: voiceErrorMessage(status, reason) }, { status: 502 });
  }
}
