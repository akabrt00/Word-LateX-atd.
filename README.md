# TUL Writer – testovací verze (Hybrid Lab)

Zkušební verze jen pro autora. Není to vydání, neaktualizuje se sama a není to oficiální produkt TUL. **LaTeX je uvnitř**, MiKTeX ani TeX Live není potřeba.

1. Stáhněte vše najednou: [lab-test.zip](https://github.com/akabrt00/Word-LateX-atd./archive/refs/heads/lab-test.zip) (asi 345 MB) a celé to rozbalte.
2. Spusťte **Nainstalovat.cmd**. Spojí čtyři části, zkontroluje je a rozbalí program do složky `TUL-Writer-Lab` ve vaší domovské složce. Není podepsaný, Windows se může zeptat na povolení.
3. Ve složce, která se otevře, spusťte **Open-ZIP.cmd** (práce ze ZIPu) nebo **Open-Hybrid-Lab.cmd** (ukázková kapitola).
4. Na úvodní obrazovce **Importovat projekt…** → **A .zip file** → ZIP z Overleafu → složka. Pak nahoře **Word**.

**Aktualizace ze starší verze:** nejdřív přejmenujte složku `TUL-Writer-Lab` ve vaší domovské složce, jinak se instalace zastaví. Starou smažte, až z ní nebudete nic potřebovat.

Nové: lišta tabulky jako ve Wordu (řádek nad/pod, sloupec vlevo/vpravo, sloučení a rozdělení buněk), u práce ve více souborech `\subfile` a `\import`, odkaz na nadpis bez značky v jiné kapitole a kopírování výběru přes kapitoly. Návod je v `README.md` nainstalované složky.

Potřeba: Windows 11 a asi 1,5 GB místa. První překlad může trvat minutu. Zkoušejte na kopii práce. Odinstalování: smažte složku `TUL-Writer-Lab`.

SHA-256 spojeného ZIPu: `1aa1a3a40e052774c03cd515ad88565c18504d79ea85ada9dc06065fd39fe5e1`

## LaTeX

Složka `latex` je upravený a zmenšený výběr z TeX Live 2025, není to TeX Live. Změny popisuje `latex/README.TUL-Writer.txt`, balíčky, verze a licence `latex/packages.json`, texty licencí `latex/licenses`. Úplné balíčky, dokumentace a zdrojové kódy: <https://tug.org/texlive/>, <https://ctan.org/>.
