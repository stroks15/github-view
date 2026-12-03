/* Explorador de Repos — frontend (sin secretos).
   - Búsqueda: API pública de GitHub (sin token) + enlace a github.com/search.
   - Análisis: lee el árbol del repo por la API pública y envía los archivos
     relevantes a /api/analyze (serverless, ahí vive la clave de IA).
   - Guardado/visor: solo llaman a /api/list-txt, /api/get-txt y /api/save-txt
     (serverless, ahí vive GITHUB_TOKEN). El token NUNCA llega al navegador.
   - No se descarga ningún repo ni ZIP.
*/
"use strict";

const $ = (id) => document.getElementById(id);
const PER_PAGE = 9; // tarjetas por página
const MAX_ANALYZE_FILES = 25; // archivos de código a enviar al análisis
const MAX_FILE_BYTES = 60 * 1024; // 60 KB por archivo

// Archivos que NUNCA se analizan: config genérica, boilerplate, locks, assets.
const IGNORED_PATH_RE = /(^|\/)(node_modules|dist|build|vendor|\.git|\.next|coverage|__pycache__|\.venv|target|Pods)\//i;
const IGNORED_FILE_RE = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Gemfile\.lock|\.min\.(js|css)|\.map|\.lock|\.env(\..*)?|\.gitignore|\.gitattributes|LICENSE|CHANGELOG\.md|CONTRIBUTING\.md|CODEOWNERS|Dockerfile|\.dockerignore|tsconfig\.json|jsconfig\.json|\.babelrc|babel\.config\.js|vite\.config\.(js|ts)|webpack\.config\.js|rollup\.config\.js|vercel\.json|netlify\.toml|\.eslintrc(\..*)?|\.prettierrc(\..*)?|jest\.config\.(js|ts)|vitest\.config\.(js|ts))$/i;
const CODE_EXT_RE = /\.(js|jsx|ts|tsx|py|java|kt|go|rs|rb|php|cs|swift|vue|svelte|html|css|scss|sql|sh)$/i;

const state = {
  query: "", page: 1, totalCount: 0, totalPages: 1,
  currentRepo: null, // { owner, repo, fullName, defaultBranch }
  analysisText: "",
  selectedTxt: "", // archivo .txt elegido para guardar
  viewerText: "", viewerFile: "",
};

