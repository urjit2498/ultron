import { after } from "next/server";
import { z } from "zod";
import { guard } from "@/server/http/guard";
import { writeAudit } from "@/server/audit/log";
import { getApprovalService } from "@/server/approvals";
import { ConversationNotFoundError, runChatTurn, type ChatEvent } from "@/server/brain/chat";
import { dbConversationStore } from "@/server/brain/store";
import { EnvError, getEnv } from "@/server/config/env";
import { getModelProvider } from "@/server/providers";
import { getMemoryService } from "@/server/memory";
import { dbSkillStore } from "@/server/skills/store";
import { createToolRegistry } from "@/server/tools";

export const runtime = "nodejs";
export const maxDuration = 60;

const bodySchema = z.object({
  conversationId: z.uuid().optional(),
  message: z.string().trim().min(1).max(8000),
  inputMode: z.enum(["text", "voice"]).optional(),
  // Shared by the browser for this turn only; never stored.
  location: z
    .object({
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      accuracyMeters: z.number().nonnegative().max(100_000).optional(),
    })
    .optional(),
});

export async function POST(request: Request) {
  const denied = await guard(request, "chat");
  if (denied) return denied;

  try {
    getEnv();
  } catch (error) {
    if (error instanceof EnvError) return Response.json({ error: "Server is not fully configured", problems: error.problems }, { status: 503 });
    throw error;
  }

  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Invalid request" }, { status: 400 });

  const { location, ...turnInput } = body.data;
  const provider = getModelProvider();
  const memory = getMemoryService(provider);
  const turn = runChatTurn(
    {
      provider,
      registry: createToolRegistry(provider, memory),
      store: dbConversationStore,
      audit: writeAudit,
      memory,
      approvals: getApprovalService(),
      skills: dbSkillStore,
      // Suggest memories after the response is sent, so it never slows the reply.
      onTurnComplete: (done) =>
        after(() => memory.suggestFrom(done).catch((e: unknown) => console.error("memory suggestion failed", e instanceof Error ? e.message : e))),
    },
    { ...turnInput, context: { location }, signal: request.signal },
  );

  // Pull the first event before responding so a missing conversation becomes a 404, not a broken stream.
  let first: IteratorResult<ChatEvent>;
  try {
    first = await turn.next();
  } catch (error) {
    if (error instanceof ConversationNotFoundError) return Response.json({ error: "Conversation not found" }, { status: 404 });
    throw error;
  }

  const encoder = new TextEncoder();
  let open = true;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // The client may disconnect mid-turn; after that, writes are dropped instead of throwing.
      const send = (event: ChatEvent) => {
        if (open) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      try {
        if (!first.done) send(first.value);
        for await (const event of turn) send(event);
      } catch (error) {
        console.error("chat stream failed", error instanceof Error ? error.message : error);
        send({ type: "error", message: "Something went wrong." });
      } finally {
        if (open) controller.close();
        open = false;
      }
    },
    async cancel() {
      open = false;
      await turn.return(undefined);
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
