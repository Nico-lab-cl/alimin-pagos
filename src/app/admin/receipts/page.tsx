"use client";

import { useEffect, useState, useMemo } from "react";
import { getAdminProjects, approveReceipt, approveReceiptAsInterestPayment, rejectReceipt, getAllReceipts, getReceiptFile, deletePaymentReceipt } from "@/actions/postventa";
import { formatCLP, cn, getReceiptDownloadFilename, downloadDocument, downloadCsv, parsePesos, pesosInput } from "@/lib/utils";
import {
  SCOPE_LABELS,
  receiptFormat,
  fechaDePagoComprobante,
  conceptSortKey,
} from "@/lib/receiptDocs";
import { toast } from "sonner";
import { 
  Loader2, 
  Check, 
  X, 
  Eye, 
  Download, 
  Search, 
  ChevronRight,
  ChevronLeft,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Plus,
  FileSpreadsheet,
  FileText,
  Percent,
  Trash2
} from "lucide-react";
import Link from "next/link";
import { getInstallmentDueDate } from "@/lib/financials";

const MONTHS_ES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
];

/**
 * Etiqueta del lote para la bandeja, sirviendo a los tres proyectos.
 *
 * La etapa no significa lo mismo en todos: en Lomas del Mar y Arena y Sol es
 * un numero ("1", "2") y en Libertad y Alegria es un nombre ("Libertad",
 * "Alegria"). Por eso solo se antepone "Etapa" cuando es un numero; si no,
 * "Etapa Libertad" quedaria raro.
 */
function getLotLabel(receipt: any): string {
  const number = receipt?.lot?.number;
  if (!number) return "Sin lote asignado";

  const stage = receipt?.lot?.stage;
  if (stage === null || stage === undefined || String(stage).trim() === "") {
    return `Lote ${number}`;
  }

  const stageStr = String(stage).trim();
  const stageLabel = /^\d+$/.test(stageStr) ? `Etapa ${stageStr}` : stageStr;
  return `Lote ${number} · ${stageLabel}`;
}

/**
 * Valor de la próxima cuota que amortizaría el comprobante: el tramo de
 * installment_ranges que le corresponde, o el valor_cuota del lote.
 */
function valorProximaCuota(receipt: any): number {
  const siguiente = (receipt?.reservation?.installments_paid || 0) + 1;
  let ranges: any = receipt?.reservation?.installment_ranges;
  if (typeof ranges === "string") {
    try { ranges = JSON.parse(ranges); } catch { ranges = []; }
  }
  const tramo = Array.isArray(ranges)
    ? ranges.find((r: any) => siguiente >= Number(r.from) && siguiente <= Number(r.to))
    : null;
  return tramo ? Number(tramo.amount) : receipt?.lot?.valor_cuota || 0;
}

function getInstallmentMonthStr(receipt: any): string {
  // Solo las cuotas tienen mes asociado. Pie, reserva y gastos operacionales no.
  if (!receipt || receipt.scope !== "INSTALLMENT") return "";
  
  const installmentStartDate = receipt.reservation?.installment_start_date;
  if (!installmentStartDate) return "";
  
  const startNum = receipt.nominal_installment_number || receipt.reservation?.installments_paid || 1;
  const count = receipt.installments_count || 1;
  const dueDay = receipt.reservation?.due_day ?? receipt.reservation?.project?.due_day_of_month ?? 5;
  
  try {
    const startDate = getInstallmentDueDate(installmentStartDate, startNum, dueDay);
    const startMonth = MONTHS_ES[startDate.getUTCMonth()];
    const startYear = startDate.getUTCFullYear();
    
    if (count > 1) {
      const endDate = getInstallmentDueDate(installmentStartDate, startNum + count - 1, dueDay);
      const endMonth = MONTHS_ES[endDate.getUTCMonth()];
      const endYear = endDate.getUTCFullYear();
      if (startYear === endYear) {
        return `${startMonth} - ${endMonth} ${startYear}`;
      } else {
        return `${startMonth} ${startYear} - ${endMonth} ${endYear}`;
      }
    }
    
    return `${startMonth} ${startYear}`;
  } catch (err) {
    console.error("Error calculating installment month:", err);
    return "";
  }
}