/* ---------- Utilidades ---------- */
function show(el, visible) { el.classList.toggle("hidden", !visible); }
function setStatus(el, msg, kind) {
  el.textContent = msg || "";
  el.className = "status" + (kind ? " " + kind : "");
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmtDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("es-MX", { year: "numeric", month: "short", day: "numeric" });
}
function parseRepoUrl(url) {
  // Acepta https://github.com/dueño/repo, con o sin .git, con o sin rutas extra.
  const m = String(url || "").trim().match(/github\.com\/([^/\s#?]+)\/([^/\s#?]+)/i);
  if (!m) return null;
  return { owner: m[1], repo: m[2].replace(/\.git$/i, "") };
}

/* ---------- SECCIÓN 1: Búsqueda ---------- */

// a) Buscar en GitHub: abre la búsqueda web en una pestaña nueva.
$("btnGithubSearch").addEventListener("click", () => {
  const q = $("searchInput").value.trim();
  if (!q) { setStatus($("searchStatus"), "Escribe algo para buscar primero.", "error"); $("searchInput").focus(); return; }
  window.open("https://github.com/search?q=" + encodeURIComponent(q) + "&type=repositories", "_blank", "noopener");
});

// b) Buscar aquí: API pública GET /search/repositories?q=...
$("btnLocalSearch").addEventListener("click", () => {
  const q = $("searchInput").value.trim();
  if (!q) { setStatus($("searchStatus"), "Escribe algo para buscar primero.", "error"); $("searchInput").focus(); return; }
  state.query = q; state.page = 1;
  searchHere();
});
$("searchInput").addEventListener("keydown", (e) => { if (e.key === "Enter") $("btnLocalSearch").click(); });

async function searchHere() {
  const status = $("searchStatus"), rate = $("rateInfo");
  show(rate, false);
  setStatus(status, "Buscando en GitHub…");
  $("results").innerHTML = "";
  show($("pagination"), false);

  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(state.query)}&per_page=${PER_PAGE}&page=${state.page}&sort=stars&order=desc`;
  let res;
  try {
    res = await fetch(url, { headers: { Accept: "application/vnd.github+json" } });
  } catch {
    setStatus(status, "Sin conexión o GitHub no respondió. Revisa tu internet e inténtalo de nuevo.", "error");
    return;
  }

  // Aviso de límite de la API (60 peticiones/hora sin token).
  const remaining = res.headers.get("X-RateLimit-Remaining");
  const reset = res.headers.get("X-RateLimit-Reset");
  if (remaining !== null && Number(remaining) <= 5) {
    const when = reset ? new Date(Number(reset) * 1000).toLocaleTimeString("es-MX") : "pronto";
    rate.textContent = `⚠️ Quedan ${remaining} peticiones a la API pública de GitHub. El límite se restablece alrededor de las ${when}. Si se agota, usa “Buscar en GitHub”.`;
    show(rate, true);
  }

  if (res.status === 403) {
    setStatus(status, "Se agotó el límite de la API pública de GitHub (60/h sin token). Espera unos minutos o usa “Buscar en GitHub”.", "error");
    return;
  }
  if (res.status === 422) {
    setStatus(status, "Esa búsqueda no es válida para la API de GitHub. Prueba con palabras más simples.", "error");
    return;
  }
  if (!res.ok) {
    setStatus(status, `GitHub devolvió un error (${res.status}). Inténtalo de nuevo.`, "error");
    return;
  }

  const data = await res.json();
  state.totalCount = data.total_count || 0;
  state.totalPages = Math.max(1, Math.min(100, Math.ceil(state.totalCount / PER_PAGE))); // la API limita a 1.000 resultados
  if (!data.items || data.items.length === 0) {
    setStatus(status, "Sin resultados para esa búsqueda. Prueba con otras palabras.", "");
    return;
  }
  setStatus(status, `${state.totalCount.toLocaleString("es-MX")} repos encontrados · página ${state.page} de ${state.totalPages}`, "ok");
  renderResults(data.items);
  renderPagination();
}

function renderPagination() {
  show($("pagination"), state.totalPages > 1);
  $("pageInfo").textContent = `Página ${state.page} de ${state.totalPages}`;
  $("btnPrev").disabled = state.page <= 1;
  $("btnNext").disabled = state.page >= state.totalPages;
}
$("btnPrev").addEventListener("click", () => { if (state.page > 1) { state.page--; searchHere(); } });
$("btnNext").addEventListener("click", () => { if (state.page < state.totalPages) { state.page++; searchHere(); } });

function renderResults(items) {
  $("results").innerHTML = items.map((r) => {
    const full = escapeHtml(r.full_name);
    return `
    <article class="repo-card" data-owner="${escapeHtml(r.owner.login)}" data-repo="${escapeHtml(r.name)}">
      <h3><a href="${escapeHtml(r.html_url)}" target="_blank" rel="noopener">${full}</a></h3>
      <div class="repo-owner">
        <img src="${escapeHtml(r.owner.avatar_url)}" alt="" loading="lazy" />
        <span>${escapeHtml(r.owner.login)}</span>
      </div>
      <p class="repo-desc">${r.description ? escapeHtml(r.description) : "<span class='muted'>Sin descripción.</span>"}</p>
      <div class="repo-meta">
        <span>${r.language ? "● " + escapeHtml(r.language) : "Sin lenguaje principal"}</span>
        <span>⭐ ${Number(r.stargazers_count).toLocaleString("es-MX")}</span>
        <span>⑂ ${Number(r.forks_count).toLocaleString("es-MX")} forks</span>
        <span>Actualizado: ${fmtDate(r.updated_at)}</span>
      </div>
      <div class="repo-actions">
        <a class="btn btn-ghost" href="https://github.dev/${full}" target="_blank" rel="noopener">Abrir en github.dev</a>
        <button class="btn btn-ghost btn-pages" type="button" data-full="${full}">Ver en vivo</button>
        <button class="btn btn-primary btn-analyze" type="button">Analizar</button>
      </div>
      <p class="pages-note hidden"></p>
    </article>`;
  }).join("");

  // “Ver en vivo”: solo si el repo tiene GitHub Pages. Se comprueba por la API
  // GET /repos/{owner}/{repo}/pages (o el campo has_pages del repo).
  document.querySelectorAll(".btn-pages").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const card = btn.closest(".repo-card");
      const note = card.querySelector(".pages-note");
      const [owner, repo] = btn.dataset.full.split("/");
      btn.disabled = true; btn.textContent = "Comprobando Pages…";
      try {
        const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers: { Accept: "application/vnd.github+json" } });
        if (!res.ok) throw new Error("repo no legible");
        const info = await res.json();
        if (info.has_pages) {
          window.open(`https://${owner}.github.io/${repo}`, "_blank", "noopener");
          note.textContent = ""; show(note, false);
        } else {
          note.textContent = "Este repo no tiene GitHub Pages publicado, por eso no hay sitio en vivo.";
          show(note, true);
        }
      } catch {
        note.textContent = "No se pudo comprobar si tiene GitHub Pages (repo privado o límite de API).";
        show(note, true);
      }
      btn.disabled = false; btn.textContent = "Ver en vivo";
    });
  });

  // “Analizar”: pasa a la sección 2 con ese repo.
  document.querySelectorAll(".btn-analyze").forEach((btn) => {
    btn.addEventListener("click", () => {
      const card = btn.closest(".repo-card");
      startAnalysis({ owner: card.dataset.owner, repo: card.dataset.repo });
    });
  });
}

