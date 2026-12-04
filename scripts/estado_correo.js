#!/usr/bin/env node
"use strict";
// Solo lectura: estado de la cola de correo y de los intentos (sin direcciones completas).
const path = require("node:path");
const NEW = path.join(process.env.HOME, "skano_paquete/paquete_docs/nuevo/functions_judicial");
const { initializeApp, applicationDefault } = require(require.resolve("firebase-admin/app", { paths: [NEW] }));
const { getFirestore } = require(require.resolve("firebase-admin/firestore", { paths: [NEW] }));
const db = getFirestore(initializeApp({ credential: applicationDefault(), projectId: "skano-judicial-prd" }));
(async () => {
  const out = await db.collection("enterprise_mail_outbox").get();
  const att = await db.collection("enterprise_mail_attempts").get();
  const per = {};
  att.docs.forEach((d) => { const a = d.data(); (per[a.outbox_id] ||= []).push(a.outcome); });
  for (const d of out.docs.sort((a, b) => a.data().created_at_ms - b.data().created_at_ms)) {
    const m = d.data();
    console.log(d.id.slice(0, 40), m.category, m.status, "intentos", m.attempts, "registros", (per[d.id] || []).join("+"), "zoho", (m.provider_request_id || "-").slice(-12));
  }
  const n = await db.collection("enterprise_notifications").get();
  const r = await db.collection("enterprise_notification_recipients").get();
  const c = await db.collection("enterprise_companies").get();
  const u = await db.collection("enterprise_members").get().catch(() => ({ size: "?" }));
  const k = await db.collection("enterprise_contracts").get();
  const v = await db.collection("enterprise_judicial_vehicles").get();
  console.log("TOTALES cola", out.size, "| intentos", att.size, "| notificaciones", n.size, "| destinatarios", r.size,
    "| empresas", c.size, "| miembros", u.size, "| contratos", k.size, "| vehiculos", v.size,
    "| alertas activas", k.docs.filter((x) => x.data().detection_alerts_enabled === true).length);
  process.exit(0);
})().catch((e) => { console.error("ERROR", e.message); process.exit(1); });
