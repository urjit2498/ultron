// Cleans speech-to-text output before it reaches the brain.

// Bracketed non-speech annotations, e.g. "[notification sound]", "(laughs)", "[अधिसूचना की आवाज़]".
const ANNOTATION = /\[[^\]]{1,60}\]|\((?:[^)]{0,40}\b(?:sound|noise|music|laugh|laughs|laughter|cough|applause|silence|inaudible)\b[^)]{0,40})\)/giu;

// Common mishearings of the assistant's name when it opens an utterance ("Hey Alton, ...").
const NAME = /^(\s*(?:hey|hi|hello|ok|okay|yo)?[\s,]*)(alton|altron|ultran|ultra|ultraan|ultron|altran|elton|alturn)\b/iu;

export function cleanTranscript(raw: string): string {
  return raw
    .replace(ANNOTATION, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(NAME, (_m, lead: string) => `${lead}ULTRON`);
}
