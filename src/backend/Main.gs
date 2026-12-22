/**
 * Punto de entrada de la Web App (doGet) y endpoints RPC expuestos a google.script.run.
 */

var ALLOWED_INCLUDES = [
  'frontend/Styles',
  'frontend/CoreJs',
  'frontend/SncView',
  'frontend/AuditView',
  'frontend/CompanyAdminView',
  'frontend/AdminView',
  'frontend/AppJs'
];

/**
 * Sirve la interfaz principal HTML5 responsiva con protección nativa contra clickjacking.
 * @return {GoogleAppsScript.HTML.HtmlOutput}
 */
function doGet() {
  var template = HtmlService.createTemplateFromFile('frontend/Index');
  return template.evaluate()
    .setTitle('SIGNC — Control de Calidad')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0');
}

/**
 * Incluye parciales HTML permitidos (CSS / JS / componentes).
 * @param {string} filename
 * @return {string}
 */
function include(filename) {
  if (ALLOWED_INCLUDES.indexOf(filename) === -1) {
    throw new Error('Plantilla no permitida.');
  }
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Endpoint RPC: Login propio.
 */
function apiLogin(usuario, password) {
  try {
    return okResponse(authLogin(usuario, password));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Cierre de sesión.
 */
function apiLogout(token) {
  try {
    return okResponse(authLogout(token));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Cambiar contraseña propia (todos los roles autenticados).
 */
function apiChangeOwnPassword(token, currentPassword, newPassword) {
  try {
    return okResponse(authChangeOwnPassword(token, currentPassword, newPassword));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Carga inicial agrupada (minimiza llamadas google.script.run).
 */
function apiGetBootstrap(token) {
  try {
    var user = requireSession(token);
    if (user.rol === ROLES.ADMIN || user.empresa_id === 'GLOBAL') {
      return okResponse({
        user: user,
        empresa: { id: 'GLOBAL', nombre: 'Administración Global' },
        areas: [],
        procesos: [],
        catalogos: [],
        usuarios: []
      });
    }

    var empId = user.empresa_id;
    var empresas = repoGetAll(SHEETS.EMPRESAS).filter(function(e) { return e.id === empId; });
    if (user.rol === ROLES.ADMIN_EMPRESA) {
      return okResponse({
        user: user,
        empresa: empresas[0] || { id: empId, nombre: 'Empresa' },
        areas: [],
        procesos: [],
        catalogos: [],
        usuarios: []
      });
    }

    ensureOrgCargosSchema_();
    var areas = repoGetByEmpresa(SHEETS.AREAS, empId).filter(function(a) { return a.activa !== false && String(a.activa).toUpperCase() !== 'FALSE'; });
    var procesos = repoGetByEmpresa(SHEETS.PROCESOS, empId).filter(function(p) { return p.activo !== false && String(p.activo).toUpperCase() !== 'FALSE'; });
    var cargos = repoGetByEmpresa(SHEETS.CARGOS, empId).filter(function(c) { return c.activo !== false && String(c.activo).toUpperCase() !== 'FALSE'; });
    var catalogos = repoGetByEmpresa(SHEETS.CATALOGOS, empId, true).filter(function(c) { return c.activo !== false && String(c.activo).toUpperCase() !== 'FALSE'; });
    var usuarios = repoGetByEmpresa(SHEETS.USUARIOS, empId)
      .filter(function(u) {
        return u.activo !== false &&
          String(u.activo).toUpperCase() !== 'FALSE' &&
          u.rol !== ROLES.ADMIN_EMPRESA &&
          u.rol !== ROLES.ADMIN;
      })
      .map(function(u) {
        return { id: u.id, nombre: u.nombre, area_id: u.area_id, cargo_id: u.cargo_id || '', rol: u.rol };
      });

    return okResponse({
      user: user,
      empresa: empresas[0] || { id: empId, nombre: 'Empresa' },
      areas: areas,
      procesos: procesos,
      cargos: cargos,
      catalogos: catalogos,
      usuarios: usuarios
    });
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Dashboard y lista de SNC visibles según rol operativo.
 */
function apiGetSncDashboard(token) {
  try {
    var user = requireOperationalSession(token);
    return okResponse(sncGetDashboardData(user));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Expediente completo de una NC/OM.
 */
function apiGetSncDetail(token, hallazgoId) {
  try {
    var user = requireOperationalSession(token);
    return okResponse(sncGetDetail(user, hallazgoId));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Crear nueva solicitud de NC/OM.
 */
function apiCreateSnc(token, payload) {
  try {
    var user = requireOperationalSession(token);
    return okResponse(sncCreate(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Ejecutar transición o acción sobre una NC/OM.
 */
function apiSncAction(token, payload) {
  try {
    var user = requireOperationalSession(token);
    return okResponse(sncExecuteAction(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Subir evidencia en base64 a Google Drive.
 */
function apiUploadEvidence(token, payload) {
  try {
    var user = requireOperationalSession(token);
    return okResponse(driveUploadEvidence(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Dashboard del Módulo 2 (Auditorías 5S).
 */
function apiGetAuditDashboard(token) {
  try {
    var user = requireOperationalSession(token);
    return okResponse(audGetDashboardData(user));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Crear nueva auditoría 5S.
 */
function apiCreateAudit(token, payload) {
  try {
    var user = requireOperationalSession(token);
    return okResponse(audCreate(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Obtener detalle de auditoría y criterios.
 */
function apiGetAuditDetail(token, auditoriaId) {
  try {
    var user = requireOperationalSession(token);
    return okResponse(audGetDetail(user, auditoriaId));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Finalizar auditoría 5S y generar NC si aplica.
 */
function apiFinalizeAudit(token, payload) {
  try {
    var user = requireOperationalSession(token);
    return okResponse(audFinalize(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Anular auditoría 5S con motivo obligatorio.
 */
function apiAnnulAudit(token, payload) {
  try {
    var user = requireOperationalSession(token);
    return okResponse(audAnnul(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: KPIs consolidados de Calidad.
 */
function apiGetKpis(token) {
  try {
    var user = requireOperationalSession(token);
    return okResponse(kpiGetSummary(user));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Panorama de Configuración Local de Empresa (solo ADMIN_EMPRESA).
 */
function apiCompanyAdminGetOverview(token) {
  try {
    var user = requireTenantSession(token, [ROLES.ADMIN_EMPRESA]);
    return okResponse(companyAdminGetOverview(user));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Guardar Área de la empresa (solo ADMIN_EMPRESA).
 */
function apiCompanyAdminSaveArea(token, payload) {
  try {
    var user = requireTenantSession(token, [ROLES.ADMIN_EMPRESA]);
    return okResponse(companyAdminSaveArea(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Guardar Cargo en Organigrama de la empresa (solo ADMIN_EMPRESA).
 */
function apiCompanyAdminSaveCargo(token, payload) {
  try {
    var user = requireTenantSession(token, [ROLES.ADMIN_EMPRESA]);
    return okResponse(companyAdminSaveCargo(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Guardar Proceso de la empresa (solo ADMIN_EMPRESA).
 */
function apiCompanyAdminSaveProceso(token, payload) {
  try {
    var user = requireTenantSession(token, [ROLES.ADMIN_EMPRESA]);
    return okResponse(companyAdminSaveProceso(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Guardar Usuario de la empresa (solo ADMIN_EMPRESA).
 */
function apiCompanyAdminSaveUsuario(token, payload) {
  try {
    var user = requireTenantSession(token, [ROLES.ADMIN_EMPRESA]);
    return okResponse(companyAdminSaveUsuario(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Guardar ítem de catálogo propio de la empresa (solo ADMIN_EMPRESA).
 */
function apiCompanyAdminSaveCatalogo(token, payload) {
  try {
    var user = requireTenantSession(token, [ROLES.ADMIN_EMPRESA]);
    return okResponse(companyAdminSaveCatalogo(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Guardar Plantilla de Auditoría de la empresa (solo ADMIN_EMPRESA).
 */
function apiCompanyAdminSavePlantilla(token, payload) {
  try {
    var user = requireTenantSession(token, [ROLES.ADMIN_EMPRESA]);
    return okResponse(companyAdminSavePlantilla(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Guardar Criterio de Plantilla 5S/ISO de la empresa (solo ADMIN_EMPRESA).
 */
function apiCompanyAdminSaveCriterio(token, payload) {
  try {
    var user = requireTenantSession(token, [ROLES.ADMIN_EMPRESA]);
    return okResponse(companyAdminSaveCriterio(user, payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Panorama de Administración Global (solo rol ADMIN).
 */
function apiAdminGetOverview(token) {
  try {
    requireSession(token, [ROLES.ADMIN]);
    return okResponse(adminGetOverview());
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Guardar Empresa (solo rol ADMIN).
 */
function apiAdminSaveEmpresa(token, payload) {
  try {
    requireSession(token, [ROLES.ADMIN]);
    return okResponse(adminSaveEmpresa(payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Guardar Área (solo rol ADMIN).
 */
function apiAdminSaveArea(token, payload) {
  try {
    requireSession(token, [ROLES.ADMIN]);
    return okResponse(adminSaveArea(payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Guardar Proceso (solo rol ADMIN).
 */
function apiAdminSaveProceso(token, payload) {
  try {
    requireSession(token, [ROLES.ADMIN]);
    return okResponse(adminSaveProceso(payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Guardar Usuario (solo rol ADMIN).
 */
function apiAdminSaveUsuario(token, payload) {
  try {
    requireSession(token, [ROLES.ADMIN]);
    return okResponse(adminSaveUsuario(payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Guardar ítem de catálogo global (solo rol ADMIN).
 */
function apiAdminSaveCatalogo(token, payload) {
  try {
    requireSession(token, [ROLES.ADMIN]);
    return okResponse(adminSaveCatalogo(payload));
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Endpoint RPC: Salud de BD Sheets/Drive y logs recientes (solo rol ADMIN).
 */
function apiAdminGetHealthAndLogs(token) {
  try {
    requireSession(token, [ROLES.ADMIN]);
    return okResponse(adminGetHealthAndLogs());
  } catch (err) {
    return errorResponse(err);
  }
}
