import test from "node:test";
import assert from "node:assert/strict";
import * as C from "./admin-core.mjs";

test("guardia de entorno: solo hosts locales de prueba", () => {
  for (const h of ["localhost", "127.0.0.1", "LOCALHOST"]) assert.equal(C.isTestHost(h), true);
  for (const h of ["www.skano.cl", "skano.cl", "skano-app-e734d.web.app", "", undefined]) assert.equal(C.isTestHost(h), false);
  assert.equal(C.TEST_ENV, undefined, "la configuración vive solo en ../judicial-env.mjs");
});

test("RUT: validación y formato", () => {
  assert.equal(C.isValidRut("76.086.428-5"), true);
  assert.equal(C.isValidRut("76086428-4"), false);
  assert.equal(C.formatRut("76086428-5"), "76.086.428-5");
  assert.equal(C.formatRut("1111111-K".replace("K", C.rutCheckDigit("1111111"))), `1.111.111-${C.rutCheckDigit("1111111")}`);
});

test("cupos: porcentaje y nivel", () => {
  assert.equal(C.quotaPercent(50, 100), 50);
  assert.equal(C.quotaPercent(0, 0), 0);
  assert.equal(C.quotaLevel(95, 100), "high");
  assert.equal(C.quotaLevel(120, 100), "over");
  assert.equal(C.quotaPercent(120, 100), 100);
});

test("payload de empresa: validaciones", () => {
  const bad = C.buildCompanyPayload({ legal_name: "A", trade_name: "", rut: "1-1", primary_email: "x" });
  assert.equal(bad.errors.length, 4);
  const ok = C.buildCompanyPayload({ legal_name: "Cobranzas SpA", trade_name: "Cobranzas", rut: "76.086.428-5", primary_email: " A@B.CL ", rep_name: "Rep" });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.payload.primary_email, "a@b.cl");
  assert.equal(ok.payload.representatives.length, 1);
});

test("payload de contrato: duración, fechas y módulos", () => {
  const ok = C.buildContractPayload({ company_id: "x-1", starts_at: "2026-12-01", duration: "6", judicial_enabled: true, judicial_quota: "1.500", theft_enabled: false, theft_quota: "0" });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.payload.months, 6);
  assert.equal(ok.payload.modules.judicial.quota, 1500);
  assert.equal("detection_alerts_enabled" in ok.payload, false, "el panel nunca envía alertas por detección");
  const custom = C.buildContractPayload({ company_id: "x", starts_at: "2026-12-01", duration: "custom", ends_at: "2026-11-01", judicial_enabled: true, judicial_quota: 1 });
  assert.ok(custom.errors.includes("La fecha de término debe ser posterior al inicio."));
  const none = C.buildContractPayload({ company_id: "x", starts_at: "2026-12-01", duration: "3" });
  assert.ok(none.errors.includes("Activa al menos un módulo."));
  const zero = C.buildContractPayload({ company_id: "x", starts_at: "2026-12-01", duration: "3", judicial_enabled: "on", judicial_quota: "0" });
  assert.ok(zero.errors.some((e) => e.includes("cupo 0")));
});

test("mensajes de error legibles", () => {
  assert.equal(C.errorMessage({ details: { reason: "legal-basis-pending" } }), "Bloqueado hasta resolver la base legal (sección 21).");
  assert.equal(C.errorMessage({ message: "Ya existe una empresa con ese RUT." }), "Ya existe una empresa con ese RUT.");
  assert.equal(C.errorMessage({}), "Error interno. Intenta nuevamente.");
});

test("enlace de invitación recortado al mostrar", () => {
  const shown = C.inviteLinkForDisplay("http://127.0.0.1:8088/empresas/portal/invitacion/#t=ABCDEFGHIJKLMNOP");
  assert.ok(shown.endsWith("#t=ABCDEF…"));
});

test("fechas en zona horaria de Chile", () => {
  assert.equal(C.formatDate(Date.UTC(2026, 10, 20, 15)), "20-11-2026");
  assert.equal(C.formatDate(null), "—");
});

test("eventos de contrato en español", () => {
  assert.equal(C.contractEventLabel("QUOTA_INCREASE"), "Ampliación de cupo");
  assert.equal(C.contractEventLabel("STATUS_CANCELLED"), "Contrato cancelado");
});

