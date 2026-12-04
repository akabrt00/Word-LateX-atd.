@echo off
setlocal
set "HERE=%~dp0"
set "ZIP=%TEMP%\TUL-Writer-Lab-%RANDOM%.zip"
set "TARGET=%USERPROFILE%\TUL-Writer-Lab"
if exist "%TARGET%" goto there
for %%N in (1 2 3 4) do if not exist "%HERE%TUL-Writer-Lab.zip.00%%N" goto missing
echo Spojuji casti...
copy /b "%HERE%TUL-Writer-Lab.zip.001"+"%HERE%TUL-Writer-Lab.zip.002"+"%HERE%TUL-Writer-Lab.zip.003"+"%HERE%TUL-Writer-Lab.zip.004" "%ZIP%" >nul || goto fail
echo Kontroluji soucet...
"%SystemRoot%\System32\certutil.exe" -hashfile "%ZIP%" SHA256 | "%SystemRoot%\System32\findstr.exe" /i /c:"1aa1a3a40e052774c03cd515ad88565c18504d79ea85ada9dc06065fd39fe5e1" >nul || goto damaged
echo Rozbaluji do %TARGET% (asi minutu)...
"%SystemRoot%\System32\tar.exe" -xf "%ZIP%" -C "%USERPROFILE%" || goto fail
del "%ZIP%" >nul 2>&1
echo Hotovo. Spustte Open-ZIP.cmd ve slozce, ktera se otevre.
if not "%TUL_NO_OPEN%"=="1" start "" "%TARGET%"
if not "%TUL_NO_OPEN%"=="1" pause
exit /b 0
:there
echo Slozka %TARGET% uz existuje. Prejmenujte ji nebo smazte a spustte znovu.
goto end
:missing
echo Chybi nektera ze ctyr casti TUL-Writer-Lab.zip.001 az .004. Stahnete vsechny do jedne slozky.
goto end
:damaged
echo Casti jsou poskozene nebo neuplne. Stahnete je znovu.
goto end
:fail
echo Nepodarilo se. Zkontrolujte misto na disku (potreba asi 1,5 GB).
:end
if exist "%ZIP%" del "%ZIP%" >nul 2>&1
if not "%TUL_NO_OPEN%"=="1" pause
exit /b 1
