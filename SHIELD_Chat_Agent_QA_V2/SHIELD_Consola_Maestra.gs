/**
 * SHIELD_Consola_Maestra.gs
 * Consola Forense SHIELD V2 (Container-Bound en Google Sheet Maestro)
 * ID Sheet Maestro: 1MQBrnO28cLBaWkB3cnrQaZNbnXPr8HxPwt9KvVyVhbU
 *
 * CARACTERÍSTICAS:
 * - Consume ÚNICAMENTE los casos ALTO y MEDIO enviados por el agente a 00_Bandeja_Dictamenes.
 * - Interfaz pulida en 01_Consola_Analista + Sidebar HTML corporativo (#78256f / #c62862).
 * - Triggers: onOpen, onEditInstalable y triggerHorarioLaboral (15:00 a 23:00).
 *
 * INSTALACIÓN:
 * 1. Abrir Extensiones -> Apps Script dentro del Google Sheet Maestro.
 * 2. Pegar este código en Code.gs y crear el archivo HTML "SHIELD_Sidebar".
 * 3. En Services (+) -> Habilitar "BigQuery API".
 * 4. Ejecutar una sola vez la función `instalarTriggersYUI()` para autorizar e instalar triggers.
 */

const BQ_PROJECT_ID = 'crp-qas-dominio-negfin';
const BQ_TABLE_BASE = '`crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.FAC_PREVFRAU_AGENT_EMB_DAILY_V2`';
const BQ_TABLE_USR  = '`crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.FAC_PREVFRAU_USR_SUMMARY_DAILY_V2`';

const ROOT_FOLDER_ID = '1_1YdkAO50vt8t1FrQBiJkwctOFqZPepB';
const TAB_BANDEJA  = '00_Bandeja_Dictamenes';
const TAB_CONSOLA  = '01_Consola_Analista';
const TAB_BITACORA = '02_Bitacora_Estatus';

const PROP_PROCESSED_BANDEJA = 'SHIELD_PROCESSED_BANDEJA_IDS';
const PROP_PROCESSED_ESTATUS = 'SHIELD_PROCESSED_ESTATUS_IDS';
const PROP_DIA_COMPLETO      = 'SHIELD_DIA_COMPLETO';

const HEADERS_BANDEJA = [
  'Fecha_Generacion', 'Batch_Lote', 'Offset_Lote', 'TRJ_NUM', 'NUM_CUENTA',
  'Tienda_Embozo', 'Usuario_VPL_Emisor', 'Nivel_Riesgo_USR_Historico',
  'Nivel_Riesgo_Dictaminado', 'Tipologia', 'Vector_Principal_Dictamen',
  'Diagnostico_Higiene_Contacto', 'Politicas_Aplicables',
  'Accion_Sugerida_Analista', 'Estado_Carga'
];

const HEADERS_BITACORA = [
  'FECHA_PROCESO', 'BATCH_NUM', 'TOTAL_BATCHES', 'OFFSET_LOTE', 'RANGO_CASOS',
  'ESTADO', 'ALTO', 'MEDIO', 'BAJO', 'EXCEL_URL', 'PDF_URL',
  'CORREO_ENVIADO', 'TIMESTAMP', 'DETALLE_ERROR'
];

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('SHIELD Forense')
    .addItem('Abrir Panel Lateral SHIELD', 'abrirPanelLateral')
    .addItem('Sincronizar Drive + Cargar BQ Ahora', 'sincronizarTodoManual')
    .addItem('Cargar Evidencia del Filtro Actual', 'cargarDesdeConsola')
    .addSeparator()
    .addItem('Activar Monitor (cada 15 min, 3pm-11pm)', 'activarMonitorPeriodicoMenu')
    .addItem('Pausar Monitor Automatico', 'detenerMonitorPeriodicoMenu')
    .addSeparator()
    .addItem('Inicializar / Reparar Interfaz', 'inicializarConsolaUI')
    .addItem('Instalar Triggers', 'instalarTriggersYUI')
    .addToUi();
}

function instalarTriggersYUI() {
  inicializarConsolaUI();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));

  ScriptApp.newTrigger('onEditInstalable')
    .forSpreadsheet(ss)
    .onEdit()
    .create();

  // Reactiva el monitor diario a las 15:00 (America/Mexico_City)
  ScriptApp.newTrigger('iniciarMonitorDiario')
    .timeBased()
    .atHour(15)
    .everyDays(1)
    .create();

  activarMonitorPeriodico_();

  SpreadsheetApp.getUi().alert('Interfaz y triggers instalados (monitor cada 15 min de 3:00 pm a 11:00 pm).');
}

function iniciarMonitorDiario() {
  PropertiesService.getScriptProperties().deleteProperty(PROP_DIA_COMPLETO);
  activarMonitorPeriodico_();
}

function activarMonitorPeriodico_() {
  const existe = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'triggerHorarioLaboral');
  if (!existe) {
    ScriptApp.newTrigger('triggerHorarioLaboral')
      .timeBased()
      .everyMinutes(15)
      .create();
  }
}

function detenerMonitorPeriodico_() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'triggerHorarioLaboral')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

