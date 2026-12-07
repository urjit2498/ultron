-- Memory embeddings (M3) need pgvector. Neon ships it; this is a no-op where already enabled.
CREATE EXTENSION IF NOT EXISTS vector;
