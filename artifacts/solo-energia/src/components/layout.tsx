import { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Bell, LayoutDashboard, FileText, Menu, X, LogOut, Wallet, ClipboardList, Eye, XCircle } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useState } from "react";
import logoLight from "@assets/001_1775433962945.png";
import { useListNotifications, useListProjects } from "@workspace/api-client-react";
import type { SectionVisibility } from "@workspace/api-client-react";
import { useAuth, useLogout } from "@/hooks/use-auth";
import { redBullSpring } from "@/lib/animations";
import { ChatWidget } from "@/components/chat-widget";

interface LayoutProps {
  children: ReactNode;
}

export function Layout({ children }: LayoutProps) {
  const [location] = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const { data: notifications } = useListNotifications();
  const unreadCount = notifications?.filter((n) => !n.read).length || 0;

  const { user } = useAuth();
  const logoutMutation = useLogout();

  const { data: projects } = useListProjects();
  const project = projects?.[0] ?? null;
  const sectionViz: SectionVisibility = project?.sectionVisibility ?? {};
  const showChat = sectionViz.chat !== false;
  const readOnlyView = user?.isReadOnlyView === true;

  async function exitReadOnlyView() {
    try {
      const response = await fetch("/api/auth/view-as-client/exit", {
        method: "POST",
        credentials: "include",
      });
      if (!response.ok) throw new Error("Não foi possível encerrar a visualização.");
      window.location.assign("/interno/pipeline");
    } catch {
      window.location.assign("/interno/pipeline");
    }
  }

  const navItems = [
    { href: "/", label: "Dashboard", icon: LayoutDashboard, show: true },
    { href: "/documents", label: "Documentos", icon: FileText, show: true },
    { href: "/client-intake", label: "Dados do projeto", icon: ClipboardList, show: true },
    { href: "/finance", label: "Financeiro", icon: Wallet, show: sectionViz.payments !== false },
    { href: "/notifications", label: "Notificações", icon: Bell, badge: unreadCount, show: true },
  ].filter((i) => i.show);

  function getInitials(name: string) {
    return name.split(" ").slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      {readOnlyView && (
        <div className="sticky top-0 z-[60] flex min-h-11 items-center justify-center gap-2 bg-amber-400 px-4 py-2 text-center text-xs font-semibold text-black sm:text-sm">
          <Eye className="h-4 w-4 shrink-0" />
          <span>Visualizando como {user.clientName} — somente leitura</span>
          <button
            type="button"
            onClick={() => void exitReadOnlyView()}
            className="ml-2 inline-flex shrink-0 items-center gap-1 rounded-md bg-black/10 px-2.5 py-1 font-bold hover:bg-black/20"
          >
            <XCircle className="h-4 w-4" /> Sair
          </button>
        </div>
      )}
      {/* Top Navbar */}
      <header className={`grain-overlay sticky ${readOnlyView ? "top-11" : "top-0"} z-50 w-full border-b border-border/40 bg-background/85 backdrop-blur-xl`}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          <div className="flex justify-between items-center h-20">
            <div className="flex-shrink-0">
              <Link href="/" className="flex items-center group">
                <img
                  src={logoLight}
                  alt="Solo Energia"
                  className="h-8 w-auto object-contain opacity-90 transition-all duration-300 group-hover:opacity-100 group-hover:scale-[1.04] group-hover:brightness-110"
                />
              </Link>
            </div>

            <nav className="hidden md:flex items-center gap-8">
              {navItems.map((item) => {
                const isActive = location === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`relative flex items-center gap-2 text-sm font-medium transition-colors duration-200 hover:text-primary ${isActive ? "text-primary" : "text-muted-foreground"}`}
                  >
                    <item.icon className="w-4 h-4" />
                    {item.label}
                    {(item.badge ?? 0) > 0 && (
                      <span className="absolute -top-2 -right-3 flex items-center justify-center min-w-[1.25rem] h-5 px-1 bg-primary text-primary-foreground text-[10px] font-bold rounded-full">
                        {item.badge}
                      </span>
                    )}
                    {isActive && (
                      <motion.div
                        layoutId="nav-indicator"
                        className="absolute -bottom-[28px] left-0 right-0 h-px rounded-full"
                        style={{ background: "var(--brand-gradient)" }}
                        initial={false}
                        transition={redBullSpring}
                      />
                    )}
                  </Link>
                );
              })}
            </nav>

            <div className="flex items-center gap-4">
              <div className="hidden sm:flex items-center gap-3 pl-6 border-l border-border">
                {user && (
                  <div className="flex items-center gap-3">
                    <div
                      className="w-9 h-9 rounded-full flex items-center justify-center text-white font-bold text-xs shrink-0"
                      style={{ background: "var(--brand-gradient-135)" }}
                    >
                      {getInitials(user.clientName)}
                    </div>
                    <div className="hidden lg:block">
                      <p className="text-xs font-medium text-foreground leading-tight">{user.clientName}</p>
                      <p className="text-[10px] text-muted-foreground leading-tight">{user.clientEmail}</p>
                    </div>
                    {!readOnlyView && <button
                      onClick={() => logoutMutation.mutate()}
                      disabled={logoutMutation.isPending}
                      title="Sair"
                      className="ml-1 p-2 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                    >
                      <LogOut className="w-4 h-4" />
                    </button>}
                  </div>
                )}
              </div>

              <button
                className="md:hidden p-2 text-muted-foreground hover:text-foreground transition-colors"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              >
                {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Menu */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}
            transition={redBullSpring}
            className="md:hidden border-b border-border bg-card/95 backdrop-blur-xl overflow-hidden"
          >
            <div className="px-4 py-4 space-y-2">
              {navItems.map((item) => {
                const isActive = location === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center justify-between p-4 rounded-xl transition-colors ${
                      isActive ? "bg-primary/10 text-primary border border-primary/20" : "text-muted-foreground hover:bg-secondary"
                    }`}
                  >
                    <div className="flex items-center gap-3 font-medium">
                      <item.icon className="w-5 h-5" />
                      {item.label}
                    </div>
                    {(item.badge ?? 0) > 0 && (
                      <span className="flex items-center justify-center min-w-[1.5rem] h-6 px-2 bg-primary text-primary-foreground text-xs font-bold rounded-full">
                        {item.badge}
                      </span>
                    )}
                  </Link>
                );
              })}

              {user && (
                <>
                  <div className="flex items-center gap-3 px-4 pt-3 pb-1 border-t border-border mt-2">
                    <div className="w-8 h-8 rounded-full flex items-center justify-center text-white font-bold text-xs shrink-0" style={{ background: "var(--brand-gradient-135)" }}>
                      {getInitials(user.clientName)}
                    </div>
                    <div>
                      <p className="text-xs font-medium text-foreground">{user.clientName}</p>
                      <p className="text-[10px] text-muted-foreground">{user.clientEmail}</p>
                    </div>
                  </div>
                  {!readOnlyView && <button
                    onClick={() => { setMobileMenuOpen(false); logoutMutation.mutate(); }}
                    className="w-full flex items-center gap-3 p-4 rounded-xl text-muted-foreground hover:bg-secondary transition-colors"
                  >
                    <LogOut className="w-5 h-5" />
                    <span className="font-medium">Sair</span>
                  </button>}
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <motion.div
          key={location}
          initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
          transition={redBullSpring}
        >
          {children}
        </motion.div>
      </main>

      {/* Floating AI Chat Widget — respects sectionVisibility.chat */}
      {showChat && !readOnlyView && <ChatWidget />}
    </div>
  );
}