function activarMonitorPeriodicoMenu() {
  PropertiesService.getScriptProperties().deleteProperty(PROP_DIA_COMPLETO);
  activarMonitorPeriodico_();
  SpreadsheetApp.getUi().alert('Monitor automatico activado (cada 15 min de 3:00 pm a 11:00 pm).');
}

function detenerMonitorPeriodicoMenu() {
  detenerMonitorPeriodico_();
  SpreadsheetApp.getUi().alert('Monitor automatico pausado.');
}

function abrirPanelLateral() {
  const html = HtmlService.createHtmlOutputFromFile('SHIELD_Sidebar')
    .setTitle('Consola Forense SHIELD V2')
    .setWidth(340);
  SpreadsheetApp.getUi().showSidebar(html);
}

function onEditInstalable(e) {
  if (!e || !e.range) return;
  const sh = e.range.getSheet();
  if (sh.getName() !== TAB_CONSOLA) return;
  const a1 = e.range.getA1Notation();
  if (a1 === 'B4' || a1 === 'D4') {
    cargarDesdeConsola();
  }
}

function triggerHorarioLaboral() {
  const ahora = new Date();
  const horaMx = Number(Utilities.formatDate(ahora, 'America/Mexico_City', 'H'));
  if (horaMx < 15 || horaMx >= 23) return; // Opera unicamente de 3:00 pm a 11:00 pm

  const hoy = Utilities.formatDate(ahora, 'America/Mexico_City', 'yyyy-MM-dd');
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(PROP_DIA_COMPLETO) === hoy) {
    detenerMonitorPeriodico_();
    return;
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;

  try {
    ejecutarCicloSincronizacion_(hoy, props);
  } finally {
    lock.releaseLock();
  }
}

function sincronizarTodoManual() {
  const hoy = Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd');
  const props = PropertiesService.getScriptProperties();
  const res = ejecutarCicloSincronizacion_(hoy, props);
  SpreadsheetApp.getUi().alert(`Sincronizacion completada.\nCSVs Bandeja nuevos: ${res.bandejaCsvs}\nCSVs Estatus nuevos: ${res.estatusCsvs}\nArchivos organizados en subcarpeta: ${res.movidos}\nBigQuery ejecutado: ${res.bqEjecutado ? 'SI' : 'NO (sin pendientes)'}`);
}

function ejecutarCicloSincronizacion_(hoy, props) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const bandejaCsvs = ingerirCsvsBandeja_(ss, props);
  const estatusRes = ingerirCsvsEstatus_(ss, props, hoy);
  const movidos = organizarArchivosPorFecha_();

  const shBandeja = ss.getSheetByName(TAB_BANDEJA);
  let bqEjecutado = false;
  let hayPendientes = false;

  if (shBandeja && shBandeja.getLastRow() >= 2) {
    const data = shBandeja.getDataRange().getDisplayValues();
    const idxFecha = HEADERS_BANDEJA.indexOf('Fecha_Generacion');
    const idxBatch = HEADERS_BANDEJA.indexOf('Batch_Lote');
    const idxEstado = HEADERS_BANDEJA.indexOf('Estado_Carga');

    let targetFecha = null;
    let targetBatch = null;
    for (let i = data.length - 1; i >= 1; i--) {
      if (String(data[i][idxEstado] || '').toUpperCase() === 'PENDIENTE') {
        targetFecha = data[i][idxFecha];
        targetBatch = data[i][idxBatch];
        hayPendientes = true;
        break;
      }
    }

    if (targetFecha) {
      const shConsola = ss.getSheetByName(TAB_CONSOLA);
      if (shConsola) {
        shConsola.getRange('B4').setValue(targetFecha);
        shConsola.getRange('D4').setValue(targetBatch || 'TODOS');
      }
      cargarEvidenciaDesdeBQ(targetFecha, targetBatch || 'TODOS');
      bqEjecutado = true;
      hayPendientes = false; // Ya fueron marcados como CARGADO
    }
  }

  // Auto-apagado: si el día actual alcanzó TOTAL_BATCHES y no quedan pendientes en Bandeja
  if (!hayPendientes && estatusRes.diaHoyCompleto) {
    props.setProperty(PROP_DIA_COMPLETO, hoy);
    detenerMonitorPeriodico_();
  }

  return { bandejaCsvs, estatusCsvs: estatusRes.nuevos, movidos, bqEjecutado };
}

function organizarArchivosPorFecha_() {
  const root = DriveApp.getFolderById(ROOT_FOLDER_ID);
  const files = root.getFiles();
  const folderCache = {};
  const reFecha = /(\d{4}-\d{2}-\d{2})/;
  let movidos = 0;

  while (files.hasNext()) {
    const f = files.next();
    const name = f.getName();
    if (!/^(Informe_Hallazgos_SHIELD_|SHIELD_Bandeja_|Estatus_)/.test(name)) continue;
    const m = name.match(reFecha);
    if (!m) continue;
    const fecha = m[1];

    if (!folderCache[fecha]) {
      const it = root.getFoldersByName(fecha);
      folderCache[fecha] = it.hasNext() ? it.next() : root.createFolder(fecha);
    }
    f.moveTo(folderCache[fecha]);
    movidos++;
  }
  return movidos;
}

