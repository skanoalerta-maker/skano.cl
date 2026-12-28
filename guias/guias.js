/* SKANO · Guías informativas: cabecera, botón flotante y bloque
   «SKANO es mucho más que una aplicación». Una guía nueva que cargue
   este archivo y no traiga el bloque lo recibe automáticamente. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const header = $("#header"), button = $("#menuButton"), nav = $("#mainNav"), year = $("#year"), main = $("main");
  if (year) year.textContent = String(new Date().getFullYear());
  const onScroll = () => header?.classList.toggle("scrolled", scrollY > 10);
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  if (button && nav) {
    const set = (open) => {
      nav.classList.toggle("open", open);
      button.setAttribute("aria-expanded", String(open));
      button.setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú");
    };
    button.addEventListener("click", () => set(!nav.classList.contains("open")));
    document.addEventListener("keydown", (event) => { if (event.key === "Escape") set(false); });
  }

  if (main && !$(".conoce")) main.insertAdjacentHTML("beforeend", `<section class="conoce" aria-labelledby="conoce-t"><div class="shell"><img class="logo" src="/img/skano-logo.webp" width="92" height="138" loading="lazy" alt="Logo de SKANO"><h2 id="conoce-t">SKANO es mucho más <em>que una aplicación</em></h2><p class="sub">Descubre todo lo que SKANO tiene para ti</p><a class="ir-inicio grande" href="https://skano.cl/">🏠 IR A LA PÁGINA PRINCIPAL DE SKANO</a><p class="pie">Conoce todo lo relacionado con SKANO, nuestros servicios, tecnología y soluciones de seguridad vehicular.</p></div></section>`);
  if (!$(".flota-inicio")) document.body.insertAdjacentHTML("beforeend", '<a class="flota-inicio" href="https://skano.cl/">Conoce SKANO →</a>');

  // El botón flotante se oculta mientras se ve otro acceso a la portada.
  const flota = $(".flota-inicio"), vistos = new Set();
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => vistos[e.isIntersecting ? "add" : "delete"](e.target));
    flota.classList.toggle("oculto", vistos.size > 0);
  });
  document.querySelectorAll(".ir-inicio, footer").forEach((e) => io.observe(e));
})();
