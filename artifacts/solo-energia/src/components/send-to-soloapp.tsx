import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { api, type SoloAppImportResult } from "@/lib/internal-api";

const FATURAPI: Record<SoloAppImportResult["faturapi"], string> = {
  connected: "Enel conectada",
  credentials_updated: "credenciais Enel atualizadas",
  already_connected: "Enel já estava conectada",
  skipped: "sem login Enel (completar depois)",
  error: "Enel falhou",
};

/** Envia a usina (cliente + inversores confirmados) ao Solo App. Reenviar é seguro: o Solo App atualiza. */
export function SendToSoloAppButton({ plantId, disabled, title }: { plantId: number; disabled?: boolean; title?: string }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const send = useMutation({
    mutationFn: () => api.post<SoloAppImportResult>("/internal/migracao/enviar", { plantId }),
    onSuccess: (r) => {
      const fila = Object.values(r.backfill).filter((v) => v === "queued").length;
      toast({
        title: r.clientCreated ? "Cliente criado no Solo App" : "Cliente atualizado no Solo App",
        description: `${r.inverterIds.length} inversor(es) · histórico na fila: ${fila} · ${FATURAPI[r.faturapi]}${r.faturapiError ? `: ${r.faturapiError}` : ""}`,
        variant: r.faturapi === "error" ? "destructive" : undefined,
      });
      qc.invalidateQueries({ queryKey: ["migracao"] });
      qc.invalidateQueries({ queryKey: ["internal-plants"] });
    },
    onError: (e: Error) => toast({ title: "Não enviado", description: e.message, variant: "destructive" }),
  });

  return (
    <Button size="sm" variant="outline" disabled={disabled || send.isPending} title={title} onClick={() => send.mutate()}>
      <Send className="w-3.5 h-3.5 mr-1" />
      {send.isPending ? "Enviando…" : "Enviar ao Solo App"}
    </Button>
  );
}
