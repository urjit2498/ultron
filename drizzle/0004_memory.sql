CREATE TYPE "public"."memory_category" AS ENUM('preference', 'fact', 'project', 'instruction', 'work', 'task', 'conversation');--> statement-breakpoint
CREATE TYPE "public"."memory_source" AS ENUM('explicit', 'inferred', 'manual');--> statement-breakpoint
CREATE TYPE "public"."memory_status" AS ENUM('active', 'pending', 'rejected');--> statement-breakpoint
CREATE TABLE "memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"content" text NOT NULL,
	"category" "memory_category" NOT NULL,
	"status" "memory_status" NOT NULL,
	"source" "memory_source" NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"embedding" vector(768),
	"conversation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "memories_status_idx" ON "memories" USING btree ("status");--> statement-breakpoint
CREATE INDEX "memories_embedding_idx" ON "memories" USING hnsw ("embedding" vector_cosine_ops);