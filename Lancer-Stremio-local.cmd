@echo off
cd /d "%~dp0"
set PORT=3000
rem BASE_URL doit pointer vers le serveur local : sans cela le logo et les liens
rem du relais HLS renvoient vers l'instance Render au lieu de cette machine.
set BASE_URL=http://127.0.0.1:3000
echo Serveur local Stremio : http://127.0.0.1:3000/manifest.json
echo Garde cette fenetre ouverte pendant le test dans Stremio.
node stream-proxy.js
pause
