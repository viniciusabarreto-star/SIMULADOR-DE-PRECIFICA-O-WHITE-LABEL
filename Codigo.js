// ============================================================
// Code.gs — Roteador do Web App e utilitários globais
// Simulador de Precificação
//
// Este projeto contém SOMENTE o Simulador de Precificação e o que é
// diretamente necessário para ele funcionar (Cadastro de dados mestres,
// Painel de Simulações com verificação por OCR, Admin simples). Não tem
// tela de login (identificação é um seletor de nome, ver
// UsuarioSimplesService.js) e não grava nada em TB_Projetos — não existe
// aqui a etapa de "aprovação" do sistema anterior.
// ============================================================

/**
 * Ponto de entrada do Web App (deploy como "Aplicativo da Web").
 * ?verificar=ID: aberto ao escanear o QR do PDF (ver Simulador.js) — mostra
 * os dados oficiais da precificação em vez do app completo.
 */
function doGet(e) {
  var idVerificar = e && e.parameter && e.parameter.verificar;
  if (idVerificar) {
    // REC- = Simulador de Servicos Recorrentes, senao e o Simulador de
    // Precificacao (nao-recorrente) - mesmo parametro ?verificar= pros dois,
    // ID globalmente unico por prefixo (ver SimuladorRecorrente.js).
    if (String(idVerificar).indexOf('REC-') === 0) return _paginaVerificacaoSimRecorrente(idVerificar);
    return _paginaVerificacaoSim(idVerificar);
  }
  return HtmlService.createTemplateFromFile('webapp_simulador')
    .evaluate()
    .setTitle('Simulador de Precificação')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

// ------------------------------------------------------------------
// CONSTANTES GLOBAIS — registro central de sheets (nomes EXATOS)
// ------------------------------------------------------------------
const SHEETS = {
  // Simulador (Simulador.js)
  SIMULADOR:    'SIMULADOR_PRECIFICACAO',
  SIM_RECURSOS: 'SIMULADOR_RECURSOS',
  ALIQUOTAS:    'ALIQUOTAS_FATURAMENTO',
  PMO_SIM:      'PMO_APROVACOES',
  // Cadastro (Recursos.js / Clientes.js) — dados mestres usados pelos
  // dropdowns do Simulador.
  UNIDADES:   'TB_UNIDADES',
  CARGOS:     'TB_CARGOS',
  CARGOS_RECORRENTE: 'TB_CARGOS_RECORRENTE',
  IMPOSTOS:   'TB_IMPOSTOS',
  CIDADES:    'TB_CIDADES',
  PARAMETROS: 'TB_PARAMETROS',
  CLIENTES:   'TB_CLIENTES ', // ATENCAO: espaco no fim, igual ao sistema anterior
  CAMPOS_SIMULADOR: 'TB_CAMPOS_SIMULADOR',
  // Identificação simples (sem login) + auditoria de OCR
  USUARIOS_SIMPLES: 'USUARIOS_SIMPLES',
  OCR_AUDITORIA:     'OCR_AUDITORIA'
};

// ------------------------------------------------------------------
// MENU (ao abrir a planilha vinculada)
// ------------------------------------------------------------------
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('⚡ Simulador de Precificação')
    .addItem('⚙️ Inicializar Sistema (Setup)', 'executarSetupCompleto')
    .addToUi();
}

// ------------------------------------------------------------------
// UTILITÁRIOS GLOBAIS
// ------------------------------------------------------------------

/** Inclui um arquivo HTML (usado nos templates via <?!= include('x') ?>). */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/** Retorna a planilha vinculada a este projeto (via SS_ID salvo nas Script Properties). */
function getSS() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SS_ID');
  if (id) { return SpreadsheetApp.openById(id); }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) { props.setProperty('SS_ID', ss.getId()); return ss; }
  throw new Error('SS_ID nao configurado. Rode criarPlanilhaBancoDeDados() (Setup.js) uma vez pelo editor — este projeto e standalone, entao registrarIdPlanilha() nao funciona sozinho.');
}

