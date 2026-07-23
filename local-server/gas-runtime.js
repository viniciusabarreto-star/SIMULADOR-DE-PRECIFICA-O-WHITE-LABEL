'use strict';
// =====================================================================
// gas-runtime.js
// Shims das globais do Google Apps Script usadas pelo sistema anterior:
// SpreadsheetApp, HtmlService, PropertiesService, LockService,
// CacheService, Session, Utilities, Logger, MailApp/GmailApp, DriveApp,
// ScriptApp. Objetivo: rodar o CODIGO REAL do projeto sem alteracoes,
// contra uma planilha .xlsx local (ver spreadsheet-xlsx.js).
//
// SEGURANCA: MailApp/GmailApp NUNCA tocam servicos reais do Google neste
// ambiente - so logam no console o que teria sido feito. DriveApp so
// escreve arquivos REAIS em disco para pastas explicitamente mapeadas
// via opts.driveFolderMap (ex.: PDF_FOLDER_ID -> pasta local
// "Precificações") - qualquer outro ID continua 100% simulado/logado.
// =====================================================================
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const os = require('os');

function buildGasRuntime(opts) {
  var ss = opts.spreadsheet;
  var props = opts.properties;
  var templateEngine = opts.templateEngine;
  var fakeUserEmail = opts.fakeUserEmail || 'teste@empresa.com.br';
  var log = opts.log || console.log;

  // ---- CacheService ----
  var caches = { script: new Map(), document: new Map(), user: new Map() };
  function makeCache(scope) {
    var store = caches[scope];
    return {
      get: function (k) { return store.has(k) ? store.get(k) : null; },
      put: function (k, v) { store.set(k, String(v)); },
      remove: function (k) { store.delete(k); },
      getAll: function (keys) { var o = {}; keys.forEach(function (k) { if (store.has(k)) o[k] = store.get(k); }); return o; },
      putAll: function (o) { Object.keys(o).forEach(function (k) { store.set(k, String(o[k])); }); },
      removeAll: function (keys) { keys.forEach(function (k) { store.delete(k); }); }
    };
  }
  var CacheService = {
    getScriptCache: function () { return makeCache('script'); },
    getDocumentCache: function () { return makeCache('document'); },
    getUserCache: function () { return makeCache('user'); }
  };

  // ---- PropertiesService (persistido em local-server/.properties.json) ----
  function makeProps(scope) {
    return {
      getProperty: function (k) { return props.get(scope, k); },
      setProperty: function (k, v) { props.set(scope, k, v); return this; },
      deleteProperty: function (k) { props.del(scope, k); return this; },
      getProperties: function () { return props.getAll(scope); }
    };
  }
  var PropertiesService = {
    getScriptProperties: function () { return makeProps('script'); },
    getDocumentProperties: function () { return makeProps('document'); },
    getUserProperties: function () { return makeProps('user'); }
  };

  // ---- LockService (processo Node unico -> sempre obtem a trava na hora) ----
  function makeLock() {
    return {
      tryLock: function () { return true; },
      waitLock: function () { return true; },
      hasLock: function () { return true; },
      releaseLock: function () {}
    };
  }
  var LockService = {
    getScriptLock: makeLock,
    getDocumentLock: makeLock,
    getUserLock: makeLock
  };

  // ---- Session ----
  // FAKE_USER_EMAIL='NENHUM' simula ausencia de identidade Google (util p/
  // testar a tela de login em services/auth/loginService.js localmente,
  // sem precisar de um deploy real sem conta Google reconhecida).
  var Session = {
    getActiveUser: function () { return { getEmail: function () { return fakeUserEmail === 'NENHUM' ? '' : fakeUserEmail; } }; },
    getEffectiveUser: function () { return Session.getActiveUser(); },
    getScriptTimeZone: function () { return 'America/Sao_Paulo'; },
    // Chave estavel por "navegador/sessao" (login por senha, services/auth/
    // loginService.js). No local-server ha 1 unica sessao simulada por
    // processo (fakeUserEmail), entao uma chave fixa e suficiente.
    getTemporaryActiveUserKey: function () { return 'LOCAL_TEMP_KEY'; }
  };

  // ---- Utilities ----
  function pad(n, len) { var s = String(n); while (s.length < len) s = '0' + s; return s; }
  function formatDate(date, tz, pattern) {
    var d = (date instanceof Date) ? date : new Date(date);
    var map = {
      yyyy: d.getFullYear(), MM: pad(d.getMonth() + 1, 2), dd: pad(d.getDate(), 2),
      HH: pad(d.getHours(), 2), mm: pad(d.getMinutes(), 2), ss: pad(d.getSeconds(), 2)
    };
    return String(pattern).replace(/yyyy|MM|dd|HH|mm|ss/g, function (t) { return map[t]; });
  }
  function _renderHtmlToPdfSync(html) {
    var tmpDir = os.tmpdir();
    var stamp = crypto.randomBytes(6).toString('hex');
    var htmlPath = path.join(tmpDir, 'app-pdf-' + stamp + '.html');
    var pdfPath = path.join(tmpDir, 'app-pdf-' + stamp + '.pdf');
    try {
      fs.writeFileSync(htmlPath, html, 'utf8');
      var scriptPath = path.join(__dirname, 'render-pdf.js');
      var result = spawnSync(process.execPath, [scriptPath, htmlPath, pdfPath], { encoding: 'utf8' });
      if (result.status !== 0 || !fs.existsSync(pdfPath)) {
        log('[GAS-SHIM] Falha ao renderizar PDF via Puppeteer: ' + (result.stderr || result.error || 'erro desconhecido').toString().trim());
        return null;
      }
      return fs.readFileSync(pdfPath);
    } finally {
      try { fs.unlinkSync(htmlPath); } catch (e) {}
      try { fs.unlinkSync(pdfPath); } catch (e) {}
    }
  }
  function makeBlob(data, contentType, name) {
    var bytes = Buffer.isBuffer(data) ? data
      : (typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data));
    var blob = {
      __isBlob: true,
      getBytes: function () { return Array.from(bytes); },
      getDataAsString: function (enc) { return bytes.toString(enc || 'utf8'); },
      getContentType: function () { return contentType || 'application/octet-stream'; },
      getName: function () { return name || 'blob'; },
      setName: function (n) { name = n; return blob; },
      getAs: function (mime) {
        if (mime === 'application/pdf' && (contentType || '').indexOf('text/html') === 0) {
          var pdfBytes = _renderHtmlToPdfSync(bytes.toString('utf8'));
          if (pdfBytes) {
            return makeBlob(pdfBytes, 'application/pdf', (name || 'blob').replace(/\.html?$/i, '') + '.pdf');
          }
          log('[GAS-SHIM] Retornando o HTML original sem converter (Puppeteer indisponível ou falhou).');
        }
        return blob;
      }
    };
    return blob;
  }
  var DIGEST_ALG = { MD5: 'md5', SHA_1: 'sha1', SHA_256: 'sha256' };
  var Utilities = {
    getUuid: function () { return crypto.randomUUID(); },
    formatDate: formatDate,
    base64Decode: function (str) { return Array.from(Buffer.from(str, 'base64')); },
    base64Encode: function (bytesOrStr) {
      var buf = (typeof bytesOrStr === 'string') ? Buffer.from(bytesOrStr, 'utf8') : Buffer.from(bytesOrStr);
      return buf.toString('base64');
    },
    newBlob: function (data, contentType, name) { return makeBlob(data, contentType, name); },
    computeDigest: function (algorithm, bytes, charset) {
      var alg = DIGEST_ALG[algorithm] || 'sha256';
      var buf = Array.isArray(bytes) ? Buffer.from(bytes) : Buffer.from(String(bytes), 'utf8');
      return Array.from(crypto.createHash(alg).update(buf).digest());
    },
    DigestAlgorithm: { MD5: 'MD5', SHA_1: 'SHA_1', SHA_256: 'SHA_256' },
    Charset: { UTF_8: 'UTF_8' },
    sleep: function () {}
  };

  // ---- Logger ----
  var Logger = {
    log: function () { log.apply(null, ['[Logger]'].concat(Array.prototype.slice.call(arguments))); }
  };

  // ---- MailApp / GmailApp (NUNCA envia e-mail de verdade neste ambiente) ----
  function fakeSendEmail() {
    var args = Array.prototype.slice.call(arguments);
    log('[EMAIL SIMULADO — NÃO ENVIADO] ' + JSON.stringify(args).slice(0, 500));
  }
  var MailApp = { sendEmail: fakeSendEmail, getRemainingDailyQuota: function () { return 100; } };
  var GmailApp = { sendEmail: fakeSendEmail };

  // ---- DriveApp ----
  // Por padrao 100% simulado (nunca escreve no Drive real). SO escreve
  // arquivos/pastas REAIS em disco quando o ID bate com opts.driveFolderMap
  // (ex.: PDF_FOLDER_ID de Simulador.gs -> pasta local "Precificações").
  // Qualquer outro getFolderById()/getRootFolder() continua fake/logado.
  var driveFolderMap = opts.driveFolderMap || {};

  function fakeFile(name) {
    var file = {
      getId: function () { return 'FAKE_FILE_' + Math.random().toString(36).slice(2); },
      getUrl: function () { return 'about:blank#fake-drive-file'; },
      setName: function (n) { name = n; return file; },
      getName: function () { return name; },
      setSharing: function () { return file; }
    };
    return file;
  }
  function fakeFolder(name) {
    var folders = {};
    var folder = {
      getId: function () { return 'FAKE_FOLDER_' + name; },
      getUrl: function () { return 'about:blank#fake-drive-folder'; },
      getName: function () { return name; },
      createFile: function (blob) {
        var n = (blob && blob.getName) ? blob.getName() : 'arquivo';
        log('[DRIVE SIMULADO] createFile em "' + name + '": ' + n);
        return fakeFile(n);
      },
      createFolder: function (n) { folders[n] = folders[n] || fakeFolder(n); return folders[n]; },
      getFoldersByName: function (n) {
        var found = !!folders[n], used = false;
        return { hasNext: function () { return found && !used; }, next: function () { used = true; return folders[n]; } };
      }
    };
    return folder;
  }

  function realFile(absPath) {
    var file = {
      getId: function () { return absPath; },
      getUrl: function () { return 'file:///' + absPath.replace(/\\/g, '/'); },
      setName: function () { return file; }, // renomear arquivo ja gravado nao e necessario aqui
      getName: function () { return path.basename(absPath); },
      setSharing: function () { return file; }
    };
    return file;
  }
  function realFolder(absPath) {
    fs.mkdirSync(absPath, { recursive: true });
    var folder = {
      getId: function () { return absPath; },
      getUrl: function () { return 'file:///' + absPath.replace(/\\/g, '/'); },
      getName: function () { return path.basename(absPath); },
      createFile: function (blob) {
        var n = (blob && blob.getName) ? blob.getName() : 'arquivo';
        var destino = path.join(absPath, n);
        var bytes = (blob && blob.getBytes) ? Buffer.from(blob.getBytes()) : Buffer.from('');
        fs.writeFileSync(destino, bytes);
        log('[DRIVE LOCAL] Arquivo gravado em: ' + destino);
        return realFile(destino);
      },
      createFolder: function (n) { return realFolder(path.join(absPath, n)); },
      getFoldersByName: function (n) {
        var sub = path.join(absPath, n);
        var found = fs.existsSync(sub) && fs.statSync(sub).isDirectory();
        var used = false;
        return {
          hasNext: function () { return found && !used; },
          next: function () { used = true; return realFolder(sub); }
        };
      }
    };
    return folder;
  }

  var DriveApp = {
    getFolderById: function (id) {
      if (driveFolderMap[id]) return realFolder(driveFolderMap[id]);
      return fakeFolder('folder-' + id);
    },
    getRootFolder: function () { return fakeFolder('root'); },
    Access: { ANYONE: 'ANYONE', ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', DOMAIN: 'DOMAIN', DOMAIN_WITH_LINK: 'DOMAIN_WITH_LINK', PRIVATE: 'PRIVATE' },
    Permission: { VIEW: 'VIEW', EDIT: 'EDIT', COMMENT: 'COMMENT', NONE: 'NONE', OWNER: 'OWNER', ORGANIZER: 'ORGANIZER', FILE_ORGANIZER: 'FILE_ORGANIZER' }
  };

  // ---- ScriptApp ----
  var ScriptApp = { getService: function () { return { getUrl: function () { return opts.baseUrl || 'http://localhost:3000/exec'; } }; } };

  // ---- UrlFetchApp ----
  // Fetch sincrono via curl (mesmo padrao de "shell out sincrono" usado em
  // _renderHtmlToPdfSync acima). Uso pontual: baixar o PNG do QR Code de
  // verificacao (Simulador.gs). Nunca lanca excecao quando
  // muteHttpExceptions=true - so retorna responseCode 0 (o chamador trata
  // como falha e segue sem QR), para nao derrubar o servidor local sem
  // internet/curl disponivel.
  // --ssl-revoke-best-effort: em rede corporativa o Windows/Schannel as
  // vezes nao consegue completar a checagem de revogacao do certificado
  // (proxy bloqueia OCSP/CRL) e o curl aborta o handshake com
  // CRYPT_E_NO_REVOCATION_CHECK; essa flag faz o curl seguir mesmo sem
  // conseguir confirmar a revogacao, sem desabilitar a validacao do certificado.
  var UrlFetchApp = {
    fetch: function (url, params) {
      params = params || {};
      var tmpFile = path.join(os.tmpdir(), 'app-fetch-' + crypto.randomBytes(6).toString('hex'));
      var code = 0, bytes = [];
      try {
        var res = spawnSync('curl', ['-s', '-L', '--ssl-revoke-best-effort', '--max-time', '8', '-o', tmpFile, '-w', '%{http_code}', url], { encoding: 'utf8' });
        if (!res.error) {
          code = parseInt((res.stdout || '').trim(), 10) || 0;
          try { bytes = Array.from(fs.readFileSync(tmpFile)); } catch (eRead) {}
        }
      } catch (eSpawn) {
        log('[URLFETCH SIMULADO] Falha ao chamar curl: ' + (eSpawn && eSpawn.message));
      } finally {
        try { fs.unlinkSync(tmpFile); } catch (eDel) {}
      }
      if (code < 200 || code >= 300) {
        if (!params.muteHttpExceptions) throw new Error('UrlFetchApp: HTTP ' + code + ' em ' + url);
      }
      return {
        getResponseCode: function () { return code; },
        getContentText: function () { return Buffer.from(bytes).toString('utf8'); },
        getBlob: function () { return { getBytes: function () { return bytes; } }; },
        getAllHeaders: function () { return {}; }
      };
    }
  };

  // ---- SpreadsheetApp ----
  function fakeUi() {
    var ui = {
      alert: function () { log('[UI SIMULADA] alert(): ' + Array.prototype.slice.call(arguments).join(' | ')); return 'OK'; },
      prompt: function () {
        log('[UI SIMULADA] prompt() não é suportado sem navegador nativo do Apps Script; retornando CANCEL.');
        return { getSelectedButton: function () { return 'CANCEL'; }, getResponseText: function () { return ''; } };
      },
      createMenu: function () {
        var m = { addItem: function () { return m; }, addSeparator: function () { return m; }, addToUi: function () {} };
        return m;
      },
      Button: { OK: 'OK', CANCEL: 'CANCEL', YES: 'YES', NO: 'NO' },
      ButtonSet: { OK_CANCEL: 'OK_CANCEL', YES_NO: 'YES_NO' }
    };
    return ui;
  }
  var SpreadsheetApp = {
    getUi: fakeUi,
    getActiveSpreadsheet: function () { return ss; },
    openById: function () { return ss; },
    ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' }
  };

  // ---- HtmlService ----
  function makeHtmlOutput(content) {
    var title = '';
    var output = {
      getContent: function () { return content; },
      setContent: function (c) { content = c; return output; },
      setTitle: function (t) { title = t; return output; },
      getTitle: function () { return title; },
      setWidth: function () { return output; },
      setHeight: function () { return output; },
      setXFrameOptionsMode: function () { return output; },
      append: function (c) { content += c; return output; }
    };
    return output;
  }
  function makeTemplate(filename) {
    var bag = {};
    bag.evaluate = function () { return makeHtmlOutput(templateEngine.render(filename, bag)); };
    return bag;
  }
  var HtmlService = {
    createTemplateFromFile: function (filename) { return makeTemplate(filename); },
    createHtmlOutputFromFile: function (filename) { return makeHtmlOutput(templateEngine.render(filename, {})); },
    createHtmlOutput: function (content) { return makeHtmlOutput(content || ''); },
    XFrameOptionsMode: { DEFAULT: 'DEFAULT', ALLOWALL: 'ALLOWALL' }
  };

  return {
    SpreadsheetApp: SpreadsheetApp,
    HtmlService: HtmlService,
    PropertiesService: PropertiesService,
    LockService: LockService,
    CacheService: CacheService,
    Session: Session,
    Utilities: Utilities,
    Logger: Logger,
    MailApp: MailApp,
    GmailApp: GmailApp,
    DriveApp: DriveApp,
    ScriptApp: ScriptApp,
    UrlFetchApp: UrlFetchApp
  };
}

module.exports = { buildGasRuntime: buildGasRuntime };
