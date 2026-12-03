// GET /api/list-txt — lista los archivos .txt de la raíz del repo del proyecto.
// Usa GITHUB_TOKEN del servidor; el frontend solo recibe los nombres.
"use strict";

import { json, githubHeaders, githubUrl, PROJECT_REPO } from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Solo GET." });
  if (!process.env.GITHUB_TOKEN) {
    return json(res, 503, { error: "Falta configurar GITHUB_TOKEN en las variables de entorno de Vercel." });
  }
  try {
    const gh = await fetch(githubUrl("/contents/"), { headers: githubHeaders() });
    if (gh.status === 404) return json(res, 200, { files: [], repo: PROJECT_REPO });
    if (!gh.ok) return json(res, 502, { error: `GitHub devolvió ${gh.status} al listar el repo.` });
    const items = await gh.json();
    const files = (Array.isArray(items) ? items : [])
      .filter((i) => i.type === "file" && /\.txt$/i.test(i.name))
      .map((i) => i.name)
      .sort((a, b) => a.localeCompare(b));
    return json(res, 200, { files, repo: PROJECT_REPO });
  } catch {
    return json(res, 502, { error: "No se pudo contactar con GitHub." });
  }
}
