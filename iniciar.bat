@echo off
chcp 65001 >nul
title 🎭 VRM Motion Capture
cd /d "%~dp0"

echo.
echo  ============================================
echo   VRM Motion Capture  -  iniciando...
echo  ============================================
echo.

REM Detecta Node.js en rutas comunes
set NODE_EXE=
for %%P in (
  "%ProgramFiles%\nodejs\node.exe"
  "%ProgramFiles(x86)%\nodejs\node.exe"
  "%LOCALAPPDATA%\Programs\nodejs\node.exe"
) do (
  if exist %%P set NODE_EXE=%%P
)

REM Si no está en rutas fijas, busca en PATH
if "%NODE_EXE%"=="" (
  where node >nul 2>&1 && set NODE_EXE=node
)

if "%NODE_EXE%"=="" (
  echo [ERROR] Node.js no encontrado.
  echo.
  echo  Instala Node.js desde https://nodejs.org/
  echo  (versión LTS recomendada)
  echo.
  pause
  exit /b 1
)

echo  Usando: %NODE_EXE%
echo  Iniciando servidor en http://localhost:7700 ...
echo.
echo  Cierra esta ventana para detener el servidor.
echo.

%NODE_EXE% server.js
pause
