# Servidor HTTP Nativo do Windows em PowerShell (Zero Dependencias, nao requer Python)
Param(
    [int]$Port = 8000
)

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $scriptDir

$url = "http://localhost:$Port/"
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($url)

try {
    $listener.Start()
} catch {
    $Port = 8080
    $url = "http://localhost:$Port/"
    $listener = New-Object System.Net.HttpListener
    $listener.Prefixes.Add($url)
    $listener.Start()
}

Write-Host "===========================================================" -ForegroundColor Cyan
Write-Host "   WEBGIS CDHU - EQUIPAMENTOS PUBLICOS NO ENTORNO" -ForegroundColor Green
Write-Host "===========================================================" -ForegroundColor Cyan
Write-Host " Servidor rodando em: $url" -ForegroundColor Yellow
Write-Host " Pasta: $scriptDir" -ForegroundColor Gray
Write-Host " (Funciona em QUALQUER computador com Windows - Sem necessitar de Python)" -ForegroundColor Green
Write-Host "===========================================================" -ForegroundColor Cyan
Write-Host " Pressione Ctrl+C para encerrar.`n"

Start-Process $url

while ($listener.IsListening) {
    try {
        $context = $listener.GetContext()
        $request = $context.Request
        $response = $context.Response

        $localPath = $request.Url.LocalPath
        if ($localPath -eq "/") { $localPath = "/index.html" }
        
        # Endpoints API para CRUD de equipamentos
        if ($request.HttpMethod -eq "POST" -and ($localPath -eq "/api/salvar-equipamento" -or $localPath -eq "/api/atualizar-base" -or $localPath -eq "/api/excluir-equipamento" -or $localPath -eq "/api/editar-equipamento")) {
            try {
                $reader = New-Object System.IO.StreamReader($request.InputStream, [System.Text.Encoding]::UTF8)
                $postData = $reader.ReadToEnd()
                $reader.Close()

                $geoJsonPath = Join-Path $scriptDir "equipamentos_areas.geojson"

                if (Test-Path $geoJsonPath) {
                    $geoJsonRaw = [System.IO.File]::ReadAllText($geoJsonPath, [System.Text.Encoding]::UTF8)
                    $geoData = $geoJsonRaw | ConvertFrom-Json
                    $featuresList = [System.Collections.ArrayList]@($geoData.features)

                    if ($localPath -eq "/api/salvar-equipamento") {
                        $newFeature = $postData | ConvertFrom-Json
                        [void]$featuresList.Add($newFeature)
                        $geoData.features = $featuresList
                        $respObj = @{ success = $true; message = "Equipamento salvo com sucesso!"; total = $featuresList.Count }
                    }
                    elseif ($localPath -eq "/api/atualizar-base") {
                        $payload = $postData | ConvertFrom-Json
                        if ($payload.features) {
                            $geoData.features = $payload.features
                        } else {
                            $geoData.features = $payload
                        }
                        $respObj = @{ success = $true; message = "Base completa atualizada com sucesso!"; total = $geoData.features.Count }
                    }
                    elseif ($localPath -eq "/api/excluir-equipamento") {
                        $payload = $postData | ConvertFrom-Json
                        $targetUid = $payload.uid
                        $targetNome = $payload.nome_eqp
                        $targetEmp = $payload.nome_emp
                        $targetCoords = $payload.coordinates

                        $filtered = @()
                        $removed = $false
                        foreach ($f in $featuresList) {
                            $isMatch = $false
                            if ($targetUid -and $f.properties.id_custom -eq $targetUid) { $isMatch = $true }
                            elseif ($targetNome -and $targetEmp -and $f.properties.nome_eqp -eq $targetNome -and $f.properties.nome_emp -eq $targetEmp) {
                                if ($targetCoords -and $f.geometry.coordinates) {
                                    if ([Math]::Abs($f.geometry.coordinates[0] - $targetCoords[0]) -lt 0.0001 -and [Math]::Abs($f.geometry.coordinates[1] - $targetCoords[1]) -lt 0.0001) {
                                        $isMatch = $true
                                    }
                                } else {
                                    $isMatch = $true
                                }
                            }

                            if ($isMatch -and -not $removed) {
                                $removed = $true
                            } else {
                                $filtered += $f
                            }
                        }

                        $geoData.features = $filtered
                        $respObj = @{ success = $true; message = "Equipamento excluido com sucesso!"; total = $filtered.Count; removed = $removed }
                    }
                    elseif ($localPath -eq "/api/editar-equipamento") {
                        $payload = $postData | ConvertFrom-Json
                        $targetUid = $payload.uid
                        $updatedProps = $payload.properties
                        $updatedCoords = $payload.coordinates

                        $updated = $false
                        foreach ($f in $featuresList) {
                            $isMatch = $false
                            if ($targetUid -and $f.properties.id_custom -eq $targetUid) { $isMatch = $true }
                            elseif ($payload.original_nome -and $payload.original_emp -and $f.properties.nome_eqp -eq $payload.original_nome -and $f.properties.nome_emp -eq $payload.original_emp) {
                                $isMatch = $true
                            }

                            if ($isMatch -and -not $updated) {
                                if ($updatedProps) {
                                    if ($updatedProps.nome_eqp) { $f.properties.nome_eqp = $updatedProps.nome_eqp }
                                    if ($updatedProps.categoria) { $f.properties.categoria = $updatedProps.categoria }
                                    if ($updatedProps.nome_emp) { $f.properties.nome_emp = $updatedProps.nome_emp }
                                    if ($updatedProps.nm_mun) { $f.properties.nm_mun = $updatedProps.nm_mun }
                                    if ($updatedProps.reg_cdhu) { $f.properties.reg_cdhu = $updatedProps.reg_cdhu }
                                }
                                if ($updatedCoords) {
                                    $f.geometry.coordinates = $updatedCoords
                                }
                                $updated = $true
                            }
                        }

                        $geoData.features = $featuresList
                        $respObj = @{ success = $true; message = "Equipamento atualizado com sucesso!"; total = $featuresList.Count; updated = $updated }
                    }

                    $updatedJson = $geoData | ConvertTo-Json -Depth 10 -Compress:$false
                    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
                    [System.IO.File]::WriteAllText($geoJsonPath, $updatedJson, $utf8NoBom)
                } else {
                    $respObj = @{ success = $false; message = "Arquivo equipamentos_areas.geojson nao encontrado" }
                }
            } catch {
                $respObj = @{ success = $false; message = $_.Exception.Message }
            }

        # Endpoint API para salvar novos empreendimentos CDHU
        if ($request.HttpMethod -eq "POST" -and $localPath -eq "/api/salvar-empreendimento") {
            try {
                $reader = New-Object System.IO.StreamReader($request.InputStream, [System.Text.Encoding]::UTF8)
                $postData = $reader.ReadToEnd()
                $reader.Close()

                $payload = $postData | ConvertFrom-Json
                $pointFeat = $payload.pointFeature
                $bufferFeat = $payload.bufferFeature

                $empPath = Join-Path $scriptDir "empreendimentos_cdhu.geojson"
                $limPath = Join-Path $scriptDir "limites_areas.geojson"
                $utf8NoBom = New-Object System.Text.UTF8Encoding($false)

                # Salva ponto do empreendimento
                if (Test-Path $empPath) {
                    $empRaw = [System.IO.File]::ReadAllText($empPath, [System.Text.Encoding]::UTF8)
                    $empData = $empRaw | ConvertFrom-Json
                    $empList = [System.Collections.ArrayList]@($empData.features)
                    [void]$empList.Add($pointFeat)
                    $empData.features = $empList
                    $jsonEmp = $empData | ConvertTo-Json -Depth 10 -Compress:$false
                    [System.IO.File]::WriteAllText($empPath, $jsonEmp, $utf8NoBom)
                }

                # Salva buffer do empreendimento
                if ($bufferFeat -and (Test-Path $limPath)) {
                    $limRaw = [System.IO.File]::ReadAllText($limPath, [System.Text.Encoding]::UTF8)
                    $limData = $limRaw | ConvertFrom-Json
                    $limList = [System.Collections.ArrayList]@($limData.features)
                    [void]$limList.Add($bufferFeat)
                    $limData.features = $limList
                    $jsonLim = $limData | ConvertTo-Json -Depth 10 -Compress:$false
                    [System.IO.File]::WriteAllText($limPath, $jsonLim, $utf8NoBom)
                }

                $respObj = @{ success = $true; message = "Empreendimento e buffer cadastrados com sucesso!" }
            } catch {
                $respObj = @{ success = $false; message = $_.Exception.Message }
            }

            $respBytes = [System.Text.Encoding]::UTF8.GetBytes(($respObj | ConvertTo-Json))
            $response.ContentType = "application/json; charset=utf-8"
            $response.AddHeader("Access-Control-Allow-Origin", "*")
            $response.ContentLength64 = $respBytes.Length
            $response.OutputStream.Write($respBytes, 0, $respBytes.Length)
            $response.OutputStream.Close()
            continue
        }

        $filePath = Join-Path $scriptDir $localPath.TrimStart('/')

        if (Test-Path $filePath -PathType Leaf) {
            $bytes = [System.IO.File]::ReadAllBytes($filePath)
            
            $ext = [System.IO.Path]::GetExtension($filePath).ToLower()
            switch ($ext) {
                ".html"    { $response.ContentType = "text/html; charset=utf-8" }
                ".css"     { $response.ContentType = "text/css; charset=utf-8" }
                ".js"      { $response.ContentType = "application/javascript; charset=utf-8" }
                ".geojson" { $response.ContentType = "application/geo+json; charset=utf-8" }
                ".json"    { $response.ContentType = "application/json; charset=utf-8" }
                ".csv"     { $response.ContentType = "text/csv; charset=utf-8" }
                ".png"     { $response.ContentType = "image/png" }
                ".jpg"     { $response.ContentType = "image/jpeg" }
                default    { $response.ContentType = "application/octet-stream" }
            }

            $response.AddHeader("Cache-Control", "no-cache, no-store, must-revalidate")
            $response.AddHeader("Pragma", "no-cache")
            $response.AddHeader("Access-Control-Allow-Origin", "*")

            $response.ContentLength64 = $bytes.Length
            $response.OutputStream.Write($bytes, 0, $bytes.Length)
        } else {
            $response.StatusCode = 404
            $buffer = [System.Text.Encoding]::UTF8.GetBytes("404 - Arquivo Nao Encontrado")
            $response.ContentLength64 = $buffer.Length
            $response.OutputStream.Write($buffer, 0, $buffer.Length)
        }

        $response.OutputStream.Close()
    } catch {
        # Ignora conexoes interrompidas do navegador
    }
}
