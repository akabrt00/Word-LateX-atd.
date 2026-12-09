# Changelog TUL Writer

Původní historie Scribe je v docs/upstream/CHANGELOG.md a v Git historii.

## Hybrid Lab: Word režim předá autora revize a import z Wordu jde mimo sledování (2026-12-09)

- Po zapnutí Revize → Sledovat změny ve Word režimu (i automatickém) se nastaví `trackPrefs.author = { id, name }` se stejným id, jaké dostane `\definechangesauthor` v hlavním souboru. LaTeX editor tak už neznačí `id=Me` podle prázdného profilu. Vypnutí sledování nebo ztráta autora z preambule (Ctrl+Z) ho zase vynuluje.
- Import z Wordu vkládá řádek `\input{…}` do otevřeného hlavního souboru s `userEvent: "import.docx"` místo `"input"`, takže ho tracker vůbec nevidí (samostatný řádek, Ctrl+Z ho vrátí). Pojistkou je `untrackableReason` z předchozí opravy.

## Sledování změn nerozbije import ani bloky textu (2026-12-08)

- Se zapnutým sledováním změn se do `\added{…}`/`\deleted{…}` už nebalí text, který by značku rozbil: řádek `\input`/`\include` (import z Wordu), prázdný řádek mezi odstavci, prostředí, nadpis, `\item`, neescapované `%` a vložený text s nevyváženými složenými závorkami. Takový zásah projde nesledovaně a lišta řekne proč. Blok vložený doprostřed vlastní vložené změny ji rozdělí, takže blok zůstane mimo značku.
- `trackPrefs.author` umožní režimu, který se na jméno revizora ptá sám (Word režim), předat stejné id značkám i preambuli. Bez něj zůstává dosavadní chování podle profilu.
- Po zapnutí revizí se před `\usepackage{changes}` přidá `\setlength{\marginparwidth}{2cm}` (jen když ho práce nemá), takže zmizí varování todonotes `marginparwidth < 2cm`. Barvy autorů jsou jen tmavé základní barvy xcolor; bledá `orange` a `cyan` už se nepřidělují (dříve definovaní autoři si barvu nechávají).
- Nový test `tests/trackmarkup.test.mjs` včetně případu z ručního testu 2026-12-08 (`\added[id=Me]{\input{kapitoly/z-wordu}…}` → `Undefined changes author: Me`).

## Založení, první otevření a orientace (2026-11-07)

- Průvodce má samostatný posuvný obsah a stále viditelnou spodní lištu Zpět/Zrušit/Pokračovat, ověřenou v obou TUL motivech při 820 × 620. Ostatní formuláře zachovávají své rozložení.

- Průvodce včas odmítne neplatné názvy složek Windows a odstraní okolní mezery. Srozumitelnější popis šablon a rozdílu složka/titulní název; cílová cesta a šablona zůstávají viditelné v druhém kroku.
- Vytvoření a otevření jsou samostatné stavy. Po chybě otevření se nabídne opakování nad existujícím projektem, nikoli další vytváření. Nový dokument musí skutečně otevřít hlavní soubor; běžná obnova kapitoly existujícího projektu zůstává.
- Český čtyřkrokový průvodce běžnou prací, přístupné popisky, návrat fokusu a zrušení opožděného startu po změně projektu. Šipky v editoru průvodce neovládají. Český ukazatel hlavního souboru kompilace.
- Nová browserová regrese skutečného otevírání a revizního ukládání; stabilnější příprava izolovaného Vite testu a volitelné snímky obou TUL motivů.

## Jednotné uložení otevřených změn (2026-11-07)

- Viditelné Uložit v hlavní liště; nabídka a Ctrl+S v obou editorech nyní ukládají hlavní i boční zdroj nezávisle na fokusu. Náhled v hlavním panelu neblokuje uložení bočního textu.
- Průběh, potvrzení dokončení, zámek dvojího stisku, zachování neuložených změn při chybě nebo psaní během ukládání. Automatická kompilace navazuje až na úspěšné uložení obou editorů.
- Lišta se v úzkém okně zalamuje; Vim :wq nezavře neuloženou práci ani soubor jiného projektu.

