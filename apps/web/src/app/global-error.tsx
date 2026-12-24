"use client";

// Last-resort boundary for errors in the root layout itself (providers,
// fonts). It replaces the whole document, so it can't rely on the design
// system's CSS having loaded — plain inline styles only.
export default function GlobalError({ reset }: { reset: () => void }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          fontFamily: "system-ui, sans-serif",
          background: "#fdfcfb",
          color: "#1c1917",
          textAlign: "center",
          padding: "1rem",
        }}
      >
        <div style={{ maxWidth: 420 }}>
          <h1 style={{ fontSize: 24, marginBottom: 8 }}>SnapDine is having trouble</h1>
          <p style={{ color: "#57534e", marginBottom: 24 }}>
            Something went wrong while loading the app. Please try again in a moment.
          </p>
          <button
            onClick={reset}
            style={{
              background: "#c2410c",
              color: "#fff",
              border: 0,
              borderRadius: 10,
              padding: "12px 20px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
