import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, Download, ExternalLink, FileText, Search } from "lucide-react";
import { HomologacaoLayout } from "@/components/homologacao-layout";
import { Input } from "@/components/ui/input";
import { homologacaoGet } from "@/lib/homologacao-api";

type Concessionaria = {
  id: number;
  name: string;
  state: string;
  trackingUrl: string | null;
  portalUrl: string | null;
  links: Array<{ label: string; url: string }> | null;
  contacts: Array<{ name: string; role?: string | null; phone?: string | null; email?: string | null; notes?: string | null }> | null;
  documents: Array<{ id: number; name: string; contentType: string; downloadUrl: string }>;
};

export default function HomologacaoConcessionariasPage() {
  const [search, setSearch] = useState("");
  const { data = [], isLoading, isError, refetch } = useQuery<Concessionaria[]>({
    queryKey: ["homologacao-concessionarias"],
    queryFn: () => homologacaoGet<Concessionaria[]>("/homologacao/concessionarias"),
  });
  const filtered = useMemo(() => {
    const value = search.trim().toLocaleLowerCase("pt-BR");
    return value ? data.filter((item) =>
      item.name.toLocaleLowerCase("pt-BR").includes(value) ||
      item.state.toLowerCase().includes(value)
    ) : data;
  }, [data, search]);

  return (
    <HomologacaoLayout>
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-display text-foreground"><Building2 className="h-5 w-5 text-primary" /> Concessionárias</h1>
          <p className="mt-1 text-sm text-muted-foreground">Consulte portais, contatos e documentos de referência.</p>
        </div>
        <label className="relative block sm:w-64">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nome ou estado" className="pl-9" aria-label="Buscar concessionária" data-testid="input-search-concessionarias" />
        </label>
      </div>
      {isLoading ? (
        <div className="h-56 animate-pulse rounded-2xl border border-white/5 bg-card" />
      ) : isError ? (
        <div className="rounded-2xl border border-destructive/30 p-6 text-center text-sm">
          <p className="mb-3 text-muted-foreground">Não foi possível carregar as concessionárias.</p>
          <button className="text-primary underline" onClick={() => refetch()} data-testid="button-retry-homologacao-concessionarias">Tentar novamente</button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/10 p-12 text-center text-sm text-muted-foreground" data-testid="empty-homologacao-concessionarias">
          {search ? "Nenhuma concessionária encontrada." : "Ainda não há concessionárias cadastradas."}
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((row) => (
            <article key={row.id} className="rounded-2xl border border-white/5 bg-card p-5 sm:p-6" data-testid={`card-homologacao-concessionaria-${row.id}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-foreground">{row.name}</h2>
                  <p className="text-xs uppercase tracking-wider text-muted-foreground">{row.state}</p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
                {row.trackingUrl && <a href={row.trackingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline"><ExternalLink className="h-4 w-4" /> Acompanhamento</a>}
                {row.portalUrl && <a href={row.portalUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline"><ExternalLink className="h-4 w-4" /> Portal de acesso</a>}
                {row.links?.map((link, index) => <a key={index} href={link.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline"><ExternalLink className="h-4 w-4" /> {link.label}</a>)}
              </div>
              {(row.contacts?.length ?? 0) > 0 && (
                <div className="mt-5 border-t border-white/5 pt-4">
                  <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Contatos importantes</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {row.contacts?.map((contact, index) => (
                      <div key={index} className="rounded-xl bg-background/50 p-3" data-testid={`card-concessionaria-contact-${row.id}-${index}`}>
                        <p className="text-sm font-medium text-foreground">{contact.name}</p>
                        {contact.role && <p className="text-xs text-muted-foreground">{contact.role}</p>}
                        {contact.phone && <a href={`tel:${contact.phone}`} className="mt-1 block text-xs text-primary hover:underline">{contact.phone}</a>}
                        {contact.email && <a href={`mailto:${contact.email}`} className="block text-xs text-primary hover:underline">{contact.email}</a>}
                        {contact.notes && <p className="mt-1 text-xs text-muted-foreground">{contact.notes}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {(row.documents?.length ?? 0) > 0 && (
                <div className="mt-5 border-t border-white/5 pt-4">
                  <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Normas e manuais</h3>
                  <div className="space-y-2">
                    {row.documents.map((document) => (
                      <a key={document.id} href={document.downloadUrl} className="flex min-h-11 items-center justify-between gap-3 rounded-xl bg-background/50 px-3 py-2 text-sm hover:bg-background" data-testid={`link-download-concessionaria-document-${document.id}`}>
                        <span className="flex min-w-0 items-center gap-2 truncate text-foreground"><FileText className="h-4 w-4 shrink-0 text-primary" />{document.name}</span>
                        <Download className="h-4 w-4 shrink-0 text-muted-foreground" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </HomologacaoLayout>
  );
}
