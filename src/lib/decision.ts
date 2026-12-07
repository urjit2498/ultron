// Shared by the server and the browser: is this short utterance a yes or a no to a pending approval?

/** Spoken yes/no for a pending approval, in English, Hindi and Hinglish. Anything else isn't a decision. */
// `` is ASCII-only even with the u flag, so word ends are matched with (?=\s|$) for Devanagari.
export function parseDecision(utterance: string): "approve" | "reject" | null {
  const text = utterance.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s']/gu, " ").replace(/\s+/g, " ").trim();
  if (!text || text.split(" ").length > 6) return null;
  if (/^(no|nope|nah|cancel|stop|don't|do not|never mind|nahi|nahin|mat karo|रहने दो|नहीं)(?=\s|$)/u.test(text)) return "reject";
  if (/^(yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|go ahead|do it|please do|approve|haan|ha|han|haa|theek hai|thik hai|kar do|हाँ|हां|ठीक है)(?=\s|$)/u.test(text)) return "approve";
  return null;
}
