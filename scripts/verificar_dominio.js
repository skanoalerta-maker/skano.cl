#!/usr/bin/env node
"use strict";

// Verificación SOLO LECTURA del dominio corporativo de SKANO Empresas.
//   node functions_judicial/scripts/verificar_dominio.js [--host empresas.skano.cl] [--fase previa|final]
//
// fase previa (antes de crear registros): el subdominio no existe y no hay
//   nada que choque (CNAME, comodín, CAA que impida emitir el certificado).
// fase final (después del DNS y del certificado): registros correctos, SSL
//   válido para el host, HTTP→HTTPS, rutas del portal y del panel, enlaces de
//   confirmación de correo, App Check/Auth configurados para el dominio y CORS
//   de las Functions aceptando el origen.
// En ambas fases comprueba que NO cambió nada de skano.cl, www.skano.cl,
// los correos Zoho (MX, SPF, DKIM, DMARC) ni la verificación de la app civil.
// No usa credenciales y no modifica nada.

const tls = require("node:tls");

const PROJECT = "skano-judicial-prd";
const FIREBASE_IP = "199.36.158.100";
const FN = `https://southamerica-west1-${PROJECT}.cloudfunctions.net`;

// Estado verificado el 2026-12-03 (dns.google). Si algo de esto cambia, la
// verificación falla: el dominio de empresas no debe tocar nada existente.
const BASELINE = {
  "skano.cl A": ["185.199.108.153", "185.199.109.153", "185.199.110.153", "185.199.111.153"],
  "www.skano.cl CNAME": ["skanoalerta-maker.github.io."],
  "skano.cl MX": ["10 mx.zoho.com.", "20 mx2.zoho.com.", "50 mx3.zoho.com."],
  "skano.cl NS": ["george.ns.cloudflare.com.", "teagan.ns.cloudflare.com."],
  "_dmarc.skano.cl TXT": ["v=DMARC1; p=quarantine; rua=mailto:admin@skano.cl; ruf=mailto:admin@skano.cl; fo=1"],
};
const APEX_TXT_MUST_INCLUDE = [
  "v=spf1 include:zoho.com include:_spf.firebasemail.com ~all",
  "zoho-verification=zb42569335.zmverify.zoho.com",
  "firebase=skano-app-e734d",
];

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i += 1) if (argv[i].startsWith("--")) { o[argv[i].slice(2)] = argv[i + 1]; i += 1; }
  return o;
}

