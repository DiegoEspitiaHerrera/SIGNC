# SIGNC — Sistema Integral de Gestión de Calidad

**Control de calidad para plantas y empresas industriales, desde el computador, la tablet o el celular.**

SIGNC centraliza en una sola aplicación web el registro y seguimiento de **No Conformidades (SNC), Acciones Correctivas, Oportunidades de Mejora (OM)** y **Auditorías 5S**, con roles por empresa y área, trazabilidad completa y evidencias fotográficas. Funciona sobre Google Workspace, sin servidores propios ni licencias adicionales.

![Panel de Gerencia de SIGNC con indicadores de hallazgos, eficacia de cierres, costo de no calidad y promedio 5S](docs/img/panel-gerencia.png)

*Las capturas de este documento usan una empresa y datos ficticios.*

---

## ¿Qué problema resuelve?

En muchas empresas el control de calidad vive en hojas de cálculo sueltas, correos y fotos en el celular de cada persona. Eso trae problemas conocidos:

- Las no conformidades se pierden o nadie sabe quién es el responsable.
- No hay forma clara de medir cuánto tarda una acción correctiva en cerrarse.
- Las auditorías 5S se hacen en papel y sus hallazgos no se convierten en acciones.
- La evidencia (fotos, documentos) está dispersa y es difícil de mostrar en una auditoría externa.

SIGNC ordena ese proceso: cada hallazgo tiene un **código consecutivo**, un **responsable**, una **fase** y un **historial** con fecha y hora de cada cambio, y los resultados de las auditorías 5S generan automáticamente los hallazgos que requieren acción.

---

## Módulos

### Módulo 1 — No Conformidades, Acciones Correctivas y Oportunidades de Mejora (SNC / AC / OM)

Cada hallazgo recorre un flujo guiado de seis fases:

`Solicitud` → `Asignación` → `Desarrollo` → `Análisis` → `Revisión` → `Finalización`

- **Consecutivos automáticos** (`SNC-AAAA-NNN` / `OM-AAAA-NNN`).
- **Asignación entre áreas** con aceptación explícita del área responsable.
- **Análisis de causa raíz, planes de acción, actividades y costos** asociados a cada hallazgo.
- **Datos técnicos por área**: por ejemplo, Producción puede registrar calibre, longitud, peso o maquinaria sin complicar el formulario de otras áreas.
- **Pausas, devoluciones y anulaciones** siempre con motivo obligatorio.
- **Tiempo en pausa** acumulado automáticamente en cada hallazgo.
- **Cierre exclusivo de Gerencia**, que califica la eficacia (*implementada eficaz*, *implementada no eficaz* o *no implementada*). Un hallazgo cerrado queda en solo lectura.

![Detalle de un hallazgo cerrado con sus fases, datos técnicos, análisis de causa, costos e historial](docs/img/detalle-snc.png)

### Módulo 2 — Auditorías 5S

- **Auditorías por área** a partir de plantillas configurables, con auditor y responsable registrados.
- **Evaluación en sitio** desde el celular o la tablet: cada criterio se marca *Sí / No / No aplica*, con observaciones.
- **Puntaje y porcentaje** calculados automáticamente al finalizar.
- **Conexión con el Módulo 1**: los criterios incumplidos que se marquen para acción generan automáticamente un hallazgo dirigido al área auditada.

<img src="docs/img/auditoria-5s-movil.png" alt="Lista de verificación de una auditoría 5S en el celular" width="320">

### Núcleo común

- **Multiempresa**: varias empresas cliente en la misma plataforma, con sus datos aislados entre sí.
- **Estructura organizacional**: empresas, áreas, procesos y usuarios.
- **Evidencias** (fotos y archivos) guardadas en Google Drive y vinculadas a cada hallazgo.
- **Historial** de cada acción para trazabilidad y auditorías externas.

---

## Roles

| Rol | Para quién es | Qué puede hacer |
| :--- | :--- | :--- |
| **Administrador global** (`ADMIN`) | Quien opera la plataforma | Crea y administra empresas cliente, catálogos globales y revisa la salud de la base de datos. No participa en la operación de las plantas. |
| **Administrador de empresa** (`ADMIN_EMPRESA`) | Responsable de configurar una empresa | Gestiona áreas, procesos, usuarios y plantillas 5S de **su propia empresa** únicamente. |
| **Gerencia** | Dirección de la empresa | Ve todas las áreas, asigna, pausa, devuelve y es el único rol que **aprueba el cierre** de un hallazgo. |
| **Coordinador** | Jefe de área | Acepta y asigna hallazgos de su área, da seguimiento a su equipo y realiza auditorías. |
| **Líder** | Líder de equipo o turno | Reporta hallazgos, desarrolla y analiza los que le asignan y realiza auditorías. |
| **Colaborador** | Personal operativo | Reporta hallazgos y atiende los que le son asignados. |

