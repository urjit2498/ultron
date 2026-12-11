# Running ULTRON on free, local services

ULTRON can run with no paid service at all. Each capability has its own switch, so you can also mix: for example local voice and search with Gemini reasoning.

| Capability | Paid / cloud | Free / local | Switch |
| --- | --- | --- | --- |
| Brain (chat, tools, briefings) | Gemini | Ollama (Gemma 4, Qwen 3.8, any tool-calling model) | `ULTRON_MODEL_PROVIDER=openai-compatible` |
| Memory embeddings | Gemini embeddings | Ollama `embeddinggemma` (768 dimensions, same column) | follows the brain |
| Speech-to-text | ElevenLabs Scribe | Speaches + Whisper | `ULTRON_VOICE_PROVIDER=openai-compatible` |
| Text-to-speech | ElevenLabs | Speaches + Kokoro (`bm_george` voice) | same switch |
| Web search | Gemini Google Search grounding (needs billing) | SearXNG, answer written by the local model | `ULTRON_SEARCH_PROVIDER=searxng` |
| Video summaries | Gemini watches the video | yt-dlp captions, Whisper when there are none | `ULTRON_VIDEO_PROVIDER=transcript` |
| YouTube search | YouTube Data API (free quota) | yt-dlp search when `YOUTUBE_API_KEY` is empty | automatic |
| Database | Neon (free tier) | Postgres 17 + pgvector in Docker | picked from `DATABASE_URL` |
| Calendar, sign-in | Google (free) | stays Google | none |

With the brain set to `openai-compatible`, search and video default to the local options too. `GOOGLE_GENERATIVE_AI_API_KEY` and the ElevenLabs keys are then not needed at all.

## What you need

- One always-on computer with Docker and about 60 GB of free disk.
- For the brain, a GPU or Apple Silicon. Pick the model by memory:

  | Machine | `ULTRON_CHAT_MODEL` | Notes |
  | --- | --- | --- |
  | 16 GB Mac, or a PC with an 8 GB GPU | `gemma4:e4b` | The default suggestion. Simple tool calls are reliable. |
  | 24 GB GPU (RTX 3090/4090) or a 32-36 GB Mac | `gemma4:26b` or `qwen3.8:27b` | Good daily driver. |
  | 48 GB+ GPU or a 64 GB+ Mac | larger Qwen or Gemma variants | Best local quality. |

  A CPU-only machine runs voice, search and the database fine, but the chat model would be too slow. On such a machine keep `ULTRON_MODEL_PROVIDER=gemini` and switch the rest to local.