/* ---------- URL directa ---------- */
$("btnDirectAnalyze").addEventListener("click", () => {
  const parsed = parseRepoUrl($("directUrl").value);
  if (!parsed) {
    $("directError").textContent = "Esa URL no parece un repo de GitHub. Usa el formato https://github.com/dueño/repo";
    show($("directError"), true);
    return;
  }
  show($("directError"), false);
  startAnalysis(parsed);
});

/* ---------- SECCIÓN 2: Extractor de funcionalidades ---------- */
async function startAnalysis({ owner, repo }) {
  state.currentRepo = { owner, repo, fullName: `${owner}/${repo}` };
  show($("analyzeEmpty"), false);
  show($("analyzeBox"), true);
  show($("saveBox"), false);
  $("analyzeRepoName").textContent = state.currentRepo.fullName;
  $("analyzeRepoMeta").textContent = "";
  $("analyzeOutput").value = "";
  state.analysisText = "";
  setStatus($("analyzeStatus"), "Leyendo el árbol del repo por la API de GitHub…");
  document.getElementById("analizar").scrollIntoView({ behavior: "smooth" });

  // 1) Datos del repo (rama por defecto; si es privado o no existe, error claro).
  let info;
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers: { Accept: "application/vnd.github+json" } });
    if (res.status === 404) { setStatus($("analyzeStatus"), "Repo no encontrado o privado. La API pública no puede leer repos privados.", "error"); return; }
    if (res.status === 403) { setStatus($("analyzeStatus"), "Se agotó el límite de la API pública de GitHub. Inténtalo más tarde.", "error"); return; }
    if (!res.ok) { setStatus($("analyzeStatus"), `GitHub devolvió un error (${res.status}).`, "error"); return; }
    info = await res.json();
  } catch {
    setStatus($("analyzeStatus"), "Sin conexión o GitHub no respondió.", "error"); return;
  }
  state.currentRepo.defaultBranch = info.default_branch || "main";
  $("analyzeRepoMeta").textContent = `· ${info.language || "—"} · ⭐ ${Number(info.stargazers_count).toLocaleString("es-MX")} · rama ${state.currentRepo.defaultBranch}`;

  // 2) Árbol recursivo y filtrado: solo código, sin config genérica ni boilerplate.
  let tree;
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(state.currentRepo.defaultBranch)}?recursive=1`, { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) { setStatus($("analyzeStatus"), "No se pudo leer el árbol de archivos del repo.", "error"); return; }
    tree = (await res.json()).tree || [];
  } catch {
    setStatus($("analyzeStatus"), "No se pudo leer el árbol de archivos del repo.", "error"); return;
  }
  const candidates = tree
    .filter((f) => f.type === "blob" && CODE_EXT_RE.test(f.path) && !IGNORED_PATH_RE.test(f.path) && !IGNORED_FILE_RE.test(f.path) && (f.size || 0) <= MAX_FILE_BYTES)
    .sort((a, b) => (a.size || 0) - (b.size || 0)) // los más pequeños primero: suelen ser los módulos enfocados
    .slice(0, MAX_ANALYZE_FILES);

  if (candidates.length === 0) {
    setStatus($("analyzeStatus"), "No encontré archivos de código analizables en este repo (o solo tiene configuración / assets).", "error");
    return;
  }
  setStatus($("analyzeStatus"), `Leyendo ${candidates.length} archivo(s) de código por raw.githubusercontent.com…`);

  // 3) Contenido por raw.githubusercontent.com (sin descargar el repo).
  const files = [];
  for (const f of candidates) {
    try {
      const res = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(state.currentRepo.defaultBranch)}/${f.path.split("/").map(encodeURIComponent).join("/")}`);
      if (!res.ok) continue;
      const text = await res.text();
      if (text.length > MAX_FILE_BYTES) continue;
      files.push({ path: f.path, content: text.slice(0, MAX_FILE_BYTES) });
    } catch { /* un archivo que falla no bloquea el resto */ }
  }
  if (files.length === 0) {
    setStatus($("analyzeStatus"), "No se pudo leer el contenido de los archivos (repo privado o límite de API).", "error");
    return;
  }

  // 4) Análisis en el servidor (/api/analyze): ahí vive la clave de IA.
  //    Sin clave, el servidor usa un extractor heurístico local.
  setStatus($("analyzeStatus"), `Analizando ${files.length} archivo(s)… esto puede tardar unos segundos.`);
  try {
    const res = await fetch("/api/analyze", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner, repo, files }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setStatus($("analyzeStatus"), err.error || `El análisis falló (${res.status}).`, "error");
      return;
    }
    const data = await res.json();
    state.analysisText = (data.analysis || "").trim();
    if (!state.analysisText) { setStatus($("analyzeStatus"), "El análisis no devolvió funciones reutilizables para este repo.", "error"); return; }
    $("analyzeOutput").value = state.analysisText;
    setStatus($("analyzeStatus"), `Listo: ${files.length} archivo(s) leídos. Revisa el resultado y guárdalo abajo.`, "ok");
  } catch {
    setStatus($("analyzeStatus"), "No se pudo contactar con /api/analyze. Si estás en local sin Vercel, despliega primero el proyecto.", "error");
  }
}

