/**
 * Inicialización automática de la base de datos en Google Sheets, carpeta en Drive y datos semilla.
 * Ejecutar setupInicial() una sola vez desde el editor de Apps Script (o menú de despliegue).
 * Las contraseñas temporales de los usuarios creados se muestran en el registro de ejecución
 * (Ver > Registros) y cada usuario debe cambiarla en su primer ingreso.
 */

var SHEET_SCHEMAS = {
  EMP_Empresas: ['id', 'nombre', 'nit', 'activa', 'creado_en'],
  ARE_Areas: ['id', 'empresa_id', 'nombre', 'area_padre_id', 'requiere_datos_tecnicos', 'activa'],
  PRO_Procesos: ['id', 'empresa_id', 'area_id', 'nombre', 'activo'],
  ORG_Cargos: ['id', 'empresa_id', 'area_id', 'rol', 'nombre', 'cargo_padre_id', 'activo'],
  USR_Usuarios: ['id', 'empresa_id', 'area_id', 'cargo_id', 'nombre', 'usuario', 'password_hash', 'rol', 'activo', 'debe_cambiar_password'],
  CFG_Catalogos: ['id', 'empresa_id', 'modulo', 'grupo', 'valor', 'activo'],
  EVI_Evidencias: ['id', 'empresa_id', 'modulo', 'entidad_tipo', 'entidad_id', 'nombre_archivo', 'drive_file_id', 'url', 'subido_por_id', 'creado_en'],
  HIS_Historial: ['id', 'empresa_id', 'modulo', 'entidad_id', 'evento', 'fase_anterior', 'fase_nueva', 'estado_anterior', 'estado_nuevo', 'usuario_id', 'motivo', 'creado_en'],
  SNC_Hallazgos: [
    'id', 'empresa_id', 'consecutivo', 'tipo_hallazgo', 'origen_modulo', 'origen_referencia_id',
    'fase_actual', 'estado_actual', 'solicitante_id', 'area_identifica_id', 'proceso_identifica_id',
    'area_asignada_id', 'responsable_actual_id', 'involucrado_area_id', 'involucrado_usuario_id',
    'resumen_solicitud', 'descripcion_detalle', 'origen_snc', 'fuente_deteccion',
    'datos_tecnicos_json', 'beneficios_oportunidad', 'resultado_cierre',
    'fecha_deteccion', 'fecha_cierre', 'tiempo_pausado_min'
  ],
  SNC_Correcciones: ['id', 'hallazgo_id', 'tipo_correccion', 'descripcion', 'autorizado_por_id', 'responsable_id', 'fecha_ejecucion'],
  SNC_Asignaciones: ['id', 'hallazgo_id', 'de_usuario_id', 'a_area_id', 'a_usuario_id', 'fase', 'tipo', 'motivo', 'aceptada', 'fecha_asignacion', 'fecha_aceptacion'],
  SNC_Analisis: ['id', 'hallazgo_id', 'metodo', 'responsable_id', 'causa_raiz', 'detalle_json', 'fecha_analisis'],
  SNC_Planes: ['id', 'hallazgo_id', 'consecutivo', 'tipo', 'responsable_id', 'estado'],
  SNC_Actividades: ['id', 'plan_id', 'descripcion', 'responsable_id', 'fecha_limite', 'fecha_real', 'estado', 'resultado_seguimiento'],
  SNC_Costos: ['id', 'hallazgo_id', 'categoria', 'descripcion', 'valor', 'fecha'],
  AUD_Plantillas: ['id', 'empresa_id', 'nombre', 'tipo', 'version', 'activa'],
  AUD_Criterios: ['id', 'plantilla_id', 'categoria', 'pregunta', 'puntaje_max', 'orden'],
  AUD_Auditorias: ['id', 'empresa_id', 'consecutivo', 'plantilla_id', 'area_id', 'proceso_id', 'auditor_id', 'responsable_area_id', 'fecha_programada', 'fecha_ejecucion', 'puntaje_obtenido', 'puntaje_maximo', 'porcentaje', 'estado'],
  AUD_Respuestas: ['id', 'auditoria_id', 'criterio_id', 'cumple', 'puntaje', 'observacion', 'hallazgo_snc_id']
};

