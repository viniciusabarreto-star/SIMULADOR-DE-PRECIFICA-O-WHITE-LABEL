// ============================================================
// Clientes.gs — Cadastro mestre de Clientes (Código do Cliente/"Código D",
// Razão Social, CNPJ). Fonte única consumida pelo Simulador de Precificação
// (autocomplete cruzado) e pela Solicitação de Faturamento (autofill a
// partir do contrato). Não substitui os campos já existentes em
// TB_PROJETOS/TB_FATURAMENTOS — é um cadastro complementar centralizado.
// ============================================================

const COL_CLI = {
  CODIGO:        1,
  RAZAO_SOCIAL:  2,
  CNPJ:          3,
  MONITORADO:    4,
  UF:            5,
  CRIADO_EM:     6,
  ATUALIZADO_EM: 7
};

/**
 * Retorna a aba TB_CLIENTES, criando-a sob demanda se ainda não existir
 * (usa ss.getSheetByName diretamente — não getSheet(), que lança exceção
 * em vez de retornar null).
 * @returns {GoogleAppsScript.Spreadsheet.Sheet}
 */
function _getSheetClientesOuCriar() {
  const ss = getSS();
  let sheet = ss.getSheetByName(SHEETS.CLIENTES);
  if (!sheet) {
    criarAbaClientes();
    sheet = ss.getSheetByName(SHEETS.CLIENTES);
  }
  // Coluna do Código do Cliente como Texto Simples ("@"): sem isso, o
  // Sheets auto-detecta valores tipo "0123" como número e descarta o zero
  // à esquerda — acontece tanto editando direto na planilha quanto salvando
  // pelo app (setValues() com uma string ainda sofre a auto-detecção do
  // Sheets se a coluna não estiver formatada como texto). Isso só evita
  // PERDER zero à esquerda em códigos novos/editados daqui pra frente —
  // códigos que já perderam o zero antes precisam ser digitados de novo.
  sheet.getRange(2, COL_CLI.CODIGO, sheet.getLastRow() + 1000, 1).setNumberFormat('@');
  return sheet;
}

/**
 * Lista todos os clientes cadastrados. Exposta ao frontend.
 * @returns {{ok: boolean, dados: Array}}
 */
function getTodosClientes() {
  try {
    const sheet = _getSheetClientesOuCriar();
    const last = sheet.getLastRow();
    if (last < 2) return { ok: true, dados: [] };
    const vals = sheet.getRange(2, 1, last - 1, 3).getValues();
    const dados = vals
      .map((r, i) => ({
        idx: i + 2,
        codigoCliente: String(r[COL_CLI.CODIGO - 1] || '').trim(),
        razaoSocial:   String(r[COL_CLI.RAZAO_SOCIAL - 1] || '').trim(),
        cnpj:          String(r[COL_CLI.CNPJ - 1] || '').trim()
      }))
      .filter(c => c.codigoCliente);
    return { ok: true, dados };
  } catch (e) {
    logErro('getTodosClientes', e);
    return { ok: false, mensagem: e.message, dados: [] };
  }
}

/**
 * Busca exata por Código do Cliente ("Código D") — usada pelo cross-fill do
 * Simulador (ao sair do campo Código) e pela Solicitação de Faturamento
 * (ao selecionar um contrato, para validar/puxar o dado canônico).
 * @param {string} codigo
 * @returns {{ok: boolean, encontrado: boolean, dados: Object|null}}
 */
function buscarClientePorCodigo(codigo) {
  try {
    const alvo = String(codigo || '').trim();
    if (!alvo) return { ok: true, encontrado: false, dados: null };

    const sheet = _getSheetClientesOuCriar();
    const last = sheet.getLastRow();
    if (last < 2) return { ok: true, encontrado: false, dados: null };

    const vals = sheet.getRange(2, 1, last - 1, 3).getValues();
    for (let i = 0; i < vals.length; i++) {
      const codigoLinha = String(vals[i][COL_CLI.CODIGO - 1] || '').trim();
      if (codigoLinha === alvo) {
        return {
          ok: true,
          encontrado: true,
          dados: {
            codigoCliente: codigoLinha,
            razaoSocial:   String(vals[i][COL_CLI.RAZAO_SOCIAL - 1] || '').trim(),
            cnpj:          String(vals[i][COL_CLI.CNPJ - 1] || '').trim()
          }
        };
      }
    }
    return { ok: true, encontrado: false, dados: null };
  } catch (e) {
    logErro('buscarClientePorCodigo', e);
    return { ok: false, mensagem: e.message, encontrado: false, dados: null };
  }
}

/**
 * Typeahead por Razão Social — mesmo contrato de resposta de
 * autocompleteContratos (Projetos.js). Usado no Simulador ao digitar o nome.
 * @param {string} termo
 * @returns {{ok: boolean, dados: Array}}
 */
function autocompleteClientesPorNome(termo) {
  try {
    const t = String(termo || '').toLowerCase().trim();
    if (!t) return { ok: true, dados: [] };

    const sheet = _getSheetClientesOuCriar();
    const last = sheet.getLastRow();
    if (last < 2) return { ok: true, dados: [] };

    const vals = sheet.getRange(2, 1, last - 1, 3).getValues();
    const resultado = [];
    for (let i = 0; i < vals.length; i++) {
      const codigoCliente = String(vals[i][COL_CLI.CODIGO - 1] || '').trim();
      const razaoSocial   = String(vals[i][COL_CLI.RAZAO_SOCIAL - 1] || '').trim();
      if (!codigoCliente) continue;
      if (!razaoSocial.toLowerCase().includes(t)) continue;

      resultado.push({
        codigoCliente,
        razaoSocial,
        cnpj: String(vals[i][COL_CLI.CNPJ - 1] || '').trim()
      });
      if (resultado.length >= 20) break;
    }
    return { ok: true, dados: resultado };
  } catch (e) {
    logErro('autocompleteClientesPorNome', e);
    return { ok: false, mensagem: e.message, dados: [] };
  }
}

