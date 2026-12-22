/**
 * Lógica de negocio del Módulo 1: Salidas No Conformes, Acciones Correctivas y Oportunidades de Mejora.
 * Implementa la máquina de estados, permisos estrictos por rol/área y validaciones de docs/DDS-004_Maquina_Estados_Permisos.md.
 */

var ALLOWED_TIPOS_HALLAZGO = ['SNC_REAL', 'SNC_POTENCIAL', 'OPORTUNIDAD_MEJORA'];
var ALLOWED_ORIGEN_MODULOS = ['MANUAL', 'AUDITORIA', 'METROLOGIA', 'RECEPCION_MP', 'PQRS', 'INSPECCION'];
var ALLOWED_RESULTADOS_CIERRE = ['IMPLEMENTADA_EFICAZ', 'IMPLEMENTADA_NO_EFICAZ', 'NO_IMPLEMENTADA'];

/**
 * Recorta y valida longitud máxima de cadenas de texto.
 */
function clipText_(val, maxLen) {
  var s = String(val || '').trim();
  if (maxLen && s.length > maxLen) {
    throw new Error('El texto supera el máximo permitido de ' + maxLen + ' caracteres.');
  }
  return s;
}

/**
 * Valida que un área pertenezca a la empresa indicada.
 */
function assertAreaInEmpresa_(empresaId, areaId, label) {
  if (!areaId) return null;
  var areas = repoGetByEmpresa(SHEETS.AREAS, empresaId);
  var found = areas.filter(function(a) { return a.id === areaId; })[0];
  if (!found) throw new Error((label || 'Área') + ' inválida para tu empresa.');
  return found;
}

/**
 * Valida que un usuario pertenezca a la empresa indicada.
 */
function assertUserInEmpresa_(empresaId, userId, label) {
  if (!userId) return null;
  var users = repoGetByEmpresa(SHEETS.USUARIOS, empresaId);
  var found = users.filter(function(u) { return u.id === userId; })[0];
  if (!found) throw new Error((label || 'Usuario') + ' inválido para tu empresa.');
  return found;
}

/**
 * Valida que un usuario operativo pertenezca a la empresa indicada y esté activo.
 * Excluye roles administrativos no operativos (ADMIN y ADMIN_EMPRESA).
 */
function assertOperationalUserInEmpresa_(empresaId, userId, label) {
  if (!userId) return null;
  var found = assertUserInEmpresa_(empresaId, userId, label);
  if (found.activo === false || String(found.activo).toUpperCase() === 'FALSE') {
    throw new Error((label || 'Usuario') + ' se encuentra inactivo.');
  }
  if (found.rol === ROLES.ADMIN || found.rol === ROLES.ADMIN_EMPRESA) {
    throw new Error((label || 'Usuario') + ' tiene un rol administrativo y no recibe asignaciones operativas.');
  }
  return found;
}
/**
 * Retorna el arreglo de IDs de área visibles a partir de un área raíz (incluyendo descendientes vía area_padre_id).
 * @param {string} empresaId
 * @param {string} rootAreaId
 * @return {Array<string>}
 */
function getDescendantAreaIds_(empresaId, rootAreaId) {
  if (!rootAreaId) return [];
  var areas = repoGetByEmpresa(SHEETS.AREAS, empresaId);
  var childrenByParent = {};
  areas.forEach(function(a) {
    var p = a.area_padre_id || '';
    if (!childrenByParent[p]) childrenByParent[p] = [];
    childrenByParent[p].push(a.id);
  });
  var result = [];
  var visited = {};
  var queue = [rootAreaId];
  while (queue.length > 0) {
    var curr = queue.shift();
    if (!curr || visited[curr]) continue;
    visited[curr] = true;
    result.push(curr);
    var kids = childrenByParent[curr] || [];
    for (var i = 0; i < kids.length; i++) {
      queue.push(kids[i]);
    }
  }
  return result;
}

/**
 * Calcula el alcance jerárquico completo del usuario a partir de ORG_Cargos (cargo_padre_id)
 * y, como respaldo, la jerarquía de ARE_Areas (area_padre_id).
 * @param {Object} user
 * @return {{isTopHead: boolean, allowedAreaMap: Object, allowedUserMap: Object, allowedCargoMap: Object}}
 */
function getUserHierarchyScope_(user) {
  ensureOrgCargosSchema_();
  var empId = user.empresa_id;
  var cargos = repoGetByEmpresa(SHEETS.CARGOS, empId).filter(function(c) {
    return c.activo !== false && String(c.activo).toUpperCase() !== 'FALSE';
  });
  var areas = repoGetByEmpresa(SHEETS.AREAS, empId);
  var users = repoGetByEmpresa(SHEETS.USUARIOS, empId);

  var allowedAreaMap = {};
  var allowedUserMap = {};
  var allowedCargoMap = {};
  allowedUserMap[user.id] = true;

  var cargoById = {};
  var childCargosByParent = {};
  cargos.forEach(function(c) {
    cargoById[c.id] = c;
    var p = c.cargo_padre_id || '';
    if (!childCargosByParent[p]) childCargosByParent[p] = [];
    childCargosByParent[p].push(c);
  });

  var userCargo = user.cargo_id ? cargoById[user.cargo_id] : null;
  var isTopHead = user.rol === ROLES.GERENCIA && (
    (userCargo && !userCargo.cargo_padre_id) ||
    (!userCargo && !user.area_id)
  );

  if (isTopHead) {
    areas.forEach(function(a) { allowedAreaMap[a.id] = true; });
    cargos.forEach(function(c) { allowedCargoMap[c.id] = true; });
    users.forEach(function(u) { allowedUserMap[u.id] = true; });
    return {
      isTopHead: true,
      allowedAreaMap: allowedAreaMap,
      allowedUserMap: allowedUserMap,
      allowedCargoMap: allowedCargoMap
    };
  }

  // 1. Recorrer sub-árbol de cargos debajo del cargo del usuario
  if (userCargo) {
    var cQueue = [userCargo.id];
    var cVisited = {};
    while (cQueue.length > 0) {
      var cid = cQueue.shift();
      if (!cid || cVisited[cid]) continue;
      cVisited[cid] = true;
      allowedCargoMap[cid] = true;
      var cObj = cargoById[cid];
      if (cObj && cObj.area_id) {
        allowedAreaMap[cObj.area_id] = true;
      }
      var cKids = childCargosByParent[cid] || [];
      for (var i = 0; i < cKids.length; i++) {
        cQueue.push(cKids[i].id);
      }
    }
    users.forEach(function(u) {
      if (u.cargo_id && allowedCargoMap[u.cargo_id]) {
        allowedUserMap[u.id] = true;
      }
    });
  }

  // 2. Incorporar área propia y sub-áreas por area_padre_id (si aplica para Gerencia/Coordinador)
  var seedAreas = Object.keys(allowedAreaMap);
  if (user.area_id && !allowedAreaMap[user.area_id]) {
    seedAreas.push(user.area_id);
  }
  if (user.rol === ROLES.GERENCIA || user.rol === ROLES.COORDINADOR) {
    seedAreas.forEach(function(aId) {
      getDescendantAreaIds_(empId, aId).forEach(function(descId) {
        allowedAreaMap[descId] = true;
      });
    });
    if (!userCargo) {
      users.forEach(function(u) {
        if (u.area_id && allowedAreaMap[u.area_id]) {
          allowedUserMap[u.id] = true;
        }
      });
    }
  } else if (user.area_id) {
    allowedAreaMap[user.area_id] = true;
  }

  return {
    isTopHead: false,
    allowedAreaMap: allowedAreaMap,
    allowedUserMap: allowedUserMap,
    allowedCargoMap: allowedCargoMap
  };
}

