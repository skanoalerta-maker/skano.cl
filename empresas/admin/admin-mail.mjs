// =====================================================================
// SKANO EMPRESAS — Servicio de correo (solo SUPERADMIN).
// Proveedor Zoho CPaaS (API REST): estado de conexión, consumo frente al
// tope diario y total, historial de entregas, errores, reintentos y correo
// de prueba. La credencial nunca llega al navegador: el servidor solo informa
// si está configurada. Sin innerHTML.
// =====================================================================

export const MAIL_STATUS_LABEL = Object.freeze({
  PENDIENTE: "Pendiente", ENVIANDO: "Enviando", ENVIADO: "Enviado", FALLIDO: "Fallido", INCIERTO: "Incierto (revisar)", SIMULADO: "Simulado",
});
const STATUS_TONE = { PENDIENTE: "pending", ENVIANDO: "pending", ENVIADO: "on", FALLIDO: "bad", INCIERTO: "bad", SIMULADO: "off" };
const CONNECTION = {
  OK: ["Conectado: último envío aceptado por Zoho", "on"],
  CON_ERRORES: ["Con errores: el último intento falló", "bad"],
  SIN_ENVIOS: ["Configurado · aún sin envíos", "pending"],
  SIN_CREDENCIAL: ["Falta la credencial en Secret Manager", "bad"],
  SIMULACION: ["Simulación: no se envían correos", "off"],
};
const OUTCOME = { failed: "Rechazado", uncertain: "Sin respuesta", retry: "Error transitorio" };