$("btnCopyAnalysis").addEventListener("click", async () => {
  if (!state.analysisText) return;
  await navigator.clipboard.writeText(state.analysisText).catch(() => {});
  setStatus($("analyzeStatus"), "Análisis copiado al portapapeles.", "ok");
});

$("btnGoSave").addEventListener("click", async () => {
  if (!state.analysisText) { setStatus($("analyzeStatus"), "Primero analiza un repo.", "error"); return; }
  show($("saveBox"), true);
  $("saveBox").scrollIntoView({ behavior: "smooth", block: "nearest" });
  await loadTxtList();
});

/* --- Guardado: “¿En qué archivo .txt lo guardo, o creo uno nuevo?” --- */
async function loadTxtList() {
  setStatus($("txtListStatus"), "Buscando los .txt del proyecto…");
  $("txtList").innerHTML = "";
  try {
    const res = await fetch("/api/list-txt");
    if (!res.ok) throw new Error("list-txt " + res.status);
    const data = await res.json();
    const files = data.files || [];
    if (files.length === 0) {
      setStatus($("txtListStatus"), "Aún no hay archivos .txt en el proyecto. Crea uno nuevo abajo (sugerencia: funcionalidades.txt).");
    } else {
      setStatus($("txtListStatus"), `${files.length} archivo(s) .txt en el proyecto. Elige uno:`, "ok");
    }
    files.forEach((f, i) => {
      const label = document.createElement("label");
      label.className = "txt-option";
      label.innerHTML = `<input type="radio" name="txtChoice" value="${escapeHtml(f)}" ${i === 0 ? "checked" : ""} /> <code>${escapeHtml(f)}</code>`;
      label.querySelector("input").addEventListener("change", () => { state.selectedTxt = f; });
      $("txtList").appendChild(label);
    });
    if (files.length > 0) state.selectedTxt = files[0];
    refreshViewerOptions(files);
  } catch {
    setStatus($("txtListStatus"), "No se pudo listar los .txt (¿falta configurar GITHUB_TOKEN en Vercel?). Puedes copiar el análisis y guardarlo a mano.", "error");
  }
}

