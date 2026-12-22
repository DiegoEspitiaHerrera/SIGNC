# DDS-004 — Máquina de Estados, Transiciones y Permisos (v1.0)

> **Proyecto:** SIGNC — Sistema Integral de Gestión de Calidad  
> **Estado:** Propuesta para aprobación (Paso 2)  
> **Base:** `Context.md` + `Explicación.md` + `MDD-002`

---

## 1. Fases vs. Estados Operativos (Módulo 1: SNC / AC / OM)

- **Fases (`fase_actual`):** `SOLICITUD` → `ASIGNACION` → `DESARROLLO` → `ANALISIS` → `REVISION` → `FINALIZACION`
- **Estados (`estado_actual`):**
  - `PENDIENTE`: Creada en Solicitud sin asignar, o asignada esperando aceptación del área/responsable.
  - `ACTIVA`: En ejecución dentro de su fase actual (corre el reloj de tiempo neto).
  - `PAUSADA`: Detenida temporalmente con motivo obligatorio (el tiempo en pausa no suma al tiempo neto).
  - `CERRADA`: Revisada y aprobada por Gerencia en `FINALIZACION` (solo lectura / inmutable).
  - `ANULADA`: Cancelada con motivo obligatorio (solo lectura, disponible en indicadores).

```mermaid
stateDiagram-v2
    [*] --> SOLICITUD_PENDIENTE : Crear Solicitud
    SOLICITUD_PENDIENTE --> ASIGNACION_PENDIENTE : Asignar a Área/Responsable
    ASIGNACION_PENDIENTE --> DESARROLLO_ACTIVA : Aceptar NC
    DESARROLLO_ACTIVA --> ANALISIS_ACTIVA : Completar Desarrollo
    ANALISIS_ACTIVA --> REVISION_ACTIVA : Enviar a Gerencia
    REVISION_ACTIVA --> FINALIZACION_CERRADA : Aprobar Cierre (Eficacia)

    REVISION_ACTIVA --> DESARROLLO_ACTIVA : Devolver (Gerencia/Coord con motivo)
    REVISION_ACTIVA --> ANALISIS_ACTIVA : Devolver (Gerencia/Coord con motivo)
    ANALISIS_ACTIVA --> DESARROLLO_ACTIVA : Devolver (Coord con motivo)

    DESARROLLO_ACTIVA --> PAUSADA : Pausar (motivo)
    ANALISIS_ACTIVA --> PAUSADA : Pausar (motivo)
    PAUSADA --> DESARROLLO_ACTIVA : Reanudar
    PAUSADA --> ANALISIS_ACTIVA : Reanudar

    SOLICITUD_PENDIENTE --> ANULADA : Anular (motivo)
    ASIGNACION_PENDIENTE --> ANULADA : Anular (motivo)
    DESARROLLO_ACTIVA --> ANULADA : Anular (motivo)
    ANALISIS_ACTIVA --> ANULADA : Anular (motivo)
    REVISION_ACTIVA --> ANULADA : Anular (motivo)
```

---

## 2. Matriz de Permisos por Rol

- **`ADMIN` (Global):** Opera exclusivamente en la consola de plataforma (`empresa_id = 'GLOBAL'`, sin área): Consola Global, Empresas y Estructura, Catálogos Globales y Salud BD/Logs. No participa en el flujo operativo de SNC ni Auditorías de una planta.
- **`ADMIN_EMPRESA` (Configurador Local):** Opera exclusivamente en la consola de parametrización interna de su propia empresa (`user.empresa_id`, bloqueado en endpoints operativos de SNC/5S mediante `requireOperationalSession`): *Resumen de Empresa*, *Áreas, Procesos y Organigrama de Cargos (`ORG_Cargos`)*, *Usuarios de mi Empresa* (vinculados a `cargo_id` con sincronización automática de `area_id` y `rol`) y *Catálogos y Plantillas 5S* (lectura de catálogos globales + escritura solo en registros locales de su empresa).
- **Seguridad transversal de cuenta:** Todos los roles autenticados cuentan con la opción **Cambiar mi contraseña** (`apiChangeOwnPassword`), que exige validar la contraseña actual, actualiza el hash con `salt` nuevo y revoca otras sesiones activas manteniendo viva la actual.

