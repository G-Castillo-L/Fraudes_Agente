# Arquitectura de Agentes: SHIELD V2 (`00_Orquestador_SHIELD`)

Repositorio de control de versiones para la configuración, conectores, base de conocimiento e instrucciones (*prompts*) del ecosistema multi-agente **SHIELD QA V2** en Gemini Enterprise Plus.

## Mapa de Arquitectura y Componentes

| Rol | Nombre del Agente | Archivo de Prompt | Modelo | Conectores Activos | Archivos en Knowledge |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Orquestador** | `00_Orquestador_SHIELD` | `prompts/00_orquestador_shield_bq_v2.md` | Gemini 4 Argón | `DB DC BQ crp pro dig ge`, `drive`, `gmail` | `Contextualizacion_SHIELD.txt`, `Politicas_&_Procedimientos_Negocio_SHIELD.txt`, `Blueprint_Informe_Hallazgos_SHIELD.txt`, `Diccionario_BQ.txt` |
| **Subagente 1 (Validador)** | `01_Subagente_Validador` | `prompts/01_subagente_validador.md` | Gemini 4 Argón | `DB DC BQ crp pro dig ge` | `Contextualizacion_SHIELD.txt`, `Diccionario_BQ.txt` |
| **Subagente 2 (Analista)** | `02_Subagente_Analista` | `prompts/02_subagente_analista.md` | Gemini 4 Argón | `DB DC BQ crp pro dig ge` | `Contextualizacion_SHIELD.txt`, `Politicas_&_Procedimientos_Negocio_SHIELD.txt`, `Diccionario_BQ.txt` |
| **Subagente 3 (Redactor PDF — Prioridad 1)** | `03_Subagente_Redactor_PDF` | `prompts/03_subagente_redactor_pdf.md` | Gemini 4 Argón | `DB DC BQ crp pro dig ge`, `drive` | `Blueprint_Informe_Hallazgos_SHIELD.txt`, `Contextualizacion_SHIELD.txt`, `Politicas_&_Procedimientos_Negocio_SHIELD.txt`, `Diccionario_BQ.txt` |
| **Subagente 4 (Registrador Consola Maestra — Prioridad 2)** | `04_Subagente_Constructor_Excel` | `prompts/04_subagente_constructor_excel.md` | Gemini 4 Argón | `drive` | `Contextualizacion_SHIELD.txt` |

## Tablas Físicas en BigQuery (V2)

- **Base Maestra Transaccional Diaria** (`0. PF MVP - Base Maestra.sql`):
  `crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.FAC_PREVFRAU_AGENT_EMB_DAILY_V2` *(1 fila = 1 plástico `TRJ_NUM` sin biometría exitosa por `FCH_GENERACION`, incluye OFF-US B24, ON-US POS y Módulo 360)*.
- **Base Auxiliar Histórica por Emisor** (`1. PF MVP - Resumen USR.sql`):
  `crp-qas-dominio-negfin.mus_qas_prevfrau_wrk_tbls.FAC_PREVFRAU_USR_SUMMARY_DAILY_V2` *(1 fila = 1 `USR_VPL_CREA` desde 2025-01-01; consumida en batch vía `LEFT JOIN` compacto de 1 sola consulta por lote)*.

## Control de Entregables y Bitácora en Google Drive

- **Carpeta Raíz:** `https://drive.google.com/drive/folders/1_1YdkAO50vt8t1FrQBiJkwctOFqZPepB`
- **Subcarpeta por Día Auditado:** `aaaa-mm-dd` *(creada/resuelta una sola vez por `00_Orquestador_SHIELD`; `FOLDER_ID` reutilizado por `03` y `04` para escritura atómica directa)*.
- **Bitácora de Control:** `<FECHA_PROCESO>_Estatus_SHIELD` *(ej. `2026-11-23_Estatus_SHIELD`)* — registra avance, conteos, enlaces y estado por lote (`COMPLETADO` / `ERROR` / `CANCELADO`).
- **Consola Maestra SHIELD (Solo casos `ALTO` y `MEDIO`):** `https://docs.google.com/spreadsheets/d/1MQBrnO28cLBaWkB3cnrQaZNbnXPr8HxPwt9KvVyVhbU/edit` *(con `SHIELD_Consola_Maestra.gs` + `SHIELD_Sidebar.html` embebidos para cargar evidencia transaccional `02`–`07` desde BigQuery bajo demanda o en horario 7am–6pm)*.

## Prompt Starters (Operación y Seguridad)

| Comando | Propósito |
| :--- | :--- |
| `"Realizar Analisis"` | Ejecuta el análisis para `D-1` (`America/Mexico_City`) iniciando en Batch 1 o en el primer lote pendiente. |
| `"Analiza el dia dd-mm-aaaa"` | Ejecuta el análisis para una fecha específica (`dd-mm-aaaa` -> `AAAA-MM-DD`). |
| `"Revisa Siguiente Batch"` | Continúa con el siguiente lote de 25 casos según la bitácora `<FECHA_PROCESO>_Estatus_SHIELD`. |
| `"Estatus del analisis"` | Consulta en modo solo lectura el avance de lotes en la bitácora (sin correr BQ ni enviar correos). |
| `"Reprocesar Batch N"` | Re-ejecuta únicamente el lote `N` indicado en caso de falla o reproceso. |
| `"Cancela analisis"` | *Kill-switch* de seguridad: detiene transferencias pendientes, bloquea envío de correo y marca `CANCELADO` en bitácora. |
