"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  Loader2,
  Search,
  Send,
  RefreshCw,
  Inbox,
  Paperclip,
  AlertTriangle,
  Mail,
  ChevronDown,
  ChevronUp,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { getEmailThreads, getEmailThread, getEmailReplyHtml, replyToEmailThread } from "@/actions/email";
import { EMAIL_REPLY_MAX } from "@/lib/correoHilo";
import { cn } from "@/lib/utils";

/** Cada cuanto se refresca la lista mientras la pestaña esta abierta. */
const REFRESH_MS = 60_000;

function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("es-CL", {
    timeZone: "America/Santiago",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

/**
 * Respuestas de los clientes al correo masivo. n8n trae cada minuto lo que
 * llega a las cuentas de Gmail de postventa; aca se ve cada conversacion y se
 * contesta dentro del mismo hilo de Gmail.
 */
export default function EmailReplies({
  projectSlug,
  onUnreadChange,
}: {
  projectSlug: string;
  /** Para actualizar el globito de la pestaña al leer. */
  onUnreadChange?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [threads, setThreads] = useState<any[]>([]);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");

  const [openKey, setOpenKey] = useState<string | null>(null);
  const [thread, setThread] = useState<any>(null);
  const [threadLoading, setThreadLoading] = useState(false);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res: any = await getEmailThreads({ projectSlug, onlyUnread, search });
        if (res.error) {
          setError(res.error);
          setThreads([]);
        } else {
          setError(null);
          setThreads(res.threads || []);
        }
      } catch (err) {
        console.error("Error cargando respuestas:", err);
        if (!silent) setError("No se pudieron cargar las respuestas");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [projectSlug, onlyUnread, search]
  );

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => load(true), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const openThread = useCallback(
    async (key: string, silent = false) => {
      setOpenKey(key);
      if (!silent) {
        setThread(null);
        setThreadLoading(true);
      }
      try {
        const res: any = await getEmailThread(key);
        if (res.error) {
          toast.error(res.error);
          return;
        }
        setThread(res);
        // Al abrirla queda leida.
        setThreads((prev) => prev.map((t) => (t.key === key ? { ...t, unread: 0 } : t)));
        onUnreadChange?.();
      } catch (err) {
        console.error("Error abriendo la conversación:", err);
        toast.error("No se pudo abrir la conversación");
      } finally {
        setThreadLoading(false);
      }
    },
    [onUnreadChange]
  );

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Buscar por cliente, correo o asunto"
            className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-800 focus:border-brand-500 outline-none"
          />
        </div>
        <label className="flex items-center gap-2 text-[11px] font-bold text-slate-600 cursor-pointer">
          <input
            type="checkbox"
            checked={onlyUnread}
            onChange={(e) => setOnlyUnread(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          />
          Solo sin leer
        </label>
        <button
          onClick={() => load()}
          disabled={loading}
          className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
          Actualizar
        </button>
      </div>

      <p className="text-[10px] font-semibold text-slate-400 px-1">
        Aparecen las respuestas de los clientes a los correos enviados desde el portal. Llegan con hasta un par de
        minutos de demora. Lo que se responde acá le llega al cliente dentro de la misma conversación de Gmail.
      </p>

      {error ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-amber-500 flex-shrink-0 mt-0.5" />
          <p className="text-xs font-semibold text-amber-700">{error}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4">
          {/* Lista de conversaciones */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            {loading ? (
              <div className="py-16 flex justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-brand-600" />
              </div>
            ) : threads.length === 0 ? (
              <div className="py-16 px-6 text-center">
                <Inbox className="w-8 h-8 text-slate-300 mx-auto mb-3" />
                <p className="text-xs font-bold text-slate-500">
                  {onlyUnread ? "No hay respuestas sin leer" : "Todavía no hay respuestas de clientes"}
                </p>
              </div>
            ) : (
              <ul className="max-h-[640px] overflow-y-auto divide-y divide-slate-100">
                {threads.map((t) => (
                  <li key={t.key}>
                    <button
                      onClick={() => openThread(t.key)}
                      className={cn(
                        "w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors cursor-pointer",
                        openKey === t.key && "bg-brand-50/60"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            "text-xs truncate uppercase",
                            t.unread > 0 ? "font-extrabold text-slate-900" : "font-bold text-slate-700"
                          )}
                        >
                          {t.clientName}
                        </span>
                        <span className="text-[10px] font-semibold text-slate-400 tabular-nums flex-shrink-0">
                          {formatDateTime(t.lastAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <span className="text-[10px] font-semibold text-slate-400 truncate">
                          {t.projectName} · {t.clientEmail || ""}
                        </span>
                        {t.unread > 0 && (
                          <span className="text-[9px] font-extrabold text-white bg-brand-600 rounded-full px-1.5 py-0.5 flex-shrink-0">
                            {t.unread}
                          </span>
                        )}
                      </div>
                      <p
                        className={cn(
                          "text-[11px] mt-1 line-clamp-2",
                          t.unread > 0 ? "text-slate-700 font-semibold" : "text-slate-500 font-medium"
                        )}
                      >
                        {t.lastDirection === "OUT" && <span className="text-slate-400">Tú: </span>}
                        {t.lastSnippet || "(sin texto)"}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Conversacion abierta */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm min-h-[320px]">
            {!openKey ? (
              <div className="h-full py-24 flex flex-col items-center justify-center text-center px-6">
                <Mail className="w-8 h-8 text-slate-300 mb-3" />
                <p className="text-xs font-bold text-slate-500">Elige una conversación de la lista</p>
              </div>
            ) : threadLoading || !thread ? (
              <div className="py-24 flex justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-brand-600" />
              </div>
            ) : (
              <ThreadView thread={thread} onReplied={() => {
                openThread(openKey, true);
                load(true);
              }} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ThreadView({ thread, onReplied }: { thread: any; onReplied: () => void }) {
  const [showOriginal, setShowOriginal] = useState(false);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [fullView, setFullView] = useState<{ id: string; html: string | null; text: string | null } | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [thread?.messages?.length]);

  const send = async () => {
    const text = body.trim();
    if (!text) {
      toast.error("Escribe la respuesta");
      return;
    }
    if (!thread.replyToId) {
      toast.error("No hay un mensaje del cliente al que responder");
      return;
    }
    setSending(true);
    try {
      const res: any = await replyToEmailThread({ replyToId: thread.replyToId, body: text });
      if (res.error) {
        toast.error(res.error);
      } else {
        toast.success(`Respuesta enviada a ${thread.replyToEmail}`);
        setBody("");
      }
      onReplied();
    } catch (err) {
      console.error("Error enviando la respuesta:", err);
      toast.error("No se pudo enviar la respuesta");
    } finally {
      setSending(false);
    }
  };

  const openFull = async (id: string) => {
    if (fullView?.id === id) {
      setFullView(null);
      return;
    }
    try {
      const res: any = await getEmailReplyHtml(id);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setFullView({ id, html: res.html, text: res.text });
    } catch {
      toast.error("No se pudo cargar el mensaje");
    }
  };

  const original = thread.original;

  return (
    <div className="flex flex-col h-full">
      <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/50 rounded-t-2xl">
        <p className="text-sm font-bold text-slate-800 uppercase">{thread.clientName}</p>
        <p className="text-[11px] font-semibold text-slate-500 mt-0.5 truncate">
          {thread.messages[0]?.subject || original?.subject || ""}
        </p>
      </div>

      <div className="flex-1 overflow-y-auto max-h-[520px] px-6 py-4 space-y-3">
        {original && (
          <div className="border border-slate-200 rounded-xl">
            <button
              onClick={() => setShowOriginal((v) => !v)}
              className="w-full px-3 py-2 flex items-center justify-between text-left cursor-pointer"
            >
              <span className="text-[11px] font-semibold text-slate-500">
                <span className="font-bold text-slate-700">Correo enviado desde el portal</span> ·{" "}
                {formatDateTime(original.created_at)} · {original.sent_by}
              </span>
              {showOriginal ? (
                <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              )}
            </button>
            {showOriginal && (
              <div className="border-t border-slate-200">
                <p className="px-3 py-1.5 text-[11px] font-semibold text-slate-600 bg-slate-50 border-b border-slate-200 truncate">
                  <span className="text-slate-400">Asunto: </span>
                  {original.subject} · <span className="text-slate-400">Para: </span>
                  {original.to_email}
                </p>
                <iframe title="Correo enviado" srcDoc={original.body_html} sandbox="" className="w-full h-72 bg-white" />
              </div>
            )}
          </div>
        )}
        {!original && (
          <p className="text-[10px] font-semibold text-slate-400">
            No se encontró el correo original del portal para esta conversación.
          </p>
        )}

        {thread.messages.map((m: any) => {
          const mine = m.direction === "OUT";
          return (
            <div key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
              <div
                className={cn(
                  "max-w-[85%] rounded-2xl px-4 py-3 border",
                  mine
                    ? m.status === "FAILED"
                      ? "bg-red-50 border-red-200"
                      : "bg-brand-50 border-brand-100"
                    : "bg-white border-slate-200 shadow-xs"
                )}
              >
                <div className="flex items-center gap-2 text-[10px] font-bold text-slate-400 mb-1">
                  <span className="truncate">{mine ? `Respondido por ${m.sentBy}` : m.fromEmail}</span>
                  <span className="tabular-nums flex-shrink-0">{formatDateTime(m.messageAt)}</span>
                </div>
                <p className="text-[13px] text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
                  {m.visibleText || "(sin texto)"}
                </p>
                {m.hasAttachments && (
                  <p className="text-[10px] font-semibold text-amber-700 mt-2 flex items-center gap-1">
                    <Paperclip className="w-3 h-3" />
                    Trae archivos adjuntos: míralos en el Gmail de postventa.
                  </p>
                )}
                {mine && m.status === "FAILED" && (
                  <p className="text-[10px] font-semibold text-red-700 mt-2 flex items-center gap-1">
                    <XCircle className="w-3 h-3" />
                    No se envió: {m.error || "error desconocido"}
                  </p>
                )}
                {!mine && (m.hasHtml || (m.text && m.text.trim() !== (m.visibleText || "").trim())) && (
                  <button
                    onClick={() => openFull(m.id)}
                    className="text-[10px] font-bold text-brand-600 hover:text-brand-700 mt-2 cursor-pointer"
                  >
                    {fullView?.id === m.id ? "Ocultar correo completo" : "Ver correo completo"}
                  </button>
                )}
                {fullView && fullView.id === m.id &&
                  (fullView.html ? (
                    <iframe
                      title="Correo completo"
                      srcDoc={fullView.html}
                      sandbox=""
                      className="w-full h-72 bg-white border border-slate-200 rounded-lg mt-2"
                    />
                  ) : (
                    <pre className="text-[11px] text-slate-600 whitespace-pre-wrap mt-2 border-t border-slate-100 pt-2">
                      {fullView.text}
                    </pre>
                  ))}
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      <div className="border-t border-slate-200 p-4 space-y-2">
        {!thread.canReply ? (
          <p className="text-[11px] font-semibold text-slate-500">
            Solo las cuentas de postventa que envían correos pueden responder desde acá.
          </p>
        ) : !thread.replyToId ? (
          <p className="text-[11px] font-semibold text-slate-500">No hay un mensaje del cliente al que responder.</p>
        ) : (
          <>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={4}
              disabled={sending}
              placeholder={`Responder a ${thread.replyToEmail}...`}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-[13px] text-slate-800 focus:border-brand-500 outline-none resize-y disabled:opacity-60"
            />
            <div className="flex items-center justify-between gap-3">
              <span
                className={cn(
                  "text-[10px] font-bold tabular-nums",
                  body.length > EMAIL_REPLY_MAX ? "text-red-700" : "text-slate-400"
                )}
              >
                {body.length} / {EMAIL_REPLY_MAX} · Sale desde la misma cuenta, dentro de la conversación
              </span>
              <button
                onClick={send}
                disabled={sending || !body.trim() || body.length > EMAIL_REPLY_MAX}
                className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed"
              >
                {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                Responder
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
