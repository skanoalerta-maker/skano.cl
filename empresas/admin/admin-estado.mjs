// =====================================================================
// SKANO EMPRESAS — CENTRO DE ESTADO Y LISTA DE VERIFICACIÓN (SUPERADMIN).
// Todo se calcula en el servidor (adminCompanyStatus) con datos reales:
// esta pantalla solo muestra. No hay casillas editables: los requisitos se
// cumplen con la operación real correspondiente (y su evidencia). Si la
// consulta falla se muestra "No se pudo verificar", nunca "Operativo".
// Sin innerHTML.
// =====================================================================

export const TONE = Object.freeze({
  "OPERATIVO": "on", "CONFIGURADO, NO HABILITADO": "pending", "PENDIENTE": "pending", "BLOQUEADO": "bad",
  "NO APLICA": "off", "NO VERIFICADO": "unknown", "ERROR": "bad",
  "CUMPLIDO": "on",
  "SÍ": "on", "NO": "bad", "PARCIALMENTE": "pending",
});

/** Etiquetas de los estados documentales (iguales al Control documental). */
export const DOC_LABEL = Object.freeze({
  NO_APLICA: "NO APLICA", NO_GENERADO: "NO GENERADO", POR_ENVIAR: "POR ENVIAR", ENVIANDO: "ENVIANDO", ENVIADO: "ENVIADO",
  ERROR_ENVIO: "ERROR DE ENVÍO", PENDIENTE_FIRMA: "PENDIENTE DE FIRMA", PENDIENTE_ENTREGA: "PENDIENTE DE ENTREGA POR LA EMPRESA",
  RECIBIDO: "RECIBIDO", EN_REVISION: "EN REVISIÓN", RECHAZADO: "RECHAZADO", APROBADO: "APROBADO", VENCIDO: "VENCIDO", TERMINADO: "TERMINADO",
});

/** Orden de las secciones de indicadores (sin duplicar documentos ni acciones). */
export const SERVICE_KEYS = Object.freeze(["cuenta", "contrato", "firma", "modulo_judicial", "modulo_theft", "usuarios", "portal", "correo", "alertas", "excel"]);

/** Texto de responsable para la vista. */
export function whoLabel(r) {
  return r === "EMPRESA" ? "La empresa" : r ? "Tú (SKANO)" : "";
}

/** Resumen de progreso: excluye NO APLICA y separa NO VERIFICADO. */
export function progressText(p) {
  if (!p) return "";
  return `${p.cumplidos} de ${p.aplicables} requisitos aplicables cumplidos · ${p.pendientes} pendientes · ${p.bloqueados} bloqueados · ${p.no_verificados} no verificados · ${p.no_aplica} no aplican`;
}

