/**
 * SHIELD_Generador_Anexo.gs
 * Google Apps Script para poblar determinísticamente las pestañas 02 a 07
 * del libro Anexo_Forense_SHIELD_<FECHA>_Batch_<N> directo desde BigQuery,
 * consumiendo 0 tokens LLM y sin truncamientos.
 *
 * REQUISITO EN APPS SCRIPT:
 * 1. En el editor de Apps Script: Services (+) -> Agregar "BigQuery API".
 * 2. El usuario ejecutor debe tener permisos de lectura en:
 *    crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.*
 */

const BQ_PROJECT_ID = 'crp-qas-dominio-negfin';
const BQ_TABLE_BASE = '`crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.FAC_PREVFRAU_AGENT_EMB_DAILY_V2`';
const BQ_TABLE_USR  = '`crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.FAC_PREVFRAU_USR_SUMMARY_DAILY_V2`';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('SHIELD V2')
    .addItem('Generar Pestañas 02 a 07 desde BigQuery', 'generarPestaniasAnexoSHIELD')
    .addToUi();
}

function generarPestaniasAnexoSHIELD() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh01 = ss.getSheetByName('01_Resumen_Dictamen_Batch');
  if (!sh01) throw new Error('No se encontró la pestaña 01_Resumen_Dictamen_Batch.');

  const data01 = sh01.getDataRange().getDisplayValues();
  if (data01.length < 2) throw new Error('La pestaña 01 no contiene filas de tarjetas.');

  // Mapeo de columnas de 01_Resumen_Dictamen_Batch
  const headers01 = data01[0];
  const idxFecha = headers01.indexOf('Fecha_Generacion');
  const idxTrj   = headers01.indexOf('TRJ_NUM');
  const idxDict  = headers01.indexOf('Nivel_Riesgo_Dictaminado');

  const fechaProceso = data01[1][idxFecha].trim();
  const dictamenByTrj = {};
  const trjList = [];

  for (let i = 1; i < data01.length; i++) {
    const trj = String(data01[i][idxTrj] || '').replace(/^'/, '').trim();
    if (!trj) continue;
    trjList.push(trj);
    dictamenByTrj[trj] = data01[i][idxDict] || '';
  }

  const sql = `
    SELECT
      b.TRJ_NUM, b.USR_VPL_CREA, b.MATCH_BIO_STT, b.CTA_ENR_EXISTE, b.CTA_ENR_LOG,
      b.PRTNCIA_LOG, b.OTP_RIESGO_LOG, b.TRJ_BIO_REALIZADO_LOG,
      b.CLIE_FTES_JSON, b.CAMBIOS_DATOS_LOG, b.SOLICITUDES_ORIGEN_JSON,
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
    WHERE b.FCH_GENERACION = DATE('${fechaProceso}')
      AND CAST(b.TRJ_NUM AS STRING) IN (${trjList.map(t => `'${t}'`).join(',')})
    ORDER BY b.TRJ_NUM ASC
  `;

  const rows = runBqQuery_(sql);

  const tab2 = [['TRJ_NUM','NUM_CUENTA','Nivel_Riesgo_Dictaminado','MATCH_BIO_STT','CTA_ENR_EXISTE','Fuente_Evento','Fecha_Hora_Evento','Codigo_o_Canal','Usuario_Operador','Tienda_Evento','Estatus','Bypass','Contacto_Utilizado']];
  const tab3 = [['TRJ_NUM','NUM_CUENTA','Nivel_Riesgo_Dictaminado','Nombre_Titular','RFC','FCH_NAC','Email','Celular','Tel_Particular','Tel_Oficina','Direccion','Fecha_Hora_Mod_R09','Campo_Modificado','Valor_Anterior','Valor_Nuevo','Usuario_Mod_R09','Tienda_Mod_R09','Dato_Compartido_Otro_RFC']];
  const tab4 = [['TRJ_NUM','NUM_CUENTA','Nivel_Riesgo_Dictaminado','Limite_Credito','Saldo_Actual','CTA_NIV_MOR','CTA_HIST_PAGOS','Compras_LTD','Pagos_LTD','Devoluciones_LTD','CTA_EDO_CVE','BLOQ1','BLOQ2','TRJ_EDO_CVE','BLQ_TRJ_CVE','RAZON_BLQ_TRJ_CVE','TDA_APE','CNT_BONIF_365D','IMP_BONIF_365D','Auto_Bonificacion']];
  const tab5 = [['TRJ_NUM','NUM_CUENTA','Nivel_Riesgo_Dictaminado','Canal','Origen','Fecha_Hora_Txn','Comercio_o_Tienda','Estado','MCC_o_SKU','Importe_MXN','Modo_Entrada','Condicion_NIP','Estatus','Codigo_Resp','Terminal_o_Vendedor']];
  const tab6 = [['TRJ_NUM','NUM_CUENTA','Nivel_Riesgo_Dictaminado','BFS_TOTAL_CTAS_REL','BFS_TOTAL_POCKET_REL','Cuentas_Mismo_CURP','RFCs_Mismo_Email','RFCs_Mismo_Cel','Distancia_Salto','Tipo_Enlace','Valor_Puente','Tipo_Destino','Cuenta_o_ID_Destino','Nombre_Relacionado','RFC_Relacionado','Coincide_Apellido_o_CP']];
  const tab7 = [['TRJ_NUM','NUM_CUENTA','USR_VPL_CREA','Nivel_Riesgo_Dictaminado','Fuente_360','Fecha_Hora_Evento','Usuario_Evento','Detalle_o_Nota','Monto','Nivel_Riesgo_USR','Embozos_30D_90D_365D','Monto_OffUs_OnUs_30D','Top1_Comercio_30D','Max_RFC_Comercio_30D','Aclas_Post_Embozo_30D']];

  rows.forEach(r => {
    const trj = String(r.TRJ_NUM || '');
    const dict = dictamenByTrj[trj] || '';
    const clie = safeJson_(r.CLIE_FTES_JSON, {});
    const ctaNum = String(clie.cta_cve_tarjeta || '');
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

    // Tab 2: Mostrador / OTP
    tab2.push([trj, ctaNum, dict, r.MATCH_BIO_STT, r.CTA_ENR_EXISTE, 'PERTENENCIA_VPL', `${prt.fecha || ''} ${prt.hora || ''}`, prt.codigo_accion || '', prt.id_atencion || '', prt.tienda_atencion || '', prt.autenticado_status, prt.bypass_aplicado, prt.celular_contacto || prt.email_contacto || '']);
    (otp.eventos_otp || []).forEach(e => {
      tab2.push([trj, ctaNum, dict, r.MATCH_BIO_STT, r.CTA_ENR_EXISTE, 'TOKEN_OTP', `${e.fecha || ''} ${e.hora || ''}`, e.codigo_accion || '', e.id_atencion || '', e.tienda || '', e.autenticado, e.bypass, e.celular || e.email || '']);
    });

    // Tab 3: Demografico + R09
    const c0 = (clie.cuentas || [])[0] || {};
    const cambios = chg.CAMBIOS || chg.cambios || [];
    if (cambios.length === 0) {
      tab3.push([trj, ctaNum, dict, c0.NOMBRE || '', c0.CTE_CVE_RFC || '', c0.FCH_NAC || '', c0.EMAIL || '', c0.CEL || '', c0.TEL || '', c0.TEL_OFI || '', c0.DIRECCION || '', '', 'Sin cambios R09 30d', '', '', '', '', r.FLAG_DATO_NUEVO_COMPARTIDO_OTRO_RFC]);
    } else {
      cambios.forEach(c => {
        tab3.push([trj, ctaNum, dict, c0.NOMBRE || '', c0.CTE_CVE_RFC || '', c0.FCH_NAC || '', c0.EMAIL || '', c0.CEL || '', c0.TEL || '', c0.TEL_OFI || '', c0.DIRECCION || '', `${c.FCH_MOD || ''} ${c.HRA_MOD || ''}`, c.CAMPO_MODIFICADO || '', c.VALOR_ANTERIOR || '', c.VALOR_NUEVO || '', c.USUARIO_MODIFICACION || '', c.TIENDA_EMPLEADO || '', r.FLAG_DATO_NUEVO_COMPARTIDO_OTRO_RFC]);
      });
    }

    // Tab 4: Financiero
    const s0 = (sdo.cuentas || [])[0] || {};
    tab4.push([trj, ctaNum, dict, s0.CTA_IMP_LIM_CRD || 0, s0.CTA_SDO_ACT || 0, s0.CTA_NIV_MOR ?? '', String(s0.CTA_HIST_PAGOS || ''), s0.CTA_IMP || 0, s0.CTA_PAG || 0, s0.CTA_DEV || 0, s0.CTA_EDO_CVE || '', s0.BLOQ1 || '', s0.BLOQ2 || '', r.TRJ_EDO_CVE || '', r.BLQ_TRJ_CVE || '', r.RAZON_BLQ_TRJ_CVE || '', s0.TDA_APE || '', r.CNT_BONIF_365D || 0, r.IMP_BONIF_365D || 0, r.FLAG_SELF_BONIF]);

    // Tab 5: Transaccional B24 + POS
    const pushTxns = (arr, canal, origen) => (arr || []).forEach(t => {
      tab5.push([trj, ctaNum, dict, canal, origen, t.fch_hra_txn || `${t.fecha_trans || ''} ${t.hora_trans || ''}`, t.comercio || t.nombre_terminal || t.tienda_efectiva || '', t.estado_tienda_efectiva || t.pais || '', t.sku_detalle || `${t.mcc || ''} ${t.giro_nombre || t.mcc_des || ''}`, t.importe || 0, t.modo_entrada || t.entry_mode || '', t.flag_sin_nip || '', t.estatus_txn || t.respuesta || '', t.cod_respuesta || '', t.id_terminal || t.vendedor || '']);
    });
    pushTxns(b24Trj.ultimas_30_txns || b24Trj.transacciones_completas, 'OFF_US_B24', 'PLASTICO_EMBOZADO');
    pushTxns(b24Cta.ultimas_40_txns || b24Cta.transacciones_completas, 'OFF_US_B24', 'HISTORIAL_CUENTA_180D');
    pushTxns(posTrj.ultimas_30_txns, 'ON_US_POS', 'PLASTICO_EMBOZADO');
    pushTxns(posCta.ultimas_25_txns || posCta.ultimas_40_txns, 'ON_US_POS', 'HISTORIAL_CUENTA_180D');

    // Tab 6: BFS
    const pushBfs = (arr, salto) => (arr || []).forEach(e => {
      tab6.push([trj, ctaNum, dict, r.BFS_TOTAL_CTAS_REL || 0, r.BFS_TOTAL_POCKET_REL || 0, inv.cnt_cta_inv || 0, inv.base_cnt_rfc_dist_x_email_gt1 || 0, inv.base_cnt_rfc_dist_x_cel_gt1 || 0, salto, e.tipo_enlace || '', e.valor_puente || '', e.tipo_destino || '', e.cuenta_o_id_destino || '', e.nombre_relacionado || '', e.rfc_relacionado || '', e.mismo_apellido_o_cp ?? e.coincide_apellido ?? '']);
    });
    pushBfs(bfs.detalle_conexiones_1_salto, '1_SALTO');
    pushBfs(bfs.detalle_conexiones_2_saltos, '2_SALTOS');

    // Tab 7: Auditoria 360 + USR Summary
    const usrMeta = [r.NIVEL_RIESGO_USR || '', `${r.CNT_TRJ_DIST_30D||0}/${r.CNT_TRJ_DIST_TRIM_90D||0}/${r.CNT_TRJ_DIST_ANUAL_365D||0}`, `$${r.MONTO_APROB_OFFUS_30D||0}/$${r.MONTO_ONUS_30D||0}`, r.TOP1_COMERCIO_OFFUS_30D || '', r.MAX_RFC_DIST_MISMO_COMERCIO_30D || 0, r.CNT_ACLA_POST_EMBOZO_30D || 0];
    tab7.push([trj, ctaNum, r.USR_VPL_CREA || '', dict, 'USR_SUMMARY', '', r.USR_VPL_CREA || '', 'Resumen histórico emisor', '', ...usrMeta]);
    (ashi.notas || ashi.ashi_notas || []).forEach(n => tab7.push([trj, ctaNum, r.USR_VPL_CREA || '', dict, 'ASHI', `${n.fecha || ''} ${n.hora || ''}`, n.usr || n.user_id || '', n.nota || n.note || '', n.amt || 0, ...usrMeta]));
    (acla.aclaraciones || []).forEach(a => tab7.push([trj, ctaNum, r.USR_VPL_CREA || '', dict, 'ACLARACION', a.fch_hora_aclaracion || '', a.usuario || '', `${a.folio || ''} ${a.tipo_aclaracion || ''}`, a.monto || 0, ...usrMeta]));
    (bonif.bonificaciones || []).forEach(b => tab7.push([trj, ctaNum, r.USR_VPL_CREA || '', dict, 'BONIF_ARU080', b.txn_fch || '', b.txn_usr || '', `${b.txn_cdo || ''} ${b.txn_des || ''}`, b.txn_imp || 0, ...usrMeta]));
    (aud.r02_cuenta_criticos || []).forEach(x => tab7.push([trj, ctaNum, r.USR_VPL_CREA || '', dict, 'R02', `${x.fch || ''} ${x.hra || ''}`, x.usr || '', `${x.des || ''}: ${x.dat_a || ''} -> ${x.dat_n || ''}`, 0, ...usrMeta]));
    (aud.r05_tarjeta_criticos || []).forEach(x => tab7.push([trj, ctaNum, r.USR_VPL_CREA || '', dict, 'R05', `${x.fch || ''} ${x.hra || ''}`, x.usr || '', `${x.des || ''}: ${x.dat_a || ''} -> ${x.dat_n || ''}`, 0, ...usrMeta]));
  });

  writeTab_(ss, '02_Dominio_Mostrador_Bio_OTP', tab2, [1, 2]);
  writeTab_(ss, '03_Dominio_Demografico_R09', tab3, [1, 2]);
  writeTab_(ss, '04_Dominio_Financiero_Cuentas', tab4, [1, 2, 7]);
  writeTab_(ss, '05_Dominio_Transaccional_B24_POS', tab5, [1, 2]);
  writeTab_(ss, '06_Dominio_Red_Relacional_BFS', tab6, [1, 2]);
  writeTab_(ss, '07_Dominio_Auditoria_360_USR', tab7, [1, 2]);

  SpreadsheetApp.getUi().alert('Pestañas 02 a 07 generadas correctamente para ' + rows.length + ' tarjetas.');
}

function writeTab_(ss, name, matrix, textCols1Based) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clearContents();
  if (matrix.length === 0) return;
  const rng = sh.getRange(1, 1, matrix.length, matrix[0].length);
  (textCols1Based || []).forEach(col => {
    sh.getRange(1, col, matrix.length, 1).setNumberFormat('@');
  });
  rng.setValues(matrix);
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
