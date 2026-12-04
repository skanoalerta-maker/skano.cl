#!/usr/bin/env node
"use strict";
// Prueba REAL del envío automático: deja UN correo técnico en la cola
// enterprise_mail_outbox (como lo hace el sistema) y espera a que la función
// mailDispatchOnCreate lo envíe por Zoho CPaaS. Destino fijo: empresas@skano.cl.
// No crea empresas, usuarios ni destinatarios. No muestra credenciales.
const path = require("node:path");
const NEW = path.join(process.env.HOME, "skano_paquete/paquete_docs/nuevo/functions_judicial");
const { initializeApp, applicationDefault } = require(require.resolve("firebase-admin/app", { paths: [NEW] }));
const { getFirestore } = require(require.resolve("firebase-admin/firestore", { paths: [NEW] }));
const { renderMail } = require(path.join(NEW, "src/notification_mail"));
const db = getFirestore(initializeApp({ credential: applicationDefault(), projectId: "skano-judicial-prd" }));
(async () => {
  const at = Date.now();
  const id = `prueba_auto_${at}`;
  const mail = renderMail({ title: "Prueba del envío automático", test: true,
    lines: ["Correo técnico generado tras el despliegue para comprobar el envío automático por Zoho CPaaS. Información ficticia."],
    logoUrl: "https://empresas.skano.cl/img/skano-logo.png", footer: ["No requiere respuesta."] });
  await db.collection("enterprise_mail_outbox").doc(id).create({
    notification_id: id, company_id: null, to: "empresas@skano.cl", subject: mail.subject, text: mail.text, html: mail.html,
    category: "PRUEBA_SERVICIO", kind: "PRUEBA_SERVICIO", status: "PENDIENTE", attempts: 0,
    next_attempt_at_ms: at, created_at_ms: at, updated_at_ms: at,
  });
  console.log("EN_COLA", id);
  for (let i = 0; i < 30; i += 1) {
    await new Promise((r) => setTimeout(r, 3000));
    const m = (await db.collection("enterprise_mail_outbox").doc(id).get()).data();
    if (!["PENDIENTE", "ENVIANDO"].includes(m.status) || i === 29) {
      console.log("RESULTADO", m.status, "| intentos", m.attempts, "| código", m.last_code || "-", "| zoho", m.provider_request_id || "-", "| error", m.last_error || "-", "| segundos", Math.round(((m.sent_at_ms || Date.now()) - at) / 1000));
      break;
    }
  }
  const c = (await db.collection("enterprise_mail_counters").get()).docs.map((d) => `${d.id}=${d.data().reserved ?? d.data().count}`).join(" ");
  console.log("CONTADORES", c);
  process.exit(0);
})().catch((e) => { console.error("ERROR", e.message); process.exit(1); });
