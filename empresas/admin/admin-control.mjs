// =====================================================================
// SKANO EMPRESAS — CONTROL DOCUMENTAL Y CONTRATOS (solo SUPERADMIN).
// Por empresa: qué debía enviar SKANO, qué se envió realmente (aceptado por
// el proveedor), qué falta enviar, qué debe devolver firmado la empresa,
// qué subió y espera revisión, qué se aprobó o rechazó y qué requisito
// impide activarla. Recibir un documento NUNCA lo aprueba: aprobar es
// siempre una acción explícita con confirmación. Sin innerHTML.
// =====================================================================

export const ESTADO_TONE = Object.freeze({
  NO_APLICA: "off", NO_GENERADO: "off", POR_ENVIAR: "pending", ENVIANDO: "pending", ENVIADO: "pending",
  ERROR_ENVIO: "bad", PENDIENTE_FIRMA: "pending", PENDIENTE_ENTREGA: "pending", RECIBIDO: "pending",
  EN_REVISION: "pending", RECHAZADO: "bad", APROBADO: "on", VENCIDO: "bad", TERMINADO: "off",
});

export const ENVIO_LABEL = Object.freeze({
  SIN_ENVIO: "Sin envío", SIMULADO: "Simulado (no salió correo)", EN_COLA: "En cola de envío",
  ACEPTADO_POR_PROVEEDOR: "Aceptado por el proveedor", ERROR: "Error de envío",
  SIN_DESTINATARIOS: "Sin destinatarios verificados", DUPLICADO_OMITIDO: "Duplicado (no se repitió)",
});

export const ANSWERS = Object.freeze([
  ["A_debia_enviar_skano", "A) Documentos que debía enviar SKANO"],
  ["B_enviados", "B) Enviados realmente (aceptados por el proveedor)"],
  ["C_no_enviados", "C) Aún no enviados"],
  ["D_debe_devolver_firmados", "D) Debe devolver firmados la empresa"],
  ["E_subidos_para_revisar", "E) Subidos por la empresa: debes revisarlos"],
  ["F_aprobados", "F) Aprobados"],
  ["F_rechazados", "F) Rechazados u observados"],
]);

/** Acciones disponibles para un documento según su estado (sin aprobar nada por sí solas). */
export function actionsFor(item) {
  const a = [];
  if (!item.applies) return a;
  const sendable = item.mode !== "CARGA" && ["POR_ENVIAR", "ERROR_ENVIO", "ENVIANDO", "PENDIENTE_FIRMA", "ENVIADO"].includes(item.estado);
  if (item.estado === "NO_GENERADO" && item.mode !== "CARGA") a.push("GENERAR");
  if (sendable) a.push((item.envios || []).some((x) => x.status === "ACEPTADO_POR_PROVEEDOR") ? "REENVIAR" : "ENVIAR");
  if (item.generated) a.push("DESCARGAR_ENVIADO");
  if (item.received) a.push("DESCARGAR_RECIBIDO");
  if (["RECIBIDO", "EN_REVISION"].includes(item.estado)) a.push("REVISAR");
  return a;
}