/** Execute esta função UMA VEZ (Editor > Executar > registrarIdPlanilha) para vincular a planilha. */
function registrarIdPlanilha() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('SS_ID', ss.getId());
  SpreadsheetApp.getUi().alert('✅ ID da planilha registrado: ' + ss.getId());
}

/** Retorna uma aba pelo nome. Lança erro se não encontrar. */
function getSheet(nome) {
  const sheet = getSS().getSheetByName(nome);
  if (!sheet) throw new Error('Aba não encontrada: ' + nome);
  return sheet;
}

// ------------------------------------------------------------------
// CACHE DE DADOS MESTRES (cargos, unidades, cidades, impostos, alíquotas)
// ------------------------------------------------------------------
// Sem isso, toda tela do Simulador faz 4+ leituras completas da planilha em
// sequência a cada carregamento (uma por tabela mestre) - é o maior
// contribuinte pra lentidão em produção. Dados mestres mudam pouco (só via
// Cadastro), então um TTL curto (5min) já corta a maior parte das leituras
// sem risco de dado desatualizado por muito tempo. Toda função que
// escreve numa dessas tabelas DEVE invalidar a chave correspondente
// (ver _invalidarCacheDados) - senão o Cadastro mostra dado velho por até
// 5 minutos após salvar.
var CACHE_TTL_DADOS_MESTRES = 300; // segundos

/** Le do cache (CacheService); se nao tiver, monta via montarDados() e cacheia. */
function _getComCacheDados(chave, montarDados) {
  try {
    var cache = CacheService.getScriptCache();
    var cached = cache.get('dados_' + chave);
    if (cached) return JSON.parse(cached);
    var dados = montarDados();
    try { cache.put('dados_' + chave, JSON.stringify(dados), CACHE_TTL_DADOS_MESTRES); } catch (eCache) {
      // CacheService tem limite de 100KB por valor - se a tabela crescer
      // demais pra caber, so segue sem cachear (nao quebra a leitura).
    }
    return dados;
  } catch (e) {
    logErro('_getComCacheDados:' + chave, e);
    return montarDados();
  }
}

/** Remove uma chave do cache de dados mestres - chamar apos qualquer escrita na tabela correspondente. */
function _invalidarCacheDados(chave) {
  try { CacheService.getScriptCache().remove('dados_' + chave); } catch (e) {}
}

/** Lê um parâmetro da TB_PARAMETROS. */
function getParametro(chave) {
  try {
    const cache = CacheService.getScriptCache();
    const cached = cache.get('param_' + chave);
    if (cached) return cached;

    const sheet = getSheet(SHEETS.PARAMETROS);
    const dados = sheet.getDataRange().getValues();
    for (let i = 1; i < dados.length; i++) {
      if (dados[i][0] === chave) {
        const valor = String(dados[i][1]);
        cache.put('param_' + chave, valor, 300);
        return valor;
      }
    }
    return null;
  } catch (e) {
    logErro('getParametro', e);
    return null;
  }
}

/** Grava um parâmetro na TB_PARAMETROS. */
function setParametro(chave, valor) {
  const sheet = getSheet(SHEETS.PARAMETROS);
  const dados = sheet.getDataRange().getValues();
  for (let i = 1; i < dados.length; i++) {
    if (dados[i][0] === chave) {
      sheet.getRange(i + 1, 2).setValue(valor);
      CacheService.getScriptCache().remove('param_' + chave);
      return;
    }
  }
  sheet.appendRow([chave, valor, '']);
  CacheService.getScriptCache().remove('param_' + chave);
}

/** Formata um valor como moeda BRL. */
function formatarMoeda(valor) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(valor || 0);
}

/** Retorna a data atual no formato dd/mm/aaaa. */
function getDataHoje() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy');
}

/** Loga erros no console do Apps Script. */
function logErro(funcao, erro) {
  console.error('[Simulador] Erro em ' + funcao + ': ' + erro.message);
}

/**
 * Retorna o e-mail do usuário atual (identidade nativa da conta Google —
 * não há login por senha neste projeto). Usado só como fallback quando o
 * analista não seleciona ninguém no seletor "Analista Responsável"
 * (UsuarioSimplesService.js).
 */
function getEmailUsuario() {
  try { return Session.getActiveUser().getEmail(); } catch (e) { return ''; }
}

