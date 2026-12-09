/**
 * Recogida de respuestas MUSHRA en una hoja de Google (Google Apps Script).
 *
 * 1. Crea una hoja de cálculo nueva en Google Drive.
 * 2. Extensiones > Apps Script. Borra lo que haya y pega este fichero. Guarda.
 * 3. Implementar > Nueva implementación > tipo «Aplicación web».
 *    Ejecutar como: Yo.  Quién tiene acceso: Cualquier usuario.  Implementar.
 * 4. Copia la URL que termina en /exec y pégala en web/datos/config.json:
 *      {"url_respuestas": "https://script.google.com/macros/s/.../exec"}
 *
 * Cada vez que un oyente termina una pantalla se reescriben sus filas, así que
 * la hoja tiene siempre una copia al día. Para analizar: Archivo > Descargar >
 * CSV, guardarlo en respuestas_mushra/ y `python -m labcodec analizar`.
 */
const COLUMNAS = ['oyente', 'pantalla', 'sesion', 'fragmento', 'condicion', 'puntuacion',
  'orden', 'tiempo_s', 'edad', 'auriculares', 'experiencia', 'fecha'];

function doPost(e) {
  const datos = JSON.parse(e.postData.contents);
  const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  const bloqueo = LockService.getScriptLock();
  bloqueo.waitLock(20000);
  try {
    if (hoja.getLastRow() === 0) hoja.appendRow(COLUMNAS);
    // Quita las filas anteriores de este oyente y escribe las actuales
    const valores = hoja.getDataRange().getValues();
    for (let i = valores.length - 1; i >= 1; i--) {
      if (String(valores[i][0]) === String(datos.alias)) hoja.deleteRow(i + 1);
    }
    const filas = (datos.filas || []).map(f => COLUMNAS.map(c => f[c] === undefined ? '' : f[c]));
    if (filas.length) hoja.getRange(hoja.getLastRow() + 1, 1, filas.length, COLUMNAS.length).setValues(filas);
  } finally {
    bloqueo.releaseLock();
  }
  return ContentService.createTextOutput('ok');
}
