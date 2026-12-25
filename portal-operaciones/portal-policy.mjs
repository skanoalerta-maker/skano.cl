export const REQUIRED_ROLE = "operations_staff";

export function normalizePlate(value = "") {
  return String(value).toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isValidOperationsStaff(claims, profile) {
  return Boolean(
    claims?.staff === true &&
    claims?.staff_role === REQUIRED_ROLE &&
    profile?.role === REQUIRED_ROLE &&
    profile?.status === "active"
  );
}

export function isValidAdmin(adminProfile) {
  return Boolean(
    adminProfile?.active === true &&
    ["admin", "superadmin"].includes(adminProfile?.role)
  );
}

export function isValidInstitutional(userProfile, officerProfile) {
  return Boolean(
    userProfile?.role === "police" &&
    userProfile?.police_verified === true &&
    userProfile?.institutional_status === "approved" &&
    officerProfile?.status === "active" &&
    officerProfile?.verified === true
  );
}

// Funcionario habilitado por SKANO para usar solo el portal web. La ficha
// la entrega el servidor (getPortalOfficerSession); si existe, gobierna el
// acceso de la cuenta: suspendida o revocada no entra por otra vía.
export function isValidPortalOfficer(portalOfficer) {
  return Boolean(portalOfficer?.profile?.uid && portalOfficer.profile.unit_id);
}

export function authorizeOperationsSession(
  claims,
  staffProfile,
  adminProfile,
  userProfile,
  officerProfile,
  portalOfficer = null
) {
  if (isValidOperationsStaff(claims, staffProfile) || isValidAdmin(adminProfile)) return true;
  if (portalOfficer?.profile || portalOfficer?.denied) return isValidPortalOfficer(portalOfficer);
  return isValidInstitutional(userProfile, officerProfile);
}

export function portalOfficerSessionProfile(portalOfficer) {
  const profile = portalOfficer.profile;
  return {
    ...profile,
    role: "portal_officer",
    status: "active",
    is_admin: false,
    is_institutional: true,
    is_portal_officer: true,
    permissions: {
      ...profile.permissions,
      suspicious_vehicles_review: false,
      vehicles_export: false,
      institutional_requests_read: false,
      institutional_requests_review: false,
    },
  };
}

const PORTAL_DENIED_MESSAGES = Object.freeze({
  portal_access_suspended: "Tu acceso al portal está suspendido. Contacta a SKANO.",
  portal_access_revoked: "Tu acceso al portal fue revocado. Contacta a SKANO.",
  portal_email_mismatch: "El correo de tu cuenta no es el autorizado por SKANO.",
  portal_email_not_verified: "Falta verificar tu correo. Usa «¿Olvidaste tu contraseña?» y sigue el enlace que recibirás.",
  portal_unit_inactive: "Tu unidad o institución no está habilitada en el portal. Contacta a SKANO.",
});

export function portalDeniedMessage(portalOfficer) {
  return PORTAL_DENIED_MESSAGES[portalOfficer?.denied?.reason] || "";
}

// Permisos que el administrador general puede otorgar a un funcionario.
export const PORTAL_PERMISSION_OPTIONS = Object.freeze([
  { name: "unit_records", group: "Alcance", label: "Consultar los registros de toda su unidad (solo modifica los propios)" },
  { name: "vehicles_read", group: "Vehículos con encargo", label: "Consultar (policía: encargos activos de todo el país)" },
  { name: "vehicles_create", group: "Vehículos con encargo", label: "Ingresar" },
  { name: "vehicles_publish", group: "Vehículos con encargo", label: "Publicar directamente, sin revisión de SKANO", policeOnly: true },
  { name: "vehicles_edit", group: "Vehículos con encargo", label: "Editar datos y corregir patente (solo registros propios)" },
  { name: "vehicles_deactivate", group: "Vehículos con encargo", label: "Dar de baja (solo registros propios)" },
  { name: "suspicious_vehicles_read", group: "Vehículos sospechosos", label: "Consultar (PDI y Carabineros que ingresan vehículos: aprobados de todo el país)" },
  { name: "suspicious_vehicles_create", group: "Vehículos sospechosos", label: "Ingresar (siempre con revisión de SKANO)" },
  { name: "suspicious_vehicles_edit", group: "Vehículos sospechosos", label: "Editar datos (solo registros propios)" },
  { name: "suspicious_vehicles_deactivate", group: "Vehículos sospechosos", label: "Dar de baja (solo registros propios)" },
]);

export const INSTITUTION_TYPE_OPTIONS = Object.freeze([
  { code: "carabineros", label: "Carabineros", police: true },
  { code: "pdi", label: "PDI", police: true },
  { code: "otra_policial", label: "Otra institución policial", police: true },
  { code: "seguridad_ciudadana", label: "Seguridad Ciudadana", police: false },
  { code: "otra", label: "Otra institución", police: false },
]);

export function isPoliceInstitutionType(code) {
  return INSTITUTION_TYPE_OPTIONS.find(type => type.code === code)?.police === true;
}

// Consulta nacional de encargos activos: solo policía con permiso de
// consulta. El servidor vuelve a validarlo.
export function canConsultNational(profile) {
  if (profile?.is_institutional !== true || profile?.permissions?.vehicles_read !== true) return false;
  if (profile.is_portal_officer === true) return profile.police_institution === true;
  return ![profile.institution_code, profile.institutional_type, profile.institution_type, profile.institution, profile.institutional_role]
    .some(value => /seguridad|municipal/i.test(String(value || "")));
}

// Sospechosos aprobados de todo el país: solo PDI y Carabineros autorizados a
// ingresar vehículos. El servidor vuelve a validarlo.
export function canConsultNationalSuspicious(profile) {
  const permissions = profile?.permissions || {};
  if (profile?.is_institutional !== true || permissions.suspicious_vehicles_read !== true) return false;
  if (permissions.vehicles_create !== true && permissions.suspicious_vehicles_create !== true) return false;
  if (profile.is_portal_officer === true) return ["carabineros", "pdi"].includes(profile.institution_type);
  return canConsultNational(profile);
}

// Los funcionarios solo gestionan los registros que ellos ingresaron.
export function isOwnRecord(item, uid) {
  return Boolean(uid) && item?.consult_only !== true && item?.submitted_by_uid === uid;
}

export function canCorrectPlate(item, kind, profile, uid) {
  if (isSuperadmin(profile)) return true;
  if (profile?.is_institutional !== true || !isOwnRecord(item, uid)) return false;
  if (profile.is_portal_officer === true) {
    if (profile.police_institution !== true) return false;
    if (profile.permissions?.[kind === "stolen" ? "vehicles_edit" : "suspicious_vehicles_edit"] !== true) return false;
    return item.status === "pending_review" ||
      (item.status === "approved" && kind === "stolen" && profile.permissions.vehicles_publish === true);
  }
  return item.status === "pending_review" && canConsultNational(profile) && profile.permissions?.vehicles_create === true;
}

export function defaultPortalPermissions(institutionType) {
  const police = isPoliceInstitutionType(institutionType);
  return Object.fromEntries(PORTAL_PERMISSION_OPTIONS.map(option => [
    option.name,
    option.policeOnly || option.name === "unit_records" ? police : true,
  ]));
}

export function hasPermission(profile, permission) {
  if (profile?.is_admin === true) {
    return true;
  }

  return profile?.permissions?.[permission] === true;
}

export function visibleSections(profile) {
  return {
    createVehicle: hasPermission(profile, "vehicles_create"),
    deactivateVehicle: hasPermission(profile, "vehicles_deactivate"),
    exportVehicles: hasPermission(profile, "vehicles_export"),
    readRequests: hasPermission(profile, "institutional_requests_read"),
    reviewRequests: hasPermission(profile, "institutional_requests_review"),
    readSuspicious: hasPermission(profile, "suspicious_vehicles_read"),
    createSuspicious: hasPermission(profile, "suspicious_vehicles_create"),
    reviewSuspicious: hasPermission(profile, "suspicious_vehicles_review"),
    deactivateSuspicious: hasPermission(
      profile,
      "suspicious_vehicles_deactivate"
    ),
  };
}

export function validatedEvidencePaths(item = {}) {
  const paths = Array.isArray(item.evidence_storage_paths)
    ? item.evidence_storage_paths.filter(
        path => typeof path === "string"
      )
    : [];

  // Las fotos de funcionarios del portal pertenecen a su unidad.
  const owner = /^portal_[A-Za-z0-9_-]{1,128}$/.test(item.evidence_owner || "")
    ? item.evidence_owner
    : item.submitted_by_uid;

  const prefix =
    `institutional_vehicle_submissions/${owner}/${item.id}/evidence/`;

  const allowed = new Set(
    [1, 2, 3].map(
      number => `${prefix}photo_${number}.jpg`
    )
  );

  if (
    !paths.length ||
    paths.length > 3 ||
    new Set(paths).size !== paths.length
  ) {
    return [];
  }

  if (paths.some(path => !allowed.has(path))) {
    return [];
  }

  if (item.evidence_count !== paths.length) {
    return [];
  }

  if (item.primary_evidence_storage_path !== paths[0]) {
    return [];
  }

  return paths;
}
/* =========================================================
   TIPOS DE VEHÍCULO Y FORMATOS DE PPU
   Espejo de functions/institutional/plate_format.js (backend).
   El backend vuelve a validar todo: esto solo guía al usuario.
   ========================================================= */

const CURRENT_LETTERS = "BCDFGHJKLPRSTVWXYZ";

export const PLATE_FORMATS = Object.freeze([
  { name: "vehicle_current", label: "Vehículo actual (LLLL·NN)", regex: /^[A-Z]{4}[0-9]{2}$/, currentAlphabet: true },
  { name: "vehicle_legacy", label: "Vehículo antiguo (LL·NNNN)", regex: /^[A-Z]{2}[0-9]{4}$/, currentAlphabet: false },
  { name: "motorcycle_current", label: "Motocicleta actual (LLL·NN)", regex: /^[A-Z]{3}[0-9]{2}$/, currentAlphabet: true },
  { name: "motorcycle_legacy", label: "Motocicleta antigua (LL·NNN)", regex: /^[A-Z]{2}[0-9]{3}$/, currentAlphabet: false },
  { name: "vehicle_future", label: "Vehículo nueva serie 2026 (LLLLL·N)", regex: /^[A-Z]{5}[0-9]$/, currentAlphabet: false },
  { name: "motorcycle_future", label: "Motocicleta nueva serie 2026 (LLLL·N)", regex: /^[A-Z]{4}[0-9]$/, currentAlphabet: false },
  { name: "trailer", label: "Remolque / rampla (LLL·NNN)", regex: /^[A-Z]{3}[0-9]{3}$/, currentAlphabet: false },
]);

const VEHICLE_FORMATS = ["vehicle_current", "vehicle_legacy", "vehicle_future"];
const MOTORCYCLE_FORMATS = ["motorcycle_current", "motorcycle_legacy", "motorcycle_future"];
const TRAILER_FORMATS = [...VEHICLE_FORMATS, "trailer"];

export const VEHICLE_TYPES = Object.freeze([
  { code: "auto", label: "Automóvil / camioneta", formats: VEHICLE_FORMATS },
  { code: "moto", label: "Motocicleta", formats: MOTORCYCLE_FORMATS },
  { code: "camion", label: "Camión", formats: VEHICLE_FORMATS },
  { code: "bus", label: "Bus / minibús", formats: VEHICLE_FORMATS },
  { code: "rampla", label: "Rampla / remolque / semirremolque", formats: TRAILER_FORMATS },
  { code: "tractor", label: "Tractor / maquinaria", formats: TRAILER_FORMATS },
  { code: "otro", label: "Otro", formats: null },
]);

const VEHICLE_TYPE_ALIASES = Object.freeze({
  auto: "auto", automovil: "auto", "automóvil": "auto", camioneta: "auto", station: "auto", jeep: "auto", suv: "auto", furgon: "auto", "furgón": "auto",
  moto: "moto", motocicleta: "moto", motoneta: "moto", scooter: "moto", cuatrimoto: "moto",
  camion: "camion", "camión": "camion", tracto: "camion", tractocamion: "camion", "tractocamión": "camion",
  bus: "bus", minibus: "bus", "minibús": "bus", microbus: "bus", "microbús": "bus",
  rampla: "rampla", remolque: "rampla", semirremolque: "rampla", carro: "rampla",
  tractor: "tractor", maquinaria: "tractor", retroexcavadora: "tractor",
  otro: "otro",
});

export function normalizeVehicleType(value = "") {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return "";
  if (VEHICLE_TYPE_ALIASES[raw]) return VEHICLE_TYPE_ALIASES[raw];
  return VEHICLE_TYPE_ALIASES[raw.split(/[\s/,-]+/)[0]] || "";
}

export function vehicleTypeLabel(code) {
  return VEHICLE_TYPES.find(type => type.code === code)?.label || "";
}

export function plateFormats(value) {
  const plate = normalizePlate(value).replace(/CHILE/g, "");
  return PLATE_FORMATS.filter(format => {
    if (!format.regex.test(plate)) return false;
    if (!format.currentAlphabet) return true;
    return [...plate.replace(/[0-9]/g, "")].every(letter => CURRENT_LETTERS.includes(letter));
  });
}

export function isPlateValidForType(value, vehicleType) {
  const formats = plateFormats(value).map(format => format.name);
  if (!formats.length) return false;
  const info = VEHICLE_TYPES.find(type => type.code === vehicleType);
  if (!info || !info.formats) return true;
  return formats.some(name => info.formats.includes(name));
}

// Variantes que solo intercambian O <-> 0. Nunca corrige sola: muestra
// sugerencias para que la persona elija.
export function plateCorrectionCandidates(value, vehicleType = "") {
  const plate = normalizePlate(value).replace(/CHILE/g, "");
  const positions = [...plate].map((char, index) => (char === "O" || char === "0" ? index : -1)).filter(index => index >= 0);
  if (!positions.length || positions.length > 6) return [];

  const result = [];
  for (let mask = 1; mask < (1 << positions.length); mask++) {
    const chars = [...plate];
    let changes = 0;
    positions.forEach((position, bit) => {
      if ((mask >> bit) & 1) {
        chars[position] = chars[position] === "O" ? "0" : "O";
        changes++;
      }
    });
    const candidate = chars.join("");
    if (!plateFormats(candidate).length) continue;
    if (vehicleType && !isPlateValidForType(candidate, vehicleType)) continue;
    result.push({ plate: candidate, changes });
  }
  return result.sort((a, b) => a.changes - b.changes || a.plate.localeCompare(b.plate)).map(item => item.plate);
}

// Filtro por tipo. Muchos encargos antiguos o externos no guardan el tipo:
// se incluyen si su patente corresponde a ese tipo, en vez de ocultarlos.
const CAR_BODY = /^(sedan|sed[áa]n|hatch|hatchback|coupe|coup[ée]|pick|pickup|van|minivan|citycar|convertible|crossover)$/;

export function matchesVehicleType(item, typeFilter) {
  if (!typeFilter || typeFilter === "all") return true;
  const known = normalizeVehicleType(item?.vehicle_type) || normalizeVehicleType(item?.type || item?.tipo);
  if (known) return known === typeFilter;
  const body = String(item?.type || item?.tipo || "").trim().toLowerCase().split(/[\s/,-]+/)[0];
  if (CAR_BODY.test(body)) return typeFilter === "auto";
  // Motos registradas con un cero de relleno (ABC012 por ABC12) y sin tipo.
  if (typeFilter === "moto" && /^[A-Z]{3}0[0-9]{2}$/.test(normalizePlate(item?.plate || item?.observed_plate))) return true;
  return typeFilter !== "otro" && isPlateValidForType(item?.plate || item?.plate_normalized || item?.observed_plate || item?.id, typeFilter);
}

// Tipo para mostrar: varios encargos solo guardan vehicle_type.
export function vehicleTypeText(item) {
  const written = String(item?.type || item?.tipo || "").trim();
  return written || vehicleTypeLabel(normalizeVehicleType(item?.vehicle_type)) || String(item?.vehicle_type || "").trim();
}

// Busca por patente, marca o modelo, sin importar guiones, espacios ni tildes.
export function matchesVehicleSearch(item, value) {
  const clean = text => normalizePlate(String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
  const term = clean(value);
  if (!term) return true;
  const plate = clean(item?.plate || item?.plate_normalized || item?.id);
  const name = clean([item?.brand || item?.marca, item?.model || item?.modelo].filter(Boolean).join(" "));
  return plate.includes(term) || name.includes(term);
}

// Límites de un día según el reloj de quien consulta (no en hora UTC).
export function localDayRange(from, to) {
  const at = (day, time) => (day ? new Date(`${day}T${time}`).getTime() : null);
  return { fromMs: at(from, "00:00:00.000"), toMs: at(to, "23:59:59.999") };
}

// Mensaje de validación de PPU según tipo (o "" si es válida).
export function plateValidationMessage(value, vehicleType) {
  const plate = normalizePlate(value);
  if (!vehicleType) return "Selecciona el tipo de vehículo.";
  if (isPlateValidForType(plate, vehicleType)) return "";
  const suggestions = plateCorrectionCandidates(plate, vehicleType);
  return suggestions.length
    ? `La PPU ${plate} no coincide con el formato habitual de ${vehicleTypeLabel(vehicleType)}. ¿Quisiste decir ${suggestions.join(" o ")}? (revisa O y 0). Si la patente es correcta, confírmalo.`
    : `La PPU ${plate} no coincide con el formato habitual de ${vehicleTypeLabel(vehicleType)}. Si la patente es correcta (especial, provisoria o nueva serie), confírmalo.`;
}

export function isSuperadmin(profile) {
  return profile?.is_admin === true && profile?.role === "superadmin";
}
