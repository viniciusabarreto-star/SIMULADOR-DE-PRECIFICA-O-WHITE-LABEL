// =====================================================================
// UsuarioSimplesService.js
// Identificação SEM tela de login: uma lista simples de analistas
// (Nome/Email) usada como seletor "Analista" no Painel de Simulações
// (verificação por OCR). Substitui o módulo Admin
// de RBAC granular do sistema anterior (TB_USUARIOS com Área/Perfil/Permissões)
// — aqui não há permissões, só um cadastro para saber quem fez o quê.
// =====================================================================

function criarAbaUsuariosSimples() {
  var ss = getSS();
  if (ss.getSheetByName(SHEETS.USUARIOS_SIMPLES)) return;
  var sheet = ss.insertSheet(SHEETS.USUARIOS_SIMPLES);
  sheet.getRange(1, 1, 1, 2).setValues([['Nome', 'Email']]);
  formatarCabecalho(sheet, 2);
}

/** Lista de analistas (exposta ao frontend — dropdown "Analista" do Painel de Simulações). */
function getUsuariosSimples() {
  try {
    criarAbaUsuariosSimples();
    var sheet = getSheet(SHEETS.USUARIOS_SIMPLES);
    var last = sheet.getLastRow();
    if (last < 2) return { ok: true, dados: [] };
    var vals = sheet.getRange(2, 1, last - 1, 2).getValues();
    var dados = vals
      .filter(function (r) { return r[0]; })
      .map(function (r, i) { return { idx: i + 2, nome: String(r[0] || '').trim(), email: String(r[1] || '').trim() }; });
    return { ok: true, dados: dados };
  } catch (e) {
    logErro('getUsuariosSimples', e);
    return { ok: false, mensagem: e.message, dados: [] };
  }
}

/** Cria ou atualiza um analista (upsert por nome quando idx não é informado). */
function salvarUsuarioSimples(dados) {
  return withLock(function () { return _salvarUsuarioSimplesImpl(dados); });
}

function _salvarUsuarioSimplesImpl(dados) {
  try {
    var nome = String((dados && dados.nome) || '').trim();
    var email = String((dados && dados.email) || '').trim();
    if (!nome) return { ok: false, mensagem: 'Informe o nome do analista.' };

    criarAbaUsuariosSimples();
    var sheet = getSheet(SHEETS.USUARIOS_SIMPLES);

    if (dados.idx) {
      sheet.getRange(parseInt(dados.idx, 10), 1, 1, 2).setValues([[nome, email]]);
      return { ok: true, mensagem: 'Analista atualizado.' };
    }

    var last = sheet.getLastRow();
    if (last >= 2) {
      var existentes = sheet.getRange(2, 1, last - 1, 1).getValues();
      var dup = existentes.some(function (r) { return String(r[0] || '').trim().toLowerCase() === nome.toLowerCase(); });
      if (dup) return { ok: false, mensagem: 'Já existe um analista com esse nome.' };
    }
    sheet.appendRow([nome, email]);
    return { ok: true, mensagem: 'Analista cadastrado.' };
  } catch (e) {
    logErro('salvarUsuarioSimples', e);
    return { ok: false, mensagem: e.message };
  }
}

function excluirUsuarioSimples(idx) {
  try {
    var sheet = getSheet(SHEETS.USUARIOS_SIMPLES);
    sheet.deleteRow(parseInt(idx, 10));
    return { ok: true, mensagem: 'Analista excluído.' };
  } catch (e) {
    logErro('excluirUsuarioSimples', e);
    return { ok: false, mensagem: e.message };
  }
}
