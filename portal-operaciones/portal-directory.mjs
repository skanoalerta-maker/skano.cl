/* =========================================================
   SKANO · INSTITUCIONES, UNIDADES Y FUNCIONARIOS
   Solo para el administrador general. Cada acción la valida y
   audita el servidor (managePortalDirectory).
   ========================================================= */

import {
  INSTITUTION_TYPE_OPTIONS,
  PORTAL_PERMISSION_OPTIONS,
  defaultPortalPermissions,
  isPoliceInstitutionType,
} from "./portal-policy.mjs?v=20261225-3";
import { formatDateTime, historyItem } from "./record-history.mjs?v=20261222-1";

const STATUS = Object.freeze({
  active: { label: "ACTIVO", pill: "on" },
  suspended: { label: "SUSPENDIDO", pill: "pending" },
  revoked: { label: "REVOCADO", pill: "off" },
  inactive: { label: "INACTIVA", pill: "off" },
});

const HISTORY_LABELS = Object.freeze({
  PORTAL_OFFICER_CREATED: "Creó el acceso",
  PORTAL_OFFICER_UPDATED: "Modificó el acceso",
  PORTAL_OFFICER_ENABLED: "Habilitó el acceso",
  PORTAL_OFFICER_SUSPENDED: "Suspendió el acceso",
  PORTAL_OFFICER_REVOKED: "Revocó el acceso",
  PORTAL_ACCESS_LINK_SENT: "Envió el enlace de acceso",
  PORTAL_INSTITUTION_CREATED: "Creó la institución",
  PORTAL_INSTITUTION_UPDATED: "Modificó la institución",
  PORTAL_UNIT_CREATED: "Creó la unidad",
  PORTAL_UNIT_UPDATED: "Modificó la unidad",
});

const STATUS_ACTIONS = Object.freeze({
  active: { title: "Habilitar acceso", button: "HABILITAR", done: "Acceso habilitado." },
  suspended: { title: "Suspender acceso", button: "SUSPENDER", done: "Acceso suspendido." },
  revoked: { title: "Revocar acceso", button: "REVOCAR", done: "Acceso revocado." },
});

// Mensajes del servidor, con acentos para la pantalla.
export function directoryErrorMessage(error) {
  const code = String(error?.code || "").replace(/^functions\//, "");
  const message = String(error?.message || "").trim();
  const known = ["invalid-argument", "already-exists", "failed-precondition", "not-found"].includes(code);
  if (known && message && message.toLowerCase() !== code) {
    return message
      .replace(/\binstitucion\b/g, "institución").replace(/\bInstitucion\b/g, "Institución")
      .replace(/\besta (inactiva|bloqueada)\b/g, "está $1").replace("Desbloqueala", "Desbloquéala")
      .replace(/\bvalido\b/g, "válido");
  }
  if (code === "permission-denied") return "Solo el administrador general de SKANO puede hacer este cambio.";
  if (code === "unavailable" || code === "deadline-exceeded") return "Sin conexión con el servidor. Reintenta en unos segundos.";
  return "No fue posible completar la operación. Reintenta.";
}

function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === false || value === null || value === undefined) continue;
    if (key === "class") node.className = value;
    else if (key === "onclick") node.addEventListener("click", value);
    else if (key in node && typeof value === "boolean") node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter(child => child !== null && child !== undefined));
  return node;
}

