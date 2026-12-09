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
  const BANDAS = ['Mala', 'Pobre', 'Aceptable', 'Buena', 'Excelente'];
  const banda = v => Math.min(4, Math.floor(v / 20));
  const NOMBRE_CODEC = { mp3: 'MP3', aac: 'AAC', opus: 'Opus' };
  // Curiosidades entre pantallas: hablan de los códecs en general, nunca de lo que se acaba de oír
  const DATOS = [
    'MP3 nació en el Fraunhofer IIS a finales de los 80; la primera canción usada para afinarlo fue «Tom’s Diner» de Suzanne Vega.',
    'El oído deja de oír un sonido débil si suena justo después de otro fuerte: es el enmascaramiento temporal, y los códecs lo aprovechan.',
    'Opus es el códec obligatorio de WebRTC: está detrás de muchas videollamadas que haces en el navegador.',
    'Un CD gasta 1411 kbps. A 128 kbps un códec tira más del 90 % de los datos… y a menudo no lo notas.',
    'El «pre-eco» es ruido que aparece antes de un golpe: el códec lo reparte por toda su ventana de análisis.',
    'Las castañuelas son un clásico para torturar códecs: golpes secos separados por silencio.',
    'AAC fue diseñado como sucesor de MP3 y es el formato habitual del ecosistema de Apple.',
    'Por debajo de cierta tasa, MP3 y AAC cortan los agudos: a 64 kbps muchos no pasan de 11-13 kHz.',
    'Las anclas de 3,5 y 7 kHz de esta prueba son el original con los agudos cortados: sirven de «regla» para la escala.',
    'MUSHRA significa MUltiple Stimuli with Hidden Reference and Anchor: varios estímulos, referencia oculta y anclas.',
    'Opus cambia el tamaño de su ventana entre 2,5 y 20 ms; MP3 trabaja con bloques mucho más largos.',
  ];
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
    ['v-inicio', 'v-fin', 'v-entreacto'].forEach(v => $(v).classList.add('oculto'));
    $('v-pantalla').classList.remove('entra'); void $('v-pantalla').offsetWidth; $('v-pantalla').classList.add('entra');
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
        f.oninput = () => {
          pantalla.valores[clave] = Number(f.value);
          v.textContent = f.value;
          d.dataset.banda = banda(Number(f.value));
          d.title = BANDAS[d.dataset.banda];
        };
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
    if (!def.entrenamiento) {
      estado.tiempos = [...(estado.tiempos || []), (performance.now() - tInicio) / 1000];
    }
    guardarLocal();
    if (!def.entrenamiento) guardarRemoto();
    if (estado.completado) { terminar(); return; }
    if (def.entrenamiento) { mostrarPantalla(); return; }
    entreacto(def, estimulos, valores);
  };

  /* Pausa breve entre pantallas: ¿encontraste el original escondido?, un dato
     curioso y, al cambiar de sesión, un descanso. No revela qué códec era cada letra. */
  function entreacto(def, estimulos, valores) {
    const letraRef = LETRAS[estimulos.indexOf('ref')];
    const notaRef = valores.ref;
    const acierto = notaRef >= 90;
    estado.aciertos = (estado.aciertos || 0) + (acierto ? 1 : 0);
    const siguiente = definicion(estado.orden[estado.indice]);
    const cambioSesion = siguiente.sesion !== def.sesion;
    const hechas = estado.indice - 1, total = estado.orden.length - 1;
    const medio = estado.tiempos.reduce((a, b) => a + b, 0) / estado.tiempos.length;
    const quedan = Math.max(1, Math.round((total - hechas) * medio / 60));
    $('v-pantalla').classList.add('oculto');
    const v = $('v-entreacto');
    v.classList.remove('oculto');
    v.classList.remove('entra'); void v.offsetWidth; v.classList.add('entra');
    $('e-icono').textContent = acierto ? '✓' : '·';
    $('e-icono').dataset.ok = String(acierto);
    $('e-titulo').textContent = acierto
      ? `¡Bien! El original escondido era la ${letraRef} y le diste ${notaRef}.`
      : `El original escondido era la ${letraRef}; le diste ${notaRef}. ¡En la siguiente!`;
    $('e-racha').textContent = `Has encontrado el original en ${estado.aciertos} de ${hechas} pantallas · quedan ${total - hechas} (unos ${quedan} min)`;
    $('e-dato').textContent = DATOS[(hechas - 1) % DATOS.length];
    $('e-descanso').classList.toggle('oculto', !cambioSesion);
    $('b-continuar').textContent = cambioSesion ? 'Empezar la sesión ' + siguiente.sesion : 'Siguiente pantalla';
    $('barra').style.width = `${100 * estado.indice / (total + 1)}%`;
    $('titulo').textContent = `¡${hechas} de ${total} hechas!`;
    $('subtitulo').textContent = cambioSesion ? 'Fin de la sesión ' + def.sesion + '. Tómate un respiro.' : 'Sigue así: cada pantalla dura un par de minutos.';
    $('b-continuar').focus();
  }
  $('b-continuar').onclick = () => { rep.parar(); $('v-entreacto').classList.add('oculto'); mostrarPantalla(); };

  // ---------------------------------------------------------------- minijuego
  /* «¿Cuál es el original?»: ABX rápido con el fragmento del ENTRENAMIENTO (que no
     se puntúa), así no se escuchan de más los fragmentos de la prueba. Los
     niveles van de lo evidente (ancla de 3,5 kHz) a lo casi imposible (Opus 192). */
  const NIVELES = [
    ['ancla35', 'Nivel 1: muy fácil'], ['ancla70', 'Nivel 2: fácil'], ['aac_064', 'Nivel 3: medio'],
    ['mp3_064', 'Nivel 4: difícil'], ['opus_064', 'Nivel 5: muy difícil'], ['opus_192', 'Nivel 6: ¿oído de murciélago?'],
  ];
  const juego = { nivel: 0, puntos: 0, x: null, y: null, resuelto: true, resultados: [] };
  function pintarNiveles() {
    $('j-niveles').replaceChildren(...NIVELES.map((_, i) => {
      const b = document.createElement('i');
      if (juego.resultados[i] === true) b.className = 'ok';
      else if (juego.resultados[i] === false) b.className = 'ko';
      else if (i === juego.nivel) b.className = 'actual';
      return b;
    }));
    $('j-marcador').textContent = `${juego.puntos} ${juego.puntos === 1 ? 'punto' : 'puntos'}`;
  }
  async function rondaJuego() {
    if (juego.nivel >= NIVELES.length) {
      const frase = juego.puntos === 6 ? '¡Pleno! Tienes un oído excepcional.' : juego.puntos >= 4 ? '¡Muy buen oído!' : 'Lo difícil es normal: a tasas altas los códecs son casi transparentes.';
      $('j-res').textContent = `Fin del juego: ${juego.puntos} de 6. ${frase}`;
      $('j-empezar').textContent = 'Jugar otra vez';
      $('j-empezar').classList.remove('oculto');
      juego.nivel = 0; juego.puntos = 0; juego.resultados = [];
      return;
    }
    const e = exp.entrenamiento.fragmento;
    const [cond, nombre] = NIVELES[juego.nivel];
    $('j-nivel').textContent = `${nombre}. Escucha X e Y y elige el original.`;
    $('j-res').textContent = 'Cargando…';
    await rep.iniciar();
    await Promise.all(['ref', cond].map(c => rep.cargar(`juego/${c}`, rutaAudio(exp.ruta_audio, e, c))));
    rep.region = [0, null];
    const xEsRef = Math.random() < 0.5;
    juego.x = xEsRef ? 'juego/ref' : `juego/${cond}`;
    juego.y = xEsRef ? `juego/${cond}` : 'juego/ref';
    juego.resuelto = false;
    $('j-res').textContent = '';
    pintarNiveles();
    rep.reproducir(juego.x);
  }
  function responder(eligeX) {
    if (juego.resuelto) return;
    juego.resuelto = true;
    const ok = (eligeX ? juego.x : juego.y) === 'juego/ref';
    juego.resultados[juego.nivel] = ok;
    if (ok) juego.puntos++;
    const comprimido = NIVELES[juego.nivel][0];
    const etiqueta = NOMBRES[comprimido] || comprimido.replace('_0', ' ').replace('_', ' ').toUpperCase() + ' kbps';
    $('j-res').textContent = `${ok ? '✓ ¡Correcto!' : '✗ Casi.'} La otra era ${etiqueta}.`;
    juego.nivel++;
    pintarNiveles();
    setTimeout(rondaJuego, 1400);
  }
  $('j-empezar').onclick = () => { $('j-empezar').classList.add('oculto'); $('j-res').textContent = ''; pintarNiveles(); rondaJuego(); };
  $('j-x').onclick = () => { if (juego.x) rep.sonando() === juego.x ? rep.parar() : rep.reproducir(juego.x); };
  $('j-y').onclick = () => { if (juego.y) rep.sonando() === juego.y ? rep.parar() : rep.reproducir(juego.y); };
  $('j-es-x').onclick = () => responder(true);
  $('j-es-y').onclick = () => responder(false);

  async function terminar() {
    rep.olvidar();
    $('v-pantalla').classList.add('oculto');
    $('v-fin').classList.remove('oculto');
    $('barra').style.width = '100%';
    $('titulo').textContent = 'Prueba completada';
    $('subtitulo').textContent = `${estado.filas.length} puntuaciones de ${estado.oyente.alias}.`;
    $('f-csv').value = csv();
    pintarPerfil();
    $('f-estado').textContent = 'Guardando…';
    const donde = await guardarRemoto();
    $('f-estado').textContent = donde.length
      ? 'Tus respuestas se han guardado automáticamente. No hace falta que hagas nada más.'
      : 'No se han podido guardar solas: descarga el CSV o cópialo y envíaselo a quien organiza la prueba.';
  }

  /* «Tu perfil de oyente»: se calcula solo con sus propias respuestas. */
  function pintarPerfil() {
    const filas = estado.filas;
    const pant = [...new Set(filas.map(f => f.pantalla))];
    const refOk = pant.filter(p => filas.some(f => f.pantalla === p && f.condicion === 'ref' && f.puntuacion >= 90)).length;
    const media = sel => { const v = filas.filter(sel).map(f => Number(f.puntuacion)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const ancla = media(f => f.condicion === 'ancla35');
    const codecs = ['mp3', 'aac', 'opus'].map(c => ({ c, m: media(f => f.condicion.startsWith(c + '_')) })).filter(x => x.m !== null).sort((a, b) => b.m - a.m);
    const pctRef = pant.length ? refOk / pant.length : 0;
    let titulo = 'Oyente en formación';
    if (pctRef >= 0.85 && ancla !== null && ancla < 30) titulo = 'Oído de oro';
    else if (pctRef >= 0.6) titulo = 'Oído fino';
    $('p-titulo-perfil').textContent = titulo;
    const tarjetas = [
      ['Original escondido encontrado', `${refOk} de ${pant.length}`],
      ['Nota media al ancla de 3,5 kHz', ancla === null ? '—' : `${Math.round(ancla)}`],
      ['Tu códec favorito', codecs.length ? NOMBRE_CODEC[codecs[0].c] : '—'],
    ];
    $('p-cifras').replaceChildren(...tarjetas.map(([a, b]) => {
      const d = document.createElement('div'); d.className = 'tarjeta';
      const n = document.createElement('b'); n.textContent = b;
      const t = document.createElement('span'); t.textContent = a;
      d.append(n, t); return d;
    }));
    const barras = codecs.map(({ c, m }) => {
      const d = document.createElement('div'); d.className = 'pbarra';
      const n = document.createElement('span'); n.textContent = NOMBRE_CODEC[c];
      const p = document.createElement('div'); p.className = 'pista';
      const i = document.createElement('i'); i.dataset.codec = c; i.style.width = '0%';
      p.appendChild(i);
      const v = document.createElement('span'); v.textContent = Math.round(m);
      d.append(n, p, v);
      requestAnimationFrame(() => requestAnimationFrame(() => { i.style.width = `${m}%`; }));
      return d;
    });
    $('p-barras').replaceChildren(...barras);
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
