import test from "node:test";
import assert from "node:assert/strict";
import { normalizePlate, validatedEvidencePaths, visibleSections } from "./portal-policy.mjs";

test("normaliza PPU sin crear una convención paralela", () => {
  assert.equal(normalizePlate("AB-CD-12"), "ABCD12");
  assert.equal(normalizePlate("ab cd 12"), "ABCD12");
});

test("visibilidad del módulo exige permisos específicos", () => {
  const hidden = visibleSections({ permissions: {} });
  assert.equal(hidden.readSuspicious, false);
  assert.equal(hidden.createSuspicious, false);
  const visible = visibleSections({ permissions: {
    suspicious_vehicles_read: true,
    suspicious_vehicles_create: true,
    suspicious_vehicles_review: true,
    suspicious_vehicles_deactivate: true,
  } });
  assert.equal(visible.readSuspicious, true);
  assert.equal(visible.createSuspicious, true);
  assert.equal(visible.reviewSuspicious, true);
  assert.equal(visible.deactivateSuspicious, true);
});

test("administrador conserva acceso global", () => {
  assert.equal(visibleSections({ is_admin: true }).readSuspicious, true);
});

test("evidencia exige UID, submission, nombres exactos, count, principal y paths únicos", () => {
  const base = "institutional_vehicle_submissions/user-a/submission-a/evidence/";
  const valid = {
    id: "submission-a",
    submitted_by_uid: "user-a",
    evidence_storage_paths: [`${base}photo_1.jpg`, `${base}photo_2.jpg`],
    primary_evidence_storage_path: `${base}photo_1.jpg`,
    evidence_count: 2,
  };
  assert.deepEqual(validatedEvidencePaths(valid), valid.evidence_storage_paths);
  assert.deepEqual(validatedEvidencePaths({ ...valid, evidence_count: 1 }), []);
  assert.deepEqual(validatedEvidencePaths({ ...valid, primary_evidence_storage_path: `${base}photo_2.jpg` }), []);
  assert.deepEqual(validatedEvidencePaths({ ...valid, evidence_storage_paths: [`${base}photo_1.jpg`, `${base}photo_1.jpg`] }), []);
  assert.deepEqual(validatedEvidencePaths({ ...valid, evidence_storage_paths: ["institutional_vehicle_submissions/user-b/submission-a/evidence/photo_1.jpg"], evidence_count: 1 }), []);
  assert.deepEqual(validatedEvidencePaths({ id: "historical", submitted_by_uid: "user-a" }), []);
});

import {
  isPlateValidForType,
  plateCorrectionCandidates,
  plateValidationMessage,
  normalizeVehicleType,
  isSuperadmin,
} from "./portal-policy.mjs";

test("PPU según tipo de vehículo (autos, motos, ramplas)", () => {
  assert.equal(isPlateValidForType("BCDF12", "auto"), true);
  assert.equal(isPlateValidForType("BCD12", "moto"), true);
  assert.equal(isPlateValidForType("BCDF12", "moto"), false);
  assert.equal(isPlateValidForType("BCD123", "rampla"), true);
  assert.equal(normalizeVehicleType("Camión"), "camion");
});

test("sugiere correcciones O/0 sin aplicarlas", () => {
  assert.deepEqual(plateCorrectionCandidates("BCO12", "moto"), ["BC012"]);
  assert.match(plateValidationMessage("BCO12", "moto"), /BC012/);
  assert.equal(plateValidationMessage("BC012", "moto"), "");
  assert.match(plateValidationMessage("BC012", ""), /tipo de vehículo/);
});

test("SUPERADMIN solo con rol superadmin activo", () => {
  assert.equal(isSuperadmin({ is_admin: true, role: "superadmin" }), true);
  assert.equal(isSuperadmin({ is_admin: true, role: "admin" }), false);
  assert.equal(isSuperadmin({ role: "superadmin" }), false);
});

test("formatos 2026 y patentes fuera de formato piden confirmación (no se rechazan)", () => {
  assert.equal(isPlateValidForType("BBBBB0", "auto"), true);
  assert.equal(isPlateValidForType("BBBB0", "moto"), true);
  assert.match(plateValidationMessage("CD1234", "moto"), /confírmalo/);
});

