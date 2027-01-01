$files=@(Get-ChildItem "$d\Hunt" -Filter 'hunt_*.png' | Sort-Object Name)
$m=Get-Content "$PSScriptRoot\match.json" -Raw -Encoding UTF8|ConvertFrom-Json
$expected=[int]($m.frames.Count*$m.step*48)
if($files.Count -ne $expected){throw "unexpected length $($files.Count)"}
$start=(Get-Item "$PSScriptRoot\sequence.log").LastWriteTime
for($i=0;$i -lt $files.Count;$i++){
 if($files[$i].Name -ne ('hunt_{0:d5}.png' -f $i) -or $files[$i].Length -lt 45000 -or $files[$i].LastWriteTime -lt $start){throw "check frame $i"}
}
& 'C:\ffmpeg\ffmpeg.exe' -hide_banner -loglevel error -nostdin -y -framerate 48 -start_number 0 -i "$d\Hunt\hunt_%05d.png" -c:v libx264 -threads 5 -preset fast -crf 18 -g 48 -pix_fmt yuv420p -movflags +faststart -an "$PSScriptRoot\premiere.mp4"
if($LASTEXITCODE -ne 0){throw 'encoding error'}
Get-Item "$PSScriptRoot\premiere.mp4" |Select-Object Length,Name
