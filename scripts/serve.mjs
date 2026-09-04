#!/usr/bin/env node
/**
 * Servidor estático local para `dist/`. Zero dependências — a máquina do
 * escritório não tem saída para CDN nem para registries.
 *
 * `http://localhost` é secure context no navegador, então
 * `navigator.clipboard.write` (botão "Copiar DRE como imagem") funciona aqui
 * mesmo sem HTTPS. Em qualquer outro host, HTTPS é obrigatório — ver
 * docs/08-deploy-vps.md.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize } from 'node:path';

const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const PORT = Number(process.env.PORT) || 4173;

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
};

createServer(async (req, res) => {
  const caminho = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const rel = normalize(caminho === '/' ? '/index.html' : caminho).replace(/^(\.\.[/\\])+/, '');
  const arquivo = join(DIST, rel);
  if (!arquivo.startsWith(DIST)) {
    res.writeHead(403).end('403');
    return;
  }
  try {
    const buf = await readFile(arquivo);
    const ext = arquivo.slice(arquivo.lastIndexOf('.'));
    res.writeHead(200, { 'content-type': TIPOS[ext] || 'application/octet-stream' }).end(buf);
  } catch {
    res.writeHead(404).end('404');
  }
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));