/**
 * Retorna un mapa { areaId: true } con las áreas que el usuario puede supervisar según el organigrama,
 * o null si es cabeza global de la empresa.
 * @param {Object} user
 * @return {Object|null}
 */
function getUserAllowedAreaMap_(user) {
  var scope = getUserHierarchyScope_(user);
  return scope.isTopHead ? null : scope.allowedAreaMap;
}

/**
 * Determina si un usuario puede ver un hallazgo según su rol y el organigrama de cargos/áreas.
 * @param {Object} user
 * @param {Object} h
 * @param {Object=} optScope
 * @return {boolean}
 */
function canUserViewHallazgo_(user, h, optScope) {
  var scope = optScope || getUserHierarchyScope_(user);
  if (scope.isTopHead) return true;

  if (user.rol === ROLES.GERENCIA || user.rol === ROLES.COORDINADOR) {
    if (h.responsable_actual_id && scope.allowedUserMap[h.responsable_actual_id]) return true;
    return Boolean(scope.allowedAreaMap[h.area_asignada_id]) ||
      (!h.area_asignada_id && Boolean(scope.allowedAreaMap[h.area_identifica_id]));
  }
  if (user.rol === ROLES.LIDER) {
    return h.responsable_actual_id === user.id ||
      h.solicitante_id === user.id ||
      (Boolean(h.responsable_actual_id) && Boolean(scope.allowedUserMap[h.responsable_actual_id]));
  }
  if (h.responsable_actual_id === user.id || h.solicitante_id === user.id) return true;
  if (scope.activityHallazgoMap && scope.activityHallazgoMap[h.id]) return true;
  if (!optScope && user.rol === ROLES.COLABORADOR) {
    return hasAssignedActivityInHallazgo_(user.id, h.id);
  }
  return false;
}

/**
 * Verifica si un usuario tiene alguna actividad asignada dentro de un hallazgo específico.
 */
function hasAssignedActivityInHallazgo_(userId, hallazgoId) {
  var planes = repoGetAll(SHEETS.SNC_PLANES).filter(function(p) { return p.hallazgo_id === hallazgoId; });
  if (planes.length === 0) return false;
  var pIds = {};
  planes.forEach(function(p) { pIds[p.id] = true; });
  return repoGetAll(SHEETS.SNC_ACTIVIDADES).some(function(a) {
    return a.responsable_id === userId && Boolean(pIds[a.plan_id]);
  });
}

/**
 * Verifica si un coordinador tiene autoridad sobre el área o responsable del hallazgo.
 */
function isCoordOfHallazgo_(user, h, optScope) {
  if (user.rol !== ROLES.COORDINADOR) return false;
  var scope = optScope || getUserHierarchyScope_(user);
  if (h.responsable_actual_id && scope.allowedUserMap[h.responsable_actual_id]) return true;
  return Boolean(scope.allowedAreaMap[h.area_asignada_id]) ||
    (!h.area_asignada_id && Boolean(scope.allowedAreaMap[h.area_identifica_id]));
}

/**
 * Verifica si el usuario puede ejecutar trabajo operativo (Desarrollo/Análisis) sobre el hallazgo.
 */
function canOperateHallazgo_(user, h) {
  if (user.rol === ROLES.GERENCIA) return canUserViewHallazgo_(user, h);
  if (user.rol === ROLES.COORDINADOR) return isCoordOfHallazgo_(user, h);
  return Boolean(h.responsable_actual_id) && h.responsable_actual_id === user.id;
}

/**
 * Obtiene el resumen de tarjetas por rol y la lista de hallazgos visibles para el usuario.
 * @param {Object} user
 * @return {Object}
 */
