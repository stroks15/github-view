// POST /api/save-txt — AÑADE el análisis al final del .txt elegido, sin borrar
// lo anterior. Crea el archivo si no existe.
// Body: { filename, content }
// Usa PUT /repos/{owner}/{repo}/contents/{ruta} con el sha si ya existe.
// GITHUB_TOKEN vive solo en el servidor.
"use strict";

import { json, githubHeaders, githubUrl, validTxtName } from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Solo POST." });
  const { filename, content } = req.body || {};
  if (!validTxtName(filename)) return json(res, 400, { error: "Nombre de archivo no válido (debe ser un .txt de la raíz, ej.: funcionalidades.txt)." });
  if (!content || !String(content).trim()) return json(res, 400, { error: "No hay contenido para guardar." });
  if (String(content).length > 500 * 1024) return json(res, 413, { error: "El análisis es demasiado grande para añadirlo de una vez (máx. 500 KB)." });
  if (!process.env.GITHUB_TOKEN) {
    return json(res, 503, { error: "Falta configurar GITHUB_TOKEN en las variables de entorno de Vercel." });
  }

  const headers = githubHeaders();
  try {
    // 1) ¿Existe ya? Si sí, necesitamos su sha y su contenido actual.
    let existing = "", sha = undefined;
    const get = await fetch(githubUrl(`/contents/${encodeURIComponent(filename)}`), { headers });
    if (get.ok) {
      const data = await get.json();
      existing = Buffer.from(data.content || "", "base64").toString("utf-8");
      sha = data.sha;
    } else if (get.status !== 404) {
      return json(res, 502, { error: `GitHub devolvió ${get.status} al leer el archivo.` });
    }

    // 2) Añadir al final, sin borrar lo anterior.
    const separator = existing && !existing.endsWith("\n") ? "\n" : "";
    const joiner = existing ? "\n\n" : "";
    const next = existing + separator + joiner + String(content).trim() + "\n";

    // 3) Guardar con PUT (con sha si ya existía).
    const put = await fetch(githubUrl(`/contents/${encodeURIComponent(filename)}`), {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: sha ? `Añadir funcionalidades a ${filename}` : `Crear ${filename} con funcionalidades`,
        content: Buffer.from(next, "utf-8").toString("base64"),
        ...(sha ? { sha } : {}),
      }),
    });
    if (!put.ok) {
      const err = await put.json().catch(() => ({}));
      return json(res, 502, { error: `GitHub no pudo guardar el archivo (${put.status}): ${err.message || "error desconocido"}` });
    }
    const saved = await put.json();
    return json(res, 200, { ok: true, filename, created: !sha, url: saved?.content?.html_url || null });
  } catch {
    return json(res, 502, { error: "No se pudo contactar con GitHub." });
  }
}
