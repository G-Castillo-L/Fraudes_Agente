# SHIELD V2 — Workflow Agent (Gemini Enterprise Workflow Builder)

Guía operativa e índice de prompts para construir y mantener el pipeline forense **SHIELD V2** en **Gemini Enterprise Workflow Builder** usando los bloques nativos del canvas (`Manual`, `Gemini Agent`, `Flow control: Condition / Loop / Filter`).

---

## 1. Índice de Archivos

| Archivo | Propósito |
|---|---|
| [ARQUITECTURA_WORKFLOW.md](file:///c:/Users/ajmejian/Documents/Trabajo/Antigravity/Analisis%20BQ/Agente%20SHIELD/workflow/ARQUITECTURA_WORKFLOW.md) | Diseño técnico completo, diagrama del canvas, aislamiento de contexto, contratos `@mention` y manejo de cuotas/HITL. |
| [00_nodo_validador_y_lista.md](file:///c:/Users/ajmejian/Documents/Trabajo/Antigravity/Analisis%20BQ/Agente%20SHIELD/workflow/00_nodo_validador_y_lista.md) | **Paso 1 (`Gemini Agent`):** Valida partición en BigQuery y entrega `trj_list` (10 `TRJ_NUM` exactos del batch). |
| [01_nodo_analista_caso.md](file:///c:/Users/ajmejian/Documents/Trabajo/Antigravity/Analisis%20BQ/Agente%20SHIELD/workflow/01_nodo_analista_caso.md) | **Paso 3A (`Gemini Agent` dentro de `Loop`):** Consulta `caso_json` (100% `b.*` + `USR_SUMMARY`) para 1 tarjeta y emite su dictamen JSON. |
| [02_nodo_redactor_pdf.md](file:///c:/Users/ajmejian/Documents/Trabajo/Antigravity/Analisis%20BQ/Agente%20SHIELD/workflow/02_nodo_redactor_pdf.md) | **Paso 5A (`Gemini Agent`):** Genera el PDF ejecutivo en Python (`reportlab`) con tipografía fija y lo sube a Drive. |
| [03_nodo_constructor_csv_bandeja.md](file:///c:/Users/ajmejian/Documents/Trabajo/Antigravity/Analisis%20BQ/Agente%20SHIELD/workflow/03_nodo_constructor_csv_bandeja.md) | **Paso 5B (`Gemini Agent`):** Genera y sube `SHIELD_Bandeja_<FECHA>_Batch_<N>.csv` (solo `ALTO`/`MEDIO`) para `SHIELD_Consola_Maestra.gs`. |
| [04_nodo_cierre_correo_bitacora.md](file:///c:/Users/ajmejian/Documents/Trabajo/Antigravity/Analisis%20BQ/Agente%20SHIELD/workflow/04_nodo_cierre_correo_bitacora.md) | **Paso 6 (`Gemini Agent`):** Envía el correo ejecutivo vía Gmail y sube la bitácora inmutable `Estatus_<FECHA>_Batch_<N>.csv`. |

---

## 2. Guía Rápida de Configuración en la UI (`+ Add step`)

| Orden | Bloque en UI | Nombre del Nodo | `Connected apps` | `Files` (Knowledge) |
|---|---|---|---|---|
| **0** | `Manual` *(+ `Human in the Loop -> Request info` opcional)* | `Trigger_SHIELD` | — | — |
| **1** | `Gemini Agent` | `00_Validador_y_Lista` | `DB DC BQ crp pro dig ge` | **0 archivos** |
| **2** | `Flow control -> Condition` | `Cond_Particion_Apta` | — | — |
| **2B** | `Gemini Agent` *(rama False)* | `Alerta_Calidad` | `gmail` | **0 archivos** |
| **3** | `Flow control -> Loop` *(rama True)* | `Loop_Casos` | — | — |
| **3A** | `Gemini Agent` *(dentro de `Loop`)* | `01_Analista_Caso` | `DB DC BQ crp pro dig ge` | `Contextualizacion_SHIELD.txt`, `Politicas_&_Procedimientos_Negocio_SHIELD.txt` |
| **4** | `Flow control -> Filter` | `Filtro_Prioritarios` | — | — |
| **5** | `Flow control -> Condition` | `Cond_Hay_Prioritarios` | — | — |
| **5A** | `Gemini Agent` *(rama True)* | `02_Redactor_PDF` | `DB DC BQ crp pro dig ge`, `drive`, Python | `Blueprint_Informe_Hallazgos_SHIELD.txt`, `Contextualizacion_SHIELD.txt` |
| **5B** | `Gemini Agent` *(después de 5A)* | `03_Constructor_CSV_Bandeja` | `drive` | **0 archivos** |
| **6** | `Gemini Agent` *(convergencia final)* | `04_Cierre_Correo_Bitacora` | `gmail`, `drive` | **0 archivos** |

---

## 3. Constantes Operativas
- **Carpeta raíz Drive (fija, sin `search_drive_tool` ni `create_folder`):** `1_1YdkAO50vt8t1FrQBiJkwctOFqZPepB` *(organizada automáticamente en subcarpetas `YYYY-MM-DD` por `SHIELD_Consola_Maestra.gs`)*.
- **Google Sheet Maestro:** `https://docs.google.com/spreadsheets/d/1MQBrnO28cLBaWkB3cnrQaZNbnXPr8HxPwt9KvVyVhbU/edit`
- **Destinatario Gmail:** `ajmejian@liverpool.com.mx`
- **Referencias entre nodos:** En la caja `Instructions` de cada `Gemini Agent`, usar `@` (o el botón `+`) para enlazar salidas de nodos previos (`@00_Validador_y_Lista`, `@Loop_Casos`, `@Filtro_Prioritarios`, `@02_Redactor_PDF`, `@03_Constructor_CSV_Bandeja`).
