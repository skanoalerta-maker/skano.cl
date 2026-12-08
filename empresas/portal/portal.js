// =====================================================================
// SKANO EMPRESAS — Portal empresarial (empresas.skano.cl/portal/ o /empresas/portal/)
// Sistema B: vehículos con embargo y medidas judiciales (Firebase
// Judicial). No muestra ni gestiona encargos por robo oficiales.
//
// - Emuladores en 127.0.0.1; en un dominio publicado solo con el proyecto
//   Judicial configurado (judicial-env.mjs), App Check y MFA.
// - Toda autorización ocurre en el backend; la interfaz solo presenta.
// - Sin innerHTML con datos: todo el contenido va por textContent.
// =====================================================================

import * as C from "./portal-core.mjs?v=20261206-3";
import * as LG from "../admin/legal-ui.mjs?v=20261202-1";
import { bootFirebase, signInWithSecondFactor, handleMfaRequired, signInErrorText, ensureAppCheck } from "../judicial-firebase.mjs?v=20261204-2";

/** Condiciones comerciales en una línea (valores calculados por el servidor). */
function commercialLine(k) {
  if (!k?.computed) return "";
  const M = { PILOTO_GRATUITO: "Convenio piloto gratuito", PILOTO_PAGADO: "Convenio piloto pagado", MENSUAL: "Contrato mensual", SEMESTRAL: "Contrato semestral", ANUAL: "Contrato anual" };
  if (k.modality === "PILOTO_GRATUITO") return `${M[k.modality]} · sin costo`;
  const c = k.computed;
  return [M[k.modality] || k.modality, `neto ${C.formatMoney(c.net_after_discount, k.currency)}`, c.vat ? `IVA ${C.formatMoney(c.vat, k.currency)}` : "", `total ${C.formatMoney(c.total, k.currency)}`,
    k.payment_scheme === "CUOTAS" ? `${k.installments} cuotas` : ""].filter(Boolean).join(" · ");
}

const $ = (id) => document.getElementById(id);
const SCREENS = ["envBlocked", "loading", "login", "verify", "tempPassword", "picker", "app", "confirmEmail"];
const screen = (id) => { for (const s of SCREENS) $(s).hidden = s !== id; };

screen("loading");

// ------------------------------------------------------------ invitación
// El token llega en el fragmento; se retira de la URL de inmediato y se
// guarda solo en esta pestaña.
// Confirmación de correo de notificaciones: no requiere cuenta ni sesión.
const confirmToken = C.parseConfirmHash(location.hash);
let pendingInvite = confirmToken ? null : C.parseInviteHash(location.hash);
try {
  if (pendingInvite) sessionStorage.setItem("skano_invite", pendingInvite);
  else pendingInvite = C.parseInviteHash(`#t=${sessionStorage.getItem("skano_invite") || ""}`);
} catch (_) { /* almacenamiento no disponible */ }
// Enlace de un correo de posible coincidencia: #deteccion=<id>[&vista=mapa].
// Se abre después de iniciar sesión, solo si la detección es de la empresa.
let pendingDetection = C.parseDetectionHash(location.hash);
try {
  if (pendingDetection) sessionStorage.setItem("skano_deteccion", JSON.stringify(pendingDetection));
  else pendingDetection = JSON.parse(sessionStorage.getItem("skano_deteccion") || "null");
} catch (_) { /* almacenamiento no disponible */ }
const takePendingDetection = () => { const d = pendingDetection; pendingDetection = null; try { sessionStorage.removeItem("skano_deteccion"); } catch (_) {} return d; };
if (location.hash) history.replaceState(null, "", location.pathname);
const clearInvite = () => { pendingInvite = null; try { sessionStorage.removeItem("skano_invite"); } catch (_) {} };

// ------------------------------------------------------------ Firebase
const FBX = await bootFirebase("skano-judicial-portal");
if (!FBX) {
  screen("envBlocked");
  throw new Error("SKANO portal: entorno no habilitado");
}
const { auth, functions, A, F } = FBX;

if (confirmToken) {
  screen("confirmEmail");
  try {
    const r = (await F.httpsCallable(functions, "publicConfirmNotificationEmail")({ token: confirmToken })).data;
    $("confirmTitle").textContent = "Correo confirmado";
    $("confirmText").textContent = `La dirección ${r.email} quedó verificada${r.company ? ` para recibir notificaciones de ${r.company}` : ""}. Las notificaciones solo avisan que hay novedades; el detalle se revisa en el portal privado.`;
  } catch (err) {
    $("confirmTitle").textContent = "No se pudo confirmar el correo";
    $("confirmText").textContent = err?.message && err.code !== "functions/internal" ? err.message : "El enlace no es válido. Pide al administrador de tu empresa que lo reenvíe.";
  }
}
if (FBX.env.stage === "emulator" && $("envTag")) {
  $("envTag").lastChild.textContent = " ENTORNO DE PRUEBAS · EMULADORES LOCALES";
}
// Indicador de entorno técnico: derivado de la configuración, nunca fijo.
if ($("envPill")) {
  $("envPill").textContent = C.environmentLabel(FBX.env.stage);
  $("envPill").classList.toggle("prod", FBX.env.stage !== "emulator");
}
// Aviso para la pantalla de inicio que debe sobrevivir al cierre de sesión.
let loginNotice = "";

// ------------------------------------------------------------ utilidades
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}
const pill = (tone, label) => el("span", { class: `pill ${tone}` }, label);
const statusPill = (s) => pill(C.statusTone(s), C.STATUS_LABEL[s] || s);
const td = (label, ...content) => el("td", { "data-label": label }, ...content);
const emptyRow = (cols, text) => el("tr", {}, el("td", { colspan: cols, class: "empty" }, text));

let toastTimer;
function toast(text, isError = false) {
  const t = $("toast");
  t.textContent = text;
  t.className = `toast${isError ? " error" : ""}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 5600);
}

const S = { companyId: null, company: null, perms: [], role: null, memberships: [] };

async function api(name, data = {}, { withCompany = true } = {}, retried = false) {
  try {
    const payload = withCompany ? { company_id: S.companyId, ...data } : data;
    return (await F.httpsCallable(functions, name)(payload)).data;
  } catch (err) {
    const reason = err?.details?.reason;
    // Comprobante de App Check ausente o vencido: se renueva y se reintenta una vez
    // antes de cerrar la sesión (evita tener que ingresar la clave dos veces).
    if (!retried && err?.code === "functions/unauthenticated" && !reason && auth.currentUser && await ensureAppCheck(FBX, { force: true })) {
      return api(name, data, { withCompany }, true);
    }
    if (reason === "mfa-required") {
      loginNotice = await handleMfaRequired(FBX);
      $("loginMessage").textContent = loginNotice;
      throw Object.assign(new Error(loginNotice), { code: "skano/mfa-required" });
    }
    if (reason === "password-change-required") {
      screen("tempPassword");
      throw err;
    }
    if (["session-revoked", "user-disabled"].includes(reason) || err?.code === "functions/unauthenticated") {
      loginNotice = C.errorMessage(err);
      await A.signOut(auth);
      $("loginMessage").textContent = loginNotice;
    }
    throw err;
  }
}

function errorText(err) {
  // Límites específicos de notificaciones: el servidor explica el tope exacto.
  if (err?.details?.reason === "rate-limited" && /^(Máximo|Se alcanzó)/.test(String(err.message || ""))) return err.message;
  const issues = err?.details?.errors;
  if (Array.isArray(issues) && issues.length) return issues.map(C.issueText).join("\n");
  const pub = err?.details?.issues;
  if (Array.isArray(pub) && pub.length) return `No cumple los requisitos de publicación:\n${pub.map((i) => `• ${i.replace(/_/g, " ")}`).join("\n")}`;
  return C.errorMessage(err);
}

function bar(used, quota) {
  const b = el("div", { class: `bar ${C.quotaLevel(used, quota)}` }, el("i"));
  b.firstChild.style.setProperty("width", `${C.quotaPercent(used, quota)}%`);
  return b;
}

function download(name, text, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const readFileBase64 = (file) => file.arrayBuffer().then(C.arrayBufferToBase64);

// ------------------------------------------------------------ diálogos
document.querySelectorAll("dialog").forEach((d) => d.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => d.close())));

let actionHandler = null;
function openAction({ eyebrow = "CONFIRMAR", title, text = "", fields = [], submit = "CONFIRMAR", danger = false, reason = true, onSubmit }) {
  const form = $("actionForm");
  form.reset();
  form.querySelector("[data-eyebrow]").textContent = eyebrow;
  form.querySelector("[data-title]").textContent = title;
  form.querySelector("[data-text]").textContent = text;
  form.querySelector("[data-message]").textContent = "";
  form.querySelector("[data-reason-wrap]").hidden = !reason;
  form.dataset.reason = reason ? "1" : "";
  const btn = form.querySelector("[data-submit]");
  btn.textContent = submit;
  btn.className = danger ? "danger" : "primary";
  form.querySelector("[data-fields]").replaceChildren(...fields.map((f) => fieldInput(f, f.value ?? "")));
  actionHandler = onSubmit;
  $("actionDialog").showModal();
}

$("actionForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.currentTarget;
  const msg = form.querySelector("[data-message]");
  const btn = form.querySelector("[data-submit]");
  const values = Object.fromEntries(new FormData(form).entries());
  if (form.dataset.reason && String(values.reason || "").trim().length < 5) { msg.textContent = "Debes indicar el motivo (mínimo 5 caracteres)."; return; }
  btn.disabled = true;
  msg.textContent = "";
  try {
    await actionHandler(values);
    $("actionDialog").close();
  } catch (err) {
    msg.textContent = errorText(err);
  } finally {
    btn.disabled = false;
  }
});

function fieldInput(f, value = "") {
  let input;
  const common = { name: f.name, id: `f_${f.name}`, maxlength: f.max, placeholder: f.placeholder, inputmode: f.inputmode, "aria-required": f.required ? "true" : null };
  if (f.type === "select") {
    input = el("select", common, ...f.options.map(([v, l]) => el("option", { value: v, selected: String(value) === v }, l)));
  } else if (f.type === "textarea") {
    input = el("textarea", common);
    input.value = value ?? "";
  } else {
    input = el("input", { ...common, type: f.type || "text", min: f.min });
    input.value = value ?? "";
  }
  return el("label", { class: f.wide ? "span-2" : null, dataset: f.showIf ? { showIf: JSON.stringify(f.showIf) } : {} }, el("span", {}, f.label, f.required ? el("span", { class: "req" }, " *") : null), input);
}

// ------------------------------------------------------------ navegación
const TITLES = { status: "MI ESTADO", theft: "ENCARGOS POR ROBO", imports: "IMPORTACIONES ANTERIORES", documents: "DOCUMENTOS JUDICIALES", legal: "CENTRO LEGAL Y CUMPLIMIENTO", settings: "CONFIGURACIÓN EMPRESARIAL", home: "RESUMEN", vehicles: "VEHÍCULOS CON EMBARGO", review: "PENDIENTES DE REVISIÓN", vehicle: "DETALLE DEL VEHÍCULO", import: "IMPORTAR EXCEL", alerts: "ALERTAS Y DETECCIONES", users: "USUARIOS Y PERMISOS", contract: "CONTRATO Y CUPOS", audit: "HISTORIAL DE ACTIVIDAD", notifications: "CONFIGURACIÓN DE NOTIFICACIONES" };
const LOADERS = {};
let currentView = "home";

function navigate(view, arg) {
  currentView = view;
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${view}`));
  document.querySelectorAll("#nav .nav-item").forEach((n) => n.classList.toggle("active", n.dataset.view === view || (view === "vehicle" && n.dataset.view === "vehicles")));
  $("topTitle").textContent = TITLES[view];
  $("sidebar").classList.remove("open");
  LOADERS[view]?.(arg);
}

// «Mi estado»: diagnóstico simple de la propia empresa (calculado en el servidor).
const STATUS_MENU = { view: "status", label: "Mi estado", icon: "◉", perm: "company.read" };

function buildNav() {
  const menu = C.can(S.perms, STATUS_MENU.perm) ? [STATUS_MENU, ...C.visibleMenu(S.perms)] : C.visibleMenu(S.perms);
  const items = menu.map((m) => el("button", { class: "nav-item", type: "button", dataset: { view: m.view }, onclick: () => navigate(m.view) }, el("span", {}, m.icon), m.label));
  $("nav").replaceChildren(...items);
}
$("menuBtn").addEventListener("click", () => $("sidebar").classList.toggle("open"));

function heading(eyebrow, title, ...actions) {
  return el("div", { class: "section-heading" }, el("div", {}, el("p", { class: "eyebrow" }, eyebrow), el("h1", {}, title)), el("div", { class: "actions" }, ...actions));
}

function commercialPill(contract) {
  const p = $("commercialPill");
  if (!p) return;
  const st = contract ? C.commercialStatus(contract.document_status, contract.state, contract.test_only) : { tone: "pending", label: "Habilitación pendiente" };
  p.textContent = st.label.toUpperCase();
  p.className = `status-pill ${st.tone}`;
  p.hidden = false;
}

function contractBanner(contract) {
  commercialPill(contract);
  const b = $("contractBanner");
  // Roles sin permiso de contrato (p. ej. gestor de alertas) no reciben el
  // contrato: no se les debe decir que la empresa no tiene contrato.
  if (!contract && !C.can(S.perms, "contract.read")) { b.hidden = true; return; }
  if (!contract) { b.textContent = "La empresa no tiene contrato vigente: solo lectura."; b.hidden = false; return; }
  const ds = contract.document_status;
  if (ds && ds !== "VIGENTE" && contract.state !== "EXPIRED") {
    const why = { BORRADOR: "SKANO está preparando el contrato", PENDIENTE_FIRMA: "el contrato está disponible para firma del representante legal", PENDIENTE_REVISION: "SKANO está revisando el contrato firmado", RECHAZADO: "el contrato firmado fue rechazado; revisa el motivo en «Contrato y cupos»", TERMINADO: "el contrato fue terminado" }[ds] || "el contrato no está vigente";
    b.textContent = `Habilitación pendiente: ${why}. Altas, importaciones y publicaciones bloqueadas hasta que SKANO apruebe el contrato.`;
    b.hidden = false;
    return;
  }
  if (contract.state !== "ACTIVE") { b.textContent = `Contrato ${C.CONTRACT_STATE_LABEL[contract.state].toLowerCase()}: altas, importaciones y publicaciones bloqueadas.`; b.hidden = false; return; }
  if (contract.test_only) { b.textContent = "Contrato DE PRUEBA vigente: solo para probar el sistema. Sin validez contractual, sin cobro y sin alertas judiciales."; b.hidden = false; return; }
  if (contract.days_remaining <= 30) { b.textContent = `El contrato vence en ${contract.days_remaining} día(s) (${C.formatDate(contract.ends_at_ms)}).`; b.hidden = false; return; }
  b.hidden = true;
}

