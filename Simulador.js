// ============================================================
// Simulador.gs — Backend do Simulador de Precificacao
// Simulador de Precificação
//
// Diferenças em relação ao Simulador.js do sistema anterior:
//  - NÃO existe a etapa de aprovação PMO -> TB_Projetos (aprovarSimulacaoPMO/
//    gravarProjeto e toda a cadeia associada foram removidas). A verificação
//    de autenticidade da precificação é feita pelo botão de OCR do Painel
//    de Simulações (ver OcrFraudeService.js), não por um "aprovar".
//  - O QR Code do PDF aponta para uma URL do próprio Web App
//    (?verificar=ID) que exibe os dados oficiais da precificação (mesma
//    visualização do PDF) direto no navegador de quem escaneia — sem
//    precisar de acesso ao Drive (a pasta "Precificações" fica trancada,
//    só para auditoria interna).
// ============================================================

var SHEETS_SIM = {
  SIMULADOR: 'SIMULADOR_PRECIFICACAO',
  RECURSOS:  'SIMULADOR_RECURSOS',
  ALIQUOTAS: 'ALIQUOTAS_FATURAMENTO',
  PMO:       'PMO_APROVACOES',
  // Saida/faturamento por Cargo no metodo Hora e Material - ver
  // _calcularSegregacaoPorCargo. So e populada nesse metodo (Preco Fixo
  // continua usando so o VH medio, sem linha nenhuma aqui).
  CARGOS_RESULTADO: 'SIMULADOR_CARGOS_RESULTADO'
};

var COL_SIM = {
  ID:1,CLIENTE:2,PROJETO:3,STAFF:4,HEAD:5,GPP:6,
  E_ADITIVO:7,CONTRATO_ADITIVADO:8,HORAS_ADITIVADAS:9,
  UNIDADE_DONA:10,UNIDADE_ENTREGA:11,TIPO_SERVICO:12,
  METODO_COBRANCA:13,COND_PAGAMENTO:14,EMPRESA_FAT:15,
  TRIBUTACAO:16,FATOR_TRIB:17,ALIQUOTA:18,
  VALOR_BRUTO:19,VALOR_LIQUIDO:20,CUSTO_TOTAL:21,
  LUCRO:22,MARKUP:23,DATA_INICIO:24,DATA_FIM:25,
  CRIADOR:26,DATA_CRIACAO:27,STATUS:28,NUM_CONTRATO:29,
  COD_PROJETO:30,LINK_PDF:31,CNPJ_CLIENTE:32,COD_CLIENTE:33,NOME_CLIENTE:34,VERSAO:35,ATIVO:36,PROTOCOLO:37,ID_BASE:38,
  OPORTUNIDADE:39,PROPOSTA:40,MODALIDADE_PROJETO:41,REGRA_FATURAMENTO:42,MARCOS_ENTREGA:43,
  // Legado do metodo Hora e Material: ate a versao anterior era o fallback
  // de margem quando a linha nao tinha Margem Especifica definida (ver
  // _resolverMargemLinha). Hoje a Margem Especifica e obrigatoria por linha
  // e este campo nao e mais exigido nem usado no calculo - mantido so para
  // nao quebrar simulacoes antigas (ver migracao em getDetalheSimulacao).
  MARKUP_GLOBAL:44,
  // Legado: campo "Despesas Gerais do Projeto" removido do formulario (nao
  // fazia sentido nesse metodo) - novas simulacoes sempre gravam 0 aqui.
  // Coluna mantida so para nao quebrar o layout de simulacoes antigas.
  DESPESAS_GERAIS:45,
  // Valores dos campos CUSTOM criados pelo admin em Cadastro > Campos do
  // Simulador (ver CamposSimulador.js) - JSON {chave: valor}, puramente
  // informativo, nunca lido por nenhuma funcao de calculo. Simulacoes
  // salvas antes desta coluna existir ficam com "" aqui - tratado como
  // {} na leitura (ver _rowToSimulacao).
  CAMPOS_EXTRAS:46
};

var NUM_COLUNAS_SIM = 46;

// ==== CONFIG PDF (papel timbrado) ====
// Preencher com o ID REAL da pasta no Drive onde os PDFs gerados serão
// salvos, uma vez que este projeto seja publicado no Apps Script real.
// 'LOCAL_PRECIFICACOES_FOLDER' é um valor de DESENVOLVIMENTO: o
// local-server/server.js mapeia esse texto para a pasta local
// "Precificacoes/" (ver DRIVE_FOLDER_MAP em local-server/server.js). Em
// produção, getFolderById() com esse texto lança exceção (ID inválido) —
// _getPastaSimuladores() já captura isso e cai automaticamente para uma
// pasta real "Precificações" no Drive (raiz, ou DRIVE_PASTA_RAIZ se
// configurado em TB_PARAMETROS), então funciona sem precisar trocar nada.
// Troque pelo ID real de uma pasta do Drive só se quiser forçar um local
// específico em produção.
var PDF_FOLDER_ID = 'LOCAL_PRECIFICACOES_FOLDER';
// MARGEM_LINHA/PRECO_VENDA so sao preenchidos no metodo Hora e Material
// (ver _salvarRecursosSimulacao). O cargo (coluna CARGO) ja e a chave de
// segregacao nesse metodo - nao existe coluna de "funcao" separada.
var COL_SIMREC={ID_SIM:1,CARGO:2,HORAS:3,VALOR_H:4,CUSTO_TOTAL:5,MARGEM_LINHA:6,PRECO_VENDA:7};
var COL_ALQ={EMPRESA:1,FATOR:2,ALIQUOTA:3};
var COL_PMO={ID_SIM:1,CLIENTE:2,PROJETO:3,STATUS:4,RESP_PMO:5,PARECER:6,DATA_APROV:7,NUM_CONTRATO:8,COD_PROJETO:9,DATA_CRIACAO:10,CRIADOR:11};
// Saida por Cargo (Hora e Material) - tabela de faturamento persistida no
// salvamento, ver _salvarSegregacaoPorCargo/getSegregacaoPorCargoSimulacao.
var COL_SIMCARGO={ID_SIM:1,CARGO:2,HORAS:3,PRECO:4,VH_LIQUIDO:5};

// --- SETUP ---
function criarAbasSimulador() {
  var ss = getSS();
  _criarAbaHelper(ss, SHEETS_SIM.SIMULADOR, ['ID Simulacao','Cliente','Projeto','STAFF','HEAD','GPP','E Aditivo','Contrato Aditivado','Horas Aditivadas','Unidade Dona','Unidade Entrega','Tipo Servico','Metodo Cobranca','Cond. Pagamento','Empresa Faturamento','Tributacao','Fator Tributario','Aliquota (%)','Valor Bruto','Valor Liquido','Custo Total','Lucro','Markup (%)','Data Inicio','Data Fim','Criador','Data Criacao','Status','Num Contrato','Cod Projeto','Link PDF','CNPJ Cliente','Cod Cliente','Nome Cliente','Versao','Ativo','Protocolo','ID Base','Oportunidade','Proposta','Modalidade Projeto','Regra de Faturamento','Marcos de Entrega','Markup Global (%)','Despesas Gerais (R$)','Campos Extras']);
  _criarAbaHelper(ss, SHEETS_SIM.RECURSOS, ['ID Simulacao','Cargo','Horas','Valor Hora','Custo Total','Margem Linha (%)','Preco Venda Linha']);
  _criarAbaHelper(ss, SHEETS_SIM.ALIQUOTAS, ['Empresa','Fator','Aliquota (%)'], [['UNIDADE SAO PAULO',0.9075,9.25],['UNIDADE SUL',0.9075,9.25],['FILIAL VADU',0.9075,9.25],['UNIDADE SEGUROS',0.9075,9.25],['UNIDADE MINAS',0.9075,9.25]]);
  _criarAbaHelper(ss, SHEETS_SIM.PMO, ['ID Simulacao','Cliente','Projeto','Status','Responsavel PMO','Parecer','Data Aprovacao','Num Contrato','Cod Projeto','Data Criacao','Criador']);
  _criarAbaHelper(ss, SHEETS_SIM.CARGOS_RESULTADO, ['ID Simulacao','Cargo','Horas','Preco','VH Liquido']);
  return {ok:true, mensagem:'Abas do Simulador criadas!'};
}