Cada usuario ve solo lo que le corresponde según su rol y su área. El detalle completo de permisos está en [DDS-004](docs/DDS-004_Maquina_Estados_Permisos.md).

---

## Seguridad

- **Inicio de sesión propio**, independiente de la cuenta de Google del dispositivo, pensado para equipos compartidos en planta.
- **Contraseñas protegidas** con *hash* SHA-256 y *salt* aleatorio por usuario; nunca se guardan en texto plano.
- **Bloqueo por intentos fallidos**: 5 intentos fallidos bloquean el acceso durante 10 minutos.
- **Sesiones con vencimiento** (6 horas) y revocación de otras sesiones al cambiar la contraseña.
- **Contraseñas temporales aleatorias** para los usuarios nuevos, con cambio obligatorio en el primer ingreso.
- **Control de acceso por rol, área y empresa** validado en el servidor en cada operación.
- **Aislamiento entre empresas**: un usuario nunca puede leer ni modificar datos de otra empresa.
- **Protección de la interfaz** contra inyección de código (XSS) y de la hoja de cálculo contra inyección de fórmulas.
- **Validación de archivos adjuntos** (tipo, extensión, contenido real y tamaño máximo de 5 MB).

---

## Tecnología

| Componente | Uso |
| :--- | :--- |
| **Google Apps Script** (V8) | Lógica de negocio y servidor de la aplicación web |
| **Google Sheets** | Base de datos, organizada en una pestaña por entidad |
| **Google Drive** | Almacenamiento de evidencias (fotos y documentos) |
| **HTML5 + CSS + JavaScript** | Interfaz web adaptable a PC, tablet y celular |
| **clasp** + Git/GitHub | Despliegue y control de versiones |

La arquitectura separa el acceso a datos de la lógica de negocio, lo que deja preparada una futura migración a una base de datos relacional (por ejemplo PostgreSQL) si el volumen de información lo requiere.

---

## Hoja de ruta

Módulos contemplados para próximas versiones:

- **Ola 1:** Metrología y calibración, recepción de materia prima y proveedores, PQRS.
- **Ola 2:** Indicadores y costos de la no calidad (COPQ), control documental, inspección en proceso y producto terminado.
- **Ola 3:** Competencias y calificación de personal, mantenimiento preventivo vinculado a calidad.

---

## Documentación técnica

- [Arquitectura](docs/ARCHITECTURE.md): stack, decisiones técnicas y mapa de módulos.
- [MDD-002 — Modelo de datos](docs/MDD-002_Modelo_Datos_Sheets.md): entidades, columnas y relaciones en Google Sheets.
- [DDS-004 — Estados y permisos](docs/DDS-004_Maquina_Estados_Permisos.md): flujo de fases, validaciones y matriz de permisos por rol.

---

## Instalación (para desarrolladores)

> La instalación requiere autorización del autor. Consulta la sección [Licencia](#licencia).

Requisitos: una cuenta de Google con la [API de Apps Script activada](https://script.google.com/home/usersettings), Node.js y [clasp](https://github.com/google/clasp) 3 (`npm install -g @google/clasp`).

1. Clona el repositorio e inicia sesión:

   ```bash
   git clone https://github.com/DiegoEspitiaHerrera/SIGNC.git
   cd SIGNC
   clasp login
   ```

2. Crea un proyecto en [script.google.com](https://script.google.com) y pon su ID en el campo `scriptId` de `.clasp.json`.
3. Sube el código y abre el editor:

   ```bash
   clasp push
   clasp open-script
   ```

4. En el editor, ejecuta la función `setupInicial()` una sola vez. Crea la hoja de cálculo, la carpeta de evidencias en Drive y los datos iniciales.
5. Copia del registro de ejecución las contraseñas temporales de los usuarios creados. Se muestran una sola vez, y cada usuario debe cambiar la suya en el primer ingreso.
6. Publica la aplicación con `clasp deploy` o desde *Implementar → Nueva implementación → Aplicación web*.

---

## Contacto

¿Te interesa implementar SIGNC en tu empresa o ver una demostración?

- **Autor:** Diego Espitia Herrera
- **Correo:** [diego.espitia.h@gmail.com](mailto:diego.espitia.h@gmail.com)
- **GitHub:** [@DiegoEspitiaHerrera](https://github.com/DiegoEspitiaHerrera)

---

## Licencia

© 2026 Diego Espitia Herrera. Todos los derechos reservados. El código se publica solo para consulta: para usarlo, copiarlo o implementarlo se necesita autorización escrita del autor. Consulta el archivo [LICENSE](LICENSE).