// ------------------------------------------------------------ inicio
// ------------------------------------------------------------ Mi estado
// Solo la propia empresa, en lenguaje sencillo. Si la consulta falla se
// informa "No pudimos verificar"; nunca se muestra un estado como disponible.
const put = (node, ...kids) => node.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
const MY_TONE = { "SÍ": "on", "NO": "bad", "PARCIALMENTE": "pending", "NO VERIFICADO": "off" };
LOADERS.status = async () => {
  const v = $("view-status");
  const refresh = el("button", { class: "secondary small", type: "button", onclick: () => LOADERS.status() }, "ACTUALIZAR ESTADO");
  put(v, heading("MI EMPRESA", "Mi estado", refresh), el("p", { class: "muted" }, "Verificando…"));
  let m;
  try { m = await api("companyMyStatus"); } catch (err) {
    put(v, heading("MI EMPRESA", "Mi estado", refresh), el("article", { class: "card my-verdict off", role: "alert" },
      el("p", { class: "eyebrow" }, "¿MI EMPRESA ESTÁ LISTA PARA OPERAR?"), el("strong", { class: "my-verdict-value" }, "NO PUDIMOS VERIFICARLO"),
      el("p", {}, "No fue posible consultar tu estado en este momento. Intenta actualizar en unos minutos."), el("small", { class: "muted" }, C.errorMessage(err))));
    return;
  }
  const go = (a) => (a?.view ? el("button", { class: "primary small", type: "button", onclick: () => navigate(a.view) }, "IR") : null);
  const list = (items, empty, render) => (items && items.length ? el("ul", { class: "file-list" }, ...items.map(render)) : el("p", { class: "muted" }, empty));
  put(v,
    heading("MI EMPRESA", "Mi estado", refresh),
    el("article", { class: `card my-verdict ${MY_TONE[m.lista] || "off"}` },
      el("p", { class: "eyebrow" }, "¿MI EMPRESA ESTÁ LISTA PARA OPERAR?"),
      el("strong", { class: "my-verdict-value" }, m.lista),
      el("p", {}, m.resumen),
      m.siguiente_paso ? el("div", { class: "my-next" }, el("b", {}, "Siguiente paso: "), m.siguiente_paso.texto, go(m.siguiente_paso.accion)) : null,
      el("small", { class: "muted" }, `Actualizado: ${C.formatDateTime(m.generated_at_ms)}`)),
    el("div", { class: "my-grid" },
      el("article", { class: "card" }, el("h2", {}, "Servicios"),
        list(m.servicios, "Tu contrato no incluye servicios todavía.", (s) => el("li", {},
          el("span", {}, el("b", {}, s.label), el("small", {}, s.detalle)), el("span", { class: `pill ${s.disponible ? "on" : "pending"}` }, s.estado)))),
      el("article", { class: "card" }, el("h2", {}, "Lo que puedes hacer ahora"),
        list(m.puedes_hacer_ahora, "Por ahora no hay acciones disponibles.", (x) => el("li", {}, el("span", {}, x.texto), go(x.accion))))),
    el("div", { class: "my-grid" },
      el("article", { class: "card" }, el("h2", {}, "Depende de ti"),
        list(m.depende_de_ti, "Nada pendiente de tu parte.", (x) => el("li", {}, el("span", {}, x.texto), go(x.accion)))),
      el("article", { class: "card" }, el("h2", {}, "Depende de SKANO"),
        list(m.depende_de_skano, "Nada pendiente de SKANO.", (x) => el("li", {}, el("span", {}, x.texto))))),
    m.documentos_por_enviar ? el("div", { class: "my-grid" },
      el("article", { class: "card" }, el("h2", {}, "Documentos que debes enviar"),
        list(m.documentos_por_enviar, "No tienes documentos pendientes.", (x) => el("li", {}, el("span", {}, x.title))),
        m.documentos_por_enviar.length ? el("div", { class: "btn-row" }, go({ view: "legal" })) : null),
      el("article", { class: "card" }, el("h2", {}, "En revisión por SKANO"),
        list(m.documentos_en_revision_skano, "Nada en revisión.", (x) => el("li", {}, el("span", {}, x.title))),
        el("p", { class: "muted small" }, "Subir un documento no lo aprueba: SKANO lo revisa y te avisa."))) : null);
};

LOADERS.home = async () => {
  const v = $("view-home");
  v.replaceChildren(el("p", { class: "muted" }, "Cargando…"));
  try {
    const ov = await api("companyGetOverview");
    S.company = ov;
    contractBanner(ov.contract);
    const k = ov.contract;
    const kpi = (value, label, tone = "") => el("div", { class: `kpi ${tone} ${/^[\d.]+$/.test(String(value)) ? "" : "text"}` }, el("strong", {}, value), el("span", {}, label));
    const vs = ov.vehicles?.by_status || {};
    const kpis = el("div", { class: "kpis" },
      kpi(k ? C.CONTRACT_STATE_LABEL[k.state] : "Sin contrato", "ESTADO CONTRACTUAL", k?.state === "ACTIVE" ? "ok" : "bad"),
      kpi(k ? C.formatDate(k.ends_at_ms) : "—", "VENCIMIENTO", k && k.days_remaining <= 30 ? "warn" : ""),
      ov.vehicles ? kpi(C.formatNumber(ov.vehicles.total), "VEHÍCULOS CON EMBARGO") : null,
      ov.vehicles ? kpi(C.formatNumber((vs.PENDIENTE_REVISION || 0) + (vs.OBSERVADO || 0)), "PENDIENTES / OBSERVADOS", "warn") : null,
      ov.vehicles ? kpi(C.formatNumber(vs.PUBLICADO || 0), "PUBLICADOS", "ok") : null,
      ov.vehicles ? kpi(C.formatNumber(vs.IMPORTADO || 0), "IMPORTADOS SIN REVISAR") : null,
      ov.active_members != null ? kpi(C.formatNumber(ov.active_members), "USUARIOS ACTIVOS") : null,
    );
    const quota = k ? el("article", { class: "card" }, el("h2", {}, "Cupos contratados"),
      ...["judicial", "theft"].filter((m) => k.modules[m].enabled || k.modules[m].quota).map((m) => el("div", { class: "quota" },
        el("header", {}, el("b", {}, m === "judicial" ? "Embargos" : "Encargos (registros empresariales)"), el("span", { class: "mini" }, `${C.formatNumber(k.modules[m].used)} / ${C.formatNumber(k.modules[m].quota)}`)),
        bar(k.modules[m].used, k.modules[m].quota),
        el("small", {}, k.modules[m].enabled ? `${C.formatNumber(k.modules[m].available)} disponibles · consumen cupo: aprobados, publicados y suspendidos` : "Módulo suspendido")))) : null;
    const byStatus = ov.vehicles ? el("article", { class: "card" }, el("h2", {}, "Cartera por estado"), el("dl", { class: "facts compact" },
      ...Object.entries(C.STATUS_LABEL).filter(([s]) => vs[s]).map(([s, l]) => el("div", {}, el("dt", {}, l.toUpperCase()), el("dd", {}, C.formatNumber(vs[s])))),
      ov.vehicles.total ? null : el("div", {}, el("dt", {}, "SIN REGISTROS"), el("dd", {}, "Registra o importa vehículos para comenzar.")))) : null;
    const imports = ov.recent_imports ? el("article", { class: "card" }, el("h2", {}, "Importaciones recientes"),
      el("ul", { class: "timeline" }, ...(ov.recent_imports.length ? ov.recent_imports.map((j) => el("li", {}, el("b", {}, j.file_name),
        el("span", {}, `${C.formatDateTime(j.created_at_ms)} · ${C.IMPORT_STATUS_LABEL[j.status] || j.status} · ${j.summary.committed || 0} importadas · ${j.summary.invalid || 0} inválidas`)))
        : [el("li", {}, el("span", {}, "Sin importaciones."))]))) : null;
    const alerts = C.can(S.perms, "alerts.read") ? el("article", { class: "card" }, el("h2", {}, "Alertas privadas"),
      el("p", { class: "muted" }, ov.alerts_enabled ? "Centro de alertas activo." : "Desactivadas hasta resolver la base legal y las condiciones de tratamiento de datos.")) : null;
    v.replaceChildren(
      heading("EMPRESA", ov.company.trade_name),
      kpis,
      el("div", { class: "grid-2" }, quota, byStatus),
      el("div", { class: "grid-2" }, imports, alerts),
      C.can(S.perms, "contract.read") ? legalSummaryCard() : null,
    );
  } catch (err) {
    v.replaceChildren(el("p", { class: "message" }, C.errorMessage(err)));
  }
};

// ------------------------------------------------------------ cartera
function vehicleList(containerId, { fixedStatus = null, title, eyebrow }) {
  const st = { items: [], cursor: null, status: fixedStatus || "", q: "", selected: new Set() };
  const box = $(containerId);
  const body = el("tbody");
  const count = el("span");
  const more = el("button", { class: "secondary", type: "button", hidden: true, onclick: () => load(false) }, "CARGAR MÁS");
  const bulk = el("div", { class: "bulk-bar", hidden: true });
  const search = el("input", { type: "search", placeholder: "Buscar por patente", class: "grow", "aria-label": "Buscar por patente", maxlength: 8 });
  const status = el("select", { "aria-label": "Filtrar por estado", hidden: Boolean(fixedStatus) }, el("option", { value: "" }, "Todos los estados"), ...Object.entries(C.STATUS_LABEL).map(([v, l]) => el("option", { value: v }, l)));
  let timer;
  search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { st.q = search.value.trim(); load(true); }, 350); });
  status.addEventListener("change", () => { st.status = status.value; load(true); });
  const canBulk = C.can(S.perms, "vehicles.write");
  const headCheck = el("input", { type: "checkbox", "aria-label": "Seleccionar todos" });
  headCheck.addEventListener("change", () => {
    for (const it of st.items) if (["IMPORTADO", "BORRADOR"].includes(it.status)) { if (headCheck.checked) st.selected.add(it.vehicle_id); else st.selected.delete(it.vehicle_id); }
    render();
  });

  function renderBulk() {
    bulk.hidden = !canBulk || st.selected.size === 0;
    bulk.replaceChildren(`${st.selected.size} seleccionado(s)`, el("button", { class: "primary small", type: "button", onclick: () => openAction({
      eyebrow: "ENVÍO EN LOTE", title: `Enviar ${st.selected.size} registro(s) a revisión`, submit: "ENVIAR A REVISIÓN",
      onSubmit: async (v) => {
        const r = await api("judicialBulkTransition", { vehicle_ids: [...st.selected], to: "PENDIENTE_REVISION", reason: v.reason });
        toast(`${r.ok} enviado(s) a revisión${r.failed ? ` · ${r.failed} con error` : ""}.`, r.failed > 0);
        st.selected.clear();
        await load(true);
      },
    }) }, "ENVIAR A REVISIÓN"), el("button", { class: "link", type: "button", onclick: () => { st.selected.clear(); render(); } }, "Limpiar"));
  }

  function render() {
    body.replaceChildren(...(st.items.length ? st.items.map((v) => {
      const selectable = canBulk && ["IMPORTADO", "BORRADOR"].includes(v.status);
      const cb = el("input", { type: "checkbox", disabled: !selectable, checked: st.selected.has(v.vehicle_id), "aria-label": `Seleccionar ${v.ppu}` });
      cb.addEventListener("change", () => { if (cb.checked) st.selected.add(v.vehicle_id); else st.selected.delete(v.vehicle_id); renderBulk(); });
      return el("tr", {},
        canBulk ? el("td", { class: "check" }, cb) : null,
        td("Patente", el("span", { class: "plate" }, v.ppu)),
        td("Vehículo", [v.brand, v.model, v.year].filter(Boolean).join(" ") || "—"),
        td("Medida", C.MEASURE_LABEL[v.measure_type] || v.measure_type || "—", el("small", {}, C.MEASURE_STATUS_LABEL[v.measure_status] || "")),
        td("Causa", v.case_role || "—", el("small", {}, v.court || "")),
        td("Estado", statusPill(v.status)),
        td("Actualizado", C.formatDateTime(v.updated_at_ms)),
        td("", el("button", { class: "secondary small", type: "button", onclick: () => navigate("vehicle", v.vehicle_id) }, "VER")));
    }) : [emptyRow(8, st.q ? "Sin resultados para esa patente." : "No hay vehículos en esta vista.")]));
    count.textContent = `${st.items.length} registro(s)${st.cursor ? "+" : ""}`;
    more.hidden = !st.cursor;
    renderBulk();
  }

  // Cada carga recibe un número de secuencia: una respuesta que llega tarde
  // (por ejemplo, del filtro anterior) se descarta y no se mezcla con la actual.
  let seq = 0;
  async function load(reset) {
    const my = ++seq;
    if (reset) { st.items = []; st.cursor = null; body.replaceChildren(emptyRow(8, "Cargando…")); }
    try {
      const r = await api("judicialListVehicles", { status: st.status || undefined, q: st.q || undefined, cursor: st.cursor || undefined, limit: 50 });
      if (my !== seq) return;
      st.items.push(...r.items);
      st.cursor = r.next_cursor;
      render();
    } catch (err) {
      if (my !== seq) return;
      body.replaceChildren(emptyRow(8, errorText(err)));
    }
  }

  const actions = [];
  if (!fixedStatus && C.can(S.perms, "vehicles.write")) actions.push(el("button", { class: "primary", type: "button", onclick: () => openVehicleForm() }, "+ REGISTRAR VEHÍCULO"));
  if (!fixedStatus && C.can(S.perms, "imports.run")) actions.push(el("button", { class: "secondary", type: "button", onclick: () => navigate("import") }, "IMPORTAR EXCEL"));
  box.replaceChildren(
    heading(eyebrow, title, ...actions),
    el("div", { class: "filters" }, search, status),
    el("div", { class: "card flush" }, bulk, el("div", { class: "table-wrap" }, el("table", {},
      el("thead", {}, el("tr", {}, canBulk ? el("th", { class: "check" }, headCheck) : null, ...["Patente", "Vehículo", "Medida", "Causa", "Estado", "Actualizado", ""].map((h) => el("th", {}, h)))), body)),
    el("div", { class: "table-footer" }, count, more)),
  );
  load(true);
  return { reload: () => load(true), setStatus: (s) => { st.status = s; status.value = s; load(true); } };
}

let vehiclesList = null;
LOADERS.vehicles = (status) => {
  vehiclesList = vehicleList("view-vehicles", { title: "Vehículos con embargo", eyebrow: "CARTERA JUDICIAL" });
  if (status) vehiclesList.setStatus(status);
};
LOADERS.review = () => vehicleList("view-review", { fixedStatus: "PENDIENTE_REVISION", title: "Pendientes de revisión", eyebrow: "REVISIÓN" });

// ------------------------------------------------------------ formulario
let vehicleFormCtx = null;

function openVehicleForm(existing = null) {
  const form = $("vehicleForm");
  form.reset();
  vehicleFormCtx = existing;
  const values = existing?.input || {};
  form.querySelector("[data-title]").textContent = existing ? `Modificar ${existing.vehicle.ppu}` : "Registrar vehículo con embargo";
  form.querySelector("[data-reason]").hidden = !existing;
  form.querySelector("[data-draft]").hidden = Boolean(existing);
  form.querySelector("[data-submit]").textContent = existing ? "GUARDAR CAMBIOS" : "GUARDAR Y ENVIAR A REVISIÓN";
  form.querySelector("[data-note]").textContent = existing && ["APROBADO", "PUBLICADO", "SUSPENDIDO", "EXPIRADO"].includes(existing.vehicle.status)
    ? "Cambiar patente, VIN, medida, vigencia, tribunal o rol devolverá el registro a revisión."
    : "Los campos con * son obligatorios. Los códigos judiciales se guardan exactamente como los escribas.";
  form.querySelector("[data-message]").textContent = "";
  form.querySelector("[data-fields]").replaceChildren(...C.FIELD_SECTIONS.map((sec) => el("fieldset", { class: "form-section" },
    el("legend", {}, sec.title.toUpperCase()),
    el("div", { class: "form-grid three" }, ...sec.fields.map((f) => fieldInput(f, values[f.name] ?? ""))))));
  // Piloto técnico: opción solo para empresas de prueba con el piloto activo.
  const sel = form.elements.measure_type;
  if (sel && (S.company?.ppu_pilot?.synthetic_enabled || values.measure_type === "PILOTO_TECNICO")) {
    sel.append(el("option", { value: C.PILOT_MEASURE[0] }, C.PILOT_MEASURE[1]));
    if (values.measure_type === "PILOTO_TECNICO") sel.value = "PILOTO_TECNICO";
  }
  syncShowIf(form);
  $("vehicleDialog").showModal();
}

function syncShowIf(form) {
  form.querySelectorAll("[data-show-if]").forEach((lab) => {
    const cond = JSON.parse(lab.dataset.showIf);
    lab.hidden = !Object.entries(cond).every(([k, v]) => form.elements[k]?.value === v);
  });
  // Piloto técnico: no hay tribunal ni causa; se rotula como prueba.
  const pilot = form.elements.measure_type?.value === "PILOTO_TECNICO";
  for (const n of ["court", "case_role"]) { const lab = form.elements[n]?.closest("label"); if (lab) lab.hidden = pilot; }
  // Rótulos: un registro de piloto técnico NO es un vehículo con embargo.
  const eb = form.querySelector("[data-eyebrow]"); const tt = form.querySelector("[data-title]");
  if (eb) eb.textContent = pilot ? "PILOTO TÉCNICO — SIN EMBARGO REAL" : "VEHÍCULO CON EMBARGO";
  if (tt && !vehicleFormCtx) tt.textContent = pilot ? "Registrar vehículo de prueba (piloto técnico)" : "Registrar vehículo con embargo";
  const sec = form.elements.measure_type?.closest("fieldset")?.querySelector("legend");
  if (sec) sec.textContent = pilot ? "TIPO DE REGISTRO (PRUEBA)" : "ANTECEDENTES JUDICIALES";
  let note = form.querySelector("[data-pilot-note]");
  if (pilot && !note) {
    const proj = S.company?.ppu_pilot?.project_id;
    note = el("p", { class: "test-note", "data-pilot-note": "1" }, `PILOTO TÉCNICO — SIN EMBARGO REAL: registro de prueba para verificar la integración. No es una medida judicial y no requiere tribunal, causa ni documento acreditativo.${proj ? ` Se guardará en el proyecto Firebase «${proj}», cartera privada de esta empresa.` : ""}`);
    form.querySelector("[data-fields]").prepend(note);
  } else if (!pilot && note) note.remove();
}
$("vehicleForm").addEventListener("change", (ev) => { if (ev.target.name === "measure_type") syncShowIf(ev.currentTarget); });