function _criarAbaHelper(ss, nome, cabecalho, dados) {
  var sheet = ss.getSheetByName(nome);
  if (!sheet) {
    sheet = ss.insertSheet(nome);
    sheet.appendRow(cabecalho);
    formatarCabecalho(sheet, cabecalho.length);
    if (dados) dados.forEach(function(r){sheet.appendRow(r);});
    sheet.hideSheet();
    return;
  }
  // Migracao idempotente: aba ja existia (planilha real, dados anteriores a
  // esta funcionalidade) com menos colunas do que o cabecalho atual -
  // completa so as colunas que faltam, sem mexer nos dados ja gravados.
  var atual = sheet.getLastColumn();
  if (atual < cabecalho.length) {
    var faltantes = cabecalho.slice(atual);
    sheet.getRange(1, atual + 1, 1, faltantes.length).setValues([faltantes]);
    formatarCabecalho(sheet, cabecalho.length);
  }
}

// --- ALIQUOTAS ---
function getAliquotas() {
  // Sem CRUD proprio (so seedada uma vez no setup) - cache sem necessidade
  // de invalidacao em nenhum outro lugar.
  return _getComCacheDados('aliquotas', function () {
    var ss = getSS();
    var sheet = ss ? ss.getSheetByName(SHEETS_SIM.ALIQUOTAS) : null;
    if (!sheet) return [];
    var d = sheet.getDataRange().getValues();
    var r = [];
    for (var i=1;i<d.length;i++) {
      if(d[i][0]) r.push({empresa:d[i][0],fator:parseFloat(d[i][1])||1,aliquota:parseFloat(d[i][2])||0});
    }
    return r;
  });
}

function getAliquotaPorEmpresa(empresa) {
  var al = getAliquotas();
  for(var i=0;i<al.length;i++) if(al[i].empresa===empresa) return al[i];
  return {empresa:empresa,fator:1,aliquota:0};
}

// --- LISTAS DE OPCOES DO SIMULADOR (dropdowns do bloco "Dados Gerais") ---
// Persistidas como UM JSON na TB_PARAMETROS (chave LISTAS_SIMULADOR), via
// getParametro/setParametro (Codigo.js) - reaproveita o cache e a
// persistencia que ja existiam, sem precisar de aba nova.
var LISTAS_SIMULADOR_PADRAO = {
  tributacao: ['Bruto', 'Liquido'],
  tipoVenda: ['Banco de Horas', 'Implantação', 'Micro - Serviços', 'Customização'],
  metodoCobranca: ['Hora e Material', 'Preço Fixo', 'Micro - Serviço'],
  modalidadeProjeto: ['Banco de Horas Sem Cronograma', 'Banco de Horas Com Cronograma', 'Implantação', 'Micro - Serviço'],
  motivoCFP: ['02 - Horas Abertas', '03 - Horas Fechadas - Faturamento por Parcela', '13 - Horas Fechadas - Faturamento por Marco de Entrega', '20 - Horas Fechadas - Faturamento Unico'],
  condicaoPagamento: ['Sob Consumo', 'A Vista', 'Em Duas Parcelas', 'Em Três Parcelas', 'Em Quatro Parcelas', 'Em Cinco Parcelas', 'Em Seis Parcelas', 'Em Sete Parcelas', 'Em Oito Parcelas', 'Em Nove Parcelas', 'Em Dez Parcelas']
};

// Campos editaveis pelo "Cadastro Geral" (tela_recursos.html). Tributacao
// fica de fora: nao e uma lista de negocio, e um conceito fixo de calculo
// (Simulador.js compara a string exata "Bruto" na formula de precificacao).
var CAMPOS_LISTA_EDITAVEIS_SIM = ['metodoCobranca', 'modalidadeProjeto', 'tipoVenda', 'motivoCFP', 'condicaoPagamento'];

// Valores que nao podem ser excluidos: tem automacao amarrada ao texto exato
// em tela_simulador.html (aplicarMetodoCobrancaSim / _filtrarMotivoCfpPorMetodoSim
// / toggleMarcosEntregaSim). Excluir um desses silenciosamente quebraria essas
// automacoes sem erro nenhum aparecer - por isso o bloqueio aqui.
var VALORES_PROTEGIDOS_LISTA_SIM = {
  metodoCobranca: ['Hora e Material', 'Preço Fixo'],
  motivoCFP: ['02 - Horas Abertas']
};
function _opcaoListaSimProtegida(campo, valor) {
  var protegidos = VALORES_PROTEGIDOS_LISTA_SIM[campo] || [];
  if (protegidos.indexOf(valor) !== -1) return true;
  return campo === 'motivoCFP' && String(valor || '').indexOf('13 - Horas Fechadas') === 0;
}

function getListasSimulador() {
  var salvo = getParametro('LISTAS_SIMULADOR');
  var listas = salvo ? JSON.parse(salvo) : {};
  Object.keys(LISTAS_SIMULADOR_PADRAO).forEach(function (k) {
    if (!Array.isArray(listas[k]) || !listas[k].length) listas[k] = LISTAS_SIMULADOR_PADRAO[k];
  });
  return listas;
}

function _salvarListasSimulador(listas) {
  setParametro('LISTAS_SIMULADOR', JSON.stringify(listas));
}

/** Alimenta o "Cadastro Geral" (tela_recursos.html) com os campos editaveis e seus valores atuais. */
function getListasEditaveisSimulador() {
  try {
    var listas = getListasSimulador();
    var dados = {};
    CAMPOS_LISTA_EDITAVEIS_SIM.forEach(function (campo) { dados[campo] = listas[campo] || []; });
    return { ok: true, dados: dados, protegidos: VALORES_PROTEGIDOS_LISTA_SIM };
  } catch (e) {
    logErro('getListasEditaveisSimulador', e);
    return { ok: false, mensagem: e.message, dados: {} };
  }
}

/** Adiciona uma opcao nova a uma das listas editaveis do Simulador. */
function adicionarOpcaoListaSimulador(campo, valor) {
  try {
    if (CAMPOS_LISTA_EDITAVEIS_SIM.indexOf(campo) === -1) return { ok: false, mensagem: 'Campo inválido.' };
    var v = String(valor || '').trim();
    if (!v) return { ok: false, mensagem: 'Informe um valor.' };
    var listas = getListasSimulador();
    var lista = listas[campo] || [];
    var jaExiste = lista.some(function (x) { return String(x).trim().toLowerCase() === v.toLowerCase(); });
    if (jaExiste) return { ok: false, mensagem: 'Essa opção já existe nessa lista.' };
    lista.push(v);
    listas[campo] = lista;
    _salvarListasSimulador(listas);
    return { ok: true, mensagem: 'Opção adicionada.' };
  } catch (e) {
    logErro('adicionarOpcaoListaSimulador', e);
    return { ok: false, mensagem: e.message };
  }
}

/** Remove uma opcao de uma das listas editaveis do Simulador (bloqueia valores protegidos). */
function excluirOpcaoListaSimulador(campo, valor) {
  try {
    if (CAMPOS_LISTA_EDITAVEIS_SIM.indexOf(campo) === -1) return { ok: false, mensagem: 'Campo inválido.' };
    if (_opcaoListaSimProtegida(campo, valor)) {
      return { ok: false, mensagem: 'Esta opção não pode ser excluída: usada em automações do Simulador de Precificação.' };
    }
    var listas = getListasSimulador();
    var lista = listas[campo] || [];
    var idx = lista.indexOf(valor);
    if (idx === -1) return { ok: false, mensagem: 'Opção não encontrada.' };
    lista.splice(idx, 1);
    listas[campo] = lista;
    _salvarListasSimulador(listas);
    return { ok: true, mensagem: 'Opção excluída.' };
  } catch (e) {
    logErro('excluirOpcaoListaSimulador', e);
    return { ok: false, mensagem: e.message };
  }
}

