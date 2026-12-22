/**
 * Servicio de Administración Global (exclusivo rol ADMIN con empresa_id = 'GLOBAL').
 * Permite gestionar múltiples empresas, sus áreas, procesos, usuarios, catálogos globales y salud de BD.
 */

var ALLOWED_COMPANY_ROLES = ['ADMIN_EMPRESA', 'GERENCIA', 'COORDINADOR', 'LIDER', 'COLABORADOR'];

/**
 * Retorna el panorama global de empresas, estadísticas por empresa, áreas, procesos, usuarios y catálogos globales.
 * @return {Object}
 */
function adminGetOverview() {
  var empresas = repoGetAll(SHEETS.EMPRESAS);
  var areas = repoGetAll(SHEETS.AREAS);
  var procesos = repoGetAll(SHEETS.PROCESOS);
  var hallazgos = repoGetAll(SHEETS.SNC_HALLAZGOS);
  var auditorias = repoGetAll(SHEETS.AUD_AUDITORIAS);
  var catalogosGlobales = repoGetAll(SHEETS.CFG_Catalogos || SHEETS.CATALOGOS).filter(function(c) {
    return c.empresa_id === 'GLOBAL';
  });

  var usuarios = repoGetAll(SHEETS.USUARIOS)
    .filter(function(u) { return u.rol !== ROLES.ADMIN; })
    .map(function(u) {
      return {
        id: u.id,
        empresa_id: u.empresa_id,
        area_id: u.area_id,
        nombre: u.nombre,
        usuario: u.usuario,
        rol: u.rol,
        activo: u.activo
      };
    });

  var statsByEmpresa = {};
  empresas.forEach(function(e) {
    statsByEmpresa[e.id] = { sncTotal: 0, sncAbiertas: 0, auditTotal: 0 };
  });
  hallazgos.forEach(function(h) {
    if (!statsByEmpresa[h.empresa_id]) return;
    statsByEmpresa[h.empresa_id].sncTotal++;
    if (h.estado_actual !== ESTADOS.CERRADA && h.estado_actual !== ESTADOS.ANULADA) {
      statsByEmpresa[h.empresa_id].sncAbiertas++;
    }
  });
  auditorias.forEach(function(a) {
    if (!statsByEmpresa[a.empresa_id]) return;
    statsByEmpresa[a.empresa_id].auditTotal++;
  });

  return {
    empresas: empresas,
    areas: areas,
    procesos: procesos,
    usuarios: usuarios,
    catalogosGlobales: catalogosGlobales,
    statsByEmpresa: statsByEmpresa
  };
}

/**
 * Crea o actualiza una empresa en EMP_Empresas.
 * Si es nueva, crea por defecto las áreas base (Producción y Calidad).
 * @param {Object} payload { id?, nombre, nit, activa }
 * @return {Object}
 */
function adminSaveEmpresa(payload) {
  if (!payload || !payload.nombre) {
    throw new Error('El nombre de la empresa es obligatorio.');
  }
  return withScriptLock(function() {
    if (payload.id) {
      return repoUpdateById(SHEETS.EMPRESAS, payload.id, {
        nombre: String(payload.nombre).trim(),
        nit: String(payload.nit || '').trim(),
        activa: payload.activa !== false && String(payload.activa).toUpperCase() !== 'FALSE'
      });
    }

    var empId = generateId('EMP');
    var record = {
      id: empId,
      nombre: String(payload.nombre).trim(),
      nit: String(payload.nit || '').trim(),
      activa: true,
      creado_en: new Date().toISOString()
    };
    repoInsert(SHEETS.EMPRESAS, record);

    repoInsert(SHEETS.AREAS, {
      id: generateId('ARE'),
      empresa_id: empId,
      nombre: 'Producción',
      requiere_datos_tecnicos: true,
      activa: true
    });
    repoInsert(SHEETS.AREAS, {
      id: generateId('ARE'),
      empresa_id: empId,
      nombre: 'Calidad',
      requiere_datos_tecnicos: false,
      activa: true
    });

    return record;
  });
}