- Node.js 20.9 or newer, [yt-dlp](https://github.com/yt-dlp/yt-dlp#installation) and ffmpeg on the computer that runs ULTRON.

All software here is free and open source. Nothing needs a card.

## 1. Install the tools

- **Docker**: Docker Desktop (Mac, Windows with WSL 2) or Docker Engine (Linux). For an NVIDIA GPU on Linux also install the NVIDIA Container Toolkit.
- **Ollama**: download from [ollama.com/download](https://ollama.com/download). On a Mac install the app, not the Docker image, so it can use the GPU. On Linux or Windows you may instead run it in Docker with `--profile ollama` (step 3).
- **yt-dlp and ffmpeg**: `brew install yt-dlp ffmpeg` (Mac), `pip install -U yt-dlp` plus your package manager's ffmpeg (Linux), or `winget install yt-dlp.yt-dlp Gyan.FFmpeg` (Windows). Keep yt-dlp updated; YouTube changes often.

## 2. Pull the models

```bash
ollama pull gemma4:e4b        # or the model for your tier
ollama pull embeddinggemma    # memory embeddings, 622 MB
```

Ollama's default context is small. For long tool conversations give the model more room with a Modelfile:

```bash
cat > Modelfile <<'EOF'
FROM gemma4:e4b
PARAMETER num_ctx 32768
EOF
ollama create ultron-brain -f Modelfile   # then use ULTRON_CHAT_MODEL=ultron-brain
```

Set `OLLAMA_KEEP_ALIVE=30m` (in the Ollama app's environment or your shell) so the model stays loaded between questions. The first question after it unloads takes 5-20 seconds.

## 3. Start the local services

Add these two values to `.env.local` first (generate them with the commands in "Keys and secrets" below):

```
ULTRON_DB_PASSWORD=...
SEARXNG_SECRET=...
```

Then:

```bash
docker compose --env-file .env.local -f docker-compose.local.yml up -d
# Linux/Windows, with Ollama in Docker as well:
docker compose --env-file .env.local -f docker-compose.local.yml --profile ollama up -d
```

This starts Postgres with pgvector on `127.0.0.1:5432`, Speaches on `127.0.0.1:8000` and SearXNG on `127.0.0.1:8080`. Every port is bound to this computer only.

### Download the voice models

Speaches downloads models on request. Do it once:

```bash
curl -X POST http://127.0.0.1:8000/v1/models/Systran/faster-whisper-small
curl -X POST http://127.0.0.1:8000/v1/models/speaches-ai/Kokoro-82M-v1.0-ONNX
# With an NVIDIA GPU, the more accurate (and Hindi-friendlier) Whisper:
curl -X POST http://127.0.0.1:8000/v1/models/deepdml/faster-whisper-large-v3-turbo-ct2
```

Check with `curl http://127.0.0.1:8000/v1/audio/voices`; `bm_george` should be listed.

## 4. Configure ULTRON

In `.env.local` (copy `.env.example` if you haven't):

```
ULTRON_MODEL_PROVIDER=openai-compatible
ULTRON_CHAT_MODEL=gemma4:e4b
ULTRON_EMBEDDING_MODEL=embeddinggemma
ULTRON_VOICE_PROVIDER=openai-compatible
SEARXNG_URL=http://127.0.0.1:8080
DATABASE_URL=postgres://ultron:<ULTRON_DB_PASSWORD>@127.0.0.1:5432/ultron
GOOGLE_GENERATIVE_AI_API_KEY=
ELEVENLABS_API_KEY=
```

The base URLs default to the local services (`http://127.0.0.1:11434/v1` and `http://127.0.0.1:8000/v1`), so you only set them if you moved a service. Then:

```bash
npm install
npm run db:migrate     # works against local Postgres and Neon
npm run build && npm start
```

Open http://localhost:3000. Settings → Connections shows which provider each service uses.

## Keys and secrets

With everything local, only the Google sign-in client is a real key. The rest are random values you make yourself.

### Random secrets (made on your computer)

Run each command once per value and paste the output into `.env.local`. Never reuse one value for two names.

| Variable | Command |
| --- | --- |
| `AUTH_SECRET` | `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `TOKEN_ENCRYPTION_KEY` | same command, run again |
| `CRON_SECRET` | `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"` |
| `ULTRON_DB_PASSWORD` | `node -e "console.log(require('crypto').randomBytes(18).toString('hex'))"` (hex is safe inside `DATABASE_URL`) |
| `SEARXNG_SECRET` | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |

### Google sign-in and Calendar (free)

1. Open [console.cloud.google.com](https://console.cloud.google.com), sign in with the account you will use ULTRON with, and create a project (for example "ULTRON").
2. **APIs & Services → Library**: enable **Google Calendar API**. (Optional: **YouTube Data API v3**.)
3. **Google Auth Platform** (APIs & Services → OAuth consent screen): set the app name and your email, choose **External**, and add yourself as a test user. Under **Data access**, add the scopes `.../auth/calendar.readonly` and `.../auth/calendar.events`. When it works, **publish** the app (Audience → Publish) so the Calendar connection doesn't expire every 7 days.
4. **Clients → Create client → Web application**. Add these **Authorized redirect URIs**:
   - `http://localhost:3000/api/auth/callback/google`
   - `http://localhost:3000/api/connect/google/callback`
   - the same two paths on any other address you use (for example your Tailscale address, below)
5. Copy the **Client ID** into `GOOGLE_CLIENT_ID` and the **Client secret** into `GOOGLE_CLIENT_SECRET`. Set `ALLOWED_GOOGLE_ACCOUNT` to your Google email.

No billing account is needed for any of this.

### YouTube Data API key (optional, free quota)

Without it, video search uses yt-dlp. With it, search is faster and more reliable:

1. In the same Google Cloud project, **APIs & Services → Credentials → Create credentials → API key**.
2. **Edit the key → API restrictions → Restrict key → YouTube Data API v3**. Save.
3. Put it in `YOUTUBE_API_KEY`. The free quota is 10,000 units a day (about 100 searches).

### Keys you no longer need

When everything is local, leave these empty: `GOOGLE_GENERATIVE_AI_API_KEY`, `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_TTS_MODEL`, `ELEVENLABS_STT_MODEL`. If you used them before, delete the keys in [Google AI Studio](https://aistudio.google.com/apikey) and the ElevenLabs dashboard so a leaked copy can't be used.

## Switching an existing install

- **Embeddings**: vectors from different models can't be compared. Each memory now records the model that embedded it, and search only compares vectors from the active model. Memories saved before this change are assumed to match the current model. After you change `ULTRON_EMBEDDING_MODEL` (for example from Gemini to `embeddinggemma`), re-embed them once:

  ```bash
  curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/jobs/reembed-memories
  ```

  Repeat until `remaining` is 0. Until then, memory search may miss older memories.
- **Voice**: the chosen voice is saved separately for ElevenLabs and for the local server, so switching back and forth keeps both choices.
- **Database**: moving from Neon to local Postgres is optional (Neon's free tier costs nothing). To move the data, `pg_dump` from Neon and restore into the local container, then point `DATABASE_URL` at it.

## Using it from your phone

Install [Tailscale](https://tailscale.com) (free personal plan) on the ULTRON computer and your phone, then run `tailscale serve --bg 3000` on the computer. Your phone reaches ULTRON at `https://<computer>.<tailnet>.ts.net` with a real certificate, which the microphone needs. Add that address's two callback URLs to the Google OAuth client (step 4 above). Use [Headscale](https://github.com/juanfont/headscale) if you want the control server open source too.

## Scheduled reports

The morning brief and end-of-day report are triggered by calling `/api/jobs/daily-brief` and `/api/jobs/end-of-day` with `Authorization: Bearer $CRON_SECRET`. Off Vercel, add a cron entry on the same computer (07:00 and 21:00 India time):

```cron
0 7 * * *  curl -fsS -H "Authorization: Bearer <CRON_SECRET>" http://127.0.0.1:3000/api/jobs/daily-brief
0 21 * * * curl -fsS -H "Authorization: Bearer <CRON_SECRET>" http://127.0.0.1:3000/api/jobs/end-of-day
```

## Troubleshooting

| What you see | Fix |
| --- | --- |
| "The local model server isn't running" | Start Ollama (`ollama serve`, or open the app) and check `curl http://127.0.0.1:11434/v1/models`. |
| "The model ... isn't installed" | `ollama pull <model>` with the exact `ULTRON_CHAT_MODEL` tag. |
| "doesn't support tool calling" | Pick a model tagged *tools* in the Ollama library (Gemma 4 and Qwen 3.8 are). |
| "returns N dimensions but the database stores 768" | Use a 768-dimension embedding model: `embeddinggemma` or `nomic-embed-text`. |
| Voice: "still loading its model" | The first request loads Whisper or Kokoro; wait a minute and try again. |
| Voice: "model isn't downloaded" | Run the `curl -X POST .../v1/models/...` commands above. |
| Search: "refused JSON output" | `deploy/searxng/settings.yml` must list `json` under `search.formats`; restart SearXNG. |
| Search finds nothing | Public engines sometimes rate-limit SearXNG. Wait a few minutes. |
| Video: "yt-dlp isn't installed" | Install it, or set `ULTRON_YTDLP_PATH`. If it suddenly fails on every video, update it. |
| Video too long to transcribe | Uncaptioned videos over 30 minutes are refused; raise `ULTRON_VIDEO_MAX_AUDIO_MINUTES`. |

## What is different from the paid services

- Small local models skip tools or invent arguments more often than Gemini. Write tools still need your approval, so a wrong call never runs unseen.
- Whisper is weaker than ElevenLabs on fast Hinglish and sometimes writes Hindi in Devanagari. The larger turbo model helps.
- Kokoro is clear but less expressive than ElevenLabs, and its Hindi voices are plainer than its English ones.
- Local video summaries read the words, not the pictures, so slide-heavy videos lose detail.
- SearXNG answers take a few seconds longer than Google grounding.