test("errores de conectividad se distinguen de errores del servidor", () => {
  assert.equal(C.errorMessage({ code: "functions/internal", message: "internal" }), C.CONNECTIVITY_TEXT);
  assert.equal(C.errorMessage({ code: "functions/unavailable", message: "x" }), C.CONNECTIVITY_TEXT);
  assert.equal(C.errorMessage({ code: "functions/internal", message: "Error interno.", details: { reason: "internal" } }), "Error interno. Intenta nuevamente.");
});

test("enlace de invitación: se adapta al dominio del mismo entorno (antes del DNS)", () => {
  const hosts = ["empresas.skano.cl", "skano-judicial-prd.web.app"];
  const url = "https://empresas.skano.cl/portal/invitacion/#t=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd";
  assert.equal(C.localizeInviteUrl(url, "https://skano-judicial-prd.web.app", hosts),
    "https://skano-judicial-prd.web.app/portal/invitacion/#t=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd");
  assert.equal(C.localizeInviteUrl(url, "https://empresas.skano.cl", hosts), url, "mismo dominio: sin cambios");
  assert.equal(C.localizeInviteUrl(url, "https://otro-sitio.web.app", hosts), url, "dominio ajeno al entorno: sin cambios");
  assert.equal(C.localizeInviteUrl("https://malicioso.example/portal/#t=x", "https://skano-judicial-prd.web.app", hosts), "https://malicioso.example/portal/#t=x");
  assert.equal(C.localizeInviteUrl(url, "http://127.0.0.1:8088", []), url, "emulador: sin cambios");
  assert.equal(C.localizeInviteUrl("", "https://skano-judicial-prd.web.app", hosts), "");
  assert.equal(C.localizeInviteUrl("no-es-url", "https://skano-judicial-prd.web.app", hosts), "no-es-url");
});

test("contrato firmable: términos, estados y entorno", () => {
  const ok = C.buildTermsPayload({ rep_name: "Persona Ficticia", rep_rut: "12.345.678-5", rep_email: "Rep@Ejemplo.cl", modality: "MENSUAL", plan_name: "Plan Prueba", net_amount: "150.000", currency: "CLP", payment_scheme: "PERIODICO", payment_day: "5" }, { requireAll: true });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.terms.commercial.net_amount, 150000);
  assert.equal(ok.terms.representative.email, "rep@ejemplo.cl");
  const uf = C.buildTermsPayload({ modality: "ANUAL", net_amount: "12,5", currency: "UF" });
  assert.equal(uf.terms.commercial.net_amount, 12.5);
  const missing = C.buildTermsPayload({ modality: "MENSUAL" }, { requireAll: true });
  assert.ok(missing.errors.length >= 3);
  assert.equal("net_amount" in C.buildTermsPayload({}).terms.commercial, false);
  assert.ok(C.buildTermsPayload({ rep_rut: "12.345.678-9" }).errors.some((e) => /RUT/.test(e)));
  const back = C.termsToFormValues(ok.terms);
  assert.equal(back.rep_name, "Persona Ficticia");
  assert.equal(back.net_amount, "150000");
  assert.equal(back.payment_day, "5");
  // contrato anterior (solo precio) se edita como condiciones comerciales
  const legacy = C.termsToFormValues({ plan_name: "Plan X", price: { amount: 100000, currency: "CLP", period: "ANUAL", taxes: "+ IVA" } });
  assert.equal(legacy.modality, "ANUAL");
  assert.equal(legacy.net_amount, "100000");
  assert.equal(C.environmentLabel("production"), "PRODUCCIÓN");
  assert.equal(C.environmentLabel("emulator"), "PRUEBAS · EMULADORES");
  assert.equal(C.commercialStatus("PENDIENTE_FIRMA", "PENDING").label, "Habilitación pendiente");
  assert.equal(C.commercialStatus("VIGENTE", "ACTIVE").tone, "on");
  assert.equal(C.commercialStatus(undefined, "ACTIVE").tone, "on"); // contratos anteriores al flujo
  assert.equal(C.commercialStatus("TERMINADO", "CANCELLED").tone, "bad");
  assert.equal(C.docPillClass("VIGENTE"), "on");
  assert.equal(C.formatMoney(1500000, "CLP"), "$1.500.000 CLP");
  assert.equal(C.contractEventLabel("APPROVED"), "Aprobado por SKANO (vigente)");
  assert.equal(C.CONTRACT_STATE_LABEL.PENDING, "Pendiente de habilitación");
});