/**
 * Crea o actualiza un área en ARE_Areas.
 */
function adminSaveArea(payload) {
  if (!payload || !payload.empresa_id || !payload.nombre) {
    throw new Error('Empresa y nombre del área son obligatorios.');
  }
  return withScriptLock(function() {
    var empExists = repoGetAll(SHEETS.EMPRESAS).some(function(e) { return e.id === payload.empresa_id; });
    if (!empExists) throw new Error('La empresa especificada no existe.');

    ensureSheetColumn_(SHEETS.AREAS, 'area_padre_id');
    var parentId = validateAreaParent_(payload.empresa_id, payload.id || '', payload.area_padre_id || '');
    var reqTec = payload.requiere_datos_tecnicos === true || String(payload.requiere_datos_tecnicos).toUpperCase() === 'TRUE';
    var activa = payload.activa !== false && String(payload.activa).toUpperCase() !== 'FALSE';
    if (payload.id) {
      return repoUpdateById(SHEETS.AREAS, payload.id, {
        nombre: String(payload.nombre).trim(),
        area_padre_id: parentId,
        requiere_datos_tecnicos: reqTec,
        activa: activa
      }, payload.empresa_id);
    }
    return repoInsert(SHEETS.AREAS, {
      id: generateId('ARE'),
      empresa_id: payload.empresa_id,
      nombre: String(payload.nombre).trim(),
      area_padre_id: parentId,
      requiere_datos_tecnicos: reqTec,
      activa: true
    });
  });
}

/**
 * Crea o actualiza un proceso en PRO_Procesos.
 */
function adminSaveProceso(payload) {
  if (!payload || !payload.empresa_id || !payload.area_id || !payload.nombre) {
    throw new Error('Empresa, área y nombre del proceso son obligatorios.');
  }
  return withScriptLock(function() {
    var areaValid = repoGetByEmpresa(SHEETS.AREAS, payload.empresa_id).some(function(a) { return a.id === payload.area_id; });
    if (!areaValid) throw new Error('El área seleccionada no pertenece a la empresa.');

    var activo = payload.activo !== false && String(payload.activo).toUpperCase() !== 'FALSE';
    if (payload.id) {
      return repoUpdateById(SHEETS.PROCESOS, payload.id, {
        area_id: payload.area_id,
        nombre: String(payload.nombre).trim(),
        activo: activo
      }, payload.empresa_id);
    }
    return repoInsert(SHEETS.PROCESOS, {
      id: generateId('PRO'),
      empresa_id: payload.empresa_id,
      area_id: payload.area_id,
      nombre: String(payload.nombre).trim(),
      activo: true
    });
  });
}

/**
 * Crea o actualiza un usuario de empresa en USR_Usuarios.
 * No permite asignar el rol global ADMIN ni modificar al superadministrador USR-ADMIN.
 */
