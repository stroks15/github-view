# 🔎 Explorador de Repos

Aplicación web **responsiva, móvil primero, tema oscuro**, lista para desplegar en Vercel.

Busca repositorios en GitHub, los abre en `github.dev`, comprueba si tienen GitHub Pages, extrae **solo módulos y funciones reutilizables** y los guarda —añadiéndolos al final, sin borrar nada— en un archivo `.txt` de **este mismo repositorio**.

> No se descarga ningún repo ni ZIP. Los archivos se leen solo por la API de GitHub (`git/trees` y `contents`) o por `raw.githubusercontent.com`.

## Secciones

### 1 · Buscar y ver repos
- **Buscar en GitHub**: abre `github.com/search?q=TEXTO&type=repositories` en una pestaña nueva.
- **Buscar aquí**: consulta la API pública `GET /search/repositories?q=…` y muestra tarjetas con nombre, dueño, descripción, lenguaje, ⭐, forks y fecha de actualización, con **paginación** (9 por página).
  - Si se agota el límite de la API pública (60 peticiones/hora sin token), muestra un aviso claro con la hora de restablecimiento.
- Cada tarjeta tiene:
  - **Abrir en github.dev** → `https://github.dev/{dueño}/{repo}` (ver y navegar el código sin descargar nada).
  - **Ver en vivo** → `https://{dueño}.github.io/{repo}`. Antes comprueba por la API si el repo tiene GitHub Pages; si no, muestra un aviso y no abre un enlace roto.
  - **Analizar** → pasa a la sección 2 con ese repo.
- Campo para **pegar directamente la URL de un repo** (`https://github.com/dueño/repo`) y analizarlo.

### 2 · Extractor de funcionalidades
Al presionar **Analizar**:
1. Lee el repo por la API pública (`/repos/{owner}/{repo}` y `/git/trees/{rama}?recursive=1`).
2. Filtra: solo código (`.js/.ts/.py/.java/.go/.rs…`), sin `node_modules`, `dist`, locks, ni archivos de configuración genérica / boilerplate. Máx. 25 archivos, 60 KB c/u.
3. Lee el contenido por `raw.githubusercontent.com`.
4. Envía esos archivos a `POST /api/analyze`, que extrae **solo funciones/módulos reutilizables** con la plantilla exacta:

```text
==================================================
REPO DE ORIGEN: [Nombre del repositorio]
FUNCIÓN / MÓDULO: [Nombre claro de la característica]
QUÉ HACE: [Explicación breve y técnica de su propósito]
CÓMO FUNCIONA (LÓGICA): [Pasos clave, flujo de datos, endpoints o librerías que usa]
DEPENDENCIAS / REQUISITOS: [APIs, paquetes, permisos o configuraciones necesarias]
FRAGMENTO CLAVE O FIRMA: [Solo la función principal, estructura de datos o configuración crítica]
==================================================
```

Si una función depende de otra, se indica en `DEPENDENCIAS / REQUISITOS`. El formato es limpio para poder concatenar resultados de varios repos en el mismo `.txt`.

**Antes de guardar, la app pregunta:** «¿En qué archivo .txt lo guardo, o creo uno nuevo?» — muestra los `.txt` existentes del repo y la opción **Crear nuevo** (sugerencia: `funcionalidades.txt`). Cada análisis se **añade al final** del archivo elegido.

### 3 · Mis funcionalidades (visor del TXT)
- Lee y muestra el `.txt` dentro de la misma página: texto **monoespaciado**, **buscador interno** (resalta coincidencias), botón **copiar** y botón **descargar**.
- El `.txt` se guarda en **este mismo repo** mediante la API de GitHub (`PUT /repos/{owner}/{repo}/contents/{ruta}`, enviando el `sha` si el archivo ya existe).

## Seguridad

El **token de GitHub y la clave de IA NUNCA van en el código del navegador**. Viven como variables de entorno en Vercel y solo las usan las funciones serverless de `/api/*`:

| Función | Qué hace | Secreto que usa |
|---|---|---|
| `POST /api/analyze` | Analiza el código (IA o extractor local) | `OPENAI_API_KEY` (opcional) |
| `GET /api/list-txt` | Lista los `.txt` del repo | `GITHUB_TOKEN` |
| `GET /api/get-txt` | Lee un `.txt` del repo | `GITHUB_TOKEN` |
| `POST /api/save-txt` | Añade el análisis al final del `.txt` | `GITHUB_TOKEN` |

El frontend solo llama a esas funciones. Sin `GITHUB_TOKEN`, el guardado y el visor muestran un error claro; sin `OPENAI_API_KEY`, el análisis usa un extractor heurístico local (sin IA).

## Estructura

```text
index.html          Página única con las 3 secciones
styles.css          Tema oscuro, móvil primero
app.js              Búsqueda, tarjetas, análisis, guardado y visor (sin secretos)
api/_lib.js         Constantes y helpers del servidor (repo del proyecto, headers)
api/analyze.js      POST /api/analyze
api/list-txt.js     GET /api/list-txt
api/get-txt.js      GET /api/get-txt?path=funcionalidades.txt
api/save-txt.js     POST /api/save-txt
funcionalidades.txt Archivo inicial donde se acumulan los análisis
vercel.json         Config de Vercel (sitio estático + funciones /api/*)
.env.example        Plantilla de variables de entorno (sin valores reales)
```

## Variables de entorno (configurar en Vercel)

Copia los valores de `.env.example`. Lista completa:

| Variable | Obligatoria | Valor |
|---|---|---|
| `GITHUB_TOKEN` | **Sí** (para guardar/leer .txt) | Token fine-grained con `Contents: Read and write`, **solo** para `stroks15/github-view` |
| `GITHUB_OWNER` | No (defecto `stroks15`) | Dueño del repo del proyecto |
| `GITHUB_REPO` | No (defecto `github-view`) | Repo del proyecto |
| `GITHUB_BRANCH` | No (defecto `main`) | Rama del repo del proyecto |
| `OPENAI_API_KEY` | No (sin ella, extractor local) | Clave de OpenAI o compatible |
| `OPENAI_MODEL` | No (defecto `gpt-4o-mini`) | Modelo a usar |
| `OPENAI_BASE_URL` | No (defecto `https://api.openai.com/v1`) | Endpoint compatible con OpenAI |

### Cómo crear el `GITHUB_TOKEN`
GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token:
- **Repository access:** Only select repositories → `github-view`
- **Permissions → Repository permissions → Contents:** Read and write
- Expiration: la que prefieras (recomendado 90 días y renovarlo; si caduca, el guardado avisará).

## Despliegue en Vercel (pasos)

1. **Sube este código a GitHub** (repo `stroks15/github-view`, rama `main`).
2. Entra en [vercel.com](https://vercel.com) → **Add New → Project** → **Import** el repo `stroks15/github-view`.
3. Framework Preset: **Other** (es un sitio estático + funciones serverless, no necesita build).
4. **Environment Variables**: añade `GITHUB_TOKEN` (y `OPENAI_API_KEY` si quieres análisis con IA; las demás son opcionales). Márcalas para **Production** (y Preview si quieres probar en previews).
5. **Deploy**. Vercel publicará el sitio y las funciones `/api/*`.
6. Abre la URL, busca un repo, analízalo y guárdalo en `funcionalidades.txt`. El commit aparecerá en el repo como «Añadir funcionalidades a funcionalidades.txt».

### Desarrollo local
```bash
npm i -g vercel   # solo la primera vez
cp .env.example .env   # y rellena los valores
vercel dev        # sirve el frontend + /api/* en http://localhost:3000
```

Sin `vercel dev`, abrir `index.html` directamente solo permite la búsqueda y el análisis de lectura; el guardado y el visor necesitan las funciones `/api/*` (Vercel).

## Estados de carga y errores
- Repo privado o inexistente → «Repo no encontrado o privado».
- Límite de la API pública agotado → aviso con hora de restablecimiento.
- Archivo muy grande → se omite del análisis o se rechaza al leer/guardar con mensaje claro.
- Repo sin Pages → aviso en la tarjeta, sin enlace roto.
- Sin `GITHUB_TOKEN` / sin `OPENAI_API_KEY` → error claro en la sección, con fallback local en el análisis.
