// ============================================================
// Setup.gs — Inicialização do sistema e criação das abas
// Simulador de Precificação
// ============================================================

/**
 * Cria (se ainda não existir) a planilha "BANCO DE DADOS SIMULADOR" no
 * Drive, registra o SS_ID (Script Properties) e roda o setup completo.
 * Projeto STANDALONE (não vinculado a uma planilha) — rodar esta função UMA
 * VEZ direto pelo editor do Apps Script (selecionar a função > Executar)
 * antes de publicar. Sem isso, getSS() falha com "SS_ID nao configurado"
 * em qualquer chamada, porque não existe planilha ativa pra descobrir
 * sozinho (diferente de registrarIdPlanilha(), que só funciona se o script
 * estiver vinculado a uma planilha aberta).
 */
function criarPlanilhaBancoDeDados() {
  var props = PropertiesService.getScriptProperties();
  var idExistente = props.getProperty('SS_ID');
  if (idExistente) {
    var ssExistente = SpreadsheetApp.openById(idExistente);
    Logger.log('SS_ID já configurado: ' + ssExistente.getUrl());
    return ssExistente.getUrl();
  }
  var ss = SpreadsheetApp.create('BANCO DE DADOS SIMULADOR');
  props.setProperty('SS_ID', ss.getId());
  var res = executarSetupCompleto();
  Logger.log('Planilha criada: ' + ss.getUrl());
  Logger.log('Setup: ' + JSON.stringify(res));
  return ss.getUrl();
}

/**
 * Vincula este projeto STANDALONE a uma planilha JÁ EXISTENTE (em vez de
 * criar uma nova, como criarPlanilhaBancoDeDados() faz) e aponta a pasta
 * raiz do Drive onde os PDFs gerados devem ser salvos (ver
 * _getPastaSimuladores(), Simulador.js). Rodar esta função UMA VEZ direto
 * pelo editor do Apps Script (selecionar a função > Executar) logo após o
 * primeiro clasp push, antes de publicar o Web App.
 *
 * Idempotente e seguro em cima de uma planilha com dados de producao ja
 * existentes: executarSetupCompleto() só CRIA as abas que ainda não
 * existem (ex.: SIMULADOR_RECORRENTE, se a planilha for de uma versão
 * anterior sem o Simulador de Serviços Recorrentes) - nunca apaga nem
 * sobrescreve abas/linhas já preenchidas (ver _criarAbaHelper). setParametro
 * também é idempotente (atualiza se a chave já existir, cria se não).
 */
function configurarBancoDeDadosProducao() {
  var ID_PLANILHA_EXISTENTE = '1VANYRxmd1jaW-g0Afj5WA_ffvsEpyyubMrYvU0yJsUs'; // BANCO DE DADOS SIMULADOR (Google Sheets nativa)
  var ID_PASTA_DRIVE_PRODUCAO = '1WC5kFdypEwugm4mNq7kChW3DAdPfF_Y_'; // pasta compartilhada de producao (planilha + PDFs)

  PropertiesService.getScriptProperties().setProperty('SS_ID', ID_PLANILHA_EXISTENTE);
  var res = executarSetupCompleto();
  setParametro('DRIVE_PASTA_RAIZ', ID_PASTA_DRIVE_PRODUCAO);

  var ss = SpreadsheetApp.openById(ID_PLANILHA_EXISTENTE);
  Logger.log('Planilha vinculada: ' + ss.getUrl());
  Logger.log('Setup: ' + JSON.stringify(res));
  Logger.log('DRIVE_PASTA_RAIZ configurado para: ' + ID_PASTA_DRIVE_PRODUCAO);
  return { ok: true, planilha: ss.getUrl(), setup: res };
}

/** Ponto de entrada do setup. Cria todas as abas necessárias e popula parâmetros iniciais. */
function executarSetupCompleto() {
  try {
    criarAbaUnidades();
    criarAbaCargos();
    criarAbaCargosRecorrentes(); // RecursosRecorrente.js: cadastro de cargos do Simulador Recorrente (apartado de TB_CARGOS)
    criarAbaImpostos();
    criarAbaCidades();
    criarAbaClientes();
    criarAbaParametros();
    popularParametros();
    criarAbasSimulador();       // Simulador.js: SIMULADOR_PRECIFICACAO, SIMULADOR_RECURSOS, ALIQUOTAS_FATURAMENTO, PMO_APROVACOES, TB_PRODUTOS
    criarAbasSimuladorRecorrente(); // SimuladorRecorrente.js: SIMULADOR_RECORRENTE, SIMULADOR_RECORRENTE_RECURSOS
    criarAbaCamposSimulador();  // CamposSimulador.js: TB_CAMPOS_SIMULADOR (campos configuráveis de Dados Gerais)
    criarAbaUsuariosSimples();  // UsuarioSimplesService.js
    criarAbaOcrAuditoria();     // OcrFraudeService.js
    return { ok: true, mensagem: 'Sistema inicializado com sucesso!' };
  } catch (e) {
    logErro('executarSetupCompleto', e);
    return { ok: false, mensagem: e.message };
  }
}