/**
 * Crea el Spreadsheet, todas las pestañas con encabezados, la carpeta raíz de Drive y datos iniciales.
 * Es idempotente: si ya existen IDs en ScriptProperties, solo asegura las pestañas faltantes.
 * @return {Object} resumen de recursos creados
 */
function setupInicial() {
  var props = PropertiesService.getScriptProperties();
  var ssId = props.getProperty(PROP_KEYS.SPREADSHEET_ID);
  var ss;

  if (!ssId) {
    ss = SpreadsheetApp.create('SIGNC_DB_v1');
    ssId = ss.getId();
    props.setProperty(PROP_KEYS.SPREADSHEET_ID, ssId);
  } else {
    ss = SpreadsheetApp.openById(ssId);
  }

  var driveId = props.getProperty(PROP_KEYS.DRIVE_FOLDER_ID);
  var rootFolder;
  if (!driveId) {
    rootFolder = DriveApp.createFolder('SIGNC_Evidencias');
    driveId = rootFolder.getId();
    props.setProperty(PROP_KEYS.DRIVE_FOLDER_ID, driveId);
  }

  var sheetNames = Object.keys(SHEET_SCHEMAS);
  for (var i = 0; i < sheetNames.length; i++) {
    var name = sheetNames[i];
    var headers = SHEET_SCHEMAS[name];
    var sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      sheet.setFrozenRows(1);
    } else {
      ensureMissingHeaders_(sheet, headers);
    }
  }

  var defaultSheet = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 1) {
    ss.deleteSheet(defaultSheet);
  }

  var credenciales = [];
  seedInitialData_(credenciales);
  ensureGlobalAdmin_(credenciales);
  ensureCompanyAdminSeed_(credenciales);
  ensureOrgCargosSeed_();
  logTemporaryCredentials_(credenciales);

  return {
    spreadsheetId: ssId,
    spreadsheetUrl: ss.getUrl(),
    driveFolderId: driveId,
    credencialesTemporales: credenciales
  };
}

/**
 * Agrega al final de la fila 1 las columnas del esquema que aún no existen en una hoja ya creada
 * (migración no destructiva: el repositorio mapea por nombre de encabezado, no por posición).
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {Array<string>} headers
 */
function ensureMissingHeaders_(sheet, headers) {
  var lastCol = sheet.getLastColumn();
  var current = lastCol > 0
    ? sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) { return String(h).trim(); })
    : [];
  var missing = headers.filter(function(h) { return current.indexOf(h) === -1; });
  if (missing.length === 0) return;
  var range = sheet.getRange(1, lastCol + 1, 1, missing.length);
  range.setValues([missing]);
  range.setFontWeight('bold');
}

/**
 * Genera una contraseña temporal aleatoria (16 caracteres, ~90 bits de entropía).
 * Usa UUID v4 (SecureRandom en el runtime de Apps Script) como fuente de aleatoriedad
 * y excluye caracteres ambiguos (0/O, 1/l/I).
 * @return {string}
 */
function generateTemporaryPassword_() {
  var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + Utilities.getUuid(),
    Utilities.Charset.UTF_8
  );
  var out = '';
  for (var i = 0; i < 16; i++) {
    var b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    out += alphabet.charAt(b % alphabet.length);
  }
  return out;
}

/**
 * Crea la contraseña temporal de un usuario semilla y la registra para mostrarla una sola vez.
 * @param {Array<Object>} credenciales acumulador { usuario, password }
 * @param {string} usuario
 * @return {string} hash listo para guardar en password_hash
 */
function issueTemporaryPassword_(credenciales, usuario) {
  var plain = generateTemporaryPassword_();
  credenciales.push({ usuario: usuario, password: plain });
  return hashPassword(plain);
}

/**
 * Muestra las credenciales temporales en el registro de ejecución del editor (solo visible para
 * quien ejecuta setupInicial). Nunca se guardan en texto plano en Sheets ni en el código.
 * @param {Array<Object>} credenciales
 */
