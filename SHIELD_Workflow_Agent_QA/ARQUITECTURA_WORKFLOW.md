# Arquitectura Técnica — Workflow Agent SHIELD V2

Diseño técnico del pipeline forense **SHIELD V2** sobre **Gemini Enterprise Workflow Builder**, adaptado exclusivamente a los bloques reales disponibles en la plataforma (`Manual`, `Gemini Agent`, `Flow control: Condition / Loop / Filter`, `Human in the Loop`).

---

## 1. Diagrama del Canvas

```mermaid
flowchart TD
    T["Trigger: Manual\n(o Request Info: fecha_proceso, batch_num, tamano_batch=10)"] --> V["Gemini Agent: 00_Validador_y_Lista\nConnected apps: BigQuery | Files: 0\nValida partición + devuelve trj_list (10 TRJ_NUM)"]
    V --> C1{"Flow control: Condition\nestado == 'APTO'?"}
    C1 -- "NO" --> GA["Gemini Agent: Alerta_Calidad\nConnected apps: Gmail | Files: 0"]
    C1 -- "SÍ" --> LP["Flow control: Loop\nFor Each trj_num en trj_list (10 iteraciones)"]
    subgraph LOOP ["Iteración Aislada Read-Only (1 tarjeta = ~15–22 KB MCP, 0% trimmed)"]
        LP --> AN["Gemini Agent: 01_Analista_Caso\nConnected apps: BigQuery\nFiles: Contextualizacion + Politicas\nQuery caso_json (1 TRJ_NUM) -> Dictamen JSON"]
    end
    AN --> FL["Flow control: Filter\ndictamen == 'ALTO' OR dictamen == 'MEDIO'"]
    FL --> C2{"Flow control: Condition\nHay casos prioritarios (> 0)?"}
    C2 -- "SÍ" --> PDF["Gemini Agent: 02_Redactor_PDF\nConnected apps: BigQuery + Drive + Python\nFiles: Blueprint + Contextualizacion\nGenera PDF (reportlab) -> upload_file a ROOT_FOLDER_ID"]
    PDF --> CSV["Gemini Agent: 03_Constructor_CSV_Bandeja\nConnected apps: Drive | Files: 0\nSube SHIELD_Bandeja_*.csv a ROOT_FOLDER_ID"]
    C2 -- "NO" --> CIERRE["Gemini Agent: 04_Cierre_Correo_Bitacora\nConnected apps: Gmail + Drive | Files: 0\nEnvía correo + sube Estatus_*.csv a ROOT_FOLDER_ID"]
    CSV --> CIERRE
```

---

## 2. Principios Arquitectónicos (Problemas Resueltos vs Chat Agent)

1. **Transiciones 100% deterministas (0% cortes de `transfer_to_agent`):**
   - El canvas controla la secuencia entre pasos; ningún nodo depende de invocar `transfer_to_agent(agent_name='root_agent')` al cerrar su turno.
2. **Aislamiento de contexto y `Loop 1x1` con `caso_json` (0% `trimmed_from_context` y 0% falsos negativos):**
   - `00_Validador_y_Lista` calcula en SQL la lista exacta de los 10 `TRJ_NUM` del batch (`ROW_NUMBER() OVER (ORDER BY TRJ_NUM ASC)`) eliminando el *OFFSET drift*.
   - Dentro del `Loop`, `01_Analista_Caso` consulta **1 sola tarjeta** envuelta en una sola columna `caso_json` (`TO_JSON_STRING(JSON_STRIP_NULLS(TO_JSON(STRUCT(b AS base, STRUCT(...) AS usr_summary_perfil)), remove_empty => TRUE))`):
     - Conserva el **100% de las columnas** de `FAC_PREVFRAU_AGENT_EMB_DAILY_V2` y `FAC_PREVFRAU_USR_SUMMARY_DAILY_V2` (cero omisiones, cero `SUBSTR`).
     - Reduce el bloque `schema.fields` de `bigquery_mcp` de ~85 campos (~10 KB) a 1 campo (~150 B), manteniendo cada iteración en **~15–22 KB** (muy por debajo del techo MCP de ~45 KB).
     - Al terminar la iteración, el payload crudo se libera y solo viaja hacia afuera el JSON compacto del dictamen (~250 bytes).