function adminSaveUsuario(payload) {
  if (!payload || !payload.empresa_id || !payload.nombre || !payload.usuario || !payload.rol) {
    throw new Error('Empresa, nombre, usuario y rol son obligatorios.');
  }
  if (payload.id === 'USR-ADMIN') {
    throw new Error('El administrador global no puede modificarse desde esta operación.');
  }
  if (ALLOWED_COMPANY_ROLES.indexOf(payload.rol) === -1) {
    throw new Error('Rol no permitido para usuarios de empresa: ' + payload.rol);
  }
  if (payload.password && String(payload.password).length < 8) {
    throw new Error('La contraseña debe tener al menos 8 caracteres.');
  }
  var normUser = String(payload.usuario).trim().toLowerCase();
  return withScriptLock(function() {
    var empExists = repoGetAll(SHEETS.EMPRESAS).some(function(e) { return e.id === payload.empresa_id; });
    if (!empExists) throw new Error('La empresa especificada no existe.');
    if (payload.area_id) {
      var areaValid = repoGetByEmpresa(SHEETS.AREAS, payload.empresa_id).some(function(a) { return a.id === payload.area_id; });
      if (!areaValid) throw new Error('El área seleccionada no pertenece a la empresa.');
    }

    var allUsers = repoGetAll(SHEETS.USUARIOS);
    for (var i = 0; i < allUsers.length; i++) {
      if (String(allUsers[i].usuario).trim().toLowerCase() === normUser && allUsers[i].id !== payload.id) {
        throw new Error('El nombre de usuario "' + normUser + '" ya está en uso.');
      }
    }

    var activo = payload.activo !== false && String(payload.activo).toUpperCase() !== 'FALSE';
    if (payload.id) {
      var patch = {
        empresa_id: payload.empresa_id,
        area_id: payload.area_id || '',
        nombre: String(payload.nombre).trim(),
        usuario: normUser,
        rol: payload.rol,
        activo: activo
      };
      if (payload.password) {
        patch.password_hash = hashPassword(String(payload.password));
        patch.debe_cambiar_password = true;
      }
      var updated = repoUpdateById(SHEETS.USUARIOS, payload.id, patch, null, true);
      revokeUserSessions(payload.id);
      delete updated.password_hash;
      return updated;
    }

    if (!payload.password) {
      throw new Error('Debes asignar una contraseña inicial de al menos 8 caracteres.');
    }
    var record = {
      id: generateId('USR'),
      empresa_id: payload.empresa_id,
      area_id: payload.area_id || '',
      nombre: String(payload.nombre).trim(),
      usuario: normUser,
      password_hash: hashPassword(String(payload.password)),
      rol: payload.rol,
      activo: true,
      debe_cambiar_password: true
    };
    repoInsert(SHEETS.USUARIOS, record);
    var safe = Object.assign({}, record);
    delete safe.password_hash;
    return safe;
  });
}

/**
 * Crea o actualiza un ítem de catálogo global (CFG_Catalogos con empresa_id = 'GLOBAL').
 */
function adminSaveCatalogo(payload) {
  if (!payload || !payload.grupo || !payload.valor) {
    throw new Error('Grupo y valor del catálogo son obligatorios.');
  }
  return withScriptLock(function() {
    var activo = payload.activo !== false && String(payload.activo).toUpperCase() !== 'FALSE';
    if (payload.id) {
      return repoUpdateById(SHEETS.CATALOGOS, payload.id, {
        grupo: String(payload.grupo).trim(),
        valor: String(payload.valor).trim(),
        activo: activo
      }, 'GLOBAL');
    }
    return repoInsert(SHEETS.CATALOGOS, {
      id: generateId('CFG'),
      empresa_id: 'GLOBAL',
      modulo: payload.modulo || 'SNC',
      grupo: String(payload.grupo).trim(),
      valor: String(payload.valor).trim(),
      activo: true
    });
  });
}

/**
 * Retorna salud de almacenamiento en Google Sheets/Drive y últimos 50 eventos globales.
 */
function adminGetHealthAndLogs() {
  var ss = getDbSpreadsheet();
  var sheets = ss.getSheets();
  var sheetStats = sheets.map(function(sh) {
    return {
      name: sh.getName(),
      rows: Math.max(0, sh.getLastRow() - 1)
    };
  });

  var driveUrl = '';
  try {
    driveUrl = DriveApp.getFolderById(getRootDriveFolderId()).getUrl();
  } catch (_) {}

  var allLogs = repoGetAll(SHEETS.HISTORIAL);
  var recentLogs = allLogs.slice(-50).reverse();

  return {
    spreadsheetUrl: ss.getUrl(),
    driveFolderUrl: driveUrl,
    sheetStats: sheetStats,
    recentLogs: recentLogs
  };
}