export function createStatusCenter({ el, api, C, $, put, openCompany, navigate }) {
  let companies = null;
  let selected = null;
  const cache = new Map(); // company_id -> diagnóstico (con su hora; nunca se presenta como actual sin la hora)
  const fmt = (ms) => (ms ? C.formatDateTime(ms) : "—");
  const pill = (estado) => el("span", { class: `pill ${TONE[estado] || "off"}` }, estado);

  function go(accion, companyId) {
    if (!accion) return;
    if (accion.view === "company") openCompany(companyId, { tab: accion.tab });
    else navigate(accion.view);
  }
  const fixBtn = (accion, companyId, label = "IR A SOLUCIONAR") => accion
    ? el("button", { class: "primary small", type: "button", title: `${accion.label}: ${accion.text || ""}`, onclick: () => go(accion, companyId) }, label)
    : null;

  async function ensureCompanies() {
    if (!companies) companies = (await api("adminCompanyStatus", { action: "LIST" })).companies;
    if (!selected && companies.length) selected = companies[0].company_id;
    return companies;
  }

  async function diagnosis(force) {
    if (!selected) return null;
    const hit = cache.get(selected);
    // Un diagnóstico de más de 1 minuto no se reutiliza: se vuelve a calcular.
    if (force || !hit || Date.now() - hit.fetched > 60_000) {
      cache.set(selected, { fetched: Date.now(), data: await api("adminCompanyStatus", { action: "STATUS", company_id: selected }) });
    }
    return cache.get(selected).data;
  }

  function picker(viewId, title, sub) {
    const search = el("input", { type: "search", placeholder: "Buscar empresa…", "aria-label": "Buscar empresa" });
    const select = el("select", { "aria-label": "Empresa" }, ...(companies || []).map((c) => el("option", { value: c.company_id, selected: c.company_id === selected }, `${c.trade_name}${c.status !== "ACTIVE" ? ` (${c.status})` : ""}`)));
    search.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      [...select.options].forEach((o) => { o.hidden = Boolean(q) && !o.textContent.toLowerCase().includes(q); });
      const first = [...select.options].find((o) => !o.hidden);
      if (first && first.value !== select.value) { select.value = first.value; select.dispatchEvent(new Event("change")); }
    });
    select.addEventListener("change", () => { selected = select.value; render(viewId, false); });
    return el("div", { class: "section-heading status-head" },
      el("div", {}, el("p", { class: "eyebrow" }, "SUPERADMIN · DIAGNÓSTICO AUTOMÁTICO"), el("h1", {}, title), el("p", { class: "muted" }, sub)),
      el("div", { class: "status-tools" }, search, select,
        el("button", { class: "secondary", type: "button", onclick: () => render(viewId, true) }, "ACTUALIZAR ESTADO")));
  }

  async function render(viewId, force) {
    const v = $(viewId);
    const isList = viewId === "view-checklist";
    const title = isList ? "Lista de verificación empresarial" : "Estado de empresas";
    const sub = isList
      ? "Requisitos verificados por el servidor con evidencia. No se marcan a mano: se cumplen con la operación real correspondiente."
      : "Qué funciona, qué falta, quién debe hacerlo y dónde se soluciona. Calculado con los datos reales de SKANO Empresas.";
    put(v, el("p", { class: "muted" }, "Verificando…"));
    try { await ensureCompanies(); } catch (err) {
      put(v, el("div", { class: "section-heading" }, el("div", {}, el("h1", {}, title))), unverified(C.errorMessage(err)));
      return;
    }
    if (!companies.length) { put(v, picker(viewId, title, sub), el("p", { class: "muted" }, "No hay empresas registradas.")); return; }
    put(v, picker(viewId, title, sub), el("p", { class: "muted" }, "Verificando…"));
    let d;
    try { d = await diagnosis(force); } catch (err) {
      put(v, picker(viewId, title, sub), unverified(C.errorMessage(err)));
      return;
    }
    put(v, picker(viewId, title, sub), ...(isList ? checklistView(d) : statusView(d)));
  }

  function unverified(msg) {
    return el("article", { class: "card verdict unknown", role: "alert" },
      el("p", { class: "eyebrow" }, "¿ESTÁ LISTA PARA OPERAR?"), el("strong", { class: "verdict-value" }, "NO SE PUDO VERIFICAR"),
      el("p", {}, "La consulta al servidor falló. No se muestra ningún estado como operativo."), el("small", { class: "muted" }, msg));
  }

  // ------------------------------------------------------------ Estado de empresas

  function statusView(d) {
    const servicios = d.servicios.filter((s) => s.habilitado);
    const acc = d.proximas_acciones || [];
    const mine = acc.filter((a) => a.responsable !== "EMPRESA");
    const theirs = acc.filter((a) => a.responsable === "EMPRESA");
    return [
      verdictCard(d, servicios, mine.length, theirs.length),
      actionsCard(d, acc),
      servicesCard(d),
      documentsCard(d),
      incidentsCard(d),
    ];
  }

  function verdictCard(d, servicios, mine, theirs) {
    const p = d.progreso;
    const fact = (value, label) => el("div", { class: "verdict-fact" }, el("strong", {}, String(value)), el("span", {}, label));
    return el("article", { class: `card verdict ${TONE[d.veredicto.value] || "unknown"}`, "aria-live": "polite" },
      el("div", { class: "verdict-main" },
        el("p", { class: "eyebrow" }, `¿${d.company.trade_name.toUpperCase()} ESTÁ LISTA PARA OPERAR?`),
        el("strong", { class: "verdict-value" }, d.veredicto.value),
        el("p", {}, d.veredicto.text),
        el("small", { class: "muted" }, `Verificado: ${fmt(d.generated_at_ms)}`)),
      el("div", { class: "verdict-facts" },
        fact(`${p.obligatorios_cumplidos}/${p.obligatorios}`, "requisitos obligatorios completos"),
        fact(servicios.length ? servicios.map((s) => s.label).join(" · ") : "Ninguno", "servicios realmente habilitados"),
        fact(mine, "acciones tuyas (SKANO)"),
        fact(theirs, "acciones de la empresa")));
  }

  function actionsCard(d, acc) {
    return el("article", { class: "card actions-card" },
      el("div", { class: "card-head" }, el("h2", {}, "PRÓXIMAS ACCIONES"), el("span", { class: `pill ${acc.length ? "pending" : "on"}` }, acc.length ? `${acc.length} pendiente(s)` : "Nada pendiente")),
      acc.length ? el("ol", { class: "action-list" }, ...acc.map((a) => el("li", { class: `action ${TONE[a.estado] || ""}` },
        el("span", { class: "action-n" }, String(a.orden)),
        el("div", { class: "action-body" },
          el("div", { class: "action-title" }, el("b", {}, a.title), pill(a.estado), el("span", { class: `who ${a.responsable === "EMPRESA" ? "company" : "skano"}` }, whoLabel(a.responsable))),
          el("p", {}, a.que_hacer),
          a.accion ? el("small", { class: "muted" }, `Dónde: ${a.accion.label}`) : null),
        fixBtn(a.accion, d.company.company_id)))) : el("p", { class: "muted" }, "No hay acciones pendientes."));
  }

  function servicesCard(d) {
    const by = Object.fromEntries(d.indicadores.map((i) => [i.key, i]));
    return el("article", { class: "card" },
      el("div", { class: "card-head" }, el("h2", {}, "Estado de servicios")),
      el("div", { class: "ind-grid" }, ...SERVICE_KEYS.filter((k) => by[k]).map((k) => indicatorCard(by[k], d.company.company_id))));
  }

  function indicatorCard(i, companyId) {
    const det = i.detalle || {};
    const extra = [];
    if (i.key === "contrato" && det.tipo) extra.push(`Tipo: ${det.tipo}${det.code ? ` · ${det.code}` : ""}${det.inicio ? ` · ${det.inicio} → ${det.termino}` : ""}`);
    if (i.key.startsWith("modulo_") && det.contratado) extra.push(`Cupo: ${det.usado ?? "—"} usados de ${det.cupo} · ${det.disponible ?? "—"} disponibles`);
    if (i.key === "usuarios" && det.usuarios) extra.push(det.usuarios.map((u) => `${u.correo} (${u.rol})`).join(" · ") + (det.invitaciones_pendientes ? ` · ${det.invitaciones_pendientes} invitación(es) pendiente(s)` : ""));
    if (i.key === "correo" && det.modo) extra.push(`Modo ${det.modo} · último envío aceptado ${det.ultimo_envio_aceptado || "—"} · ${det.verificados}/${det.destinatarios} destinatarios confirmados`);
    return el("section", { class: `ind ${TONE[i.estado] || "unknown"}` },
      el("div", { class: "ind-head" }, el("b", {}, i.title), pill(i.estado)),
      el("p", {}, i.explicacion),
      ...extra.map((t) => el("small", { class: "ind-extra" }, t)),
      i.motivo && i.estado !== "OPERATIVO" ? el("p", { class: "ind-reason" }, el("b", {}, "Motivo: "), i.motivo) : null,
      el("details", { class: "ind-source" }, el("summary", {}, "Fuente y verificación"),
        el("small", {}, `Fuente: ${i.fuente}`), el("small", {}, `Verificado: ${fmt(i.verificado_ms)}`), el("small", {}, i.estado_texto)),
      i.accion ? el("div", { class: "btn-row" }, el("span", { class: `who ${i.responsable === "EMPRESA" ? "company" : "skano"}` }, whoLabel(i.responsable)), fixBtn(i.accion, companyId)) : null);
  }

  function documentsCard(d) {
    const docs = d.documentos;
    if (!docs) return el("article", { class: "card" }, el("h2", {}, "Documentos y contratos"), el("p", { class: "message" }, "No se pudo verificar el control documental."));
    const col = (title, items, tone, who, accion) => el("section", { class: "doc-col" },
      el("div", { class: "card-head" }, el("h3", {}, title), el("span", { class: `pill ${items.length ? tone : "on"}` }, String(items.length))),
      items.length ? el("ul", { class: "file-list" }, ...items.map((x) => el("li", {},
        el("span", {}, el("b", {}, x.title), el("small", {}, x.visto_en_portal ? `${DOC_LABEL[x.estado] || x.estado} · la empresa lo vio en el portal el ${x.visto_en_portal}` : (DOC_LABEL[x.estado] || x.estado)))))) : el("p", { class: "muted" }, "Ninguno."),
      items.length && accion ? el("div", { class: "btn-row" }, el("span", { class: `who ${who === "EMPRESA" ? "company" : "skano"}` }, whoLabel(who)), fixBtn(accion, d.company.company_id)) : null);
    return el("article", { class: "card" },
      el("div", { class: "card-head" }, el("h2", {}, "Documentos y contratos")),
      el("div", { class: "doc-cols" },
        col("SKANO aún no envía", docs.skano_no_envia, "pending", "SKANO", { view: "company", tab: "legal", label: "Centro Legal de la empresa", text: "Emitir y enviar" }),
        col("La empresa aún no devuelve", docs.empresa_no_devuelve, "pending", "EMPRESA", { view: "company", tab: "legal", label: "Centro Legal de la empresa", text: "Ver y recordar" }),
        col("Esperan tu aprobación", docs.esperando_aprobacion, "bad", "SKANO", { view: "control", label: "Control documental", text: "Revisar" })),
      el("p", { class: "muted small" }, "Subir un documento no lo aprueba: solo tú puedes aprobarlo, de forma expresa y registrada."));
  }

  function incidentsCard(d) {
    const inc = d.incidencias || [];
    return el("article", { class: "card" },
      el("div", { class: "card-head" }, el("h2", {}, "Incidencias y bloqueos"), el("span", { class: `pill ${inc.length ? "pending" : "on"}` }, String(inc.length))),
      inc.length ? el("ul", { class: "file-list" }, ...inc.map((x) => el("li", {}, el("span", {}, el("b", {}, x.nivel), el("small", {}, x.texto))))) : el("p", { class: "muted" }, "Sin incidencias."),
      d.errores_lectura?.length ? el("p", { class: "message" }, `No se pudo leer: ${d.errores_lectura.map((e) => e.fuente).join(", ")}. Los indicadores afectados quedan como NO VERIFICADO.`) : null);
  }

  // ------------------------------------------------------------ Lista de verificación

  function bar(pct) {
    const fill = el("span");
    fill.style.width = `${pct}%`; // CSSOM (permitido por la CSP; no usa atributo style)
    return el("div", { class: "progress", role: "progressbar", "aria-valuenow": String(pct), "aria-valuemin": "0", "aria-valuemax": "100", "aria-label": "Requisitos aplicables cumplidos" }, fill);
  }

  function checklistView(d) {
    const p = d.progreso;
    const pct = p.aplicables ? Math.round((p.cumplidos / p.aplicables) * 100) : 0;
    return [
      el("article", { class: "card" },
        el("div", { class: "card-head" }, el("h2", {}, d.company.trade_name), el("span", { class: `pill ${TONE[d.veredicto.value] || "unknown"}` }, `LISTA PARA OPERAR: ${d.veredicto.value}`)),
        bar(pct),
        el("p", { class: "muted" }, progressText(p)),
        el("small", { class: "muted" }, `Verificado: ${fmt(d.generated_at_ms)} · Obligatorios: ${p.obligatorios_cumplidos} de ${p.obligatorios}`)),
      el("article", { class: "card" },
        el("ol", { class: "check-list" }, ...d.checklist.map((x) => el("li", { class: `check-row ${TONE[x.estado] || "unknown"}` },
          el("span", { class: "check-n" }, String(x.n)),
          el("div", { class: "check-body" },
            el("div", { class: "action-title" }, el("b", {}, x.title), pill(x.estado),
              x.tipo === "APROBACION_HUMANA" ? el("span", { class: "pill off", title: "Solo se cumple con la operación expresa del SUPERADMIN" }, "APROBACIÓN HUMANA") : el("span", { class: "pill off" }, "AUTOMÁTICO")),
            x.evidencia ? el("p", {}, el("b", {}, "Evidencia: "), x.evidencia) : null,
            x.falta ? el("p", {}, el("b", {}, "Falta: "), x.falta) : null,
            el("small", { class: "muted" }, [x.responsable ? `Responsable: ${whoLabel(x.responsable)}` : "", `Verificado: ${fmt(x.verificado_ms)}`].filter(Boolean).join(" · "))),
          x.estado !== "CUMPLIDO" && x.estado !== "NO APLICA" ? fixBtn(x.accion, d.company.company_id) : null)))),
    ];
  }

  return {
    load: () => render("view-status", false),
    loadChecklist: () => render("view-checklist", false),
    /** Tras un cambio contractual o documental: el próximo ingreso recalcula. */
    invalidate: (companyId) => (companyId ? cache.delete(companyId) : cache.clear()),
  };
}
