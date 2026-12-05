"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/errorClient";

// Replaces the root layout when it fails, so it cannot use the i18n provider or styles.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    if (!error.digest) reportError(error, "boundary");
  }, [error]);
  return (
    <html lang="es">
      <body style={{ fontFamily: "system-ui, sans-serif", background: "#151514", color: "#edebe6", margin: 0 }}>
        <main style={{ maxWidth: 420, margin: "15vh auto", padding: 16, textAlign: "center" }}>
          <h1 style={{ fontSize: 20 }}>Algo salió mal · Something went wrong</h1>
          <p style={{ color: "#a3a098", fontSize: 14 }}>
            No pudimos cargar Investment Edge Platform. · We couldn&apos;t load Investment Edge Platform.
          </p>
          {error.digest && <p style={{ color: "#a3a098", fontSize: 11 }}>ref: {error.digest}</p>}
          <button
            type="button"
            onClick={reset}
            style={{ marginTop: 12, height: 40, padding: "0 16px", borderRadius: 8, border: 0, background: "#9db7ee", color: "#151514", fontWeight: 600 }}
          >
            Reintentar · Try again
          </button>
        </main>
      </body>
    </html>
  );
}
