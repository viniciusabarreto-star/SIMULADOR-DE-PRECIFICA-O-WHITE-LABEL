'use strict';
// =====================================================================
// server.js
// Servidor de TESTE local que carrega o codigo real do sistema anterior
// (todos os .js na raiz + subpastas, exceto local-server/) num unico
// contexto global (como o Apps Script faz com varios arquivos .gs) e
// serve as telas .html reais, com um mock de SpreadsheetApp apoiado em
// um arquivo Excel offline (dados-teste.xlsx). NAO usar em producao.
// =====================================================================
const path = require('path');
const fs = require('fs');
const os = require('os');
const vm = require('vm');
const express = require('express');

const { createSpreadsheet } = require('./spreadsheet-xlsx');
const { buildGasRuntime } = require('./gas-runtime');
const { createTemplateEngine } = require('./template-engine');
const { createPropertiesStore } = require('./properties-store');

const PROJECT_ROOT = path.join(__dirname, '..');
const XLSX_PATH = process.env.APP_XLSX || path.join(__dirname, 'dados-teste.xlsx');
const PROPS_PATH = path.join(__dirname, '.properties.json');
const PORT = process.env.PORT || 3000;
const FAKE_USER_EMAIL = process.env.FAKE_USER_EMAIL || 'teste@empresa.com.br';

// "localhost" no baseUrl so funciona escaneado no PROPRIO PC: um celular
// resolve "localhost" para ele mesmo, nao para este servidor - da o erro
// "servidor nao encontrado" ao abrir o link do QR Code (Simulador de
// Precificacao). Usa o IP da rede local (LAN) por padrao, para o QR
// funcionar escaneado de um celular na MESMA rede Wi-Fi/cabo. Pode ser
// sobrescrito com a env var APP_BASE_URL (ex.: uma URL de tunel ngrok).
function getLanIp() {
  var ifaces = os.networkInterfaces();
  for (var nome in ifaces) {
    var candidatos = ifaces[nome] || [];
    for (var i = 0; i < candidatos.length; i++) {
      var it = candidatos[i];
      if (it.family === 'IPv4' && !it.internal) return it.address;
    }
  }
  return null;
}
const LAN_IP = getLanIp();
const BASE_URL = process.env.APP_BASE_URL || ('http://' + (LAN_IP || 'localhost') + ':' + PORT + '/exec');

if (!fs.existsSync(XLSX_PATH)) {
  console.error('\n[BOOT] Arquivo nao encontrado: ' + XLSX_PATH);
  console.error('[BOOT] Rode "npm run seed" dentro de local-server/ para gerar a planilha de teste.\n');
  process.exit(1);
}

// ---------- Properties persistidas em arquivo (emula PropertiesService) ----------
// Escrita atômica (temp + rename) em properties-store.js — estado do
// fechamento de competência (RF2) sobrevive a restart e a crash no write.
var properties = createPropertiesStore(PROPS_PATH);

// RF2: a flag transitória FECHAMENTO_EM_ANDAMENTO nunca sobrevive ao boot.
// Crash no meio de um fechamento não pode deixar o sistema travado; o
// FECHAMENTO_STATUS persistido (ABERTO/FECHADO) permanece como estava.
if (properties.get('script', 'FECHAMENTO_EM_ANDAMENTO') !== null) {
  console.warn('[BOOT] FECHAMENTO_EM_ANDAMENTO pendente de execucao anterior — flag limpa (FECHAMENTO_STATUS preservado).');
  properties.del('script', 'FECHAMENTO_EM_ANDAMENTO');
}

// ---------- Planilha (Excel local, editavel offline) ----------
var spreadsheet = createSpreadsheet(XLSX_PATH);

// ---------- Contexto global compartilhado (equivalente ao namespace unico do Apps Script) ----------
var sandbox = {};
var vmContext = vm.createContext(sandbox);

var templateEngine = createTemplateEngine({ projectRoot: PROJECT_ROOT, vmContext: vmContext });

// PDF_FOLDER_ID (Simulador.js) -> pasta real "Precificacoes" na raiz do projeto.
// Qualquer outro getFolderById()/getRootFolder() continua 100% simulado.
var DRIVE_FOLDER_MAP = {
  'LOCAL_PRECIFICACOES_FOLDER': path.join(PROJECT_ROOT, 'Precificacoes')
};

var runtime = buildGasRuntime({
  spreadsheet: spreadsheet,
  properties: properties,
  templateEngine: templateEngine,
  fakeUserEmail: FAKE_USER_EMAIL,
  baseUrl: BASE_URL,
  driveFolderMap: DRIVE_FOLDER_MAP,
  log: console.log
});

Object.assign(sandbox, runtime, { console: console });
sandbox.global = sandbox;

// ---------- Carrega TODOS os .js do projeto no mesmo escopo global ----------
var IGNORAR_DIRS = ['local-server', 'node_modules', '.git', '.claude'];
function listProjectJsFiles(dir, out) {
  out = out || [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
    if (IGNORAR_DIRS.indexOf(entry.name) !== -1) return;
    var full = path.join(dir, entry.name);
    if (entry.isDirectory()) { listProjectJsFiles(full, out); }
    else if (entry.name.endsWith('.js')) { out.push(full); }
  });
  return out;
}

