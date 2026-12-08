#!/usr/bin/env node
"use strict";
// SOLO LECTURA. Auditoría de datos reales de skano-judicial-prd para el
// Centro de Estado. Solo get()/count() en Firestore; sin escrituras.
// No imprime correos, RUT, nombres de personas ni contenidos: solo nombres de
// campos, tipos, conteos y valores de campos de estado (lista cerrada).
// Uso: node ec_auditoria.js <salida.json>
const fs = require("node:fs");
const crypto = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const db = getFirestore(initializeApp({ projectId: "skano-judicial-prd" }));

const COLS = ["enterprise_companies", "enterprise_rut_index", "enterprise_contracts", "enterprise_contract_events", "enterprise_contract_files",
  "enterprise_legal_docs", "enterprise_legal_files", "enterprise_legal_events", "enterprise_doc_dispatches", "enterprise_admin_inbox",
  "enterprise_members", "enterprise_invitations", "enterprise_platform_admins", "enterprise_usage_metrics", "enterprise_audit_logs",
  "enterprise_rate_limits", "enterprise_judicial_vehicles", "enterprise_theft_records", "enterprise_record_keys", "enterprise_import_jobs",
  "enterprise_import_rows", "enterprise_documents", "enterprise_access_logs", "enterprise_alerts", "enterprise_platform_settings",
  "enterprise_platform_settings_history", "enterprise_doc_templates", "enterprise_doc_template_versions", "enterprise_notification_recipients",
  "enterprise_notification_email_index", "enterprise_notification_tokens", "enterprise_notifications", "enterprise_notification_dedupe",
  "enterprise_notification_counters", "mail", "enterprise_mail_outbox", "enterprise_mail_attempts", "enterprise_mail_counters"];
// Campos cuyo VALOR se puede contar (estados y banderas; nunca datos personales).
const ENUM = new Set(["status", "document_status", "role", "type", "test_only", "enabled", "verified", "suspended", "outcome", "mode", "module",
  "kind", "category", "state", "is_primary", "approved_official", "detection_alerts_enabled", "signature_check", "action", "estado",
  "delivery_mode", "actor_role", "stage", "legal_status", "publication_status", "visibility", "source", "result", "decision", "plan", "product"]);
const typeOf = (v) => v === null ? "null" : Array.isArray(v) ? "array" : typeof v?.toMillis === "function" ? "timestamp"
  : v instanceof Buffer ? "bytes" : typeof v === "object" && v.constructor?.name === "DocumentReference" ? "ref" : typeof v;
const h = (s) => crypto.createHash("sha256").update(String(s)).digest("hex").slice(0, 8);

