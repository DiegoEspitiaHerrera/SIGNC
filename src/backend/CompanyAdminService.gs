/**
 * Servicio de Configuración Local de Empresa (exclusivo rol ADMIN_EMPRESA).
 * Todas las lecturas y escrituras quedan estrictamente aisladas a user.empresa_id.
 */

var COMPANY_ADMIN_ROLES = ['ADMIN_EMPRESA', 'GERENCIA', 'COORDINADOR', 'LIDER', 'COLABORADOR'];
var ALLOWED_CATALOG_GROUPS = ['ORIGEN', 'FUENTE_DETECCION', 'METODO_ANALISIS', 'TIPO_CORRECCION', 'CAT_COSTO'];

/**
 * Retorna toda la parametrización de la empresa del ADMIN_EMPRESA autenticado.
 * @param {Object} user
 * @return {Object}
 */
function companyAdminGetOverview(user) {
  ensureOrgCargosSchema_();
  var empId = user.empresa_id;
  var empresa = repoGetAll(SHEETS.EMPRESAS).filter(function(e) { return e.id === empId; })[0];
  if (!empresa) {
    throw new Error('Empresa no encontrada.');
  }

  var areas = repoGetByEmpresa(SHEETS.AREAS, empId);
  var procesos = repoGetByEmpresa(SHEETS.PROCESOS, empId);
  var cargos = repoGetByEmpresa(SHEETS.CARGOS, empId);
  var usuarios = repoGetByEmpresa(SHEETS.USUARIOS, empId)
    .filter(function(u) { return u.rol !== ROLES.ADMIN; })
    .map(function(u) {
      return {
        id: u.id,
        empresa_id: u.empresa_id,
        area_id: u.area_id,
        cargo_id: u.cargo_id || '',
        nombre: u.nombre,
        usuario: u.usuario,
        rol: u.rol,
        activo: u.activo
      };
    });

  var catalogos = repoGetByEmpresa(SHEETS.CATALOGOS, empId, true);
  var plantillas = repoGetByEmpresa(SHEETS.AUD_PLANTILLAS, empId);
  var plantillaIds = {};
  plantillas.forEach(function(p) { plantillaIds[p.id] = true; });

  var criterios = repoGetAll(SHEETS.AUD_CRITERIOS)
    .filter(function(c) { return Boolean(plantillaIds[c.plantilla_id]); })
    .sort(function(a, b) { return Number(a.orden) - Number(b.orden); });

  return {
    empresa: empresa,
    areas: areas,
    procesos: procesos,
    cargos: cargos,
    usuarios: usuarios,
    catalogos: catalogos,
    plantillas: plantillas,
    criterios: criterios
  };
}

/**
 * Valida que area_padre_id pertenezca a la empresa y no forme ciclos en la jerarquía de áreas.
 */
function validateAreaParent_(empresaId, areaId, parentId) {
  if (!parentId) return '';
  if (areaId && parentId === areaId) {
    throw new Error('Un área no puede depender de sí misma.');
  }
  var areas = repoGetByEmpresa(SHEETS.AREAS, empresaId);
  var byId = {};
  areas.forEach(function(a) { byId[a.id] = a; });
  if (!byId[parentId]) {
    throw new Error('El área padre seleccionada no pertenece a tu empresa.');
  }
  var curr = parentId;
  var steps = 0;
  while (curr && steps < 50) {
    if (areaId && curr === areaId) {
      throw new Error('La dependencia seleccionada genera un ciclo jerárquico.');
    }
    curr = byId[curr] ? (byId[curr].area_padre_id || '') : '';
    steps++;
  }
  return parentId;
}

/**
 * Crea o edita un área dentro de la empresa del ADMIN_EMPRESA.
 */
function companyAdminSaveArea(user, payload) {
  if (!payload || !payload.nombre) {
    throw new Error('El nombre del área es obligatorio.');
  }
  var nombre = clipText_(payload.nombre, 120);
  if (!nombre) throw new Error('El nombre del área no puede estar vacío.');

  return withScriptLock(function() {
    ensureSheetColumn_(SHEETS.AREAS, 'area_padre_id');
    var parentId = validateAreaParent_(user.empresa_id, payload.id || '', payload.area_padre_id || '');
    var reqTec = payload.requiere_datos_tecnicos === true || String(payload.requiere_datos_tecnicos).toUpperCase() === 'TRUE';
    var activa = payload.activa !== false && String(payload.activa).toUpperCase() !== 'FALSE';
    if (payload.id) {
      return repoUpdateById(SHEETS.AREAS, payload.id, {
        nombre: nombre,
        area_padre_id: parentId,
        requiere_datos_tecnicos: reqTec,
        activa: activa
      }, user.empresa_id);
    }
    return repoInsert(SHEETS.AREAS, {
      id: generateId('ARE'),
      empresa_id: user.empresa_id,
      nombre: nombre,
      area_padre_id: parentId,
      requiere_datos_tecnicos: reqTec,
      activa: true
    });
  });
}