| Acción / Capacidad | `GERENCIA` | `COORDINADOR` | `LIDER` | `COLABORADOR` |
| :--- | :---: | :---: | :---: | :---: |
| **Solicitar NC / OM** | ✅ | ✅ | ✅ | ✅ |
| **Asignar NC a cualquier área** | ✅ | ✅ (a su área o solicita a otra) | Solo solicitar asignación a otra área | Solo solicitar asignación a otra área |
| **Aceptar NC entrante** | — | ✅ (de su área) | ✅ (si le fue asignada) | ✅ (si le fue asignada) |
| **Reasignar dentro del área** | ✅ | ✅ (su área) | ❌ | ❌ |
| **Desarrollar / Analizar** | ✅ | ✅ (su área) | ✅ (solo asignadas a él) | ✅ (solo asignadas a él + actividades) |
| **Pausar / Reanudar** | ✅ (cualquiera) | ✅ (su área) | ❌ | ❌ |
| **Devolver a fase anterior** | ✅ (cualquiera, con motivo) | ✅ (su área, con motivo) | ❌ | ❌ |
| **Revisar y Aprobar Cierre** | ✅ (exclusivo) | ❌ | ❌ | ❌ |
| **Anular NC (con motivo)** | ✅ (cualquiera) | Solo las que él solicitó | Solo las que él solicitó | Solo las que él solicitó |
| **Visibilidad jerárquica en cascada** | Todas las áreas (si no tiene `area_id`) o su sub-árbol de áreas (`area_padre_id`) | Su área y sub-áreas dependientes (`area_padre_id`); nunca ve NC ni auditorías de otras áreas | Sus propias NC + NC de `COLABORADOR`es de su misma `area_id` | Exclusivamente sus propias NC asignadas/solicitadas y actividades |

### Tarjetas y Supervisión Jerárquica del Panel Principal por Rol
- **Gerencia:**
  - *Tarjetas exactas 1:1:* **Por Asignar** (`SOLICITUD` + `PENDIENTE`), **Por Revisar (Cierre)** (`REVISION` + `ACTIVA`), **Activas en Planta** (`ACTIVA`), **Pausadas** (`PAUSADA`).
  - *Supervisión en cascada:* Acordeón interactivo **Área → Coordinador → Líderes → Colaboradores** en el Panel Principal y modo **Árbol por Área y Rol** en la bandeja de No Conformidades, más acciones de **Reasignación trazable**, **Corrección Inmediata** (`SNC_Correcciones`), **Anulación de Auditorías 5S** y **Aprobación de Cierre**.
- **Coordinador de Área:**
  - *Tarjetas exactas 1:1:* **Por Aceptar** (`ASIGNACION` + `PENDIENTE`), **Por Asignar** (`SOLICITUD` + `PENDIENTE`), **Activas de mi Área** (`ACTIVA`), **Mis Solicitadas** (`solicitante_id`).
  - *Gestión de equipo y traslados:* Panel organizado **Equipo de mi Área (Líderes → Colaboradores)**, modal **Aceptar NC** con opción de *asumir o delegar* a un integrante de su área, botón **Reasignar** en su área y bandeja de resolución de **Solicitudes de Traslado** (`SOLICITAR_TRASLADO` / `RESOLVER_TRASLADO`).
- **Líder:**
  - *Tarjetas exactas:* **Por Aceptar** (`ASIGNACION` + `PENDIENTE`), **Mis Activas** (`ACTIVA`), **Pausadas** (`PAUSADA`), **Mis Solicitadas** (`solicitante_id`).
  - *Supervisión en cascada:* Sección **"Mis NC y Equipo bajo mi Cargo"** en Panel Principal y bandeja (`Mis No Conformidades` vs. `NC de Colaboradores bajo mi cargo` según `ORG_Cargos`), actualización de actividades (`ACTUALIZAR_ACTIVIDAD`), solicitud de traslados (`SOLICITAR_TRASLADO`) y auditorías 5S de su área.
