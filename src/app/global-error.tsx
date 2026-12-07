"use client";

// Last resort when the root layout itself fails. Must render its own <html> and inline styles.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ background: "#0a0a0b", color: "#ededef", fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0 }}>
        <main role="alert" style={{ textAlign: "center", padding: 24 }}>
          <h1 style={{ fontSize: 20, fontWeight: 500 }}>ULTRON couldn&apos;t load</h1>
          <p style={{ color: "#8b8b94", fontSize: 14 }}>Please try again.{error.digest ? ` Reference: ${error.digest}` : ""}</p>
          <button type="button" onClick={reset} style={{ marginTop: 16, background: "#e5243b", color: "white", border: 0, borderRadius: 999, padding: "8px 18px", fontSize: 14 }}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