function sncGetDashboardData(user) {
  var scope = getUserHierarchyScope_(user);
  var all = repoGetByEmpresa(SHEETS.SNC_HALLAZGOS, user.empresa_id);
  var misActividades = [];
  if (user.rol === ROLES.COLABORADOR) {
    var hallazgoById = {};
    all.forEach(function(h) { hallazgoById[h.id] = h; });
    var planToHallazgo = {};
    repoGetAll(SHEETS.SNC_PLANES).forEach(function(p) {
      if (hallazgoById[p.hallazgo_id]) planToHallazgo[p.id] = p.hallazgo_id;
    });
    var actMap = {};
    repoGetAll(SHEETS.SNC_ACTIVIDADES).forEach(function(a) {
      var hId = planToHallazgo[a.plan_id];
      if (hId && a.responsable_id === user.id) {
        actMap[hId] = true;
        var hObj = hallazgoById[hId];
        if (hObj && hObj.estado_actual !== ESTADOS.ANULADA) {
          misActividades.push({
            id: a.id,
            hallazgo_id: hId,
            consecutivo: hObj.consecutivo,
            descripcion: a.descripcion,
            fecha_limite: a.fecha_limite || '',
            estado: a.estado || 'PENDIENTE'
          });
        }
      }
    });
    scope.activityHallazgoMap = actMap;
  }

  var visible = all.filter(function(h) { return canUserViewHallazgo_(user, h, scope); });

  visible.sort(function(a, b) {
    return String(b.consecutivo || '').localeCompare(String(a.consecutivo || ''));
  });

  var counts = {
    porAsignar: 0,
    porAceptar: 0,
    activas: 0,
    enEjecucion: 0,
    porRevisar: 0,
    pausadas: 0,
    misSolicitadas: 0,
    cerradas: 0
  };

  var allAsig = repoGetAll(SHEETS.SNC_ASIGNACIONES);
  var trasladosMap = {};
  allAsig.forEach(function(a) {
    var aceptada = a.aceptada === true || String(a.aceptada).toUpperCase() === 'TRUE';
    if (a.tipo === 'SOLICITUD_TRASLADO' && !aceptada) {
      trasladosMap[a.hallazgo_id] = a;
    }
  });

  var trasladosPendientes = [];
  visible.forEach(function(h) {
    if (h.solicitante_id === user.id) counts.misSolicitadas++;
    if (h.estado_actual === ESTADOS.CERRADA) { counts.cerradas++; return; }
    if (h.estado_actual === ESTADOS.ANULADA) return;
    if (trasladosMap[h.id]) {
      trasladosPendientes.push({
        hallazgo_id: h.id,
        consecutivo: h.consecutivo,
        resumen_solicitud: h.resumen_solicitud,
        area_origen_id: h.area_asignada_id,
        area_destino_id: trasladosMap[h.id].a_area_id,
        motivo: trasladosMap[h.id].motivo,
        de_usuario_id: trasladosMap[h.id].de_usuario_id
      });
    }
    if (h.estado_actual === ESTADOS.PAUSADA) counts.pausadas++;
    if (h.fase_actual === FASES.SOLICITUD && h.estado_actual === ESTADOS.PENDIENTE) counts.porAsignar++;
    if (h.fase_actual === FASES.ASIGNACION && h.estado_actual === ESTADOS.PENDIENTE) counts.porAceptar++;
    if (h.fase_actual === FASES.REVISION && h.estado_actual === ESTADOS.ACTIVA) counts.porRevisar++;
    if (h.estado_actual === ESTADOS.ACTIVA) {
      counts.activas++;
      if (h.fase_actual === FASES.DESARROLLO || h.fase_actual === FASES.ANALISIS) {
        counts.enEjecucion++;
      }
    }
  });

  return {
    counts: counts,
    hallazgos: visible,
    trasladosPendientes: trasladosPendientes,
    misActividades: misActividades
  };
}

/**
 * Retorna el expediente completo de un hallazgo (relaciones 1:N, evidencias e historial).
 * @param {Object} user
 * @param {string} hallazgoId
 * @return {Object}
 */
function sncGetDetail(user, hallazgoId) {
  var all = repoGetByEmpresa(SHEETS.SNC_HALLAZGOS, user.empresa_id);
  var hallazgo = null;
  for (var i = 0; i < all.length; i++) {
    if (all[i].id === hallazgoId) { hallazgo = all[i]; break; }
  }
  if (!hallazgo) throw new Error('Expediente no encontrado.');
  if (!canUserViewHallazgo_(user, hallazgo)) throw new Error('No tienes acceso a este expediente.');

  var correcciones = repoGetAll(SHEETS.SNC_CORRECCIONES).filter(function(r) { return r.hallazgo_id === hallazgoId; });
  var asignaciones = repoGetAll(SHEETS.SNC_ASIGNACIONES).filter(function(r) { return r.hallazgo_id === hallazgoId; });
  var analisis = repoGetAll(SHEETS.SNC_ANALISIS).filter(function(r) { return r.hallazgo_id === hallazgoId; });
  var planes = repoGetAll(SHEETS.SNC_PLANES).filter(function(r) { return r.hallazgo_id === hallazgoId; });
  var planIds = planes.map(function(p) { return p.id; });
  var actividades = repoGetAll(SHEETS.SNC_ACTIVIDADES).filter(function(a) { return planIds.indexOf(a.plan_id) !== -1; });
  var costos = repoGetAll(SHEETS.SNC_COSTOS).filter(function(r) { return r.hallazgo_id === hallazgoId; });
  var evidencias = repoGetByEmpresa(SHEETS.EVIDENCIAS, user.empresa_id).filter(function(e) {
    return e.modulo === 'SNC' && e.entidad_id === hallazgoId;
  });
  var historial = repoGetByEmpresa(SHEETS.HISTORIAL, user.empresa_id).filter(function(h) {
    return h.modulo === 'SNC' && h.entidad_id === hallazgoId;
  });

  return {
    hallazgo: hallazgo,
    correcciones: correcciones,
    asignaciones: asignaciones,
    analisis: analisis,
    planes: planes,
    actividades: actividades,
    costos: costos,
    evidencias: evidencias,
    historial: historial
  };
}

/**
 * Genera el siguiente consecutivo anual (SNC-2026-001 o OM-2026-001).
 * Debe ejecutarse dentro de withScriptLock.
 */
function nextHallazgoConsecutivo_(empresaId, tipoHallazgo) {
  var prefix = tipoHallazgo === 'OPORTUNIDAD_MEJORA' ? 'OM' : 'SNC';
  var year = new Date().getFullYear();
  var tag = prefix + '-' + year + '-';
  var existing = repoGetByEmpresa(SHEETS.SNC_HALLAZGOS, empresaId);
  var maxNum = 0;
  existing.forEach(function(h) {
    var c = String(h.consecutivo || '');
    if (c.indexOf(tag) === 0) {
      var n = parseInt(c.replace(tag, ''), 10);
      if (!isNaN(n) && n > maxNum) maxNum = n;
    }
  });
  var next = String(maxNum + 1);
  while (next.length < 3) next = '0' + next;
  return tag + next;
}