- **Colaborador:**
  - *Tarjetas exactas:* **Por Aceptar** (`ASIGNACION` + `PENDIENTE`), **Mis Activas** (`ACTIVA`), **Pausadas** (`PAUSADA`), **Mis Solicitadas** (`solicitante_id`).
  - *Foco operativo propio:* Panel **Mi Espacio Operativo** con sus **Actividades Pendientes / En Curso** (`SNC_Actividades` donde es responsable) y sus **NC Asignadas**, capacidad de reportar NC/OM, solicitar traslados (`SOLICITAR_TRASLADO`), actualizar sus actividades (`ACTUALIZAR_ACTIVIDAD`) y consultar resultados de Auditorías 5S de su área en modo solo lectura.

---

## 3. Validaciones Obligatorias por Transición

| Transición | Campos / Condiciones Obligatorias |
| :--- | :--- |
| **Crear `SOLICITUD`** | `tipo_hallazgo`, `area_identifica_id`, `resumen_solicitud` (motivo corto diciente). Genera consecutivo (`SNC-AAAA-NNN` / `OM-AAAA-NNN`). |
| **`SOLICITUD` → `ASIGNACION`** | `area_asignada_id` (y opcionalmente `responsable_actual_id`). Crea registro en `SNC_Asignaciones` (`aceptada = FALSE`). |
| **`ASIGNACION` → `DESARROLLO`** | Aceptación explícita (`aceptada = TRUE`, `fecha_aceptacion`), `responsable_actual_id` definido. |
| **`DESARROLLO` → `ANALISIS`** | `descripcion_detalle`, `origen_snc`, `fuente_deteccion`, `fecha_deteccion`, `involucrado_area_id`. Si el área tiene `requiere_datos_tecnicos = TRUE` (Producción), exige al menos 1 dato técnico en `datos_tecnicos_json` (calibre, longitud, peso o maquinaria). La corrección inmediata (`SNC_Correcciones`) debe quedar resuelta si aplica. |
| **`ANALISIS` → `REVISION`** | Si es SNC: al menos 1 registro en `SNC_Analisis` (`metodo`, `causa_raiz`, `responsable_id`). Si es OM: `beneficios_oportunidad`. Planes/Actividades y Costos (`SNC_Costos`) registrados si aplican. |
| **`REVISION` → `FINALIZACION`** | Exclusivo `GERENCIA`. Exige `resultado_cierre` (`IMPLEMENTADA_EFICAZ`, `IMPLEMENTADA_NO_EFICAZ` o `NO_IMPLEMENTADA`). Calcula `tiempo_neto_min` descontando pausas y bloquea edición. |
| **`PAUSA` / `DEVOLUCION` / `ANULACION`** | Exige `motivo` no vacío; se registra en `HIS_Historial` con timestamp exacto. |

---

## 4. Flujo del Módulo 2 — Auditorías 5S (`AUD_`)

1. **`PROGRAMADA`:** Coordinador o Gerencia programa auditoría seleccionando plantilla (`5S`), `area_id`, `auditor_id` y `fecha_programada`.
2. **`EN_CURSO`:** El auditor evalúa cada criterio (`SI` / `NO` / `NA`), adjunta fotos en `EVI_Evidencias` y agrega observaciones.
3. **`FINALIZADA`:** El sistema calcula `puntaje_obtenido`, `puntaje_maximo` y `porcentaje`. Por cada criterio en `NO` marcado para generar hallazgo, se crea automáticamente un expediente en `SNC_Hallazgos` (`origen_modulo = 'AUDITORIA'`, `origen_referencia_id = auditoria_id`) en fase `SOLICITUD` o `ASIGNACION` hacia el coordinador del área auditada.
