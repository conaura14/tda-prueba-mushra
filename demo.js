/* Demo «¿Qué se pierde al comprimir?»: escucha comparada + espectrograma + métricas. */
'use strict';
{
  const $ = id => document.getElementById(id);
  const COLOR = { mp3: '#257de0', aac: '#f47230', opus: '#00b894' };
  const NOMBRE = { mp3: 'MP3', aac: 'AAC', opus: 'Opus' };
  const RUTA = 'audio/{fragmento}/{condicion}.wav';
  const rep = new Reproductor();
  let datos = null, sel = { frag: 'castanuelas', codec: 'mp3', tasa: 64 };
  let posFrecuencia = null, ronda = null, aciertos = 0, rondas = 0, version = 0;

  const cond = (c, k) => `${c}_${String(k).padStart(3, '0')}`;
  const fmt = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v)) ? '—' : Number(v).toFixed(d).replace('.', ',');

  function chips(contenedor, opciones, actual, alElegir) {
    const c = $(contenedor);
    c.replaceChildren(...opciones.map(([valor, texto]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'chip'; b.textContent = texto;
      b.setAttribute('aria-pressed', String(valor === actual));
      b.onclick = () => alElegir(valor);
      return b;
    }));
  }

  function pintarSelectores() {
    chips('s-frag', datos.fragmentos.map(f => [f.id, f.titulo.split(',')[0]]), sel.frag, v => { sel.frag = v; cambiar(); });
    chips('s-codec', datos.codecs.map(c => [c.id, NOMBRE[c.id]]), sel.codec, v => { sel.codec = v; cambiar(); });
    chips('s-tasa', datos.tasas.map(k => [k, `${k} kbps`]), sel.tasa, v => { sel.tasa = v; cambiar(); });
    chips('r-opciones', datos.tasas.map(k => [k, `${k}`]), null, apostar);
    const f = datos.fragmentos.find(x => x.id === sel.frag);
    $('reto-frag').textContent = `${f.titulo}. Qué pone a prueba: ${f.reto}. Origen: ${f.origen}.`;
  }

  function metrica(fr, c, k) {
    return datos.metricas.find(m => m.fragmento === fr && m.codec === c && m.kbps_objetivo === k);
  }

  function pintarFicha() {
    const m = metrica(sel.frag, sel.codec, sel.tasa);
    $('f-titulo').textContent = `${NOMBRE[sel.codec]} a ${sel.tasa} kbps`;
    const filas = [
      ['Tasa real medida', `${fmt(m.kbps_real)} kbps`],
      ['NMR (menor es mejor)', `${fmt(m.nmr_db)} dB`],
      ['Tramas con ruido audible', `${fmt(100 * m.tramas_perturbadas, 0)} %`],
      ['Ancho de banda', `${fmt(m.ancho_banda_hz / 1000)} kHz`],
      ['SNR', `${fmt(m.snr_db)} dB`],
      ['SNR segmental', `${fmt(m.snr_seg_db)} dB`],
    ];
    if (m.pesq_wb !== null && !Number.isNaN(m.pesq_wb)) filas.push(['PESQ banda ancha', fmt(m.pesq_wb, 2)]);
    if (m.pre_eco_db !== null && !Number.isNaN(m.pre_eco_db)) filas.push(['Pre-eco (mayor es peor)', `${fmt(m.pre_eco_db)} dB`]);
    $('f-datos').replaceChildren(...filas.flatMap(([a, b]) => {
      const dt = document.createElement('dt'); dt.textContent = a;
      const dd = document.createElement('dd'); dd.textContent = b;
      return [dt, dd];
    }));
    const vals = datos.codecs.map(c => [c.id, -metrica(sel.frag, c.id, sel.tasa).nmr_db]);
    const max = Math.max(30, ...vals.map(v => v[1]));
    $('f-barras').replaceChildren(...vals.map(([c, v]) => {
      const d = document.createElement('div'); d.className = 'barra';
      const n = document.createElement('span'); n.textContent = NOMBRE[c];
      const p = document.createElement('div'); p.className = 'pista';
      const i = document.createElement('i'); i.style.width = `${Math.max(0, 100 * v / max)}%`; i.style.background = COLOR[c];
      p.appendChild(i);
      const t = document.createElement('span'); t.className = 'num'; t.textContent = `${fmt(v)} dB`;
      d.append(n, p, t);
      return d;
    }));
  }

  async function prepararAudio() {
    const mia = ++version;
    const sonaba = rep.sonando();
    const pos = rep.voz ? rep.posicion() : 0;
    $('estado-fig').textContent = 'Cargando audio…';
    const [ref, deg] = await Promise.all([
      rep.cargar(`${sel.frag}/ref`, rutaAudio(RUTA, sel.frag, 'ref')),
      rep.cargar(`${sel.frag}/${cond(sel.codec, sel.tasa)}`, rutaAudio(RUTA, sel.frag, cond(sel.codec, sel.tasa))),
    ]);
    if (mia !== version) return;
    // Diferencia = original - comprimido (ya están alineados muestra a muestra)
    const g = $('amplificar').checked ? 10 : 1;
    const dif = rep.ctx.createBuffer(ref.numberOfChannels, ref.length, ref.sampleRate);
    for (let c = 0; c < ref.numberOfChannels; c++) {
      const a = ref.getChannelData(c), b = deg.getChannelData(c), o = dif.getChannelData(c);
      for (let i = 0; i < o.length; i++) o[i] = g * (a[i] - b[i]);
    }
    rep.buffers.set('ref', ref); rep.buffers.set('cod', deg); rep.buffers.set('dif', dif);
    rep.region = [0, ref.duration];
    if (sonaba && ['ref', 'cod', 'dif'].includes(sonaba)) { rep.pos0 = pos; rep.t0 = rep.ctx.currentTime; rep.reproducir(sonaba); }
    $('estado-fig').textContent = estadoTexto(rep.sonando());
  }

  function estadoTexto(clave) {
    const t = { ref: 'Original', cod: `${NOMBRE[sel.codec]} ${sel.tasa} kbps`, dif: 'Diferencia (lo que cambia)', mis: 'Misterio' };
    return clave ? `Sonando: ${t[clave] || clave}` : 'En pausa';
  }

  rep.alCambiar = clave => {
    $('b-ref').setAttribute('aria-pressed', String(clave === 'ref'));
    $('b-cod').setAttribute('aria-pressed', String(clave === 'cod'));
    $('b-dif').setAttribute('aria-pressed', String(clave === 'dif'));
    $('estado-fig').textContent = estadoTexto(clave);
  };

  async function cambiar() {
    pintarSelectores(); pintarFicha();
    try { await prepararAudio(); } catch (e) { $('estado-fig').textContent = `No se pudo cargar el audio: ${e.message}`; }
  }

  async function tocar(clave) {
    await rep.iniciar();
    if (!posFrecuencia) iniciarEspectrograma();
    if (!rep.buffers.has(clave)) await prepararAudio();
    if (rep.sonando() === clave) rep.parar(); else rep.reproducir(clave);
  }

  function iniciarEspectrograma() {
    posFrecuencia = espectrograma($('lienzo'), rep.analizador, rep.ctx.sampleRate);
    $('ejes').replaceChildren(...[100, 500, 2000, 5000, 11000, 20000].map(f => {
      const s = document.createElement('span');
      s.style.top = `${100 * posFrecuencia(f)}%`;
      s.textContent = f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`;
      return s;
    }));
  }

  // ---------------------------------------------------------------- reto a ciegas
  async function nuevaRonda() {
    await rep.iniciar();
    if (!posFrecuencia) iniciarEspectrograma();
    const c = datos.codecs[Math.floor(Math.random() * datos.codecs.length)].id;
    const k = datos.tasas[Math.floor(Math.random() * datos.tasas.length)];
    ronda = { c, k, resuelta: false };
    $('r-resultado').textContent = 'Cargando…';
    const b = await rep.cargar(`${sel.frag}/${cond(c, k)}`, rutaAudio(RUTA, sel.frag, cond(c, k)));
    await prepararAudio();
    rep.buffers.set('mis', b);
    $('r-resultado').textContent = 'Escucha y apuesta.';
    rep.reproducir('mis');
  }

  function apostar(k) {
    if (!ronda || ronda.resuelta) { $('r-resultado').textContent = 'Pulsa «Nueva ronda» primero.'; return; }
    ronda.resuelta = true; rondas++;
    const ok = k === ronda.k;
    if (ok) aciertos++;
    $('r-marcador').textContent = `${aciertos} / ${rondas}`;
    $('r-resultado').textContent = `${ok ? '¡Acierto!' : 'Fallo.'} Era ${NOMBRE[ronda.c]} a ${ronda.k} kbps (NMR ${fmt(metrica(sel.frag, ronda.c, ronda.k).nmr_db)} dB).`;
  }

  $('b-ref').onclick = () => tocar('ref');
  $('b-cod').onclick = () => tocar('cod');
  $('b-dif').onclick = () => tocar('dif');
  $('b-parar').onclick = () => rep.parar();
  $('amplificar').onchange = () => prepararAudio();
  $('r-nueva').onclick = nuevaRonda;
  $('r-ref').onclick = () => tocar('ref');
  $('r-mis').onclick = () => { if (rep.buffers.has('mis')) { if (rep.sonando() === 'mis') rep.parar(); else rep.reproducir('mis'); } };
  document.addEventListener('keydown', e => {
    if (e.key === '1') tocar('ref'); else if (e.key === '2') tocar('cod'); else if (e.key === '3') tocar('dif');
    else if (e.key === ' ') { e.preventDefault(); rep.parar(); }
  });

  fetch('datos/demo.json').then(r => r.json()).then(d => {
    datos = d; pintarSelectores(); pintarFicha();
  }).catch(e => { $('reto-frag').textContent = `No se pudieron cargar los datos: ${e.message}`; });
}
