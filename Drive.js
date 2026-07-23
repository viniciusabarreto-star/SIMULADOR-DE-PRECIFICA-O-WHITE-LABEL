// ============================================================
// Drive.gs — Decodificação de arquivos enviados pelo frontend
// Simulador de Precificação
//
// O sistema anterior tinha aqui toda a gestão de pastas por contrato
// (TB_Projetos). Este projeto não tem contratos — a única necessidade é
// decodificar o PDF em base64 que o analista PMO envia no botão de OCR
// (OcrFraudeService.js). A pasta de PDFs do próprio Simulador é resolvida
// direto em Simulador.js::_getPastaSimuladores(), sem depender deste arquivo.
// ============================================================

/**
 * Decodifica uma string base64 em Blob.
 * O frontend envia o arquivo como: 'data:mime/type;base64,CONTEUDO'
 *
 * @param {string} base64
 * @param {string} nomeArquivo
 * @returns {GoogleAppsScript.Base.Blob}
 */
function decodificarBase64(base64, nomeArquivo) {
  let conteudo = base64;
  let mimeType = 'application/octet-stream';

  if (base64.includes(';base64,')) {
    const partes = base64.split(';base64,');
    mimeType  = partes[0].replace('data:', '');
    conteudo  = partes[1];
  }

  const bytes = Utilities.base64Decode(conteudo);
  return Utilities.newBlob(bytes, mimeType, nomeArquivo);
}