$("btnCreateNew").addEventListener("click", () => {
  const name = $("newTxtName").value.trim();
  if (!/^[A-Za-z0-9._-]+\.txt$/i.test(name)) {
    setStatus($("saveStatus"), "El nombre debe terminar en .txt y no llevar carpetas ni espacios.", "error");
    return;
  }
  state.selectedTxt = name;
  document.querySelectorAll('input[name="txtChoice"]').forEach((r) => { r.checked = false; });
  setStatus($("saveStatus"), `Se creará “${name}” al guardar.`, "ok");
});

// Cada análisis se AÑADE al final del archivo elegido, sin borrar lo anterior.
$("btnSaveTxt").addEventListener("click", async () => {
  if (!state.analysisText) { setStatus($("saveStatus"), "No hay análisis para guardar.", "error"); return; }
  const filename = state.selectedTxt || $("newTxtName").value.trim() || "funcionalidades.txt";
  setStatus($("saveStatus"), `Añadiendo al final de ${filename}…`);
  try {
    const res = await fetch("/api/save-txt", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename, content: state.analysisText }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setStatus($("saveStatus"), data.error || `No se pudo guardar (${res.status}).`, "error"); return; }
    setStatus($("saveStatus"), `Guardado en ${filename} (se añadió al final, sin borrar lo anterior).`, "ok");
    await loadTxtList();
    state.selectedTxt = filename;
  } catch {
    setStatus($("saveStatus"), "No se pudo contactar con /api/save-txt. Revisa las variables de entorno en Vercel.", "error");
  }
});

/* ---------- SECCIÓN 3: Visor del TXT ---------- */
function refreshViewerOptions(files) {
  const sel = $("viewerSelect");
  const current = sel.value;
  sel.innerHTML = '<option value="">— Elige un archivo .txt —</option>' +
    files.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join("");
  if (files.includes(current)) sel.value = current;
}

async function loadViewerList() {
  try {
    const res = await fetch("/api/list-txt");
    if (!res.ok) throw new Error();
    const data = await res.json();
    refreshViewerOptions(data.files || []);
  } catch { /* el visor muestra el error al intentar abrir un archivo */ }
}

$("btnRefreshViewer").addEventListener("click", loadViewerList);

$("viewerSelect").addEventListener("change", async () => {
  const file = $("viewerSelect").value;
  if (!file) { $("viewerContent").textContent = "Selecciona un archivo .txt para verlo aquí."; state.viewerText = ""; return; }
  setStatus($("viewerStatus"), `Leyendo ${file}…`);
  try {
    const res = await fetch("/api/get-txt?path=" + encodeURIComponent(file));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setStatus($("viewerStatus"), data.error || `No se pudo leer ${file}.`, "error"); return; }
    state.viewerText = data.content || "";
    state.viewerFile = file;
    renderViewer();
    $("viewerMeta").textContent = `${file} · ${(state.viewerText.length / 1024).toFixed(1)} KB`;
    setStatus($("viewerStatus"), "", "");
  } catch {
    setStatus($("viewerStatus"), "No se pudo leer el archivo.", "error");
  }
});

function renderViewer() {
  const q = $("viewerSearch").value.trim();
  const pre = $("viewerContent");
  if (!q) { pre.textContent = state.viewerText || "(archivo vacío)"; return; }
  // Buscador interno: resalta coincidencias sin modificar el texto guardado.
  const idx = state.viewerText.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) { pre.textContent = state.viewerText; $("viewerMeta").textContent = `Sin coincidencias para “${q}”.`; return; }
  const esc = escapeHtml(state.viewerText);
  const escQ = escapeHtml(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  pre.innerHTML = esc.replace(new RegExp(escQ, "gi"), (m) => `<mark>${m}</mark>`);
}
$("viewerSearch").addEventListener("input", renderViewer);

$("btnCopyViewer").addEventListener("click", async () => {
  if (!state.viewerText) return;
  await navigator.clipboard.writeText(state.viewerText).catch(() => {});
  setStatus($("viewerStatus"), "Contenido copiado al portapapeles.", "ok");
});

$("btnDownloadViewer").addEventListener("click", () => {
  if (!state.viewerText) return;
  const blob = new Blob([state.viewerText], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = state.viewerFile || "funcionalidades.txt";
  a.click();
  URL.revokeObjectURL(a.href);
});

// Al cargar, lista los .txt para el visor (si el servidor ya está configurado).
loadViewerList();
