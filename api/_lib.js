// Utilidades compartidas por las funciones serverless de /api/*.
// NUNCA se exponen al navegador: aquí viven GITHUB_TOKEN y la clave de IA.
"use strict";

// Repo de ESTE proyecto, donde viven los .txt. Configurable por entorno;
// por defecto, el repo que pidió Edgar.
export const PROJECT_OWNER = process.env.GITHUB_OWNER || "stroks15";
export const PROJECT_REPO = process.env.GITHUB_REPO || "github-view";
export const PROJECT_BRANCH = process.env.GITHUB_BRANCH || "main";

export function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.json(body);
}

// Nombre de archivo .txt válido: solo nombre, sin carpetas ni rutas.
export function validTxtName(name) {
  return typeof name === "string" && /^[A-Za-z0-9._-]+\.txt$/i.test(name.trim());
}

// Cabeceras para hablar con la API de GitHub desde el servidor.
export function githubHeaders() {
  const h = { Accept: "application/vnd.github+json", "User-Agent": "explorador-de-repos" };
  if (process.env.GITHUB_TOKEN) h.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return h;
}

export function githubUrl(path) {
  return `https://api.github.com/repos/${PROJECT_OWNER}/${PROJECT_REPO}${path}`;
}