/**
 * Crea o edita un proceso dentro de un área de la empresa del ADMIN_EMPRESA.
 */
function companyAdminSaveProceso(user, payload) {
  if (!payload || !payload.area_id || !payload.nombre) {
    throw new Error('El área y el nombre del proceso son obligatorios.');
  }
  var nombre = clipText_(payload.nombre, 120);
  if (!nombre) throw new Error('El nombre del proceso no puede estar vacío.');

  return withScriptLock(function() {
    assertAreaInEmpresa_(user.empresa_id, payload.area_id, 'Área del proceso');
    var activo = payload.activo !== false && String(payload.activo).toUpperCase() !== 'FALSE';
    if (payload.id) {
      return repoUpdateById(SHEETS.PROCESOS, payload.id, {
        area_id: payload.area_id,
        nombre: nombre,
        activo: activo
      }, user.empresa_id);
    }
    return repoInsert(SHEETS.PROCESOS, {
      id: generateId('PRO'),
      empresa_id: user.empresa_id,
      area_id: payload.area_id,
      nombre: nombre,
      activo: true
    });
  });
}

/**
 * Valida la dependencia jerárquica (cargo_padre_id) de un cargo en ORG_Cargos evitando ciclos.
 */
function validateCargoParent_(empresaId, cargoId, rol, parentId) {
  if (!parentId) {
    if (rol !== ROLES.GERENCIA) {
      throw new Error('Los cargos de rol ' + rol + ' deben depender de un cargo superior (Gerencia, Coordinador o Líder).');
    }
    return '';
  }
  if (cargoId && parentId === cargoId) {
    throw new Error('Un cargo no puede depender de sí mismo.');
  }
  var cargos = repoGetByEmpresa(SHEETS.CARGOS, empresaId);
  var byId = {};
  cargos.forEach(function(c) { byId[c.id] = c; });
  var parent = byId[parentId];
  if (!parent) {
    throw new Error('El cargo superior seleccionado no pertenece a tu empresa.');
  }
  var roleRank = { GERENCIA: 1, COORDINADOR: 2, LIDER: 3, COLABORADOR: 4 };
  if ((roleRank[parent.rol] || 99) > (roleRank[rol] || 99)) {
    throw new Error('Un cargo de nivel ' + rol + ' no puede depender de un nivel inferior (' + parent.rol + ').');
  }
  var curr = parentId;
  var steps = 0;
  while (curr && steps < 50) {
    if (cargoId && curr === cargoId) {
      throw new Error('La dependencia seleccionada genera un ciclo en el organigrama.');
    }
    curr = byId[curr] ? (byId[curr].cargo_padre_id || '') : '';
    steps++;
  }
  return parentId;
}

/**
 * Crea o edita un cargo en el organigrama de la empresa (ORG_Cargos).
 */
function companyAdminSaveCargo(user, payload) {
  if (!payload || !payload.area_id || !payload.rol || !payload.nombre) {
    throw new Error('Área, rol y nombre del cargo son obligatorios.');
  }
  var allowedCargoRoles = [ROLES.GERENCIA, ROLES.COORDINADOR, ROLES.LIDER, ROLES.COLABORADOR];
  if (allowedCargoRoles.indexOf(payload.rol) === -1) {
    throw new Error('Rol de cargo no permitido: ' + payload.rol);
  }
  var nombre = clipText_(payload.nombre, 120);
  if (!nombre) throw new Error('El nombre del cargo no puede estar vacío.');

  return withScriptLock(function() {
    ensureOrgCargosSchema_();
    assertAreaInEmpresa_(user.empresa_id, payload.area_id, 'Área del cargo');
    var parentId = validateCargoParent_(user.empresa_id, payload.id || '', payload.rol, payload.cargo_padre_id || '');
    var activo = payload.activo !== false && String(payload.activo).toUpperCase() !== 'FALSE';

    if (payload.id) {
      var updated = repoUpdateById(SHEETS.CARGOS, payload.id, {
        area_id: payload.area_id,
        rol: payload.rol,
        nombre: nombre,
        cargo_padre_id: parentId,
        activo: activo
      }, user.empresa_id);

      var linkedUsers = repoGetByEmpresa(SHEETS.USUARIOS, user.empresa_id).filter(function(u) {
        return u.cargo_id === payload.id;
      });
      linkedUsers.forEach(function(u) {
        if (u.area_id !== payload.area_id || u.rol !== payload.rol) {
          repoUpdateById(SHEETS.USUARIOS, u.id, { area_id: payload.area_id, rol: payload.rol }, user.empresa_id);
          revokeUserSessions(u.id);
        }
      });
      return updated;
    }

    return repoInsert(SHEETS.CARGOS, {
      id: generateId('CRG'),
      empresa_id: user.empresa_id,
      area_id: payload.area_id,
      rol: payload.rol,
      nombre: nombre,
      cargo_padre_id: parentId,
      activo: true
    });
  });
}

