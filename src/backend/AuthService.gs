/**
 * Servicio de autenticación propia (desacoplado de la cuenta Google del dispositivo).
 * Contraseñas almacenadas como salt:sha256_hex. Sesiones en CacheService con bloqueo por fuerza bruta
 * y revocación inmediata al desactivar o cambiar contraseña/rol.
 */

var SESSION_TTL_SECONDS = 21600; // 6 horas
var MAX_LOGIN_ATTEMPTS = 5;
var LOGIN_LOCK_SECONDS = 600; // 10 minutos

/**
 * Genera hash SHA-256 con salt aleatorio.
 * @param {string} plainPassword
 * @return {string} formato "salt:hashHex"
 */
function hashPassword(plainPassword) {
  var salt = Utilities.getUuid().replace(/-/g, '').substring(0, 16);
  var digest = computeSha256Hex(salt + ':' + plainPassword);
  return salt + ':' + digest;
}

/**
 * Comparación de cadenas en tiempo constante para evitar timing attacks.
 * @param {string} a
 * @param {string} b
 * @return {boolean}
 */
function constantTimeEquals_(a, b) {
  var strA = String(a || '');
  var strB = String(b || '');
  if (strA.length !== strB.length) return false;
  var diff = 0;
  for (var i = 0; i < strA.length; i++) {
    diff |= (strA.charCodeAt(i) ^ strB.charCodeAt(i));
  }
  return diff === 0;
}

/**
 * Verifica una contraseña contra el formato "salt:hashHex".
 * @param {string} plainPassword
 * @param {string} storedHash
 * @return {boolean}
 */
function verifyPassword(plainPassword, storedHash) {
  if (!storedHash || storedHash.indexOf(':') === -1) return false;
  var parts = storedHash.split(':');
  var salt = parts[0];
  var expected = parts[1];
  var actual = computeSha256Hex(salt + ':' + plainPassword);
  return constantTimeEquals_(actual, expected);
}

/**
 * Calcula SHA-256 en hexadecimal.
 * @param {string} input
 * @return {string}
 */