// --- DADOS FORMULARIO ---
function getDadosSimulador() {
  try {
    var listas = getListasSimulador();
    var aliquotas = getAliquotas();
    var unidadesRes = getUnidades();
    var unidades = (unidadesRes && unidadesRes.ok) ? unidadesRes.dados.map(function(u){ return u.unidade || u.nome || String(u); }) : [];
    var cargosRes = getCargos();
    var cargos = (cargosRes && cargosRes.ok) ? cargosRes.dados : [];
    var cidadesRes = getCidades();
    var cidades = (cidadesRes && cidadesRes.ok) ? cidadesRes.dados : [];
    var camposRes = getCamposSimulador('Pontual');
    return {
      ok: true,
      listas: listas,
      aliquotas: aliquotas,
      unidades: Array.isArray(unidades) ? unidades : [],
      cargos: cargos,
      cidades: cidades,
      empresasFaturamento: cidades.map(function(c){ return c.cidade; }),
      camposConfig: (camposRes && camposRes.ok) ? camposRes.dados : []
    };
  } catch(e) {
    logErro('getDadosSimulador', e);
    return { ok: false, mensagem: e.message };
  }
}

// ============================================================
// SEGREGACAO POR CARGO — metodo "Hora e Material"
// ============================================================
// Regra central: nesse metodo NAO existe VH medio do projeto (preco total
// / horas totais). O cargo ja e, conceitualmente, o produto/linha de
// faturamento - cada cargo distinto lancado nas linhas de esforco vira
// automaticamente uma linha na segregacao, sem cadastro intermediario
// nenhum (nao ha entidade de "funcao" nem catalogo de produto neste
// sistema). Cada cargo tem seu proprio VH liquido de venda, calculado a
// partir dos seus proprios custos e margem - ver
// _calcularSegregacaoPorCargo. "Preco Fixo" continua com o VH medio
// diluido de sempre, sem passar por nada disso.

// Remove acento/caixa/espacos nas pontas pra comparar nomes de
// cargo/metodo vindos de fontes diferentes (cadastro x recurso lancado)
// sem falhar em silencio por causa de acento/maiusculas - mesmo criterio
// usado em tela_simulador.html (_normalizarTextoSim) e Recursos.js
// (aplicarDissidio).
function _normalizarChaveSim(s) {
  // Sem literal Unicode no regex de proposito (risco de mojibake ao editar
  // o arquivo) - filtra por faixa de codigo de caractere (0x0300-0x036F =
  // marcas diacriticas combinantes) em vez de /[̀-ͯ]/g. Mesmo criterio de
  // _normalizarTextoSim (tela_simulador.html).
  var semAcento = String(s == null ? '' : s).normalize('NFD').split('').filter(function (ch) {
    var codigo = ch.charCodeAt(0);
    return codigo < 0x0300 || codigo > 0x036F;
  }).join('');
  return semAcento.trim().toLowerCase();
}

function _ehHoraEMaterial(metodoCobranca) {
  return _normalizarChaveSim(metodoCobranca) === _normalizarChaveSim('Hora e Material');
}

// Horas quebradas (ex.: 0,5h, 0,33h): aceita virgula OU ponto como
// separador decimal - mesmo criterio do _horasParaFloat do front-end
// (tela_simulador.html). Nunca trunca fracao nenhuma, so normaliza o
// separador antes do parseFloat.
function _parseHorasSim(v) {
  var n = parseFloat(String(v == null ? '' : v).replace(',', '.'));
  return isNaN(n) ? 0 : n;
}

function _mapaCargosPorNome() {
  var res = getCargos();
  var mapa = {};
  (res && res.dados ? res.dados : []).forEach(function (c) {
    mapa[_normalizarChaveSim(c.cargo)] = c;
  });
  return mapa;
}

// Margem de uma linha de recurso: a Margem Especifica da linha e sempre a
// fonte (obrigatoria por linha no metodo Hora e Material - ver
// _validarSimulacao). markupGlobalPct nao e mais usado como fallback; o
// parametro so continua aqui por compatibilidade de assinatura (simulacoes
// antigas ainda tem a coluna Markup Global preenchida, mas a migracao ja
// preenche a margem de cada linha ao carregar - ver getDetalheSimulacao).
// Lanca erro claro se a linha nao tiver margem - nunca cai em 0% silenciosamente.
function _resolverMargemLinha(margemLinha, markupGlobalPct) {
  function pct(v) {
    if (v === '' || v === null || v === undefined) return null;
    var n = parseFloat(v);
    return isNaN(n) ? null : n / 100;
  }
  var m = pct(margemLinha);
  if (m === null) throw new Error('Nenhuma margem definida para esta linha (Margem Específica é obrigatória no método Hora e Material).');
  if (m >= 1) throw new Error('Margem inválida: deve ser menor que 100%.');
  return m;
}

/**
 * Calcula, para o metodo Hora e Material, o preco de venda de cada linha
 * de recurso e a segregacao por Cargo - a UNICA taxa horaria valida nesse
 * metodo (nao existe VH medio do projeto aqui). O cargo e a propria chave
 * de agregacao (nao ha mapeamento pra nenhuma outra entidade). Funcao
 * pura, sem dependencia de SpreadsheetApp/etc.
 *
 * @param {Array}  recursos        [{cargo, horas, margemLinha?}, ...]
 * @param {Object} cargosPorNome   ver _mapaCargosPorNome()
 * @param {Number} markupGlobalPct Legado (Markup Global do Projeto %); nao e mais usado no calculo, mantido so por compatibilidade de assinatura - ver _resolverMargemLinha
 * @returns {{linhas:Array, porCargo:Array}}
 */
function _calcularSegregacaoPorCargo(recursos, cargosPorNome, markupGlobalPct) {
  recursos = recursos || [];

  var linhas = recursos.map(function (r) {
    var nomeCargo = String(r.cargo || '').trim();
    if (!nomeCargo) throw new Error('Linha de esforço sem Cargo preenchido.');
    var cargoInfo = cargosPorNome[_normalizarChaveSim(nomeCargo)];
    if (!cargoInfo) throw new Error('Cargo não cadastrado: "' + nomeCargo + '".');

    var horas = _parseHorasSim(r.horas);
    var custoHora = parseFloat(cargoInfo.custoHora) || 0;
    var custoLinha = horas * custoHora;
    var margem = _resolverMargemLinha(r.margemLinha, markupGlobalPct);
    var precoLinha = custoLinha / (1 - margem);

    return { cargo: nomeCargo, horas: horas, custoHora: custoHora, custoLinha: custoLinha, margem: margem, precoLinha: precoLinha };
  });

  var grupos = {};
  var ordem = [];
  linhas.forEach(function (l) {
    var chave = _normalizarChaveSim(l.cargo);
    if (!grupos[chave]) { grupos[chave] = { cargo: l.cargo, horas: 0, precoBase: 0 }; ordem.push(chave); }
    grupos[chave].horas += l.horas;
    grupos[chave].precoBase += l.precoLinha;
  });

  var porCargo = ordem
    .map(function (chave) { return grupos[chave]; })
    .filter(function (g) { return g.horas > 0; }) // cargos sem horas nao aparecem, sem risco de divisao por zero
    .map(function (g) {
      var horasArred = Math.ceil(g.horas * 2) / 2; // arredonda so o agregado, em incrementos de 0,5h
      var vhLiquido = horasArred > 0 ? g.precoBase / horasArred : 0; // taxa nunca arredondada, so a exibicao
      return { cargo: g.cargo, horas: horasArred, preco: g.precoBase, vhLiquido: vhLiquido };
    });

  return { linhas: linhas, porCargo: porCargo };
}

// --- SALVAR SIMULACAO ---
function salvarSimulacao(dados) {
  return withLock(function () { return _salvarSimulacaoImpl(dados); });
}