export function createMailService({ el, api, toast, C, openAction, $, put }) {
  const root = () => $("view-mail");
  let filter = "";

  const kpi = (value, label, tone = "") => el("div", { class: `kpi ${tone}` }, el("strong", {}, C.formatNumber(value)), el("span", {}, label));
  const meter = (used, limit) => {
    const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    const b = el("div", { class: `bar ${pct >= 100 ? "high" : pct >= 80 ? "mid" : ""}` }, el("i"));
    b.firstChild.style.setProperty("width", `${pct}%`);
    return b;
  };

  function retry(item) {
    const uncertain = item.status === "INCIERTO" || item.stale;
    openAction({
      eyebrow: "SERVICIO DE CORREO", title: "Reintentar envío", submit: "REINTENTAR", reason: "none", danger: uncertain,
      text: uncertain
        ? `Zoho no respondió a tiempo y el correo a ${item.to} pudo haberse entregado. Revisa los registros de Zoho CPaaS (referencia ${item.id}) antes de reintentar para no duplicarlo.`
        : `Se intentará nuevamente el envío a ${item.to}. Consume 1 del tope diario si Zoho lo acepta.`,
      fields: uncertain ? [{ name: "confirm", type: "checkbox", label: "Revisé Zoho CPaaS y el correo no fue entregado" }] : [],
      onSubmit: async (v) => {
        if (uncertain && !v.confirm) throw new Error("Confirma que revisaste los registros de Zoho CPaaS.");
        const r = await api("adminMailService", { action: "RETRY", outbox_id: item.id, confirm_uncertain: uncertain });
        toast(r.status ? `Resultado: ${MAIL_STATUS_LABEL[r.status] || r.status}.` : `Sin envío: ${r.skipped}.`, r.status !== "ENVIADO");
        load();
      },
    });
  }

  function sendTest(s) {
    openAction({
      eyebrow: "SERVICIO DE CORREO", title: "Enviar correo de prueba", submit: "ENVIAR PRUEBA", reason: "none",
      text: `Se envía un correo técnico, con información ficticia, desde ${s.from}. Consume 1 del tope diario (${s.remaining_today} disponibles hoy). Máximo 5 pruebas por hora.`,
      fields: [{ name: "to", label: "Enviar a*", type: "email", value: s.reply_to }],
      onSubmit: async (v) => {
        const r = await api("adminMailService", { action: "SEND_TEST", to: v.to });
        if (r.mode !== "cpaas") toast("Modo simulación: la prueba quedó registrada sin enviarse.");
        else if (r.status === "ENVIADO") toast("Zoho CPaaS aceptó el correo de prueba.");
        else toast(r.skipped ? `No se envió: ${r.skipped}.` : `Resultado: ${MAIL_STATUS_LABEL[r.status] || r.status}.`, true);
        load();
      },
    });
  }

  async function processPending() {
    try {
      const r = await api("adminMailService", { action: "PROCESS_PENDING" });
      toast(`${r.processed} pendiente(s) procesado(s), ${r.sent} enviado(s)${r.limited ? " · tope diario alcanzado" : ""}.`);
      load();
    } catch (err) { toast(C.errorMessage(err), true); }
  }

  function historyCard(items) {
    const chips = el("div", { class: "btn-row" }, ...[["", "Todos"], ["ENVIADO", "Enviados"], ["PENDIENTE", "Pendientes"], ["FALLIDO", "Fallidos"], ["INCIERTO", "Inciertos"]]
      .map(([v, l]) => el("button", { class: `${filter === v ? "primary" : "secondary"} small`, type: "button", "aria-pressed": String(filter === v), onclick: () => { filter = v; load(); } }, l)));
    return el("article", { class: "card" },
      el("div", { class: "card-head" }, el("h2", {}, "Historial de entregas"), chips),
      el("div", { class: "table-wrap" }, el("table", {},
        el("thead", {}, el("tr", {}, ...["Fecha", "Destinatario", "Asunto", "Estado", "Intentos", "Detalle", ""].map((h) => el("th", {}, h)))),
        el("tbody", {}, ...(items.length ? items.map((i) => el("tr", {},
          el("td", { "data-label": "Fecha" }, C.formatDateTime(i.sent_at_ms || i.created_at_ms)),
          el("td", { "data-label": "Destinatario" }, i.to),
          el("td", { "data-label": "Asunto" }, i.subject),
          el("td", { "data-label": "Estado" }, el("span", { class: `pill ${STATUS_TONE[i.status] || "off"}` }, i.stale ? "Interrumpido (revisar)" : MAIL_STATUS_LABEL[i.status] || i.status)),
          el("td", { "data-label": "Intentos" }, String(i.attempts)),
          el("td", { "data-label": "Detalle" }, i.status === "ENVIADO" ? `Aceptado por Zoho${i.provider_request_id ? ` · ${i.provider_request_id}` : ""}`
            : [i.last_code, i.last_error].filter(Boolean).join(" · ")
            || (i.waiting_limit ? "Esperando cupo diario" : i.next_attempt_at_ms ? `Reintento ${C.formatDateTime(i.next_attempt_at_ms)}` : i.provider_request_id ? `Zoho ${i.provider_request_id}` : "—")),
          el("td", {}, ["FALLIDO", "INCIERTO"].includes(i.status) || i.stale
            ? el("button", { class: "secondary small", type: "button", onclick: () => retry(i) }, "REINTENTAR") : null)))
          : [el("tr", {}, el("td", { colspan: 7, class: "empty" }, "Sin correos en este filtro."))])))));
  }

  async function load() {
    const box = root();
    if (!box.firstChild) put(box, el("p", { class: "muted" }, "Cargando servicio de correo…"));
    try {
      const [s, l] = await Promise.all([
        api("adminMailService", { action: "STATUS" }),
        api("adminMailService", { action: "LIST", ...(filter ? { status: filter } : {}) }),
      ]);
      const [connText, connTone] = CONNECTION[s.connection] || [s.connection, "off"];
      put(box,
        el("div", { class: "section-heading" },
          el("div", {}, el("p", { class: "eyebrow" }, "NOTIFICACIONES EMPRESARIALES"), el("h1", {}, "Servicio de correo")),
          el("div", { class: "actions" },
            el("button", { class: "secondary", type: "button", onclick: processPending, disabled: s.mode !== "cpaas" }, "PROCESAR PENDIENTES"),
            el("button", { class: "primary", type: "button", onclick: () => sendTest(s) }, "ENVIAR CORREO DE PRUEBA"))),
        el("article", { class: "card" },
          el("div", { class: "card-head" }, el("h2", {}, "Proveedor y conexión"), el("span", { class: `pill ${connTone}`, "data-connection": s.connection }, connText)),
          el("dl", { class: "facts" },
            el("div", {}, el("dt", {}, "PROVEEDOR"), el("dd", {}, `${s.provider} · ${s.endpoint_host}`)),
            el("div", {}, el("dt", {}, "REMITENTE"), el("dd", {}, `${s.from_name} · ${s.from}`)),
            el("div", {}, el("dt", {}, "RESPONDER A"), el("dd", {}, s.reply_to)),
            el("div", {}, el("dt", {}, "MODO"), el("dd", {}, s.mode === "cpaas" ? "Envío real" : "Simulación")),
            el("div", {}, el("dt", {}, "CREDENCIAL"), el("dd", {}, s.credential_configured ? "Configurada en Secret Manager (no visible)" : "No configurada")),
            el("div", {}, el("dt", {}, "ÚLTIMO ENVÍO ACEPTADO"), el("dd", {}, s.last_sent_at_ms ? C.formatDateTime(s.last_sent_at_ms) : "—")),
            el("div", {}, el("dt", {}, "ALERTAS JUDICIALES"), el("dd", {}, "Desactivadas · habilitación legal pendiente")))),
        el("div", { class: "kpis" },
          kpi(s.counts.sent, "ENVIADOS", "ok"),
          kpi(s.counts.pending + s.counts.sending, "PENDIENTES", s.counts.pending ? "warn" : ""),
          kpi(s.counts.failed, "FALLIDOS", s.counts.failed ? "bad" : ""),
          kpi(s.counts.uncertain, "INCIERTOS", s.counts.uncertain ? "bad" : "")),
        el("article", { class: "card" }, el("h2", {}, "Consumo"),
          el("div", { class: "quota" },
            el("header", {}, el("b", {}, "Hoy (hora de Chile)"), el("span", { class: "mini" }, `${C.formatNumber(s.today)} / ${C.formatNumber(s.daily_limit)}`)),
            meter(s.today, s.daily_limit),
            el("small", {}, s.remaining_today ? `${C.formatNumber(s.remaining_today)} disponibles hoy. Tope de validación de la cuenta.` : "Tope diario alcanzado: los correos esperan al día siguiente.")),
          el("div", { class: "quota" },
            el("header", {}, el("b", {}, "Total de la cuenta"), el("span", { class: "mini" }, `${C.formatNumber(s.total_reserved)} / ${C.formatNumber(s.account_limit)}`)),
            meter(s.total_reserved, s.account_limit)),
          el("dl", { class: "facts compact" },
            el("div", {}, el("dt", {}, "ÚLTIMOS 7 DÍAS"), el("dd", {}, C.formatNumber(s.last_7_days))),
            el("div", {}, el("dt", {}, "ÚLTIMOS 30 DÍAS"), el("dd", {}, C.formatNumber(s.last_30_days))))),
        historyCard(l.items),
        el("article", { class: "card" }, el("h2", {}, "Errores recientes"),
          s.errors.length ? el("ul", { class: "timeline" }, ...s.errors.slice(0, 30).map((e) => el("li", {},
            el("b", {}, `${OUTCOME[e.outcome] || e.outcome}${e.code ? ` · ${e.code}` : ""}`),
            el("span", {}, `${C.formatDateTime(e.at_ms)} · intento ${e.attempt} · ${e.message || "—"}`))))
            : el("p", { class: "muted small" }, "Sin errores registrados.")),
        el("p", { class: "legal-note" }, "Los reintentos automáticos solo ocurren si Zoho no aceptó el correo (error transitorio). Si Zoho no respondió, el correo queda «Incierto» y solo se reintenta manualmente, para no enviarlo dos veces."));
    } catch (err) {
      put(box, el("p", { class: "muted" }, C.errorMessage(err)));
      toast(C.errorMessage(err), true);
    }
  }

  return { load };
}