function ingerirCsvsBandeja_(ss, props) {
  const processed = new Set(safeJson_(props.getProperty(PROP_PROCESSED_BANDEJA), []));
  const files = DriveApp.searchFiles("title contains 'SHIELD_Bandeja_' and trashed = false");
  const nuevasFilas = [];
  const nuevosIds = [];

  let shBandeja = ss.getSheetByName(TAB_BANDEJA);
  if (!shBandeja) {
    inicializarConsolaUI();
    shBandeja = ss.getSheetByName(TAB_BANDEJA);
  }

  const existentes = new Set();
  if (shBandeja.getLastRow() >= 2) {
    const cur = shBandeja.getRange(2, 1, shBandeja.getLastRow() - 1, 4).getDisplayValues();
    cur.forEach(r => existentes.add(`${String(r[0]).trim()}|${String(r[3]).replace(/^'/, '').trim()}`));
  }

  while (files.hasNext()) {
    const f = files.next();
    const id = f.getId();
    if (processed.has(id)) continue;

    const csvText = f.getBlob().getDataAsString('UTF-8');
    const parsed = Utilities.parseCsv(csvText);
    for (let i = 1; i < parsed.length; i++) {
      const row = parsed[i];
      if (!row || row.length < 9) continue;
      const fecha = String(row[0] || '').trim();
      const trj = String(row[3] || '').replace(/^'/, '').trim();
      if (!fecha || !trj) continue;
      const key = `${fecha}|${trj}`;
      if (existentes.has(key)) continue;
      existentes.add(key);

      const cleanRow = HEADERS_BANDEJA.map((_, cIdx) => {
        let val = row[cIdx] !== undefined ? String(row[cIdx]).trim() : '';
        if (cIdx === 3 || cIdx === 4) val = val.replace(/^'/, '');
        if (cIdx === 14 && !val) val = 'PENDIENTE';
        return val;
      });
      nuevasFilas.push(cleanRow);
    }
    nuevosIds.push(id);
  }

  if (nuevasFilas.length > 0) {
    const startRow = shBandeja.getLastRow() + 1;
    shBandeja.getRange(startRow, 4, nuevasFilas.length, 2).setNumberFormat('@');
    shBandeja.getRange(startRow, 1, nuevasFilas.length, HEADERS_BANDEJA.length).setValues(nuevasFilas);
  }

  if (nuevosIds.length > 0) {
    const updated = [...processed, ...nuevosIds].slice(-300);
    props.setProperty(PROP_PROCESSED_BANDEJA, JSON.stringify(updated));
  }
  return nuevosIds.length;
}

function ingerirCsvsEstatus_(ss, props, hoy) {
  const processed = new Set(safeJson_(props.getProperty(PROP_PROCESSED_ESTATUS), []));
  const files = DriveApp.searchFiles("title contains 'Estatus_' and title contains '_Batch_' and trashed = false");
  const nuevasFilas = [];
  const nuevosIds = [];

  while (files.hasNext()) {
    const f = files.next();
    const id = f.getId();
    if (processed.has(id)) continue;

    const csvText = f.getBlob().getDataAsString('UTF-8');
    const parsed = Utilities.parseCsv(csvText);
    for (let i = 1; i < parsed.length; i++) {
      const row = parsed[i];
      if (!row || row.length < 6 || !String(row[0] || '').trim()) continue;
      nuevasFilas.push(HEADERS_BITACORA.map((_, cIdx) => row[cIdx] !== undefined ? String(row[cIdx]).trim() : ''));
    }
    nuevosIds.push(id);
  }

  let shBit = ss.getSheetByName(TAB_BITACORA);
  if (!shBit && nuevasFilas.length > 0) {
    shBit = ss.insertSheet(TAB_BITACORA);
    shBit.getRange(1, 1, 1, HEADERS_BITACORA.length).setValues([HEADERS_BITACORA])
      .setBackground('#3f203f').setFontColor('#ffffff').setFontWeight('bold');
    shBit.setFrozenRows(1);
  }

  if (shBit && nuevasFilas.length > 0) {
    const startRow = shBit.getLastRow() + 1;
    shBit.getRange(startRow, 1, nuevasFilas.length, HEADERS_BITACORA.length).setValues(nuevasFilas);
  }

  if (nuevosIds.length > 0) {
    const updated = [...processed, ...nuevosIds].slice(-300);
    props.setProperty(PROP_PROCESSED_ESTATUS, JSON.stringify(updated));
  }

  let diaHoyCompleto = false;
  if (shBit && shBit.getLastRow() >= 2) {
    const rows = shBit.getDataRange().getDisplayValues().slice(1);
    rows.forEach(r => {
      if (String(r[0]).trim() === hoy && String(r[5]).toUpperCase().trim() === 'COMPLETADO') {
        const bNum = Number(r[1] || 0);
        const tBatches = Number(r[2] || 0);
        if (tBatches > 0 && bNum >= tBatches) diaHoyCompleto = true;
      }
    });
  }

  return { nuevos: nuevosIds.length, diaHoyCompleto };
}

function cargarDesdeConsola() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(TAB_CONSOLA);
  if (!sh) throw new Error('Ejecuta primero Inicializar Interfaz.');
  const fecha = String(sh.getRange('B4').getDisplayValue() || '').trim();
  const batch = String(sh.getRange('D4').getDisplayValue() || 'TODOS').trim();
  return cargarEvidenciaDesdeBQ(fecha, batch);
}

function getFiltrosDisponibles() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(TAB_BANDEJA);
  if (!sh || sh.getLastRow() < 2) return { fechas: [], batches: ['TODOS'] };

  const data = sh.getDataRange().getDisplayValues().slice(1);
  const fechas = [...new Set(data.map(r => r[0]).filter(Boolean))].sort().reverse();
  const batches = ['TODOS', ...[...new Set(data.map(r => r[1]).filter(Boolean))].sort((a, b) => Number(a) - Number(b))];
  return { fechas, batches };
}

