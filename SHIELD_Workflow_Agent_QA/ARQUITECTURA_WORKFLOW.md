# Arquitectura Técnica — Workflow Agent SHIELD V2 (Canvas 13 Nodos)

Diseño técnico del pipeline forense **SHIELD V2** sobre **Gemini Enterprise Workflow Builder**, alineado 1:1 con el canvas real de **13 nodos** (`Manual Trigger`, `Input Lote`, `Gemini Agent`, `Condition`, `Loop`, `Filter` y dos ramas finales independientes).

---

## 1. Diagrama del Canvas Real (13 Nodos)

```mermaid
flowchart TD
    N1["1. Manual Trigger"] --> N2["2. Input Lote (Request info)\nFecha de Proceso | Número de Lote | Tamaño del Lote | Casos por PDF"]
    N2 --> N3["3. 00 Validador y Lista (Gemini Agent)\nConnected apps: BigQuery | Files: 0\nValida partición + devuelve trj_list (N TRJ_NUM)"]
    N3 --> N4{"4. Cond Particion Apta (Condition)\nestado == 'APTO'"}
    N4 -- "Else" --> N5["5. Alerta Calidad (Gemini Agent)\nConnected apps: Gmail | Files: 0"]
    N4 -- "Apto" --> N6["6. For Each Trj Item (Loop)\nItera sobre trj_list (10 iteraciones)"]
    subgraph LOOP ["Iteración Aislada Read-Only (1 tarjeta = ~15–22 KB MCP)"]
        N6 --> N7["7. 01 Analista Caso (Gemini Agent)\nConnected apps: BigQuery\nFiles: Contextualizacion + Politicas\nQuery caso_json (1 TRJ_NUM) -> Dictamen JSON"]
    end
    N7 --> N8["8. Filtro Prioritarios (Filter)\nitem.analista_caso.dictamen does not equal 'BAJO'"]
    N8 --> N9{"9. Cond Hay Prioritarios (Condition)\nFiltro Prioritarios no vacío"}
    N9 -- "Hay_Prioritarios" --> N10["10. 02 Redactor PDF (Gemini Agent)\nConnected apps: BigQuery + Drive + Python\nFiles: Blueprint + Contextualizacion"]
    N10 --> N11["11. 03 Constructor CSV Bandeja (Gemini Agent)\nConnected apps: Drive | Files: 0"]
    N11 --> N12["12. 04 Cierre Correo Bitacora (Gemini Agent)\nConnected apps: Gmail + Drive | Files: 0"]
    N9 -- "Else" --> N13["13. 04 Cierre Correo Bitacora Sin Prioritarios (Gemini Agent)\nConnected apps: Gmail + Drive | Files: 0"]
```

---

## 2. Principios Arquitectónicos (Problemas Resueltos vs Chat Agent)

1. **Transiciones 100% deterministas (0% cortes de `transfer_to_agent`):** El motor del canvas controla cada salto entre nodos; ningún agente invoca `transfer_to_agent`.
2. **Aislamiento de contexto + `Loop 1x1` con `caso_json` (0% `trimmed_from_context` y 0% falsos negativos):**
   - Nodo `3` (`00 Validador y Lista`) genera el arreglo `trj_list` exacto del batch (`ROW_NUMBER()`), eliminando el *OFFSET drift*.
   - Nodo `7` (`01 Analista Caso`) consulta **1 sola tarjeta** envuelta en 1 columna `caso_json` (`TO_JSON_STRING(JSON_STRIP_NULLS(TO_JSON(STRUCT(b AS base, STRUCT(...) AS usr_summary_perfil)), remove_empty => TRUE))`), preservando **100% de las columnas** con solo ~150 B de `schema.fields` (~15–22 KB por iteración).
3. **Segmentación estricta de `Files` (Knowledge) por nodo:**
   - **5 de los 7 nodos `Gemini Agent` operan con `Files: 0`** (Nodos `3`, `5`, `11`, `12`, `13`).
   - Nodo `7` (`01 Analista Caso`): únicamente `Contextualizacion_SHIELD.txt` + `Politicas_&_Procedimientos_Negocio_SHIELD.txt`.
   - Nodo `10` (`02 Redactor PDF`): únicamente `Blueprint_Informe_Hallazgos_SHIELD.txt` + `Contextualizacion_SHIELD.txt`.
4. **Ramas finales separadas (Sin convergencia forzada):**
   - En Workflow Builder las ramas de `Condition` no se reconvergen; por ello Nodo `12` (`04 Cierre Correo Bitacora`) cierra lotes con casos `ALTO`/`MEDIO` (enlazando PDF + CSV) y Nodo `13` (`04 Cierre Correo Bitacora Sin Prioritarios`) cierra lotes 100% `BAJO` sin depender de salidas vacías de `10`/`11`.
5. **Carpeta Drive fija (`1_1YdkAO50vt8t1FrQBiJkwctOFqZPepB`):** Cero llamadas a `search_drive_tool` o `create_folder`; `SHIELD_Consola_Maestra.gs` clasifica automáticamente cada PDF/CSV en su subcarpeta `YYYY-MM-DD`.

---

## 3. Contratos de Variables (`@` en `Instructions`)

En la caja `Instructions`, cada referencia indicada entre corchetes `[Nodo: Campo]` debe insertarse escribiendo **`@`** y seleccionando la píldora correspondiente en el menú `VARIABLES`:

| Nodo Origen | Nodo(s) Destino | Píldoras `@` a Insertar |
|---|---|---|
| `2. Input Lote` | `3`, `10` | `${input_lote.fecha_proceso}`, `${input_lote.batch_num}`, `${input_lote.tamano_batch}`, `${input_lote.casos_por_pdf}` |
| `3. 00 Validador y Lista` | `4`, `5`, `6`, `7`, `10`, `11`, `12`, `13` | `estado`, `fecha_resuelta`, `batch_num`, `total_registros`, `total_batches`, `offset_lote`, `rango_inicio`, `rango_fin`, `casos_pendientes`, `trj_list`, `resumen_hallazgos` |
| `6. For Each Trj Item` | `7`, `10`, `12`, `13` | Ítem actual (`trj_num`) en `7`; arreglo completo de resultados en `10`, `12`, `13` |
| `8. Filtro Prioritarios` | `9`, `10`, `11`, `12` | Arreglo filtrado de casos `ALTO` y `MEDIO` |
| `10. 02 Redactor PDF` | `12` | `pdfs_generados`, `alto_documentados`, `medio_documentados` |
| `11. 03 Constructor CSV Bandeja` | `12` | `csv_nombre`, `csv_url`, `filas_insertadas` |

---

## 4. Gobernanza HITL y Cuotas
- **HITL (`Needs Review`):** El `Loop` (Nodos `6` y `7`) es 100% `read-only`. Solo los nodos finales (`10`, `11`, `12` o `13`) ejecutan escrituras en Drive/Gmail.
- **Límite seguro:** Operar en rango de **10 a 25 casos por lote** (`tamano_batch`) y **5 a 10 casos por PDF** (`casos_por_pdf`) para evitar *Execution timeouts under heavy load* y truncamiento de salida en el script Python.
