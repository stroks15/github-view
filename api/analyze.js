// POST /api/analyze — extrae SOLO módulos y funciones reutilizables.
// Body: { owner, repo, files: [{ path, content }] }
// Si hay OPENAI_API_KEY (o clave compatible), usa la IA; si no, usa un
// extractor heurístico local. En ambos casos devuelve la plantilla EXACTA
// pedida, un bloque por función/módulo. La clave nunca sale del servidor.
"use strict";

import { json } from "./_lib.js";

const TEMPLATE_HEADER = "==================================================";

// --- Extractor heurístico (sin IA): firmas de función en JS/TS, Python, etc. ---
const SIG_PATTERNS = [
  // JS/TS: export function nombre(...), function nombre(...), const nombre = (...) =>, nombre(...) {
  /(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/g,
  /(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/g,
  /(?:export\s+)?(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g,
  // Python: def nombre(...):
  /def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*:/g,
  // Clases como módulos reutilizables
  /(?:export\s+)?(?:class|interface)\s+([A-Za-z_]\w*)/g,
];

function heuristicAnalysis(owner, repo, files) {
  const blocks = [];
  const seen = new Set();
  for (const file of files) {
    const names = new Set();
    for (const re of SIG_PATTERNS) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(file.content)) && names.size < 4) {
        const name = m[1];
        if (["if", "for", "while", "switch", "catch", "return"].includes(name)) continue;
        if (!seen.has(file.path + "::" + name)) { seen.add(file.path + "::" + name); names.add(name); }
      }
    }
    if (names.size === 0) continue;
    const first = [...names][0];
    const snippet = extractSnippet(file.content, first);
    blocks.push(
      `${TEMPLATE_HEADER}\n` +
      `REPO DE ORIGEN: ${owner}/${repo}\n` +
      `FUNCIÓN / MÓDULO: ${first} (en ${file.path})\n` +
      `QUÉ HACE: Función/módulo reutilizable detectado en ${file.path}. Revisa su firma y su cuerpo para confirmar su propósito exacto antes de reutilizarlo.\n` +
      `CÓMO FUNCIONA (LÓGICA): Definido en ${file.path} junto a: ${[...names].join(", ")}. Lee el fragmento clave y sigue sus llamadas internas.\n` +
      `DEPENDENCIAS / REQUISITOS: Depende de lo que importe ${file.path} y de las funciones listadas arriba. Sin clave de IA configurada, las dependencias exactas deben confirmarse leyendo el archivo.\n` +
      `FRAGMENTO CLAVE O FIRMA: ${snippet}\n` +
      `${TEMPLATE_HEADER}`
    );
  }
  return blocks.join("\n\n");
}

function extractSnippet(content, name) {
  const i = content.indexOf(name);
  if (i === -1) return "(ver archivo)";
  const start = Math.max(0, content.lastIndexOf("\n", i) - 120);
  return content.slice(start, i + 240).trim().split("\n").slice(0, 8).join("\n");
}

// --- Análisis con IA (OpenAI-compatible) ---
async function aiAnalysis(owner, repo, files) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.AI_API_KEY;
  const baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = process.env.OPENAI_MODEL || process.env.AI_MODEL || "gpt-4o-mini";

  const listing = files.map((f, i) => `--- ARCHIVO ${i + 1}: ${f.path} ---\n${f.content}`).join("\n\n");
  const prompt =
    `Analiza el código de ${owner}/${repo} y extrae SOLO módulos y funciones reutilizables. ` +
    `No resumas el proyecto completo. Omite configuración genérica y boilerplate. ` +
    `Si una función depende de otra, indícalo claramente en DEPENDENCIAS / REQUISITOS. ` +
    `Usa EXACTAMENTE esta plantilla por cada función o módulo, sin añadir otros campos:\n\n` +
    `${TEMPLATE_HEADER}\nREPO DE ORIGEN: [Nombre del repositorio]\nFUNCIÓN / MÓDULO: [Nombre claro de la característica]\n` +
    `QUÉ HACE: [Explicación breve y técnica de su propósito]\nCÓMO FUNCIONA (LÓGICA): [Pasos clave, flujo de datos, endpoints o librerías que usa]\n` +
    `DEPENDENCIAS / REQUISITOS: [APIs, paquetes, permisos o configuraciones necesarias]\n` +
    `FRAGMENTO CLAVE O FIRMA: [Solo la función principal, estructura de datos o configuración crítica]\n${TEMPLATE_HEADER}\n\n` +
    `Código:\n${listing}`;

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: "Eres un analista de código. Devuelves solo bloques con la plantilla indicada, en español, sin texto fuera de ella." },
        { role: "user", content: prompt },
      ],
      temperature: 0.2,
    }),
  });
  if (!res.ok) throw new Error(`IA devolvió ${res.status}`);
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("La IA no devolvió texto");
  return text;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Solo POST." });
  const { owner, repo, files } = req.body || {};
  if (!owner || !repo || !Array.isArray(files) || files.length === 0) {
    return json(res, 400, { error: "Faltan owner, repo o files." });
  }
  // Límite de seguridad: no aceptar cargas enormes.
  const total = files.reduce((n, f) => n + String(f.content || "").length, 0);
  if (total > 600 * 1024) return json(res, 413, { error: "El código enviado es demasiado grande (máx. 600 KB en total)." });

  try {
    const hasKey = Boolean(process.env.OPENAI_API_KEY || process.env.AI_API_KEY);
    const analysis = hasKey ? await aiAnalysis(owner, repo, files) : heuristicAnalysis(owner, repo, files);
    if (!analysis || !analysis.trim()) return json(res, 200, { analysis: "", note: "Sin funciones reutilizables detectadas." });
    return json(res, 200, { analysis, ai: hasKey });
  } catch (e) {
    // Si la IA falla, no dejar al usuario sin nada: extractor local.
    try {
      return json(res, 200, { analysis: heuristicAnalysis(owner, repo, files), ai: false, note: "La IA falló; se usó el extractor local." });
    } catch {
      return json(res, 502, { error: "El análisis falló. Inténtalo de nuevo." });
    }
  }
}
