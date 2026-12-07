CREATE TYPE "public"."input_mode" AS ENUM('text', 'voice');--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "input_mode" "input_mode" DEFAULT 'text' NOT NULL;