$("vehicleForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.currentTarget;
  const msg = form.querySelector("[data-message]");
  const submitter = ev.submitter;
  const values = {};
  for (const f of C.ALL_FIELDS) values[f.name] = form.elements[f.name]?.value ?? "";
  if (values.measure_type !== "OTRA") values.measure_other_description = "";
  const errs = C.quickValidate(values);
  if (errs.length) { msg.textContent = errs.join("\n"); return; }
  form.querySelectorAll("[type=submit]").forEach((b) => { b.disabled = true; });
  msg.textContent = "";
  try {
    if (vehicleFormCtx) {
      const changes = C.diffValues(vehicleFormCtx.input, values);
      if (!Object.keys(changes).length) { msg.textContent = "No hay cambios."; return; }
      const reason = form.elements.__reason.value.trim();
      if (reason.length < 5) { msg.textContent = "Indica el motivo de la modificación (mínimo 5 caracteres)."; return; }
      const r = await api("judicialUpdateVehicle", { vehicle_id: vehicleFormCtx.vehicle.vehicle_id, expected_rev: vehicleFormCtx.vehicle.rev, changes, reason });
      $("vehicleDialog").close();
      toast(r.status !== vehicleFormCtx.vehicle.status ? `Cambios guardados. El registro vuelve a ${C.STATUS_LABEL[r.status].toLowerCase()}.` : "Cambios guardados.");
      await LOADERS.vehicle(vehicleFormCtx.vehicle.vehicle_id);
    } else {
      const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => String(v).trim() !== ""));
      if (clean.measure_type === "PILOTO_TECNICO") { delete clean.court; delete clean.case_role; }
      const r = await api("judicialCreateVehicle", { fields: clean, submit: submitter?.value === "submit" });
      $("vehicleDialog").close();
      toast(r.warnings?.length ? `Registrado con advertencias: ${r.warnings.map(C.issueText).join("; ")}` : "Vehículo registrado.");
      navigate("vehicle", r.vehicle_id);
    }
  } catch (err) {
    msg.textContent = err?.details?.reason === "stale-version" ? "Otra persona modificó el registro. Cierra y vuelve a abrirlo para ver la versión actual." : errorText(err);
  } finally {
    form.querySelectorAll("[type=submit]").forEach((b) => { b.disabled = false; });
  }
});

// ------------------------------------------------------------ detalle
LOADERS.vehicle = async (vehicleId) => {
  const v = $("view-vehicle");
  v.replaceChildren(el("p", { class: "muted" }, "Cargando…"));
  let d;
  try {
    d = await api("judicialGetVehicle", { vehicle_id: vehicleId });
  } catch (err) {
    v.replaceChildren(el("p", { class: "message" }, errorText(err)));
    return;
  }
  const x = d.vehicle;
  const fact = (label, value) => el("div", {}, el("dt", {}, label.toUpperCase()), el("dd", {}, value == null || value === "" ? "—" : value));
  const actions = C.availableActions(x.status, S.perms).map((a) => el("button", { class: `${a.tone} small`, type: "button", onclick: () => openAction({
    eyebrow: "CAMBIO DE ESTADO", title: `${a.label}: ${x.ppu}`, submit: a.label.toUpperCase(), danger: a.tone === "danger",
    text: a.to === "PUBLICADO" ? "Publicar habilita el registro para coincidencias privadas cuando la autorización legal lo permita. Requiere documento acreditativo y verificación reciente."
      : a.to === "RETIRADO" ? "El registro deja de participar en la cartera. No elimina encargos policiales oficiales." : "",
    onSubmit: async (val) => {
      await api("judicialTransitionVehicle", { vehicle_id: x.vehicle_id, to: a.to, expected_rev: x.rev, reason: val.reason });
      toast(`Estado actualizado: ${C.STATUS_LABEL[a.to]}.`);
      await LOADERS.vehicle(x.vehicle_id);
    },
  }) }, a.label.toUpperCase()));
  if (C.canEdit(x.status, S.perms)) actions.unshift(el("button", { class: "secondary small", type: "button", onclick: () => openVehicleForm(d) }, "MODIFICAR"));

  const docs = d.documents == null ? null : el("article", { class: "card" },
    el("div", { class: "card-head" }, el("h2", {}, "Documentos y fotografías"), el("span", { class: "muted" }, String(d.documents.length))),
    el("ul", { class: "doc-list" }, ...(d.documents.length ? d.documents.map((doc) => el("li", {},
      el("div", {}, el("b", {}, C.DOC_KIND_LABEL[doc.kind] || doc.kind), el("small", {}, `${doc.file_name} · ${Math.ceil(doc.size / 1024)} KB · ${C.formatDateTime(doc.uploaded_at_ms)}`)),
      el("button", { class: "link", type: "button", onclick: async () => {
        try {
          const r = await api("judicialDownloadDocument", { document_id: doc.document_id });
          const bytes = Uint8Array.from(atob(r.content_base64), (c) => c.charCodeAt(0));
          const url = URL.createObjectURL(new Blob([bytes], { type: r.content_type }));
          const a = el("a", { href: url, download: r.file_name });
          document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 2000);
        } catch (err) { toast(errorText(err), true); }
      } }, "Descargar")))
      : [el("li", {}, el("span", { class: "muted" }, "Sin documentos. La publicación requiere un documento acreditativo."))])),
    C.can(S.perms, "documents.write") && C.canEdit(x.status, S.perms) ? uploadRow(x) : null);

  const history = el("article", { class: "card" }, el("h2", {}, "Historial del registro"),
    el("ul", { class: "timeline" }, ...d.history.map((h) => {
      let title = "Registro creado";
      if (h.type === "STATUS") title = `${C.STATUS_LABEL[h.from] || h.from} → ${C.STATUS_LABEL[h.to] || h.to}`;
      if (h.type === "EDIT") title = `Modificación${h.status_after !== h.status_before ? ` · vuelve a ${C.STATUS_LABEL[h.status_after]}` : ""}`;
      if (h.type === "FILE_ATTACHED") title = "Archivo agregado";
      if (h.type === "CREATED" && h.source === "import") title = "Creado por importación Excel";
      return el("li", {}, el("b", {}, title), el("span", {}, `${C.formatDateTime(h.at_ms)}${h.reason ? ` · ${h.reason}` : ""}`),
        h.changes ? el("ul", {}, ...h.changes.map((c) => el("li", {}, `${C.FIELD_LABEL[c.field] || c.field.replace(/_ms$/, "")}: ${fmtHist(c.before)} → ${fmtHist(c.after)}`))) : null);
    })));

  v.replaceChildren(
    el("button", { class: "link", type: "button", onclick: () => navigate("vehicles") }, "← Volver a la cartera"),
    el("div", { class: "detail-head" },
      el("div", {}, el("p", { class: "eyebrow", id: "vehicleEyebrow" }, x.measure_type === "PILOTO_TECNICO" ? "PILOTO TÉCNICO — SIN EMBARGO REAL · REGISTRO DE PRUEBA" : "VEHÍCULO CON EMBARGO · SISTEMA B"), el("h1", {}, el("span", { class: "plate" }, x.ppu), el("small", {}, [x.brand, x.model, x.version, x.year, x.color].filter(Boolean).join(" · ") || "Sin datos del vehículo"))),
      el("div", { class: "actions" }, statusPill(x.status), ...actions)),
    el("div", { class: "detail-grid" },
      el("div", { class: "stack" },
        el("article", { class: "card" }, el("h2", {}, "Antecedentes judiciales"), el("dl", { class: "facts compact" },
          fact("Tipo de medida", C.MEASURE_LABEL[x.measure_type] || x.measure_type),
          x.measure_type === "OTRA" ? fact("Descripción", x.measure_other_description) : null,
          fact("Vigencia", C.MEASURE_STATUS_LABEL[x.measure_status] || x.measure_status),
          fact("Tribunal", x.court), fact("Rol / causa", x.case_role), fact("Año causa", x.case_year),
          fact("N° resolución", x.resolution_number), fact("Fecha resolución", x.resolution_date_ms ? C.formatDate(x.resolution_date_ms) : null),
          fact("Inscripción", x.measure_registration_date_ms ? C.formatDate(x.measure_registration_date_ms) : null),
          fact("Mandante / acreedor", x.creditor), fact("Expediente interno", x.internal_case_id), fact("Referencia documental", x.document_reference),
          fact("Última verificación", x.last_verified_at_ms ? C.formatDate(x.last_verified_at_ms) : null), fact("Calidad jurídica", x.company_legal_capacity))),
        el("article", { class: "card" }, el("h2", {}, "Identificación y gestión"), el("dl", { class: "facts compact" },
          fact("VIN / chasis", x.vin), fact("N° motor", x.engine_number), fact("Tipo", x.vehicle_type),
          fact("Responsable", x.responsible), fact("Prioridad", x.priority), fact("Estado interno", x.internal_status),
          fact("Origen", x.source === "import" ? `Importación (fila ${x.import_row})` : "Registro manual"),
          fact("Observaciones", x.observations))),
        docs),
      el("div", { class: "stack" }, history)),
  );
};

function fmtHist(v) {
  if (v == null || v === "") return "—";
  if (Array.isArray(v)) return `${v.length} archivo(s)`;
  if (typeof v === "number" && v > 1e11) return C.formatDate(v);
  return String(v);
}