// ------------------------------------------------------------------
// CRIAÇÃO DAS ABAS DE CADASTRO (dados mestres usados pelo Simulador)
// ------------------------------------------------------------------

function criarAbaUnidades() {
  const ss = getSS();
  if (ss.getSheetByName(SHEETS.UNIDADES)) return;
  const sheet = ss.insertSheet(SHEETS.UNIDADES);
  sheet.getRange(1, 1, 1, 3).setValues([['Unidade', 'Ativa', 'Centro de Custo']]);
  formatarCabecalho(sheet, 3);
  const unidades = [
    ['Core - Minas', 'SIM', ''],
    ['Unidade São Paulo', 'SIM', ''],
    ['Unidade Sul', 'SIM', ''],
    ['DIGITAL', 'SIM', ''],
    ['Filial Vadu', 'SIM', ''],
    ['INOVA', 'SIM', ''],
    ['Unidade Seguros', 'SIM', '']
  ];
  sheet.getRange(2, 1, unidades.length, 3).setValues(unidades);
  sheet.hideSheet();
}

function criarAbaCargos() {
  const ss = getSS();
  if (ss.getSheetByName(SHEETS.CARGOS)) return;
  const sheet = ss.insertSheet(SHEETS.CARGOS);
  sheet.getRange(1, 1, 1, 3).setValues([['Cargo', 'Unidade', 'Custo Hora (R$/h)']]);
  formatarCabecalho(sheet, 3);
  sheet.hideSheet();
}

/** Cadastro de Cargos do Simulador Recorrente — apartado de TB_CARGOS (valores/hora próprios). */
function criarAbaCargosRecorrentes() {
  const ss = getSS();
  if (ss.getSheetByName(SHEETS.CARGOS_RECORRENTE)) return;
  const sheet = ss.insertSheet(SHEETS.CARGOS_RECORRENTE);
  sheet.getRange(1, 1, 1, 3).setValues([['Cargo', 'Unidade', 'Custo Hora (R$/h)']]);
  formatarCabecalho(sheet, 3);
  sheet.hideSheet();
}

function criarAbaImpostos() {
  const ss = getSS();
  if (ss.getSheetByName(SHEETS.IMPOSTOS)) return;
  const sheet = ss.insertSheet(SHEETS.IMPOSTOS);
  sheet.getRange(1, 1, 1, 2).setValues([['Unidade', 'Alíquota (%)']]);
  formatarCabecalho(sheet, 2);
  sheet.hideSheet();
}

function criarAbaCidades() {
  const ss = getSS();
  if (ss.getSheetByName(SHEETS.CIDADES)) return;
  const sheet = ss.insertSheet(SHEETS.CIDADES);
  sheet.getRange(1, 1, 1, 2).setValues([['Cidade', 'FatorTributacao']]);
  formatarCabecalho(sheet, 2);
  const cidades = [
    ['São Paulo', 0.9075],
    ['Rio de Janeiro', 0.8850]
  ];
  sheet.getRange(2, 1, cidades.length, 2).setValues(cidades);
  sheet.hideSheet();
}

/**
 * Cadastro mestre de clientes (Código do Cliente/"Código D", Razão Social,
 * CNPJ) — fonte única consumida pelo Simulador (autocomplete cruzado, ver
 * Clientes.js). Não fica oculta: é cadastro de 1ª classe, não parâmetro.
 */
function criarAbaClientes() {
  const ss = getSS();
  if (ss.getSheetByName(SHEETS.CLIENTES)) return;
  const sheet = ss.insertSheet(SHEETS.CLIENTES);
  const cabecalho = [
    'Código do Cliente', 'Nome do Cliente', 'CNPJ',
    'Cliente Monitorado', 'UF', 'Criado Em', 'Atualizado Em'
  ];
  sheet.getRange(1, 1, 1, cabecalho.length).setValues([cabecalho]);
  formatarCabecalho(sheet, cabecalho.length);
}

function criarAbaParametros() {
  const ss = getSS();
  if (ss.getSheetByName(SHEETS.PARAMETROS)) return;
  const sheet = ss.insertSheet(SHEETS.PARAMETROS);
  sheet.getRange(1, 1, 1, 3).setValues([['Parâmetro', 'Valor', 'Descrição']]);
  formatarCabecalho(sheet, 3);
}

/** Popula a TB_PARAMETROS com os valores padrão se ainda estiver vazia. */
function popularParametros() {
  const sheet = getSheet(SHEETS.PARAMETROS);
  if (sheet.getLastRow() > 1) return; // já tem dados

  const params = [
    ['DRIVE_PASTA_RAIZ',    '1YilImwFlKVqPjKBqfwhaSSDTTQxc2LWL', 'ID da pasta "Contratos" (Drive Plancon) onde a pasta "Precificações" (PDFs gerados) é criada'],
    ['SENHA_DISSIDIO',      'app2024','Senha para aplicar dissídio em lote nos cargos (tela Cadastro)'],
  ];

  sheet.getRange(2, 1, params.length, 3).setValues(params);
}