/** Exposto ao frontend — retorna o e-mail do usuário logado (identidade nativa). */
function getEmailAtual() {
  try {
    return { ok: true, dados: getEmailUsuario() };
  } catch (e) {
    return { ok: false, mensagem: e.message };
  }
}

// ============================================================
// CONTROLE DE ACESSO POR LINK DE IMPLANTAÇÃO (sem login/RBAC)
// ============================================================
// Duas implantações (Deploy > Gerenciar implantações) do MESMO código:
//  - Link ADMINISTRADOR: acesso completo (Simulador + Painel com TODAS as
//    precificações + Cadastro).
//  - Link ABERTO: sem Cadastro; no Painel, só vê as precificações que ELE
//    MESMO criou.
// IMPORTANTE: o Apps Script não tem uma opção de "Quem tem acesso" restrita
// a pessoas especificas escolhidas nas implantações de Web App (só "Só eu" /
// "Anyone within [org]" / "Anyone") - então NÃO dá pra confiar só na URL do
// link Administrador ficar em segredo; qualquer um com acesso ao domínio que
// descobrisse a URL viraria admin. Por isso a barreira de verdade é a LISTA
// DE E-MAILS ADMINISTRADORES abaixo (gerenciada em Cadastro > Controle de
// Acesso) - conferida contra a identidade nativa da conta Google
// (Session.getActiveUser()). O link ainda é reconhecido como um atalho
// (ex.: se um dia a lista ficar vazia por engano), mas nunca é a única
// barreira.
function getListaAdministradores() {
  var salvo = getParametro('LISTA_ADMINS');
  var lista = salvo ? JSON.parse(salvo) : [];
  return lista.map(function (e) { return String(e).trim().toLowerCase(); }).filter(Boolean);
}

function _salvarListaAdministradores(lista) {
  setParametro('LISTA_ADMINS', JSON.stringify(lista));
}

function usuarioEhAdministrador() {
  try {
    var admins = getListaAdministradores();
    // Bootstrap: lista vazia (primeiro acesso, ninguem cadastrado ainda) =
    // todo mundo e admin, senao a tela de Cadastro (unico lugar que cadastra
    // administradores) fica invisivel pra sempre e ninguem consegue se
    // adicionar. Assim que o primeiro e-mail for cadastrado em Cadastro >
    // Controle de Acesso, a restricao passa a valer de verdade.
    if (admins.length === 0) return true;
    var meuEmail = String(getEmailUsuario() || '').toLowerCase();
    if (meuEmail && admins.indexOf(meuEmail) !== -1) return true;
    var linkAdmin = getParametro('LINK_ADMIN_URL');
    return !!(linkAdmin && ScriptApp.getService().getUrl() === linkAdmin);
  } catch (e) {
    logErro('usuarioEhAdministrador', e);
    return false;
  }
}

/** Exposta ao frontend — liga/desliga o menu Cadastro e o filtro do Painel. */
function getModoAcesso() {
  try {
    return { ok: true, admin: usuarioEhAdministrador(), email: getEmailUsuario() };
  } catch (e) {
    return { ok: false, mensagem: e.message, admin: false, email: '' };
  }
}

/** Exposta ao Cadastro > Controle de Acesso: lista de e-mails administradores + status do link atual. */
function getConfiguracaoAcesso() {
  try {
    return {
      ok: true,
      admins: getListaAdministradores(),
      linkAtualEhAdmin: usuarioEhAdministrador(),
      meuEmail: getEmailUsuario(),
      linkAdminAtalhoAtivo: !!getParametro('LINK_ADMIN_URL')
    };
  } catch (e) {
    logErro('getConfiguracaoAcesso', e);
    return { ok: false, mensagem: e.message, admins: [] };
  }
}

/** Adiciona um e-mail à lista de administradores (acesso completo). */
function adicionarAdministrador(email) {
  try {
    var e = String(email || '').trim().toLowerCase();
    if (!e || e.indexOf('@') === -1) return { ok: false, mensagem: 'Informe um e-mail válido.' };
    var lista = getListaAdministradores();
    if (lista.indexOf(e) !== -1) return { ok: false, mensagem: 'Este e-mail já está na lista de administradores.' };
    lista.push(e);
    _salvarListaAdministradores(lista);
    return { ok: true, mensagem: 'Administrador adicionado.' };
  } catch (err) {
    logErro('adicionarAdministrador', err);
    return { ok: false, mensagem: err.message };
  }
}