## Kompilace a uložení PDF jako dvě akce (2026-11-07)

- Na upřesnění uživatele změněno Vytvořit PDF na Překompilovat: uloží otevřené změny a obnoví náhled. Samostatné Uložit PDF… ukládá zobrazený výsledek do počítače.
- Sjednocené hlavní a kontextové akce, nabídka Kompilace, volby automatické kompilace, průběh, chyby a upozornění na starší náhled. Úspěšná kompilace hlásí aktualizaci náhledu; uloženou kopii potvrzuje až export.

## Uložený text a aktuálnost PDF (2026-11-07)

- Samostatný stav otevřených změn a upozornění nad starším PDF s přímou akcí Vytvořit PDF. Uložení hlavního či bočního editoru nezamění staré PDF za aktuální.
- Překlad zachytí revizi změn; psaní během jeho běhu zůstane označené i po dokončení. PDF bez doložené revize se označuje jako neověřené. Stav nepředstírá sledování souborů mimo aplikaci.
- Změny údajů práce a načtení zdroje po konfliktu zneplatní aktuálnost. Přejmenovaný boční soubor si zachová stav neuložených změn.

## Hlavní pracovní cesta — první iterace (2026-11-07)

- Výhradní priorita projektu je nyní založit dokument → psát → uložit → získat PDF. Scénáře a další překážky jsou v docs/UX_WORKFLOW.md; jiné funkční etapy jsou odložené.
- Vytvořit PDF s viditelnou informací o automatickém uložení, přímou akcí v prázdném náhledu a českým průběhem. Uložit PDF má textový ovladač i položku v nabídce Soubor; související volby a panel problémů jsou česky.
- Export zachytí bajty zobrazeného PDF před otevřením dialogu a atomicky uloží vybranou kopii. Další překlad ani změna projektu ji nezamění; nepřijímá jinou příponu než PDF. Zrušení nebo chyba se správně odliší od úspěchu.
- Dokončený překlad nebo náhled pro jiný projekt se nepublikuje v aktuálním projektu. Uložení změn, tvorba PDF a export mají ochranu proti souběžnému opakování; chybný náhled se nenabízí k exportu. Ověření a omezení v docs/TEST_REPORT.md.

## TUL ukázka a jednoduchá práce – 2026-11-07

- Po upřesnění uživatele obnovena animace psaní a vznikající stránky s českým obsahem, typografií Inter a fialovým akcentem TUL Writeru. Barvy zdroje respektují motiv; hotová stránka zůstává bílá. Ukázku lze pozastavit, obnovit a přehrát znovu, omezený pohyb dostává statický výsledek.
- Import vrácen přímo na úvod bez dalšího rozbalování. Zásada jednoduchosti v pravidlech projektu nově výslovně znamená jednoduché pracovní postupy a dostupné ovládání.

## Jednodušší rozhraní – 2026-11-07

- Klidnější úvod s novým dokumentem, otevřením projektu a posledními pracemi. Import, nastavení, nástroje a zkratky zůstávají pod Další možnosti; chybějící překladač je automaticky odkryje.
- Odstraněna dekorativní animace a nadbytečný popisek režimu v pracovní liště. Barva názvu respektuje motiv; diagnostika a přehled zkratek jsou česky, Python je označen jako volitelný. Návrhový směr je uložen v DESIGN_SYSTEM.md.

## Údaje prezentací – 2026-11-07

- Údaje práce nově upravují také podporované existující prezentace TUL: fakulta, název, autoři, pracoviště, datum a kontakty. Změny mají kontrolu revize main.tex a samostatnou historii; snímky a jiné soubory se zachovávají.
- Společný formulář rozlišuje semestrálku a prezentaci, zastaví se při konfliktu editorů a chrání rozepsané hodnoty. Úspěšné uložení následované chybou načtení editoru nenabízí opakovaný zápis se zastaralou revizí.
- Opraveno aplikování více změn v semestrálce s ručně přeuspořádanými deklaracemi: patche se nyní řadí podle zdrojových pozic. Nové regresní kontroly metadat přidány do Windows release workflow. Ověření a omezení v docs/TEST_REPORT.md.

## Dokončení průvodců – 2026-11-07

