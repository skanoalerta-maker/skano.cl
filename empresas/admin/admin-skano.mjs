// =====================================================================
// SKANO EMPRESAS — Configuración de SKANO y plantillas de documentos.
// Datos del prestador (razón social, RUT, representante, logotipo, datos
// bancarios) que todos los documentos toman automáticamente, y plantillas
// versionadas con registro de aprobación legal (declaración interna).
// Toda validación definitiva ocurre en el backend; nunca se usa innerHTML.
// =====================================================================

const TOKEN_HELP = {
  "{{SERVICIOS}}": "tabla de módulos y cupos contratados",
  "{{CONDICIONES_ECONOMICAS}}": "valores, IVA, descuentos, calendario de pagos y datos bancarios",
  "{{VIGENCIA}}": "fechas de inicio y término",
  "{{ANEXO}}": "texto del anexo indicado al emitir",
};

/** Imagen elegida → JPEG RGB (máx. 600 px) en base64, listo para el servidor. */
export async function imageToJpegBase64(file, maxSide = 600) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Usa una imagen PNG, JPG o WEBP.");
  if (file.size > 8 * 1024 * 1024) throw new Error("La imagen supera 8 MB.");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("No se pudo leer la imagen."));
      i.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(64, Math.round(img.naturalWidth * scale));
    const h = Math.max(64, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff"; // sin transparencia: el PDF usa JPEG RGB
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    return dataUrl.split(",")[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function createSkanoConfig({ el, api, toast, C, LG, openAction, $ }) {
  const put = (node, ...kids) => node.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
  const fmt = (ms) => (ms ? C.formatDateTime(ms) : "—");
  const pdfViewer = (title, fetchFile) => LG.openViewer({ el, title, toast, fetchFile });

  // ---------------------------------------------------------- datos de SKANO

  function settingsForm(cfg) {
    const s = cfg.settings || {};
    const input = (f, value) => {
      if (f.key === "signature_procedure") return el("textarea", { name: f.key, maxlength: f.max, rows: 3 }, value || "");
      return el("input", { name: f.key, value: value || "", maxlength: f.max, type: f.key === "email" || f.key === "payment_email" ? "email" : "text" });
    };
    const field = (f, value) => el("label", { class: f.key === "signature_procedure" || f.key === "address" ? "span-2" : null }, `${f.label}${f.required ? "*" : ""}`, input(f, value));
    const bankBox = el("div", { class: "form-grid", hidden: s.bank_enabled !== true },
      ...cfg.bank_fields.map((f) => field(f, s.bank?.[f.key])));
    const bankToggle = el("input", { type: "checkbox", name: "bank_enabled", checked: s.bank_enabled === true, onchange: (ev) => { bankBox.hidden = !ev.target.checked; } });
    const msg = el("p", { class: "message", role: "alert" });
    const save = el("button", { class: "primary", type: "submit" }, "GUARDAR DATOS DE SKANO");
    const form = el("form", { class: "stack", novalidate: true },
      el("div", { class: "form-grid" }, ...cfg.fields.map((f) => field(f, s[f.key]))),
      el("fieldset", { class: "modules terms" }, el("legend", {}, "Datos bancarios (para el pago de contratos)"),
        el("label", { class: "check-line span-2" }, bankToggle, "Incluir datos bancarios en los contratos"),
        bankBox),
      el("p", { class: "form-note" }, "Los campos con * son obligatorios para emitir documentos oficiales. Cada cambio crea una versión nueva; los documentos ya emitidos no se modifican."),
      msg,
      el("div", { class: "btn-row" }, save));
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      msg.textContent = "";
      const settings = { bank_enabled: bankToggle.checked, bank: {} };
      for (const f of cfg.fields) settings[f.key] = form.elements[f.key].value.trim();
      for (const f of cfg.bank_fields) settings.bank[f.key] = form.elements[f.key].value.trim();
      if (settings.rut && !C.isValidRut(settings.rut)) { msg.textContent = "RUT de SKANO inválido."; return; }
      if (settings.rep_rut && !C.isValidRut(settings.rep_rut)) { msg.textContent = "RUT del representante inválido."; return; }
      if (settings.bank.holder_rut && !C.isValidRut(settings.bank.holder_rut)) { msg.textContent = "RUT del titular de la cuenta inválido."; return; }
      save.disabled = true;
      try {
        const r = await api("adminSkanoConfig", { action: "UPDATE", settings });
        toast(r.changed.length ? `Datos guardados (versión ${r.version}): ${r.changed.length} campo(s) modificados.` : "Sin cambios.");
        await load();
      } catch (err) {
        msg.textContent = C.errorMessage(err);
      } finally {
        save.disabled = false;
      }
    });
    return form;
  }

  function logoCard(cfg) {
    const img = el("img", { class: "logo-preview", alt: "Logotipo usado en los documentos" });
    const info = el("p", { class: "muted small" }, "Cargando logotipo…");
    api("adminSkanoConfig", { action: "LOGO" }).then((r) => {
      img.src = `data:image/jpeg;base64,${r.content_base64}`;
      info.textContent = r.custom
        ? `Logotipo propio · ${r.width}×${r.height} px · actualizado ${fmt(cfg.logo?.updated_at_ms)}`
        : `Logotipo predeterminado de SKANO (${r.width}×${r.height} px). Puedes reemplazarlo.`;
    }).catch((err) => { info.textContent = C.errorMessage(err); });
    const file = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true });
    const btn = el("button", { class: "secondary small", type: "button", onclick: () => file.click() }, "CAMBIAR LOGOTIPO");
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      file.value = "";
      if (!f) return;
      btn.disabled = true;
      try {
        const b64 = await imageToJpegBase64(f);
        const r = await api("adminSkanoConfig", { action: "UPLOAD_LOGO", content_base64: b64 });
        toast(`Logotipo actualizado (${r.logo.width}×${r.logo.height} px). Se usará en los próximos documentos.`);
        await load();
      } catch (err) {
        toast(C.errorMessage(err), true);
      } finally {
        btn.disabled = false;
      }
    });
    return el("article", { class: "card" },
      el("h2", {}, "Logotipo"),
      el("div", { class: "logo-box" }, img),
      info,
      el("p", { class: "muted small" }, "Se convierte a JPEG (máx. 600 px) antes de enviarlo. Aparece en el encabezado y, muy tenue, como sello de agua."),
      el("div", { class: "btn-row" }, btn, file));
  }

  function readinessCard(cfg, tpls) {
    const notApproved = tpls.templates.filter((t) => t.status !== "APROBADA");
    const ready = cfg.readiness.ready && notApproved.length === 0;
    return el("article", { class: "card" },
      el("div", { class: "card-head" }, el("h2", {}, "Requisitos para documentos oficiales"),
        el("span", { class: `pill ${ready ? "on" : "pending"}` }, ready ? "Completos" : "Pendientes")),
      el("ul", { class: "check-list" },
        el("li", { class: cfg.readiness.ready ? "ok" : "no" }, cfg.readiness.ready ? "Datos de SKANO completos." : `Faltan datos de SKANO: ${cfg.readiness.missing.join(", ")}.`),
        el("li", { class: notApproved.length ? "no" : "ok" }, notApproved.length
          ? `${notApproved.length} de ${tpls.templates.length} plantillas sin aprobación legal registrada.`
          : "Todas las plantillas tienen aprobación legal registrada."),
        el("li", { class: "info" }, "Además, cada empresa debe tener su ficha completa (razón social, RUT, domicilio, comuna, ciudad, región y representante con RUT).")),
      el("p", { class: "legal-note" }, "Mientras falte algún requisito, los documentos de empresas reales solo pueden verse como BORRADOR (vista previa) y no se emiten. Los contratos DE PRUEBA siempre se emiten con la marca «DOCUMENTO DE PRUEBA — SIN VALIDEZ CONTRACTUAL»."));
  }

  function historyCard(cfg) {
    return el("article", { class: "card" },
      el("h2", {}, "Historial de cambios"),
      el("ul", { class: "timeline" }, ...(cfg.history.length
        ? cfg.history.map((h) => el("li", {}, el("b", {}, `v${h.version} · ${h.kind === "LOGOTIPO" ? "Logotipo" : "Datos"}`),
          el("span", {}, `${fmt(h.at_ms)} · ${C.ROLE_LABEL[h.by_role] || h.by_role || "—"}${h.changed?.length ? ` · ${h.changed.length} campo(s): ${h.changed.join(", ")}` : ""}`)))
        : [el("li", {}, el("span", {}, "Sin cambios registrados."))])));
  }

  // ---------------------------------------------------------- plantillas

  function templatesCard(tpls) {
    return el("article", { class: "card" },
      el("div", { class: "card-head" }, el("h2", {}, "Plantillas de documentos"),
        el("span", { class: "muted small" }, `${tpls.templates.filter((t) => t.status === "APROBADA").length}/${tpls.templates.length} aprobadas`)),
      el("p", { class: "muted small" }, "Cada documento que SKANO genera usa una plantilla editable. Guardar crea una versión nueva (las anteriores se conservan). Para emitir documentos oficiales, la versión vigente debe estar revisada por un abogado y tener registrada esa aprobación."),
      el("ul", { class: "file-list" }, ...tpls.templates.map((t) => el("li", {},
        el("span", {}, el("b", {}, t.title),
          el("small", {}, `v${t.version}${t.source === "base" ? " (texto base)" : ""} · ${C.TEMPLATE_STATUS_LABEL[t.status] || t.status}`),
          t.approval ? el("small", {}, `Revisó: ${t.approval.reviewer_name} · ${C.formatIsoDate(t.approval.reviewed_at)}`) : null,
          t.issues.length ? el("small", { class: "warn-text" }, `Pendiente: ${t.issues.join("; ")}`) : null),
        el("span", { class: "btn-row" },
          el("span", { class: `pill ${t.status === "APROBADA" ? "on" : "pending"}` }, t.status === "APROBADA" ? "Aprobada" : "Borrador"),
          el("button", { class: "secondary small", type: "button", onclick: () => openTemplate(t.type) }, "ABRIR"))))));
  }

  async function openTemplate(type, version) {
    const v = $("view-skano");
    put(v, el("p", { class: "muted" }, "Cargando plantilla…"));
    let g;
    try { g = await api("adminSkanoConfig", { action: "TEMPLATE_GET", type, version }); } catch (err) {
      put(v, el("p", { class: "message" }, C.errorMessage(err)));
      return;
    }
    const tpl = g.template;
    const textPending = tpl.issues.some((x) => /texto pendiente/i.test(x));
    const isCurrent = tpl.version === g.current_version;
    const sectionsBox = el("div", { class: "stack" });
    const addSection = (s = { heading: "", text: "" }) => {
      const row = el("div", { class: "tpl-section" },
        el("div", { class: "tpl-section-head" },
          el("input", { class: "tpl-heading", value: s.heading || "", maxlength: 120, placeholder: "Título de la sección", "aria-label": "Título de la sección" }),
          el("button", { class: "link", type: "button", title: "Subir", onclick: () => row.previousElementSibling && row.parentNode.insertBefore(row, row.previousElementSibling) }, "↑"),
          el("button", { class: "link", type: "button", title: "Bajar", onclick: () => row.nextElementSibling && row.parentNode.insertBefore(row.nextElementSibling, row) }, "↓"),
          el("button", { class: "link danger-text", type: "button", onclick: () => row.remove() }, "Quitar")),
        el("textarea", { class: "tpl-body", rows: 6, maxlength: 8000, "aria-label": "Texto de la sección" }, s.text || ""));
      sectionsBox.append(row);
    };
    tpl.sections.forEach(addSection);
    const note = el("input", { maxlength: 300, placeholder: "Ej.: texto revisado por el abogado, versión 2" });
    const msg = el("p", { class: "message", role: "alert" });
    const collect = () => [...sectionsBox.querySelectorAll(".tpl-section")].map((r) => ({ heading: r.querySelector(".tpl-heading").value.trim(), text: r.querySelector(".tpl-body").value.trim() }));
    const save = el("button", { class: "primary", type: "button", onclick: async () => {
      msg.textContent = "";
      save.disabled = true;
      try {
        const r = await api("adminSkanoConfig", { action: "TEMPLATE_SAVE", type, sections: collect(), note: note.value.trim() });
        toast(`Versión ${r.version} guardada como BORRADOR.${r.issues.length ? " Aún tiene pendientes." : " Ya puede registrarse su aprobación legal."}`);
        await openTemplate(type);
      } catch (err) { msg.textContent = C.errorMessage(err); } finally { save.disabled = false; }
    } }, "GUARDAR COMO NUEVA VERSIÓN");
    const approve = () => openAction({
      eyebrow: "APROBACIÓN LEGAL", title: `Registrar aprobación · ${g.title} v${tpl.version}`, submit: "REGISTRAR APROBACIÓN", reason: "none",
      text: "Registra que un abogado revisó y aprobó ESTA versión del texto. Es una declaración interna de SKANO: no es una certificación legal ni una firma electrónica. Desde ese momento los documentos de este tipo pueden emitirse como oficiales (si los demás requisitos están completos).",
      fields: [
        { name: "reviewer_name", label: "Nombre del abogado revisor*" },
        { name: "reviewer_rut", label: "RUT del abogado" },
        { name: "reviewed_at", label: "Fecha de revisión*", type: "date" },
        { name: "reference", label: "Referencia (informe, correo, etc.)" },
        { type: "checkbox", name: "confirm", label: "Declaro que esta versión del texto fue revisada y aprobada por el abogado indicado." },
      ],
      onSubmit: async (val) => {
        if (val.confirm !== true) throw new Error("Marca la declaración antes de registrar la aprobación.");
        if (val.reviewer_rut && !C.isValidRut(val.reviewer_rut)) throw new Error("RUT del abogado inválido.");
        await api("adminSkanoConfig", { action: "TEMPLATE_APPROVE", type, version: tpl.version, confirm: true, reviewer_name: val.reviewer_name, reviewer_rut: val.reviewer_rut || undefined, reviewed_at: val.reviewed_at, reference: val.reference || undefined });
        toast("Aprobación registrada.");
        await openTemplate(type);
      },
    });
    const tokens = g.allowed_tokens.length
      ? el("p", { class: "muted small" }, "Marcadores disponibles (escríbelos solos en una línea): ", ...g.allowed_tokens.map((t) => el("span", {}, el("code", {}, t), ` ${TOKEN_HELP[t] || ""}; `)))
      : null;
    put(v, 
      el("button", { class: "link", type: "button", onclick: () => load() }, "← Volver a Configuración de SKANO"),
      el("div", { class: "section-heading" },
        el("div", {}, el("p", { class: "eyebrow" }, "PLANTILLA"), el("h1", {}, g.title)),
        el("div", { class: "actions" },
          el("span", { class: `pill ${tpl.status === "APROBADA" ? "on" : "pending"}` }, `v${tpl.version} · ${C.TEMPLATE_STATUS_LABEL[tpl.status] || tpl.status}`))),
      el("div", { class: "detail-grid" },
        el("div", { class: "stack" },
          el("article", { class: "card" },
            el("h2", {}, isCurrent ? "Texto vigente" : `Versión anterior v${tpl.version} (solo lectura de referencia)`),
            isCurrent ? null : el("p", { class: "legal-note" }, "Estás viendo una versión anterior. Si la guardas, se crea una versión nueva con este texto; la anterior no se modifica."),
            tpl.issues.length ? el("p", { class: "legal-note" }, `Pendiente para uso oficial: ${tpl.issues.join("; ")}.`) : null,
            el("p", { class: "muted small" }, "Escribe párrafos separados por una línea en blanco. Las líneas que empiezan con «- » se muestran como viñetas. Reemplaza todo texto «[Pendiente…]» por el texto aprobado por el abogado."),
            tokens,
            sectionsBox,
            el("div", { class: "btn-row" }, el("button", { class: "secondary small", type: "button", onclick: () => addSection() }, "+ AGREGAR SECCIÓN")),
            el("label", {}, "Nota de la versión (opcional)", note),
            msg,
            el("div", { class: "btn-row" }, save,
              el("button", { class: "secondary", type: "button", onclick: () => pdfViewer(`Vista previa · ${g.title} v${tpl.version}`, () => api("adminSkanoConfig", { action: "TEMPLATE_PREVIEW", type, version: tpl.version })) }, "VISTA PREVIA PDF"),
              isCurrent && tpl.status !== "APROBADA" && tpl.version > 0
                ? el("button", { class: "primary", type: "button", disabled: textPending, title: textPending ? "Primero completa el texto pendiente" : "", onclick: approve }, "REGISTRAR APROBACIÓN LEGAL")
                : null),
            tpl.version === 0 ? el("p", { class: "muted small" }, "El texto base no puede aprobarse: guárdalo primero como una versión (después de incorporar el texto revisado).") : null)),
        el("div", { class: "stack" },
          tpl.approval ? el("article", { class: "card" }, el("h2", {}, "Aprobación registrada"),
            el("dl", { class: "facts" },
              el("div", {}, el("dt", {}, "ABOGADO"), el("dd", {}, tpl.approval.reviewer_name)),
              el("div", {}, el("dt", {}, "RUT"), el("dd", {}, tpl.approval.reviewer_rut ? C.formatRut(tpl.approval.reviewer_rut) : "—")),
              el("div", {}, el("dt", {}, "FECHA"), el("dd", {}, C.formatIsoDate(tpl.approval.reviewed_at))),
              el("div", {}, el("dt", {}, "REFERENCIA"), el("dd", {}, tpl.approval.reference || "—")),
              el("div", {}, el("dt", {}, "REGISTRADO"), el("dd", {}, fmt(tpl.approval.recorded_at_ms)))),
            el("p", { class: "muted small" }, "Declaración interna: no equivale a certificación legal ni a firma electrónica.")) : null,
          el("article", { class: "card" }, el("h2", {}, "Versiones"),
            el("ul", { class: "file-list" }, ...g.versions.map((x) => el("li", {},
              el("span", {}, el("b", {}, x.version === 0 ? "v0 · Texto base" : `v${x.version}${x.version === g.current_version ? " · vigente" : ""}`),
                el("small", {}, `${C.TEMPLATE_STATUS_LABEL[x.status] || x.status}${x.created_at_ms ? ` · ${fmt(x.created_at_ms)}` : ""}`),
                x.note ? el("small", {}, x.note) : null,
                x.approval ? el("small", {}, `Revisó ${x.approval.reviewer_name}`) : null),
              x.version === tpl.version ? el("span", { class: "muted small" }, "En pantalla")
                : el("button", { class: "link", type: "button", onclick: () => openTemplate(type, x.version) }, "Ver"))))))),
    );
  }

  // ---------------------------------------------------------- vista

  async function load() {
    const v = $("view-skano");
    const head = el("div", { class: "section-heading" },
      el("div", {}, el("p", { class: "eyebrow" }, "PRESTADOR"), el("h1", {}, "Configuración de SKANO")));
    put(v, head, el("p", { class: "muted" }, "Cargando…"));
    let cfg; let tpls;
    try {
      [cfg, tpls] = await Promise.all([api("adminSkanoConfig", { action: "GET" }), api("adminSkanoConfig", { action: "TEMPLATES" })]);
    } catch (err) {
      put(v, head, el("p", { class: "message" }, C.errorMessage(err)));
      return;
    }
    put(v, head,
      el("div", { class: "detail-grid" },
        el("div", { class: "stack" },
          el("article", { class: "card" },
            el("div", { class: "card-head" }, el("h2", {}, "Datos de SKANO para los documentos"),
              el("span", { class: "muted small" }, cfg.version ? `Versión ${cfg.version} · ${fmt(cfg.updated_at_ms)}` : "Sin datos guardados")),
            settingsForm(cfg)),
          templatesCard(tpls)),
        el("div", { class: "stack" }, readinessCard(cfg, tpls), logoCard(cfg), historyCard(cfg))));
  }

  return { load, openTemplate };
}