async function dns(name, type) {
  const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`).then((x) => x.json());
  return { status: r.Status, answers: (r.Answer || []).filter((a) => a.type === { A: 1, AAAA: 28, CNAME: 5, TXT: 16, MX: 15, NS: 2, CAA: 257 }[type]).map((a) => a.data.replace(/^"|"$/g, "")) };
}

function certificate(host) {
  return new Promise((resolve) => {
    const s = tls.connect({ host, port: 443, servername: host, timeout: 10000 }, () => {
      const c = s.getPeerCertificate();
      resolve({ authorized: s.authorized, error: s.authorizationError, san: c.subjectaltname || "", issuer: c.issuer?.O || "", validTo: c.valid_to });
      s.end();
    });
    s.on("error", (e) => resolve({ authorized: false, error: e.code || e.message }));
    s.on("timeout", () => { s.destroy(); resolve({ authorized: false, error: "timeout" }); });
  });
}

async function main() {
  const a = args(process.argv.slice(2));
  const host = a.host || "empresas.skano.cl";
  const fase = a.fase || "final";
  if (!/^[a-z0-9-]+\.skano\.cl$/.test(host)) throw new Error("El host debe ser un subdominio de skano.cl.");
  const results = [];
  const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "OK  " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`); };

  console.log(`== Sitio principal, correo Zoho y app civil sin cambios`);
  for (const [key, want] of Object.entries(BASELINE)) {
    const [n, t] = key.split(" ");
    const got = (await dns(n, t)).answers.sort();
    check(`${key} sin cambios`, JSON.stringify(got) === JSON.stringify([...want].sort()), got.join(", "));
  }
  const apexTxt = (await dns("skano.cl", "TXT")).answers;
  for (const v of APEX_TXT_MUST_INCLUDE) check(`skano.cl TXT conserva «${v.slice(0, 40)}…»`, apexTxt.includes(v));
  const dkim = await dns("zoho._domainkey.skano.cl", "TXT");
  check("DKIM de Zoho presente", dkim.answers.some((x) => /v=DKIM1/.test(x)));
  const caa = (await dns("skano.cl", "CAA")).answers.concat((await dns(host, "CAA")).answers);
  check("CAA permite el certificado de Firebase Hosting", !caa.length || caa.some((c) => /issue "(pki\.goog|letsencrypt\.org)"/.test(c)), caa.join(" | ") || "sin CAA (permitido)");

  const A = await dns(host, "A");
  const AAAA = await dns(host, "AAAA");
  const CNAME = await dns(host, "CNAME");
  const TXT = await dns(host, "TXT");
  if (fase === "previa") {
    check(`${host} aún no existe en DNS (sin registros que choquen)`, A.status === 3 && !CNAME.answers.length, `estado ${A.status}`);
    const wildcard = await dns(`comodin-prueba-${Date.now()}.skano.cl`, "A");
    check("sin registro comodín *.skano.cl", wildcard.status === 3);
  } else {
    console.log(`== DNS de ${host}`);
    // Firebase pide para subdominios un CNAME al sitio (o, en el modo
    // anterior, un A ${FIREBASE_IP} con TXT hosting-site). Se acepta cualquiera.
    const viaCname = CNAME.answers.length === 1 && CNAME.answers[0].replace(/\.$/, "") === `${PROJECT}.web.app`;
    const viaA = !CNAME.answers.length && A.answers.length === 1 && A.answers[0] === FIREBASE_IP && TXT.answers.includes(`hosting-site=${PROJECT}`);
    check(`${host} apunta a Firebase Hosting (${PROJECT})`, viaCname || viaA, CNAME.answers.join(", ") || A.answers.join(", ") || "sin registros");
    check(`${host} sin registros de otro proveedor`, viaCname ? true : !AAAA.answers.length, AAAA.answers.join(", "));

    console.log(`== Certificado SSL`);
    const c = await certificate(host);
    const days = c.validTo ? Math.round((Date.parse(c.validTo) - Date.now()) / 86400000) : -1;
    check(`certificado válido y de confianza para ${host}`, c.authorized && c.san.includes(`DNS:${host}`), c.error || `${c.issuer}, vence en ${days} días`);
    check("certificado con más de 14 días de vigencia", days > 14, `${days} días`);

    console.log(`== Rutas`);
    const web = `https://${host}`;
    const http = await fetch(`http://${host}/portal/`, { redirect: "manual" }).catch((e) => ({ status: 0, headers: new Headers(), e }));
    check("http:// redirige a https://", [301, 302, 307, 308].includes(http.status) && /^https:\/\//.test(http.headers.get("location") || ""), `${http.status} ${http.headers.get("location") || ""}`);
    const root = await fetch(`${web}/`, { redirect: "manual" });
    check("https://empresas.skano.cl/ lleva al portal", [301, 302].includes(root.status) && /\/portal\/$/.test(root.headers.get("location") || ""), `${root.status} ${root.headers.get("location") || ""}`);
    for (const [p, re] of [["/portal/", /SKANO Empresas · Portal/], ["/admin/", /Superadministración/], ["/portal/confirmar-correo/", /<html/i], ["/__/auth/action", /<html/i]]) {
      const r = await fetch(web + p);
      check(`${p} responde 200`, r.status === 200 && re.test(await r.text()), String(r.status));
    }
    const logo = await fetch(`${web}/img/skano-logo.png`);
    check("logotipo de los correos disponible", logo.status === 200 && /image\/png/.test(logo.headers.get("content-type") || ""), String(logo.status));
    const env = await fetch(`${web}/judicial-env.mjs`).then((r) => r.text());
    check("el portal reconoce el dominio (judicial-env.mjs)", env.includes(`"${host}"`) && env.includes(`"${PROJECT}"`));
    const portal = await fetch(`${web}/portal/`);
    check("cabeceras de seguridad (HSTS, nosniff, DENY)", /max-age=\d{7,}/.test(portal.headers.get("strict-transport-security") || "")
      && /nosniff/i.test(portal.headers.get("x-content-type-options") || "") && /DENY/i.test(portal.headers.get("x-frame-options") || ""));

    console.log(`== Functions aceptan el origen ${web}`);
    const pre = await fetch(`${FN}/meListMemberships`, { method: "OPTIONS", headers: { origin: web, "access-control-request-method": "POST", "access-control-request-headers": "content-type,authorization,x-firebase-appcheck" } });
    check("CORS autoriza https://empresas.skano.cl", (pre.headers.get("access-control-allow-origin") || "") === web, pre.headers.get("access-control-allow-origin") || "sin cabecera");
    const evil = await fetch(`${FN}/meListMemberships`, { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
    check("CORS sigue rechazando orígenes ajenos", !["*", "https://evil.example"].includes(evil.headers.get("access-control-allow-origin") || ""));
  }

  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} verificaciones correctas (fase ${fase})`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => { console.error(`ERROR: ${err.message}`); process.exit(1); });
