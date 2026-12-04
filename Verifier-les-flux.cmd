@echo off
cd /d "%~dp0"
set /p SERIES_TEST=Nom de la serie qui pose probleme (laisser vide pour les tests standards) :
echo Verification en cours. Cela peut prendre quelques minutes...
node src\tools\verify-fluxes.js --series="%SERIES_TEST%"
if errorlevel 1 echo Le diagnostic a rencontre une erreur; consulte les messages ci-dessus.
echo.
echo Les resultats restent dans cette console et ne sont pas enregistres sur le disque.
pause
