/* Prueba MUSHRA (ITU-R BS.1534-3) — lógica de la página.
 *
 * Flujo: datos del oyente -> entrenamiento (sin puntuar) -> pantallas en orden
 * aleatorio -> guardado. En cada pantalla se baraja el orden de los estímulos y
 * se exige (como en la norma) haber escuchado todos y dar 100 a alguno.
 *
 * Guardado, por orden de preferencia:
 *  1. Si la página se sirve como Artifact con base de datos: documento
 *     respuestas/<id de usuario>, que el organizador lee al final.
 *  2. Si datos/config.json trae `url_respuestas` (un Google Apps Script), se envía
 *     allí y llega a una hoja de cálculo (ver hoja_respuestas.gs).
 *  3. Si se sirve con `python servidor.py`: POST /respuestas, que escribe un CSV.
 *  3. Siempre: copia en localStorage, botón de descarga y botón de copiar.
 */
'use strict';
{
  const LETRAS = 'ABCDEFGHIJKL';
  const CLAVE_LOCAL = 'tda-mushra-v1';
  const COLUMNAS = ['oyente', 'pantalla', 'sesion', 'fragmento', 'condicion', 'puntuacion',
    'orden', 'tiempo_s', 'edad', 'auriculares', 'experiencia', 'fecha'];
  const NOMBRES = { ref: 'Original', ancla35: 'Ancla 3,5 kHz', ancla70: 'Ancla 7 kHz' };
  const $ = id => document.getElementById(id);

  const rep = new Reproductor();
  let exp = null, estado = null, pantalla = null, tInicio = 0;
  let db = null, idUsuario = null, urlHoja = '';

  // ---------------------------------------------------------------- persistencia
  function leerLocal() { try { return JSON.parse(localStorage.getItem(CLAVE_LOCAL)); } catch (e) { return null; } }
  function guardarLocal() { try { localStorage.setItem(CLAVE_LOCAL, JSON.stringify(estado)); } catch (e) { /* sin almacenamiento */ } }

  function csv() {
    const celda = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    return [COLUMNAS.join(','), ...estado.filas.map(f => COLUMNAS.map(c => celda(f[c] ?? '')).join(','))].join('\n');
  }

  async function conectarBase() {
    if (!window.claude || !window.claude.use) return;
    try {
      const [d, u] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      if (d && u) { idUsuario = await u.id(); db = d; }
    } catch (e) { db = null; }
  }

  async function guardarRemoto() {
    const datos = { alias: estado.oyente.alias, actualizado: new Date().toISOString(),
      completado: estado.completado, filas: estado.filas };
    const resultados = [];
    if (db && idUsuario) {
      try { await db.doc('respuestas/' + idUsuario).set(datos); resultados.push('nube'); } catch (e) { /* sin permiso */ }
    }
    if (/^https:\/\/script\.google\.com\//.test(urlHoja)) {
      // Google Apps Script: se envía como texto para evitar la petición previa CORS
      try { await fetch(urlHoja, { method: 'POST', mode: 'no-cors', body: JSON.stringify(datos) }); resultados.push('hoja'); } catch (e) { /* sin red */ }
    }
    try {
      const r = await fetch('respuestas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
      if (r.ok) resultados.push('servidor');
    } catch (e) { /* no hay servidor local */ }
    return resultados;
  }

  // ---------------------------------------------------------------- inicio
  async function arrancar() {
    exp = await (await fetch('datos/experimento.json')).json();
    try { urlHoja = ((await (await fetch('datos/config.json')).json()).url_respuestas || '').trim(); } catch (e) { urlHoja = ''; }
    conectarBase();
    const previo = leerLocal();
    if (previo && !previo.completado && previo.orden) {
      const nota = $('reanudar');
      nota.hidden = false;
      nota.textContent = `Hay una prueba a medias de «${previo.oyente.alias}» (pantalla ${previo.indice + 1} de ${previo.orden.length}). `;
      const b = document.createElement('button');
      b.className = 'boton secundario'; b.type = 'button'; b.textContent = 'Continuarla';
      b.onclick = () => { estado = previo; mostrarPantalla(); };
      nota.appendChild(b);
    }
    $('auriculares').onchange = e => { $('aviso-bt').hidden = !/Bluetooth/.test(e.target.value); };
    $('form-oyente').onsubmit = async e => {
      e.preventDefault();
      await rep.iniciar();
      const sesiones = $('sesion').value.split('');
      const elegidas = exp.pantallas.filter(p => sesiones.includes(p.sesion));
      // Se hace primero una sesión completa y luego la otra, en orden aleatorio dentro de cada una
      const orden = barajar(sesiones).flatMap(s => barajar(elegidas.filter(p => p.sesion === s)).map(p => p.id));
      estado = {
        oyente: { alias: $('alias').value.trim(), edad: $('edad').value, auriculares: $('auriculares').value, experiencia: $('experiencia').value },
        orden: ['entrenamiento', ...orden], indice: 0, filas: [], completado: false,
      };
      guardarLocal();
      mostrarPantalla();
    };
  }

  // ---------------------------------------------------------------- pantallas
  function definicion(id) {
    if (id === 'entrenamiento') {
      const e = exp.entrenamiento;
      return { id, fragmento: e.fragmento, sesion: '-', condiciones: e.condiciones, entrenamiento: true, titulo: 'Entrenamiento' };
    }
    return exp.pantallas.find(p => p.id === id);
  }

  async function mostrarPantalla() {
    ['v-inicio', 'v-fin'].forEach(v => $(v).classList.add('oculto'));
    $('v-pantalla').classList.remove('oculto');
    rep.olvidar();
    const def = definicion(estado.orden[estado.indice]);
    const n = estado.orden.length - 1;
    $('barra').style.width = `${100 * estado.indice / (n + 1)}%`;
    $('titulo').textContent = def.entrenamiento ? 'Entrenamiento' : `Pantalla ${estado.indice} de ${n}`;
    $('subtitulo').textContent = def.entrenamiento
      ? 'Aquí no se puntúa: escucha cómo suenan la referencia, las anclas y distintos códecs para calibrar tu oído.'
      : `Sesión ${def.sesion}. Fragmento: ${def.titulo}.`;
    $('p-titulo').textContent = def.entrenamiento ? 'Familiarízate con la escala' : 'Puntúa cada versión frente a la referencia';
    $('p-ayuda').textContent = def.entrenamiento
      ? 'Pulsa cada botón; cambiar entre ellos mantiene la posición. Atajos: R = referencia, 1-9 = versiones, espacio = parar.'
      : 'Escucha todas. Una de ellas es el original escondido: dale 100. Atajos: R = referencia, 1-9 = versiones, espacio = parar.';
    const estimulos = def.entrenamiento ? def.condiciones.slice() : barajar(def.condiciones);
    pantalla = { def, estimulos, oidos: new Set(), valores: Object.fromEntries(estimulos.map(c => [c, 50])) };
    pintarConsola();
    $('b-siguiente').disabled = true;
    $('p-falta').classList.add('oculto');
    // Carga con progreso real (bytes recibidos)
    const claves = ['__ref', ...estimulos];
    const recibido = {};
    let total = 0;
    try {
      await Promise.all(claves.map(c => {
        const cond = c === '__ref' ? 'ref' : c;
        return rep.cargar(c, rutaAudio(exp.ruta_audio, def.fragmento, cond), (b, t) => {
          recibido[c] = b; total = Math.max(total, t * claves.length);
          const suma = Object.values(recibido).reduce((a, x) => a + x, 0);
          $('p-cargando').textContent = `Cargando audio… ${(suma / 1e6).toFixed(1)} MB`;
        });
      }));
    } catch (e) {
      $('p-cargando').textContent = `No se pudo cargar el audio: ${e.message}`;
      return;
    }
    $('p-cargando').textContent = '';
    actualizarRegion();
    $('b-siguiente').disabled = false;
    tInicio = performance.now();
  }

  function pintarConsola() {
    const c = $('consola');
    c.replaceChildren();
    const { def, estimulos } = pantalla;
    const fila = (clave, etiqueta, conFader) => {
      const d = document.createElement('div');
      d.className = 'fila' + (clave === '__ref' ? ' referencia' : ' sin-oir');
      d.dataset.clave = clave;
      const b = document.createElement('button');
      b.className = 'boton'; b.type = 'button'; b.textContent = etiqueta;
      b.onclick = () => tocar(clave);
      d.appendChild(b);
      if (conFader) {
        const f = document.createElement('input');
        f.type = 'range'; f.min = 0; f.max = 100; f.step = 1; f.value = 50; f.className = 'fader';
        f.setAttribute('aria-label', `Puntuación de ${etiqueta}`);
        const v = document.createElement('span'); v.className = 'valor'; v.textContent = '50';
        f.oninput = () => { pantalla.valores[clave] = Number(f.value); v.textContent = f.value; };
        d.append(f, v);
      } else {
        const t = document.createElement('span'); t.className = 'nota';
        t.textContent = clave === '__ref' ? 'Original sin comprimir' : '';
        d.append(t, document.createElement('span'));
      }
      c.appendChild(d);
    };
    fila('__ref', 'Referencia', false);
    estimulos.forEach((cond, i) => {
      const nombre = def.entrenamiento ? (NOMBRES[cond] || cond.replace('_0', ' ').replace('_', ' ').toUpperCase() + ' kbps') : LETRAS[i];
      fila(cond, nombre, !def.entrenamiento);
    });
  }

  function tocar(clave) {
    if (rep.sonando() === clave) { rep.parar(); return; }
    rep.reproducir(clave);
    if (clave !== '__ref') pantalla.oidos.add(clave);
  }

  rep.alCambiar = clave => {
    document.querySelectorAll('.fila').forEach(f => {
      f.classList.toggle('sonando', f.dataset.clave === clave);
      if (pantalla && pantalla.oidos.has(f.dataset.clave)) f.classList.remove('sin-oir');
    });
  };

  function actualizarRegion() {
    const d = rep.duracion();
    let a = $('r-ini').value / 1000 * d, b = $('r-fin').value / 1000 * d;
    if (b - a < 0.5) { b = Math.min(d, a + 0.5); }
    rep.fijarRegion(a, b);
    $('zona').style.left = `${100 * a / d}%`;
    $('zona').style.width = `${100 * (b - a) / d}%`;
    $('r-texto').textContent = `${a.toFixed(1)} s – ${b.toFixed(1)} s`;
  }
  $('r-ini').oninput = actualizarRegion;
  $('r-fin').oninput = actualizarRegion;
  $('b-parar').onclick = () => rep.parar();

  (function animarCursor() {
    const d = rep.duracion();
    if (d) $('cursor').style.left = `${100 * rep.posicion() / d}%`;
    requestAnimationFrame(animarCursor);
  })();

  document.addEventListener('keydown', e => {
    if ($('v-pantalla').classList.contains('oculto') || e.target.tagName === 'INPUT' && e.target.type === 'text') return;
    if (e.key === ' ') { e.preventDefault(); rep.parar(); }
    else if (e.key.toLowerCase() === 'r') tocar('__ref');
    else if (/^[1-9]$/.test(e.key) && pantalla.estimulos[e.key - 1]) tocar(pantalla.estimulos[e.key - 1]);
  });

  $('b-siguiente').onclick = async () => {
    const { def, estimulos, valores, oidos } = pantalla;
    if (!def.entrenamiento) {
      const faltan = estimulos.filter(c => !oidos.has(c)).map(c => LETRAS[estimulos.indexOf(c)]);
      const hayCien = Object.values(valores).some(v => v === 100);
      const msg = [];
      if (faltan.length) msg.push(`Te falta escuchar: ${faltan.join(', ')}.`);
      if (!hayCien) msg.push('Al menos una versión debe tener 100 (la que suene igual que la referencia).');
      if (msg.length) { $('p-falta').textContent = msg.join(' '); $('p-falta').classList.remove('oculto'); return; }
      const t = ((performance.now() - tInicio) / 1000).toFixed(0);
      const o = estado.oyente;
      estado.filas = estado.filas.filter(f => f.pantalla !== def.id);
      estimulos.forEach((cond, i) => estado.filas.push({
        oyente: o.alias, pantalla: def.id, sesion: def.sesion, fragmento: def.fragmento, condicion: cond,
        puntuacion: valores[cond], orden: i + 1, tiempo_s: t, edad: o.edad, auriculares: o.auriculares,
        experiencia: o.experiencia, fecha: new Date().toISOString(),
      }));
    }
    rep.parar();
    estado.indice += 1;
    estado.completado = estado.indice >= estado.orden.length;
    guardarLocal();
    if (!def.entrenamiento) guardarRemoto();
    if (estado.completado) terminar(); else mostrarPantalla();
  };

  async function terminar() {
    rep.olvidar();
    $('v-pantalla').classList.add('oculto');
    $('v-fin').classList.remove('oculto');
    $('barra').style.width = '100%';
    $('titulo').textContent = 'Prueba completada';
    $('subtitulo').textContent = `${estado.filas.length} puntuaciones de ${estado.oyente.alias}.`;
    $('f-csv').value = csv();
    $('f-estado').textContent = 'Guardando…';
    const donde = await guardarRemoto();
    $('f-estado').textContent = donde.length
      ? 'Tus respuestas se han guardado automáticamente. No hace falta que hagas nada más.'
      : 'No se han podido guardar solas: descarga el CSV o cópialo y envíaselo a quien organiza la prueba.';
  }

  $('b-copiar').onclick = async () => {
    try { await navigator.clipboard.writeText(csv()); $('b-copiar').textContent = 'Copiado'; }
    catch (e) { $('f-csv').select(); $('b-copiar').textContent = 'Selecciona y copia el texto de abajo'; }
  };
  $('b-descargar').onclick = async () => {
    const nombre = `mushra_${estado.oyente.alias.replace(/[^\w-]+/g, '_')}.csv`;
    try {
      const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
      if (dl) { await dl.save({ filename: nombre, data: csv() }); return; }
    } catch (e) { /* sigue con la descarga normal */ }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv()], { type: 'text/csv' }));
    a.download = nombre; a.click();
  };

  arrancar().catch(e => { $('subtitulo').textContent = `Error al iniciar: ${e.message}`; });
}
