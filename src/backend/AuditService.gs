/**
 * Lógica de negocio del Módulo 2: Auditorías 5S e ISO 9001 + cálculo de KPIs.
 * Incluye validación de pertenencia por empresa/rol y bloqueo atómico (sin TOCTOU).
 */

/**
 * Genera el siguiente consecutivo anual de auditoría (AUD-2026-001).
 */
function nextAuditConsecutivo_(empresaId) {
  var year = new Date().getFullYear();
  var tag = 'AUD-' + year + '-';
  var existing = repoGetByEmpresa(SHEETS.AUD_AUDITORIAS, empresaId);
  var maxNum = 0;
  existing.forEach(function(a) {
    var c = String(a.consecutivo || '');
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
 * Retorna plantillas activas y auditorías de la empresa.
 */
function audGetDashboardData(user) {
  var areaMap = getUserAllowedAreaMap_(user);
  var plantillas = repoGetByEmpresa(SHEETS.AUD_PLANTILLAS, user.empresa_id)
    .filter(function(p) { return p.activa !== false && String(p.activa).toUpperCase() !== 'FALSE'; });
  var auditorias = repoGetByEmpresa(SHEETS.AUD_AUDITORIAS, user.empresa_id)
    .filter(function(a) { return areaMap === null || Boolean(areaMap[a.area_id]); });
  auditorias.sort(function(a, b) {
    return String(b.consecutivo || '').localeCompare(String(a.consecutivo || ''));
  });
  return { plantillas: plantillas, auditorias: auditorias };
}

/**
 * Crea una nueva auditoría 5S en estado EN_CURSO.
 */
function audCreate(user, payload) {
  if ([ROLES.GERENCIA, ROLES.COORDINADOR, ROLES.LIDER].indexOf(user.rol) === -1) {
    throw new Error('No tienes permisos para iniciar auditorías.');
  }
  if (!payload || !payload.plantilla_id || !payload.area_id) {
    throw new Error('Selecciona la plantilla y el área a auditar.');
  }

  return withScriptLock(function() {
    var plantillas = repoGetByEmpresa(SHEETS.AUD_PLANTILLAS, user.empresa_id);
    var plt = plantillas.filter(function(p) { return p.id === payload.plantilla_id; })[0];
    if (!plt) throw new Error('Plantilla de auditoría inválida para tu empresa.');

    assertAreaInEmpresa_(user.empresa_id, payload.area_id, 'Área a auditar');
    var areaMap = getUserAllowedAreaMap_(user);
    if (areaMap !== null && !areaMap[payload.area_id]) {
      throw new Error('No tienes permisos para crear auditorías en otra área fuera de tu alcance.');
    }
    if (payload.responsable_area_id) {
      assertOperationalUserInEmpresa_(user.empresa_id, payload.responsable_area_id, 'Responsable de área');
    }

    var now = new Date().toISOString();
    var record = {
      id: generateId('AUD'),
      empresa_id: user.empresa_id,
      consecutivo: nextAuditConsecutivo_(user.empresa_id),
      plantilla_id: payload.plantilla_id,
      area_id: payload.area_id,
      proceso_id: payload.proceso_id || '',
      auditor_id: user.id,
      responsable_area_id: payload.responsable_area_id || '',
      fecha_programada: now.substring(0, 10),
      fecha_ejecucion: '',
      puntaje_obtenido: 0,
      puntaje_maximo: 0,
      porcentaje: 0,
      estado: 'EN_CURSO'
    };
    repoInsert(SHEETS.AUD_AUDITORIAS, record);
    repoLogHistorial({
      empresa_id: user.empresa_id,
      modulo: 'AUD',
      entidad_id: record.id,
      evento: 'CREACION',
      estado_nuevo: 'EN_CURSO',
      usuario_id: user.id,
      motivo: 'Inicio de auditoría ' + record.consecutivo
    });
    return record;
  });
}

/**
 * Obtiene el detalle de una auditoría con criterios de su plantilla y respuestas.
 */
function audGetDetail(user, auditoriaId) {
  var areaMap = getUserAllowedAreaMap_(user);
  var all = repoGetByEmpresa(SHEETS.AUD_AUDITORIAS, user.empresa_id);
  var aud = all.filter(function(a) { return a.id === auditoriaId; })[0];
  if (!aud) throw new Error('Auditoría no encontrada.');
  if (areaMap !== null && !areaMap[aud.area_id]) {
    throw new Error('No tienes permisos para ver auditorías de otra área.');
  }

  var criterios = repoGetAll(SHEETS.AUD_CRITERIOS)
    .filter(function(c) { return c.plantilla_id === aud.plantilla_id; })
    .sort(function(a, b) { return Number(a.orden) - Number(b.orden); });

  var respuestas = repoGetAll(SHEETS.AUD_RESPUESTAS)
    .filter(function(r) { return r.auditoria_id === auditoriaId; });

  return { auditoria: aud, criterios: criterios, respuestas: respuestas };
}

/**
 * Finaliza una auditoría dentro de un único ScriptLock (evita TOCTOU),
 * calcula puntaje y crea NC automáticas para ítems marcados.
 */
function audFinalize(user, payload) {
  if (!payload || !payload.auditoria_id || !Array.isArray(payload.respuestas)) {
    throw new Error('Datos de auditoría incompletos.');
  }

  return withScriptLock(function() {
    var detail = audGetDetail(user, payload.auditoria_id);
    var aud = detail.auditoria;
    if (aud.estado === 'FINALIZADA') {
      throw new Error('Esta auditoría ya fue finalizada.');
    }

    var areaMap = getUserAllowedAreaMap_(user);
    var isAuthorized = user.id === aud.auditor_id ||
      (user.rol === ROLES.GERENCIA && (areaMap === null || Boolean(areaMap[aud.area_id]))) ||
      (user.rol === ROLES.COORDINADOR && areaMap && Boolean(areaMap[aud.area_id]));
    if (!isAuthorized) {
      throw new Error('Solo el auditor asignado, Coordinador del área o Gerencia pueden finalizar esta auditoría.');
    }

    var criteriosMap = {};
    detail.criterios.forEach(function(c) { criteriosMap[c.id] = c; });

    var obtenido = 0;
    var maximo = 0;
    var generatedSncs = [];

    payload.respuestas.forEach(function(r) {
      var crit = criteriosMap[r.criterio_id];
      if (!crit) return;
      var cumple = ['SI', 'NO', 'NA'].indexOf(r.cumple) !== -1 ? r.cumple : 'NA';
      var ptsMax = Number(crit.puntaje_max) || 0;
      var pts = 0;
      if (cumple === 'SI') {
        pts = ptsMax;
        obtenido += pts;
        maximo += ptsMax;
      } else if (cumple === 'NO') {
        maximo += ptsMax;
      }

      var obs = clipText_(r.observacion || '', 1000);
      var sncId = '';
      if (cumple === 'NO' && r.generar_snc) {
        var snc = sncCreateLocked_(user, {
          tipo_hallazgo: 'SNC_REAL',
          origen_modulo: 'AUDITORIA',
          origen_referencia_id: aud.id,
          area_identifica_id: aud.area_id,
          proceso_identifica_id: aud.proceso_id,
          area_asignada_id: aud.area_id,
          responsable_actual_id: aud.responsable_area_id || '',
          resumen_solicitud: '[5S ' + crit.categoria + '] ' + (obs || crit.pregunta),
          origen_snc: 'Auditoría',
          fuente_deteccion: 'Ejecución del proceso'
        });
        sncId = snc.id;
        generatedSncs.push(snc.consecutivo);
      }

      repoInsert(SHEETS.AUD_RESPUESTAS, {
        id: generateId('RES'),
        auditoria_id: aud.id,
        criterio_id: crit.id,
        cumple: cumple,
        puntaje: pts,
        observacion: obs,
        hallazgo_snc_id: sncId
      });
    });

    var porcentaje = maximo > 0 ? Math.round((obtenido / maximo) * 100) : 0;
    var upd = repoUpdateById(SHEETS.AUD_AUDITORIAS, aud.id, {
      fecha_ejecucion: new Date().toISOString().substring(0, 10),
      puntaje_obtenido: obtenido,
      puntaje_maximo: maximo,
      porcentaje: porcentaje,
      estado: 'FINALIZADA'
    }, user.empresa_id);

    repoLogHistorial({
      empresa_id: user.empresa_id,
      modulo: 'AUD',
      entidad_id: aud.id,
      evento: 'CIERRE',
      estado_anterior: 'EN_CURSO',
      estado_nuevo: 'FINALIZADA',
      usuario_id: user.id,
      motivo: 'Puntaje 5S: ' + porcentaje + '%'
    });

    return { auditoria: upd, generatedSncs: generatedSncs };
  });
}

/**
 * Anula una auditoría 5S conservando la trazabilidad en historial.
 * GERENCIA puede anular auditorías EN_CURSO o FINALIZADA; Coordinador del área o auditor creador mientras esté EN_CURSO.
 */
function audAnnul(user, payload) {
  if (!payload || !payload.auditoria_id) {
    throw new Error('Identificador de auditoría requerido.');
  }
  var motivo = clipText_(payload.motivo || '', 1000);
  if (!motivo) {
    throw new Error('Debes indicar el motivo de anulación.');
  }

  return withScriptLock(function() {
    var all = repoGetByEmpresa(SHEETS.AUD_AUDITORIAS, user.empresa_id);
    var aud = all.filter(function(a) { return a.id === payload.auditoria_id; })[0];
    if (!aud) throw new Error('Auditoría no encontrada.');
    if (aud.estado === 'ANULADA') {
      throw new Error('Esta auditoría ya se encuentra anulada.');
    }

    var areaMap = getUserAllowedAreaMap_(user);
    var isGerencia = user.rol === ROLES.GERENCIA && (areaMap === null || Boolean(areaMap[aud.area_id]));
    var isCoordArea = user.rol === ROLES.COORDINADOR && areaMap && Boolean(areaMap[aud.area_id]);
    var isCreator = aud.auditor_id === user.id && (areaMap === null || Boolean(areaMap[aud.area_id]));

    if (aud.estado === 'FINALIZADA' && !isGerencia) {
      throw new Error('Solo Gerencia puede anular una auditoría ya finalizada.');
    }
    if (!isGerencia && !isCoordArea && !isCreator) {
      throw new Error('No tienes permisos para anular esta auditoría.');
    }

    var upd = repoUpdateById(SHEETS.AUD_AUDITORIAS, aud.id, {
      estado: 'ANULADA'
    }, user.empresa_id);

    repoLogHistorial({
      empresa_id: user.empresa_id,
      modulo: 'AUD',
      entidad_id: aud.id,
      evento: 'ANULACION',
      estado_anterior: aud.estado,
      estado_nuevo: 'ANULADA',
      usuario_id: user.id,
      motivo: motivo
    });

    return upd;
  });
}

/**
 * Calcula KPIs consolidados de Calidad (M1 SNC + M2 Auditorías 5S) para la empresa.
 */
function kpiGetSummary(user) {
  var scope = getUserHierarchyScope_(user);
  var areaMap = scope.isTopHead ? null : scope.allowedAreaMap;
  var allHallazgos = repoGetByEmpresa(SHEETS.SNC_HALLAZGOS, user.empresa_id);
  var hallazgos = allHallazgos.filter(function(h) { return canUserViewHallazgo_(user, h, scope); });
  var costos = repoGetAll(SHEETS.SNC_COSTOS);
  var hallazgoIds = {};
  hallazgos.forEach(function(h) { hallazgoIds[h.id] = true; });

  var totalCosto = 0;
  costos.forEach(function(c) {
    if (hallazgoIds[c.hallazgo_id]) {
      totalCosto += Number(c.valor) || 0;
    }
  });

  var cerradas = hallazgos.filter(function(h) { return h.estado_actual === ESTADOS.CERRADA; });
  var eficaces = cerradas.filter(function(h) { return h.resultado_cierre === 'IMPLEMENTADA_EFICAZ'; });
  var eficaciaPct = cerradas.length > 0 ? Math.round((eficaces.length / cerradas.length) * 100) : 0;

  var sncPorArea = {};
  hallazgos.forEach(function(h) {
    if (h.estado_actual === ESTADOS.ANULADA) return;
    var aId = h.involucrado_area_id || h.area_asignada_id || 'SIN_AREA';
    sncPorArea[aId] = (sncPorArea[aId] || 0) + 1;
  });

  var auditorias = repoGetByEmpresa(SHEETS.AUD_AUDITORIAS, user.empresa_id)
    .filter(function(a) {
      return a.estado === 'FINALIZADA' && (areaMap === null || Boolean(areaMap[a.area_id]));
    });
  var sum5s = 0;
  var prom5sPorArea = {};
  auditorias.forEach(function(a) {
    var pct = Number(a.porcentaje) || 0;
    sum5s += pct;
    if (!prom5sPorArea[a.area_id]) prom5sPorArea[a.area_id] = { sum: 0, count: 0 };
    prom5sPorArea[a.area_id].sum += pct;
    prom5sPorArea[a.area_id].count++;
  });
  var promedio5s = auditorias.length > 0 ? Math.round(sum5s / auditorias.length) : 0;

  return {
    totalHallazgos: hallazgos.length,
    cerradas: cerradas.length,
    eficaciaPct: eficaciaPct,
    totalCosto: totalCosto,
    promedio5s: promedio5s,
    totalAuditorias: auditorias.length,
    sncPorArea: sncPorArea,
    prom5sPorArea: prom5sPorArea
  };
}
