/* SKANO · Fin de Año 2026 / Año Nuevo 2027. Sin dependencias.
   previa: 26-dic-2026 a 31-dic 23:59:59 · feliz: 1 a 7-ene-2027 · desde el 8-ene se retira solo.
   Horas de America/Santiago (en esas fechas, UTC-3). */
(() => {
  'use strict';
  const INICIO = Date.parse('2026-12-26T00:00:00-03:00');
  const ANO_NUEVO = Date.parse('2027-01-01T00:00:00-03:00');
  const TERMINO = Date.parse('2027-01-08T00:00:00-03:00');
  const raiz = document.documentElement, hero = document.querySelector('.hero');
  const vigente = () => { const n = Date.now(); return n < INICIO || n >= TERMINO ? 'normal' : n < ANO_NUEVO ? 'previa' : 'feliz'; };
  const cinta = document.getElementById('ruta26'), boton = cinta && cinta.querySelector('button');
  const reducido = matchMedia('(prefers-reduced-motion: reduce)');
  const fin = new AbortController(), con = { signal: fin.signal };
  let estado = '', reloj = 0, cielo = null, enPantalla = true;
  if (!hero) return;

  /* ---------- Estados y cuenta regresiva ---------- */
  const unidades = [...hero.querySelectorAll('.reloj27 [data-u]')];
  function pintar() {
    let s = Math.max(0, Math.ceil((ANO_NUEVO - Date.now()) / 1000));
    const v = { d: Math.floor(s / 86400), h: Math.floor(s / 3600) % 24, m: Math.floor(s / 60) % 60, s: s % 60 };
    for (const u of unidades) {
      const t = String(v[u.dataset.u]).padStart(2, '0');
      if (u.textContent === t) continue;
      const habia = u.textContent !== '--'; u.textContent = t;
      if (habia && !reducido.matches && !raiz.classList.contains('paused26'))
        u.animate([{ transform: 'translateY(-38%)', opacity: .15 }, { transform: 'none', opacity: 1 }], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }
  function latido() {
    clearTimeout(reloj);
    const e = vigente();
    if (e === 'normal') return retirar();
    if (e !== estado) { estado = e; raiz.dataset.fin27 = e; if (e === 'feliz' && cielo) cielo.celebrar(); }
    if (e === 'previa') pintar();
    const n = Date.now(), limite = (e === 'previa' ? ANO_NUEVO : TERMINO) - n;
    /* Con la pestaña oculta, o tras el cambio de año, basta esperar el próximo cambio de estado. */
    const espera = e === 'previa' && !document.hidden ? Math.min(limite, limite % 1000 || 1000) : limite;
    reloj = setTimeout(latido, Math.min(espera + 4, 36e5));
  }
  function retirar() {
    clearTimeout(reloj); fin.abort(); observador.disconnect(); medidas.disconnect();
    if (cielo) cielo.destruir(); cielo = null;
    hero.querySelectorAll('.chispa27').forEach(c => c.remove());
    raiz.classList.remove('fin27', 'paused26'); delete raiz.dataset.fin27;
    if (cinta) { cinta.hidden = true; cinta.style.display = 'none'; }
  }

  /* ---------- Destellos del logotipo ---------- */
  const marca = hero.querySelector('.hero-logo picture');
  if (marca) [[4, 6, 0], [97, 24, -2.3], [12, 88, -4.1], [88, 96, -5.6]].forEach(([x, y, r]) => {
    const c = document.createElement('i'); c.className = 'chispa27'; c.setAttribute('aria-hidden', 'true');
    c.style.cssText = `left:${x}%;top:${y}%;--r:${r}s`; marca.append(c);
  });

  /* ---------- Cielo: fuegos artificiales, partículas y confeti ---------- */
  const azar = (a, b) => a + Math.random() * (b - a), uno = l => l[Math.random() * l.length | 0];
  const ORO = [255, 190, 84], CLARO = [255, 226, 158], AZUL = [64, 158, 255], HIELO = [150, 212, 255], BLANCO = [255, 250, 240];
  const mezcla = (a, b, t) => `rgb(${a.map((v, i) => v + (b[i] - v) * t | 0)})`;
  function brillo(c) {
    const l = document.createElement('canvas'); l.width = l.height = 64;
    const g = l.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32), q = a => `rgba(${c},${a})`;
    r.addColorStop(0, q(1)); r.addColorStop(.16, q(.7)); r.addColorStop(.42, q(.18)); r.addColorStop(1, q(0));
    g.fillStyle = r; g.fillRect(0, 0, 64, 64); return l;
  }
  function crearCielo() {
    const lienzo = document.createElement('canvas'), g = lienzo.getContext('2d');
    lienzo.className = 'cielo27'; lienzo.setAttribute('aria-hidden', 'true');
    hero.querySelector('.hero-bg').after(lienzo);
    const luz = new Map([ORO, CLARO, AZUL, HIELO, BLANCO].map(c => [c, brillo(c)]));
    const debil = (navigator.connection && navigator.connection.saveData) || (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 3;
    let W = 0, H = 0, D = 1, calidad = debil ? .6 : 1, movil = false, mascara = null, zonas = [];
    let bombas = [], cohetes = [], polvo = [], confeti = [], cuadro = 0, antes = 0, tiempo = 0, proximo = .5, fiesta = 0, lentos = 0, muestras = 0;

    function medir() {
      const w = hero.clientWidth, h = Math.min(hero.clientHeight, w < 700 ? 820 : 1150);
      if (!w || (w === W && h === H)) return;
      W = w; H = h; movil = W < 700;
      D = Math.min(devicePixelRatio || 1, movil || calidad < 1 ? 1.25 : 1.75);
      lienzo.width = W * D; lienzo.height = H * D; lienzo.style.width = W + 'px'; lienzo.style.height = H + 'px';
      /* Zonas de lectura: ahí el cielo se atenúa para no competir con textos ni botones. */
      const o = hero.getBoundingClientRect();
      zonas = ['.hero-copy', '.cuenta27', '.scanner', '.mensaje27'].map(s => hero.querySelector(s)).filter(Boolean)
        .map(e => { const r = e.getBoundingClientRect(); return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height, t: e.matches('.scanner') ? .5 : e.matches('.cuenta27') ? .62 : .86 }; });
      mascara = document.createElement('canvas'); mascara.width = Math.ceil(W / 12); mascara.height = Math.ceil(H / 12);
      const m = mascara.getContext('2d');
      for (const z of zonas) for (let i = 0; i < 9; i++) { const e = i * 9 - 18; m.fillStyle = `rgba(0,0,0,${1 - (1 - z.t) ** (1 / 9)})`; m.fillRect((z.x - e) / 12, (z.y - e) / 12, (z.w + e * 2) / 12, (z.h + e * 2) / 12); }
      poblar();
    }
    function poblar() {
      const n = Math.round((movil ? 15 : 38) * calidad), c = Math.round((movil ? 5 : 12) * calidad);
      polvo = Array.from({ length: n }, () => ({ x: azar(0, W), y: azar(0, H), z: azar(.25, 1), f: azar(0, 6.3), c: Math.random() < .8 ? CLARO : HIELO }));
      confeti = Array.from({ length: c }, () => papel(azar(-H * .2, H)));
    }
    const papel = y => ({ x: azar(0, W), y, z: azar(.5, 1), a: azar(0, 6.3), v: azar(1.2, 2.8), g: azar(0, 6.3), c: uno([ORO, CLARO, ORO, HIELO, BLANCO]), extra: false });

    /* Punto de explosión en la parte alta o lateral, nunca sobre una zona de lectura. */
    function lugar() {
      const alto = Math.min(H, 760);
      for (let i = 0; i < 24; i++) {
        const lateral = Math.random() < .25;
        const x = lateral ? (Math.random() < .3 ? azar(.01, .06) : azar(.94, .99)) * W : (movil ? azar(.08, .92) : azar(Math.random() < .8 ? .5 : .08, .96)) * W;
        const y = lateral ? azar(.1, .55) * alto : azar(movil ? .06 : .07, movil ? .16 : .24) * alto;
        if (!zonas.some(z => x > z.x - 12 && x < z.x + z.w + 12 && y > z.y - 26 && y < z.y + z.h + 12)) return [x, y];
      }
      return [azar(.55, .95) * W, .08 * alto];
    }
    function lanzar() {
      const [x, y] = lugar(), suelo = Math.min(H, movil ? 400 : H * .66), dur = azar(.85, 1.2);
      cohetes.push({ x0: x + azar(-46, 46), y0: suelo, x, y, t: 0, dur, r: [] });
    }
    function explotar(x, y) {
      const tipo = uno(['peonia', 'crisantemo', 'crisantemo', 'sauce', 'doble', 'anillo']);
      const base = (movil ? .56 : Math.min(1, W / 1350)) * azar(.8, 1.12);
      const n = Math.round((movil ? 74 : 150) * calidad * (tipo === 'anillo' ? .5 : 1));
      const c = tipo === 'sauce' ? ORO : uno([ORO, ORO, AZUL, BLANCO, CLARO, HIELO]);
      crear(x, y, n, c, 440 * base, tipo);
      if (tipo === 'doble' || (tipo === 'anillo' && calidad === 1)) crear(x, y, Math.round(n * .5), c === AZUL || c === HIELO ? CLARO : AZUL, 225 * base, 'peonia');
    }
    function crear(x, y, n, color, vel, tipo) {
      const sauce = tipo === 'sauce', K = tipo === 'peonia' ? 6 : sauce ? 14 : 10, p = [], giro = azar(0, 3.14), plano = azar(.25, .6);
      for (let i = 0; i < n; i++) {
        let vx, vy;
        if (tipo === 'anillo') { const a = i / n * 6.283, X = Math.cos(a), Y = Math.sin(a) * plano; vx = X * Math.cos(giro) - Y * Math.sin(giro); vy = X * Math.sin(giro) + Y * Math.cos(giro); }
        else { const u = azar(-1, 1), a = azar(0, 6.283), s = Math.sqrt(1 - u * u); vx = s * Math.cos(a); vy = u; }
        const v = vel * azar(.86, 1.04) * (sauce ? .82 : 1);
        p.push({ x, y, vx: vx * v, vy: vy * v - 14, m: azar(.68, 1), h: [x, y, x, y] });
      }
      bombas.push({ p, K, x, y, color, t: 0, e: 0, vida: sauce ? azar(2.7, 3.2) : azar(1.7, 2.2), freno: sauce ? 2 : 2.25, peso: sauce ? 92 : 58, radio: vel * .5, crepita: Math.random() < .45 });
    }

    /* La estela se muestrea por tiempo, así se ve igual a 60 o a 120 Hz. */
    function mover(b, dt) {
      b.t += dt; b.e += dt; const f = Math.exp(-b.freno * dt), nueva = b.e >= .03; if (nueva) b.e = 0;
      for (const p of b.p) {
        p.vx *= f; p.vy = p.vy * f + b.peso * dt; p.x += p.vx * dt; p.y += p.vy * dt;
        const h = p.h, n = h.length; h[n - 2] = p.x; h[n - 1] = p.y;
        if (nueva) { h.push(p.x, p.y); if (h.length > b.K * 2) h.splice(0, 2); }
      }
    }

    function avanzar(dt) {
      tiempo += dt; if (fiesta > 0) fiesta -= dt;
      proximo -= dt;
      const tope = fiesta > 0 ? (movil ? 5 : 8) : 3;
      if (proximo <= 0) {
        if (bombas.length + cohetes.length < tope) lanzar();
        proximo = fiesta > 0 ? azar(.34, .62) : estado === 'feliz' ? azar(1.1, 2.3) : azar(1.4, 2.9);
      }
      for (const c of cohetes) {
        c.t += dt; const q = Math.min(1, c.t / c.dur), s = 1 - (1 - q) ** 2.2;
        c.r.push(c.x0 + (c.x - c.x0) * s + Math.sin(c.t * 21) * 1.2 * (1 - q), c.y0 + (c.y - c.y0) * s); if (c.r.length > 28) c.r.splice(0, 2);
        if (q >= 1) explotar(c.x, c.y);
      }
      cohetes = cohetes.filter(c => c.t < c.dur);
      for (const b of bombas) {
        mover(b, dt);
      }
      bombas = bombas.filter(b => b.t < b.vida);
      for (const o of polvo) { o.y -= (5 + 13 * o.z) * dt; o.x += Math.sin(tiempo * .4 + o.f) * 7 * o.z * dt; if (o.y < -8) { o.y = H + 8; o.x = azar(0, W); } }
      for (const o of confeti) { o.y += (20 + 24 * o.z) * dt * (o.extra ? 1.9 : 1); o.x += Math.sin(tiempo * .9 + o.a) * 16 * dt; o.g += o.v * dt; if (o.y > H + 12 && !o.extra) Object.assign(o, papel(-12)); }
      if (confeti.some(o => o.extra && o.y > H)) confeti = confeti.filter(o => !o.extra || o.y <= H);
    }

    function dibujar() {
      g.setTransform(D, 0, 0, D, 0, 0); g.clearRect(0, 0, W, H);
      g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
      const agua = H * .74;
      for (const b of bombas) {
        const q = b.t / b.vida, L = luz.get(b.color), a = Math.exp(-b.t * 3.2);
        /* Luz ambiental sobre el cielo y su reflejo en el agua */
        g.globalAlpha = .26 * a; const R = b.radio * 3.6; g.drawImage(L, b.x - R, b.y - R, R * 2, R * 2);
        if (b.t < .3) { const d = b.radio * (.5 + b.t * 2); g.globalAlpha = .38 * (1 - b.t / .3); g.drawImage(luz.get(BLANCO), b.x - d, b.y - d, d * 2, d * 2); }
        if (!movil) { g.globalAlpha = .2 * Math.exp(-b.t * 1.7); g.drawImage(L, b.x - b.radio * .7, agua, b.radio * 1.4, H * .3); }
        const brilla = (1 - q) ** .75, tono = mezcla(BLANCO, b.color, Math.min(1, b.t * 3.4));
        g.strokeStyle = tono;
        for (let k = 1; k < b.K; k++) {
          g.globalAlpha = brilla * (k / b.K) ** 1.4 * Math.min(1, .3 + b.t * 3); g.lineWidth = .5 + 1.5 * k / b.K * (movil ? .8 : 1);
          g.beginPath();
          for (const p of b.p) { if (q > p.m) continue; const i = k * 2; if (p.h.length <= i) continue; g.moveTo(p.h[i - 2], p.h[i - 1]); g.lineTo(p.h[i], p.h[i + 1]); }
          g.stroke();
        }
        const S = luz.get(q < .16 ? BLANCO : b.color), t = movil ? 9 : 13;
        for (const p of b.p) {
          if (q > p.m || (q > .5 && Math.random() < (q - .4) * 1.1)) continue;
          g.globalAlpha = brilla * Math.min(1, .16 + b.t * 3); g.drawImage(S, p.x - t / 2, p.y - t / 2, t, t);
          if (b.crepita && q > .5 && Math.random() < .035) { g.globalAlpha = .9; g.drawImage(luz.get(HIELO), p.x - t, p.y - t, t * 2, t * 2); }
        }
      }
      g.strokeStyle = mezcla(CLARO, ORO, .4);
      for (const c of cohetes) {
        const r = c.r, n = r.length;
        for (let i = 2; i < n; i += 2) { g.globalAlpha = (i / n) ** 2 * .75; g.lineWidth = .4 + 1.5 * i / n; g.beginPath(); g.moveTo(r[i - 2], r[i - 1]); g.lineTo(r[i], r[i + 1]); g.stroke(); }
        if (n) { g.globalAlpha = .9; g.drawImage(luz.get(CLARO), r[n - 2] - 7, r[n - 1] - 7, 14, 14); }
      }
      for (const o of polvo) { const t = 3 + 9 * o.z * o.z; g.globalAlpha = (.2 + .5 * o.z) * (.55 + .45 * Math.sin(tiempo * 1.3 + o.f)); g.drawImage(luz.get(o.c), o.x - t / 2, o.y - t / 2, t, t); }
      g.globalCompositeOperation = 'source-over';
      for (const o of confeti) {
        const c = Math.cos(o.g), an = 3.4 * o.z, al = 6.4 * o.z * Math.abs(c) + .5;
        g.save(); g.translate(o.x, o.y); g.rotate(o.a + Math.sin(tiempo * .7 + o.a) * .6);
        g.globalAlpha = .28 + .5 * Math.abs(c); g.fillStyle = `rgb(${o.c})`; g.fillRect(-an / 2, -al / 2, an, al); g.restore();
      }
      if (mascara) { g.globalAlpha = 1; g.globalCompositeOperation = 'destination-out'; g.drawImage(mascara, 0, 0, W, H); }
    }

    function bucle(ahora) {
      cuadro = requestAnimationFrame(bucle);
      const real = (ahora - antes) / 1000; antes = ahora;
      /* Si el equipo no sostiene unos 40 cuadros por segundo, baja la carga una o dos veces. */
      if (real < .25) { muestras++; if (real > .026) lentos++; if (muestras >= 90) { if (lentos > 45 && calidad > .4) { calidad = calidad > .6 ? .6 : .35; W = 0; medir(); } muestras = lentos = 0; } }
      avanzar(Math.min(real, .05)); dibujar();
    }
    return {
      medir,
      seguir() { if (!cuadro) { antes = performance.now(); cuadro = requestAnimationFrame(bucle); } },
      parar() { cancelAnimationFrame(cuadro); cuadro = 0; },
      /* Movimiento reducido: una sola imagen quieta, sin animación. */
      fija() {
        this.parar(); bombas = []; cohetes = []; confeti = [];
        const p = movil ? [[.25, .1, ORO], [.76, .13, AZUL]] : [[.62, .16, ORO], [.88, .12, AZUL]];
        for (const [x, y, c] of p) crear(x * W, y * Math.min(H, 760), movil ? 60 : 120, c, movil ? 240 : 420, 'crisantemo');
        for (let i = 0; i < 40; i++) for (const b of bombas) mover(b, 1 / 60);
        dibujar();
      },
      celebrar() {
        fiesta = 9; proximo = 0;
        const n = Math.round((movil ? 22 : 54) * calidad);
        for (let i = 0; i < n; i++) confeti.push(Object.assign(papel(azar(-H * .55, -10)), { extra: true }));
      },
      destruir() { this.parar(); lienzo.width = lienzo.height = 0; lienzo.remove(); bombas = cohetes = polvo = confeti = []; }
    };
  }

  function ajustar() {
    if (!cielo) return;
    if (reducido.matches) cielo.fija();
    else if (document.hidden || !enPantalla || raiz.classList.contains('paused26')) cielo.parar();
    else cielo.seguir();
  }
  const observador = new IntersectionObserver(e => { enPantalla = e[e.length - 1].isIntersecting; ajustar(); });
  const medidas = new ResizeObserver(() => { if (cielo) { cielo.medir(); if (reducido.matches) cielo.fija(); } });

  latido();
  if (!estado) return;
  cielo = crearCielo(); cielo.medir();
  if (estado === 'feliz') cielo.celebrar();
  observador.observe(hero); medidas.observe(hero); ajustar();
  document.addEventListener('visibilitychange', () => { latido(); ajustar(); }, con);
  addEventListener('pageshow', () => { latido(); ajustar(); }, con);
  reducido.addEventListener('change', ajustar, con);
  if (boton) boton.addEventListener('click', ajustar, con);
})();
