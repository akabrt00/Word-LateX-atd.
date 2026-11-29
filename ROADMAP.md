# Roadmap

## Aktivní priorita — alfa a omega

Další dokončený celek 2026-11-07: jednotné Uložit pro hlavní i boční editor, viditelné tlačítko a potvrzení. Navazuje zjednodušení a včasná validace průvodce novým dokumentem.

Navazující celek: včasná validace složky, přehled založení, zotavení po chybě prvního otevření bez nového vytváření a krátká česká orientace v hlavní cestě. Automaticky ověřeno také skutečné otevření/uložení přes project.ts a DocumentSession. Následuje osobní desktopový průchod a podle něj odstranění dalších překážek; ochrana rozepsané práce při pádu aplikace a externí watcher zůstávají otevřené, nejsou nahrazené indikátorem uloženého textu.

Uživatel 2026-11-07 určil výhradní současné zaměření: **založit dokument → psát → uložit → získat PDF**. Ostatní níže uvedené funkční etapy jsou odložené. Každá další změna má tuto běžnou cestu zjednodušit nebo přímo podpořit její spolehlivost. Stav, akceptační scénáře a následující překážky jsou v [docs/UX_WORKFLOW.md](docs/UX_WORKFLOW.md).

V rámci aktivní priority 2026-11-07 doplněno rozlišení uloženého textu a aktuálnosti PDF včetně změn během překladu. Dále prověřit dostupnost běžného uložení pro oba editory a průvodce novým dokumentem; osobní desktopový průchod zůstává otevřený.

Upřesnění téhož dne: kompilaci a export pojmenovávat odděleně — Překompilovat obnoví náhled, Uložit PDF… uloží soubor do počítače. Nahradilo původní název Vytvořit PDF.

## Etapa 0 – audit a rozhodnutí

Vybrán Scribe MIT se zachováním historie. Audit, licence, architektura, AI návrh a design systém jsou připravené. Převzetí AGPL kódu není součástí rozhodnutí.

## Etapa 1 – pracovní základ 0.1

2026-11-05: na druhém Windows PC doplněn toolchain a ověřeno čisté sestavení i základní desktopový tok editace, uložení a PDF kompilace. Evidence a omezení jsou v docs/TEST_REPORT.md; další funkční etapy zůstávají beze změny.

Hlavním vzdáleným úložištěm projektu je od 2026-11-05 GitHub repozitář akabrt00/Word-LateX-atd. s větví main. Další dokončené úkoly se automaticky commitují a synchronizují podle AGENTS.md.

Samostatná identita, Tauri konfigurace, ukázkový vícesouborový projekt, přímý MiKTeX compiler fallback, explicitní notebook execution, vlastní ikony, AI centrum a experiment zdrojových transakcí. Průběžný stav akceptačních bodů a omezení je v docs/TEST_REPORT.md.

## Distribuční krok – 0.2 (2026-11-06)

Implementován updater nainstalované aplikace z privátních GitHub Releases, podpisy svázané s verzí, automatický Windows workflow po push na main a explicitní nabídka instalace s uložením dokumentů. Zdrojový projekt se uživatelům automaticky nesynchronizuje. Testy, skutečný stav kanálu a zbývající ověření instalace/restartu jsou v docs/TEST_REPORT.md. Před veřejnou distribucí zbývá Authenticode, čistá VM a ověření všech instalačních cest.

Ověřeno automatické vydání 0.2.5, skutečné privátní stažení a odmítnutí podvrženého balíčku/verze. Další akceptační krok: ručně nainstalovat bootstrap a na čistém Windows účtu provést skutečný upgrade se zachováním projektu a restartem. Optimalizace CI cache je oddělena od tohoto již funkčního distribučního toku.

## Bezprostřední další etapa – bezpečná editace

2026-11-07: uživatel upřesnil jednoduchost jako snadnou práci v programu. Obnovena animovaná ukázka v českém obsahu a TUL vzhledu; import je opět přímo dostupný bez rozbalování. Další úpravy mají zkracovat běžné pracovní postupy a používat srozumitelné ovládání a předvolby podle DESIGN_SYSTEM.md.

Příští UX průchody hodnotit podle běžných scénářů založit dokument → psát → uložit → získat PDF. Sledovat nutné kroky, zbytečné volby a pochopitelnost výsledku; automatické skrytí ovladačů samo o sobě není akceptační kritérium.

2026-11-07: spojeny historie obou PC včetně podepsaných aktualizací a editace semestrálních údajů. Místní rozpracované průvodce ostatními TUL šablonami jsou zachované odděleně od synchronizačního commitu. Živé GUI a instalační kontroly při tomto předání neproběhly.

Druhý krok vytvářecího průvodce doplněn pro závěrečnou práci (BP/DP), prezentaci a poster. Dodatečná editace nyní funguje u semestrálky a podporovaných prezentací. Další rozšíření metadat: editace ve stávajících závěrečných pracích a posterech.

2026-11-07: dokončeny a ověřeny rozpracované průvodce včetně 21 bezokenních kontrol skutečných formulářů a PDF integrací všech tří nových předvoleb. Ověřeny návrat, oddělené rozepsané údaje, chyby a ochrana proti duplicitnímu vytvoření. Následně doplněna editace prezentací; navazuje editace závěrečných prací a posterů.

