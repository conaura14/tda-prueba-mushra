/* Motor de audio compartido por la demo y la prueba MUSHRA.
 *
 * Todos los estímulos de una pantalla se decodifican en memoria (AudioBuffer)
 * y se reproducen en bucle. Al cambiar de estímulo, el nuevo arranca EN LA MISMA
 * POSICIÓN en la que iba el anterior, con un fundido cruzado de 8 ms: así el
 * oyente compara el mismo instante de la música sin clics ni saltos, como exige
 * BS.1534-3 ("seamless switching").
 */
'use strict';

const FUNDIDO_S = 0.008;

class Reproductor {
  constructor() {
    this.ctx = null;
    this.buffers = new Map();
    this.voz = null;            // {fuente, ganancia, clave}
    this.t0 = 0;                // ctx.currentTime al arrancar la fuente actual
    this.pos0 = 0;              // posición del buffer en ese instante
    this.region = [0, null];    // bucle [inicio, fin] en segundos (fin null = final)
    this.alCambiar = () => {};
  }

  async iniciar() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      try { this.ctx = new AC({ sampleRate: 48000 }); } catch (e) { this.ctx = new AC(); }
      this.analizador = this.ctx.createAnalyser();
      this.analizador.fftSize = 4096;
      this.analizador.smoothingTimeConstant = 0.6;
      this.analizador.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  /* Descarga y decodifica; informa del progreso en bytes. */
  async cargar(clave, url, progreso) {
    if (this.buffers.has(clave)) return this.buffers.get(clave);
    await this.iniciar();
    const r = await fetch(url);
    if (!r.ok) throw new Error(`No se pudo cargar ${url} (${r.status})`);
    const total = Number(r.headers.get('Content-Length')) || 0;
    let datos;
    if (r.body && r.body.getReader) {
      const lector = r.body.getReader();
      const trozos = []; let recibidos = 0;
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        trozos.push(value); recibidos += value.length;
        if (progreso) progreso(recibidos, total);
      }
      datos = new Uint8Array(recibidos);
      let o = 0; for (const t of trozos) { datos.set(t, o); o += t.length; }
      datos = datos.buffer;
    } else {
      datos = await r.arrayBuffer();
    }
    const buf = await this.ctx.decodeAudioData(datos);
    this.buffers.set(clave, buf);
    return buf;
  }

  registrar(clave, buffer) { this.buffers.set(clave, buffer); }

  duracion() {
    const b = this.buffers.values().next().value;
    return b ? b.duration : 0;
  }

  limites() {
    const fin = this.region[1] ?? this.duracion();
    return [this.region[0], Math.max(fin, this.region[0] + 0.25)];
  }

  posicion() {
    if (!this.voz) return this.pos0;
    const [a, b] = this.limites();
    let p = this.pos0 + (this.ctx.currentTime - this.t0);
    if (p >= b) p = a + ((p - a) % (b - a));
    return p;
  }

  sonando() { return this.voz ? this.voz.clave : null; }

  reproducir(clave) {
    const buf = this.buffers.get(clave);
    if (!buf) return;
    const [a, b] = this.limites();
    let pos = this.voz ? this.posicion() : this.pos0;
    if (pos < a || pos >= b) pos = a;
    const ahora = this.ctx.currentTime;
    this._soltar(ahora);
    const fuente = this.ctx.createBufferSource();
    fuente.buffer = buf;
    fuente.loop = true;
    fuente.loopStart = a;
    fuente.loopEnd = b;
    const ganancia = this.ctx.createGain();
    ganancia.gain.setValueAtTime(0, ahora);
    ganancia.gain.linearRampToValueAtTime(1, ahora + FUNDIDO_S);
    fuente.connect(ganancia).connect(this.analizador);
    fuente.start(ahora, pos);
    this.voz = { fuente, ganancia, clave };
    this.t0 = ahora; this.pos0 = pos;
    this.alCambiar(clave);
  }

  parar() {
    if (!this.voz) return;
    this.pos0 = this.region[0];
    this._soltar(this.ctx.currentTime);
    this.voz = null;
    this.alCambiar(null);
  }

  fijarRegion(inicio, fin) {
    const clave = this.sonando();
    this.region = [inicio, fin];
    this.pos0 = inicio;
    if (clave) { this._soltar(this.ctx.currentTime); this.voz = null; this.reproducir(clave); }
  }

  olvidar() { this.parar(); this.buffers.clear(); this.region = [0, null]; this.pos0 = 0; }

  _soltar(ahora) {
    if (!this.voz) return;
    const { fuente, ganancia } = this.voz;
    ganancia.gain.cancelScheduledValues(ahora);
    ganancia.gain.setValueAtTime(ganancia.gain.value, ahora);
    ganancia.gain.linearRampToValueAtTime(0, ahora + FUNDIDO_S);
    fuente.stop(ahora + FUNDIDO_S + 0.01);
  }
}

/* Barajado de Fisher-Yates (aleatorización de pantallas y estímulos). */
function barajar(v) {
  const a = v.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function escapar(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function rutaAudio(plantilla, fragmento, condicion) {
  return plantilla.replace('{fragmento}', fragmento).replace('{condicion}', condicion);
}

/* Espectrograma en cascada sobre un <canvas>, en escala de frecuencia logarítmica. */
function espectrograma(canvas, analizador, fs) {
  const g = canvas.getContext('2d', { alpha: false });
  const datos = new Float32Array(analizador.frequencyBinCount);
  const fMin = 50, fMax = fs / 2;
  function dibujar() {
    const W = canvas.width = canvas.clientWidth * devicePixelRatio;
    const H = canvas.height = canvas.clientHeight * devicePixelRatio;
    g.fillStyle = '#1A0712'; g.fillRect(0, 0, W, H);   // al cambiar de tamaño el lienzo se borra
    return [W, H];
  }
  let [W, H] = dibujar();
  new ResizeObserver(() => { [W, H] = dibujar(); }).observe(canvas);
  function color(v) { // v en [0, 1] -> ciruela, frambuesa, rosa chicle, blanco
    const r = Math.round(60 + 195 * Math.min(1, v * 1.35));
    const gg = Math.round(15 + 240 * Math.min(1, Math.max(0, (v - 0.5) * 2)));
    const b = Math.round(45 + 150 * Math.min(1, v * 1.1));
    return `rgb(${r},${gg},${Math.min(255, b)})`;
  }
  function paso() {
    analizador.getFloatFrequencyData(datos);
    g.drawImage(canvas, 1, 0, W - 1, H, 0, 0, W - 1, H);   // desplaza una columna a la izquierda
    const col = W - 1;
    for (let y = 0; y < H; y++) {
      const f = fMin * Math.pow(fMax / fMin, 1 - y / H);
      const i = Math.min(datos.length - 1, Math.round(f / fMax * datos.length));
      const v = Math.min(1, Math.max(0, (datos[i] + 120) / 90));
      g.fillStyle = v < 0.02 ? '#1A0712' : color(v);
      g.fillRect(col, y, 1, 1);
    }
    requestAnimationFrame(paso);
  }
  g.fillStyle = '#1A0712'; g.fillRect(0, 0, W, H);
  requestAnimationFrame(paso);
  return f => (1 - Math.log(f / fMin) / Math.log(fMax / fMin)); // posición relativa de una frecuencia
}