3. **Segmentación estricta de Knowledge (`Files`) por nodo:**
   - **4 de los 6 nodos `Gemini Agent` operan con `Files: 0`** (`00_Validador_y_Lista`, `Alerta_Calidad`, `03_Constructor_CSV_Bandeja`, `04_Cierre_Correo_Bitacora`).
   - `01_Analista_Caso` carga únicamente `Contextualizacion_SHIELD.txt` + `Politicas_&_Procedimientos_Negocio_SHIELD.txt` (sin `Blueprint` ni `Diccionario_BQ`).
   - `02_Redactor_PDF` carga únicamente `Blueprint_Informe_Hallazgos_SHIELD.txt` + `Contextualizacion_SHIELD.txt` (sin `Politicas` completas ni `Diccionario_BQ`).
4. **Cero búsquedas en Drive (`search_drive_tool` / `create_folder`):**
   - Dado que `search_drive_tool` consulta Vertex AI Search (texto libre con `full_content` hasta ~634 KB), los nodos `02`, `03` y `04` suben directo al `ROOT_FOLDER_ID` fijo (`1_1YdkAO50vt8t1FrQBiJkwctOFqZPepB`), y `SHIELD_Consola_Maestra.gs` clasifica automáticamente cada archivo en su subcarpeta `YYYY-MM-DD` e ingesta los CSVs en `00_Bandeja_Dictamenes` y `02_Bitacora_Estatus`.

---

## 3. Contratos de Datos entre Nodos (`@mention`)

| Origen | Destino | Payload que Viaja |
|---|---|---|
| `Trigger_SHIELD` | `00_Validador_y_Lista` | `fecha_proceso`, `batch_num`, `tamano_batch` (default `10`) |
| `00_Validador_y_Lista` | `Cond_Particion_Apta` / `Loop_Casos` / `02` / `03` / `04` | JSON `{estado, fecha_resuelta, batch_num, total_registros, total_batches, offset_lote, rango_inicio, rango_fin, casos_pendientes, trj_list[]}` |
| `Loop_Casos` (ítem actual) | `01_Analista_Caso` | `trj_num` (string 16 dígitos) |
| `01_Analista_Caso` | `Loop_Casos` -> `Filtro_Prioritarios` / `02` / `04` | JSON `{fecha_generacion, batch_lote, offset_lote, trj_num, cta_num, dictamen, tda_emb, usr_vpl_crea, nivel_riesgo_usr, tipologia, vector_clave, higiene_contacto, politicas, accion_analista}` |
| `Filtro_Prioritarios` | `Cond_Hay_Prioritarios` / `02_Redactor_PDF` / `03_Constructor_CSV_Bandeja` | Subconjunto JSON donde `dictamen IN ('ALTO', 'MEDIO')` |
| `02_Redactor_PDF` | `04_Cierre_Correo_Bitacora` | JSON `{pdfs_generados: [{nombre, url}], alto_documentados, medio_documentados}` |
| `03_Constructor_CSV_Bandeja` | `04_Cierre_Correo_Bitacora` | JSON `{csv_nombre, csv_url, filas_insertadas}` |

---

## 4. Gobernanza, HITL y Cuotas
- **Aislamiento HITL (`Needs Review`):** El `Loop` (Paso 3A) es estrictamente `read-only` (BigQuery). Las acciones de escritura (`upload_file` en Drive y `send_message` en Gmail) viven fuera del `Loop` (Pasos 5A, 5B y 6), manteniendo el mínimo irreductible de confirmaciones por batch.
- **Tamaño de ejecución seguro contra timeouts:** Mantener **1 Run = 1 Batch de 10 casos** (10 iteraciones secuenciales en `Loop_Casos`). No ejecutar los 200–220 casos diarios en un solo Run para evitar *Execution timeouts under heavy load*.
- **Cuota del pool Plus:** Cada batch de 10 casos consume ~13–14 invocaciones `Gemini Agent` (1 Validador + 10 Analista + 1 PDF + 1 CSV + 1 Cierre); para 200 casos/día (~20 batches) considerar capacidad de pool / *Pay-as-you-go* y renovación quincenal de OAuth (14 días) si se programa automáticamente.
