# Arquitectura Actual — Proyecto SIGNC

> **Estado actual del repositorio:** MVP operativo en Google Apps Script (`src/`) con Core multiempresa, Módulo 1 (SNC/AC/OM), Módulo 2 (Auditorías 5S), Consola Global (`ADMIN`) y endurecimiento de seguridad/UX moderna.

## 1. Visión General y Stack (v1 — Entrada)
- **Frontend:** Web App responsiva (HTML5 + CSS + JS) servida mediante `HtmlService` de Google Apps Script para operar en **computadores, tablets y celulares** (con `<dialog>` nativo, `popover="manual"` para notificaciones y utilidades compartidas en `CoreJs.html`).
- **Backend:** Google Apps Script (`.gs`, runtime V8) comunicado vía `google.script.run`.
- **Persistencia:** Google Sheets normalizado por pestañas con prefijo modular (`EMP_`, `ARE_`, `PRO_`, `ORG_Cargos`, `USR_`, `CFG_`, `EVI_`, `HIS_`, `SNC_`, `AUD_`) con neutralización de Formula Injection (`CWE-1236`).
- **Almacenamiento de archivos:** Google Drive (`DriveApp`), validando MIME, extensión, magic bytes y tamaño (máx. 5 MB), referenciado en `EVI_Evidencias`.
- **Despliegue:** `clasp` (v3.4.1 configurado en el entorno local) + Git/GitHub.

## 2. Decisiones Técnicas Detectadas y Aprobadas
1. **Login propio desacoplado de la sesión Google del dispositivo:** La Web App se ejecuta bajo la cuenta propietaria con bloqueo por fuerza bruta (5 intentos / 10 min), revocación de sesión en `CacheService`, protección nativa contra clickjacking (`X-Frame-Options` por defecto) y lista blanca en `include()`.
2. **Núcleo compartido polimórfico:** `EVI_Evidencias` y `HIS_Historial` usan `(modulo, entidad_tipo, entidad_id)` para dar servicio transversal a SNC, Auditorías 5S y módulos futuros.
3. **Separación en 3 contextos de navegación (`ADMIN`, `ADMIN_EMPRESA`, Roles Operativos):**
   - `ADMIN` opera en contexto `GLOBAL` (sin área ni empresa cliente) con barra dedicada (*Consola Global*, *Empresas y Estructura*, *Catálogos Globales*, *Salud BD y Logs*) y está bloqueado en endpoints de empresa (`requireTenantSession`).
   - `ADMIN_EMPRESA` (`CompanyAdminService.gs` + `CompanyAdminView.html`) opera como configurador local exclusivo de su `empresa_id` (*Resumen de Empresa*, *Áreas y Procesos*, *Usuarios de mi Empresa*, *Catálogos y Plantillas 5S*), aislado de otros clientes y bloqueado en endpoints operativos de SNC/5S (`requireOperationalSession`).
   - Los roles operativos (`GERENCIA`, `COORDINADOR`, `LIDER`, `COLABORADOR`) operan sobre los módulos de planta con visibilidad jerárquica en cascada por área y rol, y todos los usuarios autenticados disponen de rotación propia de contraseña (`apiChangeOwnPassword`). Las contraseñas iniciales no están en el código: `setupInicial()` genera una contraseña temporal aleatoria por usuario semilla, la muestra una sola vez en el registro de ejecución y marca `debe_cambiar_password = TRUE`; lo mismo ocurre cuando un administrador asigna o restablece la clave de otra persona. Con esa marca activa, `requireSession` rechaza toda operación excepto el cambio de contraseña propia, y la Web App abre un diálogo obligatorio tras el login.
4. **Endurecimiento Frontend y Seguridad:** Escape estricto (`escapeHtml` / `safeUrl`) en toda interpolación DOM, delegación de eventos sin handlers inline, y RBAC estricto por rol/área/fase en `SncService.gs` y `AuditService.gs`.
5. **Atributos técnicos por área en JSON:** `SNC_Hallazgos.datos_tecnicos_json` absorbe campos específicos de Producción (calibre, longitud, peso, maquinaria) sin rigidizar el esquema para otras áreas.
6. **Arquitectura por capas (preparada para migración v2):** Se mantiene la capa de repositorio (`SheetRepository.gs`) separada de los servicios de dominio para facilitar la futura evolución hacia una aplicación web moderna con base de datos relacional (ej. PostgreSQL/Supabase).

## 3. Mapa de Módulos y Escalabilidad
- **Base inmediata:** Core + **M1 (SNC, Acciones Correctivas y Oportunidades de Mejora)** + **M2 (Auditorías 5S)**.
- **Olas futuras contempladas:**
  - *Ola 1:* Metrología/Calibración, Recepción MP/Proveedores, PQRS.
  - *Ola 2:* Indicadores/COPQ, Control Documental, Inspección en Proceso/PT.
  - *Ola 3:* Competencias/Calificación, Mantenimiento Preventivo vinculado a Calidad.
