import { useEffect } from "react";
import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/hooks/use-auth";
import { useAdminAuth } from "@/hooks/use-admin-auth";

import customFontUrl from "@assets/NeueMontreal-Bold_1774472757874.otf";

import Dashboard from "@/pages/dashboard";
import Documents from "@/pages/documents";
import ClientIntake from "@/pages/client-intake";
import Notifications from "@/pages/notifications";
import Finance from "@/pages/finance";
import Login from "@/pages/login";
import NotFound from "@/pages/not-found";
import AdminLogin from "@/pages/admin/login";
import AdminDashboard from "@/pages/admin/index";
import AdminNewProject from "@/pages/admin/new-project";
import AdminProjectEditor from "@/pages/admin/project-editor";
import Pipeline from "@/pages/interno/pipeline";
import ProjetoDetalhe from "@/pages/interno/projeto-detalhe";
import Servicos from "@/pages/interno/servicos";
import Homologacao from "@/pages/interno/homologacao";
import Equipes from "@/pages/interno/equipes";
import Clientes from "@/pages/interno/clientes";
import ClienteDetalhe from "@/pages/interno/cliente-detalhe";
import Estoque from "@/pages/interno/estoque";
import Usinas from "@/pages/interno/usinas";
import Migracao from "@/pages/interno/migracao";
import Fornecedores from "@/pages/interno/fornecedores";
import FinanceiroGeral from "@/pages/interno/financeiro";
import Templates from "@/pages/interno/templates";
import Indicacoes from "@/pages/interno/indicacoes";
import Concessionarias from "@/pages/interno/concessionarias";
import HomologacaoLogin from "@/pages/homologacao/login";
import HomologacaoDashboard from "@/pages/homologacao/dashboard";
import HomologacaoProjects from "@/pages/homologacao/index";
import HomologacaoProjeto from "@/pages/homologacao/projeto";
import HomologacaoKanban from "@/pages/homologacao/kanban";
import HomologacaoFinanceiro from "@/pages/homologacao/financeiro";
import HomologacaoConcessionarias from "@/pages/homologacao/concessionarias";
import { useHomologacaoAuth } from "@/hooks/use-homologacao-auth";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    }
  }
});

const FontInjector = () => (
  <style dangerouslySetInnerHTML={{__html: `
    @font-face {
      font-family: 'Neue Montreal Bold';
      src: url('${customFontUrl}') format('opentype');
      font-weight: 700;
      font-style: normal;
      font-display: swap;
    }
  `}} />
);

function AuthGuard({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      navigate("/login");
    }
  }, [isLoading, isAuthenticated, navigate]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated) return null;
  return <>{children}</>;
}

function AdminGuard({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAdminAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      navigate("/admin/login");
    }
  }, [isLoading, isAuthenticated, navigate]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated) return null;
  return <>{children}</>;
}

function HomologacaoGuard({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useHomologacaoAuth();
  const [location, navigate] = useLocation();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      navigate(`/homologacao/login?next=${encodeURIComponent(location)}`);
    }
  }, [isLoading, isAuthenticated, navigate, location]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated) return null;
  return <>{children}</>;
}

function Router() {
  return (
    <Switch>
      {/* Client portal */}
      <Route path="/login" component={Login} />
      <Route path="/">
        {() => <AuthGuard><Dashboard /></AuthGuard>}
      </Route>
      <Route path="/documents">
        {() => <AuthGuard><Documents /></AuthGuard>}
      </Route>
      <Route path="/client-intake">
        {() => <AuthGuard><ClientIntake /></AuthGuard>}
      </Route>
      <Route path="/notifications">
        {() => <AuthGuard><Notifications /></AuthGuard>}
      </Route>
      <Route path="/finance">
        {() => <AuthGuard><Finance /></AuthGuard>}
      </Route>

      {/* Admin panel */}
      <Route path="/admin/login" component={AdminLogin} />
      <Route path="/admin">
        {() => <AdminGuard><AdminDashboard /></AdminGuard>}
      </Route>
      <Route path="/admin/projects/new">
        {() => <AdminGuard><AdminNewProject /></AdminGuard>}
      </Route>
      <Route path="/admin/projects/:id">
        {() => <AdminGuard><AdminProjectEditor /></AdminGuard>}
      </Route>

      {/* ERP interno — operações, homologação e pipeline */}
      <Route path="/interno">
        {() => <AdminGuard><Pipeline /></AdminGuard>}
      </Route>
      <Route path="/interno/pipeline">
        {() => <AdminGuard><Pipeline /></AdminGuard>}
      </Route>
      <Route path="/interno/projetos/:id">
        {() => <AdminGuard><ProjetoDetalhe /></AdminGuard>}
      </Route>
      <Route path="/interno/servicos">
        {() => <AdminGuard><Servicos /></AdminGuard>}
      </Route>
      <Route path="/interno/homologacao">
        {() => <AdminGuard><Homologacao /></AdminGuard>}
      </Route>
      <Route path="/interno/clientes">
        {() => <AdminGuard><Clientes /></AdminGuard>}
      </Route>
      <Route path="/interno/clientes/:id">
        {() => <AdminGuard><ClienteDetalhe /></AdminGuard>}
      </Route>
      <Route path="/interno/usinas">
        {() => <AdminGuard><Usinas /></AdminGuard>}
      </Route>
      <Route path="/interno/concessionarias">
        {() => <AdminGuard><Concessionarias /></AdminGuard>}
      </Route>
      <Route path="/interno/migracao">
        {() => <AdminGuard><Migracao /></AdminGuard>}
      </Route>
      <Route path="/interno/estoque">
        {() => <AdminGuard><Estoque /></AdminGuard>}
      </Route>
      <Route path="/interno/equipes">
        {() => <AdminGuard><Equipes /></AdminGuard>}
      </Route>
      <Route path="/interno/financeiro">
        {() => <AdminGuard><FinanceiroGeral /></AdminGuard>}
      </Route>
      <Route path="/interno/fornecedores">
        {() => <AdminGuard><Fornecedores /></AdminGuard>}
      </Route>
      <Route path="/interno/templates">
        {() => <AdminGuard><Templates /></AdminGuard>}
      </Route>
      <Route path="/interno/indicacoes">
        {() => <AdminGuard><Indicacoes /></AdminGuard>}
      </Route>

      {/* Homologação team portal */}
      <Route path="/homologacao/login" component={HomologacaoLogin} />
      <Route path="/homologacao">
        {() => <HomologacaoGuard><HomologacaoDashboard /></HomologacaoGuard>}
      </Route>
      <Route path="/homologacao/projetos">
        {() => <HomologacaoGuard><HomologacaoProjects /></HomologacaoGuard>}
      </Route>
      <Route path="/homologacao/kanban">
        {() => <HomologacaoGuard><HomologacaoKanban /></HomologacaoGuard>}
      </Route>
      <Route path="/homologacao/financeiro">
        {() => <HomologacaoGuard><HomologacaoFinanceiro /></HomologacaoGuard>}
      </Route>
      <Route path="/homologacao/concessionarias">
        {() => <HomologacaoGuard><HomologacaoConcessionarias /></HomologacaoGuard>}
      </Route>
      <Route path="/homologacao/projetos/:id">
        {() => <HomologacaoGuard><HomologacaoProjeto /></HomologacaoGuard>}
      </Route>

      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <FontInjector />
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