function cargarEvidenciaDesdeBQ(fechaFiltro, batchFiltro) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const shBandeja = ss.getSheetByName(TAB_BANDEJA);
  const shConsola = ss.getSheetByName(TAB_CONSOLA);
  if (!shBandeja || shBandeja.getLastRow() < 2) {
    return { ok: false, msg: 'No hay casos ALTO o MEDIO en 00_Bandeja_Dictamenes.' };
  }

  const allRows = shBandeja.getDataRange().getDisplayValues();
  const rows = allRows.slice(1);

  // Filtrar EXCLUSIVAMENTE ALTO y MEDIO para la Fecha y Batch elegidos
  const seleccionados = [];
  const rowIndicesToMark = [];
  rows.forEach((r, idx) => {
    const fecha = String(r[0] || '').trim();
    const batch = String(r[1] || '').trim();
    const dict = String(r[8] || '').toUpperCase().trim();
    const trj = String(r[3] || '').replace(/^'/, '').trim();
    if (!trj) return;
    if (dict !== 'ALTO' && dict !== 'MEDIO') return;
    if (fechaFiltro && fecha !== fechaFiltro) return;
    if (batchFiltro && batchFiltro !== 'TODOS' && batch !== String(batchFiltro)) return;
    seleccionados.push({ row: r, trj, dict });
    rowIndicesToMark.push(idx + 2);
  });

  if (seleccionados.length === 0) {
    return { ok: false, msg: `Sin casos ALTO/MEDIO para ${fechaFiltro} (Batch ${batchFiltro}).` };
  }

  const trjList = [...new Set(seleccionados.map(s => s.trj))];
  const dictamenByTrj = {};
  seleccionados.forEach(s => { dictamenByTrj[s.trj] = s.dict; });

  const sql = `
    SELECT
      b.TRJ_NUM, b.USR_VPL_CREA, b.MATCH_BIO_STT, b.CTA_ENR_EXISTE, b.CTA_ENR_LOG,
      b.PRTNCIA_LOG, b.OTP_RIESGO_LOG, b.TRJ_BIO_REALIZADO_LOG,
      b.CLIE_FTES_JSON, b.CAMBIOS_DATOS_LOG,
      b.FLAG_DATO_NUEVO_COMPARTIDO_OTRO_RFC, b.CNT_CAMBIOS_DATOS,
      b.SDO_CTA_MES_JSON, b.TRJ_EDO_CVE, b.BLQ_TRJ_CVE, b.RAZON_BLQ_TRJ_CVE,
      b.CNT_BONIF_365D, b.IMP_BONIF_365D, b.FLAG_SELF_BONIF,
      b.TXN_OFFUS_B24_TRJ, b.TXN_OFFUS_B24_CUENTA,
      b.TXN_ONUS_POS_TRJ, b.TXN_ONUS_POS_CUENTA,
      b.BFS_TOTAL_CTAS_REL, b.BFS_TOTAL_POCKET_REL, b.INVESTIGACION_METRICAS_JSON, b.BFS_NETWORK_GRAPH_JSON,
      b.ASHI_NOTAS_LOG, b.ACLARACIONES_LOG, b.BONIF_ARU080_LOG, b.AUDITORIA_VPL_360_LOG,
      u.NIVEL_RIESGO_USR, u.CNT_TRJ_DIST_30D, u.CNT_TRJ_DIST_TRIM_90D, u.CNT_TRJ_DIST_ANUAL_365D,
      u.MONTO_APROB_OFFUS_30D, u.MONTO_ONUS_30D, u.TOP1_COMERCIO_OFFUS_30D,
      u.MAX_RFC_DIST_MISMO_COMERCIO_30D, u.CNT_ACLA_POST_EMBOZO_30D
    FROM ${BQ_TABLE_BASE} AS b
    LEFT JOIN ${BQ_TABLE_USR} AS u
      ON TRIM(COALESCE(b.USR_VPL_CREA, 'SIN_USUARIO')) = u.USR_VPL_CREA
    WHERE b.FCH_GENERACION = DATE('${fechaFiltro}')
      AND CAST(b.TRJ_NUM AS STRING) IN (${trjList.map(t => `'${t}'`).join(',')})
    ORDER BY b.TRJ_NUM ASC
  `;

  const bqRows = runBqQuery_(sql);

  let totalAlto = 0, totalMedio = 0, totalExposicion = 0, totalCriticos = 0;
  const consolaTable = [];

  const tab2 = [['TRJ_NUM','NUM_CUENTA','Dictamen','MATCH_BIO_STT','CTA_ENR_EXISTE','Fuente_Evento','Fecha_Hora_Evento','Codigo_o_Canal','Usuario_Operador','Tienda','Estatus','Bypass','Contacto']];
  const tab3 = [['TRJ_NUM','NUM_CUENTA','Dictamen','Nombre_Titular','RFC','FCH_NAC','Email','Celular','Tel_Particular','Tel_Oficina','Direccion','Fecha_Hora_Mod_R09','Campo_Modificado','Valor_Anterior','Valor_Nuevo','Usuario_Mod','Tienda_Mod','Dato_Compartido_Otro_RFC']];
  const tab4 = [['TRJ_NUM','NUM_CUENTA','Dictamen','Limite_Credito','Saldo_Actual','CTA_NIV_MOR','CTA_HIST_PAGOS','Compras_LTD','Pagos_LTD','Devoluciones_LTD','CTA_EDO_CVE','BLOQ1','BLOQ2','TRJ_EDO_CVE','BLQ_TRJ_CVE','RAZON_BLQ_TRJ_CVE','TDA_APE','CNT_BONIF_365D','IMP_BONIF_365D','Auto_Bonif']];
  const tab5 = [['TRJ_NUM','NUM_CUENTA','Dictamen','Canal','Origen','Fecha_Hora_Txn','Comercio_o_Tienda','Estado','MCC_o_SKU','Importe_MXN','Modo_Entrada','Condicion_NIP','Estatus','Codigo_Resp','Terminal_o_Vendedor']];
  const tab6 = [['TRJ_NUM','NUM_CUENTA','Dictamen','BFS_Ctas_Rel','BFS_Pocket_Rel','Ctas_Mismo_CURP','RFCs_Email','RFCs_Cel','Salto','Tipo_Enlace','Valor_Puente','Tipo_Destino','Cuenta_Destino','Nombre_Relacionado','RFC_Relacionado','Coincide_Apellido_CP']];
  const tab7 = [['TRJ_NUM','NUM_CUENTA','USR_VPL_CREA','Dictamen','Fuente_360','Fecha_Hora_Evento','Usuario_Evento','Detalle_o_Nota','Monto','Nivel_Riesgo_USR','Embozos_30_90_365','Monto_Off_On_30D','Top1_Comercio_30D','Max_RFC_Comercio_30D','Aclas_Post_30D']];

  const metaByTrj = {};
  seleccionados.forEach(s => { metaByTrj[s.trj] = s.row; });

  bqRows.forEach(r => {
    const trj = String(r.TRJ_NUM || '');
    const dict = dictamenByTrj[trj] || '';
    const m = metaByTrj[trj] || [];
    if (dict === 'ALTO') totalAlto++;
    if (dict === 'MEDIO') totalMedio++;
    if (String(r.NIVEL_RIESGO_USR || '').toUpperCase() === 'CRITICO') totalCriticos++;

    const clie = safeJson_(r.CLIE_FTES_JSON, {});
    const ctaNum = String(clie.cta_cve_tarjeta || m[4] || '');
    const sdo = safeJson_(r.SDO_CTA_MES_JSON, {});
    const prt = safeJson_(r.PRTNCIA_LOG, {});
    const otp = safeJson_(r.OTP_RIESGO_LOG, {});
    const chg = safeJson_(r.CAMBIOS_DATOS_LOG, {});
    const b24Trj = safeJson_(r.TXN_OFFUS_B24_TRJ, {});
    const b24Cta = safeJson_(r.TXN_OFFUS_B24_CUENTA, {});
    const posTrj = safeJson_(r.TXN_ONUS_POS_TRJ, {});
    const posCta = safeJson_(r.TXN_ONUS_POS_CUENTA, {});
    const inv = safeJson_(r.INVESTIGACION_METRICAS_JSON, {});
    const bfs = safeJson_(r.BFS_NETWORK_GRAPH_JSON, {});
    const ashi = safeJson_(r.ASHI_NOTAS_LOG, {});
    const acla = safeJson_(r.ACLARACIONES_LOG, {});
    const bonif = safeJson_(r.BONIF_ARU080_LOG, {});
    const aud = safeJson_(r.AUDITORIA_VPL_360_LOG, {});

    const expB24 = Number(b24Trj.monto_total_aprobado || 0);
    const expPos = Number(posTrj.monto_total_aprobado || 0);
    totalExposicion += (expB24 + expPos);

    consolaTable.push([
      m[1] || '', trj, ctaNum, dict, m[5] || '', m[6] || '',
      r.NIVEL_RIESGO_USR || m[7] || '', expB24 + expPos,
      m[9] || '', m[10] || '', m[12] || '', m[13] || ''
    ]);

    tab2.push([trj, ctaNum, dict, r.MATCH_BIO_STT, r.CTA_ENR_EXISTE, 'PERTENENCIA_VPL', `${prt.fecha || ''} ${prt.hora || ''}`, prt.codigo_accion || '', prt.id_atencion || '', prt.tienda_atencion || '', prt.autenticado_status, prt.bypass_aplicado, prt.celular_contacto || prt.email_contacto || '']);
    (otp.eventos_otp || []).forEach(e => tab2.push([trj, ctaNum, dict, r.MATCH_BIO_STT, r.CTA_ENR_EXISTE, 'TOKEN_OTP', `${e.fecha || ''} ${e.hora || ''}`, e.codigo_accion || '', e.id_atencion || '', e.tienda || '', e.autenticado, e.bypass, e.celular || e.email || '']));

    const c0 = (clie.cuentas || [])[0] || {};
    const cambios = chg.CAMBIOS || chg.cambios || [];
    if (cambios.length === 0) {
      tab3.push([trj, ctaNum, dict, c0.NOMBRE || '', c0.CTE_CVE_RFC || '', c0.FCH_NAC || '', c0.EMAIL || '', c0.CEL || '', c0.TEL || '', c0.TEL_OFI || '', c0.DIRECCION || '', '', 'Sin cambios R09 30d', '', '', '', '', r.FLAG_DATO_NUEVO_COMPARTIDO_OTRO_RFC]);
    } else {
      cambios.forEach(c => tab3.push([trj, ctaNum, dict, c0.NOMBRE || '', c0.CTE_CVE_RFC || '', c0.FCH_NAC || '', c0.EMAIL || '', c0.CEL || '', c0.TEL || '', c0.TEL_OFI || '', c0.DIRECCION || '', `${c.FCH_MOD || ''} ${c.HRA_MOD || ''}`, c.CAMPO_MODIFICADO || '', c.VALOR_ANTERIOR || '', c.VALOR_NUEVO || '', c.USUARIO_MODIFICACION || '', c.TIENDA_EMPLEADO || '', r.FLAG_DATO_NUEVO_COMPARTIDO_OTRO_RFC]));
    }

    const s0 = (sdo.cuentas || [])[0] || {};
    tab4.push([trj, ctaNum, dict, s0.CTA_IMP_LIM_CRD || 0, s0.CTA_SDO_ACT || 0, s0.CTA_NIV_MOR ?? '', String(s0.CTA_HIST_PAGOS || ''), s0.CTA_IMP || 0, s0.CTA_PAG || 0, s0.CTA_DEV || 0, s0.CTA_EDO_CVE || '', s0.BLOQ1 || '', s0.BLOQ2 || '', r.TRJ_EDO_CVE || '', r.BLQ_TRJ_CVE || '', r.RAZON_BLQ_TRJ_CVE || '', s0.TDA_APE || '', r.CNT_BONIF_365D || 0, r.IMP_BONIF_365D || 0, r.FLAG_SELF_BONIF]);

    const pushTxns = (arr, canal, origen) => (arr || []).forEach(t => tab5.push([trj, ctaNum, dict, canal, origen, t.fch_hra_txn || `${t.fecha_trans || ''} ${t.hora_trans || ''}`, t.comercio || t.nombre_terminal || t.tienda_efectiva || '', t.estado_tienda_efectiva || t.pais || '', t.sku_detalle || `${t.mcc || ''} ${t.giro_nombre || t.mcc_des || ''}`, t.importe || 0, t.modo_entrada || t.entry_mode || '', t.flag_sin_nip || '', t.estatus_txn || t.respuesta || '', t.cod_respuesta || '', t.id_terminal || t.vendedor || '']));
    pushTxns(b24Trj.ultimas_30_txns || b24Trj.transacciones_completas, 'OFF_US_B24', 'PLASTICO_EMBOZADO');
    pushTxns(b24Cta.ultimas_40_txns || b24Cta.transacciones_completas, 'OFF_US_B24', 'HISTORIAL_CUENTA_180D');
    pushTxns(posTrj.ultimas_30_txns, 'ON_US_POS', 'PLASTICO_EMBOZADO');
    pushTxns(posCta.ultimas_25_txns || posCta.ultimas_40_txns, 'ON_US_POS', 'HISTORIAL_CUENTA_180D');

    const pushBfs = (arr, salto) => (arr || []).forEach(e => tab6.push([trj, ctaNum, dict, r.BFS_TOTAL_CTAS_REL || 0, r.BFS_TOTAL_POCKET_REL || 0, inv.cnt_cta_inv || 0, inv.base_cnt_rfc_dist_x_email_gt1 || 0, inv.base_cnt_rfc_dist_x_cel_gt1 || 0, salto, e.tipo_enlace || '', e.valor_puente || '', e.tipo_destino || '', e.cuenta_o_id_destino || '', e.nombre_relacionado || '', e.rfc_relacionado || '', e.mismo_apellido_o_cp ?? e.coincide_apellido ?? '']));
    pushBfs(bfs.detalle_conexiones_1_salto, '1_SALTO');
    pushBfs(bfs.detalle_conexiones_2_saltos, '2_SALTOS');

    const usrMeta = [r.NIVEL_RIESGO_USR || '', `${r.CNT_TRJ_DIST_30D||0}/${r.CNT_TRJ_DIST_TRIM_90D||0}/${r.CNT_TRJ_DIST_ANUAL_365D||0}`, `$${r.MONTO_APROB_OFFUS_30D||0}/$${r.MONTO_ONUS_30D||0}`, r.TOP1_COMERCIO_OFFUS_30D || '', r.MAX_RFC_DIST_MISMO_COMERCIO_30D || 0, r.CNT_ACLA_POST_EMBOZO_30D || 0];
    tab7.push([trj, ctaNum, r.USR_VPL_CREA || '', dict, 'USR_SUMMARY', '', r.USR_VPL_CREA || '', 'Resumen histórico emisor', '', ...usrMeta]);
    (ashi.notas || ashi.ashi_notas || []).forEach(n => tab7.push([trj, ctaNum, r.USR_VPL_CREA || '', dict, 'ASHI', `${n.fecha || ''} ${n.hora || ''}`, n.usr || n.user_id || '', n.nota || n.note || '', n.amt || 0, ...usrMeta]));
    (acla.aclaraciones || []).forEach(a => tab7.push([trj, ctaNum, r.USR_VPL_CREA || '', dict, 'ACLARACION', a.fch_hora_aclaracion || '', a.usuario || '', `${a.folio || ''} ${a.tipo_aclaracion || ''}`, a.monto || 0, ...usrMeta]));
    (bonif.bonificaciones || []).forEach(b => tab7.push([trj, ctaNum, r.USR_VPL_CREA || '', dict, 'BONIF_ARU080', b.txn_fch || '', b.txn_usr || '', `${b.txn_cdo || ''} ${b.txn_des || ''}`, b.txn_imp || 0, ...usrMeta]));
    (aud.r02_cuenta_criticos || []).forEach(x => tab7.push([trj, ctaNum, r.USR_VPL_CREA || '', dict, 'R02', `${x.fch || ''} ${x.hra || ''}`, x.usr || '', `${x.des || ''}: ${x.dat_a || ''} -> ${x.dat_n || ''}`, 0, ...usrMeta]));
    (aud.r05_tarjeta_criticos || []).forEach(x => tab7.push([trj, ctaNum, r.USR_VPL_CREA || '', dict, 'R05', `${x.fch || ''} ${x.hra || ''}`, x.usr || '', `${x.des || ''}: ${x.dat_a || ''} -> ${x.dat_n || ''}`, 0, ...usrMeta]));
  });

  // Actualizar KPIs y tabla en 01_Consola_Analista
  if (shConsola) {
    shConsola.getRange('B7').setValue(totalAlto);
    shConsola.getRange('D7').setValue(totalMedio);
    shConsola.getRange('F7').setValue(totalExposicion).setNumberFormat('$#,##0.00');
    shConsola.getRange('H7').setValue(totalCriticos);
    shConsola.getRange('J4').setValue('Última carga: ' + Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd HH:mm:ss'));

    const lastConsolaRow = shConsola.getLastRow();
    if (lastConsolaRow >= 10) shConsola.getRange(10, 1, lastConsolaRow - 9, 12).clearContent().setBackground(null);
    if (consolaTable.length > 0) {
      shConsola.getRange(10, 2, consolaTable.length, 2).setNumberFormat('@');
      shConsola.getRange(10, 8, consolaTable.length, 1).setNumberFormat('$#,##0.00');
      const rng = shConsola.getRange(10, 1, consolaTable.length, 12);
      rng.setValues(consolaTable).setWrap(true).setVerticalAlignment('middle');
      consolaTable.forEach((row, i) => {
        const bg = i % 2 === 0 ? '#ffffff' : '#f9f5f8';
        shConsola.getRange(10 + i, 1, 1, 12).setBackground(bg);
        const badgeCell = shConsola.getRange(10 + i, 4);
        badgeCell.setFontWeight('bold').setHorizontalAlignment('center')
          .setBackground(row[3] === 'ALTO' ? '#fde8ef' : '#fef3c7')
          .setFontColor(row[3] === 'ALTO' ? '#c62862' : '#b45309');
      });
    }
  }

  writeTab_(ss, '02_Mostrador_Bio_OTP', tab2, [1, 2]);
  writeTab_(ss, '03_Demografico_R09', tab3, [1, 2]);
  writeTab_(ss, '04_Financiero_Cuentas', tab4, [1, 2, 7]);
  writeTab_(ss, '05_Transaccional_B24_POS', tab5, [1, 2]);
  writeTab_(ss, '06_Red_Relacional_BFS', tab6, [1, 2]);
  writeTab_(ss, '07_Auditoria_360_USR', tab7, [1, 2]);

  // Marcar filas como CARGADO en 00_Bandeja_Dictamenes
  const colEstado = HEADERS_BANDEJA.indexOf('Estado_Carga') + 1;
  rowIndicesToMark.forEach(rIdx => shBandeja.getRange(rIdx, colEstado).setValue('CARGADO'));

  return { ok: true, msg: `Cargados ${bqRows.length} casos (${totalAlto} ALTO, ${totalMedio} MEDIO) para ${fechaFiltro}.` };
}

function inicializarConsolaUI() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // 1. Asegurar 00_Bandeja_Dictamenes
  let shBandeja = ss.getSheetByName(TAB_BANDEJA);
  if (!shBandeja) {
    shBandeja = ss.insertSheet(TAB_BANDEJA);
    shBandeja.getRange(1, 1, 1, HEADERS_BANDEJA.length).setValues([HEADERS_BANDEJA])
      .setBackground('#3f203f').setFontColor('#ffffff').setFontWeight('bold');
    shBandeja.setFrozenRows(1);
  }

  // 2. Construir portada pulida 01_Consola_Analista
  let sh = ss.getSheetByName(TAB_CONSOLA);
  if (!sh) sh = ss.insertSheet(TAB_CONSOLA, 0);
  sh.setHiddenGridlines(true);

  sh.getRange('A1:L1').merge().setValue('EL PUERTO DE LIVERPOOL — CONSOLA FORENSE SHIELD V2 (CASOS ALTO Y MEDIO)')
    .setBackground('#78256f').setFontColor('#ffffff').setFontSize(14).setFontWeight('bold').setVerticalAlignment('middle');
  sh.setRowHeight(1, 38);

  sh.getRange('A2:L2').merge().setValue('Dirección de Prevención de Fraudes | Evidencia transaccional bajo demanda desde BigQuery')
    .setBackground('#3f203f').setFontColor('#f9f5f8').setFontSize(10).setFontStyle('italic');

  // Panel de filtros (Fila 4)
  sh.getRange('A4').setValue('Fecha Proceso:').setFontWeight('bold').setFontColor('#3f203f');
  sh.getRange('C4').setValue('Batch:').setFontWeight('bold').setFontColor('#3f203f');
  sh.getRange('B4').setBackground('#f9f5f8').setBorder(true, true, true, true, false, false, '#78256f', SpreadsheetApp.BorderStyle.SOLID).setHorizontalAlignment('center');
  sh.getRange('D4').setBackground('#f9f5f8').setBorder(true, true, true, true, false, false, '#78256f', SpreadsheetApp.BorderStyle.SOLID).setHorizontalAlignment('center');
  sh.getRange('F4:I4').merge().setValue('Cambia Fecha/Batch o usa SHIELD Forense -> Abrir Panel Lateral')
    .setFontColor('#7e7e7e').setFontStyle('italic');
  sh.getRange('J4:L4').merge().setFontColor('#7e7e7e').setHorizontalAlignment('right');

  // Tarjetas KPI (Filas 6-7)
  const kpis = [
    ['A6:B6', 'A7:B7', 'CASOS RIESGO ALTO', '#c62862', '#fde8ef'],
    ['C6:D6', 'C7:D7', 'CASOS RIESGO MEDIO', '#b45309', '#fef3c7'],
    ['E6:F6', 'E7:F7', 'EXPOSICIÓN B24 + POS', '#78256f', '#f9f5f8'],
    ['G6:H6', 'G7:H7', 'EMISORES NIVEL CRÍTICO', '#3f203f', '#f3e8ff']
  ];
  kpis.forEach(([rTitle, rVal, label, fg, bg]) => {
    sh.getRange(rTitle).merge().setValue(label).setBackground(fg).setFontColor('#ffffff').setFontWeight('bold').setFontSize(9).setHorizontalAlignment('center');
    sh.getRange(rVal).merge().setBackground(bg).setFontColor(fg).setFontWeight('bold').setFontSize(16).setHorizontalAlignment('center').setVerticalAlignment('middle');
  });
  sh.setRowHeight(7, 34);

  // Encabezado Tabla Resumen (Fila 9)
  const headersResumen = ['Batch', 'TRJ_NUM', 'NUM_CUENTA', 'Dictamen', 'Tienda', 'Emisor', 'Riesgo USR', 'Exposición MXN', 'Tipología', 'Vector Principal', 'Políticas', 'Acción Sugerida'];
  sh.getRange(9, 1, 1, 12).setValues([headersResumen]).setBackground('#78256f').setFontColor('#ffffff').setFontWeight('bold').setHorizontalAlignment('center');
  sh.setFrozenRows(9);

  // Dropdowns dinámicos desde 00_Bandeja_Dictamenes
  const filtros = getFiltrosDisponibles();
  if (filtros.fechas.length > 0) {
    sh.getRange('B4').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(filtros.fechas, true).build());
    if (!sh.getRange('B4').getValue()) sh.getRange('B4').setValue(filtros.fechas[0]);
  }
  sh.getRange('D4').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(filtros.batches, true).build());
  if (!sh.getRange('D4').getValue()) sh.getRange('D4').setValue('TODOS');
}

