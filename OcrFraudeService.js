// =====================================================================
// OcrFraudeService.js
// Botão de OCR do Painel de Simulações — substitui a etapa de aprovação
// do sistema anterior. O analista PMO sobe o PDF que recebeu (ex.: reenviado
// pelo cliente/comercial) e o sistema aponta se a precificação foi
// adulterada, comparando o que está NO ARQUIVO com o que foi originalmente
// salvo em SIMULADOR_PRECIFICACAO — sem gravar nada em TB_Projetos, porque
// esse conceito não existe neste projeto.
//
// Extração de texto: usa o Serviço Avançado do Drive (Drive API) com OCR
// ativado — funciona tanto para o PDF digital gerado pelo próprio
// Simulador (tem camada de texto) quanto para uma versão escaneada/
// fotografada. Requer o serviço "Drive API" habilitado em Serviços
// Avançados (ver appsscript.json) — só funciona em produção (Apps Script
// real); no servidor local (local-server/) esse passo é simulado, ver
// gas-runtime.js.
//
// Critério de veredito: em vez de decodificar a imagem do QR Code (não há
// biblioteca de leitura de QR disponível no sandbox do Apps Script), o
// veredito compara a PRESENÇA dos campos-chave (ID da simulação, Cliente,
// Valor Bruto) no texto extraído contra o que está gravado na planilha.
// Divergência em qualquer campo == indício de adulteração.
// =====================================================================

function criarAbaOcrAuditoria() {
  var ss = getSS();
  if (ss.getSheetByName(SHEETS.OCR_AUDITORIA)) return;
  var sheet = ss.insertSheet(SHEETS.OCR_AUDITORIA);
  sheet.getRange(1, 1, 1, 8).setValues([[
    'Data/Hora', 'ID Simulação', 'Analista', 'Arquivo', 'Resultado',
    'Divergências', 'Hash Original (QR)', 'Trecho do Texto Extraído'
  ]]);
  formatarCabecalho(sheet, 8);
}

/**
 * Ponto de entrada do botão de OCR (Painel de Simulações).
 * @param {string} idSim
 * @param {string} base64Pdf   'data:application/pdf;base64,...'
 * @param {string} nomeArquivo
 * @param {string} analista    nome selecionado no seletor "Analista Responsável"
 */