export default function ReceiptsPage() {
  const [projects, setProjects] = useState<any[]>([]);
  const [selectedProject, setSelectedProject] = useState("all");
  const [receipts, setReceipts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState<string | null>(null);
  
  const [currentPage, setCurrentPage] = useState(1);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  // Id del comprobante que se está previsualizando, para poder ofrecer la
  // descarga con su nombre correcto cuando el formato no se puede mostrar.
  const [previewDownloadId, setPreviewDownloadId] = useState<string | null>(null);
  // Archivos de comprobante ya pedidos, por id. La lista llega sin ellos (eran
  // cientos de MB en base64); se piden de a uno al mirarlos o descargarlos.
  // undefined = no pedido todavía; "" = el comprobante no tiene archivo.
  const [receiptFiles, setReceiptFiles] = useState<Record<string, string>>({});
  const itemsPerPage = 7; // Mockup shows 7 items per page

  const loadReceiptFile = async (id: string): Promise<string | null> => {
    if (receiptFiles[id] !== undefined) return receiptFiles[id];
    const result = await getReceiptFile(id);
    if (result.error) {
      toast.error(result.error);
      return null;
    }
    const url = result.receiptUrl || "";
    setReceiptFiles((prev) => ({ ...prev, [id]: url }));
    return url;
  };

  const previewReceipt = async (id: string) => {
    const url = await loadReceiptFile(id);
    if (url === null) return;
    setPreviewUrl(url);
    setPreviewDownloadId(id);
  };

  const downloadReceipt = async (id: string) => {
    const url = await loadReceiptFile(id);
    if (url === null) return;
    downloadDocument(url, getReceiptDownloadFilename(url, id));
  };

  // Active tab state: 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'
  const [activeTab, setActiveTab] = useState<"ALL" | "PENDING" | "APPROVED" | "REJECTED">("ALL");

  // Local Search state (filters client and project name)
  const [searchQuery, setSearchQuery] = useState("");

  // Orden y rango de fechas. La bandeja crecía solo hacia abajo y con el orden
  // fijo por fecha de creación: para encontrar los pagos de un cliente, o los de
  // un mes, había que paginar a mano.
  //
  // El orden por defecto es el del último movimiento (cuándo se aprobó o se
  // subió), no el de la fecha de pago: hay comprobantes con fecha de pago
  // futura (cuotas adelantadas o una fecha mal tecleada al aprobar) que quedaban
  // siempre arriba y empujaban lo recién aprobado a la tercera o cuarta página.
  const [sortKey, setSortKey] = useState<"RECIENTE" | "CLIENTE" | "FECHA" | "CONCEPTO" | "MONTO">("RECIENTE");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [fechaDesde, setFechaDesde] = useState("");
  const [fechaHasta, setFechaHasta] = useState("");

  /** Cambia la columna de orden, o invierte la dirección si ya era esa. */
  const toggleSort = (key: typeof sortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      // Fecha y monto se leen mejor de mayor a menor; el nombre, alfabético.
      setSortDir(key === "CLIENTE" || key === "CONCEPTO" ? "asc" : "desc");
    }
    setCurrentPage(1);
  };

  // Detail Modal State
  const [selectedReceipt, setSelectedReceipt] = useState<any | null>(null);
  const [showRejectionForm, setShowRejectionForm] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");
  // Confirmación de borrado de un comprobante ya procesado. Va aparte del
  // rechazo porque no es lo mismo: rechazar le avisa al cliente que su pago no
  // sirve, y eliminar deshace un pago que se aprobó por error (el caso típico
  // es el mismo comprobante aceptado dos veces).
  const [showDeleteForm, setShowDeleteForm] = useState(false);
  // Lo que dice la transferencia. Se confirma antes de aprobar, porque el
  // comprobante llega estampado con el cálculo del portal (cuota + la mora del
  // día en que el cliente lo subió), y eso no siempre es lo que pasó por el banco.
  const [showApproveForm, setShowApproveForm] = useState(false);
  // El formulario es el mismo para las dos formas de aceptar un pago: como cuota
  // o aplicándolo entero a la mora. Cambia a dónde va la plata, no los datos de
  // la transferencia que hay que confirmar.
  const [approveMode, setApproveMode] = useState<"PAGO" | "INTERES">("PAGO");
  const [approveDate, setApproveDate] = useState("");
  const [approveAmount, setApproveAmount] = useState(0);
  // Cuántas cuotas cubre la transferencia. Viene con lo que marcó el cliente al
  // subirla, que muchas veces es 1 aunque haya pagado 2.
  const [approveCount, setApproveCount] = useState(1);

  // Load Projects on mount
  useEffect(() => {
    getAdminProjects().then((result) => {
      if (result.projects?.length) {
        setProjects(result.projects);
      }
    });
  }, []);

  // Load receipts when project changes
  const loadReceipts = () => {
    setLoading(true);
    getAllReceipts(selectedProject).then((result) => {
      setReceipts(result.receipts || []);
      setLoading(false);
    });
  };

  useEffect(() => {
    loadReceipts();
    setCurrentPage(1); // Reset page on project change
  }, [selectedProject]);

  // Handle page reset when switching tabs
  useEffect(() => {
    setCurrentPage(1);
  }, [activeTab]);

  // Abre la confirmación con lo que trae el comprobante: la fecha en que el
  // cliente lo subió y el monto que el portal le estampó. Quien aprueba corrige
  // ambos contra la transferencia que está viendo al lado.
  const abrirAprobacion = (receipt: any, modo: "PAGO" | "INTERES" = "PAGO") => {
    setApproveMode(modo);
    const subida = receipt.created_at ? new Date(receipt.created_at) : new Date();
    setApproveDate(
      `${subida.getFullYear()}-${String(subida.getMonth() + 1).padStart(2, "0")}-${String(subida.getDate()).padStart(2, "0")}`
    );
    setApproveAmount(receipt.amount_clp || 0);
    setApproveCount(receipt.installments_count || 1);
    setShowApproveForm(true);
  };

  const handleApproveInModal = async (id: string) => {
    if (!approveDate) {
      toast.error("Indica la fecha de la transferencia");
      return;
    }
    if (!approveAmount || approveAmount <= 0) {
      toast.error("Indica el monto de la transferencia");
      return;
    }
    setProcessing(id);
    const result = await approveReceipt(id, {
      paidAt: approveDate,
      amount: approveAmount,
      installmentsCount: selectedReceipt?.scope === "INSTALLMENT" ? approveCount : undefined,
    });
    if (result.success) {
      toast.success("Pago Aprobado", {
        description: "El saldo del cliente ha sido actualizado.",
      });
      setSelectedReceipt(null); // Close modal
      setShowApproveForm(false);
      loadReceipts();
    } else {
      toast.error(result.error || "Ocurrió un fallo en la validación");
    }
    setProcessing(null);
  };

  const handleApproveAsInterestInModal = async (id: string) => {
    if (!approveDate) {
      toast.error("Indica la fecha de la transferencia");
      return;
    }
    if (!approveAmount || approveAmount <= 0) {
      toast.error("Indica el monto de la transferencia");
      return;
    }
    setProcessing(id);
    const result = await approveReceiptAsInterestPayment(id, {
      paidAt: approveDate,
      amount: approveAmount,
    });
    if (result.success) {
      let description = `Se aplicaron ${new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" }).format(result.appliedToMora || 0)} a la mora.`;
      if (result.excess && result.excess > 0) {
        description += ` Sobraron ${new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" }).format(result.excess)} — regístralos aparte como pago de cuota.`;
      }
      toast.success("Abono de Intereses Aprobado", { description, duration: 8000 });
      setSelectedReceipt(null);
      setShowApproveForm(false);
      loadReceipts();
    } else {
      toast.error(result.error || "Ocurrió un fallo en la validación");
    }
    setProcessing(null);
  };

  const handleConfirmRejectInModal = async () => {
    if (!selectedReceipt) return;
    if (!rejectionReason.trim()) {
      toast.error("Debes especificar un motivo");
      return;
    }
    const id = selectedReceipt.id;
    const reason = rejectionReason;
    
    setProcessing(id);
    const result = await rejectReceipt(id, reason);
    if (result.success) {
      toast.success("Pago Rechazado", {
        description: "El comprobante fue rechazado y el cliente ha sido notificado.",
      });
      setSelectedReceipt(null); // Close modal
      setShowRejectionForm(false);
      setShowDeleteForm(false);
      setRejectionReason("");
      setShowApproveForm(false);
      loadReceipts();
    } else {
      toast.error(result.error || "Error al procesar el rechazo");
    }
    setProcessing(null);
  };

  /**
   * Elimina el comprobante y deshace lo que su aprobación dejó puesto (cuotas,
   * caja, mora y el PDF que se le emitió al cliente). Es la salida para un
   * comprobante aceptado dos veces: hasta ahora la bandeja solo dejaba aprobar
   * o rechazar, así que un duplicado ya aprobado no se podía revertir desde acá.
   */
  const handleConfirmDeleteInModal = async () => {
    if (!selectedReceipt) return;
    const id = selectedReceipt.id;

    setProcessing(id);
    const result = await deletePaymentReceipt(id);
    if (result.success) {
      toast.success("Comprobante Eliminado", {
        description: "Se revirtió lo que había dejado su aprobación en la ficha del cliente.",
      });
      setSelectedReceipt(null);
      setShowDeleteForm(false);
      loadReceipts();
    } else {
      toast.error(result.error || "Error al eliminar el comprobante");
    }
    setProcessing(null);
  };

  // Custom date formatter (matches: 12/05/2024)
  const formatReceiptDateSimple = (date: Date | string | null | undefined): string => {
    if (!date) return "—";
    const d = new Date(date);
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  };

  // Filter receipts based on Search and Status
  /** Nombre completo del cliente, para buscar y para ordenar. */
  const nombreCliente = (r: any) =>
    `${r.reservation?.name || ""} ${r.reservation?.last_name || ""}`.trim().toLowerCase();

  /** Cuándo se tocó el comprobante por última vez: aprobado/rechazado, o subido. */
  const ultimoMovimiento = (r: any) =>
    new Date(r.processed_at || r.created_at || 0).getTime() || 0;

  const filteredReceipts = useMemo(() => {
    // El rango se compara contra la fecha de PAGO, que es la que busca
    // postventa ("los de marzo"), no contra la de creación del registro.
    const desde = fechaDesde ? new Date(`${fechaDesde}T00:00:00`).getTime() : null;
    const hasta = fechaHasta ? new Date(`${fechaHasta}T23:59:59`).getTime() : null;

    const filtrados = receipts.filter((r) => {
      // 1. Status Filter
      if (activeTab !== "ALL" && r.status !== activeTab) return false;

      // 2. Search
      const q = searchQuery.toLowerCase();
      const matchesSearch = !searchQuery ||
        r.reservation?.name?.toLowerCase().includes(q) ||
        r.reservation?.last_name?.toLowerCase().includes(q) ||
        r.reservation?.rut?.toLowerCase().includes(q) ||
        r.lot?.number?.toString().toLowerCase().includes(q) ||
        r.reservation?.project?.name?.toLowerCase().includes(q);
      if (!matchesSearch) return false;

      // 3. Rango de fechas
      if (desde || hasta) {
        const fecha = fechaDePagoComprobante(r)?.getTime();
        // Un comprobante sin ninguna fecha no puede caer dentro de un rango.
        if (fecha === undefined || fecha === null) return false;
        if (desde && fecha < desde) return false;
        if (hasta && fecha > hasta) return false;
      }

      return true;
    });

    const signo = sortDir === "asc" ? 1 : -1;
    return filtrados.sort((a, b) => {
      switch (sortKey) {
        case "CLIENTE":
          return signo * nombreCliente(a).localeCompare(nombreCliente(b), "es");
        case "MONTO":
          return signo * ((a.amount_clp || 0) - (b.amount_clp || 0));
        case "CONCEPTO":
          return signo * (conceptSortKey(a) - conceptSortKey(b));
        case "RECIENTE":
          return signo * (ultimoMovimiento(a) - ultimoMovimiento(b));
        default: {
          const fa = fechaDePagoComprobante(a)?.getTime() || 0;
          const fb = fechaDePagoComprobante(b)?.getTime() || 0;
          return signo * (fa - fb);
        }
      }
    });
  }, [receipts, activeTab, searchQuery, fechaDesde, fechaHasta, sortKey, sortDir]);

  // Pagination calculations
  const totalItems = filteredReceipts.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage);
  const startIndex = totalItems > 0 ? (currentPage - 1) * itemsPerPage + 1 : 0;
  const endIndex = Math.min(currentPage * itemsPerPage, totalItems);
  const paginatedReceipts = useMemo(() => {
    return filteredReceipts.slice(
      (currentPage - 1) * itemsPerPage,
      currentPage * itemsPerPage
    );
  }, [filteredReceipts, currentPage]);

  // Export to Excel/CSV function (Spanish Excel compatible)
  const handleExportExcel = async () => {
    const headers = [
      "Fecha de Pago", 
      "Cliente", 
      "RUT", 
      "Proyecto", 
      "Lote", 
      "Etapa", 
      "Monto (CLP)", 
      "Concepto", 
      "Estado", 
      "Motivo de Rechazo"
    ];
    
    const rows = filteredReceipts.map((r: any) => [
      formatReceiptDateSimple(r.created_at),
      `${r.reservation?.name || ""} ${r.reservation?.last_name || ""}`.trim(),
      r.reservation?.rut || "",
      r.reservation?.project?.name || "",
      r.lot?.number || "",
      r.lot?.stage || "",
      r.amount_clp,
      r.scope === "INSTALLMENT"
        ? `Cuota ${String(r.nominal_installment_number || r.reservation?.installments_paid || 1).padStart(2, '0')}`
        : (SCOPE_LABELS[r.scope] || r.scope),
      r.status === "PENDING" ? "Pendiente" : r.status === "APPROVED" ? "Aprobado" : "Rechazado",
      r.rejection_reason || ""
    ]);

    const csvContent = "\uFEFF" + [
      headers.join(";"), 
      ...rows.map(row => row.map(val => `"${String(val).replace(/"/g, '""')}"`).join(";"))
    ].join("\r\n");

    await downloadCsv(csvContent, `bandeja_pagos_${activeTab.toLowerCase()}_${selectedProject}.csv`);
    toast.success("Excel/CSV exportado exitosamente");
  };

  // Generate page numbers with ellipsis [ < ] [ 1 ] [ 2 ] [ 3 ] [ ... ] [ 6 ] [ > ]
  const renderPageButtons = () => {
    const pages: (number | string)[] = [];
    
    if (totalPages <= 5) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      
      if (currentPage > 3) {
        pages.push("ellipsis-1");
      }
      
      const start = Math.max(2, currentPage - 1);
      const end = Math.min(totalPages - 1, currentPage + 1);
      
      for (let i = start; i <= end; i++) {
        if (!pages.includes(i)) pages.push(i);
      }
      
      if (currentPage < totalPages - 2) {
        pages.push("ellipsis-2");
      }
      
      if (!pages.includes(totalPages)) {
        pages.push(totalPages);
      }
    }

    return pages.map((p, idx) => {
      if (typeof p === "string") {
        return (
          <span key={`ellipsis-${idx}`} className="w-8 h-8 flex items-center justify-center text-slate-400 font-bold text-xs">
            ...
          </span>
        );
      }
      
      return (
        <button
          key={p}
          onClick={() => setCurrentPage(p)}
          className={cn(
            "w-8 h-8 rounded-lg text-xs font-bold transition-all border",
            currentPage === p 
              ? "bg-brand-600 text-white border-brand-600 shadow-sm" 
              : "bg-white text-slate-500 border-slate-200 hover:bg-slate-50"
          )}
        >
          {p}
        </button>
      );
    });
  };

  return (
    <div className="space-y-6 text-slate-800 animate-fade-in font-outfit">
      
      {/* Top Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-bold text-slate-900 tracking-tight leading-none">
            Bandeja de Pagos
          </h1>
        </div>

        {/* Header Tools */}
        <div className="flex items-center gap-3">
          {/* Subtle Project dropdown next to layout buttons to preserve multi-project filtering */}
          <select
            value={selectedProject}
            onChange={(e) => setSelectedProject(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold uppercase tracking-wider outline-none cursor-pointer hover:bg-slate-50 transition-all shadow-sm focus:border-brand-500"
            style={{ 
              appearance: "none", 
              backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%23475569'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' stroke-width='2.5' d='M19 9l-7 7-7-7'%3E%3C/path%3E%3C/svg%3E")`, 
              backgroundRepeat: "no-repeat", 
              backgroundPosition: "right 0.8rem center", 
              backgroundSize: "0.5rem",
              paddingRight: "2rem"
            }}
          >
            <option value="all">TODOS LOS PROYECTOS</option>
            {projects.map((p) => (
              <option key={p.slug} value={p.slug}>{p.name.toUpperCase()}</option>
            ))}
          </select>

          <button
            onClick={handleExportExcel}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold transition-all shadow-sm"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            Exportar Excel
          </button>

          <Link
            href="/admin/clients"
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition-all shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            Nuevo Ingreso
          </Link>
        </div>
      </div>

      {/* Tabs & Search Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        
        {/* Navigation Tabs (Todos, Pendientes, Aprobados, Rechazados) */}
        <div className="inline-flex p-1 bg-slate-100/90 rounded-2xl border border-slate-200/50 w-fit">
          <button
            onClick={() => setActiveTab("ALL")}
            className={cn(
              "px-5 py-2.5 rounded-xl text-xs font-bold tracking-tight transition-all duration-200",
              activeTab === "ALL"
                ? "bg-white text-slate-800 shadow-sm border border-slate-200/60 font-black"
                : "text-slate-500 hover:text-slate-800"
            )}
          >
            Todos
          </button>
          <button
            onClick={() => setActiveTab("PENDING")}
            className={cn(
              "px-5 py-2.5 rounded-xl text-xs font-bold tracking-tight transition-all duration-200",
              activeTab === "PENDING"
                ? "bg-white text-slate-800 shadow-sm border border-slate-200/60 font-black"
                : "text-slate-500 hover:text-slate-800"
            )}
          >
            Pendientes
          </button>
          <button
            onClick={() => setActiveTab("APPROVED")}
            className={cn(
              "px-5 py-2.5 rounded-xl text-xs font-bold tracking-tight transition-all duration-200",
              activeTab === "APPROVED"
                ? "bg-white text-slate-800 shadow-sm border border-slate-200/60 font-black"
                : "text-slate-500 hover:text-slate-800"
            )}
          >
            Aprobados
          </button>
          <button
            onClick={() => setActiveTab("REJECTED")}
            className={cn(
              "px-5 py-2.5 rounded-xl text-xs font-bold tracking-tight transition-all duration-200",
              activeTab === "REJECTED"
                ? "bg-white text-slate-800 shadow-sm border border-slate-200/60 font-black"
                : "text-slate-500 hover:text-slate-800"
            )}
          >
            Rechazados
          </button>
        </div>

        {/* Búsqueda y rango de fechas (a la derecha de las pestañas) */}
        <div className="flex flex-col sm:flex-row gap-2 w-full md:w-auto md:ml-auto">
          <div className="relative max-w-xs w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <input
              type="text"
              placeholder="Buscar cliente, RUT, lote o proyecto..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-white border border-slate-200 rounded-xl pl-9 pr-4 py-2 text-xs font-semibold text-slate-700 placeholder-slate-400 focus:border-brand-500 outline-none transition-all shadow-sm"
            />
          </div>
          <button
            onClick={() => {
              setSortKey("RECIENTE");
              setSortDir("desc");
              setCurrentPage(1);
            }}
            title="Lo último que se aprobó, rechazó o subió, arriba"
            className={cn(
              "px-3 py-2 rounded-xl text-xs font-bold border transition-all shadow-sm whitespace-nowrap cursor-pointer",
              sortKey === "RECIENTE"
                ? "bg-brand-50 text-brand-700 border-brand-200"
                : "bg-white text-slate-500 border-slate-200 hover:bg-slate-50"
            )}
          >
            Últimos movimientos
          </button>
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={fechaDesde}
              onChange={(e) => {
                setFechaDesde(e.target.value);
                setCurrentPage(1);
              }}
              title="Pagos desde"
              className="bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-700 focus:border-brand-500 outline-none transition-all shadow-sm"
            />
            <span className="text-[10px] font-black text-slate-400 uppercase">a</span>
            <input
              type="date"
              value={fechaHasta}
              onChange={(e) => {
                setFechaHasta(e.target.value);
                setCurrentPage(1);
              }}
              title="Pagos hasta"
              className="bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-700 focus:border-brand-500 outline-none transition-all shadow-sm"
            />
            {(fechaDesde || fechaHasta) && (
              <button
                onClick={() => {
                  setFechaDesde("");
                  setFechaHasta("");
                  setCurrentPage(1);
                }}
                title="Quitar filtro de fechas"
                className="px-2 py-2 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Table Container */}
      {loading ? (
        <div className="flex flex-col items-center justify-center py-40 gap-4 bg-slate-50 rounded-[2rem] border border-slate-200/50">
          <Loader2 className="w-10 h-10 animate-spin text-brand-600" />
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-slate-400">Cargando registros...</p>
        </div>
      ) : paginatedReceipts.length === 0 ? (
        <div className="text-center py-32 rounded-[2rem] border border-slate-200/60 bg-slate-50 flex flex-col items-center justify-center p-6">
          <div className="w-16 h-16 rounded-full bg-brand-50 flex items-center justify-center mb-4 border border-brand-100 shadow-sm">
            <Check className="w-6 h-6 text-brand-600" />
          </div>
          <h3 className="text-lg font-bold text-slate-900 mb-1 tracking-tight">Sin Comprobantes</h3>
          <p className="text-xs font-medium text-slate-500 max-w-sm">
            No se encontraron comprobantes con el estado actual o los criterios de búsqueda.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200/60 rounded-[2rem] p-6 shadow-sm">
          
          {/* Table Header Row (Desktop only). Cliente, Cuota, Monto y Fecha
              ordenan al hacer clic; el resto son etiquetas. */}
          <div className="hidden md:grid grid-cols-12 gap-4 px-4 py-3 text-[10px] font-black text-slate-400 tracking-wider uppercase border-b border-slate-100 mb-2">
            <button
              onClick={() => toggleSort("CLIENTE")}
              className="col-span-3 text-left hover:text-slate-700 transition-colors cursor-pointer flex items-center gap-1"
            >
              Cliente {sortKey === "CLIENTE" && <span>{sortDir === "asc" ? "↑" : "↓"}</span>}
            </button>
            <div className="col-span-2">Proyecto y Lote</div>
            <button
              onClick={() => toggleSort("CONCEPTO")}
              className="col-span-1 text-center hover:text-slate-700 transition-colors cursor-pointer flex items-center justify-center gap-1"
            >
              Cuota {sortKey === "CONCEPTO" && <span>{sortDir === "asc" ? "↑" : "↓"}</span>}
            </button>
            <button
              onClick={() => toggleSort("MONTO")}
              className="col-span-2 text-left hover:text-slate-700 transition-colors cursor-pointer flex items-center gap-1"
            >
              Monto {sortKey === "MONTO" && <span>{sortDir === "asc" ? "↑" : "↓"}</span>}
            </button>
            <button
              onClick={() => toggleSort("FECHA")}
              className="col-span-1.5 text-left hover:text-slate-700 transition-colors cursor-pointer flex items-center gap-1"
            >
              Fecha de Pago {sortKey === "FECHA" && <span>{sortDir === "asc" ? "↑" : "↓"}</span>}
            </button>
            <div className="col-span-1">Estado</div>
            <div className="col-span-1 text-center">Comprobante</div>
            <div className="col-span-0.5 text-right"></div>
          </div>

          {/* Row Items */}
          <div className="divide-y divide-slate-100">
            {paginatedReceipts.map((receipt: any) => {
              const clientName = `${receipt.reservation?.name || ""} ${receipt.reservation?.last_name || ""}`.trim() || "Cliente Sin Nombre";
              const clientRut = receipt.reservation?.rut || "Sin RUT";
              const projectName = receipt.reservation?.project?.name || "Proyecto Sin Nombre";
              
              // Installment Progress format e.g. "04 / 24" or "Pie"
              let quotaText = "—";
              if (receipt.scope === "INSTALLMENT") {
                const totalCuotas = receipt.lot?.cuotas || 24;
                const instNum = receipt.nominal_installment_number || receipt.reservation?.installments_paid || 1;
                quotaText = `${String(instNum).padStart(2, '0')} / ${String(totalCuotas).padStart(2, '0')}`;
              } else {
                quotaText = SCOPE_LABELS[receipt.scope] || "—";
              }

              // Amount Formatted with Space e.g. "$ 1.450.000"
              const formattedMonto = `$ ${receipt.amount_clp.toLocaleString("es-CL")}`;

              return (
                <div
                  key={receipt.id}
                  className="grid grid-cols-1 md:grid-cols-12 items-center gap-4 py-4 px-4 hover:bg-slate-50/50 transition-all rounded-xl"
                >
                  {/* Column 1: Cliente */}
                  <div className="col-span-3">
                    <span className="md:hidden block text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Cliente:</span>
                    <div className="font-bold text-slate-800 text-sm leading-tight">{clientName}</div>
                    <div className="text-slate-400 text-xs mt-0.5 font-medium">{clientRut}</div>
                    {receipt.pagoTarjeta && (
                      <span
                        className="inline-block mt-1 bg-brand-50 text-brand-700 text-[9px] font-extrabold px-2 py-0.5 rounded-md border border-brand-100 uppercase tracking-wider"
                        title={`Banchile Pagos · ref. ${receipt.pagoTarjeta.referencia}${receipt.pagoTarjeta.autorizacion ? ` · aut. ${receipt.pagoTarjeta.autorizacion}` : ""}`}
                      >
                        Pagado con tarjeta{receipt.pagoTarjeta.ambiente === "pruebas" ? " (prueba)" : ""}
                      </span>
                    )}
                  </div>

                  {/* Column 2: Proyecto y Lote */}
                  <div className="col-span-2 text-slate-600 text-xs font-semibold">
                    <span className="md:hidden block text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Proyecto y Lote:</span>
                    <div>{projectName}</div>
                    <div className="text-[11px] text-slate-500 font-medium mt-0.5">{getLotLabel(receipt)}</div>
                  </div>

                  {/* Column 3: Cuota */}
                  <div className="col-span-1 text-slate-600 text-xs font-bold md:text-center">
                    <span className="md:hidden block text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Cuota:</span>
                    <div>{quotaText}</div>
                    {receipt.scope === "INSTALLMENT" && (
                      <div className="text-[10px] text-slate-400 font-medium mt-0.5">
                        {getInstallmentMonthStr(receipt)}
                      </div>
                    )}
                  </div>

                  {/* Column 4: Monto */}
                  <div className="col-span-2 font-bold text-slate-900 text-sm">
                    <span className="md:hidden block text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Monto:</span>
                    {formattedMonto}
                  </div>

                  {/* Column 5: Fecha de Pago */}
                  <div className="col-span-1.5 text-slate-500 text-xs font-semibold">
                    <span className="md:hidden block text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Fecha de Pago:</span>
                    {(() => {
                      const fechaPago = fechaDePagoComprobante(receipt);
                      const futura = !!fechaPago && fechaPago.getTime() > Date.now();
                      return (
                        <span
                          className={cn(futura && "text-amber-700")}
                          title={futura ? "Fecha de pago en el futuro: revisa si se tecleó mal al aprobar" : undefined}
                        >
                          {formatReceiptDateSimple(fechaPago)}
                          {futura && <AlertCircle className="inline w-3 h-3 ml-1 -mt-0.5" />}
                        </span>
                      );
                    })()}
                  </div>

                  {/* Column 6: Estado */}
                  <div className="col-span-1">
                    <span className="md:hidden block text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Estado:</span>
                    {receipt.status === "PENDING" && (
                      <span className="inline-flex px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/50">
                        Pendiente
                      </span>
                    )}
                    {receipt.status === "APPROVED" && (
                      <span className="inline-flex px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/50">
                        Aprobado
                      </span>
                    )}
                    {receipt.status === "REJECTED" && (
                      <span className="inline-flex px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-red-50 text-red-700 border border-red-200/50">
                        Rechazado
                      </span>
                    )}
                  </div>

                  {/* Column 7: Comprobante */}
                  <div className="col-span-1 flex items-center md:justify-center gap-1.5">
                    <span className="md:hidden block text-[9px] font-bold text-slate-400 uppercase tracking-wider mr-auto">Comprobante:</span>
                    <button
                      onClick={() => previewReceipt(receipt.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
                      title="Previsualizar Comprobante"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => downloadReceipt(receipt.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                      title="Descargar Comprobante"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Column 8: Acciones */}
                  <div className="col-span-1.5 text-right flex md:block items-center justify-end w-full">
                    <span className="md:hidden block text-[9px] font-bold text-slate-400 uppercase tracking-wider mr-auto">Detalle:</span>
                    <button
                      onClick={() => {
                        setSelectedReceipt(receipt);
                        loadReceiptFile(receipt.id);
                        setShowRejectionForm(false);
                        setShowDeleteForm(false);
                        setRejectionReason("");
                        setShowApproveForm(false);
                      }}
                      className="px-3 py-1.5 border border-brand-600 text-brand-600 hover:bg-brand-50 font-bold text-[11px] rounded-lg transition-all shadow-sm"
                    >
                      Ver Detalle
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination Footer (Mockup Style) */}
          {totalPages > 1 && (
            <div className="flex flex-col sm:flex-row items-center justify-between border-t border-slate-100 pt-4 mt-4 gap-4 text-slate-400 text-xs font-semibold px-2">
              <p>
                Mostrando {startIndex} a {endIndex} de {totalItems} resultados
              </p>
              
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                  disabled={currentPage === 1}
                  className="w-8 h-8 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-500 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                
                {renderPageButtons()}
                
                <button
                  onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                  disabled={currentPage === totalPages}
                  className="w-8 h-8 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-500 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Full Screen Image/PDF Preview Modal */}
      {previewUrl && (
        <div 
          className="fixed inset-0 z-[200] flex items-center justify-center p-4 md:p-10 animate-fade-in"
          onClick={() => setPreviewUrl(null)}
        >
          <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" />
          
          <button 
            className="absolute top-6 right-6 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-all z-10 border border-white/10"
            onClick={() => setPreviewUrl(null)}
          >
            <X className="w-5 h-5" />
          </button>

          <div 
            className="relative w-full max-w-4xl h-[85vh] flex items-center justify-center animate-scale-up"
            onClick={(e) => e.stopPropagation()}
          >
            {/*
              El formato se decide por los bytes del archivo, no por el mime que
              venga escrito: si no, una foto sacada con iPhone (HEIC) caia en el
              <img> y postventa veia el icono de imagen rota, sin ninguna pista
              de que el comprobante en realidad estaba bien.
            */}
            {(() => {
              const preview = receiptFormat(previewUrl);
              if (!preview.url) {
                // Pago migrado de la planilla o condonación administrativa: no
                // hay archivo que mostrar y tampoco nada que descargar.
                return (
                  <div className="max-w-md w-full bg-white rounded-2xl shadow-2xl p-8 flex flex-col items-center text-center gap-3">
                    <FileText className="w-12 h-12 text-slate-300" />
                    <p className="text-sm font-black text-slate-800 uppercase tracking-wide">
                      Sin comprobante digital
                    </p>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Este pago se registró sin adjuntar la transferencia. El respaldo del
                      cliente es el recibo oficial que emite Alimin.
                    </p>
                  </div>
                );
              }
              if (preview.kind === "pdf") {
                return (
                  <iframe
                    src={preview.url}
                    className="w-full h-full rounded-2xl border border-white/10 shadow-2xl bg-white"
                    title="Comprobante"
                  />
                );
              }
              if (preview.kind === "image" && preview.previewable) {
                return (
                  <img
                    src={preview.url}
                    className="max-w-full max-h-full object-contain rounded-2xl shadow-2xl bg-white p-2 border border-white/10"
                    alt="Comprobante"
                  />
                );
              }
              return (
                <div className="max-w-md w-full bg-white rounded-2xl shadow-2xl p-8 flex flex-col items-center text-center gap-3">
                  <FileText className="w-12 h-12 text-slate-300" />
                  <p className="text-sm font-black text-slate-800 uppercase tracking-wide">
                    Formato {preview.ext.toUpperCase()}
                  </p>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {preview.ext === "heic"
                      ? "Es una foto de iPhone. El navegador no la puede mostrar acá, pero el archivo está bien: descárgalo y ábrelo con el visor de fotos del computador."
                      : "El navegador no puede mostrar este tipo de archivo. Descárgalo para abrirlo en el computador."}
                  </p>
                  <button
                    onClick={() =>
                      previewDownloadId &&
                      downloadDocument(previewUrl, getReceiptDownloadFilename(previewUrl, previewDownloadId))
                    }
                    className="mt-2 inline-flex items-center gap-2 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold rounded-xl transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    Descargar comprobante
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Interactive Detail Modal (Ver Detalle) */}
      {selectedReceipt && (
        <div 
          className="fixed inset-0 z-[150] flex items-center justify-center p-4 animate-fade-in"
          onClick={() => {
            if (!processing) {
              setSelectedReceipt(null);
              setShowRejectionForm(false);
              setShowDeleteForm(false);
              setRejectionReason("");
              setShowApproveForm(false);
            }
          }}
        >
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/45 backdrop-blur-sm" />

          {/* Modal Container */}
          <div 
            className="relative bg-white border border-slate-200 rounded-3xl max-w-3xl w-full shadow-xl p-6 md:p-8 animate-scale-up text-slate-800 flex flex-col md:grid md:grid-cols-2 gap-6 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Left side: Information details */}
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h3 className="text-xl font-bold text-slate-900">Detalle de Pago</h3>
                <button
                  onClick={() => {
                    setSelectedReceipt(null);
                    setShowRejectionForm(false);
                    setShowDeleteForm(false);
                    setRejectionReason("");
                    setShowApproveForm(false);
                  }}
                  className="p-1.5 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Status Indicator */}
              <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
                <span className="text-xs font-semibold text-slate-400">Estado del Pago:</span>
                {selectedReceipt.status === "PENDING" && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200">
                    Pendiente de Aprobación
                  </span>
                )}
                {selectedReceipt.status === "APPROVED" && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Aprobado
                  </span>
                )}
                {selectedReceipt.status === "REJECTED" && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-50 text-red-700 border border-red-200">
                    Rechazado
                  </span>
                )}
              </div>

              {/* Info Blocks */}
              <div className="grid grid-cols-2 gap-x-4 gap-y-3.5 text-xs font-semibold">
                <div>
                  <span className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Cliente</span>
                  <span className="text-slate-800 block text-sm">{`${selectedReceipt.reservation?.name || ""} ${selectedReceipt.reservation?.last_name || ""}`.trim()}</span>
                  <span className="text-slate-400 text-xs mt-0.5 block">{selectedReceipt.reservation?.rut || "Sin RUT"}</span>
                </div>
                {selectedReceipt.pagoTarjeta && (
                  <div className="col-span-2 bg-brand-50 border border-brand-100 rounded-lg px-3 py-2 text-brand-800">
                    <span className="block text-[10px] font-bold uppercase tracking-wider mb-0.5">
                      Pagado con tarjeta · Banchile Pagos{selectedReceipt.pagoTarjeta.ambiente === "pruebas" ? " (ambiente de pruebas, sin cobro real)" : ""}
                    </span>
                    <span className="block text-xs">
                      Referencia {selectedReceipt.pagoTarjeta.referencia}
                      {selectedReceipt.pagoTarjeta.autorizacion ? ` · Autorización ${selectedReceipt.pagoTarjeta.autorizacion}` : ""}
                      {selectedReceipt.pagoTarjeta.ultimosDigitos ? ` · Tarjeta ****${selectedReceipt.pagoTarjeta.ultimosDigitos}` : ""}
                    </span>
                    {selectedReceipt.status === "PENDING" && selectedReceipt.pagoTarjeta.motivo && (
                      <span className="block text-xs mt-1 text-amber-800">{selectedReceipt.pagoTarjeta.motivo}</span>
                    )}
                  </div>
                )}
                <div>
                  <span className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Contacto</span>
                  <span className="text-slate-600 block truncate">{selectedReceipt.reservation?.email || "Sin Email"}</span>
                  <span className="text-slate-600 block mt-0.5">{selectedReceipt.reservation?.phone || "Sin Teléfono"}</span>
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Proyecto y Lote</span>
                  <span className="text-slate-800 block text-sm">{selectedReceipt.reservation?.project?.name || "Sin Proyecto"}</span>
                  <span className="text-slate-500 block mt-0.5">{getLotLabel(selectedReceipt)}</span>
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Concepto y Cuota</span>
                  <span className="text-slate-800 block">
                    {selectedReceipt.scope === "PIE"
                      ? "Pie (Capital)"
                      : selectedReceipt.scope === "INSTALLMENT"
                        ? "Cuotas de Financiamiento"
                        : (SCOPE_LABELS[selectedReceipt.scope] || selectedReceipt.scope)}
                  </span>
                  <span className="text-brand-600 block mt-0.5 font-bold">
                    {selectedReceipt.scope === "INSTALLMENT"
                      ? `Cuota ${String(selectedReceipt.nominal_installment_number || selectedReceipt.reservation?.installments_paid || 1).padStart(2, '0')} / ${String(selectedReceipt.lot?.cuotas || 24).padStart(2, '0')}`
                      : selectedReceipt.scope === "PIE"
                        ? "Ingreso Inicial"
                        : "Cargo fuera del plan de pago"}
                  </span>
                  {selectedReceipt.scope === "INSTALLMENT" && (
                    <span className="text-slate-500 block mt-0.5 text-xs font-semibold">
                      {getInstallmentMonthStr(selectedReceipt)}
                    </span>
                  )}
                </div>
                <div className="col-span-2 pt-2 border-t border-slate-100">
                  <span className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Monto Depositado</span>
                  <span className="text-2xl font-black text-slate-900">$ {selectedReceipt.amount_clp.toLocaleString("es-CL")}</span>
                </div>
                <div className="col-span-2">
                  <span className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Fecha de Carga</span>
                  <span className="text-slate-600 font-medium block">{formatReceiptDateSimple(selectedReceipt.created_at)}</span>
                </div>
              </div>

              {/* Rejection Details */}
              {selectedReceipt.status === "REJECTED" && selectedReceipt.rejection_reason && (
                <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex items-start gap-2.5 text-xs text-red-800">
                  <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold block mb-0.5">Motivo del Rechazo:</span>
                    <p className="font-semibold text-red-700/90 leading-relaxed">{selectedReceipt.rejection_reason}</p>
                  </div>
                </div>
              )}

              {/* Action Buttons inside detail view */}
              {!showRejectionForm && !showDeleteForm && !showApproveForm ? (
                <div className="flex gap-2 pt-5 border-t border-slate-100">
                  {selectedReceipt.status === "PENDING" && (
                    <>
                      <button
                        onClick={() => abrirAprobacion(selectedReceipt)}
                        disabled={processing === selectedReceipt.id}
                        className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-bold text-xs rounded-xl shadow-sm transition-all disabled:opacity-30"
                      >
                        {processing === selectedReceipt.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                        Aprobar Pago
                      </button>
                      <button
                        onClick={() => setShowRejectionForm(true)}
                        disabled={processing === selectedReceipt.id}
                        className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 bg-white border border-slate-200 hover:bg-red-50 text-slate-600 hover:text-red-600 hover:border-red-200 font-bold text-xs rounded-xl transition-all disabled:opacity-30"
                      >
                        <X className="w-3.5 h-3.5" />
                        Rechazar Pago
                      </button>
                    </>
                  )}
                  {selectedReceipt.status === "PENDING" && selectedReceipt.scope === "INSTALLMENT" && (
                    <button
                      onClick={() => abrirAprobacion(selectedReceipt, "INTERES")}
                      disabled={processing === selectedReceipt.id}
                      className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-700 font-bold text-xs rounded-xl transition-all disabled:opacity-30"
                      title="Aplica el monto completo a la mora del cliente, sin sumar cuotas pagadas"
                    >
                      <Percent className="w-3.5 h-3.5" />
                      Abono a Intereses
                    </button>
                  )}
                  {selectedReceipt.status !== "PENDING" && (
                    <>
                      <button
                        onClick={() => {
                          setSelectedReceipt(null);
                          setShowRejectionForm(false);
                          setShowDeleteForm(false);
                          setRejectionReason("");
                          setShowApproveForm(false);
                        }}
                        className="flex-1 py-2.5 border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 transition-colors rounded-xl"
                      >
                        Cerrar Ventana
                      </button>
                      <button
                        onClick={() => setShowDeleteForm(true)}
                        disabled={processing === selectedReceipt.id}
                        className="flex items-center justify-center gap-1.5 px-4 py-2.5 bg-white border border-slate-200 hover:bg-red-50 text-slate-600 hover:text-red-600 hover:border-red-200 font-bold text-xs rounded-xl transition-all disabled:opacity-30"
                        title="Elimina el comprobante y deshace lo que dejó su aprobación"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Eliminar
                      </button>
                    </>
                  )}
                </div>
              ) : showApproveForm ? (
                /* Confirmación de lo que dice la transferencia. Estos dos datos
                   son los que mandan en todo lo que viene después: la mora se
                   calcula a esa fecha, la caja registra ese monto, y son los que
                   el cliente ve en su historial, en su recibo y en su WhatsApp. */
                <div className="pt-4 border-t border-slate-100 space-y-3 animate-fade-in">
                  <label className="block text-[10px] font-bold text-brand-600 uppercase tracking-wider">
                    {approveMode === "INTERES"
                      ? "Abono a intereses — confirma la transferencia"
                      : "Confirma lo que dice la transferencia"}
                  </label>
                  {approveMode === "INTERES" && (
                    <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-2.5 leading-relaxed">
                      El monto completo se aplica a la mora que el cliente debía a esa fecha. No suma
                      cuotas pagadas. Si sobra, se avisa para registrarlo aparte.
                    </p>
                  )}
                  <p className="text-[11px] font-semibold text-slate-500 leading-relaxed">
                    Vienen del comprobante: la fecha en que el cliente lo subió y el monto que le
                    calculó el portal. Corrígelos con lo que ves en la transferencia — si el cliente
                    pagó antes de subirla, no se le cobran los días de diferencia.
                  </p>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="block text-[9px] font-bold text-slate-400 uppercase tracking-wider">
                        Fecha de la transferencia
                      </label>
                      <input
                        type="date"
                        value={approveDate}
                        onChange={(e) => setApproveDate(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 focus:border-brand-500 focus:bg-white outline-none transition-all"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-[9px] font-bold text-slate-400 uppercase tracking-wider">
                        Monto transferido
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={pesosInput(approveAmount)}
                        onChange={(e) => setApproveAmount(parsePesos(e.target.value))}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 focus:border-brand-500 focus:bg-white outline-none transition-all"
                      />
                    </div>
                  </div>

                  {approveMode === "PAGO" && selectedReceipt.scope === "INSTALLMENT" && (() => {
                    const valorCuota = valorProximaCuota(selectedReceipt);
                    const total = selectedReceipt.lot?.cuotas || 0;
                    const pendientes = total > 0
                      ? Math.max(1, total - (selectedReceipt.reservation?.installments_paid || 0))
                      : 12;
                    const opciones = Array.from({ length: Math.min(pendientes, 6) }, (_, i) => i + 1);
                    // Cuántas cuotas completas alcanza a pagar lo transferido.
                    const alcanza = valorCuota > 0 ? Math.min(pendientes, Math.floor(approveAmount / valorCuota)) : 0;
                    return (
                      <div className="space-y-1.5">
                        <label className="block text-[9px] font-bold text-slate-400 uppercase tracking-wider">
                          Cuotas que paga
                          {(selectedReceipt.installments_count || 1) !== approveCount && (
                            <span className="ml-1 normal-case text-slate-400">
                              (el cliente marcó {selectedReceipt.installments_count || 1})
                            </span>
                          )}
                        </label>
                        <div className="flex items-center gap-1.5">
                          {opciones.map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => setApproveCount(n)}
                              className={cn(
                                "w-9 h-9 rounded-lg text-xs font-black border transition-all cursor-pointer",
                                approveCount === n
                                  ? "bg-brand-600 text-white border-brand-600 shadow-sm"
                                  : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-white"
                              )}
                            >
                              {n}
                            </button>
                          ))}
                          {pendientes > 6 && (
                            <input
                              type="number"
                              min={1}
                              max={pendientes}
                              value={approveCount}
                              onChange={(e) => setApproveCount(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                              className="w-16 bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-bold text-slate-700 focus:border-brand-500 focus:bg-white outline-none"
                              title="Más de 6 cuotas"
                            />
                          )}
                        </div>
                        {valorCuota > 0 && (
                          <p className="text-[11px] font-semibold text-slate-500">
                            {approveCount} × {formatCLP(valorCuota)} = {formatCLP(valorCuota * approveCount)}
                            {approveAmount > valorCuota * approveCount && " (lo que sobra va a la mora)"}
                          </p>
                        )}
                        {alcanza > approveCount && (
                          <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-2.5 leading-relaxed">
                            El monto alcanza para {alcanza} cuotas.{" "}
                            <button
                              type="button"
                              onClick={() => setApproveCount(alcanza)}
                              className="underline font-black cursor-pointer"
                            >
                              Marcar {alcanza}
                            </button>
                          </p>
                        )}
                      </div>
                    );
                  })()}

                  {approveAmount !== selectedReceipt.amount_clp && (
                    <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-2.5 leading-relaxed">
                      Se va a registrar {formatCLP(approveAmount)} en vez de los{" "}
                      {formatCLP(selectedReceipt.amount_clp)} que declaró el portal. Queda anotado en
                      la bitácora del cliente.
                    </p>
                  )}

                  <div className="flex gap-2 justify-end">
                    <button
                      onClick={() => setShowApproveForm(false)}
                      className="px-3.5 py-2 border border-slate-200 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-slate-50 transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={() =>
                        approveMode === "INTERES"
                          ? handleApproveAsInterestInModal(selectedReceipt.id)
                          : handleApproveInModal(selectedReceipt.id)
                      }
                      disabled={processing === selectedReceipt.id}
                      className={`flex items-center gap-1.5 px-3.5 py-2 text-white text-[11px] font-bold rounded-lg transition-all shadow-sm disabled:opacity-30 ${
                        approveMode === "INTERES"
                          ? "bg-amber-600 hover:bg-amber-700"
                          : "bg-brand-600 hover:bg-brand-700"
                      }`}
                    >
                      {processing === selectedReceipt.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                      {approveMode === "INTERES" ? "Confirmar Abono a Intereses" : "Confirmar y Aprobar"}
                    </button>
                  </div>
                </div>
              ) : showRejectionForm ? (
                /* Inline Rejection Reason Panel */
                <div className="pt-4 border-t border-slate-100 space-y-3 animate-fade-in">
                  <label className="block text-[10px] font-bold text-red-600 uppercase tracking-wider">Especifica el Motivo del Rechazo:</label>
                  <textarea
                    rows={3}
                    value={rejectionReason}
                    onChange={(e) => setRejectionReason(e.target.value)}
                    placeholder="Escribe aquí el motivo del rechazo para que el cliente lo reciba en su portal..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-semibold text-slate-700 placeholder-slate-400 focus:border-red-500 focus:bg-white outline-none transition-all resize-none"
                  />
                  <div className="flex gap-2 justify-end">
                    <button
                      onClick={() => {
                        setShowRejectionForm(false);
                        setShowDeleteForm(false);
                        setRejectionReason("");
                        setShowApproveForm(false);
                      }}
                      className="px-3.5 py-2 border border-slate-200 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-slate-50 transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={handleConfirmRejectInModal}
                      className="px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold rounded-lg transition-all shadow-sm"
                    >
                      Confirmar Rechazo
                    </button>
                  </div>
                </div>
              ) : (
                /* Confirmación de eliminación. Se detalla qué se va a deshacer
                   para que no se confunda con un rechazo. */
                <div className="pt-4 border-t border-slate-100 space-y-3 animate-fade-in">
                  <label className="block text-[10px] font-bold text-red-600 uppercase tracking-wider">
                    Eliminar este comprobante
                  </label>
                  <div className="bg-red-50 border border-red-100 rounded-xl p-3 text-[11px] font-semibold text-red-700 leading-relaxed">
                    {selectedReceipt.status === "APPROVED" ? (
                      <>
                        Se va a deshacer todo lo que dejó esta aprobación en la ficha del cliente:
                        <ul className="list-disc pl-4 mt-1.5 space-y-0.5">
                          {selectedReceipt.scope === "INSTALLMENT" && (
                            <li>Se le descuentan las cuotas que sumó este pago.</li>
                          )}
                          {selectedReceipt.scope === "PIE" && <li>El pie vuelve a estado PENDIENTE.</li>}
                          <li>Sale de caja el monto de {formatCLP(selectedReceipt.amount_clp)}, y si abonó mora, esa mora vuelve a deberse.</li>
                          <li>Se borra el comprobante en PDF que se le emitió al cliente.</li>
                        </ul>
                        <p className="mt-2">
                          Úsalo cuando el mismo pago se aceptó dos veces. Si el pago nunca existió, mejor
                          recházalo para que el cliente reciba el motivo.
                        </p>
                      </>
                    ) : (
                      <>Se elimina el comprobante de la bandeja. No estaba aprobado, así que no hay cuotas ni caja que revertir.</>
                    )}
                  </div>
                  <p className="text-[10px] font-bold text-slate-400">Esta acción no se puede deshacer y queda registrada en la bitácora.</p>
                  <div className="flex gap-2 justify-end">
                    <button
                      onClick={() => setShowDeleteForm(false)}
                      className="px-3.5 py-2 border border-slate-200 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-slate-50 transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={handleConfirmDeleteInModal}
                      disabled={processing === selectedReceipt.id}
                      className="flex items-center gap-1.5 px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold rounded-lg transition-all shadow-sm disabled:opacity-30"
                    >
                      {processing === selectedReceipt.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      Confirmar Eliminación
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Right side: File preview panel */}
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col justify-between items-center h-[280px] md:h-auto min-h-[300px]">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider self-start mb-2">Comprobante de Respaldo</span>
              
              <div className="flex-1 w-full bg-white border border-slate-200 rounded-xl overflow-hidden shadow-inner flex items-center justify-center relative">
                {(() => {
                  const archivo = receiptFiles[selectedReceipt.id];
                  if (archivo === undefined) {
                    return (
                      <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                        Cargando comprobante...
                      </p>
                    );
                  }
                  const respaldo = receiptFormat(archivo);
                  if (respaldo.kind === "image" && respaldo.previewable) {
                    return (
                      <img
                        src={respaldo.url}
                        alt="Payment Document"
                        className="max-w-full max-h-[320px] object-contain p-2"
                      />
                    );
                  }
                  if (respaldo.kind === "pdf" && respaldo.url) {
                    return (
                      <iframe
                        src={`${respaldo.url}#toolbar=0&navpanes=0&scrollbar=0`}
                        className="w-full h-full border-none"
                        title="PDF Respaldo"
                      />
                    );
                  }
                  // Sin archivo (pago migrado o condonación) o formato que el
                  // navegador no dibuja: se dice cuál es, en vez de dejar el
                  // recuadro vacío como si el comprobante no existiera.
                  return (
                    <div className="flex flex-col items-center gap-2 px-4 text-center text-slate-500">
                      <FileText className={cn("w-12 h-12", respaldo.url ? "text-slate-300" : "opacity-30")} />
                      <p className="text-[10px] font-black uppercase tracking-widest">
                        {respaldo.url ? `Archivo ${respaldo.ext.toUpperCase()}` : "Documento Digital"}
                      </p>
                      {respaldo.url && (
                        <p className="text-[10px] text-slate-400 leading-snug">
                          No se puede mostrar acá. Descárgalo para abrirlo.
                        </p>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="w-full flex gap-2 mt-4">
                <button
                  onClick={() => previewReceipt(selectedReceipt.id)}
                  className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 border border-slate-200 bg-white rounded-xl text-xs text-slate-600 hover:bg-slate-50 hover:text-slate-800 transition-colors shadow-sm font-bold"
                >
                  <Eye className="w-4 h-4" />
                  Previsualizar
                </button>
                <button
                  onClick={() => downloadReceipt(selectedReceipt.id)}
                  className="p-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 rounded-xl transition-colors shadow-sm cursor-pointer"
                  title="Descargar archivo original"
                >
                  <Download className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