import {
  authorizeOperationsSession,
  portalOfficerSessionProfile,
  portalDeniedMessage,
  defaultPortalPermissions,
} from "./portal-policy.mjs";

const POLICE_USER = { role: "police", police_verified: true, institutional_status: "approved" };
const POLICE_OFFICER = { status: "active", verified: true };

test("funcionario del portal: entra con su ficha y sin permisos de SKANO", () => {
  const portal = { profile: { uid: "u1", unit_id: "n1", permissions: { vehicles_read: true, vehicles_export: true, suspicious_vehicles_review: true } }, denied: null };
  assert.equal(authorizeOperationsSession({}, null, null, null, null, portal), true);
  const profile = portalOfficerSessionProfile(portal);
  assert.equal(profile.is_admin, false);
  assert.equal(profile.is_portal_officer, true);
  assert.equal(profile.permissions.vehicles_read, true);
  assert.equal(profile.permissions.vehicles_export, false);
  assert.equal(profile.permissions.suspicious_vehicles_review, false);
});

test("acceso suspendido o revocado no entra por la acreditación de la app", () => {
  const denied = { profile: null, denied: { reason: "portal_access_revoked" } };
  assert.equal(authorizeOperationsSession({}, null, null, POLICE_USER, POLICE_OFFICER, denied), false);
  assert.match(portalDeniedMessage(denied), /revocado/);
  assert.equal(portalDeniedMessage(null), "");
});

test("los accesos existentes no cambian", () => {
  assert.equal(authorizeOperationsSession({}, null, null, POLICE_USER, POLICE_OFFICER), true);
  assert.equal(authorizeOperationsSession({}, null, { active: true, role: "admin" }, null, null, null), true);
  assert.equal(authorizeOperationsSession({}, null, null, null, null, null), false);
});

test("permisos sugeridos: Seguridad Ciudadana sin publicación directa ni alcance de unidad", () => {
  assert.equal(defaultPortalPermissions("pdi").vehicles_publish, true);
  assert.equal(defaultPortalPermissions("seguridad_ciudadana").vehicles_publish, false);
  assert.equal(defaultPortalPermissions("seguridad_ciudadana").unit_records, false);
});

import { canConsultNational, canCorrectPlate, isOwnRecord } from "./portal-policy.mjs";

const PORTAL_POLICE = {
  is_institutional: true, is_portal_officer: true, police_institution: true,
  permissions: { vehicles_read: true, vehicles_edit: true, vehicles_publish: true, suspicious_vehicles_edit: true },
};

test("consulta nacional: solo policía con permiso; nunca Seguridad Ciudadana", () => {
  assert.equal(canConsultNational(PORTAL_POLICE), true);
  assert.equal(canConsultNational({ ...PORTAL_POLICE, police_institution: false }), false);
  assert.equal(canConsultNational({ ...PORTAL_POLICE, permissions: {} }), false);
  const app = { is_institutional: true, permissions: { vehicles_read: true } };
  assert.equal(canConsultNational({ ...app, institution: "PDI" }), true);
  assert.equal(canConsultNational({ ...app, institution: "Seguridad Ciudadana La Serena" }), false);
  assert.equal(canConsultNational({ is_admin: true, role: "superadmin" }), false);
});

test("corregir patente: SUPERADMIN siempre; policía solo lo propio y según permisos", () => {
  const own = { submitted_by_uid: "u1", status: "approved" };
  assert.equal(canCorrectPlate({ submitted_by_uid: "x" }, "stolen", { is_admin: true, role: "superadmin" }, "root"), true);
  assert.equal(canCorrectPlate(own, "stolen", PORTAL_POLICE, "u1"), true);
  assert.equal(canCorrectPlate(own, "stolen", PORTAL_POLICE, "u2"), false);
  assert.equal(canCorrectPlate(own, "suspicious", PORTAL_POLICE, "u1"), false);
  assert.equal(canCorrectPlate({ ...own, status: "pending_review" }, "suspicious", PORTAL_POLICE, "u1"), true);
  assert.equal(canCorrectPlate({ ...own, status: "closed" }, "stolen", PORTAL_POLICE, "u1"), false);
  assert.equal(canCorrectPlate(own, "stolen", { ...PORTAL_POLICE, police_institution: false }, "u1"), false);
  assert.equal(isOwnRecord({ ...own, consult_only: true }, "u1"), false);
  assert.equal(isOwnRecord({}, undefined), false);
});