Implementován formulář Údaje práce pro dodatečnou úpravu titulní strany existující semestrálky, s načtením ze zdroje, kontrolou revizí zdroje/stylu a samostatnými body historie. 2026-11-07: rozšířen o prezentace včetně skutečného PDF po změně názvu, autorky, fakulty a data. Opravena editace ručně přeuspořádaných deklarací v semestrálce a odlišeno selhání obnovení editoru po úspěšném zápisu. Další rozšíření: závěrečné práce a postery.

Zpřehledněny popisky podkladů a písem ve stromu souborů jako Vzhled šablony; fyzické cesty se nemění.

Dokončeny české popisky panelu Soubory, jeho tlačítek, místních nabídek a dialogů pro práci se soubory. Překlad ostatních panelů a hlavní nabídky zbývá.

2026-11-06: živě ověřeno založení semestrálky se dvěma autory, české nabídky a popisky podkladů, odmítnutí cesty mimo projekt, vytvoření/uložení poznámek a PDF bez chyb či varování. Regrese: 11 frontendových, 36 Rust a dvě skutečné PDF integrace prošly; omezení v TEST_REPORT.md.

Pracovní prostor a základní TUL předvolby: implementována globální složka nových dokumentů, trvalá výchozí šablona a vytvoření samostatné kopie čtyř univerzitních balíčků. Doplněn výběr překladače a bibliografie podle projektu. Semestrální práce má dvoukrokový průvodce součástí TUL a údaji titulní strany včetně seznamu autorů pro skupinové práce, ověřený až do PDF. Průvodci závěrečnou prací, prezentací a posterem jsou také implementovaní; navazuje dodatečná editace jejich údajů a správa verzí šablon. Originální archivy zůstávají nezměněné.

1. Nativní smoke test, Rust regresní sada a DEBUG EXE/MSI build jsou dokončené. Navázat release buildem a ověřením instalace/odinstalace na čistém Windows účtu bez vývojových nástrojů.
2. Revizní read/save pro hlavní a boční editor i notebooky implementován v documents.rs, včetně konfliktového dialogu a zastavení zavření po chybě. Další krok: převést starší integrační write_file volání na povinné revize, doplnit filesystem watcher, obnovu po pádu a dále vyjmout files/compiler z lib.rs. Optimistická kontrola neřeší celý TOCTOU závod s cizími procesy (ADR-007).
3. Compiler worker: fronta, timeout, cancel, stdout/stderr limit, bezpečný profil prostředí, trust pro projekt a samostatná konfigurace enginu. Test: nekonečný TeX se ukončí, cizí soubor se nepřepíše, starý PDF není nový výsledek.
4. Zapojit parser pouze pro analýzu korpusu. Rozsahy a opaque uzly pro neznámá makra, komentáře, catcode, verbatim a vlastní prostředí; ukládání stále přes zdrojové patche. Test: bezzměnové otevření/uložení zachová bajty.
5. Minimalistická vizuální projekce nadpisů a prostých odstavců v Tiptap/ProseMirror; žádná plná HTML serializace. Podporovaný serializer jen pro lokální editaci. Test: zdroj → vizuální úprava → zdroj → znovuotevření a undo zachová okolní zdroj.
6. UI režimy LaTeX/Hybrid/Word až po funkčním napojení. Neznámý blok přepne do zdroje; přímá změna zdroje invaliduje projekci. Paginace je aproximace, PDF zůstává autorita.
7. Dokončit české popisky hlavního toku a testy klávesnice, focusu a obou motivů.

Definition of done této etapy: tři režimy bezpečně upraví podporovaný jednoduchý dokument, neznámé bloky zůstanou beze změny, externí konflikt je odmítnut, autosave se zotaví po pádu a PDF odpovídá označené revizi. Distribuční verze 0.2 sama tato kritéria bezpečné vizuální editace nenaplňuje.

## Etapa 2 – základ Word Mode

Styly, formátování a image insertion (soubor, paste, drop), resize a základní popisky. Přidat fixture/regression test pro každý typ uzlu. Paginaci rozvíjet po měřeních výkonu.

## Etapa 3 – agent

Nejprve lokální fake provider pro smluvní testy a permission broker; potom uživatelem nastavený první reálný provider. Read/search → plan → propose diff → approve → compile → checkpoint/rollback. Ověřit prompt injection, omezení souborů, odvolání oprávnění a zachování citací.

## Etapa 4 – odborné objekty

Nedestruktivní crop/rotate, skupiny obrázků, subcaption, podporované obtékání; tabulky merge/width; MathLive + amsmath; BibTeX/biber; TikZ/pgfplots a schválená data. Průvodce tulthesis s verzovanými šablonami po ověření licencí a fakultních pravidel. Další AI adaptéry.

## Etapa 5 – vydání

Výkon a velké projekty, recovery, plná přístupnost, čistá Windows VM, podepsané MSI/NSIS a updater s vlastními klíči. Kompletní licence/SBOM, ověření značek a dokumentace. Sites projekt analyzovat až po dodání zdrojů.

Časové odhady nepředstírají znalost rozsahu obecného LaTeX parseru. Každý krok má malý měřitelný akceptační scénář, samostatný commit a záznam testů.

## BASELINE-003 — 29. 11. 2026

BASELINE-003 uzavřela regresi souběhu při vytvoření formátu. Úplný offline bundle a zrušení běžící kompilace zůstávají otevřené.
