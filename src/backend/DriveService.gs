/**
 * Gestión segura de archivos de evidencia en Google Drive, organizados por Empresa / Módulo / Entidad.
 */

var MAX_EVIDENCE_BYTES = 5 * 1024 * 1024; // 5 MB
var ALLOWED_EVIDENCE_MIMES = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'application/pdf': ['pdf']
};

/**
 * Valida magic bytes básicos del archivo decodificado.
 * @param {Array<number>} bytes
 * @param {string} mime
 * @return {boolean}
 */
function hasValidMagicBytes_(bytes, mime) {
  if (!bytes || bytes.length < 4) return false;
  var b0 = bytes[0] & 0xff;
  var b1 = bytes[1] & 0xff;
  var b2 = bytes[2] & 0xff;
  var b3 = bytes[3] & 0xff;

  if (mime === 'image/jpeg') return b0 === 0xff && b1 === 0xd8 && b2 === 0xff;
  if (mime === 'image/png') return b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47;
  if (mime === 'application/pdf') return b0 === 0x25 && b1 === 0x50 && b2 === 0x44 && b3 === 0x46; // %PDF
  if (mime === 'image/webp') return b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46; // RIFF
  return false;
}

/**
 * Obtiene o crea una subcarpeta dentro de una carpeta padre.
 * @param {GoogleAppsScript.Drive.Folder} parentFolder
 * @param {string} name
 * @return {GoogleAppsScript.Drive.Folder}
 */
function getOrCreateSubfolder(parentFolder, name) {
  var safeName = String(name || 'GENERAL').replace(/\.\./g, '_').replace(/[\\/:*?"<>|]/g, '_').trim();
  if (!safeName || safeName === '.' || safeName === '..') safeName = 'GENERAL';
  var iter = parentFolder.getFoldersByName(safeName);
  if (iter.hasNext()) {
    return iter.next();
  }
  return parentFolder.createFolder(safeName);
}

/**
 * Sube un archivo validado en base64 a Drive y registra la fila en EVI_Evidencias.
 * @param {Object} user Sesión validada de empresa
 * @param {Object} payload { modulo, entidad_tipo, entidad_id, nombre_archivo, mime_type, base64 }
 * @return {Object} registro de evidencia
 */
function driveUploadEvidence(user, payload) {
  if (!payload || !payload.base64 || !payload.nombre_archivo || !payload.entidad_id) {
    throw new Error('Datos de evidencia incompletos.');
  }

  var mime = String(payload.mime_type || '').toLowerCase().trim();
  var allowedExts = ALLOWED_EVIDENCE_MIMES[mime];
  if (!allowedExts) {
    throw new Error('Tipo de archivo no permitido. Solo se aceptan imágenes (JPG, PNG, WEBP) o PDF.');
  }

  var cleanName = String(payload.nombre_archivo).replace(/^.*[\\/]/, '').replace(/[\\/:*?"<>|]/g, '_').trim();
  var extMatch = cleanName.toLowerCase().match(/\.([a-z0-9]+)$/);
  var ext = extMatch ? extMatch[1] : '';
  if (!ext || allowedExts.indexOf(ext) === -1) {
    throw new Error('La extensión del archivo no coincide con el tipo permitido (' + mime + ').');
  }

  if (String(payload.base64).length > Math.ceil(MAX_EVIDENCE_BYTES * 1.4)) {
    throw new Error('El archivo excede el límite máximo permitido de 5 MB.');
  }

  var bytes = Utilities.base64Decode(payload.base64);
  if (bytes.length === 0 || bytes.length > MAX_EVIDENCE_BYTES) {
    throw new Error('El archivo está vacío o supera el límite de 5 MB.');
  }
  if (!hasValidMagicBytes_(bytes, mime)) {
    throw new Error('El contenido del archivo no corresponde a su formato declarado.');
  }

  // Verificar que la entidad exista y pertenezca a la empresa y acceso del usuario
  var modulo = String(payload.modulo || 'SNC').toUpperCase();
  if (modulo === 'SNC') {
    var detail = sncGetDetail(user, payload.entidad_id);
    if (detail.hallazgo.estado_actual === ESTADOS.CERRADA || detail.hallazgo.estado_actual === ESTADOS.ANULADA) {
      throw new Error('No se pueden adjuntar evidencias a un expediente cerrado o anulado.');
    }
  } else {
    throw new Error('Módulo de evidencia no soportado.');
  }

  var rootFolder = DriveApp.getFolderById(getRootDriveFolderId());
  var empFolder = getOrCreateSubfolder(rootFolder, user.empresa_id);
  var modFolder = getOrCreateSubfolder(empFolder, modulo);
  var entFolder = getOrCreateSubfolder(modFolder, payload.entidad_id);

  var blob = Utilities.newBlob(bytes, mime, cleanName);
  var file = entFolder.createFile(blob);

  var record = {
    id: generateId('EVI'),
    empresa_id: user.empresa_id,
    modulo: modulo,
    entidad_tipo: payload.entidad_tipo || 'HALLAZGO',
    entidad_id: payload.entidad_id,
    nombre_archivo: cleanName,
    drive_file_id: file.getId(),
    url: file.getUrl(),
    subido_por_id: user.id,
    creado_en: new Date().toISOString()
  };
  return repoInsert(SHEETS.EVIDENCIAS, record);
}