function logTemporaryCredentials_(credenciales) {
  if (!credenciales || credenciales.length === 0) {
    Logger.log('setupInicial: no se crearon usuarios nuevos; no hay contraseñas temporales que mostrar.');
    return;
  }
  var lines = credenciales.map(function(c) { return '  ' + c.usuario + '  →  ' + c.password; });
  Logger.log(
    'setupInicial: contraseñas temporales generadas (cópialas ahora, no se vuelven a mostrar).\n' +
    'Cada usuario deberá cambiarla en su primer ingreso.\n' + lines.join('\n')
  );
}

/**
 * Garantiza de forma idempotente que la primera empresa tenga un usuario ADMIN_EMPRESA de prueba.
 */
function ensureCompanyAdminSeed_(credenciales) {
  var empresas = repoGetAll(SHEETS.EMPRESAS);
  if (empresas.length === 0) return;
  var empId = empresas[0].id;
  var users = repoGetByEmpresa(SHEETS.USUARIOS, empId);
  var hasCompAdmin = users.some(function(u) { return u.rol === ROLES.ADMIN_EMPRESA; });
  if (hasCompAdmin) return;

  repoInsert(SHEETS.USUARIOS, {
    id: 'USR-ADM-EMP01',
    empresa_id: empId,
    area_id: '',
    cargo_id: '',
    nombre: 'Administrador Empresa',
    usuario: 'admin.empresa',
    password_hash: issueTemporaryPassword_(credenciales, 'admin.empresa'),
    rol: ROLES.ADMIN_EMPRESA,
    activo: true,
    debe_cambiar_password: true
  });
}

/**
 * Garantiza de forma idempotente un organigrama inicial de cargos (ORG_Cargos) para EMP-01.
 */
function ensureOrgCargosSeed_() {
  var empresas = repoGetAll(SHEETS.EMPRESAS);
  if (empresas.length === 0) return;
  var empId = empresas[0].id;
  var existingCargos = repoGetByEmpresa(SHEETS.CARGOS, empId);
  if (existingCargos.length > 0) return;

  var areas = repoGetByEmpresa(SHEETS.AREAS, empId);
  var areaGer = areas.filter(function(a) { return String(a.nombre).toLowerCase().indexOf('gerencia') !== -1; })[0];
  if (!areaGer) {
    areaGer = {
      id: 'ARE-GER',
      empresa_id: empId,
      nombre: 'Gerencia',
      area_padre_id: '',
      requiere_datos_tecnicos: false,
      activa: true
    };
    repoInsert(SHEETS.AREAS, areaGer);
  }

  var cargos = [
    { id: 'CRG-GER-GEN', empresa_id: empId, area_id: areaGer.id, rol: ROLES.GERENCIA, nombre: 'Gerencia General', cargo_padre_id: '', activo: true },
    { id: 'CRG-COORD-PROD', empresa_id: empId, area_id: 'ARE-PROD', rol: ROLES.COORDINADOR, nombre: 'Coordinador de Producción', cargo_padre_id: 'CRG-GER-GEN', activo: true },
    { id: 'CRG-COORD-CAL', empresa_id: empId, area_id: 'ARE-CAL', rol: ROLES.COORDINADOR, nombre: 'Coordinador de Calidad', cargo_padre_id: 'CRG-GER-GEN', activo: true },
    { id: 'CRG-LID-PROD', empresa_id: empId, area_id: 'ARE-PROD', rol: ROLES.LIDER, nombre: 'Líder de Planta', cargo_padre_id: 'CRG-COORD-PROD', activo: true },
    { id: 'CRG-COL-PROD', empresa_id: empId, area_id: 'ARE-PROD', rol: ROLES.COLABORADOR, nombre: 'Operario de Planta', cargo_padre_id: 'CRG-LID-PROD', activo: true }
  ];
  cargos.forEach(function(c) { repoInsert(SHEETS.CARGOS, c); });

  var users = repoGetByEmpresa(SHEETS.USUARIOS, empId);
  users.forEach(function(u) {
    if (u.cargo_id) return;
    var cid = '';
    if (u.rol === ROLES.GERENCIA) cid = 'CRG-GER-GEN';
    else if (u.rol === ROLES.COORDINADOR && u.area_id === 'ARE-PROD') cid = 'CRG-COORD-PROD';
    else if (u.rol === ROLES.COORDINADOR && u.area_id === 'ARE-CAL') cid = 'CRG-COORD-CAL';
    else if (u.rol === ROLES.LIDER && u.area_id === 'ARE-PROD') cid = 'CRG-LID-PROD';
    if (cid) {
      var patch = { cargo_id: cid };
      if (u.rol === ROLES.GERENCIA) patch.area_id = areaGer.id;
      repoUpdateById(SHEETS.USUARIOS, u.id, patch, empId);
    }
  });
}

