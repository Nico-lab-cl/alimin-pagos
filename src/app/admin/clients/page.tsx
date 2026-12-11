"use client";

import { useEffect, useState, useMemo } from "react";
import { getAdminProjects, getFullPostventaData, updateClientProfile, updateClientFinancials, toggleMultiLot, toggleAlContado, registerManualPayment, activateClientProfile, deletePaymentReceipt, updateMoraDates, getFinancialHistory, generateTemporaryPassword, archivarFichaDuplicada } from "@/actions/postventa";
import { uploadDocument, deleteDocument, getReservationDocuments } from "@/actions/documents";
import PreviewModal from "@/components/shared/PreviewModal";
import { formatCLP, formatDate, downloadCsv, esAlContado, formatFechaCsv } from "@/lib/utils";
import { Loader2, Search, User, Mail, ChevronRight, MapPin, Hash, Target, Phone, Users, X, Calendar, DollarSign, Activity, FileText, AlertTriangle, CheckCircle2, Save, Edit3, Upload, Trash2, FolderOpen, FileCheck2, Download, Eye, Key, ShieldAlert, Lock } from "lucide-react";
import { DatePicker } from "@/components/ui/DatePicker";
import ClientPOVModal from "@/components/admin/ClientPOVModal";
import { format } from "date-fns";
import { toast } from "sonner";

import { useSearch } from "@/context/SearchContext";
import ClientDetailView from "@/components/admin/ClientDetailView";
import { esClienteDePrueba } from "@/lib/clientesPrueba";
import { tipoDeMora } from "@/lib/moraTipo";