- Dokončena a regresně ověřena rozpracovaná podpora zakládání závěrečné práce, prezentace a posteru. Datum prezentace má stejný rozsah jako backend; otevřený průvodce nepředává klávesové zkratky hlavní aplikaci.
- Přidán opakovatelný bezokenní test skutečného formuláře přes `npm run test:workspace`. Ověřeno 21 kontrol prohlížeče, 50 Rust testů a tři skutečné PDF překlady personalizovaných šablon; podrobnosti a vynechané kontroly v docs/TEST_REPORT.md.

## Synchronizace – 2026-11-07

- Spojeny samostatné historie obou PC: podepsané soukromé aktualizace a místní úpravy semestrálních dokumentů. Zachována historie i rozpracované průvodce dalšími šablonami; opraven kolidující identifikátor rozhodnutí updateru na ADR-012.

## Vývoj – 2026-11-06

- Druhý krok nového dokumentu také pro závěrečnou práci, prezentaci a poster. Závěrečná práce nabízí BP/DP, český/anglický název, autora, vedoucího, program, volitelný obor, rok a variantu prohlášení. Prezentace a poster podporují více autorů, pracoviště a nepovinné kontakty.
- Formuláře zachovávají rozepsané údaje při návratu i přepnutí šablony. Před založením se validují správný typ údajů a přesná struktura přibalené šablony; původní ZIP se nemění. Prázdný dokument zůstává jednokrokový.
- Tlačítko Údaje práce pro dodatečnou úpravu titulní strany semestrálky TUL: aktuální název, autoři, součást, předmět, rok, datum a verze se načtou ze zdroje. Změny zachovávají okolní LaTeX a mají samostatné body historie.
- Kontrola revizí zdroje i stylu, odmítnutí vlastních maker a nejednoznačných deklarací, přizpůsobení popisku počtu autorů a chráněné obnovení zdroje při chybě zápisu stylu. Pole jsou sdílená s průvodcem nového dokumentu.

## Ověření – 2026-11-06

- Zopakováno 11 frontendových a 36 Rust testů i dva skutečné PDF překlady. Živě ověřen český panel Soubory, popisky vzhledu šablony, odmítnutí cesty mimo projekt, uložení českých poznámek a založení semestrálky se dvěma autory až do PDF bez chyb a varování. Produkční kód se při tomto ověření neměnil; podrobnosti a neprovedené kontroly v docs/TEST_REPORT.md.

## 0.2 – podepsané aktualizace (2026-11-06)

- Vlastní aktualizace Windows x64 ze soukromých GitHub Releases, kontrola po spuštění a přes nabídku Help. Instalace vyžaduje kliknutí uživatele, ověřený podpis a úspěšné uložení otevřených souborů.
- Podpis instalačního balíčku je svázaný s verzí; odmítnutí změněného balíčku, nesouladu verze a cizích URL. Přihlášení přes GitHub CLI zůstává mimo frontend a projekt.
- Automatické testování, sestavení NSIS/MSI a publikace privátní aktualizace z main. Jedinečná verze major.minor.číslo-běhu, ochrana před publikováním staršího commitu a veřejným vydáním.
- Lokální šifrovaný podpisový klíč s DPAPI heslem, provisioning GitHub Actions secrets po výslovném schválení uživatele. Doplněny smluvní testy toku instalace a release nástrojů.
- Při skutečné síťové diagnostice nalezena a opravena chybějící inicializace TLS provideru před vytvořením HTTP klienta updateru.
- Windows CI používá bezpečnou pracovní cestu nezávislou na tečce na konci názvu GitHub repozitáře.
- Opraveno dohledání privátního draftu podle ID a párování podpisů při změně mezer na tečky v GitHub názvech; CI uchová sestavené artefakty i při chybě publikace a využívá Rust cache. Publisher vybírá pouze instalátory právě sestavené verze.

## Vývoj – 2026-11-05