/**
 * Creación interna de hallazgo (debe ejecutarse bajo ScriptLock activo).
 */
function sncCreateLocked_(user, payload) {
  if (!payload || !payload.tipo_hallazgo || !payload.area_identifica_id || !payload.resumen_solicitud) {
    throw new Error('Debes indicar tipo de hallazgo, área donde se identifica y un resumen breve.');
  }
  if (ALLOWED_TIPOS_HALLAZGO.indexOf(payload.tipo_hallazgo) === -1) {
    throw new Error('Tipo de hallazgo no válido.');
  }
  var origenModulo = payload.origen_modulo || 'MANUAL';
  if (ALLOWED_ORIGEN_MODULOS.indexOf(origenModulo) === -1) {
    throw new Error('Módulo de origen no válido.');
  }

  assertAreaInEmpresa_(user.empresa_id, payload.area_identifica_id, 'Área que identifica');
  if (payload.area_asignada_id) {
    assertAreaInEmpresa_(user.empresa_id, payload.area_asignada_id, 'Área asignada');
  }
  if (payload.responsable_actual_id) {
    assertOperationalUserInEmpresa_(user.empresa_id, payload.responsable_actual_id, 'Responsable asignado');
  }

  var resumen = clipText_(payload.resumen_solicitud, 200);
  if (!resumen) throw new Error('El resumen de solicitud no puede estar vacío.');

  var now = new Date().toISOString();
  var consecutivo = nextHallazgoConsecutivo_(user.empresa_id, payload.tipo_hallazgo);
  var hasAsignacion = Boolean(payload.area_asignada_id);
  var faseInicial = hasAsignacion ? FASES.ASIGNACION : FASES.SOLICITUD;

  var record = {
    id: generateId('SNC'),
    empresa_id: user.empresa_id,
    consecutivo: consecutivo,
    tipo_hallazgo: payload.tipo_hallazgo,
    origen_modulo: origenModulo,
    origen_referencia_id: clipText_(payload.origen_referencia_id || '', 80),
    fase_actual: faseInicial,
    estado_actual: ESTADOS.PENDIENTE,
    solicitante_id: user.id,
    area_identifica_id: payload.area_identifica_id,
    proceso_identifica_id: payload.proceso_identifica_id || '',
    area_asignada_id: payload.area_asignada_id || '',
    responsable_actual_id: payload.responsable_actual_id || '',
    involucrado_area_id: '',
    involucrado_usuario_id: '',
    resumen_solicitud: resumen,
    descripcion_detalle: clipText_(payload.descripcion_detalle || '', 4000),
    origen_snc: clipText_(payload.origen_snc || '', 120),
    fuente_deteccion: clipText_(payload.fuente_deteccion || '', 120),
    datos_tecnicos_json: '',
    beneficios_oportunidad: '',
    resultado_cierre: '',
    fecha_deteccion: payload.fecha_deteccion || now.substring(0, 10),
    fecha_cierre: '',
    tiempo_pausado_min: 0
  };

  repoInsert(SHEETS.SNC_HALLAZGOS, record);
  repoLogHistorial({
    empresa_id: user.empresa_id,
    modulo: 'SNC',
    entidad_id: record.id,
    evento: 'CREACION',
    fase_anterior: '',
    fase_nueva: faseInicial,
    estado_anterior: '',
    estado_nuevo: ESTADOS.PENDIENTE,
    usuario_id: user.id,
    motivo: record.resumen_solicitud
  });

  if (hasAsignacion) {
    repoInsert(SHEETS.SNC_ASIGNACIONES, {
      id: generateId('ASG'),
      hallazgo_id: record.id,
      de_usuario_id: user.id,
      a_area_id: payload.area_asignada_id,
      a_usuario_id: payload.responsable_actual_id || '',
      fase: FASES.ASIGNACION,
      tipo: 'INICIAL',
      motivo: 'Asignación en solicitud',
      aceptada: false,
      fecha_asignacion: now,
      fecha_aceptacion: ''
    });
  }

  return record;
}

/**
 * Crea una nueva solicitud de NC u Oportunidad de Mejora.
 */
function sncCreate(user, payload) {
  return withScriptLock(function() {
    return sncCreateLocked_(user, payload);
  });
}

/**
 * Ejecuta acciones y transiciones de la máquina de estados (DDS-004) con RBAC estricto.
 * @param {Object} user
 * @param {Object} payload { hallazgo_id, action, ... }
 * @return {Object} hallazgo actualizado
 */