function _salvarSimulacaoImpl(dados) {
  try {
    _validarSimulacao(dados);
    var sheet = getSheet(SHEETS_SIM.SIMULADOR);
    if (!sheet) { criarAbasSimulador(); sheet = getSheet(SHEETS_SIM.SIMULADOR); }
      var _idInfo = _gerarIdSimulacao(dados);
      var idSim = _idInfo.idSim;
      var idBase = _idInfo.idBase;
      var versaoSim = _idInfo.versao;
      var protocoloSim = _idInfo.protocolo;
    var agora  = new Date();
    // Identificacao: identidade nativa da conta Google (sem tela de login
    // neste projeto). Quando implantado no Apps Script da organizacao,
    // Session.getActiveUser() resolve o usuario logado automaticamente.
    var criador= dados.analista || getEmailUsuario();
    var aliq   = getAliquotaPorEmpresa(dados.empresaFaturamento);
    var fatorEfetivo = (dados.fator!==undefined && dados.fator!==null && dados.fator!=='' && !isNaN(parseFloat(dados.fator))) ? parseFloat(dados.fator) : aliq.fator;
    // Bruto e Liquido sempre relacionados pelo fator, nos dois sentidos -
    // mesma logica do preview ao vivo (calcularMarkupSim em tela_simulador.
    // html), que ja fazia essa conta certa; aqui so espelhava o valor
    // digitado nos dois campos quando a tributacao era "Liquido".
    //
    // Hora e Material: NAO existe VH medio do projeto - o "Preco de Venda"
    // e a SOMA dos cargos segregados (nao o valor digitado pelo cliente,
    // que e so um preview client-side da mesma conta; o backend recalcula
    // aqui pra ser a fonte unica de verdade, sem confiar em aritmetica do
    // navegador).
    var segregacaoPorCargo = null;
    var valorDigitado;
    if (_ehHoraEMaterial(dados.metodoCobranca)) {
      segregacaoPorCargo = _calcularSegregacaoPorCargo(
        dados.recursos, _mapaCargosPorNome(),
        dados.markupGlobal
      );
      valorDigitado = segregacaoPorCargo.porCargo.reduce(function (s, c) { return s + c.preco; }, 0);
    } else {
      valorDigitado = parseFloat(dados.valorVenda)||0;
    }
    var bruto, liquido;
    if (dados.tributacao==="Bruto") {
      bruto = valorDigitado;
      liquido = bruto*fatorEfetivo;
    } else {
      liquido = valorDigitado;
      bruto = fatorEfetivo>0 ? liquido/fatorEfetivo : liquido;
    }
    var custo  = parseFloat(dados.custoTotal)||0;
    var lucro  = liquido - custo;
    var markup = liquido>0 ? ((lucro/liquido)*100) : 0;
    var linha  = new Array(NUM_COLUNAS_SIM).fill("");
    linha[COL_SIM.ID-1]=idSim;
      linha[COL_SIM.VERSAO-1] = versaoSim;
      linha[COL_SIM.ATIVO-1] = true;
      linha[COL_SIM.PROTOCOLO-1] = protocoloSim;
      linha[COL_SIM.ID_BASE-1] = idBase;
    linha[COL_SIM.CLIENTE-1]=dados.nomeCliente||"";
    linha[COL_SIM.PROJETO-1]=dados.nomeProjeto||"";
    linha[COL_SIM.STAFF-1]=dados.staff||"";
    linha[COL_SIM.HEAD-1]=dados.head||"";
    linha[COL_SIM.GPP-1]=dados.gpp||"";
    linha[COL_SIM.UNIDADE_DONA-1]=dados.unidadeDona||"";
    linha[COL_SIM.UNIDADE_ENTREGA-1]=dados.unidadeEntrega||"";
    linha[COL_SIM.TIPO_SERVICO-1]=dados.tipoServico||"";
    linha[COL_SIM.METODO_COBRANCA-1]=dados.metodoCobranca||"";
    linha[COL_SIM.COND_PAGAMENTO-1]=dados.condicaoPagamento||"";
    linha[COL_SIM.EMPRESA_FAT-1]=dados.empresaFaturamento||"";
    linha[COL_SIM.TRIBUTACAO-1]=dados.tributacao||"";
    linha[COL_SIM.FATOR_TRIB-1]=fatorEfetivo;
    linha[COL_SIM.ALIQUOTA-1]=aliq.aliquota;
    linha[COL_SIM.VALOR_BRUTO-1]=bruto;
    linha[COL_SIM.VALOR_LIQUIDO-1]=liquido;
    linha[COL_SIM.CUSTO_TOTAL-1]=custo;
    linha[COL_SIM.LUCRO-1]=lucro;
    linha[COL_SIM.MARKUP-1]=markup;
    linha[COL_SIM.DATA_INICIO-1]=dados.dataInicio||"";
    linha[COL_SIM.DATA_FIM-1]=dados.dataFim||"";
    linha[COL_SIM.CRIADOR-1]=criador;
    linha[COL_SIM.DATA_CRIACAO-1]=agora;
    linha[COL_SIM.STATUS-1]="ATIVO";
    linha[COL_SIM.NUM_CONTRATO-1]="";
    linha[COL_SIM.COD_PROJETO-1]="";
    linha[COL_SIM.LINK_PDF-1]="";
    linha[COL_SIM.CNPJ_CLIENTE-1]=dados.cnpjCliente||"";
    linha[COL_SIM.COD_CLIENTE-1]=dados.codCliente||"";
    linha[COL_SIM.NOME_CLIENTE-1]=dados.nomeCliente||"";
    linha[COL_SIM.OPORTUNIDADE-1]=dados.oportunidade||"";
    linha[COL_SIM.PROPOSTA-1]=dados.proposta||"";
    linha[COL_SIM.MODALIDADE_PROJETO-1]=dados.modalidadeDoProjeto||"";
    linha[COL_SIM.REGRA_FATURAMENTO-1]=dados.regraDeFaturamento||"";
    linha[COL_SIM.MARCOS_ENTREGA-1]=dados.marcosEntrega||"";
    linha[COL_SIM.E_ADITIVO-1]=dados.eAditivo?'SIM':'NAO';
    linha[COL_SIM.CONTRATO_ADITIVADO-1]=dados.eAditivo?(dados.contratoAditivado||''):'';
    linha[COL_SIM.HORAS_ADITIVADAS-1]=dados.eAditivo?(parseFloat(dados.horasAditivadas)||0):0;
    linha[COL_SIM.MARKUP_GLOBAL-1]=(dados.markupGlobal===''||dados.markupGlobal===undefined||dados.markupGlobal===null)?'':parseFloat(dados.markupGlobal);
    linha[COL_SIM.DESPESAS_GERAIS-1]=parseFloat(dados.despesasGerais)||0;
    linha[COL_SIM.CAMPOS_EXTRAS-1]=JSON.stringify(dados.camposExtras||{});
      // Inativar versoes anteriores da mesma precificacao (preserva historico)
      if(versaoSim>1){
        var _ult=sheet.getLastRow();
        if(_ult>1){
          var _vals=sheet.getRange(2,1,_ult-1,38).getValues();
          for(var _i=0;_i<_vals.length;_i++){
            if((_vals[_i][COL_SIM.ID_BASE-1]||'').toString()===idBase && _vals[_i][COL_SIM.ATIVO-1]===true){
              sheet.getRange(_i+2,COL_SIM.ATIVO).setValue(false);
            }
          }
        }
      }
    sheet.appendRow(linha);
    if (dados.recursos&&dados.recursos.length>0) _salvarRecursosSimulacao(idSim,dados.recursos, segregacaoPorCargo ? segregacaoPorCargo.linhas : null);
    if (segregacaoPorCargo) _salvarSegregacaoPorCargo(idSim, segregacaoPorCargo.porCargo);
    _criarRegistroPMO(idSim,dados,criador,agora);
      // PDF: gerado no front-end a partir da CAPTURA da tela (html2canvas)
      // e enviado via gerarPdfSimulacao(idSim, imagemBase64). Nao gerar aqui.
      return {
        ok: true,
        idSim: idSim, idBase: idBase, versao: versaoSim, protocolo: protocoloSim,
        mensagem: "Simulacao salva com sucesso! Protocolo: " + idSim
      };
  } catch(e) {
    logErro('salvarSimulacao',e);
    return {ok:false,mensagem:e.message};
  }
}
// linhasCalc (opcional): saida de _calcularSegregacaoPorCargo(...).linhas,
// na MESMA ordem de "recursos" - so vem preenchido no metodo Hora e
// Material (Preco Fixo grava Margem Linha/Preco Venda em branco).
function _salvarRecursosSimulacao(idSim,recursos,linhasCalc) {
  var sheet=getSheet(SHEETS_SIM.RECURSOS);
  if(!sheet) return;
  recursos.forEach(function(r,i) {
    var horas = _parseHorasSim(r.horas);
    var ct=horas*(parseFloat(r.valorHora)||0);
    var calc = linhasCalc ? linhasCalc[i] : null;
    var margemLinha = (r.margemLinha===''||r.margemLinha===undefined||r.margemLinha===null) ? '' : parseFloat(r.margemLinha);
    sheet.appendRow([
      idSim, r.cargo||"", horas, parseFloat(r.valorHora)||0, ct,
      margemLinha, calc ? calc.precoLinha : ''
    ]);
  });
}

