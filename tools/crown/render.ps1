$free=(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1MB
$gpu=nvidia-smi --query-gpu=utilization.gpu,memory.free --format=csv,noheader,nounits
if(!((Test-Path "$base\sequence.log") -and (Select-String -Path "$base\sequence.log" -SimpleMatch -Pattern 'PREVIEW_READY' -Quiet))){throw "camera setup incomplete"}
if($free -lt 8 -or [int]$gpu.Split(',')[0] -ge 70 -or [int]$gpu.Split(',')[1] -lt 7700){throw "GPU busy $gpu, $free"}
if(Get-CimInstance Win32_Process -Filter "Name LIKE 'UnrealEditor%'" | Where-Object {$_.CommandLine -and $_.CommandLine.Contains($base)}){throw "This project is already open"}
if((Get-CimInstance Win32_Processor | Select-Object -First 1).LoadPercentage -gt 40){throw 'Other CPU work in progress'}
if(Test-Path render.log){Copy-Item render.log -Destination ("compile-"+(Get-Date -Format 'HH-mm-ss')+".log")}
$opts=@($p,'/Game/Episode/Sanctuary','-game','-LevelSequence=/Game/Episode/Hunt.Hunt','-MoviePipelineConfig=/Game/Episode/Capture.Capture','-d3d12','-noraytracing','-RenderOffscreen','-windowed','-ForceRes','-ResX=1920','-ResY=1080','-unattended','-NoSound','-nop4','-nosplash','-NoAnalytics','-NoLiveCoding','-corelimit=10','-NoScreenMessages','-NoCrashDialog',"-abslog=$base\render.log",'"-ExecCmds=t.MaxFPS 18,r.ScreenPercentage 100,r.Streaming.PoolSize 1760,r.Shadow.Virtual.MaxPhysicalPages 1536,r.VSync 0,r.DynamicRes.OperationMode 0,r.MotionBlurQuality 3,r.VolumetricFog.GridPixelSize 8,r.VolumetricFog.GridSizeZ 128"')
$proc=Start-Process -FilePath $ue -ArgumentList $opts -PassThru -NoNewWindow -RedirectStandardOutput "$base\r-out.txt" -RedirectStandardError "$base\r-err.txt"
$proc.PriorityClass='BelowNormal'
"render PID $($proc.id)"|Set-Content state.txt
$watch=[Diagnostics.Stopwatch]::StartNew()
$low=0
while(!$proc.WaitForExit(5500)){
 $free=(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1MB
 $gpu=nvidia-smi --query-gpu=utilization.gpu,memory.free --format=csv,noheader,nounits
 "PID $($proc.id) $('{0:N1}' -f $free)GB system free, GPU $gpu"|Set-Content state.txt
 if($free -lt 1.8 -or [int]$gpu.Split(',')[1] -lt 1100){ $low++ }else{ $low=0 }
 if($low -ge 2 -or $watch.Elapsed.TotalSeconds -gt 4800){
   $proc.Kill()
   "Stopped our preview for memory pressure or timeout, $free GB, $gpu"
   break
 }
}
$proc.Refresh()
"Render exit $($proc.ExitCode)" | Tee-Object -FilePath state.txt
if(Test-Path "$d\Hunt"){(Get-ChildItem "$d\Hunt" -File -Filter *.png).Count}
if(Test-Path "render.log"){ Get-Content "render.log" -Tail 10 | Select-Object -Last 4 }