/**
 * Crea o edita un usuario perteneciente a la empresa del ADMIN_EMPRESA.
 */
function companyAdminSaveUsuario(user, payload) {
  if (!payload || !payload.nombre || !payload.usuario || !payload.rol) {
    throw new Error('Nombre, usuario y rol son obligatorios.');
  }
  if (COMPANY_ADMIN_ROLES.indexOf(payload.rol) === -1) {
    throw new Error('Rol no permitido: ' + payload.rol);
  }
  if (payload.password && String(payload.password).length < 8) {
    throw new Error('La contraseña debe tener al menos 8 caracteres.');
  }

  var nombre = clipText_(payload.nombre, 120);
  var normUser = clipText_(payload.usuario, 80).toLowerCase();
  if (!nombre || !normUser) {
    throw new Error('Nombre y usuario válidos son obligatorios.');
  }

  var activo = payload.activo !== false && String(payload.activo).toUpperCase() !== 'FALSE';
  if (payload.id && payload.id === user.id) {
    if (!activo || payload.rol !== ROLES.ADMIN_EMPRESA) {
      throw new Error('No puedes desactivar tu propia cuenta ni quitarte el rol ADMIN_EMPRESA.');
    }
  }

  return withScriptLock(function() {
    ensureOrgCargosSchema_();
    var finalAreaId = payload.area_id || '';
    var finalRol = payload.rol;
    var finalCargoId = payload.cargo_id || '';

    if (finalRol === ROLES.ADMIN_EMPRESA) {
      finalCargoId = '';
      finalAreaId = '';
    } else if (finalCargoId) {
      var cargoObj = repoGetByEmpresa(SHEETS.CARGOS, user.empresa_id).filter(function(c) { return c.id === finalCargoId; })[0];
      if (!cargoObj) throw new Error('El cargo seleccionado no pertenece a tu empresa.');
      finalAreaId = cargoObj.area_id;
      finalRol = cargoObj.rol;
    }

    var rolesRequiringArea = ['COORDINADOR', 'LIDER', 'COLABORADOR'];
    if (rolesRequiringArea.indexOf(finalRol) !== -1 && !finalAreaId) {
      throw new Error('Los roles Coordinador, Líder y Colaborador deben tener un área o cargo asignado.');
    }
    if (finalAreaId) {
      assertAreaInEmpresa_(user.empresa_id, finalAreaId, 'Área del usuario');
    }

    var allUsers = repoGetAll(SHEETS.USUARIOS);
    for (var i = 0; i < allUsers.length; i++) {
      if (String(allUsers[i].usuario).trim().toLowerCase() === normUser && allUsers[i].id !== payload.id) {
        throw new Error('El nombre de usuario "' + normUser + '" ya está en uso.');
      }
    }

    if (payload.id) {
      var target = allUsers.filter(function(u) { return u.id === payload.id; })[0];
      if (!target || target.empresa_id !== user.empresa_id || target.rol === ROLES.ADMIN) {
        throw new Error('Acceso denegado para modificar este usuario.');
      }
      var patch = {
        area_id: finalAreaId,
        cargo_id: finalCargoId,
        nombre: nombre,
        usuario: normUser,
        rol: finalRol,
        activo: activo
      };
      if (payload.password) {
        patch.password_hash = hashPassword(String(payload.password));
        // Una clave asignada por el administrador a otra persona es temporal.
        if (payload.id !== user.id) {
          patch.debe_cambiar_password = true;
        }
      }
      var updated = repoUpdateById(SHEETS.USUARIOS, payload.id, patch, user.empresa_id);
      if (payload.id !== user.id) {
        revokeUserSessions(payload.id);
      }
      delete updated.password_hash;
      return updated;
    }

    if (!payload.password) {
      throw new Error('Debes asignar una contraseña inicial de al menos 8 caracteres.');
    }
    var record = {
      id: generateId('USR'),
      empresa_id: user.empresa_id,
      area_id: finalAreaId,
      cargo_id: finalCargoId,
      nombre: nombre,
      usuario: normUser,
      password_hash: hashPassword(String(payload.password)),
      rol: finalRol,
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
 * Crea o edita un ítem de catálogo propio de la empresa (nunca modifica GLOBAL).
 */
function companyAdminSaveCatalogo(user, payload) {
  if (!payload || !payload.grupo || !payload.valor) {
    throw new Error('Grupo y valor del catálogo son obligatorios.');
  }
  if (ALLOWED_CATALOG_GROUPS.indexOf(payload.grupo) === -1) {
    throw new Error('Grupo de catálogo no válido.');
  }
  var valor = clipText_(payload.valor, 140);
  if (!valor) throw new Error('El valor del catálogo no puede estar vacío.');

  return withScriptLock(function() {
    var activo = payload.activo !== false && String(payload.activo).toUpperCase() !== 'FALSE';
    if (payload.id) {
      return repoUpdateById(SHEETS.CATALOGOS, payload.id, {
        grupo: payload.grupo,
        valor: valor,
        activo: activo
      }, user.empresa_id);
    }
    return repoInsert(SHEETS.CATALOGOS, {
      id: generateId('CFG'),
      empresa_id: user.empresa_id,
      modulo: 'SNC',
      grupo: payload.grupo,
      valor: valor,
      activo: true
    });
  });
}

/**
 * Crea o edita una plantilla de auditoría (5S o ISO_9001) de la empresa.
 */
function companyAdminSavePlantilla(user, payload) {
  if (!payload || !payload.nombre) {
    throw new Error('El nombre de la plantilla es obligatorio.');
  }
  var tipo = payload.tipo === 'ISO_9001' ? 'ISO_9001' : '5S';
  var nombre = clipText_(payload.nombre, 140);
  var version = clipText_(payload.version || '1.0', 20);

  return withScriptLock(function() {
    var activa = payload.activa !== false && String(payload.activa).toUpperCase() !== 'FALSE';
    if (payload.id) {
      return repoUpdateById(SHEETS.AUD_PLANTILLAS, payload.id, {
        nombre: nombre,
        tipo: tipo,
        version: version,
        activa: activa
      }, user.empresa_id);
    }
    return repoInsert(SHEETS.AUD_PLANTILLAS, {
      id: generateId('PLT'),
      empresa_id: user.empresa_id,
      nombre: nombre,
      tipo: tipo,
      version: version,
      activa: true
    });
  });
}

/**
 * Crea o edita un criterio dentro de una plantilla perteneciente a la empresa.
 */
function companyAdminSaveCriterio(user, payload) {
  if (!payload || !payload.plantilla_id || !payload.categoria || !payload.pregunta) {
    throw new Error('Plantilla, categoría y pregunta son obligatorias.');
  }
  var puntajeMax = Number(payload.puntaje_max);
  var orden = parseInt(payload.orden || '1', 10);
  if (!isFinite(puntajeMax) || puntajeMax <= 0 || puntajeMax > 100) {
    throw new Error('El puntaje máximo debe estar entre 1 y 100.');
  }
  if (isNaN(orden) || orden < 1) orden = 1;

  var categoria = clipText_(payload.categoria, 60).toUpperCase();
  var pregunta = clipText_(payload.pregunta, 400);

  return withScriptLock(function() {
    var plantillas = repoGetByEmpresa(SHEETS.AUD_PLANTILLAS, user.empresa_id);
    var ownsPlantilla = plantillas.some(function(p) { return p.id === payload.plantilla_id; });
    if (!ownsPlantilla) {
      throw new Error('La plantilla seleccionada no pertenece a tu empresa.');
    }

    if (payload.id) {
      var existing = repoGetAll(SHEETS.AUD_CRITERIOS).filter(function(c) { return c.id === payload.id; })[0];
      if (!existing || existing.plantilla_id !== payload.plantilla_id) {
        throw new Error('Criterio no encontrado en la plantilla.');
      }
      return repoUpdateById(SHEETS.AUD_CRITERIOS, payload.id, {
        categoria: categoria,
        pregunta: pregunta,
        puntaje_max: puntajeMax,
        orden: orden
      });
    }

    return repoInsert(SHEETS.AUD_CRITERIOS, {
      id: generateId('CRI'),
      plantilla_id: payload.plantilla_id,
      categoria: categoria,
      pregunta: pregunta,
      puntaje_max: puntajeMax,
      orden: orden
    });
  });
}