// Grava a tabela de saida/faturamento por Cargo (metodo Hora e Material) -
// snapshot estavel mesmo que o custo/hora do cargo mude depois no cadastro.
function _salvarSegregacaoPorCargo(idSim, porCargo) {
  var sheet = getSheet(SHEETS_SIM.CARGOS_RESULTADO);
  if (!sheet || !porCargo) return;
  porCargo.forEach(function (c) {
    sheet.appendRow([idSim, c.cargo, c.horas, c.preco, c.vhLiquido]);
  });
}

// Registro em PMO_APROVACOES: aqui NAO significa "aguardando aprovacao" (nao
// existe aprovacao neste projeto) — e so o historico de submissao que
// alimenta o Painel de Simulacoes. Status fica sempre ATIVO.
function _criarRegistroPMO(idSim,dados,criador,agora) {
  var sheet=getSheet(SHEETS_SIM.PMO);
  if(!sheet) return;
  sheet.appendRow([idSim,dados.nomeCliente||"",dados.nomeProjeto||"","ATIVO","","","","","",agora,criador]);
}

function _gerarIdSimulacao(dados){
  // Versionamento: ID-000001-N (sequencial-versao). Nao sobrescreve versoes anteriores.
  var sheet=getSheet(SHEETS_SIM.SIMULADOR);
  if(!sheet){criarAbasSimulador();sheet=getSheet(SHEETS_SIM.SIMULADOR);}
  var ultima=sheet.getLastRow();
  var cli=(dados.nomeCliente||dados.cliente||'').toString().trim().toUpperCase();
  var proj=(dados.nomeProjeto||dados.projeto||'').toString().trim().toUpperCase();
  var idBase=null, maxSeq=0;
  if(ultima>1){
    var rng=sheet.getRange(2,1,ultima-1,38).getValues();
    for(var i=0;i<rng.length;i++){
      var r=rng[i];
      var rBase=(r[COL_SIM.ID_BASE-1]||'').toString();
      var rCli=(r[COL_SIM.NOME_CLIENTE-1]||r[COL_SIM.CLIENTE-1]||'').toString().trim().toUpperCase();
      var rProj=(r[COL_SIM.PROJETO-1]||'').toString().trim().toUpperCase();
      var mm=rBase.match(/ID-(\d+)/);
      if(mm){var seq=parseInt(mm[1],10); if(seq>maxSeq) maxSeq=seq;}
      if(rCli===cli && rProj===proj && rBase && !idBase){ idBase=rBase; }
    }
  }
  var versao;
  if(idBase){
    var maxVer=0;
    var rng2=sheet.getRange(2,1,Math.max(ultima-1,1),38).getValues();
    for(var j=0;j<rng2.length;j++){
      if((rng2[j][COL_SIM.ID_BASE-1]||'').toString()===idBase){
        var v=parseInt(rng2[j][COL_SIM.VERSAO-1],10)||0; if(v>maxVer) maxVer=v;
      }
    }
    versao=maxVer+1;
  } else {
    var nextSeq=maxSeq+1;
    var pad=('000000'+nextSeq).slice(-6);
    idBase='ID-'+pad;
    versao=1;
  }
  var idSim=idBase+'-'+versao;
  return {idSim:idSim, idBase:idBase, versao:versao, protocolo:idSim};
}

// Mapa chave->campo configurado (Cadastro > Campos do Simulador), usado só
// para (a) resolver o rótulo atual na mensagem de erro e (b) pular a
// obrigatoriedade de um campo que o admin ocultou (Ativo=false) - a lista de
// QUAIS chaves são obrigatórias continua fixa em código (regra de negócio,
// não configurável), só o texto/o "está ativo?" vêm do cadastro.
function _mapaCamposSimuladorPorChave(simulador) {
  var res = getCamposSimulador(simulador);
  var mapa = {};
  (res && res.dados ? res.dados : []).forEach(function (c) { mapa[c.chave] = c; });
  return mapa;
}

function _validarSimulacao(dados) {
  var mapaCampos = _mapaCamposSimuladorPorChave('Pontual');
  var obrig=[['codCliente','Conta (Cod. Cliente)'],['nomeCliente','Cliente'],['cnpjCliente','CNPJ do Cliente'],['oportunidade','Oportunidade'],['proposta','Proposta'],['nomeProjeto','Nome do Projeto'],['staff','STAFF'],['head','HEAD'],['gpp','GPP'],['unidadeDona','Unidade Dona'],['metodoCobranca','Metodo de Cobranca'],['empresaFaturamento','Empresa de Faturamento'],['valorVenda','Preco de Venda']];
  obrig.forEach(function(p){
    var campo = mapaCampos[p[0]];
    if (campo && campo.ativo === false) return; // campo oculto pelo admin - nao bloqueia o salvamento
    var rotulo = (campo && campo.rotulo) ? campo.rotulo : p[1];
    if(!dados[p[0]]) throw new Error("Campo obrigatorio: "+rotulo);
  });
  if(!dados.recursos||dados.recursos.length===0) throw new Error("Adicione pelo menos um recurso.");
  // Horas quebradas sao permitidas (ex.: 0,5h, 0,33h) - so nao aceita
  // negativo nem valor nao numerico. _parseHorasSim aceita virgula OU
  // ponto como separador decimal, caso a linha chegue aqui sem passar
  // pela normalizacao da tela (_horasParaFloat em tela_simulador.html).
  dados.recursos.forEach(function (r, i) {
    var horasBrutas = String(r.horas == null ? '' : r.horas).trim();
    var h = _parseHorasSim(horasBrutas);
    if (horasBrutas === '' || isNaN(parseFloat(horasBrutas.replace(',', '.'))) || h < 0) {
      throw new Error('Horas inválidas na linha ' + (i + 1) + ' (cargo "' + (r.cargo || '') + '"): informe um valor numérico maior ou igual a zero.');
    }
  });
  if(String(dados.regraDeFaturamento||'').indexOf('13 - Horas Fechadas')===0 && !String(dados.marcosEntrega||'').trim()) {
    var campoMarcos = mapaCampos['marcosEntrega'];
    throw new Error("Campo obrigatorio: "+((campoMarcos && campoMarcos.rotulo) ? campoMarcos.rotulo : 'Descricao dos Marcos de Entrega'));
  }
  // Hora e Material: sem VH medio do projeto e sem fallback de margem -
  // TODO recurso precisa da propria Margem Especifica (%). Ver
  // _resolverMargemLinha/_calcularSegregacaoPorCargo.
  if (_ehHoraEMaterial(dados.metodoCobranca)) {
    dados.recursos.forEach(function (r, i) {
      var raw = String(r.margemLinha == null ? '' : r.margemLinha).replace(',', '.').trim();
      var m = parseFloat(raw);
      if (raw === '' || isNaN(m) || m < 0 || m > 99.99) {
        throw new Error('Margem Específica (%) inválida na linha ' + (i + 1) + ' (cargo "' + (r.cargo || '') + '"): informe um valor entre 0 e 99,99.');
      }
    });
  }
}

// Verdadeiro se o usuario atual pode ver/editar/gerar PDF desta simulacao:
// administrador (link Administrador, ver Codigo.js) sempre pode; qualquer
// outra pessoa (link Aberto) so pode se foi quem criou.
function _podeAcessarSimulacao(sim) {
  if (!sim) return false;
  if (usuarioEhAdministrador()) return true;
  var meuEmail = String(getEmailUsuario() || '').toLowerCase();
  return !!meuEmail && String(sim.criador || '').toLowerCase() === meuEmail;
}