/**
 * Cadastro dos campos configuráveis do bloco "Dados Gerais" dos dois
 * simuladores (ver CamposSimulador.js). Uma linha por campo por simulador —
 * semeia os campos JÁ EXISTENTES hoje (rótulo/ordem/obrigatoriedade
 * refletem o HTML atual de tela_simulador.html/tela_simulador_recorrente.html),
 * todos com EhCampoCustom=NAO e Ativo=SIM. "Fixo=SIM" marca os campos que
 * alimentam o motor de cálculo (preço/margem/tributação) e por isso nunca
 * podem ser ocultados pelo admin — só o rótulo deles é editável.
 */
function criarAbaCamposSimulador() {
  const ss = getSS();
  if (ss.getSheetByName(SHEETS.CAMPOS_SIMULADOR)) return;
  const sheet = ss.insertSheet(SHEETS.CAMPOS_SIMULADOR);
  const cabecalho = [
    'Chave', 'Simulador', 'Rotulo', 'Tipo', 'Opcoes',
    'Obrigatorio', 'Ordem', 'Fixo', 'Ativo', 'EhCampoCustom'
  ];
  sheet.getRange(1, 1, 1, cabecalho.length).setValues([cabecalho]);
  formatarCabecalho(sheet, cabecalho.length);

  // [chave, rotulo, tipo, obrigatorio, fixo]
  const pontual = [
    ['codCliente',          'Conta (Cód. Cliente)',            'Texto', true,  false],
    ['nomeCliente',         'Nome do Cliente',                 'Texto', true,  true],
    ['cnpjCliente',         'CNPJ do Cliente',                 'Texto', true,  true],
    ['oportunidade',        'Oportunidade',                    'Texto', true,  false],
    ['proposta',            'Proposta',                        'Texto', true,  false],
    ['nomeProjeto',         'Nome do Projeto',                 'Texto', true,  false],
    ['staff',               'STAFF',                           'Texto', true,  false],
    ['head',                'HEAD',                            'Texto', true,  false],
    ['gpp',                 'GPP (Gerente de Projeto)',        'Texto', true,  false],
    ['unidadeDona',         'Unidade Dona do Projeto',         'Lista', true,  true],
    ['metodoCobranca',      'Método de Cobrança',              'Lista', true,  true],
    ['modalidadeDoProjeto', 'Modalidade Do Projeto',           'Lista', true,  false],
    ['tipoServico',         'Tipo de Serviço',                 'Lista', true,  false],
    ['dataInicio',          'Data Início do Projeto',          'Data',  true,  false],
    ['dataFim',             'Data Fim do Projeto',              'Data',  false, false],
    ['tributacao',          'Tributação',                      'Lista', true,  true],
    ['valorVenda',          'Preço de Venda',                  'Numero', true, true],
    ['empresaFaturamento',  'Indicar Cidade de Faturamento',   'Lista', true,  true],
    ['regraDeFaturamento',  'Motivo CFP',                      'Lista', true,  false],
    ['marcosEntrega',       'Descrição dos Marcos de Entrega', 'Texto', false, false],
    ['condicaoPagamento',   'Condição de Pagamento',           'Lista', true,  false]
  ];

  const recorrente = [
    ['codCliente',         'Conta (Cód. Cliente)',          'Texto', true,  false],
    ['nomeCliente',        'Nome do Cliente',               'Texto', true,  true],
    ['cnpjCliente',        'CNPJ do Cliente',                'Texto', true,  true],
    ['oportunidade',       'Oportunidade',                   'Texto', true,  false],
    ['proposta',           'Proposta',                       'Texto', true,  false],
    ['nomeProjeto',        'Nome do Contrato',               'Texto', true,  false],
    ['unidadeDona',        'Unidade Dona do Contrato',       'Lista', true,  true],
    ['tipoContrato',       'Tipo de Serviço Recorrente',     'Lista', true,  false],
    ['duracaoMeses',       'Duração do Contrato (meses)',    'Numero', true, false],
    ['dataInicio',         'Data Início do Contrato',        'Data',  true,  false],
    ['tributacao',         'Tributação',                     'Lista', true,  true],
    ['valorVenda',         'Valor Mensal',                   'Numero', true, true],
    ['empresaFaturamento', 'Indicar Cidade de Faturamento',  'Lista', true,  true]
  ];

  function linhasDe(lista, nomeSimulador) {
    return lista.map(function (c, i) {
      return [c[0], nomeSimulador, c[1], c[2], '', c[3], (i + 1) * 10, c[4], true, false];
    });
  }

  const linhas = linhasDe(pontual, 'Pontual').concat(linhasDe(recorrente, 'Recorrente'));
  sheet.getRange(2, 1, linhas.length, cabecalho.length).setValues(linhas);
}

// ------------------------------------------------------------------
// UTILITÁRIO VISUAL
// ------------------------------------------------------------------

/** Formata o cabeçalho de uma aba com fundo laranja e texto branco. */
function formatarCabecalho(sheet, numColunas) {
  const range = sheet.getRange(1, 1, 1, numColunas);
  range.setBackground('#1B5E20')
       .setFontColor('#FFFFFF')
       .setFontWeight('bold');
  sheet.setFrozenRows(1);
}
