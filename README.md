# 🎭 VRM Motion Capture

Captura movimiento de tu cuerpo con la webcam y sincronízalo en tiempo real con un avatar VRM 3D.

**Tecnologías:**  Three.js · @pixiv/three-vrm · MediaPipe Holistic

---

## ✨ Características

- 📂 **Carga cualquier modelo VRM** — arrastra y suelta o usa el selector
- 🦴 **Sincronización de huesos completa** — brazos, piernas, spine, cuello
- 🤚 **Tracking de manos y dedos** — curvatura dedo a dedo
- 😊 **Expresiones faciales automáticas** — parpadeo, boca, sonrisa, mirada
- 👁 **Tracking de iris** — sigue la mirada del usuario
- ⚙️ **Ajustes en tiempo real** — suavizado, escala de mirada, toggles
- 🎬 **Overlay esqueleto** — visualiza los landmarks en la webcam
- 🖤🤍💗 **Interfaz minimalista** — blanco y negro con detalles rosas (fondo oscuro opcional)
- 🖼 **Mundo editable** — añade imágenes flotantes (mover / rotar / escalar con el gizmo; teclas `W` `E` `R`, `Supr` para borrar)
- 🌅 **Entornos HDR** — carga `.hdr` / `.exr` como fondo e iluminación, con intensidad y rotación
- 🟫 **Suelo con imagen** — plano en el suelo con tu imagen, tamaño ajustable y modo mosaico
- 🧍 **Movimiento mejorado** — filtro One-Euro (menos temblor, sin retraso), hombros que acompañan al brazo, torso en 3 huesos, dedos que se relajan, respiración y parpadeo en reposo
- 📥 **Arrastrar y soltar** — suelta un `.vrm`, una imagen o un `.hdr` directamente sobre la escena

---

## 🚀 Cómo ejecutar

### Opción A — Doble clic (Windows)

Ejecuta **`iniciar.bat`** (requiere [Node.js](https://nodejs.org) instalado).

### Opción B — Terminal

```bash
node server.js
# Luego abre http://localhost:7700 en tu navegador
```

### Opción C — Electron (app de escritorio)

```bash
npm install
npm run electron
```

### Opción D — EXE instalable

```bash
npm install
npm run build-win
# El instalador aparece en la carpeta dist/
```

---

## 📦 Estructura del proyecto

```
vrm-mocap/
├── index.html          # UI principal
├── app.js              # Lógica Three.js + VRM + MediaPipe
├── server.js           # Servidor de desarrollo
├── iniciar.bat         # Lanzador Windows (doble clic)
├── iniciar.sh          # Lanzador macOS/Linux
├── package.json        # Dependencias y scripts
├── electron/
│   └── main.js         # Proceso principal de Electron
└── models/             # Coloca aquí tus VRM (opcional)
```

---

## 🕹 Uso

1. **Carga un modelo VRM** con el botón o arrastrando el archivo
2. Haz clic en **"Iniciar Cámara"** (permite acceso a webcam)
3. Colócate frente a la cámara, **de frente, con buena iluminación**
4. ¡El avatar te copia!

### Consejos para mejor tracking

- Iluminación frontal uniforme
- Mantente a 1-2 m de la cámara
- Fondo simple o contrastado
- Ajusta el **suavizado** según tu preferencia (más alto = más fluido pero con lag)

---

## 🌐 Subir a GitHub Pages

1. Crea un repositorio en GitHub
2. Sube todos los archivos (excepto `node_modules/` y `dist/`)
3. En **Settings → Pages**, selecciona `main` branch y `/ (root)`
4. ⚠️ GitHub Pages no tiene los headers CORS necesarios para MediaPipe. Usa [Vercel](https://vercel.com) o [Netlify](https://netlify.com) con un archivo `netlify.toml`:

```toml
[[headers]]
  for = "/*"
  [headers.values]
    Cross-Origin-Opener-Policy = "same-origin"
    Cross-Origin-Embedder-Policy = "require-corp"
```

---

## 📋 Requisitos

| Requisito | Versión mínima |
|-----------|---------------|
| Node.js   | 18+           |
| Navegador | Chrome 90+ / Edge 90+ / Firefox 90+ |
| Webcam    | Cualquiera    |
| GPU       | Recomendado (WebGL2) |

---

## 🛠 Desarrollo

```bash
npm install          # instala Electron + electron-builder
npm run electron     # ejecuta en modo desarrollo
npm run build-win    # construye .exe para Windows
npm run build-mac    # construye .dmg para macOS
npm run build-linux  # construye .AppImage para Linux
```
