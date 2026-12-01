import { useEffect, useId, useState } from "react";
import { Loader2, PenLine } from "lucide-react";

type ClicksignWidget = {
  endpoint: string;
  origin: string;
  mount: (containerId: string) => void;
  unmount: () => void;
  on: (event: string, callback: () => void) => void;
};

declare global {
  interface Window {
    Clicksign?: new (signerKey: string) => ClicksignWidget;
  }
}

let clicksignScriptPromise: Promise<void> | undefined;

function loadClicksignScript(): Promise<void> {
  if (window.Clicksign) return Promise.resolve();
  if (clicksignScriptPromise) return clicksignScriptPromise;

  const pendingLoad = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn-public-library.clicksign.com/embedded/embedded.min-2.1.0.js";
    script.async = true;
    script.onload = () => window.Clicksign
      ? resolve()
      : reject(new Error("A Clicksign não carregou o módulo de assinatura."));
    script.onerror = () => reject(new Error("Não foi possível carregar a assinatura da Clicksign."));
    document.body.appendChild(script);
  });
  clicksignScriptPromise = pendingLoad.catch((error: unknown) => {
    clicksignScriptPromise = undefined;
    throw error;
  });
  return clicksignScriptPromise;
}

export function EmbeddedClicksignSignature({
  documentId,
  onSigned,
}: {
  documentId: number;
  onSigned: () => void;
}) {
  const containerId = `clicksign-signature-${useId().replace(/:/g, "")}`;
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let widget: ClicksignWidget | undefined;

    async function mountWidget() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/documents/${documentId}/signature-widget`, {
          credentials: "include",
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.message ?? "Não foi possível iniciar a assinatura.");
        await loadClicksignScript();
        if (cancelled || !window.Clicksign) return;

        widget = new window.Clicksign(result.signerKey);
        widget.endpoint = result.endpoint;
        widget.origin = window.location.origin;
        widget.mount(containerId);
        widget.on("signed", () => {
          setSubmitted(true);
          onSigned();
        });
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Não foi possível abrir a assinatura.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void mountWidget();
    return () => {
      cancelled = true;
      widget?.unmount();
    };
  }, [containerId, documentId, onSigned, open]);

  return (
    <div className="w-full">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90"
      >
        <PenLine className="h-4 w-4" />
        {open ? "Fechar assinatura" : "Assinar no portal"}
      </button>
      {open && (
        <div className="mt-4 rounded-xl border border-border bg-background p-3">
          {loading && (
            <p className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Abrindo assinatura segura…
            </p>
          )}
          {error && <p role="alert" className="py-3 text-sm text-red-400">{error}</p>}
          <div id={containerId} className="min-h-24" />
          {submitted && (
            <p className="mt-3 text-sm text-emerald-400">
              Assinatura enviada. A confirmação final será atualizada quando a Clicksign concluir o documento.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
