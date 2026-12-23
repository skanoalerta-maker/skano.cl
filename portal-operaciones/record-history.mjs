/* =========================================================
   SKANO · HISTORIAL Y FOTOGRAFÍAS DE UN EXPEDIENTE
   El historial lo arma el servidor desde la auditoría: quién,
   de qué unidad, cuándo y qué cambió.
   ========================================================= */

const ACTION_LABELS = Object.freeze({
  STOLEN_CREATE: "Ingresó el encargo",
  STOLEN_CREATE_PUBLISHED: "Ingresó y publicó el encargo",
  STOLEN_APPROVE: "Aprobó el encargo",
  STOLEN_REJECT: "Rechazó el encargo",
  STOLEN_CLOSE: "Dio de baja el encargo",
  SUSPICIOUS_CREATE: "Ingresó el antecedente",
  SUSPICIOUS_APPROVE: "Aprobó el antecedente",
  SUSPICIOUS_REJECT: "Rechazó el antecedente",
  SUSPICIOUS_CLOSE: "Dio de baja el antecedente",
  INSTITUTIONAL_RECORD_UPDATE: "Modificó datos",
  PLATE_CORRECTION: "Corrigió la patente",
  MUNICIPAL_ACCESS_GRANTED: "Autorizó a Seguridad Ciudadana",
  MUNICIPAL_ACCESS_REVOKED: "Retiró el acceso de Seguridad Ciudadana",
});

const FIELD_LABELS = Object.freeze({
  plate: "Patente", brand: "Marca", model: "Modelo", year: "Año", color: "Color", vin: "VIN",
  chassis_number: "N° de chasis", engine_number: "N° de motor", region: "Región", commune: "Comuna",
  observation_place: "Lugar", institutional_reference: "Referencia", observations: "Observaciones",
  vehicle_characteristics: "Características", modus_operandi_category: "Categoría modus operandi",
  modus_operandi_description: "Modus operandi",
});

export function formatDateTime(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "Fecha no informada";
  return new Intl.DateTimeFormat("es-CL", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function actorLabel(actor = {}) {
  const person = [actor.rank, actor.name].filter(Boolean).join(" ") || "No informado";
  const origin = [actor.institution, actor.unit].filter(Boolean).join(", ");
  return origin ? `${person} (${origin})` : person;
}

export function changeLines(changes) {
  const show = value => (value === null || value === undefined || value === "" ? "vacío" : String(value));
  return Object.entries(changes || {}).map(([field, change]) =>
    `${FIELD_LABELS[field] || field}: ${show(change?.from)} → ${show(change?.to)}`);
}

export function historyItem({ title, actor, at, lines = [] }) {
  const item = document.createElement("li");
  const heading = document.createElement("strong");
  heading.textContent = title;
  const who = document.createElement("span");
  who.textContent = actorLabel(actor);
  const time = document.createElement("time");
  time.textContent = formatDateTime(at);
  item.append(heading, who, time);
  lines.filter(Boolean).forEach(text => {
    const line = document.createElement("p");
    line.textContent = text;
    item.append(line);
  });
  return item;
}

export async function renderRecordHistory({ id, container, callables }) {
  const section = document.createElement("section");
  section.className = "record-history";
  const title = document.createElement("h3");
  title.textContent = "Historial del registro";
  const status = document.createElement("p");
  status.className = "form-note";
  status.textContent = "Cargando historial…";
  section.append(title, status);
  container.append(section);
  try {
    const response = await callables.recordHistory({ id });
    const entries = response.data?.entries || [];
    const list = document.createElement("ol");
    list.className = "history-list";
    list.append(...entries.map(entry => historyItem({
      title: ACTION_LABELS[entry.action] || entry.action,
      actor: entry.actor,
      at: entry.at,
      lines: [...changeLines(entry.changes), entry.reason ? `Motivo: ${entry.reason}` : ""],
    })));
    status.replaceWith(list);
  } catch (error) {
    console.warn("[SKANO:record-history]", error?.code || "unknown");
    status.textContent = "No fue posible cargar el historial. Cierra y vuelve a abrir el expediente.";
  }
}

export async function renderUnitEvidence({ paths, container, loadBlob }) {
  if (!paths.length) return;
  const section = document.createElement("section");
  section.className = "unit-evidence";
  const title = document.createElement("h3");
  title.textContent = "Evidencia fotográfica";
  const status = document.createElement("p");
  status.className = "form-note";
  status.textContent = "Cargando fotografías…";
  section.append(title, status);
  container.append(section);
  try {
    const blobs = await Promise.all(paths.map(loadBlob));
    const gallery = document.createElement("div");
    gallery.className = "unit-evidence-grid";
    gallery.append(...blobs.map((blob, index) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";
      const image = document.createElement("img");
      image.src = url;
      image.alt = `Fotografía ${index + 1} del vehículo`;
      link.append(image);
      return link;
    }));
    status.replaceWith(gallery);
  } catch (error) {
    console.warn("[SKANO:unit-evidence]", error?.code || "unknown");
    status.textContent = "No fue posible cargar las fotografías.";
  }
}
