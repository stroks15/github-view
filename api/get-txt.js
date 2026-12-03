// GET /api/get-txt?path=funcionalidades.txt — lee un .txt del repo del proyecto.
// Solo permite nombres .txt de la raíz (sin carpetas ni rutas).
"use strict";

import { json, githubHeaders, githubUrl, validTxtName } from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Solo GET." });
  const path = req.query.path || req.query.filename || "";
  if (!validTxtName(path)) return json(res, 400, { error: "Nombre de archivo no válido (debe ser un .txt de la raíz)." });
  if (!process.env.GITHUB_TOKEN) {
    return json(res, 503, { error: "Falta configurar GITHUB_TOKEN en las variables de entorno de Vercel." });
  }
  try {
    const gh = await fetch(githubUrl(`/contents/${encodeURIComponent(path)}`), { headers: githubHeaders() });
    if (gh.status === 404) return json(res, 404, { error: `El archivo ${path} no existe en el repo.` });
    if (!gh.ok) return json(res, 502, { error: `GitHub devolvió ${gh.status} al leer el archivo.` });
    const data = await gh.json();
    // contents devuelve base64; un archivo muy grande se rechaza con mensaje claro.
    if (data.size > 900 * 1024) return json(res, 413, { error: "El archivo es demasiado grande para verlo aquí (más de 900 KB). Descárgalo desde GitHub." });
    const content = Buffer.from(data.content || "", "base64").toString("utf-8");
    return json(res, 200, { filename: path, content, sha: data.sha });
  } catch {
    return json(res, 502, { error: "No se pudo contactar con GitHub." });
  }
}