/** Remove um e-mail da lista de administradores. */
function excluirAdministrador(email) {
  try {
    var e = String(email || '').trim().toLowerCase();
    var lista = getListaAdministradores();
    var idx = lista.indexOf(e);
    if (idx === -1) return { ok: false, mensagem: 'E-mail não encontrado na lista de administradores.' };
    lista.splice(idx, 1);
    _salvarListaAdministradores(lista);
    return { ok: true, mensagem: 'Administrador removido.' };
  } catch (err) {
    logErro('excluirAdministrador', err);
    return { ok: false, mensagem: err.message };
  }
}

/**
 * Registra a URL desta implantação como o link Administrador — atalho
 * complementar à lista de e-mails, nunca substituto dela (ver comentário
 * acima). Rodar de dentro do link que deve virar o Administrador.
 */
function configurarLinkAdministrador() {
  try {
    var url = ScriptApp.getService().getUrl();
    setParametro('LINK_ADMIN_URL', url);
    return { ok: true, mensagem: 'Este link foi registrado como o link Administrador.', url: url };
  } catch (e) {
    logErro('configurarLinkAdministrador', e);
    return { ok: false, mensagem: e.message };
  }
}

/**
 * Remove o atalho de link Administrador (LINK_ADMIN_URL). Necessário ao
 * migrar de duas implantações para uma única — com só um link em uso, esse
 * atalho passa a valer para QUALQUER pessoa que acessar por ele (não só
 * quem está na lista de e-mails), já que a URL fica igual pra todo mundo.
 */
function removerLinkAdministrador() {
  try {
    setParametro('LINK_ADMIN_URL', '');
    return { ok: true, mensagem: 'Atalho de link Administrador removido. Acesso ao Cadastro passa a depender só da lista de e-mails.' };
  } catch (e) {
    logErro('removerLinkAdministrador', e);
    return { ok: false, mensagem: e.message };
  }
}

// ============================================================
// Concorrência (LockService) + Idempotência
// ============================================================

/** Executa fn() de forma serializada usando o ScriptLock. */
function withLock(fn, timeoutMs) {
  var lock = LockService.getScriptLock();
  var espera = (typeof timeoutMs === 'number' && timeoutMs > 0) ? timeoutMs : 20000;
  var obtido = false;
  try {
    obtido = lock.tryLock(espera);
    if (!obtido) {
      return { ok: false, mensagem: 'Sistema ocupado processando outra operacao. Tente novamente em instantes.' };
    }
    return fn();
  } finally {
    if (obtido) {
      try { lock.releaseLock(); } catch (e) {}
    }
  }
}

/** Idempotência: retorna true se a chave já foi processada recentemente. */
function _jaProcessado(chave) {
  if (!chave) return false;
  try {
    var cache = CacheService.getScriptCache();
    return cache.get('dedup_' + chave) !== null;
  } catch (e) { return false; }
}

/** Marca a chave como processada (TTL em segundos, default 6h). */
function _marcarProcessado(chave, ttlSeg) {
  if (!chave) return;
  try {
    var cache = CacheService.getScriptCache();
    cache.put('dedup_' + chave, '1', (ttlSeg && ttlSeg > 0) ? ttlSeg : 21600);
  } catch (e) {}
}

/** Guarda de idempotência conveniente: chama fn() sob trava, marcando a chave como processada em caso de sucesso. */
function _dedupGuard(chave, fn) {
  if (_jaProcessado(chave)) {
    return { ok: false, duplicado: true, mensagem: 'Esta operacao ja foi registrada (reenvio ignorado).' };
  }
  return withLock(function () {
    if (_jaProcessado(chave)) {
      return { ok: false, duplicado: true, mensagem: 'Esta operacao ja foi registrada (reenvio ignorado).' };
    }
    var res = fn();
    if (res && res.ok) _marcarProcessado(chave);
    return res;
  });
}