/**
 * Cria ou atualiza um cliente (upsert por Código do Cliente).
 * @param {{codigoCliente:string, razaoSocial:string, cnpj:string, idx:(number|undefined)}} dados
 * @returns {{ok: boolean, mensagem: string}}
 */
function salvarCliente(dados) {
  try {
    const codigo      = String((dados && dados.codigoCliente) || '').trim();
    const razaoSocial = String((dados && dados.razaoSocial) || '').trim();
    const cnpj        = String((dados && dados.cnpj) || '').trim();

    if (!codigo || !razaoSocial) {
      return { ok: false, mensagem: 'Código do Cliente e Razão Social são obrigatórios.' };
    }
    const cnpjDigitos = cnpj.replace(/\D/g, '');
    if (cnpjDigitos && cnpjDigitos.length !== 14) {
      return { ok: false, mensagem: 'CNPJ inválido — informe 14 dígitos ou deixe em branco.' };
    }

    const sheet = _getSheetClientesOuCriar();
    const agora = new Date();
    const last = sheet.getLastRow();

    if (dados.idx) {
      const idx = parseInt(dados.idx, 10);
      sheet.getRange(idx, COL_CLI.CODIGO, 1, 3).setValues([[codigo, razaoSocial, cnpj]]);
      sheet.getRange(idx, COL_CLI.ATUALIZADO_EM).setValue(agora);
      return { ok: true, mensagem: 'Cliente atualizado.' };
    }

    // Sem idx: upsert por código (evita duplicar se o código já existir).
    if (last >= 2) {
      const codigos = sheet.getRange(2, COL_CLI.CODIGO, last - 1, 1).getValues();
      for (let i = 0; i < codigos.length; i++) {
        if (String(codigos[i][0] || '').trim() === codigo) {
          const linha = i + 2;
          sheet.getRange(linha, COL_CLI.CODIGO, 1, 3).setValues([[codigo, razaoSocial, cnpj]]);
          sheet.getRange(linha, COL_CLI.ATUALIZADO_EM).setValue(agora);
          return { ok: true, mensagem: 'Cliente já existia — dados atualizados.' };
        }
      }
    }
    sheet.appendRow([codigo, razaoSocial, cnpj, '', '', agora, agora]);
    return { ok: true, mensagem: 'Cliente cadastrado.' };
  } catch (e) {
    logErro('salvarCliente', e);
    return { ok: false, mensagem: e.message };
  }
}

/**
 * Exclui um cliente pela linha (idx retornado por getTodosClientes).
 * @param {number} idx
 * @returns {{ok: boolean, mensagem: string}}
 */
function excluirCliente(idx) {
  try {
    const sheet = _getSheetClientesOuCriar();
    sheet.deleteRow(parseInt(idx, 10));
    return { ok: true, mensagem: 'Cliente excluído.' };
  } catch (e) {
    logErro('excluirCliente', e);
    return { ok: false, mensagem: e.message };
  }
}

/**
 * Importação em lote (CSV, já parseado no client-side) — upsert por Código
 * do Cliente: atualiza se o código já existe na aba, senão cria uma linha
 * nova. Espelha importarCargosLote (Recursos.js), mas com semântica de
 * upsert em vez de "pular duplicata", pois aqui o objetivo é manter o
 * cadastro atualizado a partir de um extrato completo.
 * @param {Array<{codigoCliente:string, razaoSocial:string, cnpj:string}>} linhas
 * @returns {{sucesso: number, atualizados: number, erros: string[]}}
 */
function importarClientesLote(linhas) {
  let sucesso = 0;
  let atualizados = 0;
  const erros = [];
  try {
    const sheet = _getSheetClientesOuCriar();
    const agora = new Date();

    // Índice código -> número da linha, para poder atualizar em vez de só
    // detectar duplicata (diferente de importarCargosLote).
    const indice = {};
    const last = sheet.getLastRow();
    if (last >= 2) {
      const codigos = sheet.getRange(2, COL_CLI.CODIGO, last - 1, 1).getValues();
      codigos.forEach((r, i) => {
        const c = String(r[0] || '').trim();
        if (c) indice[c] = i + 2;
      });
    }

    (linhas || []).forEach((item, idx) => {
      try {
        const codigo      = String((item && item.codigoCliente) || '').trim();
        const razaoSocial = String((item && item.razaoSocial) || '').trim();
        const cnpj        = String((item && item.cnpj) || '').trim();

        if (!codigo || !razaoSocial) {
          erros.push('Linha ' + (idx + 2) + ': Código do Cliente ou Razão Social em branco — ignorada.');
          return;
        }

        if (indice[codigo]) {
          const linha = indice[codigo];
          sheet.getRange(linha, COL_CLI.CODIGO, 1, 3).setValues([[codigo, razaoSocial, cnpj]]);
          sheet.getRange(linha, COL_CLI.ATUALIZADO_EM).setValue(agora);
          atualizados++;
        } else {
          sheet.appendRow([codigo, razaoSocial, cnpj, '', '', agora, agora]);
          indice[codigo] = sheet.getLastRow();
          sucesso++;
        }
      } catch (eItem) {
        erros.push('Linha ' + (idx + 2) + ': ' + eItem.message);
      }
    });

    return { sucesso, atualizados, erros };
  } catch (e) {
    logErro('importarClientesLote', e);
    return { sucesso, atualizados, erros: [e.message] };
  }
}
