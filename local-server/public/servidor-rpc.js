// servidor-rpc.js — cliente RPC do ambiente local. Expõe `Servidor.run` (chama
// funções globais do backend, POST /api/rpc) e `Servidor.host` (no-ops de
// diálogo). Injetado automaticamente pelo server.js em toda página servida
// via /exec. Sem relação com Google/Apps Script — é só um cliente HTTP.
(function () {
  'use strict';

  function createRunner(handlers) {
    var target = function () {};
    return new Proxy(target, {
      get: function (_t, prop) {
        if (prop === 'withSuccessHandler') {
          return function (fn) { return createRunner(Object.assign({}, handlers, { success: fn })); };
        }
        if (prop === 'withFailureHandler') {
          return function (fn) { return createRunner(Object.assign({}, handlers, { failure: fn })); };
        }
        if (prop === 'withUserObject') {
          return function (obj) { return createRunner(Object.assign({}, handlers, { userObject: obj })); };
        }
        // Qualquer outro nome = chamada de funcao do backend (mesmo nome global do .js).
        return function () {
          var args = Array.prototype.slice.call(arguments);
          fetch('/api/rpc', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fn: String(prop), args: args })
          })
            .then(function (r) { return r.json(); })
            .then(function (payload) {
              if (payload.ok) {
                if (handlers.success) handlers.success(payload.result, handlers.userObject);
              } else {
                if (handlers.failure) handlers.failure(new Error(payload.error), handlers.userObject);
                else console.error('[SERVIDOR-RPC] erro não tratado em ' + String(prop) + ':', payload.error);
              }
            })
            .catch(function (err) {
              if (handlers.failure) handlers.failure(err, handlers.userObject);
              else console.error('[SERVIDOR-RPC] erro de rede em ' + String(prop) + ':', err);
            });
        };
      }
    });
  }

  window.Servidor = window.Servidor || {};
  window.Servidor.run = createRunner({});
  window.Servidor.host = {
    close: function () { console.warn('[SERVIDOR-RPC] Servidor.host.close() ignorado (não é um dialog real).'); },
    setHeight: function () {},
    setWidth: function () {}
  };

  console.info('[SERVIDOR-RPC] Servidor.run pronto. Chamadas vão para POST /api/rpc.');
})();