function verificarPrecificacaoOcr(idSim, base64Pdf, nomeArquivo, analista) {
  try {
    var det = getDetalheSimulacao(idSim);
    if (!det.ok) return { ok: false, mensagem: det.mensagem };
    var sim = det.simulacao;

    var ocr = _extrairTextoViaOcr(base64Pdf, nomeArquivo);
    if (!ocr.ok) {
      _gravarAuditoriaOcr(idSim, analista, nomeArquivo, 'ERRO', [ocr.mensagem], '', '');
      return { ok: false, mensagem: ocr.mensagem };
    }

    var textoNorm = _normalizarTextoOcr(ocr.texto);
    var divergencias = [];

    var idEsperado = _normalizarTextoOcr(sim.id);
    var idOk = !!idEsperado && textoNorm.indexOf(idEsperado) !== -1;
    if (!idOk) divergencias.push('ID da precificação ("' + sim.id + '") não foi encontrado no arquivo enviado.');

    var nomeCliente = sim.nomeCliente || sim.cliente || '';
    var clienteEsperado = _normalizarTextoOcr(nomeCliente);
    var clienteOk = !!clienteEsperado && textoNorm.indexOf(clienteEsperado) !== -1;
    if (idOk && !clienteOk) divergencias.push('Cliente esperado ("' + nomeCliente + '") não confere com o arquivo enviado.');

    var valorFormatado = 'R$ ' + (parseFloat(sim.valorBruto) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    var valorOk = textoNorm.indexOf(_normalizarTextoOcr(valorFormatado)) !== -1;
    if (idOk && !valorOk) divergencias.push('Valor Bruto esperado (' + valorFormatado + ') não confere com o arquivo enviado.');

    var resultado;
    if (!idOk) resultado = 'NAO_LOCALIZADA';
    else if (!clienteOk || !valorOk) resultado = 'SUSPEITO';
    else resultado = 'OK';

    var hashOriginal = _hashCamposSim([
      sim.id || '',
      nomeCliente,
      String(sim.valorBruto || 0),
      sim.dataCriacao ? new Date(sim.dataCriacao).toISOString() : ''
    ]);

    _gravarAuditoriaOcr(idSim, analista, nomeArquivo, resultado, divergencias, hashOriginal, ocr.texto);

    return {
      ok: true,
      resultado: resultado,
      divergencias: divergencias,
      mensagem: _mensagemResultadoOcr(resultado)
    };
  } catch (e) {
    logErro('verificarPrecificacaoOcr', e);
    return { ok: false, mensagem: e.message };
  }
}

function _mensagemResultadoOcr(resultado) {
  switch (resultado) {
    case 'OK': return 'Arquivo confere com a precificação original — nenhum indício de adulteração.';
    case 'SUSPEITO': return 'SUSPEITO: um ou mais campos do arquivo enviado divergem da precificação original.';
    case 'NAO_LOCALIZADA': return 'Não foi possível localizar o ID desta precificação no arquivo enviado — confira se é o PDF correto.';
    default: return 'Não foi possível concluir a verificação.';
  }
}

/**
 * Extrai o texto de um PDF via Serviço Avançado do Drive (OCR nativo do
 * Google). Cria um Google Doc temporário e apaga em seguida — nada fica
 * armazenado no Drive além do arquivo original que o Simulador já gera.
 */
function _extrairTextoViaOcr(base64Pdf, nomeArquivo) {
  if (typeof Drive === 'undefined' || !Drive.Files) {
    return {
      ok: false,
      mensagem: 'OCR indisponível: o Serviço Avançado "Drive API" não está habilitado neste ambiente. ' +
        'Em produção, habilite em Editor do Apps Script > Serviços > Drive API. ' +
        'No servidor local (local-server/) este passo é simulado — ver gas-runtime.js.'
    };
  }
  var arquivoTemp = null;
  try {
    var blob = decodificarBase64(base64Pdf, nomeArquivo || 'upload.pdf');
    // NAO forcar mimeType do Google Docs aqui: o OCR precisa receber o
    // arquivo com o mimeType REAL (application/pdf, ja vem certo do blob) -
    // quem converte o resultado do OCR pra Google Doc e o "convert: true"
    // abaixo, nao um mimeType adulterado na metadata de entrada. Com o
    // mimeType forcado, a API rejeitava com "OCR is not supported for files
    // of type application/vnd.google-apps.document".
    var metadata = { title: 'ocr-tmp-' + Utilities.getUuid() };
    arquivoTemp = Drive.Files.insert(metadata, blob, { ocr: true, ocrLanguage: 'pt', convert: true });
    var doc = DocumentApp.openById(arquivoTemp.id);
    var texto = doc.getBody().getText();
    return { ok: true, texto: texto };
  } catch (e) {
    return { ok: false, mensagem: 'Falha ao executar OCR no arquivo enviado: ' + e.message };
  } finally {
    if (arquivoTemp && arquivoTemp.id) {
      try { Drive.Files.remove(arquivoTemp.id); } catch (eDel) {}
    }
  }
}

function _normalizarTextoOcr(s) {
  return String(s == null ? '' : s)
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim().toUpperCase();
}

function _gravarAuditoriaOcr(idSim, analista, nomeArquivo, resultado, divergencias, hashOriginal, textoExtraido) {
  try {
    criarAbaOcrAuditoria();
    var sheet = getSheet(SHEETS.OCR_AUDITORIA);
    var trecho = String(textoExtraido || '').slice(0, 500);
    sheet.appendRow([
      new Date(), idSim || '', analista || getEmailUsuario(), nomeArquivo || '',
      resultado, (divergencias || []).join(' | '), hashOriginal || '', trecho
    ]);
  } catch (e) {
    logErro('_gravarAuditoriaOcr', e);
  }
}

/** Histórico de verificações OCR de uma simulação (exibido no Painel de Simulações). */
function listarAuditoriaOcr(idSim) {
  try {
    criarAbaOcrAuditoria();
    var sheet = getSheet(SHEETS.OCR_AUDITORIA);
    var last = sheet.getLastRow();
    if (last < 2) return { ok: true, dados: [] };
    var vals = sheet.getRange(2, 1, last - 1, 8).getValues();
    var dados = vals
      .filter(function (r) { return !idSim || String(r[1]) === String(idSim); })
      .map(function (r) {
        return { dataHora: r[0], idSim: r[1], analista: r[2], arquivo: r[3], resultado: r[4], divergencias: r[5] };
      })
      .reverse();
    return { ok: true, dados: dados };
  } catch (e) {
    logErro('listarAuditoriaOcr', e);
    return { ok: false, mensagem: e.message, dados: [] };
  }
}