test("contrato DE PRUEBA: estado comercial identificado", () => {
  assert.equal(C.commercialStatus("VIGENTE", "ACTIVE", true).label, "Contrato de prueba · sin validez contractual");
  assert.equal(C.commercialStatus("PENDIENTE_FIRMA", "PENDING", true).tone, "test");
  // Real marcado VIGENTE pero bloqueado en el servidor (PENDING): nunca "Servicio activo".
  assert.notEqual(C.commercialStatus("VIGENTE", "PENDING", false).label, "Servicio activo");
});

test("condiciones comerciales: IVA, descuentos, cuotas y piloto gratuito", () => {
  const k = C.buildCommercial({ modality: "ANUAL", plan_name: "Plan", net_amount: "1.200.000", discount_type: "PORCENTAJE", discount_value: "10", payment_scheme: "CUOTAS", installments: "3", first_payment_date: "2027-01-31" }, { requireAll: true });
  assert.deepEqual(k.errors, []);
  assert.equal(k.computed.discount, 120000);
  assert.equal(k.computed.vat, 205200);
  assert.equal(k.computed.total, 1285200);
  assert.deepEqual(k.computed.schedule.map((x) => x.date), ["2027-01-31", "2027-02-28", "2027-03-31"]);
  assert.equal(k.computed.schedule.reduce((a, x) => a + x.amount, 0), 1285200);
  const free = C.buildCommercial({ modality: "PILOTO_GRATUITO", plan_name: "Piloto", net_amount: "999" }, { requireAll: true });
  assert.deepEqual(free.errors, []);
  assert.equal(free.computed.total, 0);
  assert.equal("net_amount" in free.commercial, false);
  assert.ok(C.buildCommercial({ modality: "MENSUAL", net_amount: "100", discount_type: "MONTO", discount_value: "200" }).errors.some((e) => /descuento/i.test(e)));
  assert.ok(C.buildCommercial({ modality: "PILOTO_PAGADO", net_amount: "100", payment_scheme: "PERIODICO" }).errors.some((e) => /periódico/.test(e)));
  assert.equal(C.parseAmount("14,88"), 14.88);
  assert.equal(C.formatIsoDate("2027-01-05"), "05-01-2027");
  assert.match(C.commercialSummary(k.commercial), /total \$1\.285\.200/);
});

test("edición de ficha: solo cambios, conserva representantes adicionales", () => {
  const company = { legal_name: "Empresa Ficticia SpA", trade_name: "Ficticia", primary_email: "a@b.cl", rut: "76.086.428-5",
    representatives: [{ name: "Rep Uno", rut: "12.345.678-5", role: "Gerente" }, { name: "Rep Dos" }], contacts: [] };
  const v = C.companyToFormValues(company);
  assert.equal(v.rep_position, "Gerente");
  assert.deepEqual(C.buildCompanyUpdate(v, company).fields, {});
  const u = C.buildCompanyUpdate({ ...v, address: "Calle Ficticia 123", comuna: "Providencia", rep_position: "Gerente general" }, company);
  assert.deepEqual(u.errors, []);
  assert.equal(u.fields.address, "Calle Ficticia 123");
  assert.equal(u.fields.representatives.length, 2);
  assert.equal(u.fields.representatives[0].role, "Gerente general");
  assert.equal("rut" in u.fields, false);
  assert.ok(C.buildCompanyUpdate({ ...v, rep_rut: "12.345.678-9" }, company).errors.length);
  assert.deepEqual(C.companyMissingForOfficial(company), ["domicilio", "comuna", "ciudad", "región"]);
  const created = C.buildCompanyPayload({ legal_name: "Cobranzas SpA", trade_name: "Cobranzas", rut: "76.086.428-5", primary_email: "a@b.cl", rep_name: "Rep", rep_position: "Gerente", comuna: "Ñuñoa" });
  assert.equal(created.payload.representatives[0].role, "Gerente");
  assert.equal(created.payload.comuna, "Ñuñoa");
});