/**
 * Garantiza que exista al menos un usuario Administrador Global (rol ADMIN).
 * Puede ejecutarse de forma segura incluso si ya hay datos en el Sheet.
 */
function ensureGlobalAdmin_(credenciales) {
  var users = repoGetAll(SHEETS.USUARIOS);
  var adminUser = null;
  for (var i = 0; i < users.length; i++) {
    if (users[i].rol === ROLES.ADMIN) {
      adminUser = users[i];
      break;
    }
  }
  if (adminUser) {
    if (adminUser.empresa_id !== 'GLOBAL' || adminUser.area_id !== '') {
      repoUpdateById(SHEETS.USUARIOS, adminUser.id, { empresa_id: 'GLOBAL', area_id: '' }, null, true);
    }
    return;
  }

  repoInsert(SHEETS.USUARIOS, {
    id: 'USR-ADMIN',
    empresa_id: 'GLOBAL',
    area_id: '',
    nombre: 'Administrador Global',
    usuario: 'superadmin',
    password_hash: issueTemporaryPassword_(credenciales, 'superadmin'),
    rol: ROLES.ADMIN,
    activo: true,
    debe_cambiar_password: true
  });
}

/**
 * Inserta datos semilla iniciales únicamente si EMP_Empresas está vacía.
 */