- Panel Soubory, jeho tlačítka a místní nabídky jsou česky včetně zadávání názvů, validací a potvrzení přesunu do koše. Windows akce nově uvádí Průzkumníka místo Finderu.
- Strom souborů zobrazuje podklady jako Vzhled šablony a podsložku písem jako Vzhled šablony / Písma. Skutečné cesty a odkazy LaTeXu se nemění; původní cesta je v nápovědě.
- Průvodce novou semestrální prací rozdělen na výběr projektu a údaje titulní strany. Volba celé TUL, sedmi fakult nebo CXI, názvu, jednoho či více autorů (po řádcích), předmětu, roku a data/verze zadání; tlačítko Zpět zachová vyplnění.
- Předvyplnění nové kopie mění sedm očekávaných deklarací a pro skupinu popisek autorů v nové kopii stylu; speciální TeX znaky jsou ošetřené jako text. Neplatné údaje či nepodporovaná struktura šablony se odmítnou před založením složky. Původní archivy, literatura a text práce zůstávají zachované.

- Nastavitelný pracovní prostor pro nové dokumenty, uložený pro celý počítač; nový český dialog názvu a šablony. Každý projekt vzniká ve vlastní složce bez přepsání existujícího obsahu.
- Přibaleny nezměněné TUL předvolby semestrální práce, závěrečné práce, prezentace a posteru z uživatelského portálu včetně původních podkladů a licencí; uložena provenance a SHA-256.
- Nastavení překladače podle šablony, přímý XeLaTeX/LuaLaTeX a zpracování BibTeXu/Biberu. Diagnostika vícenásobného překladu zobrazuje poslední průchod a úplný log zůstává dostupný.

- Otevřené dokumenty používají kontrolu revize obsahu při ukládání; změna nebo odstranění na disku zastaví zápis a nabídne zachování lokálního textu nebo načtení z disku.
- Opraveno zavírání bočního editoru po neúspěšném uložení; panel zůstane otevřený. Souběžná uložení respektují revize a další psaní během zápisu zůstává neuložené.
- Jedinečné dočasné soubory při zápisu nahrazují předvídatelnou cestu .scribe-tmp; přidány regresní testy konfliktů a souběžných editorů.

- Zprovozněno vývojové prostředí na druhém Windows PC; ověřeno nativní sestavení a GUI průchod editace, uložení, kompilace a PDF náhledu. Výsledky zaznamenány v docs/TEST_REPORT.md.

- Propojení projektu s GitHub origin akabrt00/Word-LateX-atd. a větví main při zachování historie Scribe i původního GitHub commitu.
- Rozšířen .gitignore o lokální konfiguraci, přihlašovací údaje, klíče, cache a dočasné soubory.
- V AGENTS.md uloženo trvalé oprávnění automaticky commitovat a pushovat dokončené úkoly a ověřovat vzdálený commit.

## 0.1.0 – 2026-11-05

- Založen vlastní pracovní fork Scribe 1.2.3 se zachovanou MIT licencí.
- Přidán audit tří kandidátů, projektová vize, architektura, design systém, AI návrh a roadmapa.
- Samostatné jméno, desktop identifier, keyring service a vlastní ikona.
- Lokální Inter, světlý a tmavý TUL Writer motiv, česká úvodní obrazovka a zavíratelné AI centrum.
- Vypnut updater Scribe a automatické spouštění notebooků při kompilaci.
- Přímá kompilace MiKTeX pdflatex při nedostupném latexmk/Perlu; dva průchody, shell escape off a latexmkrc off.
- Po neúspěšné kompilaci se staré PDF nevrací jako nový výsledek.
- Kontrola kanonických předků u nových souborových cest.
- Ukázkový vícesouborový LaTeX projekt a nativní integrační test.
- Experiment zdrojových transakcí se 7 testy zachování maker, komentářů, citací, struktur a Unicode.
- Opravena detekce standardního Windows Python launcheru a pořadí importů AI centra.
- Ověřen celý nativní desktopový průchod a vytvořeny testovací EXE/MSI s licencemi.
- Vite aktualizován na 8.3.6 po auditovaných zranitelnostech výchozí verze.

Přesné výsledky a omezení ověření: docs/TEST_REPORT.md. Word Mode ani autonomní agent zatím nejsou implementovány.

## BASELINE-003 — 29. 11. 2026

Opraven konflikt zápisu texput.fmt při souběžné kompilaci přes Tectonic z více projektů nebo instancí Writeru.
