// =====================================================================
// SKANO EMPRESAS — Panel SUPERADMIN: lógica pura (sin DOM ni Firebase)
// Se prueba con: node --test empresas/admin/admin-core.test.mjs
// =====================================================================

const TEST_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Host local de pruebas (emuladores). El entorno real se resuelve en ../judicial-env.mjs. */
export function isTestHost(hostname) {
  return TEST_HOSTS.has(String(hostname || "").toLowerCase());
}

export function rutCheckDigit(body) {
  let sum = 0;
  let factor = 2;
  for (const d of String(body).split("").reverse()) {
    sum += Number(d) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const r = 11 - (sum % 11);
  return r === 11 ? "0" : r === 10 ? "K" : String(r);
}

export function isValidRut(value) {
  const m = String(value || "").toUpperCase().replace(/[.\s]/g, "").match(/^(\d{6,9})-?([\dK])$/);
  return Boolean(m) && rutCheckDigit(String(Number(m[1]))) === m[2];
}

export function formatRut(value) {
  const m = String(value || "").toUpperCase().replace(/[.\s]/g, "").match(/^(\d{6,9})-?([\dK])$/);
  if (!m) return String(value || "");
  const body = String(Number(m[1])).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${body}-${m[2]}`;
}

const DATE_FMT = new Intl.DateTimeFormat("es-CL", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Santiago" });
const DATETIME_FMT = new Intl.DateTimeFormat("es-CL", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Santiago" });

export function formatDate(ms) {
  return Number.isFinite(Number(ms)) && ms ? DATE_FMT.format(new Date(Number(ms))) : "—";
}

export function formatDateTime(ms) {
  return Number.isFinite(Number(ms)) && ms ? DATETIME_FMT.format(new Date(Number(ms))) : "—";
}

export function formatNumber(n) {
  return new Intl.NumberFormat("es-CL").format(Number(n) || 0);
}

export const COMPANY_STATUS_LABEL = Object.freeze({ ACTIVE: "Activa", SUSPENDED: "Suspendida", DISABLED: "Deshabilitada" });
export const CONTRACT_STATE_LABEL = Object.freeze({
  NONE: "Sin contrato",
  NOT_STARTED: "Por iniciar",
  ACTIVE: "Vigente",
  EXPIRED: "Vencido",
  SUSPENDED: "Suspendido",
  CANCELLED: "Cancelado",
  PENDING: "Pendiente de habilitación",
});
export const ROLE_LABEL = Object.freeze({
  SUPERADMIN_SKANO: "Superadmin SKANO",
  ADMIN_EMPRESA: "Administrador",
  OPERADOR_EMPRESA: "Operador",
  REVISOR_EMPRESA: "Revisor",
  GESTOR_ALERTAS: "Gestor de alertas",
  AUDITOR_LECTURA: "Auditor (lectura)",
});
export const MODULE_LABEL = Object.freeze({ judicial: "Embargos", theft: "Encargos" });

const AUDIT_LABEL = Object.freeze({
  COMPANY_CREATED: "Empresa creada",
  MEMBER_ACCESS_CREATED: "Acceso con clave temporal creado",
  MEMBER_REMOVED: "Usuario eliminado de la empresa",
  USER_ACCOUNT_DELETED: "Cuenta de acceso eliminada",
  USER_SESSIONS_REVOKED: "Sesiones del usuario cerradas",
  MEMBER_TEMP_PASSWORD_RESET: "Clave temporal regenerada",
  MEMBER_TEMP_PASSWORD_CHANGED: "Clave temporal reemplazada por el usuario",
  CONTRACT_TERMS_UPDATED: "Datos del contrato editados",
  CONTRACT_ISSUED: "Contrato emitido para firma",
  CONTRACT_SIGNED_UPLOADED: "Contrato firmado cargado",
  DOC_SENT: "Documento enviado (aviso)",
  DOC_RESENT: "Documento reenviado (aviso)",
  CONTRACT_APPROVED: "Contrato aprobado (vigente)",
  LEGAL_DOC_ISSUED: "Documento legal emitido",
  LEGAL_DOC_ACCEPTED: "Documento legal aceptado",
  LEGAL_DOC_SUBMITTED: "Documento legal enviado a revisión",
  LEGAL_DOC_APPROVED: "Documento legal aprobado",
  LEGAL_DOC_REJECTED: "Documento legal rechazado",
  LEGAL_DOC_CORRECTION_REQUESTED: "Corrección de documento legal solicitada",
  SKANO_SETTINGS_UPDATED: "Datos de SKANO actualizados",
  SKANO_LOGO_UPDATED: "Logotipo de SKANO actualizado",
  DOC_TEMPLATE_SAVED: "Nueva versión de plantilla guardada",
  DOC_TEMPLATE_APPROVED: "Aprobación legal de plantilla registrada",
  NOTIF_RECIPIENT_ADDED: "Destinatario de notificaciones agregado",
  MAIL_SERVICE_TEST: "Correo de prueba del servicio",
  MAIL_RETRIED: "Reintento de envío de correo",
  NOTIF_RECIPIENT_UPDATED: "Destinatario de notificaciones modificado",
  NOTIF_RECIPIENT_REMOVED: "Destinatario de notificaciones eliminado",
  NOTIF_RECIPIENT_VERIFIED: "Correo de notificaciones confirmado",
  NOTIF_VERIFICATION_SENT: "Confirmación de correo reenviada",
  NOTIF_TEST_SENT: "Correo de prueba enviado",
  NOTIF_RECIPIENT_SUSPENDED: "Destinatario suspendido por SKANO",
  NOTIF_RECIPIENT_REACTIVATED: "Destinatario reactivado por SKANO",
  NOTIF_NOTICE_SENT: "Aviso administrativo de SKANO",
  CONTRACT_REJECTED: "Contrato firmado rechazado",
  CONTRACT_TERMINATED: "Contrato terminado",
  COMPANY_UPDATED: "Empresa modificada",
  COMPANY_STATUS_CHANGED: "Estado de empresa",
  CONTRACT_CREATED: "Contrato creado",
  CONTRACT_QUOTA_CHANGED: "Cupo modificado",
  CONTRACT_MODULE_ENABLED: "Módulo activado",
  CONTRACT_MODULE_SUSPENDED: "Módulo suspendido",
  CONTRACT_RENEWED: "Contrato renovado",
  CONTRACT_STATUS_CHANGED: "Estado de contrato",
  MEMBER_INVITED: "Usuario invitado",
  INVITATION_ACCEPTED: "Invitación aceptada",
  INVITATION_REVOKED: "Invitación revocada",
  MEMBER_ROLE_CHANGED: "Rol modificado",
  MEMBER_DISABLED: "Usuario deshabilitado",
  MEMBER_REACTIVATED: "Usuario reactivado",
});

const CONTRACT_EVENT_LABEL = Object.freeze({
  CREATED: "Contrato creado",
  QUOTA_INCREASE: "Ampliación de cupo",
  QUOTA_DECREASE: "Reducción de cupo",
  MODULE_ENABLED: "Módulo activado",
  MODULE_SUSPENDED: "Módulo suspendido",
  RENEWED: "Renovación",
  STATUS_ACTIVE: "Contrato reactivado",
  STATUS_SUSPENDED: "Contrato suspendido",
  STATUS_CANCELLED: "Contrato cancelado",
  TERMS_UPDATED: "Términos editados (vuelve a borrador)",
  ISSUED: "PDF emitido para firma",
  SIGNED_UPLOADED: "PDF firmado cargado por la empresa",
  REVIEW_STARTED: "Revisión iniciada por SKANO",
  OPERATIONAL_RECALCULATED: "Permisos operativos recalculados tras la aprobación",
  SUBMITTED: "Documento cargado por la empresa",
  CORRECTION_REQUESTED: "Corrección solicitada por SKANO",
  APPROVED: "Aprobado por SKANO (vigente)",
  REJECTED: "Rechazado por SKANO",
  TERMINATED: "Contrato terminado",
  DOWNLOADED: "Descarga de archivo",
});

export function contractEventLabel(type) {
  return CONTRACT_EVENT_LABEL[type] || String(type || "").replace(/_/g, " ").toLowerCase();
}

export function auditLabel(action) {
  return AUDIT_LABEL[action] || String(action || "").replace(/_/g, " ").toLowerCase();
}

export function pillClass(value) {
  if (["ACTIVE", "on"].includes(value)) return "on";
  if (["SUSPENDED", "NOT_STARTED", "PENDING", "pending"].includes(value)) return "pending";
  if (["EXPIRED", "DISABLED", "CANCELLED"].includes(value)) return "bad";
  return "off";
}

export function quotaPercent(used, quota) {
  const q = Number(quota) || 0;
  const u = Number(used) || 0;
  if (q <= 0) return u > 0 ? 100 : 0;
  return Math.min(100, Math.round((u / q) * 100));
}

export function quotaLevel(used, quota) {
  const p = quotaPercent(used, quota);
  if (Number(used) > Number(quota)) return "over";
  if (p >= 90) return "high";
  if (p >= 70) return "mid";
  return "ok";
}

/** Fecha 'AAAA-MM-DD' de un input → ms a medianoche local. */
export function dateInputToMs(value) {
  const m = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

function trimmed(v) {
  return String(v ?? "").trim();
}

/** Formulario de empresa → payload para adminCreateCompany. */
export function buildCompanyPayload(values) {
  const errors = [];
  const legal = trimmed(values.legal_name);
  const trade = trimmed(values.trade_name);
  const rut = trimmed(values.rut);
  const email = trimmed(values.primary_email).toLowerCase();
  if (legal.length < 3) errors.push("Razón social: mínimo 3 caracteres.");
  if (trade.length < 2) errors.push("Nombre comercial: mínimo 2 caracteres.");
  if (!isValidRut(rut)) errors.push("RUT inválido.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.push("Correo principal inválido.");
  const representatives = trimmed(values.rep_name)
    ? [{ name: trimmed(values.rep_name), rut: trimmed(values.rep_rut) || undefined, role: trimmed(values.rep_position) || undefined, email: trimmed(values.rep_email) || undefined }]
    : [];
  if (representatives[0]?.rut && !isValidRut(representatives[0].rut)) errors.push("RUT del representante inválido.");
  const contacts = trimmed(values.contact_name)
    ? [{ name: trimmed(values.contact_name), email: trimmed(values.contact_email) || undefined, phone: trimmed(values.contact_phone) || undefined }]
    : [];
  return {
    errors,
    payload: {
      legal_name: legal, trade_name: trade, rut, primary_email: email, representatives, contacts, notes: trimmed(values.notes),
      business_activity: trimmed(values.business_activity), address: trimmed(values.address), comuna: trimmed(values.comuna),
      city: trimmed(values.city), region: trimmed(values.region),
    },
  };
}

function quotaValue(v) {
  const n = Number(String(v ?? "").replace(/\./g, ""));
  return Number.isInteger(n) && n >= 0 ? n : NaN;
}

/** Formulario de contrato → payload para adminCreateContract. */
export function buildContractPayload(values) {
  const errors = [];
  const payload = { company_id: trimmed(values.company_id) };
  const start = dateInputToMs(values.starts_at);
  if (start === null) errors.push("Fecha de inicio inválida.");
  else payload.starts_at_ms = start;
  if (values.duration === "custom") {
    const end = dateInputToMs(values.ends_at);
    if (end === null) errors.push("Fecha de término inválida.");
    else if (start !== null && end <= start) errors.push("La fecha de término debe ser posterior al inicio.");
    else payload.ends_at_ms = end;
  } else {
    const months = Number(values.duration);
    if (![1, 2, 3, 6, 12, 24].includes(months)) errors.push("Duración inválida.");
    else payload.months = months;
  }
  payload.modules = {};
  for (const m of ["judicial", "theft"]) {
    const enabled = values[`${m}_enabled`] === true || values[`${m}_enabled`] === "on";
    const quota = quotaValue(values[`${m}_quota`] || 0);
    if (Number.isNaN(quota)) errors.push(`Cupo de ${MODULE_LABEL[m]} inválido.`);
    if (enabled && quota === 0) errors.push(`Módulo ${MODULE_LABEL[m]} activo con cupo 0.`);
    payload.modules[m] = { enabled, quota: Number.isNaN(quota) ? 0 : quota };
  }
  if (!payload.modules.judicial.enabled && !payload.modules.theft.enabled) errors.push("Activa al menos un módulo.");
  payload.notes = trimmed(values.notes);
  return { errors, payload };
}

// Textos propios solo para casos donde conviene un mensaje fijo; en el
// resto se muestra el mensaje (en español) que devuelve el backend.
const ERROR_TEXT = Object.freeze({
  "legal-basis-pending": "Bloqueado hasta resolver la base legal (sección 21).",
  "rate-limited": "Demasiadas solicitudes; espera un minuto.",
  "session-revoked": "Tu sesión fue revocada. Vuelve a iniciar sesión.",
  "user-disabled": "Cuenta deshabilitada.",
  "mfa-required": "Este rol requiere autenticación multifactor.",
  internal: "Error interno. Intenta nuevamente.",
});

/** Mensaje legible para errores de httpsCallable. */
export const APP_CHECK_TEXT = "No pudimos verificar este navegador. Recarga la página o intenta desde otro navegador.";
export const CONNECTIVITY_TEXT = "No se pudo contactar al servidor de SKANO. Revisa tu conexión e intenta nuevamente.";

export function isConnectivityError(err) {
  const code = String(err?.code || "");
  return ["functions/unavailable", "functions/deadline-exceeded", "auth/network-request-failed"].includes(code)
    || (code === "functions/internal" && String(err?.message || "").trim().toLowerCase() === "internal" && !err?.details);
}

export function errorMessage(err) {
  if (isConnectivityError(err)) return CONNECTIVITY_TEXT;
  const reason = err?.details?.reason;
  if (reason && ERROR_TEXT[reason]) return ERROR_TEXT[reason];
  // Sin motivo del servidor: la llamada no traía un comprobante válido de App Check.
  if (String(err?.code || "") === "functions/unauthenticated" && !reason) return APP_CHECK_TEXT;
  if (err?.message && !/^internal$/i.test(err.message)) return String(err.message).replace(/^FirebaseError:\s*/, "");
  return ERROR_TEXT.internal;
}

/**
 * Enlace de invitación para el dominio en uso. Antes de que empresas.skano.cl
 * tenga DNS, el panel se usa en <proyecto>.web.app: el enlace se reescribe a
 * ese mismo origen SOLO si ambos dominios pertenecen al mismo entorno
 * configurado (judicial-env.mjs). El token y la ruta no cambian.
 */
export function localizeInviteUrl(url, currentOrigin, envHosts = []) {
  const raw = String(url || "");
  try {
    const u = new URL(raw);
    const cur = new URL(String(currentOrigin || ""));
    if (u.protocol !== "https:" || cur.protocol !== "https:") return raw;
    if (u.host === cur.host) return raw;
    const hosts = new Set((envHosts || []).map((h) => String(h).toLowerCase()));
    if (!hosts.has(u.hostname) || !hosts.has(cur.hostname)) return raw;
    return `${cur.origin}${u.pathname}${u.search}${u.hash}`;
  } catch (_) {
    return raw;
  }
}

export function inviteLinkForDisplay(url) {
  // Enlace solo visible en pruebas; se recorta el token en la vista.
  const s = String(url || "");
  const i = s.indexOf("#t=");
  return i < 0 ? s : `${s.slice(0, i + 3)}${s.slice(i + 3, i + 9)}…`;
}

// ------------------------------------------------------------ contrato firmable

/** Estado documental del contrato (flujo de firma). */
export const DOC_STATUS_LABEL = Object.freeze({
  BORRADOR: "Borrador",
  PENDIENTE_FIRMA: "Pendiente de firma",
  PENDIENTE_REVISION: "Pendiente de revisión SKANO",
  VIGENTE: "Vigente",
  RECHAZADO: "Rechazado",
  VENCIDO: "Vencido",
  TERMINADO: "Terminado",
});

export function docPillClass(status) {
  if (status === "VIGENTE") return "on";
  if (["PENDIENTE_FIRMA", "PENDIENTE_REVISION", "BORRADOR"].includes(status)) return "pending";
  if (["RECHAZADO", "VENCIDO", "TERMINADO"].includes(status)) return "bad";
  return "off";
}

export const FILE_KIND_LABEL = Object.freeze({ GENERADO: "Contrato emitido por SKANO", FIRMADO: "Contrato firmado por la empresa" });
export const FILE_STATUS_LABEL = Object.freeze({
  ACTIVE: "Versión vigente", SUPERSEDED: "Reemplazado", PENDING_REVIEW: "En revisión", APPROVED: "Aprobado", REJECTED: "Rechazado",
});
export const PERIOD_LABEL = Object.freeze({ MENSUAL: "mensual", ANUAL: "anual", UNICO: "pago único" });

export function formatMoney(amount, currency) {
  if (amount == null || amount === "") return "—";
  const n = Number(amount);
  if (!Number.isFinite(n)) return "—";
  if (currency === "UF") return `UF ${new Intl.NumberFormat("es-CL", { maximumFractionDigits: 2 }).format(n)}`;
  return `$${new Intl.NumberFormat("es-CL", { maximumFractionDigits: 0 }).format(n)} CLP`;
}

export function formatBytes(n) {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1).replace(".", ",")} KB`;
  return `${(b / (1024 * 1024)).toFixed(2).replace(".", ",")} MB`;
}

/** Huella abreviada para mostrar (la completa va en title / copia). */
export function shortHash(h) {
  const s = String(h || "");
  return s.length > 16 ? `${s.slice(0, 8)}…${s.slice(-8)}` : s;
}

// ------------------------------------------------------------ condiciones comerciales

export const MODALITY_LABEL = Object.freeze({
  PILOTO_GRATUITO: "Convenio piloto gratuito", PILOTO_PAGADO: "Convenio piloto pagado",
  MENSUAL: "Contrato mensual", SEMESTRAL: "Contrato semestral", ANUAL: "Contrato anual",
});
const MODALITY_MONTHS = { PILOTO_GRATUITO: null, PILOTO_PAGADO: null, MENSUAL: 1, SEMESTRAL: 6, ANUAL: 12 };
export const SCHEME_LABEL = Object.freeze({ UNICO: "Pago único", CUOTAS: "Pago en cuotas", PERIODICO: "Pago periódico" });
export const DISCOUNT_LABEL = Object.freeze({ NINGUNO: "Sin descuento", PORCENTAJE: "Porcentaje", MONTO: "Monto fijo" });
export const VAT_RATE = 19;

/** Número escrito en formato chileno ("1.285.200", "14,88") → Number o null. */
export function parseAmount(v) {
  const s = trimmed(v).replace(/\s/g, "").replace(/^\$/, "");
  if (!s) return null;
  const n = Number(s.replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

const roundTo = (n, currency) => (currency === "UF" ? Math.round(n * 100) / 100 : Math.round(n));

function addMonthsIso(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}

/**
 * Cálculo informativo (vista en vivo del formulario). Replica el cálculo del
 * servidor, que es el único que se guarda y se imprime en el PDF.
 */
export function computeCommercial(c) {
  const free = c.modality === "PILOTO_GRATUITO";
  const net = free ? 0 : Number(c.net_amount) || 0;
  let discount = 0;
  if (!free && c.discount?.type === "PORCENTAJE") discount = roundTo((net * (Number(c.discount.value) || 0)) / 100, c.currency);
  if (!free && c.discount?.type === "MONTO") discount = roundTo(Number(c.discount.value) || 0, c.currency);
  const netAfter = roundTo(Math.max(0, net - discount), c.currency);
  const vat = !free && c.vat_applies !== false ? roundTo((netAfter * VAT_RATE) / 100, c.currency) : 0;
  const total = roundTo(netAfter + vat, c.currency);
  const schedule = [];
  if (!free && total > 0 && /^\d{4}-\d{2}-\d{2}$/.test(c.first_payment_date || "")) {
    if (c.payment_scheme === "CUOTAS" && c.installments >= 2) {
      const base = roundTo(total / c.installments, c.currency);
      for (let i = 0; i < c.installments; i += 1) {
        schedule.push({ n: i + 1, date: addMonthsIso(c.first_payment_date, i), amount: i === c.installments - 1 ? roundTo(total - base * (c.installments - 1), c.currency) : base });
      }
    } else {
      schedule.push({ n: 1, date: c.first_payment_date, amount: total });
    }
  }
  return { net, discount, net_after_discount: netAfter, vat_rate: !free && c.vat_applies !== false ? VAT_RATE : 0, vat, total, schedule, over_discount: discount > net };
}

/** Formulario → objeto `commercial` (forma; la validación definitiva es del backend). */
export function buildCommercial(values, { requireAll = false } = {}) {
  const errors = [];
  const modality = Object.hasOwn(MODALITY_LABEL, values.modality) ? values.modality : "MENSUAL";
  const free = modality === "PILOTO_GRATUITO";
  const currency = values.currency === "UF" ? "UF" : "CLP";
  const out = {
    modality, plan_name: trimmed(values.plan_name), currency,
    vat_applies: free ? false : values.vat_applies !== false && values.vat_applies !== "false",
    payment_scheme: free ? "UNICO" : (Object.hasOwn(SCHEME_LABEL, values.payment_scheme) ? values.payment_scheme : (MODALITY_MONTHS[modality] ? "PERIODICO" : "UNICO")),
    first_payment_date: trimmed(values.first_payment_date),
    payment_method: trimmed(values.payment_method),
    payment_terms: trimmed(values.payment_terms),
  };
  if (!free) {
    const net = parseAmount(values.net_amount);
    if (Number.isNaN(net) || (net != null && net <= 0)) errors.push("Valor neto inválido (debe ser mayor que cero; para un piloto sin costo elige «Convenio piloto gratuito»).");
    else if (net != null) out.net_amount = net;
    else if (requireAll) errors.push("Falta el valor neto.");
    const dtype = Object.hasOwn(DISCOUNT_LABEL, values.discount_type) ? values.discount_type : "NINGUNO";
    if (dtype !== "NINGUNO") {
      const dv = parseAmount(values.discount_value);
      if (dv == null || Number.isNaN(dv) || dv < 0 || (dtype === "PORCENTAJE" && dv > 100)) errors.push("Descuento inválido.");
      else out.discount = { type: dtype, value: dv, reason: trimmed(values.discount_reason) };
    }
    if (out.payment_scheme === "CUOTAS") {
      const n = Number(values.installments);
      if (!Number.isInteger(n) || n < 2 || n > 36) errors.push("Cuotas: entre 2 y 36.");
      else out.installments = n;
    }
    if (out.payment_scheme === "PERIODICO") {
      if (!MODALITY_MONTHS[modality]) errors.push("El pago periódico corresponde a contratos mensuales, semestrales o anuales.");
      const day = Number(values.payment_day);
      if (trimmed(values.payment_day) && (!Number.isInteger(day) || day < 1 || day > 28)) errors.push("Día de pago: entre 1 y 28.");
      else if (trimmed(values.payment_day)) out.payment_day = day;
      else if (requireAll) errors.push("Falta el día de pago.");
    } else if (requireAll && !out.first_payment_date) errors.push("Falta la fecha de pago.");
  }
  if (out.first_payment_date && !/^\d{4}-\d{2}-\d{2}$/.test(out.first_payment_date)) errors.push("Fecha de pago inválida.");
  if (requireAll && out.plan_name.length < 2) errors.push("Falta el plan contratado.");
  const calc = computeCommercial(out);
  if (calc.over_discount) errors.push("El descuento no puede superar el valor neto.");
  return { errors, commercial: out, computed: calc };
}

/**
 * Términos del formulario → objeto `terms` del backend. El representante y el
 * domicilio, si se dejan vacíos, se toman de la ficha de la empresa.
 */
export function buildTermsPayload(values, { requireAll = false } = {}) {
  const errors = [];
  const terms = {
    company_address: trimmed(values.company_address),
    representative: {
      name: trimmed(values.rep_name),
      rut: trimmed(values.rep_rut),
      position: trimmed(values.rep_position),
      email: trimmed(values.rep_email).toLowerCase(),
    },
    conditions: trimmed(values.conditions),
  };
  const r = terms.representative;
  if (r.rut && !isValidRut(r.rut)) errors.push("RUT del representante inválido.");
  if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) errors.push("Correo del representante inválido.");
  const k = buildCommercial(values, { requireAll });
  errors.push(...k.errors);
  terms.commercial = k.commercial;
  terms.plan_name = k.commercial.plan_name;
  return { errors, terms };
}

/** Términos guardados → valores de formulario (para editar). */
export function termsToFormValues(t) {
  const terms = t || {};
  const r = terms.representative || {};
  const p = terms.price || {};
  // Contratos anteriores: solo «precio» y «periodicidad».
  const k = terms.commercial || {
    modality: p.period === "ANUAL" ? "ANUAL" : p.period === "UNICO" ? "PILOTO_PAGADO" : "MENSUAL",
    plan_name: terms.plan_name || "", currency: p.currency || "CLP", net_amount: p.amount,
    vat_applies: /iva/i.test(p.taxes || "") || p.amount == null, payment_terms: terms.payment_terms || "",
  };
  const amount = (n) => (n == null || n === "" || (k.modality === "PILOTO_GRATUITO" && !n) ? "" : String(n).replace(".", ","));
  return {
    company_address: terms.company_address || "", rep_name: r.name || "", rep_rut: r.rut ? formatRut(r.rut) : "",
    rep_position: r.position || "", rep_email: r.email || "",
    modality: k.modality || "MENSUAL", plan_name: k.plan_name || terms.plan_name || "", currency: k.currency || "CLP",
    net_amount: amount(k.net_amount), vat_applies: k.vat_applies !== false,
    discount_type: k.discount?.type || "NINGUNO", discount_value: k.discount?.type && k.discount.type !== "NINGUNO" ? amount(k.discount.value) : "",
    discount_reason: k.discount?.reason || "",
    payment_scheme: k.payment_scheme || "", installments: k.installments > 1 ? String(k.installments) : "",
    first_payment_date: k.first_payment_date || "", payment_day: k.payment_day ? String(k.payment_day) : "",
    payment_method: k.payment_method || "", payment_terms: k.payment_terms || terms.payment_terms || "",
    conditions: terms.conditions || "",
  };
}

/** Fecha ISO (AAAA-MM-DD) → dd-mm-aaaa. */
export function formatIsoDate(iso) {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "—";
}

/** Resumen de una línea de las condiciones comerciales. */
export function commercialSummary(k) {
  if (!k) return "—";
  const c = k.computed || computeCommercial(k);
  if (k.modality === "PILOTO_GRATUITO") return `${MODALITY_LABEL[k.modality]} · sin costo`;
  const parts = [MODALITY_LABEL[k.modality] || k.modality, `neto ${formatMoney(c.net_after_discount, k.currency)}`];
  if (c.vat) parts.push(`IVA ${formatMoney(c.vat, k.currency)}`);
  parts.push(`total ${formatMoney(c.total, k.currency)}`);
  if (k.payment_scheme === "CUOTAS") parts.push(`${k.installments} cuotas`);
  if (k.payment_scheme === "PERIODICO" && k.payment_day) parts.push(`pago día ${k.payment_day}`);
  return parts.join(" · ");
}

// ------------------------------------------------------------ ficha de empresa (edición)

export const COMPANY_EDIT_FIELDS = Object.freeze([
  ["legal_name", "Razón social*", 200], ["trade_name", "Nombre comercial*", 120], ["primary_email", "Correo principal*", 160],
  ["business_activity", "Giro", 200], ["address", "Domicilio (calle y número)", 200], ["comuna", "Comuna", 80],
  ["city", "Ciudad", 80], ["region", "Región", 80],
]);

/** Ficha → valores del formulario de edición. */
export function companyToFormValues(c = {}) {
  const rep = (c.representatives || [])[0] || {};
  const con = (c.contacts || [])[0] || {};
  const out = {};
  for (const [k] of COMPANY_EDIT_FIELDS) out[k] = c[k] || "";
  Object.assign(out, {
    rep_name: rep.name || "", rep_rut: rep.rut ? formatRut(rep.rut) : "", rep_position: rep.role || "", rep_email: rep.email || "", rep_phone: rep.phone || "",
    contact_name: con.name || "", contact_email: con.email || "", contact_phone: con.phone || "", notes: c.notes || "",
  });
  return out;
}

/**
 * Formulario de edición → { fields } con SOLO lo que cambió (el RUT de la
 * empresa no es editable). Los representantes y contactos adicionales que no
 * aparecen en el formulario se conservan.
 */
export function buildCompanyUpdate(values, company = {}) {
  const errors = [];
  const fields = {};
  const before = companyToFormValues(company);
  for (const [k] of COMPANY_EDIT_FIELDS) {
    const v = k === "primary_email" ? trimmed(values[k]).toLowerCase() : trimmed(values[k]);
    if (v !== trimmed(before[k])) fields[k] = v;
  }
  if ("legal_name" in fields && fields.legal_name.length < 3) errors.push("Razón social: mínimo 3 caracteres.");
  if ("trade_name" in fields && fields.trade_name.length < 2) errors.push("Nombre comercial: mínimo 2 caracteres.");
  if ("primary_email" in fields && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(fields.primary_email)) errors.push("Correo principal inválido.");
  const person = (p) => Object.fromEntries(Object.entries(p).filter(([, v]) => v));
  const repChanged = ["rep_name", "rep_rut", "rep_position", "rep_email", "rep_phone"].some((k) => trimmed(values[k]) !== trimmed(before[k]));
  if (repChanged) {
    const rest = (company.representatives || []).slice(1);
    const rep = person({ name: trimmed(values.rep_name), rut: trimmed(values.rep_rut), role: trimmed(values.rep_position), email: trimmed(values.rep_email).toLowerCase(), phone: trimmed(values.rep_phone) });
    if (rep.rut && !isValidRut(rep.rut)) errors.push("RUT del representante inválido.");
    if (rep.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rep.email)) errors.push("Correo del representante inválido.");
    if (!rep.name && (rep.rut || rep.role || rep.email || rep.phone)) errors.push("Indica el nombre del representante legal.");
    fields.representatives = rep.name ? [rep, ...rest] : rest;
  }
  const conChanged = ["contact_name", "contact_email", "contact_phone"].some((k) => trimmed(values[k]) !== trimmed(before[k]));
  if (conChanged) {
    const rest = (company.contacts || []).slice(1);
    const con = person({ name: trimmed(values.contact_name), email: trimmed(values.contact_email).toLowerCase(), phone: trimmed(values.contact_phone) });
    if (!con.name && (con.email || con.phone)) errors.push("Indica el nombre del contacto.");
    fields.contacts = con.name ? [con, ...rest] : rest;
  }
  if (trimmed(values.notes) !== trimmed(before.notes)) fields.notes = trimmed(values.notes);
  return { errors, fields };
}

/** Faltantes de la ficha para documentos oficiales (mismo criterio que el servidor). */
export function companyMissingForOfficial(c = {}) {
  const rep = (c.representatives || [])[0] || {};
  const req = [[c.legal_name, "razón social"], [c.rut, "RUT"], [c.address, "domicilio"], [c.comuna, "comuna"], [c.city, "ciudad"], [c.region, "región"], [rep.name, "representante legal"], [rep.rut, "RUT del representante"]];
  return req.filter(([v]) => !trimmed(v)).map(([, l]) => l);
}

export const RENDER_MODE_LABEL = Object.freeze({ OFICIAL: "Oficial", PRUEBA: "De prueba", BORRADOR: "Borrador (vista previa)", MODELO: "Modelo" });
export const TEMPLATE_STATUS_LABEL = Object.freeze({ BORRADOR: "Borrador · sin aprobación", APROBADA: "Aprobada (declaración interna)" });

/** Estado comercial resumido para el indicador superior. */
export function commercialStatus(docStatus, state, testOnly = false) {
  if (testOnly === true) return { tone: "test", label: docStatus === "VIGENTE" && state === "ACTIVE" ? "Contrato de prueba · sin validez contractual" : "Contrato de prueba · habilitación pendiente" };
  if ((docStatus === "VIGENTE" || !docStatus) && state === "ACTIVE") return { tone: "on", label: "Servicio activo" };
  if (["BORRADOR", "PENDIENTE_FIRMA", "PENDIENTE_REVISION", "RECHAZADO"].includes(docStatus)) return { tone: "pending", label: "Habilitación pendiente" };
  if (["VENCIDO", "TERMINADO"].includes(docStatus) || ["EXPIRED", "CANCELLED", "SUSPENDED"].includes(state)) return { tone: "bad", label: "Servicio no habilitado" };
  return { tone: "pending", label: "Habilitación pendiente" };
}

/** Etiqueta del entorno técnico (nunca "pruebas" en producción). */
export function environmentLabel(stage) {
  return stage === "emulator" ? "PRUEBAS · EMULADORES" : "PRODUCCIÓN";
}