function seedInitialData_(credenciales) {
  var empresas = repoGetAll(SHEETS.EMPRESAS);
  if (empresas.length > 0) return;

  var now = new Date().toISOString();
  var empId = 'EMP-01';
  repoInsert(SHEETS.EMPRESAS, {
    id: empId,
    nombre: 'Acermetalicas S.A.S.',
    nit: '900000000-1',
    activa: true,
    creado_en: now
  });

  var areas = [
    { id: 'ARE-PROD', empresa_id: empId, nombre: 'Producción', area_padre_id: '', requiere_datos_tecnicos: true, activa: true },
    { id: 'ARE-COM', empresa_id: empId, nombre: 'Comercial', area_padre_id: '', requiere_datos_tecnicos: false, activa: true },
    { id: 'ARE-DIS', empresa_id: empId, nombre: 'Diseño', area_padre_id: '', requiere_datos_tecnicos: false, activa: true },
    { id: 'ARE-CAL', empresa_id: empId, nombre: 'Calidad', area_padre_id: '', requiere_datos_tecnicos: false, activa: true }
  ];
  areas.forEach(function(a) { repoInsert(SHEETS.AREAS, a); });

  var procesos = [
    { id: 'PRO-01', empresa_id: empId, area_id: 'ARE-PROD', nombre: 'Corte', activo: true },
    { id: 'PRO-02', empresa_id: empId, area_id: 'ARE-PROD', nombre: 'Doblez', activo: true },
    { id: 'PRO-03', empresa_id: empId, area_id: 'ARE-PROD', nombre: 'Soldadura', activo: true },
    { id: 'PRO-04', empresa_id: empId, area_id: 'ARE-COM', nombre: 'Cotización y Ventas', activo: true },
    { id: 'PRO-05', empresa_id: empId, area_id: 'ARE-DIS', nombre: 'Planos y Desarrollo', activo: true },
    { id: 'PRO-06', empresa_id: empId, area_id: 'ARE-CAL', nombre: 'Control de Calidad', activo: true }
  ];
  procesos.forEach(function(p) { repoInsert(SHEETS.PROCESOS, p); });

  // Usuarios iniciales: cada uno recibe una contraseña temporal aleatoria distinta
  // y queda obligado a cambiarla en su primer ingreso.
  var usuarios = [
    { id: 'USR-01', empresa_id: empId, area_id: 'ARE-CAL', nombre: 'Gerencia General', usuario: 'gerencia', rol: ROLES.GERENCIA, activo: true },
    { id: 'USR-02', empresa_id: empId, area_id: 'ARE-PROD', nombre: 'Coordinador Producción', usuario: 'coord.prod', rol: ROLES.COORDINADOR, activo: true },
    { id: 'USR-03', empresa_id: empId, area_id: 'ARE-CAL', nombre: 'Coordinador Calidad', usuario: 'coord.cal', rol: ROLES.COORDINADOR, activo: true },
    { id: 'USR-04', empresa_id: empId, area_id: 'ARE-PROD', nombre: 'Líder Planta', usuario: 'lider.prod', rol: ROLES.LIDER, activo: true },
    { id: 'USR-05', empresa_id: empId, area_id: 'ARE-PROD', cargo_id: 'CRG-COL-PROD', nombre: 'Operario Planta', usuario: 'colab.prod', rol: ROLES.COLABORADOR, activo: true }
  ];
  usuarios.forEach(function(u) {
    u.password_hash = issueTemporaryPassword_(credenciales, u.usuario);
    u.debe_cambiar_password = true;
  });
  usuarios.forEach(function(u) { repoInsert(SHEETS.USUARIOS, u); });

  var catalogos = [
    ['ORIGEN', 'Auditoría'], ['ORIGEN', 'PQRS'], ['ORIGEN', 'Seguimiento de procesos'],
    ['ORIGEN', 'Supervisión'], ['ORIGEN', 'Producto/Salida no conforme'], ['ORIGEN', 'Medición indicadores'],
    ['FUENTE_DETECCION', 'Materia Prima'], ['FUENTE_DETECCION', 'Producto en Proceso'],
    ['FUENTE_DETECCION', 'Producto Terminado'], ['FUENTE_DETECCION', 'Producto entregado al cliente'],
    ['FUENTE_DETECCION', 'Ejecución del proceso'],
    ['METODO_ANALISIS', '5 Porqués'], ['METODO_ANALISIS', 'Espina de Pescado (Ishikawa)'], ['METODO_ANALISIS', '8D'],
    ['TIPO_CORRECCION', 'REPROCESO'], ['TIPO_CORRECCION', 'CONCESION'], ['TIPO_CORRECCION', 'RETRABAJO'],
    ['CAT_COSTO', 'Material / Scrap'], ['CAT_COSTO', 'Mano de Obra / Reproceso'], ['CAT_COSTO', 'Garantía / Flete']
  ];
  catalogos.forEach(function(c, idx) {
    repoInsert(SHEETS.CATALOGOS, {
      id: 'CFG-' + (idx + 1),
      empresa_id: 'GLOBAL',
      modulo: 'SNC',
      grupo: c[0],
      valor: c[1],
      activo: true
    });
  });

  // Plantilla inicial 5S
  var pltId = 'PLT-5S-01';
  repoInsert(SHEETS.AUD_PLANTILLAS, {
    id: pltId,
    empresa_id: empId,
    nombre: 'Auditoría 5S Estándar Planta',
    tipo: '5S',
    version: '1.0',
    activa: true
  });
  var criterios5S = [
    ['SEIRI', '¿El área está libre de materiales, herramientas o sobrantes innecesarios?', 10],
    ['SEITON', '¿Herramientas, insumos y materiales en proceso están ubicados e identificados en su lugar?', 10],
    ['SEISO', '¿Pisos, máquinas y mesas de trabajo se encuentran limpios y sin derrames?', 10],
    ['SEIKETSU', '¿Se respetan señalizaciones, demarcaciones y estándares visuales del área?', 10],
    ['SHITSUKE', '¿El personal cumple con EPP, orden y rutinas de limpieza al finalizar turno?', 10]
  ];
  criterios5S.forEach(function(cr, idx) {
    repoInsert(SHEETS.AUD_CRITERIOS, {
      id: 'CRI-5S-' + (idx + 1),
      plantilla_id: pltId,
      categoria: cr[0],
      pregunta: cr[1],
      puntaje_max: cr[2],
      orden: idx + 1
    });
  });
}
