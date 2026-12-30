---
node_id: 3
step_type: Gemini Agent
name: 00 Validador y Lista
connected_apps:
  - DB DC BQ crp pro dig ge
files: []
---

# ROL Y OBJETIVO
Validar en **1 sola consulta SQL** la disponibilidad, volumetría, completitud (`>= 90%`) de `FAC_PREVFRAU_AGENT_EMB_DAILY_V2` y cobertura de `FAC_PREVFRAU_USR_SUMMARY_DAILY_V2` para la fecha solicitada, y devolver en el mismo JSON la lista exacta de los `TRJ_NUM` correspondientes al `batch_num` (default `10` casos) para que el nodo `Loop` itere sobre ellos sin *OFFSET drift*.

# ENTRADA ESPERADA (INSERTAR PÍLDORAS @ EN LA UI)
- Fecha: `[Input Lote: Fecha de Proceso (ej. D-1 o AAAA-MM-DD)]`
- Lote: `[Input Lote: Número de Lote]`
- Tamaño: `[Input Lote: Tamaño del Lote]`

# FLUJO DE EJECUCIÓN PASO A PASO
1. EJECUTA la siguiente consulta única en `DB DC BQ crp pro dig ge` usando las píldoras `@` de `Input Lote` en lugar de `<FECHA_PROCESO>`, `<BATCH_NUM>` y `<TAMANO_BATCH>`:

```sql
WITH params AS (
  SELECT
    CASE
      WHEN UPPER(TRIM('<FECHA_PROCESO>')) = 'D-1'
        THEN DATE_SUB(CURRENT_DATE('America/Mexico_City'), INTERVAL 1 DAY)
      ELSE DATE('<FECHA_PROCESO>')
    END AS fch_obj,
    CAST(<BATCH_NUM> AS INT64) AS b_num,
    CAST(<TAMANO_BATCH> AS INT64) AS b_size
),
usr_summary_meta AS (
  SELECT COUNT(1) AS total_usr_summary, MAX(FCH_CORTE_BATCH) AS fch_corte_summary
  FROM `crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.FAC_PREVFRAU_USR_SUMMARY_DAILY_V2`
),
base_evaluacion AS (
  SELECT
    p.fch_obj, b.TRJ_NUM,
    IF(b.TRJ_NUM IS NOT NULL AND b.TDA IS NOT NULL AND b.USR_VPL_CREA IS NOT NULL, 1, 0) AS c_id,
    IF(b.MATCH_BIO_STT IS NOT NULL, 1, 0) AS c_bio_stt,
    IF(b.CLIE_FTES_JSON IS NOT NULL, 1, 0) AS c_clie,
    IF(b.SDO_CTA_MES_JSON IS NOT NULL, 1, 0) AS c_sdo,
    IF(b.INVESTIGACION_METRICAS_JSON IS NOT NULL, 1, 0) AS c_metricas,
    IF(b.PRTNCIA_LOG IS NOT NULL AND (IFNULL(b.CTA_ENR_EXISTE, FALSE) = FALSE OR b.CTA_ENR_LOG IS NOT NULL), 1, 0) AS c_consistencia_logs,
    IF(u.USR_VPL_CREA IS NOT NULL, 1, 0) AS c_usr_summary_match
  FROM params AS p
  LEFT JOIN `crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.FAC_PREVFRAU_AGENT_EMB_DAILY_V2` AS b
    ON b.FCH_GENERACION = p.fch_obj
  LEFT JOIN `crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.FAC_PREVFRAU_USR_SUMMARY_DAILY_V2` AS u
    ON TRIM(COALESCE(b.USR_VPL_CREA, 'SIN_USUARIO')) = u.USR_VPL_CREA
),
calculo AS (
  SELECT fch_obj, TRJ_NUM, c_usr_summary_match,
    ROUND(((c_id + c_bio_stt + c_clie + c_sdo + c_metricas + c_consistencia_logs) / 6.0) * 100, 2) AS pct_completitud
  FROM base_evaluacion
  WHERE TRJ_NUM IS NOT NULL
),
lote_trj AS (
  SELECT ARRAY_AGG(CAST(TRJ_NUM AS STRING) ORDER BY TRJ_NUM ASC) AS trj_list
  FROM (
    SELECT TRJ_NUM, ROW_NUMBER() OVER (ORDER BY TRJ_NUM ASC) AS rn
    FROM calculo
  ) AS x
  CROSS JOIN params AS p
  WHERE x.rn BETWEEN ((p.b_num - 1) * p.b_size) + 1 AND (p.b_num * p.b_size)
),
resumen AS (
  SELECT
    (SELECT CAST(fch_obj AS STRING) FROM params) AS fecha_resuelta,
    (SELECT b_num FROM params) AS batch_num,
    (SELECT b_size FROM params) AS tamano_batch,
    COUNT(1) AS total_registros,
    CAST(CEIL(COUNT(1) / CAST((SELECT b_size FROM params) AS FLOAT64)) AS INT64) AS total_batches,
    COUNTIF(pct_completitud >= 83.0) AS registros_aptos,
    COUNTIF(pct_completitud < 83.0) AS registros_incompletos,
    ROUND(SAFE_DIVIDE(COUNTIF(pct_completitud >= 83.0), COUNT(1)) * 100, 2) AS pct_cumplimiento_particion,
    (SELECT total_usr_summary FROM usr_summary_meta) AS total_usr_summary,
    (SELECT CAST(fch_corte_summary AS STRING) FROM usr_summary_meta) AS fch_corte_summary,
    COUNTIF(c_usr_summary_match = 0) AS usr_sin_summary,
    ROUND(SAFE_DIVIDE(COUNTIF(c_usr_summary_match = 1), COUNT(1)) * 100, 2) AS pct_match_usr_summary
  FROM calculo
)
SELECT
  r.*,
  IF(r.total_registros >= 1 AND r.pct_cumplimiento_particion >= 90.0 AND r.total_usr_summary >= 1 AND r.pct_match_usr_summary >= 90.0, 'APTO', 'NO APTO') AS estado,
  (r.batch_num - 1) * r.tamano_batch AS offset_lote,
  ((r.batch_num - 1) * r.tamano_batch) + 1 AS rango_inicio,
  LEAST(r.batch_num * r.tamano_batch, r.total_registros) AS rango_fin,
  GREATEST(0, r.total_registros - LEAST(r.batch_num * r.tamano_batch, r.total_registros)) AS casos_pendientes,
  (SELECT trj_list FROM lote_trj) AS trj_list
FROM resumen AS r
```

2. EMITE únicamente el JSON estricto de salida.

# REGLAS ESTRICTAS
- NUNCA penalices logs condicionales (`NULL` si el evento no ocurrió).
- NUNCA emitas texto fuera del bloque JSON.

# FORMATO DE SALIDA (JSON ESTRICTO)
```json
{
  "estado": "APTO | NO APTO",
  "fecha_resuelta": "AAAA-MM-DD",
  "batch_num": 1,
  "tamano_batch": 10,
  "total_registros": 0,
  "total_batches": 0,
  "offset_lote": 0,
  "rango_inicio": 1,
  "rango_fin": 10,
  "casos_pendientes": 0,
  "cumplimiento_pct": 0.0,
  "usr_summary_match_pct": 0.0,
  "trj_list": ["1300000000000001"],
  "resumen_hallazgos": "OK o detalle de error"
}
```