// --- LISTAR SIMULACOES ---
function listarSimulacoes(filtros) {
  try {
    filtros=filtros||{};
    var sheet=getSheet(SHEETS_SIM.SIMULADOR);
    if(!sheet) return {ok:true,dados:[]};
    var d=sheet.getDataRange().getValues();
    var result=[];
    var _hdr = (d.length>0 && String(d[0][COL_SIM.ID-1]).indexOf('ID-')!==0) ? 1 : 0;
    // Link Aberto: cada pessoa so ve as proprias precificacoes. Link
    // Administrador ve tudo. Ver usuarioEhAdministrador() em Codigo.js.
    var _admin = usuarioEhAdministrador();
    var _meuEmail = String(getEmailUsuario() || '').toLowerCase();
    for(var i=_hdr;i<d.length;i++) {
      if(!d[i][COL_SIM.ID-1]) continue;
      var item=_rowToSimulacao(d[i]);
      if(!_admin && String(item.criador||'').toLowerCase()!==_meuEmail) continue;
      if(filtros.status&&filtros.status!=="TODOS"&&item.status!==filtros.status) continue;
      if(filtros.busca) {
        var b=filtros.busca.toLowerCase();
        var _idTxt=String(item.protocolo||item.id||'').toLowerCase();
        if(!item.cliente.toLowerCase().includes(b)&&!item.projeto.toLowerCase().includes(b)&&!_idTxt.includes(b)) continue;
      }
      result.push(item);
    }
    result.reverse();
    // Sanitiza antes de devolver pelo google.script.run: se algum campo (ex.:
    // Date de uma celula, valor numerico invalido) nao serializar 100% limpo,
    // o canal do Apps Script quebra silenciosamente e devolve null pro
    // navegador, mesmo a funcao tendo rodado certa no servidor (nao acontece
    // no teste local porque o RPC local ja passa tudo por JSON.stringify de
    // qualquer forma). JSON.parse(JSON.stringify(...)) forca tudo a virar
    // tipos 100% seguros (Date vira string ISO, etc.) antes de cruzar a
    // fronteira servidor->cliente.
    return JSON.parse(JSON.stringify({ok:true,dados:result}));
  } catch(e) {
    logErro('listarSimulacoes',e);
    return {ok:false,mensagem:e.message,dados:[]};
  }
}

// Igual a getDetalheSimulacao, mas com checagem de dono - usada pelo botao
// "Editar" do Painel de Simulacoes (getDetalheSimulacao "cru" continua sem
// checagem porque tambem alimenta a pagina de verificacao do QR, que
// precisa ficar aberta pra quem tiver o link, mesmo sem ser o dono).
function getDetalheSimulacaoParaEdicao(idSim) {
  try {
    var det = getDetalheSimulacao(idSim);
    if (!det.ok) return det;
    if (!_podeAcessarSimulacao(det.simulacao)) {
      return { ok: false, mensagem: 'Você não tem permissão para editar esta precificação.' };
    }
    // Sanitiza pro google.script.run (ver comentario em listarSimulacoes) -
    // "simulacao" tem campos Date que podem quebrar a serializacao.
    return JSON.parse(JSON.stringify(det));
  } catch (e) {
    logErro('getDetalheSimulacaoParaEdicao', e);
    return { ok: false, mensagem: e.message };
  }
}
// Acha a linha de um idSim SEM ler a planilha inteira: TextFinder busca so
// na coluna ID, no lado do Google (bem mais rapido que getDataRange() +
// loop em JS, que traz TODAS as 43 colunas de TODAS as linhas so pra achar
// uma). Retorna o numero da linha (1-based) ou -1 se nao encontrar.
function _acharLinhaSimulacao(sheet, idSim) {
  var last = sheet.getLastRow();
  if (last < 2) return -1;
  var colunaId = sheet.getRange(2, COL_SIM.ID, last - 1, 1);
  var match = colunaId.createTextFinder(String(idSim)).matchEntireCell(true).findNext();
  return match ? match.getRow() : -1;
}

function getDetalheSimulacao(idSim) {
  try {
    var sheet=getSheet(SHEETS_SIM.SIMULADOR);
    if(!sheet) return {ok:false,mensagem:"Planilha nao encontrada."};
    var linha = _acharLinhaSimulacao(sheet, idSim);
    if (linha === -1) return {ok:false,mensagem:"Simulacao nao encontrada."};
    var row = sheet.getRange(linha, 1, 1, NUM_COLUNAS_SIM).getValues()[0];
    var sim = _rowToSimulacao(row);
    sim.recursos=getRecursosSimulacao(idSim);
    // Migracao/compatibilidade: simulacoes salvas ANTES da Margem Especifica
    // virar obrigatoria por linha podem ter markupGlobal preenchido e linhas
    // de recurso sem margem propria. Preenche essas linhas com o markupGlobal
    // salvo, so em memoria (nao reescreve a planilha), pra a simulacao
    // continuar abrindo/editavel no modelo novo sem quebrar.
    if (_ehHoraEMaterial(sim.metodoCobranca)) {
      var _mgLegado = sim.markupGlobal;
      if (_mgLegado!==''&&_mgLegado!==null&&_mgLegado!==undefined&&!isNaN(parseFloat(_mgLegado))) {
        sim.recursos.forEach(function (r) {
          if (r.margemLinha===''||r.margemLinha===null||r.margemLinha===undefined) {
            r.margemLinha = parseFloat(_mgLegado);
          }
        });
      }
    }
    sim.segregacaoPorCargo=getSegregacaoPorCargoSimulacao(idSim);
    return {ok:true,simulacao:sim};
  } catch(e) {
    logErro('getDetalheSimulacao',e);
    return {ok:false,mensagem:e.message};
  }
}

function getRecursosSimulacao(idSim) {
  var sheet=getSheet(SHEETS_SIM.RECURSOS);
  if(!sheet) return [];
  var d=sheet.getDataRange().getValues();
  var r=[];
  for(var i=1;i<d.length;i++) {
    if(d[i][COL_SIMREC.ID_SIM-1]===idSim) {
      r.push({
        cargo:d[i][COL_SIMREC.CARGO-1],horas:d[i][COL_SIMREC.HORAS-1],valorHora:d[i][COL_SIMREC.VALOR_H-1],custoTotal:d[i][COL_SIMREC.CUSTO_TOTAL-1],
        margemLinha:d[i][COL_SIMREC.MARGEM_LINHA-1]||'',precoVendaLinha:d[i][COL_SIMREC.PRECO_VENDA-1]||''
      });
    }
  }
  return r;
}

// Tabela de saida/faturamento por Cargo (metodo Hora e Material) - alimenta
// o Painel de Simulacoes / PDF / pagina de verificacao do QR com o mesmo
// snapshot gravado no salvamento (ver _salvarSegregacaoPorCargo).
// Simulacoes em Preco Fixo nunca tem linhas aqui.
function getSegregacaoPorCargoSimulacao(idSim) {
  var sheet = getSheet(SHEETS_SIM.CARGOS_RESULTADO);
  if (!sheet) return [];
  var d = sheet.getDataRange().getValues();
  var r = [];
  for (var i = 1; i < d.length; i++) {
    if (d[i][COL_SIMCARGO.ID_SIM-1] === idSim) {
      r.push({
        cargo:d[i][COL_SIMCARGO.CARGO-1],
        horas:d[i][COL_SIMCARGO.HORAS-1], preco:d[i][COL_SIMCARGO.PRECO-1], vhLiquido:d[i][COL_SIMCARGO.VH_LIQUIDO-1]
      });
    }
  }
  return r;
}

// Estagio/percentual do fluxo, derivados do Status (sem coluna nova na planilha).
// Usado pela coluna "Workflow" (barra de progresso) do Painel de Simulacoes.
// Neste projeto o status praticamente so assume "ATIVO" (nao ha mais
// aprovacao/reprovacao) — a verificacao de autenticidade e feita pelo OCR
// (OcrFraudeService.js), que grava seu proprio historico em OCR_AUDITORIA.
function _workflowFromStatus(status, ativo) {
  var st = String(status || '').trim().toUpperCase();
  if (st.indexOf('RASCUNHO') >= 0) return { estagio: 'Rascunho', percentual: 15 };
  return { estagio: ativo ? 'Simulação Criada' : 'Inativa (versão anterior)', percentual: ativo ? 100 : 10 };
}