var jsFiles = listProjectJsFiles(PROJECT_ROOT);
var falhas = [];
jsFiles.forEach(function (file) {
  var src = fs.readFileSync(file, 'utf8');
  try {
    vm.runInContext(src, vmContext, { filename: file });
  } catch (e) {
    falhas.push({ file: path.relative(PROJECT_ROOT, file), erro: e.message });
  }
});

console.log('[BOOT] ' + jsFiles.length + ' arquivo(s) .js carregado(s) no runtime GAS simulado.');
if (falhas.length) {
  console.warn('[BOOT] ' + falhas.length + ' arquivo(s) falharam ao carregar (funcoes dentro deles nao estarao disponiveis):');
  falhas.forEach(function (f) { console.warn('   - ' + f.file + ': ' + f.erro); });
}

// ---------- Express ----------
var app = express();
app.use(express.json({ limit: '25mb' }));

app.get('/__servidor-rpc.js', function (req, res) {
  res.sendFile(path.join(__dirname, 'public', 'servidor-rpc.js'));
});

function injetarClienteRpc(html) {
  if (html.indexOf('<head>') !== -1) {
    return html.replace('<head>', '<head>\n  <script src="/__servidor-rpc.js"></script>');
  }
  return '<script src="/__servidor-rpc.js"></script>\n' + html;
}

app.get(['/', '/exec'], function (req, res) {
  try {
    if (typeof sandbox.doGet !== 'function') throw new Error('doGet() nao foi carregado (ver falhas de boot no console).');
    var out = sandbox.doGet({ parameter: req.query, parameters: req.query });
    res.set('Content-Type', 'text/html; charset=utf-8').send(injetarClienteRpc(out.getContent()));
  } catch (e) {
    res.status(500).send('<pre>Erro no doGet():\n' + ((e && e.stack) || e) + '</pre>');
  }
});

// Rotas extra para as telas da sidebar (Trilha B), so para inspecao manual.
['abrirTela1', 'abrirTela2', 'abrirTela3'].forEach(function (fnName, i) {
  app.get('/sidebar' + (i + 1), function (req, res) {
    try {
      // As funcoes abrirTelaX chamam SpreadsheetApp.getUi().showSidebar(html) e nao retornam nada;
      // aqui renderizamos o mesmo template (Index.html) diretamente para visualizacao no navegador.
      var out = sandbox.HtmlService.createTemplateFromFile('Index').evaluate();
      res.set('Content-Type', 'text/html; charset=utf-8').send(injetarClienteRpc(out.getContent()));
    } catch (e) {
      res.status(500).send('<pre>Erro ao renderizar Index.html:\n' + ((e && e.stack) || e) + '</pre>');
    }
  });
});

app.post('/api/rpc', function (req, res) {
  var fn = req.body && req.body.fn;
  var args = (req.body && req.body.args) || [];
  if (!fn || typeof sandbox[fn] !== 'function' || fn.charAt(0) === '_') {
    return res.json({ ok: false, error: 'Funcao "' + fn + '" nao existe ou nao e publica (Servidor.run so chama funcoes globais nao "privadas").' });
  }
  try {
    var result = sandbox[fn].apply(null, args);
    res.json({ ok: true, result: result === undefined ? null : result });
  } catch (e) {
    console.error('[RPC] ' + fn + ': ' + ((e && e.stack) || e));
    res.json({ ok: false, error: (e && e.message) || String(e) });
  }
});

// Recarrega a planilha do disco (use depois de editar dados-teste.xlsx manualmente com o servidor rodando).
app.post('/__reload', function (req, res) {
  spreadsheet = createSpreadsheet(XLSX_PATH);
  runtime.SpreadsheetApp.getActiveSpreadsheet = function () { return spreadsheet; };
  runtime.SpreadsheetApp.openById = function () { return spreadsheet; };
  res.json({ ok: true, mensagem: 'dados-teste.xlsx recarregado do disco.' });
});

app.listen(PORT, function () {
  console.log('');
  console.log('  Simulador (local, dados ficticios) rodando em:');
  console.log('  → http://localhost:' + PORT + '/exec  (acesse assim NESTE pc)');
  if (LAN_IP) console.log('  → http://' + LAN_IP + ':' + PORT + '/exec  (acesse assim de outro dispositivo na mesma rede)');
  console.log('');
  console.log('  Usuario simulado: ' + FAKE_USER_EMAIL + ' (mude com a env var FAKE_USER_EMAIL)');
  console.log('  Planilha offline: ' + XLSX_PATH);
  console.log('  Recarregar planilha sem reiniciar: POST http://localhost:' + PORT + '/__reload');
  console.log('  URL usada no QR Code de verificacao: ' + BASE_URL + (process.env.APP_BASE_URL ? ' (via APP_BASE_URL)' : ''));
  if (!LAN_IP) console.log('  AVISO: nenhum IP de rede local detectado - o QR Code vai usar "localhost" e so vai funcionar escaneado NESTE pc.');
  console.log('');
});