function writeTab_(ss, name, matrix, textCols1Based) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clearContents();
  if (matrix.length === 0) return;
  (textCols1Based || []).forEach(col => sh.getRange(1, col, matrix.length, 1).setNumberFormat('@'));
  sh.getRange(1, 1, matrix.length, matrix[0].length).setValues(matrix).setWrap(true);
  sh.getRange(1, 1, 1, matrix[0].length).setBackground('#78256f').setFontColor('#ffffff').setFontWeight('bold');
  sh.setFrozenRows(1);
}

function runBqQuery_(sql) {
  const res = BigQuery.Jobs.query({ query: sql, useLegacySql: false, location: 'US' }, BQ_PROJECT_ID);
  const fields = (res.schema && res.schema.fields) ? res.schema.fields.map(f => f.name) : [];
  let rows = res.rows || [];
  let pageToken = res.pageToken;
  while (pageToken) {
    const next = BigQuery.Jobs.getQueryResults(BQ_PROJECT_ID, res.jobReference.jobId, { pageToken });
    rows = rows.concat(next.rows || []);
    pageToken = next.pageToken;
  }
  return rows.map(r => {
    const obj = {};
    r.f.forEach((cell, idx) => { obj[fields[idx]] = cell.v; });
    return obj;
  });
}

function safeJson_(val, fallback) {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try { return JSON.parse(val); } catch (e) { return fallback; }
}