function _rowToSimulacao(row) {
  var _ativo = (row[COL_SIM.ATIVO-1]===true||row[COL_SIM.ATIVO-1]==='true'||row[COL_SIM.ATIVO-1]==='TRUE');
  return {
    id:row[COL_SIM.ID-1],cliente:row[COL_SIM.CLIENTE-1],projeto:row[COL_SIM.PROJETO-1],
    staff:row[COL_SIM.STAFF-1],head:row[COL_SIM.HEAD-1],gpp:row[COL_SIM.GPP-1],eAditivo:(String(row[COL_SIM.E_ADITIVO-1]||'').toUpperCase()==='SIM'),contratoAditivado:row[COL_SIM.CONTRATO_ADITIVADO-1]||'',horasAditivadas:parseFloat(row[COL_SIM.HORAS_ADITIVADAS-1])||0,
    unidadeDona:row[COL_SIM.UNIDADE_DONA-1],unidadeEntrega:row[COL_SIM.UNIDADE_ENTREGA-1],
    tipoServico:row[COL_SIM.TIPO_SERVICO-1],metodoCobranca:row[COL_SIM.METODO_COBRANCA-1],
    condicaoPagamento:row[COL_SIM.COND_PAGAMENTO-1],empresaFaturamento:row[COL_SIM.EMPRESA_FAT-1],
    tributacao:row[COL_SIM.TRIBUTACAO-1],fatorTrib:row[COL_SIM.FATOR_TRIB-1],aliquota:row[COL_SIM.ALIQUOTA-1],
    valorBruto:row[COL_SIM.VALOR_BRUTO-1],valorLiquido:row[COL_SIM.VALOR_LIQUIDO-1],
    custoTotal:row[COL_SIM.CUSTO_TOTAL-1],lucro:row[COL_SIM.LUCRO-1],markup:row[COL_SIM.MARKUP-1],
    dataInicio:row[COL_SIM.DATA_INICIO-1],dataFim:row[COL_SIM.DATA_FIM-1],
    criador:row[COL_SIM.CRIADOR-1],dataCriacao:row[COL_SIM.DATA_CRIACAO-1],
    status:row[COL_SIM.STATUS-1],
    linkPdf:row[COL_SIM.LINK_PDF-1],
    cnpjCliente:row[COL_SIM.CNPJ_CLIENTE-1],codCliente:row[COL_SIM.COD_CLIENTE-1],nomeCliente:row[COL_SIM.NOME_CLIENTE-1], versao:row[COL_SIM.VERSAO-1], ativo:_ativo, protocolo:(row[COL_SIM.PROTOCOLO-1]||row[COL_SIM.ID-1]), idBase:row[COL_SIM.ID_BASE-1],
    oportunidade:row[COL_SIM.OPORTUNIDADE-1]||'',proposta:row[COL_SIM.PROPOSTA-1]||'',
    modalidadeDoProjeto:row[COL_SIM.MODALIDADE_PROJETO-1]||'',regraDeFaturamento:row[COL_SIM.REGRA_FATURAMENTO-1]||'',
    marcosEntrega:row[COL_SIM.MARCOS_ENTREGA-1]||'',
    markupGlobal:row[COL_SIM.MARKUP_GLOBAL-1],despesasGerais:row[COL_SIM.DESPESAS_GERAIS-1]||0,
    camposExtras:_parseJsonSeguro(row[COL_SIM.CAMPOS_EXTRAS-1]),
    workflow:_workflowFromStatus(row[COL_SIM.STATUS-1], _ativo),
    tipo:'projeto'
  };
}

// Simulacoes salvas antes da coluna "Campos Extras" existir tem essa celula
// vazia - JSON.parse('') estoura excecao, entao sempre cai no fallback {}.
function _parseJsonSeguro(str) {
  try { return str ? JSON.parse(str) : {}; } catch (e) { return {}; }
}

// --- QR CODE: link de verificacao (Web App) ---
// O QR aponta para a propria URL do Web App com ?verificar=ID. Ao ser
// escaneado, doGet() (Codigo.js) reconhece esse parametro e devolve a MESMA
// visualizacao usada no PDF/"Ver" do Painel de Simulacoes - dados oficiais
// direto da planilha, sem precisar abrir o Drive (a pasta "Precificacoes"
// fica trancada, so para auditoria interna). Diferente do payload
// autocontido anterior, isso exige que o Web App esteja publicado e
// acessivel no momento da leitura (nao funciona 100% offline).
function _montarUrlVerificacaoSim(idSim) {
  var base = _urlWebAppCorrigidaSim();
  return base + (base.indexOf('?') === -1 ? '?' : '&') + 'verificar=' + encodeURIComponent(idSim);
}

// ScriptApp.getService().getUrl() devolve a URL "curta"
// (script.google.com/macros/s/ID/exec), que NAO abre numa implantacao
// restrita ao dominio (webapp.access=DOMAIN no appsscript.json) - da
// "Nao foi possivel abrir o arquivo" no Drive (ja vimos esse erro na
// implantacao real). A forma que funciona tem o dominio no caminho:
// script.google.com/a/macros/SEUDOMINIO.com/s/ID/exec. Insere esse prefixo
// usando o dominio do e-mail de quem esta acessando.
function _urlWebAppCorrigidaSim() {
  var base = ScriptApp.getService().getUrl() || '';
  var prefixo = 'https://script.google.com/macros/';
  if (base.indexOf(prefixo) !== 0) return base; // formato inesperado (ex.: local dev) - devolve como veio
  var email = getEmailUsuario() || '';
  var dominio = email.indexOf('@') !== -1 ? email.split('@')[1] : '';
  if (!dominio) return base; // sem e-mail disponivel - devolve como veio, melhor que quebrar
  return base.replace(prefixo, 'https://script.google.com/a/macros/' + dominio + '/');
}

/** Hash SHA-256 (hex) dos campos-chave de uma precificacao — usado no QR e recalculado pelo OCR. */
function _hashCamposSim(campos) {
  var texto = campos.join('|');
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xFF).toString(16)).slice(-2); }).join('');
}

// Gera o QR Code via servico externo (api.qrserver.com) e devolve como
// marcacao <svg>...</svg> pronta pra embutir DIRETO no HTML (nao como
// imagem/data-URI). O conversor HTML->PDF do Apps Script (Utilities.Blob.
// getAs('application/pdf')) nao renderiza com confianca <img src="data:...">
// - a imagem simplesmente some no PDF gerado, mesmo presente no HTML/
// visualizacao em tela (que usa o navegador de verdade e nao tem esse
// problema). SVG inline e so XML dentro do proprio HTML, sem esse
// problema. Redimensiona pra <?=largura?>x<?=largura?> via viewBox
// (o SVG que a API devolve nao tem viewBox, so width/height fixos).
// Falha graciosamente (retorna '') se o servico estiver fora do ar - nunca
// deve quebrar a geracao do PDF.
function _gerarQrCodeSvgSim(texto, largura) {
  try {
    if (!texto) return '';
    largura = largura || 72;
    var url = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=0&format=svg&data=' + encodeURIComponent(texto);
    var resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (resp.getResponseCode() !== 200) return '';
    var svg = resp.getContentText();
    if (!svg || svg.indexOf('<svg') === -1) return '';
    // A tag <svg> da qrserver.com nao vem com viewBox, so width/height fixos
    // - troca os dois pelo tamanho de exibicao desejado e adiciona um
    // viewBox com as dimensoes ORIGINAIS, pra escalar o conteudo em vez de
    // cortar. svg.indexOf(...)===0 nao funciona aqui: o texto comeca com a
    // declaracao "<?xml ...?>" ANTES da tag <svg>, entao a tag nunca esta
    // na posicao 0 - por isso um replace simples, sem checar posicao.
    var mAbertura = svg.match(/<svg\b[^>]*>/);
    if (mAbertura) {
      var mDim = mAbertura[0].match(/width="(\d+)"[^>]*height="(\d+)"/);
      if (mDim) {
        var novaAbertura = '<svg xmlns="http://www.w3.org/2000/svg" width="' + largura + '" height="' + largura +
          '" viewBox="0 0 ' + mDim[1] + ' ' + mDim[2] + '" style="display:block;background:#fff;">';
        svg = svg.replace(mAbertura[0], novaAbertura);
      }
    }
    return svg;
  } catch (e) {
    logErro('_gerarQrCodeSvgSim', e);
    return '';
  }
}