(async () => {
  const out = { tomado_en: new Date().toISOString(), colecciones: {}, empresas: [], configuracion: {} };
  const SAMPLE = 300;
  for (const c of COLS) {
    const total = (await db.collection(c).count().get()).data().count;
    const s = total ? await db.collection(c).limit(SAMPLE).get() : { docs: [] };
    const campos = {}; const valores = {}; const sub = {};
    for (const d of s.docs) {
      for (const [k, v] of Object.entries(d.data())) {
        const t = typeOf(v); campos[k] = campos[k] || {}; campos[k][t] = (campos[k][t] || 0) + 1;
        if (t === "object") { sub[k] = sub[k] || new Set(); for (const [k2, v2] of Object.entries(v)) sub[k].add(`${k2}:${typeOf(v2)}`); }
        if (ENUM.has(k) && ["string", "boolean"].includes(t)) { valores[k] = valores[k] || {}; valores[k][String(v)] = (valores[k][String(v)] || 0) + 1; }
      }
    }
    out.colecciones[c] = { total, muestreados: s.docs.length, campos, valores, submapas: Object.fromEntries(Object.entries(sub).map(([k, v]) => [k, [...v].sort().slice(0, 40)])) };
  }
  // Empresas: diagnóstico sin datos personales (id abreviado + nombre comercial).
  const comps = await db.collection("enterprise_companies").get();
  for (const cd of comps.docs) {
    const c = cd.data(); const id = cd.id;
    const q = (col, f = "company_id") => db.collection(col).where(f, "==", id).get();
    const [contracts, members, invs, recips, usage, jobs, veh, theft, alerts, ldocs, disp, notif, outbox] = await Promise.all([
      q("enterprise_contracts"), q("enterprise_members"), q("enterprise_invitations"), q("enterprise_notification_recipients"),
      q("enterprise_usage_metrics"), q("enterprise_import_jobs"), q("enterprise_judicial_vehicles"), q("enterprise_theft_records"),
      q("enterprise_alerts"), q("enterprise_legal_docs"), q("enterprise_doc_dispatches"), q("enterprise_notifications"), q("enterprise_mail_outbox")]);
    const cnt = (snap, f) => snap.docs.reduce((a, d) => { const v = String(d.data()[f]); a[v] = (a[v] || 0) + 1; return a; }, {});
    out.empresas.push({
      id_hash: h(id), nombre: c.trade_name || c.legal_name || "(sin nombre)", status: c.status, campos_empresa: Object.keys(c).sort(),
      datos_legales_presentes: ["legal_name", "trade_name", "rut", "giro", "address", "comuna", "city", "region", "legal_rep_name", "legal_rep_rut"].filter((k) => c[k]),
      current_contract: c.current_contract_id ? h(c.current_contract_id) : null,
      contratos: contracts.docs.map((d) => { const k = d.data(); return { id_hash: h(d.id), actual: d.id === c.current_contract_id, status: k.status, document_status: k.document_status || null,
        test_only: k.test_only === true, approved_official: k.approved_official === true, version: k.document_version || 0, con_codigo: !!k.code,
        inicio: k.starts_at_ms ? new Date(k.starts_at_ms).toISOString().slice(0, 10) : null, termino: k.ends_at_ms ? new Date(k.ends_at_ms).toISOString().slice(0, 10) : null,
        modulos: Object.fromEntries(Object.entries(k.modules || {}).map(([m, v]) => [m, { enabled: v?.enabled === true, quota: v?.quota ?? null, extra: Object.keys(v || {}).filter((x) => !["enabled", "quota"].includes(x)) }])),
        alertas_deteccion: k.detection_alerts_enabled === true, campos: Object.keys(k).sort() }; }),
      miembros: { por_rol: cnt(members, "role"), por_estado: cnt(members, "status"), con_clave_temporal: members.docs.filter((d) => d.data().must_change_password === true || d.data().temp_password === true).length },
      invitaciones: cnt(invs, "status"),
      destinatarios: { total: recips.size, verificados: recips.docs.filter((d) => d.data().verified === true).length, suspendidos: recips.docs.filter((d) => d.data().suspended === true).length,
        categorias: [...new Set(recips.docs.flatMap((d) => Object.keys(d.data().prefs || d.data().categories || {})))].sort() },
      uso: usage.docs.map((d) => ({ module: d.data().module, used: d.data().used })),
      cargas_excel: { total: jobs.size, por_estado: cnt(jobs, "status") }, vehiculos_judiciales: { total: veh.size, por_estado: cnt(veh, "status") },
      encargos: { total: theft.size, por_estado: cnt(theft, "status") }, alertas: { total: alerts.size, por_estado: cnt(alerts, "status") },
      documentos_legales: ldocs.docs.map((d) => ({ type: d.data().type, status: d.data().status })),
      envios_documentos: cnt(disp, "status"), notificaciones: cnt(notif, "status"), correos_empresa: cnt(outbox, "status"),
    });
  }
  const st = await db.collection("enterprise_platform_settings").get();
  out.configuracion.platform_settings = st.docs.map((d) => ({ id: d.id, campos: Object.keys(d.data()).sort() }));
  const tp = await db.collection("enterprise_doc_templates").get();
  out.configuracion.plantillas = tp.docs.map((d) => ({ id: d.id, campos: Object.keys(d.data()).sort(), aprobacion_juridica: !!(d.data().legal_approval || d.data().legal_approved_at_ms) }));
  const pa = await db.collection("enterprise_platform_admins").get();
  out.configuracion.platform_admins = { total: pa.size, por_rol: pa.docs.reduce((a, d) => { const r = String(d.data().role); a[r] = (a[r] || 0) + 1; return a; }, {}), campos: [...new Set(pa.docs.flatMap((d) => Object.keys(d.data())))].sort() };
  const ms = await db.collection("enterprise_mail_outbox").get();
  const lastSent = ms.docs.reduce((a, d) => Math.max(a, d.data().sent_at_ms || 0), 0);
  out.configuracion.correo = { outbox_por_estado: ms.docs.reduce((a, d) => { const s = String(d.data().status); a[s] = (a[s] || 0) + 1; return a; }, {}), ultimo_envio: lastSent ? new Date(lastSent).toISOString() : null };
  fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
  console.log("AUDITORIA_OK", Object.keys(out.colecciones).length, "colecciones |", out.empresas.length, "empresas");
})().catch((e) => { console.error("ERROR", e.message); process.exit(1); });
