import { useState, type FormEvent } from "react";
import { BookOpenText, ExternalLink, Loader2, Search, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type NormMatch = {
  documentId: number;
  concessionariaId: number | null;
  concessionaria: string;
  title: string;
  name: string;
  sourceUrl: string | null;
  pageNumber: number;
  versionLabel: string | null;
  referenceDate: string | null;
  excerpt: string;
  downloadUrl: string;
};

type SearchResult = {
  matches: NormMatch[];
  summary: {
    pending: number;
    failed: number;
    indexing: number;
    noText: number;
    unsupported: number;
    indexed: number;
  };
};

type NormAnswer = {
  supported: boolean;
  answer: string;
  citations: string[];
  sources: Array<NormMatch & { id: string }>;
};

type NormSearchScope =
  | { type: "aneel" }
  | { type: "concessionaria"; id: number };

type ConcessionariaOption = { id: number; name: string; state: string };

function referenceLabel(match: NormMatch) {
  return [
    match.versionLabel,
    match.referenceDate
      ? new Date(`${match.referenceDate}T00:00:00`).toLocaleDateString("pt-BR")
      : null,
  ].filter(Boolean).join(" · ");
}

export function ConcessionariaNormSearch({
  searchEndpoint,
  answerEndpoint,
  concessionarias = [],
  fixedScope,
}: {
  searchEndpoint: string;
  answerEndpoint: string;
  concessionarias?: ConcessionariaOption[];
  fixedScope?: NormSearchScope;
}) {
  const [query, setQuery] = useState("");
  const [scopeKey, setScopeKey] = useState("aneel");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [answer, setAnswer] = useState<NormAnswer | null>(null);
  const [searching, setSearching] = useState(false);
  const [answering, setAnswering] = useState(false);
  const [error, setError] = useState("");

  const selectedScope: NormSearchScope | null = fixedScope
    ?? (scopeKey === "aneel"
      ? { type: "aneel" }
      : scopeKey.startsWith("concessionaria:")
        ? { type: "concessionaria", id: Number(scopeKey.slice("concessionaria:".length)) }
        : null);

  async function requestJson<T>(endpoint: string, value: string): Promise<T> {
    if (!selectedScope) throw new Error("Escolha uma concessionária ou as normas gerais da ANEEL.");
    const response = await fetch(endpoint, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: value, scope: selectedScope }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message ?? "Não foi possível concluir a solicitação.");
    return data as T;
  }

  async function submitSearch(event: FormEvent) {
    event.preventDefault();
    if (query.trim().length < 2) return;
    setSearching(true);
    setError("");
    setAnswer(null);
    setResult(null);
    try {
      setResult(await requestJson<SearchResult>(searchEndpoint, query.trim()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível pesquisar.");
      setResult(null);
    } finally {
      setSearching(false);
    }
  }

  async function generateAnswer() {
    setAnswering(true);
    setError("");
    try {
      setAnswer(await requestJson<NormAnswer>(answerEndpoint, query.trim()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível gerar a explicação.");
    } finally {
      setAnswering(false);
    }
  }

  const notIndexed = result
    ? result.summary.pending + result.summary.failed + result.summary.indexing
      + result.summary.noText + result.summary.unsupported
    : 0;

  return (
    <section className="mb-6 rounded-2xl border border-primary/20 bg-card p-5 sm:p-6" data-testid="concessionaria-norm-search">
      <div className="mb-4 flex items-start gap-3">
        <BookOpenText className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <div>
          <h2 className="font-medium text-foreground">Pesquisar normas e manuais</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            OCR e busca literal rodam sem IA nem créditos de modelo. A explicação é opcional e consome créditos.
          </p>
        </div>
      </div>
      <form onSubmit={submitSearch} className="flex flex-col gap-2 sm:flex-row">
        {!fixedScope && (
          <select
            value={scopeKey}
            onChange={(event) => {
              setScopeKey(event.target.value);
              setResult(null);
              setAnswer(null);
              setError("");
            }}
            aria-label="Escopo das normas"
            className="min-h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground sm:max-w-64"
            data-testid="select-concessionaria-norm-scope"
          >
            <option value="aneel">Normas gerais da ANEEL</option>
            {concessionarias.map((item) => (
              <option key={item.id} value={`concessionaria:${item.id}`}>
                {item.name} — {item.state}
              </option>
            ))}
          </select>
        )}
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Pesquise uma palavra ou trecho exato"
          maxLength={120}
          aria-label="Pesquisar palavras ou frases nas normas"
          data-testid="input-search-concessionaria-norms"
        />
        <Button type="submit" variant="outline" disabled={searching || query.trim().length < 2 || !selectedScope} data-testid="button-search-concessionaria-norms">
          {searching ? <Loader2 className="animate-spin" /> : <Search />}
          {searching ? "Pesquisando…" : "Buscar trechos"}
        </Button>
      </form>

      {error && <p className="mt-3 text-sm text-destructive" role="alert">{error}</p>}
      {result && (
        <div className="mt-4 space-y-4">
          {notIndexed > 0 && (
            <p className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-200" role="status" data-testid="status-norms-not-indexed">
              {notIndexed} documento(s) ainda não estão pesquisáveis. PDFs escaneados e imagens passam por OCR automático; se não houver texto reconhecível, envie uma versão mais nítida ou pesquisável.
            </p>
          )}
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {result.matches.length
              ? `${result.matches.length} trecho(s) encontrados`
              : "Nenhum trecho literal encontrado para essa busca."}
          </p>
          {result.matches.length > 0 && (
            <>
              <div className="space-y-2">
                {result.matches.map((match, index) => (
                  <article key={`${match.documentId}-${match.pageNumber}-${index}`} className="rounded-xl border border-white/5 bg-background/50 p-3" data-testid={`norm-search-result-${index}`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <a href={match.downloadUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
                          {match.title}<ExternalLink className="h-3.5 w-3.5" />
                        </a>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {match.concessionaria} · página {match.pageNumber}
                          {referenceLabel(match) ? ` · ${referenceLabel(match)}` : ""}
                          {" · "}{match.name}
                        </p>
                        {match.sourceUrl && (
                          <a href={match.sourceUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary">
                            <ExternalLink className="h-3 w-3" /> Origem oficial
                          </a>
                        )}
                      </div>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">{match.excerpt}</p>
                  </article>
                ))}
              </div>
              <Button type="button" variant="outline" onClick={generateAnswer} disabled={answering} data-testid="button-answer-concessionaria-norms">
                {answering ? <Loader2 className="animate-spin" /> : <Sparkles />}
                {answering ? "Gerando explicação…" : "Gerar explicação com fontes"}
              </Button>
            </>
          )}
        </div>
      )}

      {answer && (
        <div className="mt-4 rounded-xl border border-primary/20 bg-primary/[0.04] p-4" data-testid="panel-concessionaria-norm-answer">
          <h3 className="text-sm font-semibold text-foreground">
            {answer.supported ? "Explicação baseada nos trechos" : "Base insuficiente"}
          </h3>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground">{answer.answer}</p>
          {answer.citations.length > 0 && (
            <div className="mt-3 border-t border-white/10 pt-3">
              <p className="mb-2 text-xs font-medium text-muted-foreground">Fontes citadas</p>
              <div className="space-y-1.5">
                {answer.sources.filter((source) => answer.citations.includes(source.id)).map((source) => (
                  <div key={source.id} className="flex flex-wrap items-center gap-x-2 text-xs">
                    <a href={source.downloadUrl} target="_blank" rel="noreferrer" className="flex flex-wrap items-center gap-x-2 text-primary hover:underline">
                      <span className="font-semibold">[{source.id}]</span>
                      <span>{source.title} — {source.concessionaria}, página {source.pageNumber}</span>
                      {referenceLabel(source) && <span className="text-muted-foreground">{referenceLabel(source)}</span>}
                    </a>
                    {source.sourceUrl && <a href={source.sourceUrl} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-primary">Origem oficial</a>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
