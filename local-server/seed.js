'use strict';
// =====================================================================
// seed.js
// Gera local-server/dados-teste.xlsx do zero, usando as PROPRIAS funcoes
// de provisionamento do projeto (executarSetupCompleto -> criarAbaUnidades,
// criarAbaCargos, criarAbaImpostos, criarAbaCidades, criarAbaClientes,
// criarAbaParametros, criarAbasSimulador, criarAbaUsuariosSimples,
// criarAbaOcrAuditoria).
//
// Cadastros reais: se "../BANCO DE DADOS SIMULADOR.xlsx" existir na raiz do
// projeto, TB_UNIDADES/TB_CARGOS/TB_IMPOSTOS/TB_CIDADES/ALIQUOTAS_FATURAMENTO/
// TB_PARAMETROS sao substituidas pelos dados REAIS desse arquivo (mesmo
// padrao do local-server/seed.js do sistema anterior). Esse xlsx e um EXTRATO
// de "BANCO DE DADOS SIMULADOR.xlsx" contendo só as abas que se
// relacionam com o Simulador — as tabelas de outros modulos (Faturamento,
// Apontamentos, Projetos etc.) ficaram de fora de proposito. Os dados de
// teste que existiam em SIMULADOR_PRECIFICACAO/SIMULADOR_RECURSOS/
// PMO_APROVACOES no arquivo original sao lixo de teste (ex.:
// "hhhhhhhh", "ggggg") e NAO foram trazidos.
//
// Sem o arquivo real, cai num pequeno conjunto sintetico (ver
// _semDadosReais* abaixo) so para o Simulador nao ficar sem nenhuma opcao
// nos dropdowns.
//
// Rodar de novo (node seed.js) RECRIA o arquivo do zero (perde edicoes
// manuais feitas no Excel).
// =====================================================================
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const XLSX = require('xlsx');

const { createSpreadsheet } = require('./spreadsheet-xlsx');
const { buildGasRuntime } = require('./gas-runtime');
const { createTemplateEngine } = require('./template-engine');

const PROJECT_ROOT = path.join(__dirname, '..');
const XLSX_PATH = path.join(__dirname, 'dados-teste.xlsx');
const REAL_DB_PATH = path.join(PROJECT_ROOT, 'BANCO DE DADOS SIMULADOR.xlsx');
const FAKE_USER_EMAIL = process.env.FAKE_USER_EMAIL || 'teste@empresa.com.br';

if (fs.existsSync(XLSX_PATH)) fs.unlinkSync(XLSX_PATH);

var properties = (function () {
  var data = { script: {}, document: {}, user: {} };
  return {
    get: function (scope, key) { return data[scope][key] !== undefined ? data[scope][key] : null; },
    set: function (scope, key, val) { data[scope][key] = String(val); },
    del: function (scope, key) { delete data[scope][key]; },
    getAll: function (scope) { return data[scope]; }
  };
})();

var spreadsheet = createSpreadsheet(XLSX_PATH, { autoSave: false });

var sandbox = {};
var vmContext = vm.createContext(sandbox);
var templateEngine = createTemplateEngine({ projectRoot: PROJECT_ROOT, vmContext: vmContext });
var runtime = buildGasRuntime({
  spreadsheet: spreadsheet, properties: properties, templateEngine: templateEngine,
  fakeUserEmail: FAKE_USER_EMAIL, baseUrl: 'http://localhost:3000/exec', log: console.log
});
Object.assign(sandbox, runtime, { console: console });
sandbox.global = sandbox;

var IGNORAR_DIRS = ['local-server', 'node_modules', '.git', '.claude'];
function listJs(dir, out) {
  out = out || [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
    if (IGNORAR_DIRS.indexOf(entry.name) !== -1) return;
    var full = path.join(dir, entry.name);
    if (entry.isDirectory()) listJs(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  });
  return out;
}
listJs(PROJECT_ROOT).forEach(function (file) {
  try { vm.runInContext(fs.readFileSync(file, 'utf8'), vmContext, { filename: file }); }
  catch (e) { console.warn('[SEED] falha ao carregar ' + path.relative(PROJECT_ROOT, file) + ': ' + e.message); }
});

console.log('[SEED] Runtime carregado. Provisionando as abas via executarSetupCompleto()...');

var setupRes = sandbox.executarSetupCompleto();
if (!setupRes || !setupRes.ok) {
  console.warn('[SEED] executarSetupCompleto() reportou falha: ' + (setupRes && setupRes.mensagem));
} else {
  console.log('[SEED] executarSetupCompleto() ok');
}