function uploadRow(x) {
  const kind = el("select", { "aria-label": "Tipo de archivo" }, ...C.DOC_KINDS.map(([v, l]) => el("option", { value: v }, l)));
  const file = el("input", { type: "file", accept: ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg", "aria-label": "Archivo" });
  const msg = el("p", { class: "message" });
  const btn = el("button", { class: "primary small", type: "button", onclick: async () => {
    msg.textContent = "";
    const f = file.files[0];
    const problem = C.checkUpload(f, "doc");
    if (problem) { msg.textContent = problem; return; }
    btn.disabled = true;
    try {
      const r = await api("judicialUploadDocument", { vehicle_id: x.vehicle_id, kind: kind.value, file_name: f.name, content_base64: await readFileBase64(f) });
      toast(r.status !== x.status ? `Documento agregado. El registro vuelve a ${C.STATUS_LABEL[r.status].toLowerCase()}.` : "Archivo agregado.");
      await LOADERS.vehicle(x.vehicle_id);
    } catch (err) {
      msg.textContent = errorText(err);
    } finally {
      btn.disabled = false;
    }
  } }, "SUBIR");
  return el("div", {}, el("div", { class: "upload-row" }, el("label", {}, "Tipo", kind), el("label", {}, "Archivo (PDF, PNG o JPEG · máx. 5 MB)", file), btn), msg);
}

// ------------------------------------------------------------ importador
const IMP = { job: null, rows: [], filter: "INVALID", after: null, file: null, base64: null, analysis: null, assign: {}, confirmed: {}, constants: {}, sheet: undefined, headerRow: undefined };

LOADERS.import = () => renderImportStart();

const IMPORT_STEPS = ["Archivo", "Columnas", "Revisión y corrección", "Confirmación"];
function steps(active) {
  return el("div", { class: "steps" }, ...IMPORT_STEPS.map((n, i) => el("div", { class: `step ${i + 1 < active ? "done" : i + 1 === active ? "active" : ""}` }, el("b", {}, String(i + 1)), n.toUpperCase())));
}

const EXTRA_FIELD_LABEL = { photo_ref: "Referencia de fotografía", file_ref: "Identificador de archivo" };
const fieldLabel = (f) => C.FIELD_LABEL[f] || EXTRA_FIELD_LABEL[f] || f;
const CONFIDENCE_TEXT = { alta: "Reconocida", media: "Confirmar", sin_asignar: "Sin asignar" };

function renderImportStart() {
  const v = $("view-import");
  const file = el("input", { type: "file", accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", id: "importFile", "aria-label": "Archivo Excel" });
  const msg = el("p", { class: "message" });
  const btn = el("button", { class: "primary", type: "button" }, "ANALIZAR ARCHIVO");
  const zone = el("div", { class: "dropzone" }, el("b", {}, "Arrastra aquí tu archivo .xlsx o selecciónalo"), file,
    el("small", {}, "Máximo 5.000 filas y 7 MB. Reconocemos los encabezados de tu planilla aunque usen otros nombres (PATENTE, PPU, PLACA…), y tú confirmas la correspondencia antes de importar."));
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("drag"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("drag"));
  zone.addEventListener("drop", (e) => { e.preventDefault(); zone.classList.remove("drag"); if (e.dataTransfer.files[0]) { const dt = new DataTransfer(); dt.items.add(e.dataTransfer.files[0]); file.files = dt.files; } });
  btn.addEventListener("click", async () => {
    msg.textContent = "";
    const f = file.files[0];
    const problem = C.checkUpload(f, "xlsx");
    if (problem) { msg.textContent = problem; return; }
    btn.disabled = true;
    btn.textContent = "ANALIZANDO…";
    try {
      IMP.file = f;
      IMP.base64 = await readFileBase64(f);
      IMP.sheet = undefined;
      IMP.headerRow = undefined;
      await analyzeImport();
    } catch (err) {
      msg.textContent = errorText(err);
    } finally {
      btn.disabled = false;
      btn.textContent = "ANALIZAR ARCHIVO";
    }
  });

  v.replaceChildren(
    heading("CARGA MASIVA", "Importar vehículos con embargo"),
    steps(1),
    el("article", { class: "card" },
      el("p", { class: "muted" }, "Las filas válidas se crean en estado «Importado»: nunca se publican automáticamente, no acreditan la medida judicial por sí solas y no activan alertas. Las inválidas quedan pendientes para corregir."),
      el("div", { class: "btn-row" }, el("a", { class: "secondary small", href: "plantillas/skano_plantilla_embargos.xlsx", download: true }, "DESCARGAR PLANTILLA SKANO")),
      zone, el("div", { class: "btn-row" }, btn), msg),
    importHistory(),
  );
}

async function analyzeImport() {
  const r = await api("judicialValidateImport", {
    file_name: IMP.file.name, content_base64: IMP.base64, analyze: true,
    sheet_name: IMP.sheet, header_row: IMP.headerRow,
  });
  IMP.analysis = r;
  IMP.sheet = r.sheet_name;
  IMP.headerRow = r.header_row;
  // Propuesta inicial: lo reconocido se asigna; lo dudoso queda por confirmar.
  IMP.assign = Object.fromEntries(r.columns.map((c) => [c.index, c.field || ""]));
  IMP.confirmed = Object.fromEntries(r.columns.map((c) => [c.index, c.confidence !== "media"]));
  IMP.constants = {};
  renderImportMapping();
}

function renderImportMapping() {
  const v = $("view-import");
  const a = IMP.analysis;
  const msg = el("p", { class: "message", role: "alert" });
  const options = (current) => [el("option", { value: "" }, "Sin asignar (no importar)"),
    ...a.available_fields.map((f) => el("option", { value: f, selected: current === f }, `${fieldLabel(f)}${a.required_fields.includes(f) ? " *" : ""}`))];

  const sheetSel = a.sheets.length > 1 ? el("label", {}, "Hoja del libro", el("select", { "aria-label": "Hoja", onchange: async (e) => {
    IMP.sheet = e.target.value; IMP.headerRow = undefined;
    try { await analyzeImport(); } catch (err) { toast(errorText(err), true); }
  } }, ...a.sheets.map((s) => el("option", { value: s, selected: s === a.sheet_name }, s)))) : null;
  const headerSel = el("label", {}, "Fila de encabezados", el("select", { "aria-label": "Fila de encabezados", onchange: async (e) => {
    IMP.headerRow = Number(e.target.value);
    try { await analyzeImport(); } catch (err) { toast(errorText(err), true); }
  } }, ...a.header_candidates.map((c) => el("option", { value: c.row, selected: c.row === a.header_row }, `Fila ${c.row}: ${c.preview}`))));

  const body = el("tbody");
  const constBox = el("div");
  const preview = el("div", { class: "table-wrap" });
  const go = el("button", { class: "primary", type: "button" }, "VALIDAR CON ESTA CORRESPONDENCIA");

  function assignedFields() {
    const used = {};
    for (const c of a.columns) { const f = IMP.assign[c.index]; if (f) (used[f] ||= []).push(c.header); }
    return used;
  }

  function refresh() {
    const used = assignedFields();
    body.replaceChildren(...a.columns.map((c) => {
      const f = IMP.assign[c.index];
      const sel = el("select", { "aria-label": `Campo SKANO para ${c.header}`, onchange: (e) => { IMP.assign[c.index] = e.target.value; IMP.confirmed[c.index] = true; refresh(); } }, ...options(f));
      const pending = c.confidence === "media" && !IMP.confirmed[c.index];
      const state = !f ? "sin_asignar" : pending ? "media" : "alta";
      const dup = f && used[f].length > 1;
      return el("tr", { class: pending ? "needs-confirm" : "" },
        td("Columna del Excel", el("b", {}, c.header)),
        td("Ejemplo", a.sample[0]?.[c.index] || "—"),
        td("Campo SKANO", sel, dup ? el("small", { class: "bad-text" }, "Asignado a más de una columna") : null,
          c.alternatives.length && c.confidence !== "alta" ? el("small", {}, `Posibles: ${c.alternatives.map(fieldLabel).join(", ")}`) : null),
        td("Estado", el("span", { class: `pill ${state === "alta" ? "on" : state === "media" ? "pending" : "off"}` }, f && state === "alta" && c.confidence === "media" ? "Confirmada" : CONFIDENCE_TEXT[state]),
          pending ? el("button", { class: "link", type: "button", onclick: () => { IMP.confirmed[c.index] = true; refresh(); } }, "Confirmar") : null));
    }));

    // Campos obligatorios que faltan: el usuario puede declarar un valor fijo (no se inventa nada).
    const missing = a.required_fields.filter((f) => !used[f]);
    const missingNoConst = missing.filter((f) => !a.constant_fields.includes(f));
    for (const k of Object.keys(IMP.constants)) if (used[k]) delete IMP.constants[k];
    constBox.replaceChildren(missing.length ? el("article", { class: "card" },
      el("h2", {}, "Campos obligatorios que tu archivo no trae"),
      missingNoConst.length ? el("p", { class: "message" }, `Asigna una columna para: ${missingNoConst.map(fieldLabel).join(", ")}. Estos datos deben venir en el archivo.`) : null,
      ...missing.filter((f) => a.constant_fields.includes(f)).map((f) => el("label", {}, `${fieldLabel(f)} — valor para todas las filas *`,
        el("input", { value: IMP.constants[f] || "", maxlength: 200, placeholder: f === "court" ? "Ej.: 1° Juzgado Civil de Santiago" : f === "measure_type" ? "Ej.: Embargo" : "",
          "aria-label": `Valor fijo para ${fieldLabel(f)}`, oninput: (e) => { IMP.constants[f] = e.target.value; refreshPreview(); refreshGo(); } }))),
      el("p", { class: "form-note" }, "Este valor lo declaras tú y queda registrado en la importación como «valor fijo». Úsalo solo si es el mismo para todas las filas del archivo.")) : null);
    refreshPreview();
    refreshGo();
  }

  function mappedFields() {
    return a.columns.filter((c) => IMP.assign[c.index]).map((c) => ({ field: IMP.assign[c.index], index: c.index }));
  }

  function refreshPreview() {
    const cols = mappedFields();
    const consts = Object.entries(IMP.constants).filter(([, v]) => String(v).trim());
    preview.replaceChildren(el("table", {},
      el("thead", {}, el("tr", {}, ...cols.map((c) => el("th", {}, fieldLabel(c.field))), ...consts.map(([f]) => el("th", {}, `${fieldLabel(f)} (fijo)`)))),
      el("tbody", {}, ...(a.sample.length ? a.sample.map((row) => el("tr", {}, ...cols.map((c) => el("td", {}, row[c.index] || "—")), ...consts.map(([, val]) => el("td", {}, val))))
        : [el("tr", {}, el("td", {}, "La hoja no tiene filas de datos."))]))));
  }

  function refreshGo() {
    const used = assignedFields();
    const problems = [];
    if (Object.values(used).some((h) => h.length > 1)) problems.push("Hay un campo asignado a más de una columna.");
    if (a.columns.some((c) => c.confidence === "media" && !IMP.confirmed[c.index])) problems.push("Confirma o cambia las columnas marcadas «Confirmar».");
    const missing = a.required_fields.filter((f) => !used[f] && !String(IMP.constants[f] || "").trim());
    if (missing.length) problems.push(`Faltan campos obligatorios: ${missing.map(fieldLabel).join(", ")}.`);
    go.disabled = problems.length > 0 || a.data_rows === 0;
    msg.textContent = problems.join(" ");
  }

  go.addEventListener("click", async () => {
    go.disabled = true;
    go.textContent = "VALIDANDO…";
    try {
      const mapping = Object.fromEntries(a.columns.map((c) => [c.header, IMP.assign[c.index] || ""]));
      const constants = Object.fromEntries(Object.entries(IMP.constants).filter(([, val]) => String(val).trim()));
      const r = await api("judicialValidateImport", {
        file_name: IMP.file.name, content_base64: IMP.base64, sheet_name: IMP.sheet, header_row: IMP.headerRow, mapping,
        constants: Object.keys(constants).length ? constants : undefined,
      });
      if (r.blocked) { msg.textContent = `Faltan columnas obligatorias: ${(r.columns.missing_required || []).map(fieldLabel).join(", ")}.`; return; }
      IMP.job = r;
      if (r.reused) toast("Este archivo ya había sido validado con la misma correspondencia: se muestra el resultado existente.");
      await renderImportReview();
    } catch (err) {
      msg.textContent = errorText(err);
    } finally {
      go.textContent = "VALIDAR CON ESTA CORRESPONDENCIA";
      if (document.body.contains(go)) refreshGo();
    }
  });

  v.replaceChildren(
    heading("CARGA MASIVA", IMP.file.name, el("button", { class: "link", type: "button", onclick: () => renderImportStart() }, "Elegir otro archivo")),
    steps(2),
    el("article", { class: "card" },
      el("h2", {}, "Correspondencia de columnas"),
      el("p", { class: "muted" }, `${C.formatNumber(a.data_rows)} fila(s) con datos. Revisa cómo se transformará tu planilla al formato SKANO. Lo reconocido se asignó solo; lo dudoso debes confirmarlo y lo que no reconocimos queda «Sin asignar».`),
      el("div", { class: "form-grid" }, sheetSel, headerSel),
      el("div", { class: "table-wrap" }, el("table", { class: "mapping-table" },
        el("thead", {}, el("tr", {}, ...["Columna del Excel", "Ejemplo", "Campo SKANO", "Estado"].map((h) => el("th", {}, h)))), body))),
    constBox,
    el("article", { class: "card" }, el("h2", {}, "Vista previa en formato SKANO (primeras filas)"), preview),
    el("div", { class: "btn-row" }, go), msg,
  );
  refresh();
}

function importHistory() {
  const box = el("article", { class: "card" }, el("h2", {}, "Importaciones anteriores"), el("p", { class: "muted" }, "Cargando…"));
  api("judicialListImports").then((r) => {
    box.replaceChildren(el("h2", {}, "Importaciones anteriores"), el("ul", { class: "timeline" }, ...(r.items.length ? r.items.map((j) => el("li", {},
      el("b", {}, j.file_name), el("span", {}, `${C.formatDateTime(j.created_at_ms)} · ${j.status === "COMMITTED" ? "Confirmada" : C.IMPORT_STATUS_LABEL[j.status] || j.status} · ${j.summary.committed || 0} importadas · ${j.summary.invalid || 0} inválidas pendientes`),
      j.summary.invalid > 0 || j.status === "VALIDATED" ? el("button", { class: "link", type: "button", onclick: async () => { IMP.job = { job_id: j.job_id, file_name: j.file_name, summary: j.summary, status: j.status }; await renderImportReview(); } }, "Continuar") : null))
      : [el("li", {}, el("span", {}, "Sin importaciones."))])));
  }).catch(() => box.remove());
  return box;
}

async function renderImportReview() {
  const v = $("view-import");
  const job = IMP.job;
  IMP.rows = [];
  IMP.after = null;
  const chipsBox = el("div", { class: "chips" });
  const body = el("tbody");
  const more = el("button", { class: "secondary", type: "button", hidden: true, onclick: () => loadRows(false) }, "CARGAR MÁS");
  const commitBtn = el("button", { class: "primary", type: "button" });
  const reportBtn = el("button", { class: "secondary", type: "button", onclick: async () => {
    try { const r = await api("judicialImportErrorReport", { job_id: job.job_id }); download(r.file_name, r.csv); } catch (err) { toast(errorText(err), true); }
  } }, "DESCARGAR REPORTE DE ERRORES (CSV)");

  function renderChips() {
    const s = job.summary;
    const chip = (key, label, n, tone) => {
      const b = el("button", { class: `chip ${tone} ${IMP.filter === key ? "selected" : ""}`, type: "button", onclick: () => { IMP.filter = key; renderChips(); loadRows(true); } }, el("strong", {}, C.formatNumber(n)), el("span", {}, label));
      return b;
    };
    chipsBox.replaceChildren(
      chip("INVALID", "INVÁLIDAS", s.invalid, "bad"),
      chip("WARNING", "CON ADVERTENCIAS", s.warning, "warn"),
      chip("VALID", "VÁLIDAS", s.valid, "ok"),
      chip("DUPLICATE_EXISTING", "YA EXISTENTES", s.duplicate_existing, ""),
      chip("COMMITTED", "IMPORTADAS", s.committed || 0, "ok"),
    );
    const n = (s.valid || 0) + (s.warning || 0);
    commitBtn.textContent = n ? `IMPORTAR ${C.formatNumber(n)} FILA(S) VÁLIDA(S)` : "SIN FILAS PARA IMPORTAR";
    commitBtn.disabled = n === 0 || !C.can(S.perms, "imports.run");
  }

  function renderRows() {
    body.replaceChildren(...(IMP.rows.length ? IMP.rows.map((r) => el("tr", {},
      td("Fila", String(r.row)),
      td("Patente", el("span", { class: "plate" }, r.values?.ppu || "—")),
      td("Medida / causa", r.values?.measure_type || "—", el("small", {}, [r.values?.case_role, r.values?.court].filter(Boolean).join(" · "))),
      td("Problemas", r.errors.length ? el("ul", { class: "issues" }, ...r.errors.map((e) => el("li", {}, C.issueText(e)))) : null,
        r.warnings.length ? el("ul", { class: "issues warn" }, ...r.warnings.map((e) => el("li", {}, C.issueText(e)))) : null,
        !r.errors.length && !r.warnings.length ? "—" : null),
      td("", ["INVALID", "WARNING", "DUPLICATE_EXISTING"].includes(r.status) ? el("button", { class: "secondary small", type: "button", onclick: () => fixRow(r) }, "CORREGIR")
        : r.vehicle_id ? el("button", { class: "link", type: "button", onclick: () => navigate("vehicle", r.vehicle_id) }, "Ver") : null)))
      : [emptyRow(5, "No hay filas en esta categoría.")]));
    more.hidden = !IMP.after;
  }

  let rowsSeq = 0;
  async function loadRows(reset) {
    const my = ++rowsSeq;
    if (reset) { IMP.rows = []; IMP.after = null; body.replaceChildren(emptyRow(5, "Cargando…")); }
    try {
      const r = await api("judicialGetImportRows", { job_id: job.job_id, status: IMP.filter, after_row: IMP.after || undefined, limit: 100 });
      if (my !== rowsSeq) return;
      job.summary = r.job.summary;
      IMP.rows.push(...r.items);
      IMP.after = r.next_after_row;
      renderChips();
      renderRows();
    } catch (err) {
      if (my !== rowsSeq) return;
      body.replaceChildren(emptyRow(5, errorText(err)));
    }
  }

  function fixRow(r) {
    const fields = C.ALL_FIELDS.filter((f) => f.name !== "measure_other_description" && f.type !== "textarea" && (r.values?.[f.name] !== undefined || f.required))
      .map((f) => ({ ...f, type: f.type === "date" || f.type === "select" ? "text" : f.type, value: r.values?.[f.name] ?? "" }));
    openAction({
      eyebrow: `FILA ${r.row}`, title: "Corregir fila", reason: false, submit: "GUARDAR Y VALIDAR",
      text: [...r.errors, ...r.warnings].map(C.issueText).join(" · ") || "Edita los valores de la fila.",
      fields: fields.map((f) => ({ ...f, options: undefined })),
      onSubmit: async (vals) => {
        const values = {};
        for (const f of fields) if (vals[f.name] !== undefined && String(vals[f.name]) !== String(r.values?.[f.name] ?? "")) values[f.name] = vals[f.name];
        const res = await api("judicialFixImportRow", { job_id: job.job_id, row: r.row, values });
        job.summary = res.summary;
        toast(res.row.status === "INVALID" ? `La fila ${r.row} aún tiene errores.` : `Fila ${r.row}: ${C.IMPORT_STATUS_LABEL[res.row.status]}.`, res.row.status === "INVALID");
        await loadRows(true);
      },
    });
  }

  commitBtn.addEventListener("click", () => openAction({
    eyebrow: "CONFIRMAR IMPORTACIÓN", title: commitBtn.textContent.toLowerCase().replace(/^./, (c) => c.toUpperCase()), reason: false, submit: "IMPORTAR",
    text: "Se crearán en estado «Importado». Luego deben enviarse a revisión, aprobarse y publicarse. Las filas inválidas quedarán pendientes.",
    onSubmit: async () => {
      const r = await api("judicialCommitImport", { job_id: job.job_id });
      renderImportDone(r);
    },
  }));

  v.replaceChildren(
    heading("CARGA MASIVA", job.file_name, el("button", { class: "link", type: "button", onclick: () => renderImportStart() }, "Cargar otro archivo")),
    steps(3), chipsBox,
    el("div", { class: "card flush" }, el("div", { class: "table-wrap" }, el("table", {},
      el("thead", {}, el("tr", {}, ...["Fila", "Patente", "Medida / causa", "Problemas", ""].map((h) => el("th", {}, h)))), body)),
    el("div", { class: "table-footer" }, el("span", {}, "Corrige las filas o descarga el reporte, corrige el Excel y vuelve a cargarlo."), more)),
    el("div", { class: "btn-row" }, reportBtn, commitBtn),
  );
  IMP.filter = (job.summary.invalid || 0) > 0 ? "INVALID" : (job.summary.warning || 0) > 0 ? "WARNING" : "VALID";
  renderChips();
  await loadRows(true);
}

function renderImportDone(r) {
  const v = $("view-import");
  v.replaceChildren(
    heading("CARGA MASIVA", "Importación confirmada"),
    steps(4),
    el("div", { class: "chips" },
      el("div", { class: "chip ok" }, el("strong", {}, C.formatNumber(r.created)), el("span", {}, "CREADOS (IMPORTADO)")),
      el("div", { class: "chip" }, el("strong", {}, C.formatNumber(r.skipped_existing)), el("span", {}, "YA EXISTÍAN")),
      el("div", { class: `chip ${r.summary.invalid ? "bad" : ""}` }, el("strong", {}, C.formatNumber(r.summary.invalid)), el("span", {}, "INVÁLIDAS PENDIENTES"))),
    el("div", { class: "btn-row" },
      el("button", { class: "primary", type: "button", onclick: () => navigate("vehicles", "IMPORTADO") }, "VER IMPORTADOS Y ENVIAR A REVISIÓN"),
      r.summary.invalid ? el("button", { class: "secondary", type: "button", onclick: () => renderImportReview() }, "CORREGIR PENDIENTES") : null,
      el("button", { class: "link", type: "button", onclick: () => renderImportStart() }, "Importar otro archivo")),
  );
}

// ------------------------------------------------------------ alertas
LOADERS.alerts = async () => {
  const v = $("view-alerts");
  v.replaceChildren(el("p", { class: "muted" }, "Cargando…"));
  try {
    const r = await api("companyListAlerts");
    const legend = el("div", { class: "state-legend" }, ...r.statuses.map((s) => pill("off", s.replace(/_/g, " "))));
    v.replaceChildren(
      heading("ALERTAS PRIVADAS", "Alertas y detecciones"),
      r.enabled ? el("article", { class: "card" }, el("p", {}, "Sin alertas.")) : el("div", { class: "disabled-card" },
        el("p", { class: "eyebrow" }, "CENTRO DESACTIVADO"),
        el("h2", {}, "Pendiente de autorización legal"),
        el("p", { class: "muted" }, r.message),
        el("p", { class: "muted" }, "Cuando se habilite, cada alerta mostrará solo la última ubicación registrada con su fecha y hora, sin indicar la ubicación actual. Una detección no autoriza intervenir, perseguir ni retener vehículos."),
        el("p", { class: "section-title" }, "ESTADOS PREVISTOS"), legend),
    );
    // Piloto de detecciones sintéticas: solo existe en entornos de prueba.
    if (r.pilot && r.pilot.synthetic_enabled) v.append(renderPilotDetections(r.pilot, r.statuses));
    else if (S.openDetection) { S.openDetection = null; toast("La detección del enlace no está disponible para esta empresa.", true); }
  } catch (err) {
    v.replaceChildren(el("p", { class: "message" }, errorText(err)));
  }
};

const DET_STATUS = { NUEVA: "Nueva", PENDIENTE_REVISION: "Pendiente de revisión", CONFIRMADA: "Confirmada", FALSO_POSITIVO: "Falso positivo", EN_GESTION: "En gestión", CERRADA: "Cerrada" };
const DET_NEXT = { NUEVA: ["PENDIENTE_REVISION", "CONFIRMADA", "FALSO_POSITIVO", "CERRADA"], PENDIENTE_REVISION: ["CONFIRMADA", "FALSO_POSITIVO", "CERRADA"], CONFIRMADA: ["EN_GESTION", "CERRADA"], EN_GESTION: ["CERRADA"], FALSO_POSITIVO: [], CERRADA: [] };
const MAIL_LABEL = { EN_COLA: "Pendiente", PENDIENTE: "Pendiente", ENVIANDO: "Enviando", ENVIADO: "Enviado", FALLIDO: "Fallido", INCIERTO: "Fallido (incierto)", REINTENTO: "Reintento", SIMULADO: "Simulado", OMITIDO_DUPLICADO: "Omitido (duplicado)", SIN_DESTINATARIOS: "Sin destinatarios", NO_ENVIADO: "No enviado", ERROR: "Error" };
const LOC_REASON = { no_informada: "el evento no trae coordenadas", precision_no_informada: "el dispositivo no informó la precisión", precision_insuficiente: "precisión insuficiente", hora_de_posicion_no_informada: "sin hora de la posición", posicion_no_corresponde_a_la_lectura: "la posición no corresponde al momento de la lectura", camara_sin_ubicacion_verificada: "cámara sin ubicación verificada", no_autorizada: "no autorizada para este escenario" };
const PHOTO_REASON = { no_recibida: "la lectura no trae fotografía", no_autorizada: "no autorizada para este escenario", integridad_no_verificada: "no se pudo verificar su integridad", no_corresponde_al_evento: "no corresponde al momento de la lectura", eliminada_por_retencion: "eliminada por el plazo de conservación", formato_no_admitido: "formato no admitido", jpeg_corrupto: "archivo dañado", resolucion_insuficiente: "resolución insuficiente", imagen_sintetica_sin_marca_de_prueba: "imagen de prueba sin rótulo" };
const detTone = (s) => (s === "NUEVA" ? "pending" : s === "CONFIRMADA" || s === "EN_GESTION" ? "on" : s === "FALSO_POSITIVO" ? "bad" : "off");
const dayStart = (v) => (v ? new Date(`${v}T00:00:00`).getTime() : undefined);
const dayEnd = (v) => (v ? new Date(`${v}T23:59:59.999`).getTime() : undefined);

function renderPilotDetections(pilot, statuses) {
  const box = el("section", { class: "pilot-detections", id: "pilotDetections" });
  const plate = el("input", { type: "search", placeholder: "Patente", "aria-label": "Filtrar por patente", id: "detPlate" });
  const status = el("select", { "aria-label": "Filtrar por estado", id: "detStatus" }, el("option", { value: "" }, "Todos los estados"), ...statuses.map((s) => el("option", { value: s }, DET_STATUS[s] || s)));
  const from = el("input", { type: "date", "aria-label": "Desde", id: "detFrom" });
  const to = el("input", { type: "date", "aria-label": "Hasta", id: "detTo" });
  const body = el("tbody", {}, emptyRow(9, "Cargando…"));
  const detail = el("div", { id: "detDetail" });
  let seq = 0;
  async function load() {
    const my = ++seq;
    body.replaceChildren(emptyRow(9, "Cargando…"));
    try {
      const r = await api("companyListDetections", { plate: plate.value.trim() || undefined, status: status.value || undefined, from_ms: dayStart(from.value), to_ms: dayEnd(to.value) });
      if (my !== seq) return;
      body.replaceChildren(...(r.items.length ? r.items.map((d) => el("tr", { "data-detection": d.detection_id },
        td("Fecha y hora", C.formatDateTime(d.captured_at_ms)),
        td("Patente", el("span", { class: "plate" }, d.plate)),
        td("Vehículo", d.vehicle ? [d.vehicle.brand, d.vehicle.model].filter(Boolean).join(" ") || "—" : "—"),
        td("Estado", pill(detTone(d.status), DET_STATUS[d.status] || d.status)),
        td("Ubicación", d.location_available ? "Registrada" : "No disponible"),
        td("Repeticiones", String(d.duplicate_count || 0)),
        td("Fotografía", d.photo_available ? "Sí" : "No"),
        td("Correo", MAIL_LABEL[d.mail_summary?.status] || "—"),
        td("", el("button", { class: "link", type: "button", onclick: () => openDetection(d.detection_id) }, "VER DETALLE")))) : [emptyRow(9, "Sin detecciones de prueba para estos filtros.")]));
    } catch (err) {
      if (my === seq) body.replaceChildren(emptyRow(9, errorText(err)));
    }
  }
  async function openDetection(id, opts = {}) {
    detail.replaceChildren(el("p", { class: "muted" }, "Cargando detalle…"));
    try {
      const r = await api("companyGetDetection", { detection_id: id });
      const d = r.detection;
      const rows = [
        ["PATENTE", el("span", { class: "plate" }, d.plate)],
        ["FECHA Y HORA DE LECTURA", C.formatDateTime(d.captured_at_ms)],
        ["RECIBIDA", C.formatDateTime(d.received_at_ms)],
        ["FUENTE", `${d.source_id} (prueba)`],
        ["CONFIANZA OCR", d.ocr_confidence == null ? "No informada" : `${Math.round(d.ocr_confidence * 100)} %`],
        ["ÚLTIMA UBICACIÓN REGISTRADA", d.location_available ? `${d.location.latitude.toFixed(5)}, ${d.location.longitude.toFixed(5)}${d.location.accuracy_m != null ? ` · ±${Math.round(d.location.accuracy_m)} m` : ""}` : `Ubicación no disponible${LOC_REASON[d.location_status] ? ` (${LOC_REASON[d.location_status]})` : ""}`],
        ["ORIGEN DE LA UBICACIÓN", d.location_kind === "instalacion_verificada" ? "Instalación verificada de la cámara" : d.location_kind === "dispositivo_en_la_lectura" ? "Dispositivo, en el momento de la lectura" : "—"],
        ["FOTOGRAFÍA", d.photo_available ? (d.photo?.test_image ? "Disponible · IMAGEN DE PRUEBA" : "Disponible") : `No disponible${PHOTO_REASON[d.photo_status] ? ` (${PHOTO_REASON[d.photo_status]})` : ""}`],
        ["VEHÍCULO", d.vehicle ? `${[d.vehicle.brand, d.vehicle.model].filter(Boolean).join(" ")} · ${d.vehicle.case_role} · ${C.STATUS_LABEL[d.vehicle.status] || d.vehicle.status}` : "—"],
        ["ESTADO", DET_STATUS[d.status] || d.status],
      ];
      const photoBox = el("div", { class: "det-photo", id: "detPhoto" });
      if (d.photo_available) {
        photoBox.append(el("p", { class: "muted" }, "Cargando fotografía…"));
        api("companyGetDetectionPhoto", { detection_id: d.detection_id }).then((ph) => {
          photoBox.replaceChildren(
            el("img", { src: `data:${ph.mime_type};base64,${ph.content_base64}`, alt: `Fotografía de la lectura ${d.plate}`, id: "detPhotoImg" }),
            el("p", { class: "muted" }, `${ph.test_image ? "IMAGEN DE PRUEBA · " : ""}${d.photo.width}×${d.photo.height} px · SHA-256 ${ph.sha256.slice(0, 16)}…`));
        }).catch((err) => photoBox.replaceChildren(el("p", { class: "message" }, errorText(err))));
      }
      const mapBox = el("div", { class: "det-map", id: "detMap" });
      const showMap = () => mapBox.replaceChildren(el("iframe", { title: `Mapa de la última ubicación registrada de ${d.plate}`, src: `https://www.google.com/maps?q=${d.location.latitude},${d.location.longitude}&z=17&output=embed`, loading: "lazy", referrerpolicy: "no-referrer", id: "detMapFrame" }));
      const geo = d.location_available ? el("div", { class: "filters", id: "detGeo" },
        el("button", { class: "secondary", type: "button", id: "detShowMap", onclick: showMap }, "VER GEOLOCALIZACIÓN"),
        el("a", { class: "button-link", href: d.maps_url, target: "_blank", rel: "noopener noreferrer", id: "detOpenMaps" }, "ABRIR EN GOOGLE MAPS")) : null;
      const mailRows = (r.mail || []).map((m) => el("li", {}, el("b", {}, MAIL_LABEL[m.status] || m.status), el("span", {}, ` · ${m.to}${m.attempts ? ` · ${m.attempts} intento(s)` : ""}${m.sent_at_ms ? ` · ${C.formatDateTime(m.sent_at_ms)}` : ""}${m.last_error ? ` · ${m.last_error}` : ""}`)));
      const parts = [
        el("p", { class: "eyebrow" }, d.test_capture ? "DETECCIÓN DE PRUEBA · DISPOSITIVO AUTORIZADO" : "DETECCIÓN DE PRUEBA · EVENTO SINTÉTICO"),
        el("dl", { class: "facts" }, ...rows.map(([k, val]) => el("div", {}, el("dt", {}, k), el("dd", {}, val)))),
        photoBox, geo, mapBox,
        el("p", { class: "test-note" }, d.notice),
        el("p", { class: "section-title" }, "CORREOS DE ALERTA"),
        el("ul", { class: "history", id: "detMail" }, ...(mailRows.length ? mailRows : [el("li", {}, d.mail_summary ? `${MAIL_LABEL[d.mail_summary.status] || d.mail_summary.status}${d.mail_summary.reason ? ` · ${d.mail_summary.reason.replace(/_/g, " ")}` : ""}` : "Sin correos.")])),
      ];
      if (opts.map && d.location_available) showMap();
      const next = DET_NEXT[d.status] || [];
      if (C.can(S.perms, "alerts.manage") && next.length) {
        const sel = el("select", { "aria-label": "Nuevo estado", id: "detNext" }, ...next.map((s) => el("option", { value: s }, DET_STATUS[s])));
        const reason = el("input", { type: "text", placeholder: "Motivo (mínimo 5 caracteres)", "aria-label": "Motivo", id: "detReason" });
        const msg = el("p", { class: "message", role: "alert" });
        const btn = el("button", { class: "primary", type: "button", id: "detSave" }, "CAMBIAR ESTADO");
        btn.onclick = async () => {
          btn.disabled = true; msg.textContent = "";
          try {
            await api("companyTransitionDetection", { detection_id: d.detection_id, to: sel.value, expected_status: d.status, reason: reason.value.trim() });
            await load(); await openDetection(d.detection_id);
          } catch (err) { msg.textContent = errorText(err); } finally { btn.disabled = false; }
        };
        parts.push(el("div", { class: "filters" }, sel, reason, btn), msg);
      }
      parts.push(el("p", { class: "section-title" }, "HISTORIAL"), el("ul", { class: "history" }, ...(r.history.length ? r.history.map((h) => el("li", {},
        el("b", {}, C.auditLabel(h.action)), el("span", {}, ` · ${C.formatDateTime(h.at_ms)}${h.to ? ` · ${DET_STATUS[h.to] || h.to}` : ""}${h.reason ? ` · ${h.reason}` : ""}`))) : [el("li", {}, "Sin cambios registrados.")])));
      detail.replaceChildren(el("article", { class: "card" }, ...parts));
      detail.scrollIntoView({ block: "start" });
    } catch (err) {
      detail.replaceChildren(el("p", { class: "message" }, errorText(err)));
    }
  }
  const go = el("button", { class: "secondary", type: "button", id: "detFilter", onclick: () => load() }, "FILTRAR");
  if (S.openDetection) { const o = S.openDetection; S.openDetection = null; openDetection(o.id, { map: o.map }); }
  box.append(
    el("div", { class: "test-note" }, `PILOTO DE PRUEBA · Entorno ${pilot.environment === "emulator" ? "emulador" : pilot.environment}${pilot.project_id ? ` · Proyecto ${pilot.project_id}` : ""}. Estas detecciones provienen de lecturas de PRUEBA (sintéticas o de un teléfono de pruebas autorizado): no son alertas judiciales reales.`),
    el("p", { class: "section-title" }, "HISTORIAL PRIVADO DE DETECCIONES"),
    el("div", { class: "filters" }, plate, status, from, to, go),
    el("div", { class: "card flush" }, el("div", { class: "table-wrap" }, el("table", { id: "detTable" },
      el("thead", {}, el("tr", {}, ...["Fecha y hora", "Patente", "Vehículo", "Estado", "Ubicación", "Repeticiones", "Fotografía", "Correo", ""].map((h) => el("th", {}, h)))), body))),
    detail,
  );
  load();
  return box;
}

// ------------------------------------------------------------ usuarios
LOADERS.users = async () => {
  const v = $("view-users");
  v.replaceChildren(el("p", { class: "muted" }, "Cargando…"));
  const manage = C.can(S.perms, "members.manage");
  try {
    const [members, invites] = await Promise.all([api("companyListMembers"), manage ? api("companyListInvitations") : null]);
    const me = auth.currentUser?.uid;
    const rows = members.items.map((m) => el("tr", {},
      td("Usuario", m.email, m.uid === me ? el("small", {}, "Tú") : null),
      td("Rol", C.ROLE_LABEL[m.role] || m.role),
      td("Estado", pill(m.status === "ACTIVE" ? "on" : "off", m.status === "ACTIVE" ? "Activo" : "Deshabilitado")),
      td("", manage && m.uid !== me ? el("div", { class: "btn-row" },
        el("button", { class: "secondary small", type: "button", onclick: () => openAction({
          eyebrow: "ROL", title: `Cambiar rol de ${m.email}`, submit: "CAMBIAR ROL", text: "El usuario deberá volver a iniciar sesión.",
          fields: [{ name: "role", label: "Nuevo rol", type: "select", options: C.ASSIGNABLE_ROLES }],
          onSubmit: async (val) => { await api("companyChangeMemberRole", { uid: m.uid, role: val.role, reason: val.reason }); toast("Rol actualizado."); await LOADERS.users(); },
        }) }, "ROL"),
        el("button", { class: m.status === "ACTIVE" ? "danger small" : "secondary small", type: "button", onclick: () => openAction({
          eyebrow: "ACCESO", title: `${m.status === "ACTIVE" ? "Deshabilitar" : "Reactivar"} a ${m.email}`, danger: m.status === "ACTIVE",
          submit: m.status === "ACTIVE" ? "DESHABILITAR" : "REACTIVAR", text: m.status === "ACTIVE" ? "Se cerrarán sus sesiones en esta empresa." : "",
          onSubmit: async (val) => { await api("companySetMemberStatus", { uid: m.uid, status: m.status === "ACTIVE" ? "DISABLED" : "ACTIVE", reason: val.reason }); toast("Usuario actualizado."); await LOADERS.users(); },
        }) }, m.status === "ACTIVE" ? "DESHABILITAR" : "REACTIVAR")) : null)));

    const inviteCard = manage ? (() => {
      const email = el("input", { type: "email", placeholder: "correo@empresa.cl", "aria-label": "Correo del invitado" });
      const role = el("select", { "aria-label": "Rol" }, ...C.ASSIGNABLE_ROLES.map(([r, l]) => el("option", { value: r }, l)));
      const out = el("div");
      const btn = el("button", { class: "primary small", type: "button", onclick: async () => {
        btn.disabled = true;
        out.replaceChildren();
        try {
          const r = await api("companyInviteMember", { email: email.value, role: role.value });
          email.value = "";
          const inviteUrl = r.invite_url ? C.localizeInviteUrl(r.invite_url, location.origin, FBX.env.hosts) : "";
          out.replaceChildren(el("div", { class: "invite-box" }, `Invitación creada para ${r.email} (${C.ROLE_LABEL[r.role]}), vence ${C.formatDate(r.expires_at_ms)}.`,
            r.delivery === "email" ? el("div", {}, `Enviamos el enlace por correo a ${r.email}.`) : null,
            inviteUrl ? el("div", {}, "Comparte el enlace solo con la persona invitada — ", el("button", { class: "link", type: "button", onclick: async () => { await navigator.clipboard.writeText(inviteUrl); toast("Enlace copiado."); } }, "copiar enlace de invitación")) : null));
          await refreshInvites();
        } catch (err) {
          out.replaceChildren(el("p", { class: "message" }, errorText(err)));
        } finally { btn.disabled = false; }
      } }, "INVITAR");
      return el("article", { class: "card" }, el("h2", {}, "Invitar usuario"),
        el("div", { class: "upload-row" }, el("label", {}, "Correo", email), el("label", {}, "Rol", role), btn), out);
    })() : null;

    const invitesBox = el("ul", { class: "timeline" });
    async function refreshInvites() {
      const r = manage ? await api("companyListInvitations") : { items: [] };
      invitesBox.replaceChildren(...(r.items.length ? r.items.map((i) => el("li", {},
        el("b", {}, `${i.email} · ${C.ROLE_LABEL[i.role]}`),
        el("span", {}, i.expired ? "Vencida" : `Vence ${C.formatDate(i.expires_at_ms)}`), " ",
        el("button", { class: "link", type: "button", onclick: async () => { try { await api("companyRevokeInvitation", { invitation_id: i.invitation_id }); toast("Invitación revocada."); await refreshInvites(); } catch (err) { toast(errorText(err), true); } } }, "Revocar")))
        : [el("li", {}, el("span", {}, "Sin invitaciones pendientes."))]));
    }
    if (invites) await refreshInvites();

    v.replaceChildren(
      heading("EQUIPO", "Usuarios y permisos"),
      el("div", { class: "card flush" }, el("div", { class: "table-wrap" }, el("table", {},
        el("thead", {}, el("tr", {}, ...["Usuario", "Rol", "Estado", ""].map((h) => el("th", {}, h)))), el("tbody", {}, ...rows)))),
      manage ? el("div", { class: "grid-2" }, inviteCard, el("article", { class: "card" }, el("h2", {}, "Invitaciones pendientes"), invitesBox)) : null,
    );
  } catch (err) {
    v.replaceChildren(el("p", { class: "message" }, errorText(err)));
  }
};

// ------------------------------------------------------------ contrato
LOADERS.contract = async () => {
  const v = $("view-contract");
  v.replaceChildren(el("p", { class: "muted" }, "Cargando…"));
  try {
    const ov = await api("companyGetOverview");
    const k = ov.contract;
    v.replaceChildren(
      heading("CONTRATO", "Contrato y cupos"),
      !k ? el("article", { class: "card" }, el("p", { class: "muted" }, "La empresa no tiene contrato registrado. Contacta a SKANO.")) :
        el("div", { class: "grid-2" },
          el("article", { class: "card" }, el("div", { class: "card-head" }, el("h2", {}, "Vigencia"), pill(k.state === "ACTIVE" ? "on" : "bad", C.CONTRACT_STATE_LABEL[k.state])),
            el("dl", { class: "facts" },
              el("div", {}, el("dt", {}, "INICIO"), el("dd", {}, C.formatDate(k.starts_at_ms))),
              el("div", {}, el("dt", {}, "TÉRMINO"), el("dd", {}, C.formatDate(k.ends_at_ms))),
              el("div", {}, el("dt", {}, "DÍAS RESTANTES"), el("dd", {}, k.state === "ACTIVE" ? C.formatNumber(k.days_remaining) : "—")),
              el("div", {}, el("dt", {}, "ALERTAS POR DETECCIÓN"), el("dd", {}, k.detection_alerts_enabled ? "Activas" : "Desactivadas · base legal pendiente")))),
          el("article", { class: "card" }, el("h2", {}, "Cupos por módulo"), ...["judicial", "theft"].map((m) => el("div", { class: "quota" },
            el("header", {}, el("b", {}, m === "judicial" ? "Embargos" : "Encargos (registros empresariales)"), el("span", { class: "mini" }, `${C.formatNumber(k.modules[m].used)} / ${C.formatNumber(k.modules[m].quota)}`)),
            bar(k.modules[m].used, k.modules[m].quota),
            el("small", {}, !k.modules[m].enabled ? "Módulo no contratado o suspendido" : k.modules[m].over_quota ? "Uso sobre el cupo: nuevas aprobaciones bloqueadas" : `${C.formatNumber(k.modules[m].available)} disponibles`))),
            el("p", { class: "form-note" }, "Consumen cupo los registros aprobados, publicados y suspendidos. Para ampliar el cupo o renovar, contacta a SKANO."))),
      k ? contractDocCard() : null,
    );
  } catch (err) {
    v.replaceChildren(el("p", { class: "message" }, errorText(err)));
  }
};

// ------------------------------------------------------------ documento del contrato
function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}
async function sha256Hex(bytes) {
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function downloadContractFile(fileId) {
  const r = await api("companyDownloadContractFile", { file_id: fileId });
  const bytes = b64ToBytes(r.content_base64);
  if ((await sha256Hex(bytes)) !== r.sha256) throw new Error("La huella SHA-256 del archivo no coincide. No se guardó el archivo.");
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = el("a", { href: url, download: r.file_name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  toast(`Descargado ${r.file_name} · SHA-256 verificado.`);
}

const MAX_SIGNED_PDF = 6 * 1024 * 1024;

function contractDocCard() {
  const card = el("article", { class: "card" }, el("p", { class: "muted" }, "Cargando documento del contrato…"));
  api("companyGetContract").then((d) => card.replaceWith(renderContractDoc(d))).catch((err) => card.replaceChildren(el("p", { class: "message" }, errorText(err))));
  return card;
}

function renderContractDoc(d) {
  const k = d.contract;
  const ds = k.document_status;
  const head = el("div", { class: "card-head" }, el("h2", {}, `Documento del contrato ${k.code || ""}`),
    el("span", { class: "btn-row" }, k.test_only ? el("span", { class: "pill test" }, "DE PRUEBA") : null, el("span", { class: `pill ${C.docPillClass(ds)}` }, C.DOC_STATUS_LABEL[ds] || ds)));
  const testNote = k.test_only ? el("p", { class: "test-note" }, "DOCUMENTO DE PRUEBA — SIN VALIDEZ CONTRACTUAL. No activa servicios comerciales reales, no genera cobros ni habilita alertas judiciales.") : null;
  if (ds === "BORRADOR" && !k.document_version) {
    return el("article", { class: "card" }, head, testNote, el("p", { class: "muted" }, "SKANO está preparando el contrato. Cuando esté emitido podrás descargarlo aquí para firmarlo."));
  }
  const canDownload = C.can(S.perms, "contract.sign");
  const generated = d.files.filter((f) => f.kind === "GENERADO");
  const signed = d.files.filter((f) => f.kind === "FIRMADO");
  const current = generated.find((f) => f.status === "ACTIVE");
  const approved = signed.find((f) => f.status === "APPROVED");
  const t = k.terms || {};
  const r = t.representative || {};
  const p = t.price || {};
  const dlBtn = (f, label, cls = "secondary") => el("button", { class: `${cls} small`, type: "button", onclick: async (ev) => {
    const b = ev.currentTarget;
    b.disabled = true;
    try { await downloadContractFile(f.file_id); } catch (err) { toast(errorText(err), true); } finally { b.disabled = false; }
  } }, label);

  const steps = [];
  if (ds === "PENDIENTE_FIRMA") steps.push("1. Descarga el contrato emitido. 2. Revísalo, fírmalo el representante legal y guárdalo como PDF. 3. Cárgalo aquí. SKANO lo revisará antes de habilitar el servicio.");
  if (ds === "PENDIENTE_REVISION") steps.push("Recibimos el contrato firmado. SKANO lo está revisando; el servicio se habilita solo cuando SKANO lo aprueba.");
  if (ds === "VIGENTE") steps.push("Contrato aprobado por SKANO y vigente.");

  let upload = null;
  if (d.can_sign) {
    const input = el("input", { type: "file", accept: "application/pdf,.pdf", "aria-label": "PDF firmado" });
    const msg = el("p", { class: "message", role: "alert" });
    const btn = el("button", { class: "primary small", type: "button", onclick: async () => {
      msg.textContent = "";
      const file = input.files?.[0];
      if (!file) { msg.textContent = "Selecciona el PDF firmado."; return; }
      if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") { msg.textContent = "Solo se acepta un archivo PDF."; return; }
      if (file.size > MAX_SIGNED_PDF) { msg.textContent = "El archivo supera 6 MB."; return; }
      btn.disabled = true;
      try {
        const buf = await file.arrayBuffer();
        const r2 = await api("companyUploadSignedContract", { contract_id: k.contract_id, file_name: file.name, content_base64: C.arrayBufferToBase64(buf) });
        toast(`Contrato firmado cargado · SHA-256 ${C.shortHash(r2.sha256)}. Queda pendiente de revisión SKANO.`);
        LOADERS.contract();
        api("companyGetOverview").then((ov) => { S.company = ov; contractBanner(ov.contract); }).catch(() => {});
      } catch (err) {
        msg.textContent = errorText(err);
      } finally {
        btn.disabled = false;
      }
    } }, "SUBIR CONTRATO FIRMADO");
    upload = el("div", { class: "doc-box" }, el("h3", {}, "CARGAR CONTRATO FIRMADO"),
      el("p", { class: "muted" }, "PDF de hasta 6 MB. La carga no habilita el servicio: SKANO debe revisarlo y aprobarlo."),
      el("div", { class: "btn-row" }, input, btn), msg);
  }

  return el("article", { class: "card" }, head, testNote,
    ...steps.map((x) => el("p", { class: "form-note" }, x)),
    ds === "RECHAZADO" && k.review?.reason ? el("p", { class: "legal-note" }, `SKANO rechazó el contrato firmado: ${k.review.reason}. Corrige y vuelve a cargarlo.`) : null,
    el("dl", { class: "facts" },
      el("div", {}, el("dt", {}, "VERSIÓN"), el("dd", {}, k.document_version ? `v${k.document_version}` : "—")),
      el("div", {}, el("dt", {}, "REPRESENTANTE"), el("dd", {}, [r.name, r.rut ? C.formatRut(r.rut) : ""].filter(Boolean).join(" · ") || "—")),
      el("div", {}, el("dt", {}, "PLAN"), el("dd", {}, t.plan_name || "—")),
      el("div", {}, el("dt", {}, "CONDICIONES"), el("dd", {}, commercialLine(k.commercial_snapshot || t.commercial) || (p.amount == null ? "—" : `${C.formatMoney(p.amount, p.currency)} ${C.PERIOD_LABEL[p.period] || ""}${p.taxes ? ` · ${p.taxes}` : ""}`))),
      el("div", {}, el("dt", {}, "APROBADO"), el("dd", {}, C.formatDateTime(k.approved_at_ms)))),
    k.legal_reviewed || k.test_only ? null : el("p", { class: "legal-note" }, "Modelo de contrato en revisión jurídica por SKANO."),
    canDownload ? el("div", { class: "btn-row" },
      current ? dlBtn(current, "DESCARGAR CONTRATO", "primary") : null,
      approved ? dlBtn(approved, "DESCARGAR COPIA FIRMADA APROBADA") : null) : el("p", { class: "muted" }, "Solo el administrador de la empresa puede descargar y firmar el contrato."),
    upload,
    canDownload && d.files.length ? el("div", { class: "doc-box" }, el("h3", {}, "ARCHIVOS"), el("ul", { class: "file-list" }, ...d.files.slice().reverse().map((f) => el("li", {},
      el("span", {}, el("b", {}, `${C.FILE_KIND_LABEL[f.kind] || f.kind} · v${f.version}`),
        el("small", {}, `${f.file_name} · ${C.formatBytes(f.size)} · ${C.formatDateTime(f.created_at_ms)}`),
        el("small", { title: f.sha256 }, `SHA-256 ${C.shortHash(f.sha256)}`)),
      el("span", { class: "btn-row" }, el("span", { class: `pill ${f.status === "APPROVED" || f.status === "ACTIVE" ? "on" : f.status === "REJECTED" ? "bad" : "pending"}` }, C.FILE_STATUS_LABEL[f.status] || f.status),
        f.kind === "GENERADO" && f.status !== "ACTIVE" ? null : dlBtn(f, "DESCARGAR")))))) : null,
    el("div", { class: "doc-box" }, el("h3", {}, "HISTORIAL DEL CONTRATO"), el("ul", { class: "timeline" }, ...(d.events.length
      ? d.events.slice().sort((a, b) => b.at_ms - a.at_ms).map((e) => el("li", {}, el("b", {}, C.contractEventLabel(e.type)),
        el("span", {}, [C.formatDateTime(e.at_ms), C.ROLE_LABEL[e.actor_role] || e.actor_role, e.file ? `${C.FILE_KIND_LABEL[e.file.kind] || e.file.kind} v${e.file.version}` : "", e.reason].filter(Boolean).join(" · "))))
      : [el("li", {}, el("span", {}, "Sin eventos."))]))),
  );
}

// ------------------------------------------------------------ centro legal
/**
 * Estado legal de habilitación. Con contrato DE PRUEBA los documentos
 * oficiales no aplican; nunca se presenta como habilitación comercial.
 */
function legalState(r) {
  const h = r.habilitacion || (r.ready ? "COMPLETA" : "PENDIENTE");
  if (h === "PRUEBA") {
    return {
      pill: ["CONTRATO DE PRUEBA · DOCUMENTOS OFICIALES NO APLICAN", "pending"],
      lines: [
        r.habilitacion_text,
        r.missing.length ? `Falta para el contrato DE PRUEBA: ${r.missing.join(", ")}.` : null,
        r.missing_for_official?.length ? `Se exigirán en un contrato oficial: ${r.missing_for_official.join(", ")}.` : null,
      ].filter(Boolean),
    };
  }
  if (h === "COMPLETA") return { pill: ["Documentación completa", "on"], lines: [r.habilitacion_text || "La documentación exigida está completa."] };
  return { pill: [h === "SIN_CONTRATO" ? "Sin contrato" : "Habilitación legal pendiente", "pending"], lines: [r.missing.length ? `Falta: ${r.missing.join(", ")}.` : (r.habilitacion_text || "")].filter(Boolean) };
}

function legalSummaryCard() {
  const card = el("article", { class: "card" }, el("h2", {}, "Estado legal de habilitación"), el("p", { class: "muted" }, "Cargando…"));
  api("companyLegal", { action: "LIST" }).then((r) => {
    const ls = legalState(r);
    card.replaceChildren(el("div", { class: "card-head" }, el("h2", {}, "Estado legal de habilitación"),
      el("span", { class: `pill ${ls.pill[1]}` }, ls.pill[0])),
      ...ls.lines.map((x) => el("p", { class: "muted" }, x)),
      el("button", { class: "secondary small", type: "button", onclick: () => navigate("legal") }, "IR AL CENTRO LEGAL"));
  }).catch(() => card.remove());
  return card;
}

LOADERS.legal = async () => {
  const v = $("view-legal");
  v.replaceChildren(heading("CUMPLIMIENTO", "Centro Legal"), el("p", { class: "muted" }, "Cargando…"));
  let r;
  try { r = await api("companyLegal", { action: "LIST" }); } catch (err) { v.replaceChildren(heading("CUMPLIMIENTO", "Centro Legal"), el("p", { class: "message" }, errorText(err))); return; }
  const canSign = C.can(S.perms, "contract.sign");
  const fmt = (ms) => (ms ? C.formatDateTime(ms) : "—");
  const rows = r.items.map((d) => {
    const actions = [];
    const view = (label = "VER") => el("button", { class: "secondary small", type: "button", onclick: () => legalDetail(d) }, label);
    if (d.mode === "CONTRATO") actions.push(el("button", { class: "secondary small", type: "button", onclick: () => navigate("contract") }, "IR AL CONTRATO"));
    else {
      if (d.status !== "NO_EMITIDO" || d.mode === "CARGA") actions.push(view(d.mode === "CARGA" && !d.version ? "HISTORIAL" : "VER / HISTORIAL"));
      if (canSign && d.mode === "ACEPTACION" && d.status === "PENDIENTE_EMPRESA") actions.push(el("button", { class: "primary small", type: "button", onclick: () => acceptLegal(d) }, "LEER Y ACEPTAR"));
      if (canSign && d.mode === "FIRMA" && ["PENDIENTE_EMPRESA", "RECHAZADO", "CORRECCION_SOLICITADA"].includes(d.status)) actions.push(uploadLegalButton(d, "SUBIR FIRMADO (PDF)", ".pdf,application/pdf"));
      // Un documento APROBADO no se reemplaza: solo al vencer o si SKANO lo vuelve a pedir.
      if (canSign && d.mode === "CARGA" && ["PENDIENTE_EMPRESA", "RECHAZADO", "CORRECCION_SOLICITADA", "VENCIDO"].includes(d.status)) actions.push(uploadLegalButton(d, d.status === "VENCIDO" ? "SUBIR NUEVA VERSIÓN" : "SUBIR DOCUMENTO", ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"));
    }
    return el("article", { class: "card legal-item" },
      el("div", { class: "card-head" },
        el("div", {}, el("h2", {}, d.title), el("p", { class: "muted small" }, `${LG.LEGAL_MODE_LABEL[d.mode] || d.mode}${d.official_only ? " · Exigible solo en contrato oficial (no aplica a la prueba)" : d.required ? " · Obligatorio" : " · Opcional"}`)),
        el("span", { class: `pill ${LG.legalPillClass(d.status)}` }, LG.LEGAL_STATUS_LABEL[d.status] || d.status)),
      el("p", { class: "muted" }, d.description || ""),
      d.mode !== "CONTRATO" ? el("dl", { class: "facts compact" },
        el("div", {}, el("dt", {}, "VERSIÓN"), el("dd", {}, d.version ? `v${d.version}` : "—")),
        el("div", {}, el("dt", {}, "EMITIDO"), el("dd", {}, fmt(d.issued_at_ms))),
        el("div", {}, el("dt", {}, "ENVIADO"), el("dd", {}, fmt(d.submitted_at_ms))),
        el("div", {}, el("dt", {}, "VENCE"), el("dd", {}, fmt(d.expires_at_ms)))) : null,
      d.review?.reason && ["RECHAZADO", "CORRECCION_SOLICITADA"].includes(d.status) ? el("p", { class: "legal-note" }, `SKANO: ${d.review.reason}`) : null,
      d.acceptance ? el("p", { class: "muted small" }, `Aceptado por ${d.acceptance.email || d.acceptance.uid} el ${C.formatDateTime(d.acceptance.at_ms)} (versión ${d.acceptance.version}).`) : null,
      actions.length ? el("div", { class: "btn-row" }, ...actions) : null);
  });
  v.replaceChildren(
    heading("CUMPLIMIENTO", "Centro Legal"),
    pendingDocsCard(),
    el("article", { class: "card" },
      el("div", { class: "card-head" }, el("h2", {}, "Estado legal de habilitación"), el("span", { class: `pill ${legalState(r).pill[1]}` }, legalState(r).pill[0])),
      ...legalState(r).lines.map((x) => el("p", { class: "muted" }, x)),
      r.test_only ? el("p", { class: "test-note" }, "Empresa con contrato DE PRUEBA: los documentos emitidos llevan la marca «DOCUMENTO DE PRUEBA — SIN VALIDEZ CONTRACTUAL».") : null,
      el("p", { class: "legal-note" }, "Los textos son borradores pendientes de revisión por abogado chileno. Firma: descarga el PDF, fírmalo (firma manuscrita escaneada o firma electrónica) y súbelo; SKANO lo revisa."),
      canSign ? null : el("p", { class: "muted small" }, "Solo el administrador de la empresa puede aceptar, firmar o subir documentos.")),
    ...rows,
  );
};

/**
 * Qué le falta entregar a la empresa (firmar, aceptar, subir o corregir) y
 * qué está en revisión por SKANO. Solo lectura: la empresa nunca aprueba ni
 * cambia el estado oficial.
 */
function pendingDocsCard() {
  const card = el("article", { class: "card" }, el("h2", {}, "Documentos que te faltan entregar"), el("p", { class: "muted" }, "Cargando…"));
  api("companyDocumentControl", {}).then((r) => {
    const fmt = (ms) => (ms ? C.formatDateTime(ms) : "—");
    const byType = Object.fromEntries(r.items.map((i) => [i.type, i]));
    const opt = r.pendientes_opcionales || [];
    const kids = [
      el("div", { class: "card-head" }, el("h2", {}, "Documentos que te faltan entregar"),
        el("span", { class: `pill ${r.pendientes_empresa.length ? "pending" : "on"}` }, r.pendientes_empresa.length ? `${r.pendientes_empresa.length} pendiente(s)` : "Nada exigible pendiente")),
      r.pendientes_empresa.length ? el("ul", { class: "file-list" }, ...r.pendientes_empresa.map((p) => el("li", {},
        el("span", {}, el("b", {}, p.title),
          el("small", {}, `${p.estado_label}${byType[p.type]?.sent_at_ms ? ` · enviado por SKANO ${fmt(byType[p.type].sent_at_ms)}` : ""}`),
          p.observations ? el("small", { class: "legal-note" }, `Observación de SKANO: ${p.observations}`) : null))))
        : el("p", { class: "muted" }, r.test_only ? "Para tu contrato DE PRUEBA no hay documentos exigibles pendientes." : "No tienes documentos pendientes de firma, aceptación o entrega."),
      opt.length ? el("p", { class: "muted small" }, `${r.test_only ? "No exigibles en el contrato DE PRUEBA (se pedirán en un contrato oficial)" : "Opcionales"}: ${opt.map((p) => p.title).join(", ")}.`) : null,
      r.en_revision_skano.length ? el("p", { class: "muted small" }, `En revisión por SKANO: ${r.en_revision_skano.map((t) => byType[t]?.title || t).join(", ")}. Subir un documento no lo aprueba: SKANO lo revisa y te avisa.`) : null,
      r.modules.length ? el("div", { class: "btn-row" }, ...r.modules.map((m) => el("span", { class: `pill ${m.status === "ACTIVO" ? "on" : m.enabled ? "pending" : "off"}` }, `${m.label}: ${m.status}`))) : null,
      r.test_only ? el("p", { class: "test-note" }, "Contrato DE PRUEBA: no habilita uso oficial.") : null,
    ];
    card.replaceChildren(...kids.filter(Boolean));
  }).catch(() => card.remove());
  return card;
}

function legalFetch(fileId) {
  return () => api("companyLegal", { action: "DOWNLOAD", file_id: fileId });
}

async function legalDetail(d) {
  try {
    const g = await api("companyLegal", { action: "GET", type: d.type });
    const current = g.files.find((f) => ["ACTIVE", "PENDING_REVIEW", "APPROVED"].includes(f.status)) || g.files[0];
    const list = el("div", { class: "doc-box" }, el("h3", {}, "VERSIONES Y ARCHIVOS"),
      g.files.length ? el("ul", { class: "file-list" }, ...g.files.map((f) => el("li", {},
        el("span", {}, el("b", {}, `${f.kind === "EMITIDO" ? "Emitido por SKANO" : f.kind === "FIRMADO" ? "Firmado por la empresa" : "Aportado por la empresa"} · v${f.version}`),
          el("small", {}, `${f.file_name} · ${C.formatBytes(f.size)} · ${C.formatDateTime(f.created_at_ms)} · ${f.status}`)),
        el("button", { class: "link", type: "button", onclick: () => LG.openViewer({ el, title: f.file_name, fetchFile: legalFetch(f.file_id), toast }) }, "Ver")))) : el("p", { class: "muted" }, "Sin archivos."),
      el("h3", {}, "HISTORIAL"),
      el("ul", { class: "timeline" }, ...(g.events.length ? g.events.map((e) => el("li", {}, el("b", {}, LG.LEGAL_EVENT_LABEL[e.type] || e.type),
        el("span", {}, [C.formatDateTime(e.at_ms), C.ROLE_LABEL[e.actor_role] || e.actor_role, e.reason].filter(Boolean).join(" · ")))) : [el("li", {}, el("span", {}, "Sin eventos."))])));
    if (current) {
      await LG.openViewer({ el, title: `${d.title} · v${current.version}`, fetchFile: legalFetch(current.file_id), toast });
      document.querySelector("#legalViewer .viewer-body")?.after(list);
    } else {
      toast("Aún no hay archivos para este documento.");
    }
  } catch (err) { toast(errorText(err), true); }
}

async function acceptLegal(d) {
  const g = await api("companyLegal", { action: "GET", type: d.type });
  const file = g.files.find((f) => f.status === "ACTIVE");
  if (!file) { toast("No hay una versión emitida.", true); return; }
  const check = el("input", { type: "checkbox", "aria-label": "Acepto el documento" });
  const btn = el("button", { class: "primary small", type: "button", disabled: true }, "ACEPTAR DOCUMENTO");
  check.addEventListener("change", () => { btn.disabled = !check.checked; });
  const viewer = await LG.openViewer({
    el, title: `${d.title} · v${g.document.version}`, fetchFile: legalFetch(file.file_id), toast,
    extra: [el("label", { class: "check-line" }, check, `Leí y acepto «${d.title}» (versión ${g.document.version}).`), btn],
  });
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      await api("companyLegal", { action: "ACCEPT", type: d.type, confirm: true, version: g.document.version });
      viewer.close();
      toast("Documento aceptado. Quedó registrada la evidencia de aceptación.");
      LOADERS.legal();
    } catch (err) { toast(errorText(err), true); btn.disabled = false; }
  });
}

function uploadLegalButton(d, label, accept) {
  const input = el("input", { type: "file", accept, hidden: true, "aria-label": `Archivo para ${d.title}` });
  input.addEventListener("change", async () => {
    const f = input.files[0];
    if (!f) return;
    if (f.size > LG.LEGAL_MAX_BYTES) { toast("El archivo supera 6 MB.", true); return; }
    try {
      await api("companyLegal", { action: "UPLOAD", type: d.type, file_name: f.name, content_base64: await LG.readFileBase64(f) });
      toast("Documento enviado. Queda pendiente de revisión por SKANO.");
      LOADERS.legal();
    } catch (err) { toast(errorText(err), true); }
  });
  return el("span", {}, input, el("button", { class: "primary small", type: "button", onclick: () => input.click() }, label));
}

// ------------------------------------------------------------ encargos por robo
LOADERS.theft = () => {
  const k = S.company?.contract;
  const mod = k?.modules?.theft;
  $("view-theft").replaceChildren(
    heading("MÓDULO INDEPENDIENTE", "Vehículos con encargo por robo"),
    el("article", { class: "card" },
      el("div", { class: "card-head" }, el("h2", {}, "Estado del módulo"),
        el("span", { class: `pill ${mod?.enabled ? "pending" : "off"}` }, mod?.enabled ? "Contratado · registro no habilitado" : "No contratado")),
      el("p", { class: "muted" }, "Este módulo es independiente de los embargos y tiene restricciones propias:"),
      el("ul", { class: "timeline" },
        el("li", {}, el("b", {}, "Fuente oficial obligatoria"), el("span", {}, "Cada encargo debe provenir de una fuente oficial acreditada (denuncia o parte policial) y no de una planilla interna.")),
        el("li", {}, el("b", {}, "Sin alertas"), el("span", {}, "Las alertas por detección permanecen desactivadas hasta contar con base legal suficiente.")),
        el("li", {}, el("b", {}, "Cupo separado"), el("span", {}, mod ? `Cupo contratado: ${C.formatNumber(mod.quota || 0)} registros.` : "Sin cupo contratado.")),
        el("li", {}, el("b", {}, "Habilitación"), el("span", {}, "El registro de encargos se habilitará cuando SKANO complete la revisión jurídica del módulo. Para consultas, contacta a SKANO."))),
    ),
  );
};

// ------------------------------------------------------------ importaciones anteriores
LOADERS.imports = () => {
  $("view-imports").replaceChildren(
    heading("CARGA MASIVA", "Importaciones anteriores", el("button", { class: "primary small", type: "button", onclick: () => navigate("import") }, "NUEVA IMPORTACIÓN")),
    importHistory(),
  );
};

// ------------------------------------------------------------ documentos judiciales
LOADERS.documents = async () => {
  const v = $("view-documents");
  v.replaceChildren(heading("RESPALDOS", "Documentos judiciales"), el("p", { class: "muted" }, "Cargando…"));
  try {
    const r = await api("companyListDocuments");
    const body = el("tbody", {}, ...(r.items.length ? r.items.map((d) => el("tr", {},
      td("Patente", el("span", { class: "plate" }, d.ppu)),
      td("Tipo", C.DOC_KIND_LABEL[d.kind] || d.kind),
      td("Archivo", d.file_name, el("small", {}, C.formatBytes(d.size))),
      td("Fecha", C.formatDateTime(d.uploaded_at_ms)),
      td("", el("button", { class: "link", type: "button", onclick: () => navigate("vehicle", d.vehicle_id) }, "Ver ficha"))))
      : [emptyRow(5, "Aún no hay documentos. Súbelos desde la ficha de cada vehículo.")]));
    v.replaceChildren(heading("RESPALDOS", "Documentos judiciales"),
      el("p", { class: "muted" }, "Resoluciones, certificados y fotografías de cada vehículo. Se suben y se ven desde la ficha del vehículo; aquí tienes el listado completo de tu empresa. La documentación general de la cartera se gestiona en el Centro Legal."),
      el("div", { class: "card flush" }, el("div", { class: "table-wrap" }, el("table", {},
        el("thead", {}, el("tr", {}, ...["Patente", "Tipo", "Archivo", "Fecha", ""].map((h) => el("th", {}, h)))), body))));
  } catch (err) { v.replaceChildren(heading("RESPALDOS", "Documentos judiciales"), el("p", { class: "message" }, errorText(err))); }
};

// ------------------------------------------------------------ configuración
// ------------------------------------------------------------ notificaciones
LOADERS.notifications = async () => {
  const v = $("view-notifications");
  v.replaceChildren(heading("EMPRESA", "Configuración de notificaciones"), el("p", { class: "muted" }, "Cargando…"));
  let r;
  try { r = await api("companyNotifications", { action: "LIST" }); } catch (err) {
    v.replaceChildren(heading("EMPRESA", "Configuración de notificaciones"), el("p", { class: "message" }, errorText(err)));
    return;
  }
  const reload = () => LOADERS.notifications();
  const call = async (data, ok) => {
    const res = await api("companyNotifications", data);
    if (ok) toast(ok);
    pendingVerificationLink = res?.verification_url || null;
    await reload();
    return res;
  };
  const label = Object.fromEntries(r.categories.map((c) => [c.code, c.label]));

  const addBtn = el("button", { class: "primary", type: "button", disabled: r.recipients.length >= r.max_recipients, onclick: () => openAction({
    eyebrow: "NOTIFICACIONES", title: "Agregar destinatario", submit: "AGREGAR Y ENVIAR CONFIRMACIÓN", reason: false,
    text: "No necesita ser usuario del portal. Recibirá un correo con un enlace para confirmar que es titular de la dirección; solo después podrá recibir notificaciones.",
    fields: [
      { name: "email", label: "Correo electrónico", type: "email", required: true, max: 160 },
      { name: "name", label: "Nombre del destinatario", required: true, max: 120 },
      { name: "department", label: "Departamento o área", max: 80 },
      { name: "is_primary", label: "Correo principal", type: "select", options: [["no", "No"], ["si", "Sí"]] },
    ],
    onSubmit: async (val) => {
      await call({ action: "ADD", email: val.email, name: val.name, department: val.department, is_primary: val.is_primary === "si" }, "Destinatario agregado. Se envió el correo de confirmación.");
    },
  }) }, "+ AGREGAR DESTINATARIO");

  const badge = (cond, on, off, toneOn = "on", toneOff = "pending") => pill(cond ? toneOn : toneOff, cond ? on : off);
  const recipientCard = (x) => {
    const prefs = el("div", { class: "prefs", hidden: true },
      el("p", { class: "muted small" }, "Elige qué avisos recibe este destinatario:"),
      el("div", { class: "pref-grid" }, ...r.categories.map((c) => el("label", { class: "check" },
        el("input", { type: "checkbox", name: c.code, checked: x.categories[c.code] === true }),
        el("span", {}, c.label, c.note ? el("small", { class: "muted" }, ` — ${c.note}`) : null)))),
      el("div", { class: "btn-row" }, el("button", { class: "primary small", type: "button", onclick: async (ev) => {
        const box = ev.currentTarget.closest(".prefs");
        const categories = Object.fromEntries([...box.querySelectorAll("input[type=checkbox]")].map((i) => [i.name, i.checked]));
        try { await call({ action: "UPDATE", recipient_id: x.recipient_id, categories, version: x.version }, "Preferencias guardadas."); } catch (err) { toast(errorText(err), true); }
      } }, "GUARDAR PREFERENCIAS")));
    const act = (text, fn, cls = "secondary small") => el("button", { class: cls, type: "button", onclick: async () => { try { await fn(); } catch (err) { toast(errorText(err), true); } } }, text);
    return el("li", { class: "recipient", dataset: { email: x.email } },
      el("div", { class: "recipient-head" },
        el("span", {}, el("b", {}, x.email), el("small", {}, [x.name, x.department].filter(Boolean).join(" · "))),
        el("span", { class: "btn-row" },
          x.is_primary ? pill("primary", "Principal") : null,
          badge(x.verified, "Verificado", "Pendiente de confirmación"),
          x.suspended ? pill("bad", "Suspendido por SKANO") : badge(x.active, "Activo", "Inactivo", "on", "off"))),
      x.suspended ? el("p", { class: "legal-note" }, `SKANO suspendió este destinatario: ${x.suspended_reason}`) : null,
      el("div", { class: "btn-row" },
        act("PREFERENCIAS", async () => { prefs.hidden = !prefs.hidden; }),
        act("EDITAR", async () => openAction({
          eyebrow: "NOTIFICACIONES", title: "Editar destinatario", submit: "GUARDAR", reason: false,
          text: "Si cambias el correo, deberá confirmarse nuevamente antes de recibir notificaciones.",
          fields: [
            { name: "email", label: "Correo electrónico", type: "email", required: true, value: x.email },
            { name: "name", label: "Nombre del destinatario", required: true, value: x.name },
            { name: "department", label: "Departamento o área", value: x.department },
          ],
          onSubmit: async (val) => {
            const data = { action: "UPDATE", recipient_id: x.recipient_id, version: x.version, name: val.name, department: val.department };
            if (String(val.email).trim().toLowerCase() !== x.email) data.email = val.email;
            await call(data, data.email ? "Datos guardados. Se envió la confirmación al nuevo correo." : "Datos guardados.");
          },
        })),
        x.is_primary ? null : act("HACER PRINCIPAL", () => call({ action: "UPDATE", recipient_id: x.recipient_id, is_primary: true, version: x.version }, "Correo principal actualizado.")),
        act(x.active ? "DESACTIVAR" : "ACTIVAR", () => call({ action: "UPDATE", recipient_id: x.recipient_id, active: !x.active, version: x.version }, x.active ? "Destinatario desactivado." : "Destinatario activado.")),
        x.verified ? null : act("REENVIAR CONFIRMACIÓN", () => call({ action: "RESEND_VERIFICATION", recipient_id: x.recipient_id }, "Correo de confirmación reenviado.")),
        x.verified && x.active && !x.suspended ? act("CORREO DE PRUEBA", () => call({ action: "SEND_TEST", recipient_id: x.recipient_id }, r.service.mode === "cpaas" ? "Correo de prueba enviado (información ficticia)." : "Correo de prueba registrado (modo de prueba: no se envía).")) : null,
        act("ELIMINAR", async () => openAction({
          eyebrow: "NOTIFICACIONES", title: "Eliminar destinatario", submit: "ELIMINAR", danger: true, reason: false,
          text: `Escribe ${x.email} para confirmar. Dejará de recibir notificaciones.`,
          fields: [{ name: "confirm_email", label: "Correo del destinatario", type: "email", required: true }],
          onSubmit: async (val) => { await call({ action: "REMOVE", recipient_id: x.recipient_id, confirm_email: val.confirm_email }, "Destinatario eliminado."); },
        }), "link danger-text")),
      prefs);
  };

  const hist = el("table", {},
    el("thead", {}, el("tr", {}, ...["Fecha", "Tipo", "Categoría", "Destinatario", "Estado"].map((h) => el("th", {}, h)))),
    el("tbody", {}, ...(r.history.length ? r.history.map((h) => el("tr", {},
      td("Fecha", C.formatDateTime(h.at_ms)), td("Tipo", C.NOTIF_KIND_LABEL[h.kind] || h.kind),
      td("Categoría", label[h.category] || (h.category === "VERIFICACION" ? "Confirmación" : h.category === "PRUEBA" ? "Prueba" : h.category)),
      td("Destinatario", h.to || "—"), td("Estado", C.NOTIF_STATUS_LABEL[h.status] || h.status)))
      : [emptyRow(5, "Aún no hay correos registrados.")])));

  v.replaceChildren(...[
    heading("EMPRESA", "Configuración de notificaciones", addBtn),
    r.service.mode === "cpaas" ? null : el("p", { class: "legal-note" }, "Servicio de correo en preparación: por ahora los correos se registran en el historial pero no se envían. SKANO te avisará cuando el envío real esté habilitado."),
    el("p", { class: "test-note" }, "Las notificaciones de detección están preparadas pero DESACTIVADAS hasta su habilitación legal. Ningún correo incluye patentes, fotografías, ubicaciones ni antecedentes judiciales: solo avisan que hay una novedad y enlazan al portal privado, que exige iniciar sesión."),
    el("article", { class: "card" },
      el("div", { class: "card-head" }, el("h2", {}, "Destinatarios"), el("span", { class: "muted small" }, `${r.recipients.length} de ${r.max_recipients}`)),
      r.recipients.length ? el("ul", { class: "recipient-list" }, ...r.recipients.map(recipientCard))
        : el("p", { class: "muted" }, "Aún no hay destinatarios. Agrega al menos el correo principal de tu empresa.")),
    el("article", { class: "card" }, el("h2", {}, "Historial de correos"), el("div", { class: "table-wrap" }, hist)),
  ].filter(Boolean));
  if (pendingVerificationLink) {
    v.insertBefore(el("p", { class: "invite-box" }, "Entorno de pruebas: ", el("a", { href: pendingVerificationLink, "data-verification-link": "1" }, "enlace de confirmación del último destinatario")), v.children[1]);
  }
};
let pendingVerificationLink = null;

LOADERS.settings = () => {
  const c = S.company?.company || {};
  const me = S.company?.me || {};
  $("view-settings").replaceChildren(
    heading("EMPRESA", "Configuración empresarial"),
    el("div", { class: "grid-2" },
      el("article", { class: "card" }, el("h2", {}, "Datos de la empresa"),
        el("dl", { class: "facts" },
          el("div", {}, el("dt", {}, "RAZÓN SOCIAL"), el("dd", {}, c.legal_name || "—")),
          el("div", {}, el("dt", {}, "NOMBRE DE FANTASÍA"), el("dd", {}, c.trade_name || "—")),
          el("div", {}, el("dt", {}, "ESTADO"), el("dd", {}, c.status === "ACTIVE" ? "Activa" : c.status || "—"))),
        el("p", { class: "muted small" }, "Para modificar los datos legales de la empresa, escribe a SKANO: el cambio queda registrado y se revisa con la documentación correspondiente.")),
      el("article", { class: "card" }, el("h2", {}, "Seguridad y cuenta"),
        el("dl", { class: "facts" },
          el("div", {}, el("dt", {}, "TU ROL"), el("dd", {}, C.ROLE_LABEL[me.role] || me.role || "—")),
          el("div", {}, el("dt", {}, "DOBLE FACTOR"), el("dd", {}, "Obligatorio para administradores y revisores")),
          el("div", {}, el("dt", {}, "ALERTAS JUDICIALES"), el("dd", {}, "Desactivadas (base legal pendiente)")),
          el("div", {}, el("dt", {}, "AISLAMIENTO"), el("dd", {}, "Tu empresa solo ve su propia información"))),
        el("div", { class: "btn-row" }, C.can(S.perms, "members.read") ? el("button", { class: "secondary small", type: "button", onclick: () => navigate("users") }, "USUARIOS Y PERMISOS") : null))),
  );
};

// ------------------------------------------------------------ auditoría
LOADERS.audit = async () => {
  const v = $("view-audit");
  const body = el("tbody", {}, emptyRow(5, "Cargando…"));
  v.replaceChildren(heading("TRAZABILIDAD", "Historial de actividad"), el("div", { class: "card flush" }, el("div", { class: "table-wrap" }, el("table", {},
    el("thead", {}, el("tr", {}, ...["Fecha", "Acción", "Detalle", "Actor", "Motivo"].map((h) => el("th", {}, h)))), body))));
  try {
    const r = await api("companyListAudit", { limit: 100 });
    body.replaceChildren(...(r.items.length ? r.items.map((a) => el("tr", {},
      td("Fecha", C.formatDateTime(a.at_ms)),
      td("Acción", C.auditLabel(a.action)),
      td("Detalle", a.target?.ppu ? el("span", { class: "plate" }, a.target.ppu) : a.target?.file_name || a.target?.email || "—"),
      td("Actor", C.ROLE_LABEL[a.actor_role] || a.actor_role),
      td("Motivo", a.reason || "—"))) : [emptyRow(5, "Sin actividad registrada.")]));
  } catch (err) {
    body.replaceChildren(emptyRow(5, errorText(err)));
  }
};

// ------------------------------------------------------------ sesión
let authMode = "signin";
function setAuthMode(mode) {
  authMode = mode;
  document.querySelectorAll("[data-auth]").forEach((t) => { t.classList.toggle("active", t.dataset.auth === mode); t.setAttribute("aria-selected", String(t.dataset.auth === mode)); });
  $("confirmWrap").hidden = mode !== "signup";
  $("pwHint").hidden = mode !== "signup";
  $("forgotBtn").hidden = mode === "signup";
  $("loginSubmit").textContent = mode === "signup" ? "CREAR CUENTA" : "INGRESAR";
  $("loginPassword").autocomplete = mode === "signup" ? "new-password" : "current-password";
  $("loginMessage").textContent = "";
}
document.querySelectorAll("[data-auth]").forEach((t) => t.addEventListener("click", () => setAuthMode(t.dataset.auth)));

function showLogin() {
  $("inviteBanner").hidden = !pendingInvite;
  $("authTabs").hidden = !pendingInvite;
  if (!pendingInvite) setAuthMode("signin");
  if (loginNotice) { $("loginMessage").textContent = loginNotice; loginNotice = ""; }
  screen("login");
}

$("loginForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const msg = $("loginMessage");
  const email = $("loginEmail").value.trim();
  const pw = $("loginPassword").value;
  msg.textContent = "";
  const btn = $("loginSubmit");
  btn.disabled = true;
  try {
    if (authMode === "signup") {
      if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) { msg.textContent = "La contraseña debe tener al menos 10 caracteres, con letras y números."; return; }
      if (pw !== $("loginPassword2").value) { msg.textContent = "Las contraseñas no coinciden."; return; }
      const cred = await A.createUserWithEmailAndPassword(auth, email, pw);
      await A.sendEmailVerification(cred.user).catch(() => {});
      markVerificationSent(cred.user.uid);
    } else {
      await signInWithSecondFactor(FBX, email, pw);
    }
  } catch (err) {
    msg.textContent = err?.code === "auth/email-already-in-use" ? "Ya existe una cuenta con ese correo: usa «Ingresar»."
      : err?.code === "skano/mfa-cancelled" ? "Verificación cancelada."
      : authMode === "signup" ? "No se pudo crear la cuenta." : signInErrorText(err);
  } finally {
    btn.disabled = false;
    $("loginPassword").value = "";
    $("loginPassword2").value = "";
  }
});

$("forgotBtn").addEventListener("click", async () => {
  const email = $("loginEmail").value.trim();
  if (!email) { $("loginMessage").textContent = "Ingresa tu correo para recuperar la contraseña."; return; }
  try { await A.sendPasswordResetEmail(auth, email); } catch (_) { /* respuesta uniforme */ }
  $("loginMessage").textContent = "Si el correo está registrado, recibirás instrucciones.";
});

$("tempForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const msg = $("tempMessage");
  const pw = $("tempNew").value;
  msg.textContent = "";
  if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) { msg.textContent = "La clave debe tener al menos 10 caracteres, con letras y números."; return; }
  if (pw !== $("tempNew2").value) { msg.textContent = "Las claves no coinciden."; return; }
  const btn = $("tempSubmit");
  btn.disabled = true;
  try {
    await api("meChangeTemporaryPassword", { new_password: pw }, { withCompany: false });
    const email = auth.currentUser?.email || "";
    loginNotice = "Clave actualizada. Ingresa con tu correo y tu nueva clave.";
    await A.signOut(auth);
    $("loginEmail").value = email;
  } catch (err) {
    msg.textContent = C.errorMessage(err);
  } finally {
    btn.disabled = false;
    $("tempNew").value = "";
    $("tempNew2").value = "";
  }
});
$("tempLogout").addEventListener("click", () => A.signOut(auth));

const logout = () => A.signOut(auth);
$("logoutBtn").addEventListener("click", logout);
$("pickerLogout").addEventListener("click", logout);
$("verifyLogout").addEventListener("click", logout);
$("verifyResend").addEventListener("click", async () => {
  try { await A.sendEmailVerification(auth.currentUser); $("verifyMessage").textContent = "Correo reenviado."; } catch (_) { $("verifyMessage").textContent = "Espera un momento antes de reenviar."; }
});
$("verifyContinue").addEventListener("click", async () => {
  await A.reload(auth.currentUser);
  if (!auth.currentUser.emailVerified) { $("verifyMessage").textContent = "Tu correo aún no aparece verificado."; return; }
  await A.getIdToken(auth.currentUser, true);
  await afterLogin(auth.currentUser);
});
$("switchCompany").addEventListener("click", () => showPicker());

function showPicker() {
  const list = $("pickerList");
  if (!S.memberships.length) {
    $("pickerTitle").textContent = "Tu cuenta no pertenece a ninguna empresa";
    list.replaceChildren(el("p", { class: "muted" }, "Solicita una invitación al administrador de tu empresa."),
      S.isPlatform ? el("a", { class: "primary small", href: "../admin/" }, "IR A SUPERADMINISTRACIÓN") : null);
  } else {
    $("pickerTitle").textContent = "Selecciona una empresa";
    list.replaceChildren(...S.memberships.map((m) => el("button", { class: "picker-item", type: "button", onclick: () => enterCompany(m) },
      el("span", {}, el("b", {}, m.trade_name), el("small", {}, C.ROLE_LABEL[m.role] || m.role)),
      m.company_status === "SUSPENDED" ? pill("pending", "Suspendida") : pill("on", "Activa"))));
  }
  screen("picker");
}

async function enterCompany(m) {
  S.companyId = m.company_id;
  screen("loading");
  $("loadingText").textContent = "Cargando empresa…";
  try {
    const ov = await api("companyGetOverview");
    S.company = ov;
    S.perms = ov.me.permissions;
    S.role = ov.me.role;
    $("sessionCompany").textContent = ov.company.trade_name;
    $("sessionRole").textContent = (C.ROLE_LABEL[S.role] || S.role).toUpperCase();
    $("sessionEmail").textContent = auth.currentUser?.email || "";
    $("switchCompany").hidden = S.memberships.length < 2;
    buildNav();
    contractBanner(ov.contract);
    screen("app");
    const det = takePendingDetection();
    if (det) { S.openDetection = det; navigate("alerts"); } else navigate("home");
  } catch (err) {
    if (!auth.currentUser) return; // la sesión se cerró (MFA o sesión revocada): queda la pantalla de inicio
    toast(errorText(err), true);
    showPicker();
  }
}

// Envío automático del correo de verificación una vez por sesión de pestaña
// (las cuentas creadas por SKANO con clave temporal aún no lo reciben).
const VERIFY_SENT_KEY = "skano.verifySent";
function markVerificationSent(uid) {
  try { sessionStorage.setItem(VERIFY_SENT_KEY, uid); } catch (_) { /* sin almacenamiento */ }
}
function verificationSent(uid) {
  try { return sessionStorage.getItem(VERIFY_SENT_KEY) === uid; } catch (_) { return false; }
}

async function afterLogin(user) {
  screen("loading");
  $("loadingText").textContent = "Validando acceso…";
  // Clave temporal entregada por SKANO: lo primero es reemplazarla.
  let claims = {};
  try { claims = (await A.getIdTokenResult(user, true)).claims || {}; } catch (_) { /* se valida igual en el servidor */ }
  if (claims.temp_pw === true) {
    $("tempMessage").textContent = Number(claims.temp_pw_exp || 0) <= Date.now()
      ? "Tu clave temporal venció. Pide a SKANO una nueva." : "";
    $("tempForm").reset();
    screen("tempPassword");
    return;
  }
  if (!user.emailVerified) {
    $("verifyEmail").textContent = user.email;
    $("verifyMessage").textContent = "";
    if (!verificationSent(user.uid)) {
      markVerificationSent(user.uid);
      A.sendEmailVerification(user).catch(() => { $("verifyMessage").textContent = "No se pudo enviar el correo; usa «REENVIAR CORREO»."; });
    }
    screen("verify");
    return;
  }
  try {
    if (pendingInvite) {
      try {
        const r = await api("meAcceptInvitation", { token: pendingInvite }, { withCompany: false });
        toast(`Te uniste a la empresa como ${C.ROLE_LABEL[r.role] || r.role}.`);
      } catch (err) {
        toast(err?.details?.reason === "already-exists" ? "Ya perteneces a esa empresa." : "La invitación no es válida, ya fue usada o venció.", true);
      }
      clearInvite();
    }
    await ensureAppCheck(FBX);
    const me = await api("meListMemberships", {}, { withCompany: false });
    S.memberships = me.memberships;
    S.isPlatform = me.is_platform_admin;
    if (S.memberships.length === 1) await enterCompany(S.memberships[0]);
    else showPicker();
  } catch (err) {
    if (!loginNotice) loginNotice = C.errorMessage(err);
    $("loginMessage").textContent = loginNotice;
    await A.signOut(auth).catch(() => {});
  }
}

A.onAuthStateChanged(auth, async (user) => {
  if (confirmToken) return; // pantalla de confirmación de correo: no inicia sesión
  if (!user) {
    Object.assign(S, { companyId: null, company: null, perms: [], role: null, memberships: [] });
    showLogin();
    return;
  }
  await afterLogin(user);
});
