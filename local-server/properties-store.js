'use strict';
// =====================================================================
// properties-store.js
// Store de Properties (emula a persistência do PropertiesService do GAS)
// gravado em JSON no disco. Extraído de server.js para:
//   1) escrita ATÔMICA (temp + rename): um crash no meio do write nunca
//      corrompe o estado do fechamento de competência (RF2);
//   2) permitir teste unitário de sobrevivência a restart (run-tests-
//      fechamento.js) sem subir o servidor.
//
// Formato do arquivo (.properties.json, fora do versionamento):
//   { "script": {k:v}, "document": {k:v}, "user": {k:v} }
// Todos os valores são strings (como no PropertiesService real).
// =====================================================================
const fs = require('fs');

function createPropertiesStore(filePath) {
  var data;
  try { data = JSON.parse(fs.readFileSync(filePath, 'utf8')); }
  catch (e) { data = {}; }
  ['script', 'document', 'user'].forEach(function (scope) {
    if (!data[scope] || typeof data[scope] !== 'object') data[scope] = {};
  });

  function save() {
    var tmp = filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, filePath); // rename substitui o destino (atômico no mesmo volume)
  }

  return {
    get: function (scope, key) {
      return (data[scope] && data[scope][key] !== undefined) ? data[scope][key] : null;
    },
    set: function (scope, key, val) {
      data[scope] = data[scope] || {};
      data[scope][key] = String(val);
      save();
    },
    del: function (scope, key) {
      if (data[scope] && data[scope][key] !== undefined) {
        delete data[scope][key];
        save();
      }
    },
    getAll: function (scope) { return data[scope] || {}; }
  };
}

module.exports = { createPropertiesStore: createPropertiesStore };
