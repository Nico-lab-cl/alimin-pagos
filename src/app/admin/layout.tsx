"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { 
  LayoutDashboard, 
  Map, 
  AlertCircle, 
  Users, 
  CheckSquare, 
  LogOut, 
  Menu, 
  X,
  ChevronRight,
  ChevronLeft,
  Zap,
  Globe,
  Bell,
  Search,
  Mail,
  BookOpen,
  TrendingUp,
  Settings,
  BarChart3,
  History,
  MessageSquare,
  MessageCircle,
  FileSearch,
  Scale,
  Smartphone,
  FileSignature
} from "lucide-react";
import { signOut, useSession } from "next-auth/react";
import { SearchProvider, useSearch } from "@/context/SearchContext";
import { getFullPostventaData, getAdminProjects } from "@/actions/postventa";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import LogoAlimin from "@/components/shared/LogoAlimin";
import AsistentePostventa from "@/components/admin/AsistentePostventa";

const menuItems = [
  { 
    href: "/admin", 
    label: "Inicio", 
    icon: LayoutDashboard
  },
  { href: "/admin/clients", label: "Clientes", icon: Users },
  { 
    href: "/admin/receipts", 
    label: "Bandeja de Pagos", 
    icon: CheckSquare,
    subItems: [
      { href: "/admin/receipts/reservas", label: "Reservas", icon: BookOpen },
      // Estaba escondida: existia desde antes pero sin entrada en el menu, asi
      // que solo llegaba quien se supiera la URL de memoria.
      { href: "/admin/diagnostico-comprobantes", label: "Revisión de Comprobantes", icon: FileSearch },
      { href: "/admin/cuadre-caja", label: "Cuadre de Caja", icon: Scale }
    ]
  },
  { href: "/admin/lots", label: "Lotes", icon: Map },
  { href: "/admin/whatsapp", label: "WhatsApp", icon: MessageCircle },
  { href: "/admin/email", label: "Email", icon: Mail },
  { href: "/admin/proyecto-app", label: "Mi proyecto (app)", icon: Smartphone },
  // Modulo aparte, con su propia clave: manda anexos a firma real y cada
  // envio se cobra. Ver src/lib/anexos/.
  { href: "/admin/anexos", label: "Firma de anexos", icon: FileSignature },
  // OJO: /admin/email-marketing es la pagina de Informes, no el canal de correo.
  // El nombre de la carpeta quedo de antes; el canal de correo es /admin/email.
  { href: "/admin/email-marketing", label: "Informes", icon: BarChart3 },
  { href: "/admin/feedback", label: "Retroalimentación", icon: MessageSquare },
  { href: "/admin/audit", label: "Auditoría", icon: History },
  { href: "/admin/configuracion", label: "Configuración", icon: Settings },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <SearchProvider>
      <AdminLayoutContent>{children}</AdminLayoutContent>
    </SearchProvider>
  );
}

