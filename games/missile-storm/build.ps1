# index.html + assets -> one standalone HTML file, also copied into the upload folder
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$html = [IO.File]::ReadAllText("$root\index.html", [Text.Encoding]::UTF8)
foreach ($f in Get-ChildItem -LiteralPath "$root\assets" -File) {
  $mime = if ($f.Extension -eq '.png') { 'image/png' } else { 'image/jpeg' }
  $html = $html.Replace("assets/$($f.Name)", "data:$mime;base64," + [Convert]::ToBase64String([IO.File]::ReadAllBytes($f.FullName)))
}
$home2 = Join-Path $root (-join [char[]](0xD648, 0xD398, 0xC774, 0xC9C0))   # "homepage" folder (Korean name)
$game = "$home2\games\missile-storm"
New-Item -ItemType Directory -Force $game | Out-Null
foreach ($out in "$root\missile-storm.html", "$game\index.html") {
  [IO.File]::WriteAllText($out, $html, (New-Object Text.UTF8Encoding $false))
  "{0}  {1:N1} MB" -f $out, ((Get-Item -LiteralPath $out).Length / 1MB)
}