function sncExecuteAction(user, payload) {
  if (!payload || !payload.hallazgo_id || !payload.action) {
    throw new Error('Solicitud de acción incompleta.');
  }

  return withScriptLock(function() {
    var all = repoGetByEmpresa(SHEETS.SNC_HALLAZGOS, user.empresa_id);
    var h = null;
    for (var i = 0; i < all.length; i++) {
      if (all[i].id === payload.hallazgo_id) { h = all[i]; break; }
    }
    if (!h) throw new Error('Hallazgo no encontrado.');
    if (!canUserViewHallazgo_(user, h)) {
      throw new Error('No tienes acceso a este expediente.');
    }
    if (h.estado_actual === ESTADOS.CERRADA || h.estado_actual === ESTADOS.ANULADA) {
      throw new Error('Este expediente ya está cerrado o anulado y no admite modificaciones.');
    }

    var now = new Date().toISOString();
    var action = payload.action;
    var patch = {};
    var evento = action;
    var motivo = clipText_(payload.motivo || '', 1000);

    if (action === 'ASIGNAR') {
      if (h.fase_actual !== FASES.SOLICITUD) {
        throw new Error('Solo se puede realizar asignación inicial desde la fase de Solicitud.');
      }
      if (user.rol !== ROLES.GERENCIA && !isCoordOfHallazgo_(user, h) && h.solicitante_id !== user.id) {
        throw new Error('No tienes permisos para asignar esta solicitud.');
      }
      if (!payload.area_asignada_id) throw new Error('Selecciona el área destino.');
      assertAreaInEmpresa_(user.empresa_id, payload.area_asignada_id, 'Área destino');
      if (payload.responsable_actual_id) assertOperationalUserInEmpresa_(user.empresa_id, payload.responsable_actual_id, 'Responsable');

      patch.area_asignada_id = payload.area_asignada_id;
      patch.responsable_actual_id = payload.responsable_actual_id || '';
      patch.fase_actual = FASES.ASIGNACION;
      patch.estado_actual = ESTADOS.PENDIENTE;

      repoInsert(SHEETS.SNC_ASIGNACIONES, {
        id: generateId('ASG'),
        hallazgo_id: h.id,
        de_usuario_id: user.id,
        a_area_id: payload.area_asignada_id,
        a_usuario_id: payload.responsable_actual_id || '',
        fase: FASES.ASIGNACION,
        tipo: 'INICIAL',
        motivo: motivo,
        aceptada: false,
        fecha_asignacion: now,
        fecha_aceptacion: ''
      });
    } else if (action === 'REASIGNAR') {
      if (user.rol !== ROLES.GERENCIA && !isCoordOfHallazgo_(user, h)) {
        throw new Error('Solo Gerencia o el Coordinador del área pueden reasignar.');
      }
      if (!payload.area_asignada_id) throw new Error('Selecciona el área destino.');
      if (!motivo) throw new Error('Indica el motivo de la reasignación para trazabilidad.');
      assertAreaInEmpresa_(user.empresa_id, payload.area_asignada_id, 'Área destino');
      if (payload.responsable_actual_id) assertOperationalUserInEmpresa_(user.empresa_id, payload.responsable_actual_id, 'Responsable');

      var pedirAceptacion = h.fase_actual === FASES.SOLICITUD || payload.volver_asignacion === true || String(payload.volver_asignacion) === 'true';
      patch.area_asignada_id = payload.area_asignada_id;
      patch.responsable_actual_id = payload.responsable_actual_id || '';
      if (pedirAceptacion) {
        patch.fase_actual = FASES.ASIGNACION;
        patch.estado_actual = ESTADOS.PENDIENTE;
      }
      evento = 'REASIGNACION';

      repoInsert(SHEETS.SNC_ASIGNACIONES, {
        id: generateId('ASG'),
        hallazgo_id: h.id,
        de_usuario_id: user.id,
        a_area_id: payload.area_asignada_id,
        a_usuario_id: payload.responsable_actual_id || '',
        fase: pedirAceptacion ? FASES.ASIGNACION : h.fase_actual,
        tipo: 'REASIGNACION',
        motivo: motivo,
        aceptada: !pedirAceptacion,
        fecha_asignacion: now,
        fecha_aceptacion: !pedirAceptacion ? now : ''
      });
    } else if (action === 'ACEPTAR') {
      if (h.fase_actual !== FASES.ASIGNACION) throw new Error('Solo se aceptan hallazgos en fase de Asignación.');
      var coordAreaMap = user.rol === ROLES.COORDINADOR ? getUserAllowedAreaMap_(user) : null;
      var canAccept = user.rol === ROLES.GERENCIA ||
        (user.rol === ROLES.COORDINADOR && coordAreaMap && Boolean(coordAreaMap[h.area_asignada_id])) ||
        (h.responsable_actual_id && h.responsable_actual_id === user.id) ||
        (!h.responsable_actual_id && user.area_id === h.area_asignada_id);
      if (!canAccept) throw new Error('No estás autorizado para aceptar esta asignación.');

      var respId = (user.rol === ROLES.GERENCIA || user.rol === ROLES.COORDINADOR) && payload.responsable_actual_id
        ? payload.responsable_actual_id
        : user.id;
      assertOperationalUserInEmpresa_(user.empresa_id, respId, 'Responsable');

      patch.fase_actual = FASES.DESARROLLO;
      patch.estado_actual = ESTADOS.ACTIVA;
      patch.responsable_actual_id = respId;
      evento = 'ACEPTACION';

      var allAsig = repoGetAll(SHEETS.SNC_ASIGNACIONES).filter(function(a) {
        return a.hallazgo_id === h.id && (a.aceptada === false || String(a.aceptada).toUpperCase() === 'FALSE');
      });
      if (allAsig.length > 0) {
        var lastAsig = allAsig[allAsig.length - 1];
        repoUpdateById(SHEETS.SNC_ASIGNACIONES, lastAsig.id, {
          a_usuario_id: respId,
          aceptada: true,
          fecha_aceptacion: now
        }, null, true);
      }
    } else if (action === 'SOLICITAR_TRASLADO') {
      if ([FASES.ASIGNACION, FASES.DESARROLLO, FASES.ANALISIS].indexOf(h.fase_actual) === -1) {
        throw new Error('Solo se puede solicitar traslado en fases de Asignación, Desarrollo o Análisis.');
      }
      if (!canOperateHallazgo_(user, h) && !isCoordOfHallazgo_(user, h)) {
        throw new Error('No tienes permisos para solicitar traslado de este expediente.');
      }
      if (!payload.area_destino_id) throw new Error('Selecciona el área destino para el traslado.');
      if (!motivo) throw new Error('Indica el motivo del traslado.');
      assertAreaInEmpresa_(user.empresa_id, payload.area_destino_id, 'Área destino');
      if (payload.responsable_destino_id) {
        assertOperationalUserInEmpresa_(user.empresa_id, payload.responsable_destino_id, 'Responsable sugerido');
      }

      repoInsert(SHEETS.SNC_ASIGNACIONES, {
        id: generateId('ASG'),
        hallazgo_id: h.id,
        de_usuario_id: user.id,
        a_area_id: payload.area_destino_id,
        a_usuario_id: payload.responsable_destino_id || '',
        fase: h.fase_actual,
        tipo: 'SOLICITUD_TRASLADO',
        motivo: motivo,
        aceptada: false,
        fecha_asignacion: now,
        fecha_aceptacion: ''
      });
      evento = 'SOLICITUD_TRASLADO';
    } else if (action === 'RESOLVER_TRASLADO') {
      if (user.rol !== ROLES.GERENCIA && !isCoordOfHallazgo_(user, h)) {
        throw new Error('Solo Gerencia o el Coordinador del área pueden resolver solicitudes de traslado.');
      }
      var pendingTransfers = repoGetAll(SHEETS.SNC_ASIGNACIONES).filter(function(a) {
        return a.hallazgo_id === h.id &&
          a.tipo === 'SOLICITUD_TRASLADO' &&
          (a.aceptada === false || String(a.aceptada).toUpperCase() === 'FALSE');
      });
      if (pendingTransfers.length === 0) {
        throw new Error('No hay solicitudes de traslado pendientes en este expediente.');
      }
      var reqTransfer = pendingTransfers[pendingTransfers.length - 1];
      var decision = String(payload.decision || '').toUpperCase();
      if (decision !== 'APROBAR' && decision !== 'RECHAZAR') {
        throw new Error('Decisión de traslado inválida.');
      }
      if (decision === 'RECHAZAR' && !motivo) {
        throw new Error('Indica el motivo de rechazo del traslado.');
      }

      if (decision === 'APROBAR') {
        var nextResp = payload.responsable_actual_id !== undefined ? payload.responsable_actual_id : (reqTransfer.a_usuario_id || '');
        if (nextResp) assertOperationalUserInEmpresa_(user.empresa_id, nextResp, 'Responsable destino');
        patch.area_asignada_id = reqTransfer.a_area_id;
        patch.responsable_actual_id = nextResp;
        patch.fase_actual = FASES.ASIGNACION;
        patch.estado_actual = ESTADOS.PENDIENTE;
        repoUpdateById(SHEETS.SNC_ASIGNACIONES, reqTransfer.id, {
          aceptada: true,
          fecha_aceptacion: now
        }, null, true);
        evento = 'TRASLADO_APROBADO';
        motivo = motivo || reqTransfer.motivo;
      } else {
        repoUpdateById(SHEETS.SNC_ASIGNACIONES, reqTransfer.id, {
          tipo: 'TRASLADO_RECHAZADO',
          aceptada: true,
          fecha_aceptacion: now
        }, null, true);
        evento = 'TRASLADO_RECHAZADO';
      }
    } else if (action === 'AGREGAR_CORRECCION') {
      if (h.fase_actual !== FASES.DESARROLLO || h.estado_actual !== ESTADOS.ACTIVA) {
        throw new Error('La corrección inmediata se registra cuando el expediente está activo en fase de Desarrollo.');
      }
      if (!canOperateHallazgo_(user, h)) {
        throw new Error('Solo el responsable asignado, el Coordinador del área o Gerencia pueden registrar correcciones inmediatas.');
      }
      if (!payload.descripcion || !String(payload.descripcion).trim()) {
        throw new Error('Describe la corrección inmediata ejecutada.');
      }
      var autId = payload.autorizado_por_id || user.id;
      var corRespId = payload.responsable_id || h.responsable_actual_id || user.id;
      assertOperationalUserInEmpresa_(user.empresa_id, autId, 'Autorizado por');
      assertOperationalUserInEmpresa_(user.empresa_id, corRespId, 'Responsable de corrección');

      var corTipo = clipText_(payload.tipo_correccion || 'REPROCESO', 40);
      var corDesc = clipText_(payload.descripcion, 1000);
      repoInsert(SHEETS.SNC_CORRECCIONES, {
        id: generateId('COR'),
        hallazgo_id: h.id,
        tipo_correccion: corTipo,
        descripcion: corDesc,
        autorizado_por_id: autId,
        responsable_id: corRespId,
        fecha_ejecucion: payload.fecha_ejecucion || now.substring(0, 10)
      });
      evento = 'CORRECCION_INMEDIATA';
      motivo = '[' + corTipo + '] ' + corDesc;
    } else if (action === 'GUARDAR_DESARROLLO' || action === 'AVANZAR_ANALISIS') {
      if (h.fase_actual !== FASES.DESARROLLO || h.estado_actual !== ESTADOS.ACTIVA) {
        throw new Error('El desarrollo solo puede editarse cuando el expediente está activo en fase de Desarrollo.');
      }
      if (!canOperateHallazgo_(user, h)) {
        throw new Error('Solo el responsable asignado, el Coordinador del área o Gerencia pueden editar Desarrollo.');
      }

      if (payload.involucrado_area_id) assertAreaInEmpresa_(user.empresa_id, payload.involucrado_area_id, 'Área involucrada');
      if (payload.involucrado_usuario_id) assertOperationalUserInEmpresa_(user.empresa_id, payload.involucrado_usuario_id, 'Usuario involucrado');

      patch.descripcion_detalle = payload.descripcion_detalle !== undefined ? clipText_(payload.descripcion_detalle, 4000) : h.descripcion_detalle;
      patch.origen_snc = payload.origen_snc !== undefined ? clipText_(payload.origen_snc, 120) : h.origen_snc;
      patch.fuente_deteccion = payload.fuente_deteccion !== undefined ? clipText_(payload.fuente_deteccion, 120) : h.fuente_deteccion;
      patch.fecha_deteccion = payload.fecha_deteccion !== undefined ? payload.fecha_deteccion : h.fecha_deteccion;
      patch.involucrado_area_id = payload.involucrado_area_id !== undefined ? payload.involucrado_area_id : h.involucrado_area_id;
      patch.involucrado_usuario_id = payload.involucrado_usuario_id !== undefined ? payload.involucrado_usuario_id : h.involucrado_usuario_id;
      if (payload.datos_tecnicos_json !== undefined) {
        var tecObj = typeof payload.datos_tecnicos_json === 'string'
          ? JSON.parse(payload.datos_tecnicos_json || '{}')
          : (payload.datos_tecnicos_json || {});
        patch.datos_tecnicos_json = JSON.stringify({
          calibre: clipText_(tecObj.calibre || '', 60),
          longitud: clipText_(tecObj.longitud || '', 60),
          peso: clipText_(tecObj.peso || '', 60),
          maquinaria: clipText_(tecObj.maquinaria || '', 120)
        });
      }

      if (payload.correccion && payload.correccion.descripcion) {
        repoInsert(SHEETS.SNC_CORRECCIONES, {
          id: generateId('COR'),
          hallazgo_id: h.id,
          tipo_correccion: clipText_(payload.correccion.tipo_correccion || 'OTRA', 40),
          descripcion: clipText_(payload.correccion.descripcion, 1000),
          autorizado_por_id: payload.correccion.autorizado_por_id || user.id,
          responsable_id: payload.correccion.responsable_id || user.id,
          fecha_ejecucion: payload.correccion.fecha_ejecucion || now.substring(0, 10)
        });
      }

      if (action === 'AVANZAR_ANALISIS') {
        if (!patch.descripcion_detalle || !patch.origen_snc || !patch.fuente_deteccion || !patch.involucrado_area_id) {
          throw new Error('Completa descripción detallada, origen, fuente de detección y área involucrada antes de pasar a Análisis.');
        }
        var areas = repoGetByEmpresa(SHEETS.AREAS, user.empresa_id);
        var areaObj = areas.filter(function(a) { return a.id === h.area_asignada_id; })[0];
        if (areaObj && (areaObj.requiere_datos_tecnicos === true || String(areaObj.requiere_datos_tecnicos).toUpperCase() === 'TRUE')) {
          var tec = {};
          try { tec = JSON.parse(patch.datos_tecnicos_json || '{}'); } catch (_) {}
          if (!tec.calibre && !tec.longitud && !tec.peso && !tec.maquinaria) {
            throw new Error('Producción requiere al menos un dato técnico (calibre, longitud, peso o maquinaria).');
          }
        }
        patch.fase_actual = FASES.ANALISIS;
        patch.estado_actual = ESTADOS.ACTIVA;
        evento = 'CAMBIO_FASE';
      }
    } else if (action === 'AGREGAR_ANALISIS' || action === 'AGREGAR_PLAN' || action === 'AGREGAR_COSTO' || action === 'AVANZAR_REVISION') {
      if (h.fase_actual !== FASES.ANALISIS || h.estado_actual !== ESTADOS.ACTIVA) {
        throw new Error('Esta acción solo está permitida cuando el expediente está activo en fase de Análisis.');
      }
      if (!canOperateHallazgo_(user, h)) {
        throw new Error('Solo el responsable asignado, el Coordinador del área o Gerencia pueden modificar el Análisis.');
      }

      if (action === 'AGREGAR_ANALISIS') {
        if (!payload.metodo || !payload.causa_raiz) throw new Error('Indica método y causa raíz.');
        repoInsert(SHEETS.SNC_ANALISIS, {
          id: generateId('ANA'),
          hallazgo_id: h.id,
          metodo: clipText_(payload.metodo, 100),
          responsable_id: user.id,
          causa_raiz: clipText_(payload.causa_raiz, 2000),
          detalle_json: clipText_(payload.detalle_json || '', 2000),
          fecha_analisis: now.substring(0, 10)
        });
      } else if (action === 'AGREGAR_PLAN') {
        if (!payload.actividad_descripcion) throw new Error('Describe la actividad del plan de acción.');
        var planResp = payload.responsable_id || user.id;
        assertOperationalUserInEmpresa_(user.empresa_id, planResp, 'Responsable de actividad');
        var planId = generateId('PLN');
        var prefix = h.tipo_hallazgo === 'OPORTUNIDAD_MEJORA' ? 'AM' : 'AC';
        repoInsert(SHEETS.SNC_PLANES, {
          id: planId,
          hallazgo_id: h.id,
          consecutivo: prefix + '-' + h.consecutivo,
          tipo: h.tipo_hallazgo === 'OPORTUNIDAD_MEJORA' ? 'MEJORA' : 'CORRECTIVA',
          responsable_id: planResp,
          estado: 'ACTIVO'
        });
        repoInsert(SHEETS.SNC_ACTIVIDADES, {
          id: generateId('ACT'),
          plan_id: planId,
          descripcion: clipText_(payload.actividad_descripcion, 1000),
          responsable_id: planResp,
          fecha_limite: payload.fecha_limite || '',
          fecha_real: '',
          estado: 'PENDIENTE',
          resultado_seguimiento: ''
        });
      } else if (action === 'AGREGAR_COSTO') {
        var valNum = Number(payload.valor);
        if (!payload.categoria || !isFinite(valNum) || valNum <= 0) {
          throw new Error('Indica una categoría válida y un valor numérico mayor a cero.');
        }
        repoInsert(SHEETS.SNC_COSTOS, {
          id: generateId('CST'),
          hallazgo_id: h.id,
          categoria: clipText_(payload.categoria, 100),
          descripcion: clipText_(payload.descripcion || '', 500),
          valor: valNum,
          fecha: now.substring(0, 10)
        });
      } else if (action === 'AVANZAR_REVISION') {
        if (h.tipo_hallazgo === 'OPORTUNIDAD_MEJORA') {
          if (!payload.beneficios_oportunidad && !h.beneficios_oportunidad) {
            throw new Error('Registra los beneficios de la oportunidad antes de enviar a Revisión.');
          }
          if (payload.beneficios_oportunidad) patch.beneficios_oportunidad = clipText_(payload.beneficios_oportunidad, 2000);
        } else {
          var existingAna = repoGetAll(SHEETS.SNC_ANALISIS).filter(function(a) { return a.hallazgo_id === h.id; });
          if (existingAna.length === 0) throw new Error('Registra al menos un análisis de causa raíz antes de enviar a Revisión.');
        }
        patch.fase_actual = FASES.REVISION;
        patch.estado_actual = ESTADOS.ACTIVA;
        evento = 'CAMBIO_FASE';
      }
    } else if (action === 'ACTUALIZAR_ACTIVIDAD') {
      if (h.estado_actual !== ESTADOS.ACTIVA || [FASES.ANALISIS, FASES.REVISION].indexOf(h.fase_actual) === -1) {
        throw new Error('Las actividades solo se actualizan cuando el expediente está activo en Análisis o Revisión.');
      }
      if (!payload.actividad_id) throw new Error('Identificador de actividad requerido.');
      var allowedActEstados = ['PENDIENTE', 'EN_CURSO', 'COMPLETADA'];
      var nuevoEstadoAct = String(payload.estado || '').toUpperCase();
      if (allowedActEstados.indexOf(nuevoEstadoAct) === -1) {
        throw new Error('Estado de actividad inválido.');
      }

      var planesHallazgo = repoGetAll(SHEETS.SNC_PLANES).filter(function(p) { return p.hallazgo_id === h.id; });
      var planMap = {};
      planesHallazgo.forEach(function(p) { planMap[p.id] = true; });
      var actObj = repoGetAll(SHEETS.SNC_ACTIVIDADES).filter(function(a) {
        return a.id === payload.actividad_id && Boolean(planMap[a.plan_id]);
      })[0];
      if (!actObj) throw new Error('Actividad no encontrada en este expediente.');

      var actScope = getUserHierarchyScope_(user);
      var canEditAct = canOperateHallazgo_(user, h) ||
        actObj.responsable_id === user.id ||
        (actObj.responsable_id && Boolean(actScope.allowedUserMap[actObj.responsable_id]));
      if (!canEditAct) {
        throw new Error('No tienes permisos para actualizar esta actividad.');
      }

      var segText = clipText_(payload.resultado_seguimiento || '', 1000);
      repoUpdateById(SHEETS.SNC_ACTIVIDADES, actObj.id, {
        estado: nuevoEstadoAct,
        resultado_seguimiento: segText,
        fecha_real: nuevoEstadoAct === 'COMPLETADA' ? now.substring(0, 10) : (actObj.fecha_real || '')
      }, null, true);

      evento = 'ACTUALIZACION_ACTIVIDAD';
      motivo = '[' + nuevoEstadoAct + '] ' + actObj.descripcion + (segText ? ' — ' + segText : '');
    } else if (action === 'PAUSAR') {
      if (user.rol !== ROLES.GERENCIA && !isCoordOfHallazgo_(user, h)) {
        throw new Error('Solo Gerencia o el Coordinador del área pueden pausar esta NC.');
      }
      if (h.estado_actual !== ESTADOS.ACTIVA || (h.fase_actual !== FASES.DESARROLLO && h.fase_actual !== FASES.ANALISIS)) {
        throw new Error('Solo se pueden pausar expedientes activos en Desarrollo o Análisis.');
      }
      if (!motivo) throw new Error('Debes indicar el motivo de la pausa.');
      patch.estado_actual = ESTADOS.PAUSADA;
      evento = 'PAUSA';
    } else if (action === 'REANUDAR') {
      if (user.rol !== ROLES.GERENCIA && !isCoordOfHallazgo_(user, h)) {
        throw new Error('Solo Gerencia o el Coordinador del área pueden reanudar esta NC.');
      }
      if (h.estado_actual !== ESTADOS.PAUSADA) throw new Error('El hallazgo no está pausado.');
      var hist = repoGetByEmpresa(SHEETS.HISTORIAL, user.empresa_id).filter(function(x) {
        return x.modulo === 'SNC' && x.entidad_id === h.id && x.evento === 'PAUSA';
      });
      var pausedMins = Number(h.tiempo_pausado_min) || 0;
      if (hist.length > 0) {
        var lastPause = new Date(hist[hist.length - 1].creado_en).getTime();
        var diffMin = Math.max(0, Math.round((Date.now() - lastPause) / 60000));
        pausedMins += diffMin;
      }
      patch.tiempo_pausado_min = pausedMins;
      patch.estado_actual = ESTADOS.ACTIVA;
      evento = 'REANUDACION';
    } else if (action === 'DEVOLVER') {
      if (user.rol !== ROLES.GERENCIA && !isCoordOfHallazgo_(user, h)) {
        throw new Error('Solo Gerencia o el Coordinador del área pueden devolver un hallazgo.');
      }
      var validReturnTargets = h.fase_actual === FASES.REVISION ? [FASES.DESARROLLO, FASES.ANALISIS]
        : (h.fase_actual === FASES.ANALISIS ? [FASES.DESARROLLO] : []);
      if (!motivo || validReturnTargets.indexOf(payload.fase_destino) === -1) {
        throw new Error('Indica una fase destino válida (' + validReturnTargets.join(' o ') + ') y el motivo.');
      }
      patch.fase_actual = payload.fase_destino;
      patch.estado_actual = ESTADOS.ACTIVA;
      evento = 'DEVOLUCION';
    } else if (action === 'APROBAR_CIERRE') {
      if (user.rol !== ROLES.GERENCIA) {
        throw new Error('Solo Gerencia puede aprobar el cierre definitivo.');
      }
      if (h.fase_actual !== FASES.REVISION || h.estado_actual !== ESTADOS.ACTIVA) {
        throw new Error('El hallazgo debe estar activo en fase de Revisión para aprobar su cierre.');
      }
      if (ALLOWED_RESULTADOS_CIERRE.indexOf(payload.resultado_cierre) === -1) {
        throw new Error('Resultado de eficacia de cierre no válido.');
      }
      patch.resultado_cierre = payload.resultado_cierre;
      patch.fase_actual = FASES.FINALIZACION;
      patch.estado_actual = ESTADOS.CERRADA;
      patch.fecha_cierre = now;
      evento = 'CIERRE';
    } else if (action === 'ANULAR') {
      if (user.rol !== ROLES.GERENCIA && h.solicitante_id !== user.id) {
        throw new Error('Solo Gerencia o el solicitante original pueden anular esta NC.');
      }
      if (!motivo) throw new Error('Debes indicar el motivo de anulación.');
      patch.estado_actual = ESTADOS.ANULADA;
      evento = 'ANULACION';
    } else {
      throw new Error('Acción no reconocida.');
    }

    var updated = repoUpdateById(SHEETS.SNC_HALLAZGOS, h.id, patch, user.empresa_id);
    repoLogHistorial({
      empresa_id: user.empresa_id,
      modulo: 'SNC',
      entidad_id: h.id,
      evento: evento,
      fase_anterior: h.fase_actual,
      fase_nueva: updated.fase_actual,
      estado_anterior: h.estado_actual,
      estado_nuevo: updated.estado_actual,
      usuario_id: user.id,
      motivo: motivo
    });

    return updated;
  });
}