export function createDocControl({ el, api, toast, C, LG, openAction, $, put, openCompany, reviewLegal, issueLegal }) {
  const root = () => $("view-control");
  let filters = {};
  let lastSummary = null;
  const fmt = (ms) => (ms ? C.formatDateTime(ms) : "—");
  const pill = (estado, labels) => el("span", { class: `pill ${ESTADO_TONE[estado] || "off"}` }, labels?.[estado] || estado);
  const kpi = (value, label, tone = "") => el("div", { class: `kpi ${tone}` }, el("strong", {}, C.formatNumber(value)), el("span", {}, label));
  const head = (sub) => el("div", { class: "section-heading" },
    el("div", {}, el("p", { class: "eyebrow" }, "SUPERADMIN"), el("h1", {}, "Control documental y contratos"), sub ? el("p", { class: "muted" }, sub) : null));

  async function load() {
    const v = root();
    put(v, head(), el("p", { class: "muted" }, "Cargando…"));
    let s; let inbox;
    try {
      [s, inbox] = await Promise.all([api("adminDocumentControl", { action: "SUMMARY", filters }), api("adminDocumentControl", { action: "INBOX" })]);
    } catch (err) { put(v, head(), el("p", { class: "message" }, C.errorMessage(err))); return; }
    lastSummary = s;
    const T = s.totals;
    put(v,
      head("Recibir un documento no lo aprueba: la aprobación es siempre una acción tuya, explícita y registrada."),
      el("div", { class: "kpis" },
        kpi(T.empresas, "Empresas"), kpi(T.operativas, "Operativas", T.operativas === T.empresas ? "on" : "pending"),
        kpi(T.faltan_enviar, "Faltan enviar", T.faltan_enviar ? "pending" : ""), kpi(T.pendientes_firma, "Pendientes de firma", T.pendientes_firma ? "pending" : ""),
        kpi(T.recibidos_revision, "Recibidos para revisión", T.recibidos_revision ? "bad" : ""), kpi(T.aprobados, "Aprobados", "on"),
        kpi(T.vencidos, "Vencidos", T.vencidos ? "bad" : ""), kpi(T.alertas, "Alertas", T.alertas ? "bad" : "")),
      inboxCard(inbox.items),
      filtersCard(s),
      tableCard(s));
  }

  function inboxCard(items) {
    return el("article", { class: "card" },
      el("div", { class: "card-head" }, el("h2", {}, "Bandeja: documentos recibidos"), el("span", { class: `pill ${items.length ? "pending" : "on"}` }, String(items.length))),
      items.length ? el("ul", { class: "file-list" }, ...items.map((x) => el("li", {},
        el("span", {}, el("b", {}, x.title), el("small", {}, `${companyName(x.company_id)} · recibido ${fmt(x.at_ms)}`)),
        el("div", { class: "btn-row" },
          el("button", { class: "primary small", type: "button", onclick: () => openDetail(x.company_id) }, "ABRIR"),
          el("button", { class: "link", type: "button", onclick: async () => { await api("adminDocumentControl", { action: "INBOX_READ", id: x.id }); await load(); } }, "Marcar como visto")))))
        : el("p", { class: "muted" }, "No hay documentos nuevos."));
  }

  const companyName = (id) => lastSummary?.rows.find((r) => r.company.company_id === id)?.company.trade_name || id;

  function filtersCard(s) {
    const sel = (name, options, value) => el("select", { name, "aria-label": name }, el("option", { value: "" }, "Todos"), ...options.map(([v, l]) => el("option", { value: v, selected: v === value }, l)));
    const form = el("form", { class: "filters" },
      el("label", {}, "Empresa", sel("company_id", s.rows.map((r) => [r.company.company_id, r.company.trade_name]), filters.company_id || "")),
      el("label", {}, "Documento", sel("doc_type", s.doc_types.map((d) => [d.type, d.title]), filters.doc_type || "")),
      el("label", {}, "Estado", sel("estado", s.estados.map((e) => [e, s.labels[e] || e]), filters.estado || "")),
      el("label", {}, "Desde", el("input", { type: "date", name: "from", value: filters.from || "" })),
      el("label", {}, "Hasta", el("input", { type: "date", name: "to", value: filters.to || "" })),
      el("div", { class: "btn-row" }, el("button", { class: "secondary small", type: "submit" }, "FILTRAR"),
        el("button", { class: "link", type: "button", onclick: () => { filters = {}; load(); } }, "Limpiar")));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(form).entries());
      const to = C.dateInputToMs(f.to);
      filters = {
        company_id: f.company_id || undefined, doc_type: f.doc_type || undefined, estado: f.estado || undefined,
        from: f.from || undefined, to: f.to || undefined,
        from_ms: C.dateInputToMs(f.from) ?? undefined, to_ms: to != null ? to + 86399999 : undefined,
      };
      load();
    });
    return el("article", { class: "card" }, el("h2", {}, "Filtros"), form);
  }

  function tableCard(s) {
    const list = (docs) => (docs.length ? el("ul", { class: "mini-list" }, ...docs.map((d) => el("li", {}, d.title, " ", pill(d.estado, s.labels)))) : el("span", { class: "muted" }, "—"));
    const rows = s.rows.map((r) => el("tr", {},
      el("td", { "data-label": "Empresa" }, el("b", {}, r.company.trade_name),
        el("small", {}, r.contract ? `${r.contract.code || "sin código"} · ${r.contract.test_only ? "DE PRUEBA" : "OFICIAL"}` : "Sin contrato")),
      el("td", { "data-label": "Situación" },
        el("span", { class: `pill ${r.operativa ? "on" : "bad"}` }, r.operativa ? "OPERATIVA" : "NO OPERATIVA"),
        r.blockers[0] ? el("small", {}, r.blockers[0].text) : null,
        r.blockers.length > 1 ? el("small", { class: "muted" }, `y ${r.blockers.length - 1} requisito(s) más`) : null),
      el("td", { "data-label": "Faltan enviar" }, list(r.columns.faltan_enviar)),
      el("td", { "data-label": "Pendientes de firma" }, list(r.columns.pendientes_firma)),
      el("td", { "data-label": "Recibidos para revisión" }, list(r.columns.recibidos_revision)),
      el("td", { "data-label": "Aprobados" }, String(r.columns.aprobados.length)),
      el("td", { "data-label": "Alertas" }, r.alerts.length ? el("span", { class: "pill bad" }, String(r.alerts.length)) : "—"),
      el("td", {}, el("button", { class: "secondary small", type: "button", onclick: () => openDetail(r.company.company_id) }, "VER"))));
    return el("article", { class: "card" },
      el("h2", {}, "Empresas"),
      s.rows.length ? el("div", { class: "table-wrap" }, el("table", { class: "data" },
        el("thead", {}, el("tr", {}, ...["Empresa", "Situación", "Documentos que faltan enviar", "Documentos pendientes de firma", "Documentos recibidos para revisión", "Documentos aprobados", "Alertas", ""].map((h) => el("th", {}, h)))),
        el("tbody", {}, ...rows)))
        : el("p", { class: "muted" }, "Ninguna empresa coincide con los filtros."));
  }

  // ------------------------------------------------------------- detalle

  async function openDetail(companyId) {
    const v = root();
    put(v, head(), el("p", { class: "muted" }, "Cargando…"));
    let d;
    try { d = await api("adminDocumentControl", { action: "COMPANY", company_id: companyId }); } catch (err) { put(v, head(), el("p", { class: "message" }, C.errorMessage(err))); return; }
    const L = d.labels;
    const byType = Object.fromEntries(d.items.map((i) => [i.type, i]));
    const O = d.operational;
    put(v,
      el("button", { class: "link", type: "button", onclick: () => load() }, "← Volver al control documental"),
      el("div", { class: "section-heading" }, el("div", {},
        el("p", { class: "eyebrow" }, "CONTROL DOCUMENTAL"), el("h1", {}, d.company.trade_name),
        el("p", { class: "muted" }, d.contract ? `Contrato ${d.contract.code || "sin código"} · ${d.contract.test_only ? "DE PRUEBA" : "OFICIAL"} · ${O.contract_state_text}` : "Sin contrato")),
        el("div", { class: "actions" }, el("button", { class: "secondary small", type: "button", onclick: () => openCompany(companyId) }, "FICHA DE LA EMPRESA"))),
      el("article", { class: `card ${O.operativa ? "" : "warn"}` },
        el("div", { class: "card-head" }, el("h2", {}, "G) ¿Por qué no está operativa?"), el("span", { class: `pill ${O.operativa ? "on" : "bad"}` }, O.operativa ? "OPERATIVA" : "NO OPERATIVA")),
        O.blockers.length ? el("ul", { class: "timeline" }, ...O.blockers.map((b) => el("li", {}, el("b", {}, b.text), el("small", { class: "muted" }, b.code)))) : el("p", {}, "Sin requisitos pendientes."),
        O.modules.length ? el("div", { class: "btn-row" }, ...O.modules.map((m) => el("span", { class: `pill ${m.status === "ACTIVO" ? "on" : m.enabled ? "pending" : "off"}` }, `${m.label}: ${m.status} · cupo ${m.quota}`))) : null,
        ...O.info.map((x) => el("p", { class: "muted small" }, x))),
      d.alerts.length ? el("article", { class: "card" }, el("h2", {}, "Alertas internas"),
        el("ul", { class: "timeline" }, ...d.alerts.map((a) => el("li", {}, el("span", { class: `pill ${a.level === "ALTA" ? "bad" : "pending"}` }, a.level), " ", a.text)))) : null,
      el("article", { class: "card" }, el("h2", {}, "Resumen A–F"),
        el("ul", { class: "timeline answers" }, ...ANSWERS.map(([k, label]) => el("li", {}, el("b", {}, label),
          el("small", {}, d.answers[k].length ? d.answers[k].map((t) => byType[t]?.title || t).join(" · ") : "Ninguno"))))),
      el("article", { class: "card" }, el("h2", {}, "Documentos"),
        el("div", { class: "table-wrap" }, el("table", { class: "data" },
          el("thead", {}, el("tr", {}, ...["Documento", "Estado", "Generado", "Envío", "Recibido", "Revisión", "Acciones"].map((h) => el("th", {}, h)))),
          el("tbody", {}, ...d.items.map((i) => docRow(d, i, L)))))));
  }

  function docRow(d, i, L) {
    const e = i.envio;
    const r = i.received;
    const dec = i.decision;
    const btns = actionsFor(i).map((a) => actionButton(d, i, a));
    btns.push(el("button", { class: "link", type: "button", onclick: () => history(d, i, L) }, "Historial"));
    return el("tr", { class: i.applies ? "" : "muted" },
      el("td", { "data-label": "Documento" }, el("b", {}, i.title),
        el("small", {}, i.applies ? (i.required ? "Exigible" : "No exigible") : "No aplica"),
        i.note ? el("small", { class: "muted" }, i.note) : null),
      el("td", { "data-label": "Estado" }, pill(i.estado, L), i.version ? el("small", {}, `v${i.version}`) : null),
      el("td", { "data-label": "Generado" }, i.generated ? el("small", {}, `${fmt(i.generated.at_ms)} · SHA-256 ${C.shortHash(i.generated.sha256)}`) : "—"),
      el("td", { "data-label": "Envío" }, e ? [
        el("small", {}, `${ENVIO_LABEL[e.status] || e.status} · ${fmt(e.requested_at_ms)}`),
        e.to?.length ? el("small", {}, `Para: ${e.to.join(", ")}`) : null,
        e.provider_request_ids?.length ? el("small", {}, `ID proveedor: ${e.provider_request_ids.join(", ")}`) : null,
        el("small", { class: "muted" }, "Entrega al buzón: sin confirmación del proveedor"),
      ] : el("span", { class: "muted" }, i.mode === "CARGA" ? "Lo aporta la empresa" : "Sin envío")),
      el("td", { "data-label": "Recibido" }, r ? [
        el("small", {}, `${fmt(r.at_ms)} · por ${r.uploaded_by_email || r.uploaded_by || "—"}`),
        el("small", {}, `SHA-256 ${C.shortHash(r.sha256)}${r.pages != null ? ` · ${r.pages} pág.` : ""}`),
        i.comparison ? el("small", { class: i.comparison.identical ? "warn-text" : "muted" }, i.comparison.notes[0]) : null,
      ] : "—"),
      el("td", { "data-label": "Revisión" }, dec ? [
        el("small", {}, `${dec.decision} · ${fmt(dec.at_ms)} · ${dec.by_email || dec.by || "—"}`),
        dec.reason ? el("small", {}, `Motivo: ${dec.reason}`) : null,
        dec.signature_check ? el("small", {}, `Firma: ${dec.signature_check.replace(/_/g, " ").toLowerCase()}`) : null,
      ] : (i.review_started ? el("small", {}, `En revisión desde ${fmt(i.review_started.at_ms)}`) : "—")),
      el("td", { "data-label": "Acciones" }, el("div", { class: "btn-row" }, ...btns)));
  }

  function actionButton(d, i, a) {
    const cid = d.company.company_id;
    const isContract = i.type === "CONTRATO_SERVICIOS";
    const open = (fileId, title) => LG.openViewer({
      el, title, toast,
      fetchFile: () => (isContract ? api("adminDownloadContractFile", { file_id: fileId }) : api("adminLegalAction", { action: "DOWNLOAD", file_id: fileId })),
    });
    if (a === "ENVIAR" || a === "REENVIAR") {
      return el("button", { class: "secondary small", type: "button", onclick: () => openAction({
        eyebrow: "ENVÍO", title: `${a === "ENVIAR" ? "Enviar" : "Reenviar"}: ${i.title}`, submit: a, reason: "none",
        text: "Se genera un aviso a los destinatarios verificados de la empresa. Quedará ENVIADO solo cuando el proveedor de correo lo acepte.",
        onSubmit: async () => {
          const r = await api("adminDocumentControl", { action: "SEND", company_id: cid, type: i.type });
          toast(r.emails ? `${r.emails} correo(s) generado(s). ${r.note}` : "No se generó ningún correo: revisa los destinatarios de la empresa.", !r.emails);
          await openDetail(cid);
        },
      }) }, a);
    }
    if (a === "GENERAR") {
      return el("button", { class: "primary small", type: "button", onclick: () => (isContract ? openCompany(cid, { tab: "contratos" }) : issueLegal({ company_id: cid }, { type: i.type, title: i.title, version: i.version })) }, "GENERAR");
    }
    if (a === "DESCARGAR_ENVIADO") return el("button", { class: "link", type: "button", onclick: () => open(i.generated.file_id, `${i.title} · enviado v${i.version}`) }, "Ver enviado");
    if (a === "DESCARGAR_RECIBIDO") {
      return el("button", { class: "link", type: "button", onclick: async () => { await open(i.received.file_id, `${i.title} · recibido`); } }, "Ver recibido");
    }
    if (a === "REVISAR") {
      return el("button", { class: "primary small", type: "button", onclick: async () => {
        try { await api("adminDocumentControl", { action: "START_REVIEW", company_id: cid, type: i.type }); } catch { /* ya en revisión */ }
        if (isContract) openCompany(cid, { tab: "contratos", hint: "Revisa el PDF firmado y aprueba o rechaza con motivo." });
        else reviewLegal({ company_id: cid }, { type: i.type, title: i.title, mode: i.mode, status: "PENDIENTE_REVISION" });
      } }, "REVISAR");
    }
    return null;
  }

  function history(d, i, L) {
    const lines = [
      ...(i.history || []).map((h) => ({ at: h.at_ms, text: `${C.contractEventLabel(h.type)}${h.reason ? ` — ${h.reason}` : ""} (${h.actor_role || "—"})` })),
      ...(i.envios || []).map((x) => ({ at: x.requested_at_ms, text: `${x.kind}: ${ENVIO_LABEL[x.status] || x.status}${x.to?.length ? ` · ${x.to.join(", ")}` : ""}` })),
      ...(i.avisos || []).map((x) => ({ at: x.requested_at_ms, text: `Aviso de resultado a la empresa: ${ENVIO_LABEL[x.status] || x.status}` })),
    ].sort((a, b) => a.at - b.at);
    openAction({
      eyebrow: "HISTORIAL INALTERABLE", title: `${i.title} · ${L[i.estado] || i.estado}`, submit: "CERRAR", reason: "none",
      text: lines.length ? lines.map((l) => `${fmt(l.at)} · ${l.text}`).join("\n") : "Sin movimientos.",
      onSubmit: async () => {},
    });
  }

  return { load, openDetail };
}