export default function ClientsPage() {
  const { search, setSearch, selectedClientId, setSelectedClientId, selectedClientProject, setSelectedClientProject } = useSearch();
  // Permite abrir una ficha por URL: /admin/clients?cliente=<id>&proyecto=<slug>.
  // El cliente seleccionado vivia solo en memoria, asi que desde la Revision de
  // Comprobantes no habia forma de enlazar a la ficha del cliente con problema:
  // habia que anotar el nombre y buscarlo a mano.
  // Se lee del navegador y no con useSearchParams a proposito: ese hook obliga
  // a envolver toda la pagina en un Suspense para que Next pueda prerenderizarla,
  // y aca solo hace falta leer el parametro una vez al abrir.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const cliente = params.get("cliente");
    const proyecto = params.get("proyecto");
    if (!cliente) return;
    setSelectedClientId(cliente);
    if (proyecto) setSelectedClientProject(proyecto);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [projects, setProjects] = useState<any[]>([]);
  const [selectedProject, setSelectedProject] = useState("");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [selectedStage, setSelectedStage] = useState("ALL");
  const [sortBy, setSortBy] = useState<"none" | "lot_asc" | "lot_desc" | "mora_desc" | "mora_asc" | "stage_asc" | "stage_desc">("none");
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedClient, setSelectedClient] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<"ALL" | "LATE" | "LATE_INTERES" | "GRACE" | "UPCOMING" | "OK">("ALL");
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>([]);
  
  // Edit State
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [editMsg, setEditMsg] = useState({ text: "", type: "" });
  const [editForm, setEditForm] = useState({ name: "", email: "", rut: "", phone: "", observation: "" });
  
  // Financial Edit State
  const [isEditingFin, setIsEditingFin] = useState(false);
  const [isSavingFin, setIsSavingFin] = useState(false);
  const [editFinMsg, setEditFinMsg] = useState({ text: "", type: "" });
  const [finForm, setFinForm] = useState({
    price_total_clp: 0,
    reservation_price: 0,
    pie: 0,
    cuotas: 0,
    valor_cuota: 0,
    last_installment_value: 0,
    installments_paid: 0,
    daily_penalty: 0,
    due_day: 5,
    grace_days: 5,
    mora_frozen: false,
    mora_status: "ACTIVO",
    penalty_mode: "AUTO",
    manual_penalty: 0,
    extra_paid_amount: 0,
    installment_ranges: [] as any[],
    debt_start_date: "",
    debt_end_date: "",
    next_payment_date: "",
    installment_start_date: ""
  });

  // Document State
  const [docs, setDocs] = useState<any[]>([]);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [previewData, setPreviewData] = useState({ url: "", title: "", type: "" });
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [docName, setDocName] = useState("");
  const [isTogglingMultiLot, setIsTogglingMultiLot] = useState(false);
  const [isTogglingAlContado, setIsTogglingAlContado] = useState(false);
  const [showPOV, setShowPOV] = useState(false);
  const [isActivating, setIsActivating] = useState(false);

  // Manual Payment State
  const [showManualPayment, setShowManualPayment] = useState(false);
  const [isRegisteringPayment, setIsRegisteringPayment] = useState(false);
  const [paymentForm, setPaymentForm] = useState({
    amount: 0,
    installmentsCount: 1,
    paidAt: new Date().toISOString().split("T")[0],
    isPie: false
  });
  const [manualPaymentFile, setManualPaymentFile] = useState<File | null>(null);

  // Manual Mora State
  const [moraStartDate, setMoraStartDate] = useState<string | null>(null);
  const [moraEndDate, setMoraEndDate] = useState<string | null>(null);
  const [isUpdatingMora, setIsUpdatingMora] = useState(false);

  // Financial History State
  const [financialHistory, setFinancialHistory] = useState<any[]>([]);
  const [loadingFinHistory, setLoadingFinHistory] = useState(false);

  const itemsPerPage = 10;

  const refreshMainData = async () => {
    if (!selectedProject) return;
    setLoading(true);
    const result = await getFullPostventaData({ projectSlug: selectedProject });
    setData(result);
    setLoading(false);
  };

  useEffect(() => {
    getAdminProjects().then((result) => {
      if (result.projects?.length) {
        setProjects(result.projects);
        setSelectedProject(result.projects[0].slug);
      }
    });
  }, []);

  useEffect(() => {
    refreshMainData();
  }, [selectedProject]);

  useEffect(() => {
    if (selectedClientId) {
      if (selectedClientProject && selectedClientProject !== selectedProject) {
        setSelectedProject(selectedClientProject);
        return;
      }
      if (data?.data) {
        const client = data.data.find((c: any) => c.id === selectedClientId);
        if (client) {
          setSelectedClient(client);
          setSelectedClientId(null);
          setSelectedClientProject(null);
          setSearch("");
        }
      }
    }
  }, [selectedClientId, selectedClientProject, data?.data, selectedProject]);

  useEffect(() => {
    setSelectedClientIds([]);
  }, [selectedProject, selectedStage, activeTab, search]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, selectedStage, selectedProject, activeTab, sortBy]);

  // Al entrar a cualquiera de las dos pestanas de mora se ordena automaticamente por mora de mayor
  // a menor, para priorizar los casos mas urgentes sin que postventa tenga que
  // recordar tocar el dropdown. Se puede seguir cambiando manualmente despues.
  useEffect(() => {
    if (activeTab === "LATE" || activeTab === "LATE_INTERES") {
      setSortBy("mora_desc");
    }
  }, [activeTab]);

  const refreshDocs = async (clientId: string, clientData: any) => {
    setLoadingDocs(true);
    try {
      const res = await getReservationDocuments(clientId);
      if (res.documents) {
        const tableDocs = res.documents.map((d: any) => ({
          id: d.id,
          name: d.name,
          date: d.created_at,
          url: `/api/documents/${d.id}`,
          fileType: d.file_type,
          type: d.type || 'table'
        }));
        
        const legacyDocs = (clientData.manual_documents || []).map((d: any, i: number) => ({
          id: `legacy-${i}`,
          name: d.name,
          date: d.uploadedAt,
          url: d.url,
          type: 'legacy'
        }));

        setDocs([...tableDocs, ...legacyDocs]);
      }
    } catch (err) {
      console.error("Error fetching documents:", err);
    } finally {
      setLoadingDocs(false);
    }
  };

  // Fetch docs and financial history when client is selected
  useEffect(() => {
    if (selectedClient) {
      setDocs([]);
      setFinancialHistory([]);
      refreshDocs(selectedClient.id, selectedClient);
      
      setLoadingFinHistory(true);
      getFinancialHistory(selectedClient.id).then(res => {
        setFinancialHistory(res.history || []);
        setLoadingFinHistory(false);
      });
    }
  }, [selectedClient?.id]);

  const handleManualPayment = async () => {
    if (!selectedClient || isRegisteringPayment) return;
    if (paymentForm.amount <= 0 || paymentForm.installmentsCount <= 0) return;
    
    setIsRegisteringPayment(true);
    try {
      let receiptUrl: string | undefined;

      if (manualPaymentFile) {
        const reader = new FileReader();
        const base64Promise = new Promise<string>((resolve) => {
          reader.onload = () => resolve(reader.result as string);
          reader.readAsDataURL(manualPaymentFile);
        });
        receiptUrl = await base64Promise;
      }

      const res = await registerManualPayment(selectedClient.id, {
        amount: paymentForm.amount,
        installmentsCount: paymentForm.installmentsCount,
        paidAt: paymentForm.paidAt,
        isPie: paymentForm.isPie,
        receiptUrl
      });
      
      if (res.error) {
        alert(res.error);
      } else {
        setShowManualPayment(false);
        setPaymentForm({ amount: 0, installmentsCount: 1, paidAt: new Date().toISOString().split("T")[0], isPie: false });
        setManualPaymentFile(null);
        // Refresh data
        await refreshMainData();
        // Update selectedClient
        const freshData = await getFullPostventaData({ projectSlug: selectedProject });
        const updatedClient = (freshData?.data || []).find((c: any) => c.id === selectedClient.id);
        if (updatedClient) setSelectedClient(updatedClient);
      }
    } catch (e) {
      alert("Error al procesar pago");
    } finally {
      setIsRegisteringPayment(false);
    }
  };

  const handleUpdateMoraRange = async () => {
    if (!selectedClient || isUpdatingMora) return;
    setIsUpdatingMora(true);
    const res = await updateMoraDates(selectedClient.id, moraStartDate, moraEndDate);
    setIsUpdatingMora(false);
    if (res.error) {
      alert(res.error);
    } else {
      alert(res.message);
      await refreshMainData();
      const freshData = await getFullPostventaData({ projectSlug: selectedProject });
      const updatedClient = (freshData?.data || []).find((c: any) => c.id === selectedClient.id);
      if (updatedClient) setSelectedClient(updatedClient);
    }
  };

  // Archiva la copia atrasada que dejo el puente Lomas->Portal. El servidor
  // vuelve a verificar que sea la copia y no la ficha buena antes de tocar nada.
  const handleArchivarDuplicado = async (ficha: any) => {
    const confirmar = confirm(
      `Archivar la ficha duplicada de ${ficha.clientName} (Lote ${ficha.lotNumber}, ${ficha.paidCuotas}/${ficha.totalCuotas} cuotas)?

` +
      "Es la copia atrasada que dejo el puente de Lomas. La ficha buena del cliente NO se toca, y esta queda guardada en la base por si hay que revisarla."
    );
    if (!confirmar) return;

    const res = await archivarFichaDuplicada(ficha.id);
    if (res.error) toast.error(res.error);
    else {
      toast.success("Ficha duplicada archivada");
      await refreshMainData();
    }
  };

  const handleDeleteReceipt = async (receiptId: string) => {
    if (!confirm("¿Estás seguro de que deseas eliminar este comprobante? Si está aprobado, se revertirá el conteo de cuotas.")) return;
    
    const res = await deletePaymentReceipt(receiptId);
    if (res.error) {
      alert(res.error);
    } else {
      alert("Comprobante eliminado");
      await refreshMainData();
      const freshData = await getFullPostventaData({ projectSlug: selectedProject });
      const updatedClient = (freshData?.data || []).find((c: any) => c.id === selectedClient.id);
      if (updatedClient) {
          setSelectedClient(updatedClient);
          refreshDocs(updatedClient.id, updatedClient);
      }
    }
  };

  const rawClients = data?.data || [];
  const isTest = (c: any) => esClienteDePrueba(c.clientName, c.lotNumber);
  const nonTestClients = rawClients.filter((c: any) => !isTest(c));
  // Las fichas fantasma del puente Lomas (lib/fichasDuplicadas.ts) son la copia
  // atrasada de un cliente que ya esta en el portal: se siguen viendo en "Todos
  // los Clientes" para poder archivarlas, pero no son un cliente mas ni una mora
  // mas, asi que no entran en ningun contador.
  const fichasVigentes = nonTestClients.filter((c: any) => !c.isGhostDuplicate);
  const fichasFantasma = nonTestClients.filter((c: any) => c.isGhostDuplicate);
  const testClients = rawClients.filter((c: any) => isTest(c));

  const uniqueStages: string[] = Array.from(new Set(nonTestClients.map((c: any) => c.lotStage).filter(Boolean)));
  
  const stageCounts = uniqueStages.reduce((acc: any, stage: string) => {
    acc[stage] = nonTestClients.filter((c: any) => c.lotStage === stage).length;
    return acc;
  }, {});

  const stats = useMemo(() => {
    // Lomas del Mar cuenta "mora congelada" dentro de "Al Dia" (igual que su
    // panel original en aliminlomasdelmar.com). Los demas proyectos mantienen
    // el criterio anterior (congelados no cuentan en ninguna pestana con nombre,
    // solo en "Todos los Clientes") para no cambiarles nada.
    const okStatuses = selectedProject === "lomas-del-mar"
      ? ["OK", "COMPLETED", "FROZEN"]
      : ["OK", "COMPLETED"];
    return {
      total: fichasVigentes.length,
      late: fichasVigentes.filter((c: any) => tipoDeMora(c) === "CUOTAS").length,
      lateIntereses: fichasVigentes.filter((c: any) => tipoDeMora(c) === "INTERESES").length,
      grace: fichasVigentes.filter((c: any) => c.status === "GRACE").length,
      upcoming: fichasVigentes.filter((c: any) => c.status === "UPCOMING").length,
      ok: fichasVigentes.filter((c: any) => okStatuses.includes(c.status)).length,
    };
  }, [fichasVigentes, selectedProject]);

  // Orden "natural" por numero de lote: extrae la parte numerica (ej. "L04A" -> 4)
  // para que el orden sea 1,2,3...10 en vez de alfabetico (1,10,2,3...). Ante empate
  // numerico (ej. L04A vs L04B) desempata alfabeticamente para mantener el sufijo en orden.
  // Es solo un Array.sort() en memoria sobre datos ya cargados — no llama al servidor.
  const naturalLotCompare = (a?: string | null, b?: string | null) => {
    const numA = parseInt((a || "").match(/\d+/)?.[0] || "0", 10);
    const numB = parseInt((b || "").match(/\d+/)?.[0] || "0", 10);
    if (numA !== numB) return numA - numB;
    return (a || "").localeCompare(b || "");
  };

  const filteredClients = rawClients.filter((c: any) => {
    const isTestClient = isTest(c);
    const matchesSearch = !search ||
      c.clientName?.toLowerCase().includes(search.toLowerCase()) ||
      c.clientEmail?.toLowerCase().includes(search.toLowerCase()) ||
      c.rut?.toLowerCase().includes(search.toLowerCase()) ||
      c.lotNumber?.toString().toUpperCase().includes(search.toUpperCase());

    if (selectedStage === "PRUEBAS") {
      if (!isTestClient) return false;
    } else {
      if (isTestClient) return false;
    }

    if (selectedStage === "MULTILOTE") {
      if (!c.isMultiLot) return false;
    } else if (selectedStage !== "ALL" && selectedStage !== "PRUEBAS") {
      if (!c.lotStage || c.lotStage.toString().toUpperCase() !== selectedStage.toUpperCase()) return false;
    }

    // Lomas del Mar cuenta "mora congelada" dentro de "Al Dia" (ver stats arriba);
    // los demas proyectos mantienen el criterio anterior.
    const okStatusesForTab = selectedProject === "lomas-del-mar"
      ? ["OK", "COMPLETED", "FROZEN"]
      : ["OK", "COMPLETED"];

    if (activeTab !== "ALL" && c.isGhostDuplicate) return false;

    if (activeTab === "LATE" && tipoDeMora(c) !== "CUOTAS") return false;
    if (activeTab === "LATE_INTERES" && tipoDeMora(c) !== "INTERESES") return false;
    if (activeTab === "GRACE" && c.status !== "GRACE") return false;
    if (activeTab === "UPCOMING" && c.status !== "UPCOMING") return false;
    if (activeTab === "OK" && !okStatusesForTab.includes(c.status)) return false;

    return matchesSearch;
  }).sort((a: any, b: any) => {
    if (sortBy === "lot_asc" || sortBy === "lot_desc") {
      const cmp = naturalLotCompare(a.lotNumber, b.lotNumber);
      return sortBy === "lot_asc" ? cmp : -cmp;
    }
    if (sortBy === "mora_desc" || sortBy === "mora_asc") {
      const cmp = (a.penaltyAmount || 0) - (b.penaltyAmount || 0);
      return sortBy === "mora_desc" ? -cmp : cmp;
    }
    if (sortBy === "stage_asc" || sortBy === "stage_desc") {
      // Los clientes sin etapa quedan siempre al final, no se dan vuelta con el
      // orden, para que no tapen la primera etapa al invertir.
      const sinEtapaA = !a.lotStage;
      const sinEtapaB = !b.lotStage;
      if (sinEtapaA !== sinEtapaB) return sinEtapaA ? 1 : -1;
      if (!sinEtapaA) {
        const cmp = naturalLotCompare(String(a.lotStage), String(b.lotStage));
        if (cmp !== 0) return sortBy === "stage_asc" ? cmp : -cmp;
      }
      // Dentro de la misma etapa, por numero de lote de menor a mayor.
      return naturalLotCompare(a.lotNumber, b.lotNumber);
    }
    return 0;
  });

  const handleExportCSV = async () => {
    const listToExport = selectedClientIds.length > 0
      ? filteredClients.filter((c: any) => selectedClientIds.includes(c.id))
      : filteredClients;

    const headers = ["Cliente", "RUT", "Email", "Teléfono", "Lote", "Etapa", "Valor Total Terreno", "Reserva", "Pie", "Modalidad", "Valor Cuota", "Cuotas Pagadas", "Total Cuotas", "Día de Pago", "Fecha Cuota Actual", "Fecha Cuota Siguiente", "Estado", "Tipo de Mora", "Mora Acumulada", "Saldo Pendiente"];
    const rows = listToExport.map((c: any) => [
      c.clientName || "",
      c.rut || "",
      c.clientEmail || "",
      c.clientPhone || "",
      `Lote ${c.lotNumber || ""}`,
      c.lotStage || "",
      c.totalToPay || 0,
      c.reservation_price || 0,
      c.pie || 0,
      esAlContado(c) ? "AL CONTADO" : "EN CUOTAS",
      c.currentInstallmentAmount || 0,
      c.paidCuotas || 0,
      c.totalCuotas || 0,
      c.due_day || "",
      formatFechaCsv(c.nextDueDate),
      formatFechaCsv(c.followingDueDate),
      c.status === "LATE" ? "MORA" : c.status === "FROZEN" ? "CONGELADO" : c.status === "GRACE" ? "GRACIA" : c.status === "UPCOMING" ? "AVISO" : "AL DÍA",
      tipoDeMora(c) === "CUOTAS" ? "CUOTAS VENCIDAS" : tipoDeMora(c) === "INTERESES" ? "SOLO INTERESES" : "",
      c.penaltyAmount || 0,
      c.pendingBalance || 0
    ]);

    const csvContent = "\uFEFF" + [headers.join(";"), ...rows.map((row: any) => row.map((val: any) => `"${val.toString().replace(/"/g, '""')}"`).join(";"))].join("\n");
    await downloadCsv(csvContent, `Clientes_${selectedProject}_${new Date().toISOString().split("T")[0]}.csv`);
  };

  const totalPages = Math.ceil(filteredClients.length / itemsPerPage);
  const paginatedClients = filteredClients.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  if (selectedClient) {
    return (
      <ClientDetailView
        selectedClient={selectedClient}
        onBack={() => setSelectedClient(null)}
        onUpdate={async () => {
          await refreshMainData();
          const freshData = await getFullPostventaData({ projectSlug: selectedProject });
          const updatedClient = (freshData?.data || []).find((c: any) => c.id === selectedClient.id);
          if (updatedClient) setSelectedClient(updatedClient);
        }}
        projectSlug={selectedProject}
      />
    );
  }

  return (
    <div className="w-full text-[#191c1e] font-sans">
      {/* Header Section */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-6 mb-8 border-b border-[#E2E8F0] pb-6">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <p className="text-xs font-semibold text-[#64748B] uppercase tracking-wider">Database & CRM</p>
          </div>
          <h2 className="text-3xl font-bold tracking-tight text-[#191c1e] font-headline-lg">Directorio de Clientes</h2>
          <p className="text-sm text-[#64748B] mt-1">Gestión integral de cartera y estado de cuenta.</p>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-4 w-full xl:w-auto">
          {/* Search bar */}
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#64748B]/50" />
            <input
              type="text"
              placeholder="Filtrar por nombre o RUT..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-white border border-[#E2E8F0] rounded-lg text-sm focus:border-brand-600 focus:ring-2 focus:ring-brand-600/10 focus:outline-none transition-all placeholder:text-[#64748B]/40 text-[#191c1e]"
            />
          </div>
          
          {/* Project select */}
          <select
            value={selectedProject}
            onChange={(e) => setSelectedProject(e.target.value)}
            className="w-full sm:w-auto px-4 py-2 bg-white border border-[#E2E8F0] rounded-lg text-sm text-[#191c1e] font-medium focus:border-brand-600 focus:ring-2 focus:ring-brand-600/10 focus:outline-none cursor-pointer hover:bg-slate-50 transition-all min-w-[200px]"
            style={{ appearance: "none", backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%2364748b'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' stroke-width='2' d='M19 9l-7 7-7-7'%3E%3C/path%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 1rem center", backgroundSize: "1rem" }}
          >
            {projects.map((p) => (
              <option key={p.slug} value={p.slug} className="bg-white text-[#191c1e]">{p.name}</option>
            ))}
          </select>

          {/* Stage select */}
          {/* En los proyectos sin etapas se muestra igual si hay clientes de
              prueba: sin el, una ficha de prueba no se puede abrir desde ningun lado. */}
          {(selectedProject?.toLowerCase().includes("libertad") || selectedProject?.toLowerCase().includes("alegria") || testClients.length > 0) && (
            <select
              value={selectedStage}
              onChange={(e) => setSelectedStage(e.target.value)}
              className="w-full sm:w-auto px-4 py-2 bg-white border border-[#E2E8F0] rounded-lg text-sm text-[#191c1e] font-medium focus:border-brand-600 focus:ring-2 focus:ring-brand-600/10 focus:outline-none cursor-pointer hover:bg-slate-50 transition-all min-w-[150px]"
              style={{ appearance: "none", backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%2364748b'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' stroke-width='2' d='M19 9l-7 7-7-7'%3E%3C/path%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 1rem center", backgroundSize: "1rem" }}
            >
              <option value="ALL">Filtro de Etapas: Todas</option>
              {testClients.length > 0 && <option value="PRUEBAS">Clientes Pruebas</option>}
              {uniqueStages.map((stage) => (
                <option key={stage} value={stage}>Etapa {stage}</option>
              ))}
            </select>
          )}

          {/* Orden por numero de lote, etapa o monto de mora */}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="w-full sm:w-auto px-4 py-2 bg-white border border-[#E2E8F0] rounded-lg text-sm text-[#191c1e] font-medium focus:border-brand-600 focus:ring-2 focus:ring-brand-600/10 focus:outline-none cursor-pointer hover:bg-slate-50 transition-all min-w-[190px]"
            style={{ appearance: "none", backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%2364748b'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' stroke-width='2' d='M19 9l-7 7-7-7'%3E%3C/path%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 1rem center", backgroundSize: "1rem" }}
          >
            <option value="none">Ordenar: Sin orden</option>
            <optgroup label="Por número de lote">
              <option value="lot_asc">Lote: Menor a mayor</option>
              <option value="lot_desc">Lote: Mayor a menor</option>
            </optgroup>
            {uniqueStages.length > 0 && (
              <optgroup label="Por etapa">
                <option value="stage_asc">Etapa: Menor a mayor</option>
                <option value="stage_desc">Etapa: Mayor a menor</option>
              </optgroup>
            )}
            <optgroup label="Por monto de mora">
              <option value="mora_desc">Mora: Mayor a menor</option>
              <option value="mora_asc">Mora: Menor a mayor</option>
            </optgroup>
          </select>

          {/* Export button */}
          <button 
            onClick={handleExportCSV}
            className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2 bg-white border border-[#E2E8F0] rounded-lg text-sm font-semibold text-[#191c1e] hover:bg-slate-50 transition-all cursor-pointer shadow-sm"
          >
            <Download className="w-4 h-4 text-[#64748B]" />
            <span>{selectedClientIds.length > 0 ? `Exportar (${selectedClientIds.length})` : "Exportar"}</span>
          </button>
        </div>
      </div>

      {/* Fichas fantasma del puente Lomas: se avisan aparte porque no son un
          cliente en mora, son una fila que hay que limpiar. */}
      {!loading && fichasFantasma.length > 0 && (
        <div className="mb-6 rounded-xl border border-violet-200 bg-violet-50 p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-violet-600 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-violet-900">
                {fichasFantasma.length === 1
                  ? "Hay 1 ficha duplicada en este proyecto"
                  : `Hay ${fichasFantasma.length} fichas duplicadas en este proyecto`}
              </p>
              <p className="text-xs text-violet-700 mt-0.5">
                Son copias que dejo el puente de Lomas del mismo cliente en el mismo lote, congeladas en un
                avance de cuotas atrasado. Ya no cuentan como mora ni reciben cobranza. Archivalas para sacarlas del listado.
              </p>
              <div className="mt-3 flex flex-col gap-2">
                {fichasFantasma.map((ficha: any) => (
                  <div key={ficha.id} className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-violet-900">{ficha.clientName}</span>
                    <span className="text-violet-700">
                      Lote {ficha.lotNumber} · copia con {ficha.paidCuotas}/{ficha.totalCuotas} cuotas
                    </span>
                    <button
                      onClick={() => handleArchivarDuplicado(ficha)}
                      className="px-2.5 py-1 rounded-md bg-violet-600 text-white font-semibold hover:bg-violet-700 transition-colors cursor-pointer"
                    >
                      Archivar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tabs and Counts */}
      {!loading && rawClients.length > 0 && (
        <div className="flex overflow-x-auto pb-2 mb-6 border-b border-[#E2E8F0] hide-scrollbar gap-2">
          {/* Tab: Todos */}
          <button
            onClick={() => setActiveTab("ALL")}
            className={`px-4 py-2 text-xs font-semibold tracking-wider whitespace-nowrap transition-all border-b-2 cursor-pointer ${
              activeTab === "ALL" 
                ? "border-brand-600 text-brand-600 font-bold" 
                : "border-transparent text-[#64748B] hover:text-brand-600"
            }`}
          >
            Todos los Clientes 
            <span className={`ml-2 px-2 py-0.5 rounded-full text-[10px] ${
              activeTab === "ALL" ? "bg-brand-600/10 text-brand-600" : "bg-slate-100 text-slate-600"
            }`}>
              {stats.total}
            </span>
          </button>
          
          {/* Tab: En Mora por cuotas impagas */}
          <button
            onClick={() => setActiveTab("LATE")}
            title="Clientes con cuotas vencidas sin pagar: deben capital."
            className={`px-4 py-2 text-xs font-semibold tracking-wider whitespace-nowrap transition-all border-b-2 cursor-pointer ${
              activeTab === "LATE"
                ? "border-[#EF4444] text-[#EF4444] font-bold"
                : "border-transparent text-[#64748B] hover:text-[#EF4444]"
            }`}
          >
            En Mora (Cuotas)
            <span className={`ml-2 px-2 py-0.5 rounded-full text-[10px] ${
              activeTab === "LATE" ? "bg-[#EF4444]/10 text-[#EF4444]" : "bg-red-50 text-red-500 border border-red-100"
            }`}>
              {stats.late}
            </span>
          </button>

          {/* Tab: al dia en cuotas, pero arrastra intereses */}
          <button
            onClick={() => setActiveTab("LATE_INTERES")}
            title="Clientes al día en sus cuotas que solo arrastran intereses de atrasos anteriores."
            className={`px-4 py-2 text-xs font-semibold tracking-wider whitespace-nowrap transition-all border-b-2 cursor-pointer ${
              activeTab === "LATE_INTERES"
                ? "border-[#EA580C] text-[#EA580C] font-bold"
                : "border-transparent text-[#64748B] hover:text-[#EA580C]"
            }`}
          >
            Solo Intereses
            <span className={`ml-2 px-2 py-0.5 rounded-full text-[10px] ${
              activeTab === "LATE_INTERES" ? "bg-[#EA580C]/10 text-[#EA580C]" : "bg-orange-50 text-orange-600 border border-orange-100"
            }`}>
              {stats.lateIntereses}
            </span>
          </button>

          {/* Tab: Días de Gracia */}
          <button
            onClick={() => setActiveTab("GRACE")}
            className={`px-4 py-2 text-xs font-semibold tracking-wider whitespace-nowrap transition-all border-b-2 cursor-pointer ${
              activeTab === "GRACE" 
                ? "border-[#F59E0B] text-amber-700 font-bold" 
                : "border-transparent text-[#64748B] hover:text-amber-700"
            }`}
          >
            Días de Gracia 
            <span className={`ml-2 px-2 py-0.5 rounded-full text-[10px] ${
              activeTab === "GRACE" ? "bg-[#F59E0B]/10 text-amber-700" : "bg-amber-50 text-amber-700 border border-amber-100"
            }`}>
              {stats.grace}
            </span>
          </button>

          {/* Tab: Próximos Venc. */}
          <button
            onClick={() => setActiveTab("UPCOMING")}
            className={`px-4 py-2 text-xs font-semibold tracking-wider whitespace-nowrap transition-all border-b-2 cursor-pointer ${
              activeTab === "UPCOMING" 
                ? "border-[#6366F1] text-[#6366F1] font-bold" 
                : "border-transparent text-[#64748B] hover:text-[#6366F1]"
            }`}
          >
            Próximos Venc. 
            <span className={`ml-2 px-2 py-0.5 rounded-full text-[10px] ${
              activeTab === "UPCOMING" ? "bg-[#6366F1]/10 text-[#6366F1]" : "bg-indigo-50 text-indigo-600 border border-indigo-100"
            }`}>
              {stats.upcoming}
            </span>
          </button>

          {/* Tab: Al Día */}
          <button
            onClick={() => setActiveTab("OK")}
            className={`px-4 py-2 text-xs font-semibold tracking-wider whitespace-nowrap transition-all border-b-2 cursor-pointer ${
              activeTab === "OK" 
                ? "border-[#10B981] text-emerald-700 font-bold" 
                : "border-transparent text-[#64748B] hover:text-emerald-700"
            }`}
          >
            Al Día 
            <span className={`ml-2 px-2 py-0.5 rounded-full text-[10px] ${
              activeTab === "OK" ? "bg-[#10B981]/10 text-emerald-700" : "bg-emerald-50 text-emerald-700 border border-emerald-100"
            }`}>
              {stats.ok}
            </span>
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex flex-col items-center justify-center py-40 gap-4">
          <Loader2 className="w-10 h-10 animate-spin text-brand-600" />
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#64748B] opacity-60">Analizando Base de Datos...</p>
        </div>
      ) : (
        <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F1F5F9] border-b border-[#E2E8F0]">
                  <th className="px-6 py-4 w-12 text-center">
                    <input
                      type="checkbox"
                      checked={filteredClients.length > 0 && filteredClients.every((c: any) => selectedClientIds.includes(c.id))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedClientIds(filteredClients.map((c: any) => c.id));
                        } else {
                          setSelectedClientIds([]);
                        }
                      }}
                      className="w-4 h-4 text-brand-600 border-[#E2E8F0] rounded focus:ring-brand-500 cursor-pointer"
                    />
                  </th>
                  <th className="px-6 py-4 text-xs font-semibold text-[#64748B] uppercase tracking-wider">Nombre del Cliente</th>
                  <th className="px-6 py-4 text-xs font-semibold text-[#64748B] uppercase tracking-wider">RUT</th>
                  <th className="px-6 py-4 text-xs font-semibold text-[#64748B] uppercase tracking-wider text-center">Lote</th>
                  <th className="px-6 py-4 text-xs font-semibold text-[#64748B] uppercase tracking-wider">Progreso de Cuotas</th>
                  <th className="px-6 py-4 text-xs font-semibold text-[#64748B] uppercase tracking-wider">Estado de Pago</th>
                  <th className="px-6 py-4 text-xs font-semibold text-[#64748B] uppercase tracking-wider text-right">{activeTab === "LATE" || activeTab === "LATE_INTERES" ? "Mora Acumulada" : "Saldo Pendiente"}</th>
                  <th className="px-6 py-4 text-xs font-semibold text-[#64748B] uppercase tracking-wider text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm text-[#191c1e]">
                {paginatedClients.map((c: any) => {
                  const isLate = c.status === "LATE";
                  // El que solo arrastra intereses esta al dia en cuotas: se
                  // marca distinto para no llamarlo igual que al que debe capital.
                  const soloIntereses = isLate && tipoDeMora(c) === "INTERESES";
                  const isGrace = c.status === "GRACE";
                  const isUpcoming = c.status === "UPCOMING";
                  const isContado = c.status === "COMPLETED";

                  let clientNameColor = "text-slate-800";
                  if (isLate) clientNameColor = soloIntereses ? "text-orange-700" : "text-red-600";
                  else if (isGrace) clientNameColor = "text-amber-700";

                  let avatarBg = "bg-brand-50 text-brand-600 border border-brand-100";
                  if (isLate) avatarBg = soloIntereses
                    ? "bg-orange-50 text-orange-700 border border-orange-200"
                    : "bg-red-50 text-red-600 border border-red-200";
                  else if (isGrace) avatarBg = "bg-amber-50 text-amber-700 border border-amber-200";
                  else if (isUpcoming) avatarBg = "bg-indigo-50 text-indigo-700 border border-indigo-200";
                  else if (isContado) avatarBg = "bg-emerald-50 text-emerald-700 border border-emerald-200";

                  let progressBarColor = "bg-brand-500";
                  if (isLate) progressBarColor = soloIntereses ? "bg-[#EA580C]" : "bg-[#EF4444]";
                  else if (isGrace) progressBarColor = "bg-[#F59E0B]";
                  else if (isUpcoming) progressBarColor = "bg-[#6366F1]";
                  else if (isContado) progressBarColor = "bg-[#10B981]";

                  let balanceColor = "text-[#191c1e]";
                  if (isLate) balanceColor = soloIntereses ? "text-[#EA580C]" : "text-[#EF4444]";

                  let badgeStyle = "bg-[#D1FAE5] text-emerald-700 border-[#10B981]/20";
                  let dotColor = "bg-[#10B981]";
                  let badgeText = "Al Día";

                  if (isLate) {
                    badgeStyle = soloIntereses
                      ? "bg-orange-50 text-[#EA580C] border-[#EA580C]/20"
                      : "bg-[#FEE2E2] text-[#EF4444] border-[#EF4444]/20";
                    dotColor = soloIntereses ? "bg-[#EA580C]" : "bg-[#EF4444]";
                    badgeText = soloIntereses
                      ? `Solo Intereses (${c.lateDays}d)`
                      : `En Mora (${c.lateDays}d)`;
                  } else if (isGrace) {
                    badgeStyle = "bg-[#FEF3C7] text-amber-700 border-[#F59E0B]/20";
                    dotColor = "bg-[#F59E0B]";
                    badgeText = "Días de Gracia";
                  } else if (isUpcoming) {
                    badgeStyle = "bg-[#E0E7FF] text-[#6366F1] border-[#6366F1]/20";
                    dotColor = "bg-[#6366F1]";
                    badgeText = "Aviso Próximo";
                  } else if (isContado) {
                    badgeStyle = "bg-[#D1FAE5] text-emerald-700 border-[#10B981]/20";
                    dotColor = "bg-[#10B981]";
                    badgeText = "Contado";
                  } else if (c.status === "FROZEN") {
                    badgeStyle = "bg-slate-100 text-slate-500 border-slate-200";
                    dotColor = "bg-slate-400";
                    badgeText = "Congelado";
                  }

                  // La ficha fantasma manda sobre cualquier otro estado: lo que
                  // hay que hacer con ella no es cobrarla, es archivarla.
                  if (c.isGhostDuplicate) {
                    badgeStyle = "bg-violet-50 text-violet-700 border-violet-200";
                    dotColor = "bg-violet-400";
                    badgeText = "Duplicado";
                    balanceColor = "text-slate-400";
                  }

                  const initials = c.clientName 
                    ? c.clientName.split(" ").filter(Boolean).map((n: string) => n[0]).join("").substring(0, 2).toUpperCase() 
                    : "CL";

                  return (
                    <tr 
                      key={c.id} 
                      onClick={() => {
                        setSelectedClient(c);
                        setIsEditing(false);
                        setIsEditingFin(false);
                        setEditMsg({ text: "", type: "" });
                        setEditFinMsg({ text: "", type: "" });
                        setEditForm({
                          name: c.clientName || "",
                          email: c.clientEmail || "",
                          rut: c.rut || "",
                          phone: c.clientPhone || "",
                          observation: c.observation || ""
                        });
                        setFinForm({
                          price_total_clp: c.totalToPay || 0,
                          reservation_price: c.reservation_price || 0,
                          pie: c.pie || 0,
                          cuotas: c.totalCuotas || 0,
                          valor_cuota: c.valor_cuota || 0,
                          last_installment_value: c.last_installment_value || c.valor_cuota || 0,
                          installments_paid: c.paidCuotas || 0,
                          daily_penalty: c.daily_penalty || 10000,
                          due_day: c.due_day || 5,
                          grace_days: c.grace_days || 5,
                          mora_frozen: c.mora_frozen || false,
                          mora_status: c.mora_status || (c.mora_frozen ? "CONGELADO" : "ACTIVO"),
                          penalty_mode: c.penalty_mode || "AUTO",
                          manual_penalty: c.manual_penalty || 0,
                          extra_paid_amount: c.extra_paid_amount || 0,
                          installment_ranges: c.installment_ranges 
                            ? (typeof c.installment_ranges === 'string' ? JSON.parse(c.installment_ranges) : c.installment_ranges)
                            : [],
                          debt_start_date: c.debt_start_date ? new Date(c.debt_start_date).toISOString().split('T')[0] : "",
                          debt_end_date: c.debt_end_date ? new Date(c.debt_end_date).toISOString().split('T')[0] : "",
                          next_payment_date: c.next_payment_date ? new Date(c.next_payment_date).toISOString().split('T')[0] : "",
                          installment_start_date: c.nextDueDate ? new Date(c.nextDueDate).toISOString().split('T')[0] : ""
                        });
                      }}
                      className="hover:bg-slate-50 transition-colors cursor-pointer group"
                    >
                      <td className="px-6 py-4 text-center w-12" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedClientIds.includes(c.id)}
                          onChange={(e) => {
                            setSelectedClientIds(prev =>
                              prev.includes(c.id) ? prev.filter(id => id !== c.id) : [...prev, c.id]
                            );
                          }}
                          className="w-4 h-4 text-brand-600 border-slate-300 rounded focus:ring-brand-500 cursor-pointer"
                        />
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-xs uppercase shrink-0 shadow-sm ${avatarBg}`}>
                            {initials}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 mb-0.5">
                              <p className={`text-sm font-bold truncate uppercase leading-none group-hover:opacity-85 transition-opacity ${clientNameColor}`}>
                                {c.clientName}
                              </p>
                              {c.isMultiLot && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/20 text-[9px] font-semibold text-[#B45309] uppercase tracking-wider">Multi-Lote</span>
                              )}
                              {c.internalStatus === 'ARCHIVED' && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[9px] font-semibold text-slate-500 uppercase tracking-wider">H-VERIFY</span>
                              )}
                              {c.observation && (
                                <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-brand-600/10 border border-brand-600/20 text-[9px] font-semibold text-brand-600 uppercase tracking-wider">
                                  <FileText className="w-2.5 h-2.5" />
                                  <span>NOTA</span>
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] text-[#64748B] lowercase truncate">{c.clientEmail}</span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-xs font-semibold text-slate-600">
                        {c.rut || "SIN RUT"}
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-col items-center">
                          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 group-hover:border-brand-600/30 transition-colors">
                            <Hash className="w-3.5 h-3.5 text-[#B45309]" />
                            <span className="text-xs font-bold text-[#191c1e]">Lote {c.lotNumber}</span>
                          </div>
                          {c.lotStage && <p className="text-[9px] text-[#64748B] uppercase tracking-wider mt-1.5">Etapa {c.lotStage}</p>}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="space-y-2 min-w-[150px]">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-[#64748B] font-medium">{c.paidCuotas}/{c.totalCuotas} Cuotas</span>
                            <span className={`${isLate ? 'text-red-500 font-bold' : 'text-brand-600 font-bold'}`}>{c.totalCuotas > 0 ? Math.round((c.paidCuotas / c.totalCuotas) * 100) : 0}%</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden border border-slate-200/50">
                            <div 
                              className={`h-full transition-all duration-500 ${progressBarColor}`}
                              style={{ 
                                width: c.totalCuotas > 0 ? `${(c.paidCuotas / c.totalCuotas) * 100}%` : '100%'
                              }} 
                            />
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-bold tracking-wider border ${badgeStyle}`}>
                          <div className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                          {badgeText}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <p className={`text-base font-bold italic tracking-tight group-hover:opacity-90 transition-opacity ${balanceColor}`}>
                          {activeTab === "LATE" || activeTab === "LATE_INTERES" ? formatCLP(c.penaltyAmount) : formatCLP(c.pendingBalance)}
                        </p>
                      </td>
                      <td className="px-6 py-4" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={async () => {
                              try {
                                toast.loading("Generando nueva contraseña...", { id: `gen-pass-${c.id}` });
                                const res = await generateTemporaryPassword(c.id);
                                if (!res.success) {
                                  toast.error(res.error || "Error al generar contraseña", { id: `gen-pass-${c.id}` });
                                  return;
                                }
                                toast.dismiss(`gen-pass-${c.id}`);
                                setData((prev: any) => {
                                  if (!prev) return prev;
                                  return {
                                    ...prev,
                                    data: prev.data.map((item: any) =>
                                      item.id === c.id ? { ...item, temp_password: res.tempPassword } : item
                                    )
                                  };
                                });
                                toast.success(`Acceso: ${c.clientName}`, {
                                  description: `Usuario: ${c.clientEmail}\nClave: ${res.tempPassword}\n✅ WhatsApp enviado al cliente`,
                                  duration: 15000,
                                  action: {
                                    label: "Copiar Clave",
                                    onClick: () => {
                                      navigator.clipboard.writeText(res.tempPassword!);
                                      toast.success("Copiada");
                                    }
                                  }
                                });
                              } catch (err) {
                                console.error("Error in password click:", err);
                                toast.error("Error al gestionar credenciales");
                              }
                            }}
                            title="Gestionar Contraseña"
                            className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all ${
                              c.temp_password 
                                ? "bg-brand-600/10 text-brand-600 border border-brand-600/20 shadow-sm" 
                                : "bg-slate-100 text-slate-400 border border-slate-200 hover:bg-slate-200 hover:text-slate-600"
                            }`}
                          >
                            <Lock className="w-3.5 h-3.5" />
                          </button>
                          
                          <button
                            onClick={() => {
                              setSelectedClient(c);
                              setIsEditing(false);
                              setIsEditingFin(false);
                              setEditMsg({ text: "", type: "" });
                              setEditFinMsg({ text: "", type: "" });
                              setEditForm({
                                name: c.clientName || "",
                                email: c.clientEmail || "",
                                rut: c.rut || "",
                                phone: c.clientPhone || "",
                                observation: c.observation || ""
                              });
                              setFinForm({
                                price_total_clp: c.totalToPay || 0,
                                reservation_price: c.reservation_price || 0,
                                pie: c.pie || 0,
                                cuotas: c.totalCuotas || 0,
                                valor_cuota: c.valor_cuota || 0,
                                last_installment_value: c.last_installment_value || c.valor_cuota || 0,
                                installments_paid: c.paidCuotas || 0,
                                daily_penalty: c.daily_penalty || 10000,
                                due_day: c.due_day || 5,
                                grace_days: c.grace_days || 5,
                                mora_frozen: c.mora_frozen || false,
                                mora_status: c.mora_status || (c.mora_frozen ? "CONGELADO" : "ACTIVO"),
                                penalty_mode: c.penalty_mode || "AUTO",
                                manual_penalty: c.manual_penalty || 0,
                                extra_paid_amount: c.extra_paid_amount || 0,
                                installment_ranges: c.installment_ranges 
                                  ? (typeof c.installment_ranges === 'string' ? JSON.parse(c.installment_ranges) : c.installment_ranges)
                                  : [],
                                debt_start_date: c.debt_start_date ? new Date(c.debt_start_date).toISOString().split('T')[0] : "",
                                debt_end_date: c.debt_end_date ? new Date(c.debt_end_date).toISOString().split('T')[0] : "",
                                next_payment_date: c.next_payment_date ? new Date(c.next_payment_date).toISOString().split('T')[0] : "",
                                installment_start_date: c.nextDueDate ? new Date(c.nextDueDate).toISOString().split('T')[0] : ""
                              });
                            }}
                            title="Ver Ficha Técnica"
                            className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 text-slate-500 hover:bg-slate-200 hover:text-slate-700 flex items-center justify-center transition-all"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          
          {paginatedClients.length === 0 && (
            <div className="text-center py-40 flex flex-col items-center justify-center">
              <Target className="w-16 h-16 mb-4 text-slate-300 opacity-50" />
              <p className="text-sm font-semibold uppercase tracking-wider text-[#64748B]">Búsqueda sin resultados en este proyecto</p>
            </div>
          )}

          {/* Pagination Controls */}
          {totalPages > 1 && (
            <div className="border-t border-[#E2E8F0] bg-slate-50 p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
              <p className="text-xs font-semibold text-[#64748B]">
                Página <span className="text-brand-600 font-bold">{currentPage}</span> de <span className="text-slate-600">{totalPages}</span>
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="px-4 py-2 rounded-lg bg-white border border-[#E2E8F0] text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
                >
                  Anterior
                </button>
                <div className="hidden sm:flex items-center gap-1">
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                    <button
                      key={page}
                      onClick={() => setCurrentPage(page)}
                      className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-semibold transition-all cursor-pointer ${currentPage === page ? "bg-brand-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}
                    >
                      {page}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  className="px-4 py-2 rounded-lg bg-white border border-[#E2E8F0] text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
                >
                  Siguiente
                </button>
              </div>
            </div>
          )}
        </div>
      )}


    </div>
  );
}
