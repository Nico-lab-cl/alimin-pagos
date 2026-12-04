"use client";

import { useMemo, useState } from "react";
import { X, Loader2, UserPlus, FileText, MapPin, Briefcase, Hash, CheckCircle2, AlertTriangle } from "lucide-react";
import { assignLotOwner } from "@/actions/postventa";
import { toast } from "sonner";
import { ESTADOS_CIVILES, faltantesParaContrato, pieDelPlan, rutConPuntos } from "@/lib/clienteContrato";

interface Props {
  lot: any;
  projectSlug: string;
  onClose: () => void;
  onSuccess: () => void;
}

const clp = (n: number) => "$" + Math.round(n || 0).toLocaleString("es-CL");

/**
 * Crear el cliente de un lote. Los campos con * son los que pide la promesa de
 * compraventa: sin ellos no se deja guardar (la misma regla corre en el
 * servidor, ver src/lib/clienteContrato.ts). El resto es opcional.
 */
export default function AssignOwnerModal({ lot, projectSlug, onClose, onSuccess }: Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [intentado, setIntentado] = useState(false);
  const precioDelLote: number | null = lot.price_total_clp > 0 ? lot.price_total_clp : null;
  const [form, setForm] = useState({
    name: "",
    lastName: "",
    email: "",
    phone: "",
    rut: "",
    address_street: "",
    address_number: "",
    address_commune: "",
    address_region: "",
    marital_status: "",
    profession: "",
    nationality: "Chilena",
    price_total_clp: precioDelLote ?? 0,
    pie: lot.pie || 0,
    pie_status: "APPROVED",
    reservation_price: lot.reservation_amount_clp || 0,
    cuotas: lot.cuotas || 0,
    valor_cuota: lot.valor_cuota || 0,
    last_installment_value: lot.last_installment_amount || lot.valor_cuota || 0,
    installments_paid: 0,
    installment_start_date: "",
    daily_penalty: 10000,
    due_day: 5,
    grace_days: 5,
    advisor: "",
    observation: "",
  });

  const set = (key: string, val: any) => setForm(f => ({ ...f, [key]: val }));

  const numeros = {
    price_total_clp: Number(form.price_total_clp),
    reservation_price: Number(form.reservation_price),
    cuotas: Number(form.cuotas),
    valor_cuota: Number(form.valor_cuota),
    last_installment_value: Number(form.last_installment_value),
  };
  const faltan = useMemo(() => faltantesParaContrato({ ...form, ...numeros }), [form]); // eslint-disable-line react-hooks/exhaustive-deps
  const pieCalculado = pieDelPlan({ ...form, ...numeros });
  const pieAnotado = Number(form.pie) || 0;
  const pieNoCalza =
    pieCalculado !== null &&
    pieAnotado > 0 &&
    pieAnotado !== pieCalculado &&
    pieAnotado !== pieCalculado - numeros.reservation_price;

  const handleSubmit = async () => {
    setIntentado(true);
    if (faltan.length > 0) {
      return setError(`Faltan datos para el contrato: ${faltan.join(", ")}.`);
    }

    setSaving(true);
    setError("");

    try {
      const res = await assignLotOwner({
        lotId: lot.id,
        projectSlug,
        ...form,
        rut: rutConPuntos(form.rut) || form.rut,
        price_total_clp: numeros.price_total_clp,
        pie: Number(form.pie),
        reservation_price: numeros.reservation_price,
        cuotas: numeros.cuotas,
        valor_cuota: numeros.valor_cuota,
        last_installment_value: numeros.last_installment_value,
        installments_paid: Number(form.installments_paid),
        daily_penalty: Number(form.daily_penalty),
        due_day: Number(form.due_day),
        grace_days: Number(form.grace_days),
      });

      if (res.error) {
        setError(res.error);
      } else {
        toast.success("Dueño asignado correctamente", {
          description: `${form.name} quedó con todos los datos para su promesa.`,
        });
        onSuccess();
      }
    } catch (e) {
      setError("Error interno al procesar.");
    } finally {
      setSaving(false);
    }
  };

  const inputCls = "w-full bg-white border border-[#E2E8F0] rounded-lg px-3 py-2 text-sm text-[#191c1e] focus:border-brand-600 focus:ring-2 focus:ring-brand-600/10 focus:outline-none transition-all font-medium placeholder:text-[#64748B]/40";
  const labelCls = "block text-[10px] text-[#64748B] uppercase font-bold tracking-wider mb-1.5";
  // Borde rojo en un obligatorio vacio, solo despues del primer intento de guardar.
  const req = (v: unknown) =>
    intentado && (v === undefined || v === null || String(v).trim() === "" || v === 0)
      ? `${inputCls} border-red-300 bg-red-50/40`
      : inputCls;
  const Obl = () => <span className="text-red-500">*</span>;
  const rutMalo = form.rut.trim() !== "" && !rutConPuntos(form.rut);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-fade-in" onClick={onClose}>
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[90vh] overflow-y-auto shadow-xl animate-slide-up" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white px-6 sm:px-8 py-5 border-b border-[#E2E8F0] flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="w-11 h-11 rounded-xl bg-brand-50 border border-brand-200 flex items-center justify-center">
              <UserPlus className="w-5 h-5 text-brand-600" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-slate-800 tracking-tight">Asignar Dueño</h2>
              <p className="text-xs font-medium text-[#64748B] mt-0.5">
                Lote #{lot.number} {lot.stage ? `- ${lot.stage}` : ''} · Los campos con <span className="text-red-500 font-bold">*</span> son obligatorios: los pide la promesa de compraventa.
              </p>
            </div>
          </div>
          <button onClick={onClose} className="w-9 h-9 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-500 hover:bg-red-50 hover:border-red-200 hover:text-red-600 transition-all cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <div className="p-8 grid grid-cols-1 lg:grid-cols-2 gap-8">

          {/* Left Column: Personal Data */}
          <div className="space-y-6">
            <h3 className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider flex items-center gap-2"><UserPlus className="w-3 h-3"/> Comprador</h3>

            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>Nombres <Obl /></label>
                <input value={form.name} onChange={e => set("name", e.target.value)} placeholder="Ej: Juan Pablo" className={req(form.name)} />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>Apellidos <Obl /></label>
                <input value={form.lastName} onChange={e => set("lastName", e.target.value)} placeholder="Ej: Pérez Soto" className={req(form.lastName)} />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>RUT <Obl /></label>
                <input
                  value={form.rut}
                  onChange={e => set("rut", e.target.value)}
                  onBlur={() => { const r = rutConPuntos(form.rut); if (r) set("rut", r); }}
                  placeholder="12.345.678-9"
                  className={rutMalo ? `${inputCls} border-red-300 bg-red-50/40` : req(form.rut)}
                />
                {rutMalo && <p className="text-[10px] text-red-600 font-semibold mt-1">El dígito verificador no calza.</p>}
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>Nacionalidad <Obl /></label>
                <input value={form.nationality} onChange={e => set("nationality", e.target.value)} placeholder="Chilena" className={req(form.nationality)} />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>Estado Civil <Obl /></label>
                <select value={form.marital_status} onChange={e => set("marital_status", e.target.value)} className={req(form.marital_status)}>
                  <option value="">Elegir…</option>
                  {ESTADOS_CIVILES.map(e => <option key={e} value={e}>{e[0].toUpperCase() + e.slice(1)}</option>)}
                </select>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>Profesión u Oficio <Obl /></label>
                <input value={form.profession} onChange={e => set("profession", e.target.value)} placeholder="Ej: Ingeniero comercial" className={req(form.profession)} />
              </div>
              <div className="col-span-2">
                <label className={labelCls}>Correo Electrónico <Obl /></label>
                <input type="email" value={form.email} onChange={e => set("email", e.target.value)} placeholder="ejemplo@correo.com" className={req(form.email)} />
                <p className="text-[10px] text-slate-400 mt-1">A este correo le llega el enlace para firmar la promesa.</p>
              </div>
            </div>

            <h3 className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider flex items-center gap-2 pt-4 border-t border-[#E2E8F0]"><MapPin className="w-3 h-3"/> Domicilio</h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>Calle <Obl /></label>
                <input value={form.address_street} onChange={e => set("address_street", e.target.value)} placeholder="Av. Principal" className={req(form.address_street)} />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>Número / Depto <Obl /></label>
                <input value={form.address_number} onChange={e => set("address_number", e.target.value)} placeholder="123, depto 45" className={req(form.address_number)} />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>Comuna <Obl /></label>
                <input value={form.address_commune} onChange={e => set("address_commune", e.target.value)} placeholder="Santiago" className={req(form.address_commune)} />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>Región <Obl /></label>
                <input value={form.address_region} onChange={e => set("address_region", e.target.value)} placeholder="Metropolitana" className={req(form.address_region)} />
              </div>
            </div>

            <h3 className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider flex items-center gap-2 pt-4 border-t border-[#E2E8F0]"><Briefcase className="w-3 h-3"/> Opcional</h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>Teléfono</label>
                <input value={form.phone} onChange={e => set("phone", e.target.value)} placeholder="+569..." className={inputCls} />
                <p className="text-[10px] text-slate-400 mt-1">Sin teléfono no le llegan avisos por WhatsApp.</p>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>Asesor Comercial</label>
                <input value={form.advisor} onChange={e => set("advisor", e.target.value)} placeholder="Ej: Marcela E." className={inputCls} />
              </div>
            </div>
          </div>

          {/* Right Column: Financial Data */}
          <div className="space-y-6">
            <h3 className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider flex items-center gap-2"><FileText className="w-3 h-3"/> Precio y Plan de Pago</h3>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <label className={labelCls}>Valor Total del Lote <Obl /></label>
                  {precioDelLote ? (
                    <div className="px-3 py-2 rounded-lg bg-white border border-[#E2E8F0] text-sm font-bold text-slate-700">
                      {clp(precioDelLote)} <span className="text-[10px] font-semibold text-slate-400">(viene del lote)</span>
                    </div>
                  ) : (
                    <input type="number" value={form.price_total_clp || ""} onChange={e => set("price_total_clp", e.target.value)} placeholder="Ej: 38490000" className={req(Number(form.price_total_clp))} />
                  )}
                </div>
                <div>
                  <label className={labelCls}>Total Cuotas Pactadas <Obl /></label>
                  <input type="number" value={form.cuotas} onChange={e => set("cuotas", e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Valor Cuota <Obl /></label>
                  <input type="number" value={form.valor_cuota} onChange={e => set("valor_cuota", e.target.value)} className={Number(form.cuotas) > 0 ? req(Number(form.valor_cuota)) : inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Fecha 1ra Cuota <Obl /></label>
                  <input type="date" value={form.installment_start_date} onChange={e => set("installment_start_date", e.target.value)} className={Number(form.cuotas) > 0 ? req(form.installment_start_date) : inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Valor Última Cuota</label>
                  <input type="number" value={form.last_installment_value} onChange={e => set("last_installment_value", e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Reserva Pagada <Obl /></label>
                  <input type="number" value={form.reservation_price} onChange={e => set("reservation_price", e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Valor PIE Pagado</label>
                  <input type="number" value={form.pie} onChange={e => set("pie", e.target.value)} className={inputCls} />
                </div>
              </div>
              {pieCalculado !== null && (
                <p className={`text-[10px] font-semibold ${pieCalculado < 0 || pieNoCalza ? "text-amber-700" : "text-slate-500"}`}>
                  Según el plan, el pie es {clp(pieCalculado)} (con la reserva incluida
                  {numeros.reservation_price > 0 && `; sin ella, ${clp(pieCalculado - numeros.reservation_price)}`}).
                  {pieNoCalza && " El pie anotado no calza con eso: revísalo."}
                </p>
              )}
            </div>

            <h3 className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider flex items-center gap-2 pt-4 border-t border-[#E2E8F0]"><Hash className="w-3 h-3"/> Opcional: Pagos Previos y Mora</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <label className={labelCls}>Cuotas Ya Pagadas</label>
                <input type="number" value={form.installments_paid} onChange={e => set("installments_paid", e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Día de Vencimiento</label>
                <input type="number" value={form.due_day} onChange={e => set("due_day", e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Días de Gracia</label>
                <input type="number" value={form.grace_days} onChange={e => set("grace_days", e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Multa Diaria</label>
                <input type="number" value={form.daily_penalty} onChange={e => set("daily_penalty", e.target.value)} className={inputCls} />
              </div>
            </div>

            <div className="space-y-3 pt-4 border-t border-[#E2E8F0]">
              <label className={labelCls}>Observaciones Iniciales</label>
              <textarea
                value={form.observation}
                onChange={e => set("observation", e.target.value)}
                placeholder="Condiciones especiales, al contado, etc."
                className="w-full bg-white border border-[#E2E8F0] rounded-lg px-3 py-2 text-sm text-[#191c1e] focus:border-brand-600 focus:ring-2 focus:ring-brand-600/10 focus:outline-none transition-all font-medium min-h-[80px] resize-none placeholder:text-[#64748B]/40"
              />
            </div>
          </div>
        </div>

        {/* Estado del contrato */}
        <div className="px-8 pb-4">
          {faltan.length === 0 ? (
            <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold px-4 py-3 rounded-lg">
              <CheckCircle2 className="w-4 h-4" /> Datos completos: la promesa de este cliente sale lista desde su ficha.
            </div>
          ) : (
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold px-4 py-3 rounded-lg">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Faltan para el contrato: {faltan.join(", ")}.</span>
            </div>
          )}
        </div>

        {/* Error */}
        {error && (
          <div className="px-8 pb-4">
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold px-4 py-3 rounded-lg">
              {error}
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="px-6 sm:px-8 py-5 border-t border-[#E2E8F0] bg-slate-50 flex gap-3">
          <button onClick={onClose} className="flex-1 px-4 py-2.5 rounded-lg bg-white border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer shadow-sm">
            Cancelar
          </button>
          <button
            onClick={handleSubmit}
            disabled={saving}
            className="flex-[2] px-4 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
            Guardar y Asignar Dueño
          </button>
        </div>
      </div>
    </div>
  );
}