import { matchesVehicleType, matchesVehicleSearch, localDayRange } from "./portal-policy.mjs";

test("filtro por tipo: incluye encargos sin tipo cuando la patente corresponde", () => {
  assert.equal(matchesVehicleType({ plate: "BCD12" }, "moto"), true);
  assert.equal(matchesVehicleType({ plate: "BCD12" }, "auto"), false);
  assert.equal(matchesVehicleType({ plate: "BBCC10", type: "SEDAN" }, "auto"), true);
  assert.equal(matchesVehicleType({ plate: "BBCC10", type: "SEDAN" }, "camion"), false);
  assert.equal(matchesVehicleType({ plate: "BBCC10", type: "SUV" }, "auto"), true);
  assert.equal(matchesVehicleType({ plate: "BBCC10", type: "Camión" }, "auto"), false);
  assert.equal(matchesVehicleType({ plate: "MGS84", vehicle_type: "moto" }, "moto"), true);
  assert.equal(matchesVehicleType({ plate: "BBCC10" }, "otro"), false);
  assert.equal(matchesVehicleType({ plate: "BBCC10" }, "all"), true);
});

test("búsqueda por patente, marca o modelo", () => {
  const item = { plate: "BBCC10", brand: "Citroën", model: "C4 Cactus" };
  for (const text of ["bb-cc-10", "CC1", "citroen", "c4 cactus", ""]) assert.equal(matchesVehicleSearch(item, text), true, text);
  assert.equal(matchesVehicleSearch(item, "honda"), false);
});

test("fechas: el día completo en hora local", () => {
  const { fromMs, toMs } = localDayRange("2026-12-24", "2026-12-24");
  const night = new Date(2026, 11, 24, 23, 30).getTime();
  assert.ok(night >= fromMs && night <= toMs);
  assert.deepEqual(localDayRange("", ""), { fromMs: null, toMs: null });
});

test("sospechosos nacionales: solo PDI y Carabineros que ingresan vehículos", async () => {
  const { canConsultNationalSuspicious: can } = await import("./portal-policy.mjs");
  const manager = { suspicious_vehicles_read: true, vehicles_read: true, suspicious_vehicles_create: true };
  const reader = { suspicious_vehicles_read: true, vehicles_read: true };
  const portal = (institution_type, permissions) => ({ is_institutional: true, is_portal_officer: true, police_institution: true, institution_type, permissions });
  assert.equal(can(portal("pdi", manager)), true);
  assert.equal(can(portal("carabineros", manager)), true);
  assert.equal(can(portal("pdi", reader)), false);
  assert.equal(can(portal("pdi", { vehicles_read: true, vehicles_create: true })), false);
  assert.equal(can(portal("otra_policial", manager)), false);
  assert.equal(can(portal("seguridad_ciudadana", manager)), false);
  const app = (institution, permissions) => ({ is_institutional: true, institution, permissions });
  assert.equal(can(app("Carabineros de Chile", manager)), true);
  assert.equal(can(app("Carabineros de Chile", reader)), false);
  assert.equal(can(app("Seguridad Ciudadana", manager)), false);
  assert.equal(can({ is_admin: true, role: "superadmin", permissions: manager }), false);
});

test("motos con cero de relleno y sin tipo aparecen en el filtro; el tipo se muestra desde vehicle_type", async () => {
  const { matchesVehicleType, vehicleTypeText } = await import("./portal-policy.mjs");
  assert.equal(matchesVehicleType({ plate: "MJW025" }, "moto"), true);
  assert.equal(matchesVehicleType({ plate: "MJW125" }, "moto"), false);
  assert.equal(matchesVehicleType({ plate: "MJW025", type: "Rampla" }, "moto"), false);
  assert.equal(vehicleTypeText({ vehicle_type: "AUTOMÓVIL" }), "Automóvil / camioneta");
  assert.equal(vehicleTypeText({ type: "SUV", vehicle_type: "auto" }), "SUV");
  assert.equal(vehicleTypeText({}), "");
});
