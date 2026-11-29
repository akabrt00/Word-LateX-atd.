# Run with a prepared cache containing all bundles required for a minimal article.
# Harness and cache paths must be absolute. All generated files stay under TEMP.
param([Parameter(Mandatory)][string]$Harness, [Parameter(Mandatory)][string]$Cache)
$ErrorActionPreference = 'Stop'
$Harness = (Resolve-Path -LiteralPath $Harness).Path
$bundles = (Resolve-Path -LiteralPath (Join-Path $Cache bundles)).Path
$previousCache = $env:TECTONIC_CACHE_DIR
$previousProject = $env:WRITER_GATE_PROJECT
try {
    foreach ($round in 1..3) {
        $root = New-Item -ItemType Directory (Join-Path $env:TEMP ("writer-gate-" + [guid]::NewGuid()))
        $env:TECTONIC_CACHE_DIR = (New-Item -ItemType Directory "$root/cache").FullName
        Copy-Item -LiteralPath $bundles -Destination "$root/cache/bundles" -Recurse
        if (Test-Path "$root/cache/formats") { throw "Expected a cold format cache" }
        function Start-Worker($name, $source) {
            $dir = New-Item -ItemType Directory "$root/$name"
            Set-Content -LiteralPath "$dir/main.tex" -Value $source -Encoding ascii
            $env:WRITER_GATE_PROJECT = $dir.FullName
            Start-Process $Harness -ArgumentList 'tectonic_gate::tests::cached_worker','--exact','--ignored','--nocapture' -PassThru -WindowStyle Hidden -RedirectStandardOutput "$dir/out" -RedirectStandardError "$dir/err"
        }
        function Finish-Worker($process, $name, $expectFailure) {
            if (!$process.WaitForExit(180000)) { throw "Worker timeout: $name" }
            $out = Get-Content -Raw "$root/$name/out"
            $err = Get-Content -Raw "$root/$name/err"
            if ($out -notmatch 'running 1 test' -or $err -match 'os error 5') { throw "Harness failure: $name $err" }
            if ($expectFailure) {
                if ($process.ExitCode -eq 0 -or $err -notmatch 'Undefined control sequence') { throw "Unexpected negative control: $err" }
            } elseif ($process.ExitCode -ne 0) { throw "$name failed: $err" }
        }
        $jobs = foreach ($i in 1..4) {
            Start-Worker "Project$i" "\documentclass{article}\begin{document}Project$i\end{document}"
        }
        foreach ($i in 1..4) { Finish-Worker $jobs[$i-1] "Project$i" $false }
        Finish-Worker (Start-Worker 'Broken' '\documentclass{article}\begin{document}\undefinedWriterProbe\end{document}') 'Broken' $true
        Finish-Worker (Start-Worker 'Recovery' '\documentclass{article}\begin{document}Recovery\end{document}') 'Recovery' $false
        "Round $round PASS: four cold-cache requests, four PDF text checks, failure followed by successful reuse."
    }
} finally {
    $env:TECTONIC_CACHE_DIR = $previousCache
    $env:WRITER_GATE_PROJECT = $previousProject
}
