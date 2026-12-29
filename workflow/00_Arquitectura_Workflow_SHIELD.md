# Arquitectura Workflow Agent — SHIELD V2 (Gemini Enterprise Workflow Builder)

Migración 1:1 de la lógica operativa y forense de **SHIELD V2** desde *Chat Agent* hacia **Workflow Builder**, eliminando transferencias probabilísticas (`transfer_to_agent`), *OFFSET drift*, reinyección masiva de Knowledge y recortes `trimmed_from_context` mediante un **`Loop 1x1`** (1 tarjeta por iteración = ~24–34 KB MCP con 100% `SELECT b.*`).

---

## 1. Mapa Visual del Workflow (9 Nodos — Límite de plataforma: 100)

```mermaid
flowchart TD
    T["Nodo 0: Trigger / Formulario\nfecha_proceso, batch_num, tamano_batch=10"] --> V["Nodo 1: MCP Determinista (0 LLM)\nvalidador_bq: execute_sql_readonly"]
    V --> C1{"Nodo 2: Condition\nvalidador_bq.estado == 'APTO'?"}
    C1 -- "NO" --> GA["Nodo 2B: Gmail Determinista\nAlerta Calidad de Datos"]
    C1 -- "SÍ" --> L0["Nodo 3: MCP Determinista (0 LLM)\nlista_trj_lote: 10 TRJ_NUM exactos"]
    L0 --> LP["Nodo 4: Loop (For Each item en lista_trj_lote)"]
    subgraph LOOP ["Iteración Aislada Read-Only (1 tarjeta = ~24–34 KB MCP)"]
        LP --> BQ1["Nodo 4A: MCP Determinista (0 LLM)\nfetch_caso_bq: SELECT b.* + USR_SUMMARY"]
        BQ1 --> AN["Nodo 4B: Gemini Agent (01_nodo_analista_caso.md)\nKnowledge: Contextualizacion + Politicas\nSalida: JSON estricto de dictamen"]
    end
    AN --> FL["Nodo 5: Filter Determinista\ndictamen IN ('ALTO', 'MEDIO')"]
    FL --> C2{"Nodo 6: Condition\nlen(casos_prioritarios) > 0?"}
    C2 -- "SÍ" --> PDF["Nodo 7A: Gemini Agent (02_nodo_redactor_pdf.md)\nKnowledge: Blueprint + Contextualizacion\nPython (reportlab) -> upload_file a ROOT_FOLDER_ID"]
    PDF --> CSV["Nodo 7B: Gemini Agent Ligero (03_nodo_constructor_csv_bandeja.md)\n0 Knowledge -> upload_file SHIELD_Bandeja_*.csv"]
    C2 -- "NO" --> CIERRE["Nodo 8: Gemini Agent Ligero (04_nodo_cierre_correo_bitacora.md)\n0 Knowledge -> Gmail + upload_file Estatus_*.csv"]
    CSV --> CIERRE
```

---

## 2. Matriz de Nodos, Conectores y Knowledge