const searchable = value => String(value || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export function createPortalDirectory({ root, callables, notice, sendAccessLink, onChange }) {
  const data = { institutions: [], units: [], officers: [] };
  let tab = "officers";
  let term = "";

  const institutionOf = id => data.institutions.find(item => item.id === id);
  const unitOf = id => data.units.find(item => item.id === id);
  const manage = async (action, input = {}) => (await callables.manageDirectory({ action, ...input })).data;

  // ---------- estructura ----------
  const tabs = el("div", { class: "directory-tabs", role: "tablist" });
  const search = el("input", { type: "search", placeholder: "Nombre, correo, unidad…", autocomplete: "off", "aria-label": "Buscar" });
  const addButton = el("button", { type: "button", class: "primary" });
  const body = el("div", { class: "data-card" });
  const dialog = el("dialog", { class: "directory-dialog" });
  root?.append(tabs, el("div", { class: "directory-bar" }, search, addButton), body, dialog);
  search.addEventListener("input", () => { term = searchable(search.value); render(); });

  const TABS = {
    officers: { label: "Funcionarios", add: "+ NUEVO FUNCIONARIO", open: () => openOfficer() },
    units: { label: "Unidades", add: "+ NUEVA UNIDAD", open: () => openUnit() },
    institutions: { label: "Instituciones", add: "+ NUEVA INSTITUCIÓN", open: () => openInstitution() },
  };
  addButton.addEventListener("click", () => TABS[tab].open());

  function action(label, handler, danger = false) {
    return el("button", { type: "button", class: `text-button${danger ? " danger-text" : ""}`, onclick: handler }, label);
  }

  function pill(status) {
    const view = STATUS[status] || STATUS.revoked;
    return el("span", { class: `pill ${view.pill}` }, view.label);
  }

  function table(headers, rows, empty) {
    if (!rows.length) return el("div", { class: "inline-state" }, empty);
    return el("div", { class: "table-wrap" }, el("table", {},
      el("thead", {}, el("tr", {}, ...headers.map(text => el("th", {}, text)))),
      el("tbody", {}, ...rows.map(cells => el("tr", {}, ...cells.map((cell, index) =>
        el("td", { "data-label": headers[index] }, ...(Array.isArray(cell) ? cell : [cell]))))))));
  }

  const matches = (...values) => !term || searchable(values.join(" ")).includes(term);

  function render() {
    if (!root) return;
    tabs.replaceChildren(...Object.entries(TABS).map(([key, view]) => el("button", {
      type: "button", role: "tab", "aria-selected": String(key === tab),
      class: key === tab ? "active" : "",
      onclick: () => { tab = key; term = ""; search.value = ""; render(); },
    }, `${view.label} (${data[key].length})`)));
    addButton.textContent = TABS[tab].add;

    if (tab === "officers") {
      const rows = data.officers
        .filter(item => matches(item.full_name, item.rank, item.email, unitOf(item.unit_id)?.name, unitOf(item.unit_id)?.commune, institutionOf(item.institution_id)?.name))
        .sort((a, b) => a.full_name.localeCompare(b.full_name, "es"))
        .map(item => {
          const unit = unitOf(item.unit_id);
          return [
            [el("b", {}, item.full_name), el("small", {}, item.rank)],
            item.email,
            [el("b", {}, institutionOf(item.institution_id)?.name || "No informada"), el("small", {}, unit ? `${unit.name}, ${unit.commune}` : "No informada")],
            [pill(item.status), el("small", {}, item.last_session_at ? `Último ingreso: ${formatDateTime(item.last_session_at)}` : "Aún no ingresa")],
            el("div", { class: "action-stack directory-actions" },
              action("EDITAR", () => openOfficer(item)),
              item.status === "active" ? action("ENVIAR ENLACE", () => sendLink(item)) : null,
              item.status === "active" ? action("SUSPENDER", () => openStatus(item, "suspended"), true) : action("HABILITAR", () => openStatus(item, "active")),
              item.status !== "revoked" ? action("REVOCAR", () => openStatus(item, "revoked"), true) : null,
              action("HISTORIAL", () => openHistory(item.uid, item.full_name))),
          ];
        });
      body.replaceChildren(table(["Funcionario", "Correo", "Institución y unidad", "Acceso", "Acciones"], rows,
        term ? "Ningún funcionario coincide con la búsqueda." : "Aún no hay funcionarios. Crea primero la institución y su unidad."));
    } else if (tab === "units") {
      const rows = data.units
        .filter(item => matches(item.name, item.commune, item.region, institutionOf(item.institution_id)?.name))
        .sort((a, b) => `${institutionOf(a.institution_id)?.name}${a.name}`.localeCompare(`${institutionOf(b.institution_id)?.name}${b.name}`, "es"))
        .map(item => [
          el("b", {}, item.name),
          institutionOf(item.institution_id)?.name || "No informada",
          [item.commune, el("small", {}, item.region || "")],
          String(data.officers.filter(officer => officer.unit_id === item.id).length),
          pill(item.status),
          el("div", { class: "action-stack directory-actions" }, action("EDITAR", () => openUnit(item)), action("HISTORIAL", () => openHistory(item.id, item.name))),
        ]);
      body.replaceChildren(table(["Unidad", "Institución", "Ciudad", "Funcionarios", "Estado", "Acciones"], rows,
        term ? "Ninguna unidad coincide con la búsqueda." : "Aún no hay unidades."));
    } else {
      const rows = data.institutions
        .filter(item => matches(item.name))
        .sort((a, b) => a.name.localeCompare(b.name, "es"))
        .map(item => [
          el("b", {}, item.name),
          INSTITUTION_TYPE_OPTIONS.find(type => type.code === item.institution_type)?.label || "Otra",
          String(data.units.filter(unit => unit.institution_id === item.id).length),
          String(data.officers.filter(officer => officer.institution_id === item.id).length),
          pill(item.status),
          el("div", { class: "action-stack directory-actions" }, action("EDITAR", () => openInstitution(item)), action("HISTORIAL", () => openHistory(item.id, item.name))),
        ]);
      body.replaceChildren(table(["Institución", "Tipo", "Unidades", "Funcionarios", "Estado", "Acciones"], rows,
        term ? "Ninguna institución coincide con la búsqueda." : "Aún no hay instituciones."));
    }
  }

  async function load() {
    if (!root) return;
    if (!data.institutions.length) body.replaceChildren(el("div", { class: "inline-state" }, "Cargando accesos…"));
    try {
      const result = await manage("list");
      Object.assign(data, { institutions: result.institutions, units: result.units, officers: result.officers });
      render();
      onChange?.(data);
    } catch (error) {
      console.warn("[SKANO:directory]", error?.code || "unknown");
      body.replaceChildren(el("div", { class: "inline-state" },
        el("p", { role: "alert" }, "No fue posible cargar las instituciones y accesos."),
        el("button", { type: "button", class: "secondary", onclick: load }, "REINTENTAR")));
    }
  }

  async function sendLink({ uid, email }) {
    try {
      await sendAccessLink({ uid, email });
      notice(`Se envió a ${email} el enlace para crear su contraseña.`);
    } catch (error) {
      console.warn("[SKANO:directory] enlace", error?.code || "unknown");
      const code = String(error?.code || "");
      notice(code.endsWith("resource-exhausted")
        ? "Ya se envió un enlace hace menos de un minuto."
        : `No se pudo enviar el enlace a ${email}. Usa ENVIAR ENLACE para reintentar.`, "error");
    }
  }

  // ---------- formularios ----------
  function field(label, control, wide = false) {
    return el("label", wide ? { class: "span-2" } : {}, label, control);
  }

  function selectOf(name, options, value, extra = {}) {
    const select = el("select", { name, required: true, ...extra },
      el("option", { value: "" }, "Selecciona…"),
      ...options.map(([id, label]) => el("option", { value: id }, label)));
    select.value = value || "";
    return select;
  }

  function openForm({ title, intro, fields, submitLabel, danger = false, submit }) {
    const message = el("p", { class: "message", role: "alert" });
    const button = el("button", { type: "submit", class: danger ? "danger" : "primary" }, submitLabel);
    const form = el("form", { class: "modal-card" },
      el("button", { type: "button", class: "modal-close", "aria-label": "Cerrar", onclick: () => dialog.close() }, "×"),
      el("h2", {}, title),
      intro ? el("p", { class: "form-note" }, intro) : null,
      el("div", { class: "form-grid" }, ...fields),
      el("div", { class: "decision-actions" }, el("button", { type: "button", class: "secondary", onclick: () => dialog.close() }, "CANCELAR"), button),
      message);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      message.textContent = "";
      button.disabled = true;
      button.textContent = "GUARDANDO…";
      try {
        const done = await submit(new FormData(form));
        dialog.close();
        await load();
        await done?.();
      } catch (error) {
        console.warn("[SKANO:directory]", error?.code || "unknown");
        message.textContent = directoryErrorMessage(error);
      } finally {
        button.disabled = false;
        button.textContent = submitLabel;
      }
    });
    dialog.replaceChildren(form);
    if (!dialog.open) dialog.showModal();
    return form;
  }

  const statusField = item => (item
    ? field("Estado", selectOf("status", [["active", "Activa"], ["inactive", "Inactiva (corta el acceso de sus funcionarios)"]], item.status))
    : null);

  function openInstitution(item = null) {
    openForm({
      title: item ? "Editar institución" : "Nueva institución",
      fields: [
        field("Nombre", el("input", { name: "name", required: true, maxlength: "160", value: item?.name || "" }), true),
        field("Tipo", selectOf("institution_type", INSTITUTION_TYPE_OPTIONS.map(type => [type.code, type.label]), item?.institution_type)),
        statusField(item),
        el("p", { class: "form-note span-2" }, "El tipo define las restricciones. Solo las instituciones policiales pueden publicar encargos directamente; Seguridad Ciudadana mantiene la revisión de SKANO."),
      ],
      submitLabel: "GUARDAR",
      submit: async form => {
        await manage("save_institution", { ...(item ? { id: item.id } : {}), ...Object.fromEntries(form) });
        return () => notice("Institución guardada.");
      },
    });
  }

  function openUnit(item = null) {
    const options = data.institutions.filter(row => row.status === "active" || row.id === item?.institution_id).map(row => [row.id, row.name]);
    if (!options.length) { notice("Crea primero una institución.", "error"); return; }
    openForm({
      title: item ? "Editar unidad" : "Nueva unidad",
      fields: [
        field("Institución", selectOf("institution_id", options, item?.institution_id, { disabled: Boolean(item) })),
        field("Unidad o comisaría", el("input", { name: "name", required: true, maxlength: "160", placeholder: "Ej. 1ª Comisaría", value: item?.name || "" })),
        field("Ciudad o comuna", el("input", { name: "commune", required: true, maxlength: "100", placeholder: "Ej. La Serena", value: item?.commune || "" })),
        field("Región", el("input", { name: "region", maxlength: "100", value: item?.region || "" })),
        statusField(item),
      ],
      submitLabel: "GUARDAR",
      submit: async form => {
        await manage("save_unit", {
          ...(item ? { id: item.id, institution_id: item.institution_id } : {}), ...Object.fromEntries(form),
        });
        return () => notice("Unidad guardada.");
      },
    });
  }

  function openOfficer(item = null) {
    const available = data.units.filter(unit =>
      (unit.status === "active" && institutionOf(unit.institution_id)?.status === "active") || unit.id === item?.unit_id);
    if (!available.length) { notice("Crea primero una institución y una unidad activas.", "error"); return; }
    const unitSelect = selectOf("unit_id", [], "");
    data.institutions.forEach(institution => {
      const units = available.filter(unit => unit.institution_id === institution.id);
      if (!units.length) return;
      unitSelect.append(el("optgroup", { label: institution.name },
        ...units.map(unit => el("option", { value: unit.id }, `${unit.name}, ${unit.commune}`))));
    });
    unitSelect.value = item?.unit_id || "";

    const groups = [...new Set(PORTAL_PERMISSION_OPTIONS.map(option => option.group))];
    const boxes = {};
    const permissions = el("div", { class: "span-2 permission-groups" }, ...groups.map(group =>
      el("fieldset", {}, el("legend", {}, group), ...PORTAL_PERMISSION_OPTIONS.filter(option => option.group === group).map(option => {
        boxes[option.name] = el("input", { type: "checkbox", name: `perm_${option.name}` });
        return el("label", { class: "permission-option" }, boxes[option.name], el("span", {}, option.label));
      }))));
    const typeOfUnit = () => institutionOf(unitOf(unitSelect.value)?.institution_id)?.institution_type;
    const applyType = () => {
      const police = isPoliceInstitutionType(typeOfUnit());
      boxes.vehicles_publish.disabled = !police;
      if (!police) boxes.vehicles_publish.checked = false;
    };
    const setBoxes = values => Object.entries(boxes).forEach(([name, box]) => { box.checked = values?.[name] === true; });
    if (item) setBoxes(item.permissions);
    unitSelect.addEventListener("change", () => {
      if (!item && typeOfUnit()) setBoxes(defaultPortalPermissions(typeOfUnit()));
      applyType();
    });
    applyType();

    openForm({
      title: item ? "Editar funcionario" : "Nuevo funcionario",
      intro: item ? null : "Recibirá un correo para crear su contraseña. No necesita instalar la aplicación.",
      fields: [
        field("Nombre completo", el("input", { name: "full_name", required: true, maxlength: "120", autocomplete: "off", value: item?.full_name || "" })),
        field("Grado o cargo", el("input", { name: "rank", required: true, maxlength: "80", placeholder: "Ej. Subinspector", autocomplete: "off", value: item?.rank || "" })),
        field("Correo autorizado (institucional o particular)", el("input", { name: "email", type: "email", required: true, maxlength: "254", autocomplete: "off", disabled: Boolean(item), value: item?.email || "" })),
        field("Unidad", unitSelect),
        permissions,
      ],
      submitLabel: item ? "GUARDAR" : "CREAR ACCESO",
      submit: async form => {
        const input = {
          full_name: form.get("full_name"), rank: form.get("rank"), unit_id: form.get("unit_id"),
          permissions: Object.fromEntries(Object.entries(boxes).map(([name, box]) => [name, box.checked])),
        };
        if (item) {
          await manage("update_officer", { uid: item.uid, ...input });
          return () => notice("Funcionario actualizado.");
        }
        const result = await manage("create_officer", { email: form.get("email"), ...input });
        return () => (result.linked_existing_account
          ? notice(`Acceso creado. ${result.email} ya tenía cuenta en SKANO: entra con su contraseña actual.`)
          : sendLink(result));
      },
    });
  }

  function openStatus(item, status) {
    const view = STATUS_ACTIONS[status];
    openForm({
      title: view.title,
      intro: `${item.rank} ${item.full_name}, ${item.email}.${status === "active" ? "" : " Perderá el acceso de inmediato; sus registros se conservan."}`,
      fields: [field("Motivo", el("textarea", { name: "reason", required: true, maxlength: "500" }), true)],
      submitLabel: view.button,
      danger: status !== "active",
      submit: async form => {
        await manage("set_officer_status", { uid: item.uid, status, reason: form.get("reason") });
        return () => notice(view.done);
      },
    });
  }

  function historyLines(entry) {
    const details = entry.details || {};
    const name = value => unitOf(value)?.name || institutionOf(value)?.name || value;
    const labels = { full_name: "Nombre", rank: "Grado", unit_id: "Unidad", institution_id: "Institución", status: "Estado", name: "Nombre", commune: "Ciudad", region: "Región", institution_type: "Tipo" };
    const statusNames = { active: "activo", inactive: "inactivo", suspended: "suspendido", revoked: "revocado" };
    const show = (key, value) => (value === null || value === "" ? "vacío" : key.endsWith("_id") ? name(value) : key === "status" ? statusNames[value] || value : String(value));
    const lines = Object.entries(details.changes || {}).filter(([key]) => labels[key])
      .map(([key, change]) => `${labels[key]}: ${show(key, change.from)} → ${show(key, change.to)}`);
    const permissions = details.changes?.permissions;
    if (permissions) {
      PORTAL_PERMISSION_OPTIONS.forEach(option => {
        const before = permissions.from?.[option.name] === true;
        const after = permissions.to?.[option.name] === true;
        if (before !== after) lines.push(`${after ? "Otorgó" : "Quitó"} permiso: ${option.group}, ${option.label.toLowerCase()}`);
      });
    }
    if (details.reason) lines.push(`Motivo: ${details.reason}`);
    return lines;
  }

  async function openHistory(id, title) {
    const content = el("div", {}, el("p", { class: "form-note" }, "Cargando historial…"));
    dialog.replaceChildren(el("div", { class: "modal-card" },
      el("button", { type: "button", class: "modal-close", "aria-label": "Cerrar", onclick: () => dialog.close() }, "×"),
      el("h2", {}, `Historial de ${title}`), content));
    dialog.showModal();
    try {
      const { entries } = await manage("history", { id });
      content.replaceChildren(el("ol", { class: "history-list" }, ...entries.map(entry => historyItem({
        title: HISTORY_LABELS[entry.action] || entry.action, actor: entry.actor, at: entry.at, lines: historyLines(entry),
      }))));
    } catch (error) {
      content.replaceChildren(el("p", { role: "alert" }, directoryErrorMessage(error)));
    }
  }

  return { load };
}
