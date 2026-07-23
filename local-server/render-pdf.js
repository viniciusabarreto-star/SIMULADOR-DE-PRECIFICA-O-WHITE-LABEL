'use strict';
// =====================================================================
// render-pdf.js
// Script standalone: converte um arquivo HTML em PDF real via Puppeteer.
// Chamado de forma SINCRONA (child_process.spawnSync) por gas-runtime.js,
// porque Blob.getAs() no Apps Script real e sincrono - Puppeteer e
// assincrono, entao isolamos o trabalho async neste processo filho.
//
// Uso: node render-pdf.js <entrada.html> <saida.pdf>
// =====================================================================
const fs = require('fs');

async function main() {
  var inputPath = process.argv[2];
  var outputPath = process.argv[3];
  if (!inputPath || !outputPath) {
    console.error('Uso: node render-pdf.js <entrada.html> <saida.pdf>');
    process.exit(1);
  }

  var puppeteer;
  try {
    puppeteer = require('puppeteer');
  } catch (e) {
    console.error('Pacote "puppeteer" nao instalado. Rode "npm install" em local-server/.');
    process.exit(2);
  }

  var fs2 = require('fs');
  var candidatos = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  var executablePath;
  for (var i = 0; i < candidatos.length; i++) {
    if (candidatos[i] && fs2.existsSync(candidatos[i])) { executablePath = candidatos[i]; break; }
  }

  var browser;
  try {
    browser = await puppeteer.launch(executablePath ? { headless: 'new', executablePath: executablePath } : { headless: 'new' });
    var page = await browser.newPage();
    var html = fs.readFileSync(inputPath, 'utf8');
    await page.setContent(html, { waitUntil: 'networkidle0' });
    await page.pdf({ path: outputPath, format: 'A4', printBackground: true, margin: { top: '0', bottom: '0', left: '0', right: '0' } });
  } catch (e) {
    console.error('Erro ao renderizar PDF: ' + (e && e.message || e));
    if (browser) { try { await browser.close(); } catch (e2) {} }
    process.exit(3);
  }
  await browser.close();
  process.exit(0);
}

main();