// ---- Cadastros: reais (BANCO DE DADOS SIMULADOR.xlsx) ou sintético mínimo ----
var ss = sandbox.getSS();
var hoje = new Date();

function substituirConteudoAba(nomeAba, linhas) {
  var aba = ss.getSheetByName(nomeAba) || ss.insertSheet(nomeAba);
  var lrAtual = aba.getLastRow(), lcAtual = aba.getLastColumn();
  if (lrAtual > 0 && lcAtual > 0) aba.getRange(1, 1, lrAtual, lcAtual).clearContent();
  var maxCols = linhas.reduce(function (m, r) { return Math.max(m, r.length); }, 1);
  var linhasIguais = linhas.map(function (r) {
    var copia = r.slice();
    while (copia.length < maxCols) copia.push('');
    return copia;
  });
  aba.getRange(1, 1, linhasIguais.length, maxCols).setValues(linhasIguais);
  return linhasIguais.length - 1; // sem contar cabecalho
}

if (fs.existsSync(REAL_DB_PATH)) {
  console.log('[SEED] Importando cadastros reais de "BANCO DE DADOS SIMULADOR.xlsx"...');
  var wbReal = XLSX.readFile(REAL_DB_PATH, { cellDates: true });
  function linhasReais(nomeAba) {
    if (wbReal.SheetNames.indexOf(nomeAba) === -1) return null;
    var rows = XLSX.utils.sheet_to_json(wbReal.Sheets[nomeAba], { header: 1, defval: '', raw: true });
    return rows.filter(function (r) { return r.some(function (v) { return v !== '' && v !== null; }); });
  }

  ['TB_UNIDADES', 'TB_CARGOS', 'TB_IMPOSTOS', 'TB_CIDADES', 'ALIQUOTAS_FATURAMENTO', 'TB_PARAMETROS', 'TB_CLIENTES '].forEach(function (nomeAba) {
    var linhas = linhasReais(nomeAba);
    if (linhas && linhas.length > 1) {
      var n = substituirConteudoAba(nomeAba, linhas);
      console.log('[SEED]   ' + nomeAba + ': ' + n + ' registro(s) reais importados.');
    } else {
      console.log('[SEED]   ' + nomeAba + ': sem dados reais no arquivo, mantendo o provisionamento padrao.');
    }
  });
} else {
  console.log('[SEED] "BANCO DE DADOS SIMULADOR.xlsx" nao encontrado na raiz do projeto - usando cadastro sintetico mínimo.');
  var abaCargos = ss.getSheetByName('TB_CARGOS');
  abaCargos.appendRow(['Consultor Senior', 'Unidade São Paulo', 180]);
  abaCargos.appendRow(['Consultor Pleno', 'Unidade São Paulo', 130]);
  abaCargos.appendRow(['Analista Junior', 'Unidade Sul', 90]);

  var abaImpostos = ss.getSheetByName('TB_IMPOSTOS');
  abaImpostos.appendRow(['Unidade São Paulo', 9.25]);
  abaImpostos.appendRow(['Unidade Sul', 9.25]);
}

// Clientes de teste ADICIONAIS (o extrato real de TB_CLIENTES vem vazio —
// só cabeçalho — então sempre semeamos 2 clientes fictícios para dar algo
// pro autocomplete/cross-fill do Simulador testar localmente).
var abaClientes = ss.getSheetByName('TB_CLIENTES ');
abaClientes.appendRow(['CLI-001', 'Contoso Tecnologia', '00.000.000/0001-00', 'Não', 'SP', hoje, hoje]);
abaClientes.appendRow(['CLI-002', 'Fabrikam Seguros', '00.000.000/0001-01', 'Não', 'SP', hoje, hoje]);

// Analistas (seletor "Analista Responsável", sem tela de login)
var abaUsuarios = ss.getSheetByName('USUARIOS_SIMPLES');
abaUsuarios.appendRow(['Maria Souza', 'maria.souza@empresa.com.br']);
abaUsuarios.appendRow(['João Lima', 'joao.lima@empresa.com.br']);

// EMAIL_ADMIN / identidade simulada (Session.getActiveUser() local)
try { sandbox.setParametro('EMAIL_ADMIN', FAKE_USER_EMAIL); } catch (e) {}

spreadsheet.flush();
console.log('');
console.log('[SEED] dados-teste.xlsx gerado em: ' + XLSX_PATH);
console.log('[SEED] Abra o arquivo no Excel para editar/inspecionar os dados a qualquer momento (feche-o antes de rodar o servidor para evitar conflito de arquivo).');