// O conteudo do QR de uma precificacao (URL com o ID) nunca muda depois de
// criada - cada visualizacao/PDF/reabertura reexecutava a chamada HTTP
// externa (api.qrserver.com) do zero, adicionando 0.3-2s+ por chamada
// (maior contribuinte isolado pra lentidao percebida). Cacheado por 6h
// (teto do CacheService) e regenerado automaticamente se expirar - nunca
// fica permanentemente quebrado se o servico cair.
function _gerarQrCodeCacheadoSim(idSim) {
  try {
    var cache = CacheService.getScriptCache();
    // "qrsvg2_" (nao "qrsvg_"): troca de prefixo de proposito, pra nunca
    // devolver do cache um QR pequeno (72px, sem margem) gerado por uma
    // versao anterior - o cache antigo so expira sozinho em ate 6h.
    var chave = 'qrsvg2_' + idSim;
    var cached = cache.get(chave);
    if (cached) return cached;
    var svg = _gerarQrCodeSvgSim(_montarUrlVerificacaoSim(idSim), 72);
    if (svg) {
      try { cache.put(chave, svg, 21600); } catch (eCache) {} // 6h = teto do CacheService
    }
    return svg;
  } catch (e) {
    logErro('_gerarQrCodeCacheadoSim', e);
    return _gerarQrCodeSvgSim(_montarUrlVerificacaoSim(idSim), 72);
  }
}

// --- PDF / VISUALIZACAO ---
// Monta o HTML da precificacao a partir do template pdf_simulador.html.
// Usado tanto para gerar o PDF real (gerarPdfSimulacao) quanto para a
// visualizacao em tela no Painel de Simulacoes (renderizarVisualizacaoSimulacao) —
// garante que as duas telas sejam SEMPRE identicas.
function _montarHtmlSimulacao(idSim, imagemBase64, omitirQr) {
  var _det = getDetalheSimulacao(idSim);
  if (!_det || !_det.ok || !_det.simulacao) {
    return { ok: false, mensagem: 'Simulacao nao encontrada: ' + idSim };
  }
  var sim = _det.simulacao;
  var recursos = getRecursosSimulacao(idSim) || [];
  var nomeProjeto = (sim.projeto || '').toString().trim() || 'Projeto sem Nome';

  function formatarMoedaPdf(v) {
    var n = parseFloat(v);
    if (isNaN(n)) n = 0;
    return 'R$ ' + n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // Horas quebradas (ex.: 0,5h) - ate 2 casas decimais, sem casa forcada
  // quando o valor e inteiro ("1" em vez de "1,00"). Mesmo criterio do
  // _fmtHorasSim (tela_simulador.html).
  function formatarHorasPdf(v) {
    var n = parseFloat(v);
    if (isNaN(n)) n = 0;
    return n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  var camposConfig = (getCamposSimulador('Pontual').dados) || [];
  var labels = {};
  camposConfig.forEach(function (c) { labels[c.chave] = c.rotulo; });

  var t = HtmlService.createTemplateFromFile('pdf_simulador');
  t.sim = sim;
  t.recursos = recursos;
  t.labels = labels;
  // Só os campos CUSTOM (criados pelo admin) entram em "Informacoes
  // Adicionais" - os fixos/existentes ja tem seu proprio bloco dedicado no
  // template, com o rotulo vindo de "labels" acima.
  t.definicoesCamposExtras = camposConfig.filter(function (c) { return c.ehCampoCustom && c.ativo; });
  // Fonte unica de verdade: calculada e persistida uma vez no salvamento
  // (_calcularSegregacaoPorCargo / _salvarSegregacaoPorCargo) - o template
  // so exibe, nunca recalcula (evita o problema que existia com o VH medio,
  // calculado de forma independente aqui e em tela_simulador.html).
  t.segregacaoPorCargo = sim.segregacaoPorCargo || [];
  t.comTextura = true;
  t.formatarMoeda = formatarMoedaPdf;
  t.formatarHoras = formatarHorasPdf;
  t.imagemBase64 = imagemBase64 || '';
  t.qrCodeSvg = omitirQr ? '' : _gerarQrCodeCacheadoSim(sim.id);

  return { ok: true, html: t.evaluate().getContent(), sim: sim, nomeProjeto: nomeProjeto };
}

// Retorna o mesmo HTML do PDF para exibicao direta em tela (iframe), sem
// gerar arquivo nenhum no Drive. Usado pelo botao "Visualizar" do Painel de Simulacoes.
function renderizarVisualizacaoSimulacao(idSim) {
  try {
    var r = _montarHtmlSimulacao(idSim);
    if (!r.ok) return r;
    if (!_podeAcessarSimulacao(r.sim)) {
      return { ok: false, mensagem: 'Você não tem permissão para visualizar esta precificação.' };
    }
    // Sanitiza pro google.script.run (ver comentario em listarSimulacoes) -
    // "simulacao" tem campos Date que podem quebrar a serializacao.
    return JSON.parse(JSON.stringify({ ok: true, html: r.html, simulacao: r.sim }));
  } catch (e) {
    logErro('renderizarVisualizacaoSimulacao', e);
    return { ok: false, mensagem: e.message };
  }
}

// Pagina aberta ao escanear o QR do PDF (Codigo.js: doGet com ?verificar=ID).
// Mostra os dados oficiais da precificacao (mesma visualizacao do PDF) sem
// precisar de acesso ao Drive. Nao reusa o proprio QR (omitirQr=true) para
// nao gerar um QR aninhado dentro da pagina de verificacao.
function _paginaVerificacaoSim(idSim) {
  var r = _montarHtmlSimulacao(idSim, '', true);
  if (!r.ok) {
    return HtmlService.createHtmlOutput(
      '<div style="font-family:Arial,sans-serif;padding:40px;text-align:center;color:#c53030;">' +
      '<h2>Precificação não encontrada</h2><p>ID informado: ' + String(idSim || '') + '</p></div>'
    ).setTitle('Verificação não encontrada');
  }
  return HtmlService.createHtmlOutput(r.html)
    .setTitle('Verificação - ' + idSim)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

// Remove caracteres invalidos em nome de arquivo (Windows/Drive: \ / : * ? " < > |)
function _sanitizarNomeArquivoSim(nome) {
  return String(nome || '').replace(/[\\/:*?"<>|]/g, '-').trim();
}

function gerarPdfSimulacao(idSim, imagemBase64) {
  try {
    var _r = _montarHtmlSimulacao(idSim, imagemBase64);
    if (!_r.ok) return _r;
    if (!_podeAcessarSimulacao(_r.sim)) {
      return { ok: false, mensagem: 'Você não tem permissão para gerar o PDF desta precificação.' };
    }
    var html = _r.html;
    var titulo = 'Precificação Não recorrente - ' + _sanitizarNomeArquivoSim(_r.sim.cliente) +
      ' - ' + _sanitizarNomeArquivoSim(_r.nomeProjeto) +
      ' - ' + _sanitizarNomeArquivoSim(_r.sim.protocolo || _r.sim.id);

    var htmlBlob = Utilities.newBlob(html, 'text/html', titulo + '.html');
    var blobPdf = htmlBlob.getAs('application/pdf').setName(titulo + '.pdf');
    var pastaPdf = _getPastaSimuladores();
    var arquivoPdf = pastaPdf.createFile(blobPdf);
    var url = arquivoPdf.getUrl();

    var sheet = getSheet(SHEETS_SIM.SIMULADOR);
    if (sheet) {
      var linhaPdf = _acharLinhaSimulacao(sheet, idSim);
      if (linhaPdf !== -1) sheet.getRange(linhaPdf, COL_SIM.LINK_PDF).setValue(url);
    }

    // pdfBase64: bytes do PDF devolvidos ao navegador para download direto na
    // maquina do usuario (ver salvarSimulacao em tela_simulador.html) - o
    // arquivo no Drive (pasta trancada) continua existindo so para auditoria.
    return {
      ok: true, idSim: idSim, titulo: titulo, url: url, linkPdf: url, pdfId: arquivoPdf.getId(),
      nomeArquivo: titulo + '.pdf', pdfBase64: Utilities.base64Encode(blobPdf.getBytes())
    };
  } catch (e) {
    return { ok: false, mensagem: 'Erro ao gerar o PDF: ' + e };
  }
}

function _getPastaSimuladores() {
  try{
    if(PDF_FOLDER_ID){
      return DriveApp.getFolderById(PDF_FOLDER_ID);
    }
  }catch(_ef){}
  var raizId=getParametro("DRIVE_PASTA_RAIZ");
  var raiz=raizId?DriveApp.getFolderById(raizId):DriveApp.getRootFolder();
  var nome="Precificações";
  var iter=raiz.getFoldersByName(nome);
  return iter.hasNext()?iter.next():raiz.createFolder(nome);
}
