#!/usr/bin/env node
"use strict";

// SOLO LECTURA. Revisa los datos reales de skano-judicial-prd sin modificar
// nada y sin mostrar datos personales (solo conteos e identificadores
// internos). Compara el estado de cada contrato calculado con el código
// publicado (anterior) y con el nuevo: si alguno cambiara, lo informa.
//
//   GOOGLE_CLOUD_PROJECT=skano-judicial-prd node verificar_datos.js

const path = require("node:path");
const NEW = path.join(__dirname, "nuevo", "functions_judicial");
const OLD = path.join(__dirname, "anterior", "functions_judicial");
const { initializeApp, applicationDefault } = require(require.resolve("firebase-admin/app", { paths: [NEW] }));
const { getFirestore } = require(require.resolve("firebase-admin/firestore", { paths: [NEW] }));

const PROJECT = "skano-judicial-prd";
if ((process.env.GOOGLE_CLOUD_PROJECT || "") !== PROJECT) {
  console.error(`Definir GOOGLE_CLOUD_PROJECT=${PROJECT}`);
  process.exit(1);
}
const db = getFirestore(initializeApp({ credential: applicationDefault(), projectId: PROJECT }));
const oldC = require(path.join(OLD, "src", "contracts"));
const newC = require(path.join(NEW, "src", "contracts"));

const count = (arr, f) => arr.reduce((m, x) => { const k = String(f(x)); m[k] = (m[k] || 0) + 1; return m; }, {});

(async () => {
  const now = Date.now();
  const get = async (c) => (await db.collection(c).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const [companies, contracts, members, vehicles, admins] = await Promise.all(
    ["enterprise_companies", "enterprise_contracts", "enterprise_members", "enterprise_judicial_vehicles", "enterprise_platform_admins"].map(get));
  const settings = await db.collection("enterprise_platform_settings").get();
  const templates = await db.collection("enterprise_doc_templates").get();
  const recipients = await db.collection("enterprise_notification_recipients").get();
  const mail = await db.collection("mail").get();

  const changed = contracts.filter((k) => oldC.contractState(k, now) !== newC.contractState(k, now))
    .map((k) => ({ id: k.id, antes: oldC.contractState(k, now), despues: newC.contractState(k, now), document_status: k.document_status || null, test_only: k.test_only === true }));
  const realDocFlow = contracts.filter((k) => k.document_status && k.test_only !== true);

  const report = {
    proyecto: PROJECT,
    fecha: new Date(now).toISOString(),
    empresas: { total: companies.length, por_estado: count(companies, (c) => c.status) },
    usuarios_de_empresas: { total: members.length, por_rol: count(members, (m) => m.role), por_estado: count(members, (m) => m.status) },
    superadmins: admins.length,
    contratos: {
      total: contracts.length,
      por_estado_calculado: count(contracts, (k) => newC.contractState(k, now)),
      por_estado_documental: count(contracts, (k) => k.document_status || "(sin flujo documental)"),
      de_prueba: contracts.filter((k) => k.test_only === true).length,
      reales_con_flujo_documental: realDocFlow.length,
      reales_vigentes_documentales: realDocFlow.filter((k) => k.document_status === "VIGENTE").length,
      con_alertas_activas: contracts.filter((k) => k.detection_alerts_enabled === true).length,
      ESTADO_CAMBIARIA_CON_EL_CODIGO_NUEVO: changed,
    },
    vehiculos: { total: vehicles.length, por_estado: count(vehicles, (v) => v.status) },
    sistema_documental: { configuracion_skano_existe: !settings.empty, plantillas_guardadas: templates.size },
    notificaciones: { destinatarios: recipients.size, verificados: recipients.docs.filter((d) => d.data().verified === true).length, correos_en_cola_mail: mail.size },
  };
  console.log(JSON.stringify(report, null, 2));
  console.log(changed.length === 0 && report.contratos.con_alertas_activas === 0
    ? "VERIFICACION_DATOS_OK: ningún contrato cambia de estado y no hay alertas activas."
    : "VERIFICACION_DATOS_REVISAR: ver ESTADO_CAMBIARIA_CON_EL_CODIGO_NUEVO / con_alertas_activas. NO desplegar sin revisar.");
  process.exit(0);
})().catch((e) => { console.error("ERROR:", e.message); process.exit(1); });