function AdminLayoutContent({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { data: session } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const { 
    search, 
    setSearch, 
    selectedClientId, 
    setSelectedClientId,
    selectedClientProject,
    setSelectedClientProject
  } = useSearch();

  const [allClients, setAllClients] = useState<any[]>([]);
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [isSidebarHovered, setIsSidebarHovered] = useState(false);
  const isCollapsed = !isSidebarHovered;

  // Load all clients for search autocomplete on mount
  useEffect(() => {
    async function loadAllClients() {
      try {
        const projectsRes = await getAdminProjects();
        const projects = projectsRes.projects || [];

        const results = await Promise.all(
          projects.map((p: any) => getFullPostventaData({ projectSlug: p.slug }))
        );

        const clients = results.flatMap((res, i) =>
          (res.data || []).map((c: any) => ({
            ...c,
            projectName: projects[i].name,
            projectSlug: projects[i].slug,
          }))
        );

        setAllClients(clients);
      } catch (err) {
        console.error("Error loading search clients:", err);
      }
    }
    
    if (session) {
      loadAllClients();
    }
  }, [session]);

  // Filter clients based on search query
  useEffect(() => {
    if (!search.trim()) {
      setSearchResults([]);
      return;
    }
    const term = search.toLowerCase();
    const filtered = allClients.filter(c => 
      c.clientName?.toLowerCase().includes(term) ||
      c.rut?.toLowerCase().includes(term) ||
      c.clientEmail?.toLowerCase().includes(term)
    ).slice(0, 8);
    setSearchResults(filtered);
  }, [search, allClients]);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Close sidebar on navigation
  useEffect(() => {
    setIsOpen(false);
  }, [pathname]);

  const handleSignOut = () => signOut({ callbackUrl: "/login" });

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 flex overflow-hidden font-outfit">
      {/* Sidebar Placeholder - Desktop Only */}
      <div className={cn(
        "hidden lg:block flex-shrink-0 transition-all duration-300",
        isSidebarHovered ? "w-64" : "w-20"
      )} />

      {/* Sidebar - Desktop & Mobile */}
      <aside
        onMouseEnter={() => setIsSidebarHovered(true)}
        onMouseLeave={() => setIsSidebarHovered(false)}
        className={cn(
          "fixed inset-y-0 left-0 z-50 bg-white border-r border-slate-200/80 transition-all duration-300",
          isOpen 
            ? "translate-x-0 w-64" 
            : isSidebarHovered 
              ? "-translate-x-full lg:translate-x-0 lg:w-64" 
              : "-translate-x-full lg:translate-x-0 lg:w-20"
        )}
      >
        <div className={cn("h-full flex flex-col p-6 transition-all duration-300", isCollapsed && "lg:px-4")}>
          {/* Logo Section */}
          <div className={cn("flex items-center justify-between mb-10 px-2", isCollapsed && "lg:px-0 lg:justify-center")}>
            {/* Colapsada va solo la hoja, que es lo unico que cabe en 20 de
                ancho. Expandida va el imagotipo completo: antes era la hoja mas
                la palabra escrita como texto, dos piezas que no calzaban entre
                si. */}
            <div className="flex items-center gap-2">
              {isCollapsed ? (
                <img src="/logo.png" alt="Alimin" className="w-8 h-8 object-contain" />
              ) : (
                <LogoAlimin className="h-9 w-auto object-contain animate-fade-in" />
              )}
            </div>
          </div>

          {/* Navigation */}
          <nav className="flex-1 space-y-1">
            {menuItems.map((item) => {
              const isActive = pathname === item.href || (item.subItems?.some(s => pathname === s.href));
              return (
                <div key={item.href} className="space-y-1">
                  <Link
                    href={item.href}
                    onClick={(e) => {
                      if (item.href === "/admin/configuracion") {
                        e.preventDefault();
                        toast.info("Módulo de Configuración disponible próximamente");
                      }
                    }}
                    className={cn(
                      "group flex items-center justify-between px-4 py-3 rounded-xl transition-all duration-200",
                      isActive 
                        ? "bg-brand-600 text-white font-semibold shadow-sm" 
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-50",
                      isCollapsed && "lg:px-0 lg:justify-center"
                    )}
                    title={isCollapsed ? item.label : undefined}
                  >
                    <div className="flex items-center gap-3">
                      <item.icon className={cn(
                        "w-5 h-5 flex-shrink-0 transition-colors",
                        isActive ? "text-white" : "text-slate-400 group-hover:text-slate-600"
                      )} />
                      {!isCollapsed && <span className="text-sm font-medium tracking-tight animate-fade-in">{item.label}</span>}
                    </div>
                    {item.subItems && !isCollapsed && (
                      <ChevronRight className={cn(
                        "w-4 h-4 opacity-50 transition-transform duration-200",
                        isActive ? "text-white rotate-90" : "rotate-0"
                      )} />
                    )}
                  </Link>
                  
                  {item.subItems && isActive && !isCollapsed && (
                    <div className="pl-6 mt-1 space-y-1">
                      {item.subItems.map((sub) => {
                        const isSubActive = pathname === sub.href;
                        return (
                          <Link
                            key={sub.href}
                            href={sub.href}
                            className={cn(
                              "flex items-center gap-2.5 px-4 py-2 rounded-lg text-xs font-medium transition-all",
                              isSubActive ? "text-brand-600 bg-brand-50/50 font-semibold" : "text-slate-500 hover:text-slate-800 hover:bg-slate-50"
                            )}
                          >
                            <sub.icon className="w-4 h-4 flex-shrink-0" />
                            <span>{sub.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          {/* Bottom Section */}
          <div className="mt-auto pt-6 border-t border-slate-100 space-y-1">
            <button
              onClick={() => toast.info("Soporte Técnico y de Operaciones disponible próximamente")}
              className={cn(
                "w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-50 text-sm font-medium transition-all text-left cursor-pointer",
                isCollapsed && "lg:px-0 lg:justify-center"
              )}
              title={isCollapsed ? "Soporte" : undefined}
            >
              <Globe className="w-5 h-5 text-slate-400 flex-shrink-0" />
              {!isCollapsed && <span className="animate-fade-in">Soporte</span>}
            </button>
            
            <button
              onClick={handleSignOut}
              className={cn(
                "w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-red-600 hover:bg-red-50/50 text-sm font-semibold transition-all text-left cursor-pointer",
                isCollapsed && "lg:px-0 lg:justify-center"
              )}
              title={isCollapsed ? "Cerrar Sesión" : undefined}
            >
              <LogOut className="w-5 h-5 text-red-500 flex-shrink-0" />
              {!isCollapsed && <span className="animate-fade-in">Cerrar Sesión</span>}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        {/* Mobile Header */}
        <header className={cn(
          "lg:hidden flex items-center justify-between p-4 transition-all duration-350 z-50 border-b",
          scrolled ? "bg-white/95 backdrop-blur-xl border-slate-200/80 shadow-sm" : "bg-white border-slate-100"
        )}>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-brand-600 flex items-center justify-center">
              <Zap className="w-4.5 h-4.5 text-white" />
            </div>
            <span className="font-bold uppercase tracking-tight text-slate-800 text-base">Alimin</span>
          </div>
          <button 
            onClick={() => setIsOpen(!isOpen)}
            className="p-2.5 rounded-xl bg-slate-50 text-slate-600 border border-slate-200"
          >
            {isOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </header>

        {/* Top Internal Header (Desktop Only) */}
        <header className="hidden lg:flex items-center justify-between px-12 py-5 bg-white border-b border-slate-200/80">
          <h2 className="text-base font-bold text-slate-800">Alimin Admin</h2>
          
          {/* Search Input in Center */}
          <div className="relative max-w-md w-full mx-8">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input 
              type="text" 
              placeholder="Buscar clientes..." 
              value={search}
              onFocus={() => setShowDropdown(true)}
              onBlur={() => setTimeout(() => setShowDropdown(false), 200)}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2 text-sm text-slate-800 placeholder-slate-400 focus:border-brand-500 outline-none transition-all font-medium"
            />
            
            {showDropdown && searchResults.length > 0 && (
              <div className="absolute left-0 right-0 mt-2 bg-white border border-slate-200 rounded-xl shadow-lg z-50 max-h-60 overflow-y-auto divide-y divide-slate-100">
                {searchResults.map((client) => (
                  <button
                    key={client.id}
                    onClick={() => {
                      setSelectedClientId(client.id);
                      setSelectedClientProject(client.projectSlug);
                      setSearch("");
                      router.push("/admin/clients");
                    }}
                    className="w-full px-4 py-3 text-left hover:bg-slate-50 transition-colors flex flex-col gap-0.5 cursor-pointer"
                  >
                    <span className="text-sm font-bold text-slate-800 uppercase">{client.clientName}</span>
                    <div className="flex items-center gap-2 text-[10px] font-bold text-slate-400">
                      <span>RUT: {client.rut}</span>
                      <span>•</span>
                      <span className="text-brand-600 bg-brand-50 border border-brand-100 px-1.5 py-0.2 rounded font-extrabold">{client.projectName} - Lote {client.lotNumber}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
          
          <div className="flex items-center gap-6">
            <button className="relative p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-500 hover:text-slate-800 transition-all shadow-sm">
              <Bell className="w-4 h-4" />
              <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-red-500 rounded-full border border-white" />
            </button>
            
            <button className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-500 hover:text-slate-800 transition-all shadow-sm">
              <BookOpen className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Content */}
        <main className="flex-1 overflow-x-hidden overflow-y-auto p-6 md:p-12 lg:px-12 lg:py-10 scroll-smooth">
          <div className="max-w-7xl mx-auto animate-fade-in pb-20">
            {children}
          </div>
        </main>
      </div>

      {/* Overlay for mobile sidebar */}
      {isOpen && (
        <div 
          className="fixed inset-0 bg-black/40 backdrop-blur-sm z-40 lg:hidden transition-all duration-300"
          onClick={() => setIsOpen(false)}
        />
      )}

      <AsistentePostventa />
    </div>
  );
}
