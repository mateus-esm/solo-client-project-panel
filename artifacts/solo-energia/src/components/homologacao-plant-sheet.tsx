import { useEffect, useState } from "react";
import { Download, Loader2, Sun, Upload } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { homologacaoPatch, type HomologacaoPlant } from "@/lib/homologacao-api";

const PHOTO_FIELDS = [
  { key: "fotoPadraoObjectPath", uploadField: "fotoPadrao", label: "Foto do padrão" },
  { key: "fotoQuadroCasaObjectPath", uploadField: "fotoQuadroCasa", label: "Foto do quadro da casa" },
] as const;

const EXPANSION_FILES = [
  { key: "fichaHomologacaoAnteriorObjectPath", label: "Ficha da homologação anterior" },
  { key: "propostaAnteriorObjectPath", label: "Proposta fechada anteriormente" },
  { key: "listaMateriaisObjectPath", label: "Lista de materiais" },
] as const;

export function HomologacaoPlantSheet({
  projectId,
  plant,
  onUpdated,
}: {
  projectId: number;
  plant: HomologacaoPlant | null;
  onUpdated: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [disjuntor, setDisjuntor] = useState("");
  const [padraoEntradaEnel, setPadraoEntradaEnel] = useState("");
  const [distanciaAtePadraoM, setDistanciaAtePadraoM] = useState("");
  const [uploading, setUploading] = useState<string | null>(null);

  useEffect(() => {
    setDisjuntor(plant?.disjuntor ?? "");
    setPadraoEntradaEnel(plant?.padraoEntradaEnel ?? "");
    setDistanciaAtePadraoM(plant?.distanciaAtePadraoM == null ? "" : String(plant.distanciaAtePadraoM));
  }, [plant]);

  const save = useMutation({
    mutationFn: () => homologacaoPatch(`/homologacao/projects/${projectId}/plant`, {
      disjuntor: disjuntor.trim() || null,
      padraoEntradaEnel: padraoEntradaEnel.trim() || null,
      distanciaAtePadraoM: distanciaAtePadraoM.trim() ? Number(distanciaAtePadraoM) : null,
    }),
    onSuccess: () => {
      setEditing(false);
      onUpdated();
      queryClient.invalidateQueries({ queryKey: ["homologacao-kanban"] });
      toast({ title: "Dados técnicos salvos" });
    },
    onError: (error: Error) => toast({
      title: "Erro ao salvar",
      description: error.message,
      variant: "destructive",
    }),
  });

  async function uploadPhoto(uploadField: string, file: File) {
    setUploading(uploadField);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch(
        `/api/homologacao/projects/${projectId}/plant/files/${uploadField}`,
        { method: "POST", credentials: "include", body },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message ?? "Não foi possível enviar a foto.");
      onUpdated();
      queryClient.invalidateQueries({ queryKey: ["homologacao-kanban"] });
      toast({ title: "Foto enviada" });
    } catch (error) {
      toast({
        title: "Falha no envio",
        description: error instanceof Error ? error.message : "Não foi possível enviar a foto.",
        variant: "destructive",
      });
    } finally {
      setUploading(null);
    }
  }

  const info = (label: string, value: string | number | null | undefined) => (
    <div key={label} className="min-w-0">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 break-words text-sm text-foreground">{value ?? "—"}</p>
    </div>
  );

  return (
    <section className="mb-5 rounded-3xl border border-primary/15 bg-card p-5 sm:p-6" data-testid="section-homologacao-plant">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Sun className="h-4 w-4 text-primary" /> Ficha da usina
        </h2>
        {!editing ? (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="min-h-9 rounded-lg border border-white/10 px-3 text-xs text-primary hover:bg-white/5"
            data-testid="button-edit-plant-field-details"
          >
            Complementar dados de campo
          </button>
        ) : (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setDisjuntor(plant?.disjuntor ?? "");
                setPadraoEntradaEnel(plant?.padraoEntradaEnel ?? "");
                setDistanciaAtePadraoM(plant?.distanciaAtePadraoM == null ? "" : String(plant.distanciaAtePadraoM));
                setEditing(false);
              }}
              className="min-h-9 rounded-lg px-3 text-xs text-muted-foreground hover:bg-white/5"
              data-testid="button-cancel-plant-field-details"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => save.mutate()}
              className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
              data-testid="button-save-plant-field-details"
            >
              {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Salvar
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-x-5 gap-y-3 md:grid-cols-4">
        {info("Usina", plant?.name)}
        {info("Tipo", plant?.tipoUsina)}
        {info("Concessionária", plant?.concessionaria)}
        {info("Potência instalada", plant?.potenciaInstaladaKwp == null ? null : `${plant.potenciaInstaladaKwp} kWp`)}
        {info(
          "Módulos",
          plant?.moduloQuantidade
            ? `${plant.moduloQuantidade}× ${plant.moduloFabricante ?? "marca não informada"} ${plant.moduloPotenciaW ? `${plant.moduloPotenciaW} W` : ""}`.trim()
            : null,
        )}
        {info(
          "Inversores",
          plant?.inversorQuantidade || plant?.inversorFabricante
            ? `${plant.inversorQuantidade ?? 1}× ${plant.inversorFabricante ?? "marca não informada"} ${plant.inversorPotenciaKw ? `${plant.inversorPotenciaKw} kW` : ""}`.trim()
            : null,
        )}
        {info("Estrutura", plant?.tipoEstrutura)}
        {info("Endereço", plant?.enderecoInstalacao)}
        {editing ? (
          <>
            <label className="text-[11px] text-muted-foreground">
              Disjuntor
              <input
                value={disjuntor}
                onChange={(event) => setDisjuntor(event.target.value)}
                maxLength={500}
                className="mt-1 block min-h-10 w-full rounded-lg border border-white/10 bg-background px-3 text-sm text-foreground"
                data-testid="input-technician-plant-breaker"
              />
            </label>
            <label className="text-[11px] text-muted-foreground">
              Padrão de entrada da Enel
              <input
                value={padraoEntradaEnel}
                onChange={(event) => setPadraoEntradaEnel(event.target.value)}
                maxLength={500}
                className="mt-1 block min-h-10 w-full rounded-lg border border-white/10 bg-background px-3 text-sm text-foreground"
                data-testid="input-technician-plant-entrance-standard"
              />
            </label>
            <label className="text-[11px] text-muted-foreground">
              Distância até o padrão (m)
              <input
                type="number"
                min="0"
                max="100000"
                step="0.1"
                value={distanciaAtePadraoM}
                onChange={(event) => setDistanciaAtePadraoM(event.target.value)}
                className="mt-1 block min-h-10 w-full rounded-lg border border-white/10 bg-background px-3 text-sm text-foreground"
                data-testid="input-technician-plant-distance"
              />
            </label>
          </>
        ) : (
          <>
            {info("Disjuntor", plant?.disjuntor)}
            {info("Padrão de entrada da Enel", plant?.padraoEntradaEnel)}
            {info("Distância até o padrão", plant?.distanciaAtePadraoM == null ? null : `${plant.distanciaAtePadraoM} m`)}
          </>
        )}
      </div>

      {plant?.observacoesTecnicasFechamento && (
        <div className="mt-4 rounded-xl bg-background/50 p-3">
          <p className="text-[11px] text-muted-foreground">Observações técnicas do fechamento</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">{plant.observacoesTecnicasFechamento}</p>
        </div>
      )}

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {PHOTO_FIELDS.map(({ key, uploadField, label }) => {
          const path = plant?.[key];
          const imageUrl = path ? `/api/storage${path}` : null;
          return (
            <div key={key} className="rounded-xl border border-white/10 bg-background/40 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-foreground">{label}</p>
                {imageUrl && (
                  <a
                    href={imageUrl}
                    download
                    className="inline-flex min-h-8 items-center gap-1 text-xs text-primary hover:underline"
                    data-testid={`link-download-plant-${uploadField}`}
                  >
                    <Download className="h-3.5 w-3.5" /> Baixar
                  </a>
                )}
              </div>
              {imageUrl ? (
                <a href={imageUrl} target="_blank" rel="noreferrer" className="mt-2 block">
                  <img src={imageUrl} alt={label} className="max-h-52 w-full rounded-lg object-contain" />
                </a>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">Nenhuma foto enviada.</p>
              )}
              <label className="mt-2 inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-primary/25 px-2.5 text-xs text-primary hover:bg-primary/10">
                <Upload className="h-3.5 w-3.5" />
                {uploading === uploadField ? "Enviando…" : imageUrl ? "Substituir foto" : "Enviar foto"}
                <input
                  type="file"
                  accept="image/jpeg,image/png"
                  className="sr-only"
                  disabled={uploading !== null}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadPhoto(uploadField, file);
                    event.target.value = "";
                  }}
                  aria-label={`${imageUrl ? "Substituir" : "Enviar"} ${label}`}
                  data-testid={`input-upload-technician-plant-${uploadField}`}
                />
              </label>
            </div>
          );
        })}
      </div>

      {plant?.isExpansao && (
        <div className="mt-4 rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-4">
          <h3 className="text-xs font-semibold text-foreground">Expansão da usina</h3>
          {plant.equipamentosExistentes && (
            <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{plant.equipamentosExistentes}</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {EXPANSION_FILES.map(({ key, label }) => {
              const path = plant[key];
              return path ? (
                <a
                  key={key}
                  href={`/api/storage${path}`}
                  download
                  className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-white/10 px-3 text-xs text-primary hover:bg-white/5"
                  data-testid={`link-download-plant-${key}`}
                >
                  <Download className="h-3.5 w-3.5" /> {label}
                </a>
              ) : null;
            })}
          </div>
        </div>
      )}
    </section>
  );
}