function computeSha256Hex(input) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, input, Utilities.Charset.UTF_8);
  return raw.map(function(b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

/**
 * Marca sesiones previas de un usuario como revocadas en caché.
 * @param {string} userId
 */
function revokeUserSessions(userId) {
  if (!userId) return;
  CacheService.getScriptCache().put('REVOKED_AT_' + userId, String(Date.now()), SESSION_TTL_SECONDS);
}

/**
 * Interpreta el valor de la columna debe_cambiar_password (booleano de Sheets o texto).
 * @param {*} val
 * @return {boolean}
 */
function isPasswordChangeRequired_(val) {
  return val === true || String(val).trim().toUpperCase() === 'TRUE';
}

/**
 * Inicia sesión validando usuario y contraseña en USR_Usuarios con protección contra fuerza bruta.
 * @param {string} usuario
 * @param {string} password
 * @return {Object} { token, user }
 */
function authLogin(usuario, password) {
  if (!usuario || !password) {
    throw new Error('Debes ingresar usuario y contraseña.');
  }
  var normalizedUser = String(usuario).trim().toLowerCase();
  var cache = CacheService.getScriptCache();
  var lockKey = 'LOGIN_LOCK_' + normalizedUser;
  var failKey = 'LOGIN_FAIL_' + normalizedUser;

  if (cache.get(lockKey)) {
    throw new Error('Cuenta bloqueada temporalmente por múltiples intentos fallidos. Intenta en 10 minutos.');
  }

  var users = repoGetAll(SHEETS.USUARIOS);
  var found = null;
  for (var i = 0; i < users.length; i++) {
    if (String(users[i].usuario).trim().toLowerCase() === normalizedUser) {
      found = users[i];
      break;
    }
  }

  var isActive = found && found.activo !== false && String(found.activo).toUpperCase() !== 'FALSE';
  var passOk = found ? verifyPassword(String(password), String(found.password_hash)) : false;

  if (!found || !isActive || !passOk) {
    var fails = parseInt(cache.get(failKey) || '0', 10) + 1;
    cache.put(failKey, String(fails), LOGIN_LOCK_SECONDS);
    if (fails >= MAX_LOGIN_ATTEMPTS) {
      cache.put(lockKey, '1', LOGIN_LOCK_SECONDS);
    }
    throw new Error('Credenciales inválidas o usuario inactivo.');
  }

  cache.remove(failKey);
  cache.remove(lockKey);

  var token = Utilities.getUuid();
  var sessionUser = {
    id: found.id,
    empresa_id: found.empresa_id,
    area_id: found.area_id,
    cargo_id: found.cargo_id || '',
    nombre: found.nombre,
    usuario: found.usuario,
    rol: found.rol,
    debe_cambiar_password: isPasswordChangeRequired_(found.debe_cambiar_password),
    issued_at: Date.now()
  };

  cache.put('SES_' + token, JSON.stringify(sessionUser), SESSION_TTL_SECONDS);
  return { token: token, user: sessionUser };
}

/**
 * Valida token de sesión, verifica revocación y roles permitidos.
 * Si el usuario tiene una contraseña temporal pendiente de cambio, bloquea toda operación
 * salvo las que pasen options.allowPendingPasswordChange (cambio de contraseña propia).
 * @param {string} token
 * @param {Array<string>=} allowedRoles
 * @param {Object=} options { allowPendingPasswordChange: boolean }
 * @return {Object} sessionUser
 */
function requireSession(token, allowedRoles, options) {
  if (!token) {
    throw new Error('Sesión no iniciada o expirada. Inicia sesión nuevamente.');
  }
  var cache = CacheService.getScriptCache();
  var raw = cache.get('SES_' + token);
  if (!raw) {
    throw new Error('Tu sesión ha expirado. Por favor inicia sesión nuevamente.');
  }
  var user;
  try {
    user = JSON.parse(raw);
  } catch (_) {
    cache.remove('SES_' + token);
    throw new Error('Sesión inválida. Inicia sesión nuevamente.');
  }

  var revokedAt = cache.get('REVOKED_AT_' + user.id);
  if (revokedAt && Number(user.issued_at || 0) <= Number(revokedAt)) {
    cache.remove('SES_' + token);
    throw new Error('Tu sesión fue revocada. Inicia sesión nuevamente.');
  }

  cache.put('SES_' + token, raw, SESSION_TTL_SECONDS);

  if (user.debe_cambiar_password && !(options && options.allowPendingPasswordChange)) {
    throw new Error('Debes cambiar tu contraseña temporal antes de continuar. Inicia sesión nuevamente para hacerlo.');
  }

  if (allowedRoles && allowedRoles.length > 0) {
    if (allowedRoles.indexOf(user.rol) === -1) {
      throw new Error('No tienes permisos para realizar esta acción.');
    }
  }
  return user;
}

/**
 * Valida sesión exclusiva para usuarios pertenecientes a una empresa (bloquea al ADMIN global).
 * @param {string} token
 * @param {Array<string>=} allowedRoles
 * @return {Object} sessionUser
 */
function requireTenantSession(token, allowedRoles) {
  var user = requireSession(token, allowedRoles);
  if (user.rol === ROLES.ADMIN || user.empresa_id === 'GLOBAL' || !user.empresa_id) {
    throw new Error('El administrador global no puede operar sobre una empresa.');
  }
  return user;
}

/**
 * Valida sesión para módulos operativos de calidad (bloquea a ADMIN global y a ADMIN_EMPRESA).
 * @param {string} token
 * @param {Array<string>=} allowedRoles
 * @return {Object} sessionUser
 */
function requireOperationalSession(token, allowedRoles) {
  var user = requireTenantSession(token, allowedRoles);
  if (user.rol === ROLES.ADMIN_EMPRESA) {
    throw new Error('El rol ADMIN_EMPRESA está dedicado exclusivamente a la configuración de la empresa.');
  }
  return user;
}

/**
 * Permite a cualquier usuario autenticado cambiar su propia contraseña validando la actual.
 * Revoca otras sesiones abiertas, renueva la sesión actual y levanta la marca de contraseña temporal.
 * @param {string} token
 * @param {string} currentPassword
 * @param {string} newPassword
 * @return {boolean}
 */
function authChangeOwnPassword(token, currentPassword, newPassword) {
  var sessionUser = requireSession(token, null, { allowPendingPasswordChange: true });
  if (!currentPassword || !newPassword) {
    throw new Error('Debes ingresar tu contraseña actual y la nueva contraseña.');
  }
  if (String(newPassword).length < 8) {
    throw new Error('La nueva contraseña debe tener al menos 8 caracteres.');
  }
  if (String(currentPassword) === String(newPassword)) {
    throw new Error('La nueva contraseña debe ser diferente a la actual.');
  }

  return withScriptLock(function() {
    var users = repoGetAll(SHEETS.USUARIOS);
    var found = null;
    for (var i = 0; i < users.length; i++) {
      if (users[i].id === sessionUser.id) {
        found = users[i];
        break;
      }
    }
    if (!found) {
      throw new Error('Usuario no encontrado.');
    }
    if (!verifyPassword(String(currentPassword), String(found.password_hash))) {
      throw new Error('La contraseña actual no es correcta.');
    }

    var newHash = hashPassword(String(newPassword));
    repoUpdateById(SHEETS.USUARIOS, found.id, { password_hash: newHash, debe_cambiar_password: false }, null, true);

    var nowMs = Date.now();
    CacheService.getScriptCache().put('REVOKED_AT_' + found.id, String(nowMs), SESSION_TTL_SECONDS);

    sessionUser.issued_at = nowMs + 10;
    sessionUser.debe_cambiar_password = false;
    CacheService.getScriptCache().put('SES_' + token, JSON.stringify(sessionUser), SESSION_TTL_SECONDS);
    return true;
  });
}

/**
 * Cierra la sesión actual eliminando el token del caché.
 * @param {string} token
 */
function authLogout(token) {
  if (token) {
    CacheService.getScriptCache().remove('SES_' + token);
  }
  return true;
}