| # | Nombre del Nodo en Canvas | Tipo de Nodo | Conectores / Herramientas | Archivos en Knowledge | Prompt / SQL |
|---|---|---|---|---|---|
| **0** | `trigger_input` | Manual / Form Trigger | — | Ninguno | Inputs: `fecha_proceso` (`"D-1"` o `"AAAA-MM-DD"`), `batch_num` (`INT`, default `1`), `tamano_batch` (`INT`, default `10`) |
| **1** | `validador_bq` | **MCP Tool (Determinista)** | `bigquery_mcp` (`execute_sql_readonly`) | **Ninguno (0 tok)** | Ver Sección 3.1 |
| **2** | `cond_particion_apta` | **Condition** | — | **Ninguno (0 tok)** | `${validador_bq.output.estado} == 'APTO'` |
| **2B** | `gmail_alerta_calidad` | **Connector Action (Gmail)** | `gmail` (`send_message`) | **Ninguno (0 tok)** | Para: `ajmejian@liverpool.com.mx` |
| **3** | `lista_trj_lote` | **MCP Tool (Determinista)** | `bigquery_mcp` (`execute_sql_readonly`) | **Ninguno (0 tok)** | Ver Sección 3.2 |
| **4** | `loop_casos` | **Loop (For Each Item)** | — | **Ninguno (0 tok)** | Itera sobre `${lista_trj_lote.output}` |
| **4A** | `fetch_caso_bq` | **MCP Tool (Determinista)** | `bigquery_mcp` (`execute_sql_readonly`) | **Ninguno (0 tok)** | Ver Sección 3.3 |
| **4B** | `analista_caso` | **Gemini Agent** | Ninguno (solo razona sobre `${fetch_caso_bq.output}`) | `Contextualizacion_SHIELD.txt`, `Politicas_&_Procedimientos_Negocio_SHIELD.txt` | [01_nodo_analista_caso.md](file:///c:/Users/ajmejian/Documents/Trabajo/Antigravity/Analisis%20BQ/Agente%20SHIELD/workflow/01_nodo_analista_caso.md) |
| **5** | `casos_prioritarios` | **Filter** | — | **Ninguno (0 tok)** | `dictamen == 'ALTO' OR dictamen == 'MEDIO'` |
| **6** | `cond_hay_prioritarios` | **Condition** | — | **Ninguno (0 tok)** | Conteo de `${casos_prioritarios.output}` > 0 |
| **7A** | `redactor_pdf` | **Gemini Agent** | `bigquery_mcp`, `file_and_coding_agent` (Python), `drive` | `Blueprint_Informe_Hallazgos_SHIELD.txt`, `Contextualizacion_SHIELD.txt` | [02_nodo_redactor_pdf.md](file:///c:/Users/ajmejian/Documents/Trabajo/Antigravity/Analisis%20BQ/Agente%20SHIELD/workflow/02_nodo_redactor_pdf.md) |
| **7B** | `constructor_csv_bandeja` | **Gemini Agent Ligero** | `drive` (`upload_file`) | **Ninguno (0 tok)** | [03_nodo_constructor_csv_bandeja.md](file:///c:/Users/ajmejian/Documents/Trabajo/Antigravity/Analisis%20BQ/Agente%20SHIELD/workflow/03_nodo_constructor_csv_bandeja.md) |
| **8** | `cierre_correo_bitacora` | **Gemini Agent Ligero** | `gmail` (`send_message`), `drive` (`upload_file`) | **Ninguno (0 tok)** | [04_nodo_cierre_correo_bitacora.md](file:///c:/Users/ajmejian/Documents/Trabajo/Antigravity/Analisis%20BQ/Agente%20SHIELD/workflow/04_nodo_cierre_correo_bitacora.md) |

---

## 3. Consultas SQL para los Nodos MCP Deterministas (`bigquery_mcp`)

> **Importante:** Configurar el parámetro `projectId` del conector con tu proyecto de cómputo/facturación autorizado (`bigquery.jobs.create`). Ninguna consulta usa `;` ni tablas temporales (`stateless`).

### 3.1 Nodo 1 (`validador_bq`)
```sql
WITH params AS (
  SELECT
    CASE
      WHEN UPPER(TRIM('${trigger_input.fecha_proceso}')) = 'D-1'
        THEN DATE_SUB(CURRENT_DATE('America/Mexico_City'), INTERVAL 1 DAY)
      ELSE DATE('${trigger_input.fecha_proceso}')
    END AS fch_obj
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
resumen AS (
  SELECT
    (SELECT CAST(fch_obj AS STRING) FROM params) AS fecha_resuelta,
    COUNT(1) AS total_registros,
    CAST(CEIL(COUNT(1) / CAST(${trigger_input.tamano_batch} AS FLOAT64)) AS INT64) AS total_batches,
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
  *,
  IF(total_registros >= 1 AND pct_cumplimiento_particion >= 90.0 AND total_usr_summary >= 1 AND pct_match_usr_summary >= 90.0, 'APTO', 'NO APTO') AS estado,
  (${trigger_input.batch_num} - 1) * ${trigger_input.tamano_batch} AS offset_lote,
  ((${trigger_input.batch_num} - 1) * ${trigger_input.tamano_batch}) + 1 AS rango_inicio,
  LEAST(${trigger_input.batch_num} * ${trigger_input.tamano_batch}, total_registros) AS rango_fin,
  GREATEST(0, total_registros - LEAST(${trigger_input.batch_num} * ${trigger_input.tamano_batch}, total_registros)) AS casos_pendientes
FROM resumen
```

### 3.2 Nodo 3 (`lista_trj_lote`) — < 1 KB, garantiza 0% *OFFSET drift*
```sql
SELECT CAST(TRJ_NUM AS STRING) AS trj_num
FROM `crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.FAC_PREVFRAU_AGENT_EMB_DAILY_V2`
WHERE FCH_GENERACION = DATE('${validador_bq.output.fecha_resuelta}')
ORDER BY TRJ_NUM ASC
LIMIT ${trigger_input.tamano_batch}
OFFSET ${validador_bq.output.offset_lote}
```

### 3.3 Nodo 4A (`fetch_caso_bq`, dentro del `Loop`) — 1 tarjeta completa en 1 sola columna `caso_json` (~15–22 KB MCP, 0% `trimmed_from_context`)
```sql
SELECT
  TO_JSON_STRING(
    JSON_STRIP_NULLS(
      TO_JSON(STRUCT(
        b AS base,
        STRUCT(
          u.NIVEL_RIESGO_USR, u.RAZONES_RIESGO_USR, u.EMP_NOM, u.EMP_STT, u.EMP_PERF_VPL AS PUESTO_RH,
          u.TDA_ACTUAL, u.TDA_NOMBRE, u.TDA_ESTADO, u.FCH_PRIMER_EMBOZO_SIN_BIO,
          u.FCH_ULTIMO_EMBOZO_SIN_BIO, u.DIAS_ACTIVO_EN_BASE,
          u.CNT_TRJ_DIST_30D, u.CNT_TRJ_DIST_TRIM_90D, u.CNT_TRJ_DIST_ANUAL_365D,
          u.CNT_RFC_DIST_30D, u.RATIO_TRJ_X_RFC_30D,
          u.MONTO_APROB_OFFUS_30D, u.MONTO_ONUS_30D,
          u.TOP1_COMERCIO_OFFUS_30D, u.MAX_RFC_DIST_MISMO_COMERCIO_30D,
          u.CNT_RIESGO_OTP_30D, u.CNT_ACLA_POST_EMBOZO_30D, u.CNT_SELF_BONIF_30D,
          u.CNT_RETIRO_BLQ_CRITICO_R02_30D, u.CNT_ASHI_NOTA_FRAUDE_30D
        ) AS usr_summary_perfil
      )),
      remove_empty => TRUE
    )
  ) AS caso_json
FROM `crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.FAC_PREVFRAU_AGENT_EMB_DAILY_V2` AS b
LEFT JOIN `crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.FAC_PREVFRAU_USR_SUMMARY_DAILY_V2` AS u
  ON TRIM(COALESCE(b.USR_VPL_CREA, 'SIN_USUARIO')) = u.USR_VPL_CREA
WHERE b.FCH_GENERACION = DATE('${validador_bq.output.fecha_resuelta}')
  AND CAST(b.TRJ_NUM AS STRING) = '${loop_casos.item.trj_num}'
```

---

## 4. Constantes Fijas de Integración (Idénticas a SHIELD V2)
- **Carpeta raíz Drive (fija, sin `search_drive_tool` ni `create_folder`):** `1_1YdkAO50vt8t1FrQBiJkwctOFqZPepB` *(organizada automáticamente en subcarpetas `YYYY-MM-DD` por `SHIELD_Consola_Maestra.gs`)*.
- **Google Sheet Maestro:** `https://docs.google.com/spreadsheets/d/1MQBrnO28cLBaWkB3cnrQaZNbnXPr8HxPwt9KvVyVhbU/edit`
- **Destinatario Correo:** `ajmejian@liverpool.com.mx`
- **Regla HITL:** El `Loop` (Nodos 4A y 4B) es estrictamente `readOnly`. Las únicas pausas `Needs Review` ocurren al final en Nodos 7A (PDF), 7B (CSV Bandeja) y 8 (Correo + Bitácora).
