'use strict';
// =====================================================================
// template-engine.js
// Reimplementa o suficiente do HtmlService templating do Apps Script:
//   <?!= expr ?>   imprime SEM escapar
//   <?=  expr ?>   imprime escapando HTML
//   <?   codigo ?> bloco de codigo (permite if/for, como no GAS real)
// Roda dentro do MESMO vm.Context usado para carregar os .js do projeto,
// entao 'include()' e qualquer funcao/global do projeto (CONFIG, etc.)
// ficam visiveis dentro dos templates via encadeamento de escopo (with).
// =====================================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function htmlEscape(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function compile(src) {
  var out = ['var __out = [];'];
  var re = /<\?(!?=)?([\s\S]*?)\?>/g;
  var last = 0, m;
  while ((m = re.exec(src))) {
    var literal = src.slice(last, m.index);
    if (literal) out.push('__out.push(' + JSON.stringify(literal) + ');');
    var marker = m[1], code = m[2];
    if (marker === '!=') { out.push('__out.push(String((' + code + ')));'); }
    else if (marker === '=') { out.push('__out.push(__esc(String((' + code + '))));'); }
    else { out.push(code + ';'); }
    last = re.lastIndex;
  }
  var tail = src.slice(last);
  if (tail) out.push('__out.push(' + JSON.stringify(tail) + ');');
  out.push('return __out.join("");');
  return out.join('\n');
}

function createTemplateEngine(opts) {
  var projectRoot = opts.projectRoot;
  var vmContext = opts.vmContext;
  var cache = {};

  function resolveFile(name) {
    var direct = path.join(projectRoot, name + '.html');
    if (fs.existsSync(direct)) return direct;
    var noExt = path.join(projectRoot, name);
    if (fs.existsSync(noExt)) return noExt;
    throw new Error('Template HTML nao encontrado: ' + name);
  }

  function render(name, bag) {
    var file = resolveFile(name);
    var mtime = fs.statSync(file).mtimeMs;
    var compiled = cache[file];
    if (!compiled || compiled.mtime !== mtime) {
      var src = fs.readFileSync(file, 'utf8');
      compiled = { body: compile(src), mtime: mtime };
      cache[file] = compiled;
    }
    var localBag = Object.assign({ __esc: htmlEscape }, bag);
    var code = '(function(__ctx){ with(__ctx) {\n' + compiled.body + '\n} })';
    var fn = vm.runInContext(code, vmContext, { filename: file + ' [template]' });
    return fn(localBag);
  }

  return { render: render };
}

module.exports = { createTemplateEngine: createTemplateEngine };
