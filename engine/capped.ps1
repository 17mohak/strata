<#
Runs a command so that the whole computer stays under a processor limit: capped.ps1 -Limit 90 -Own 60 -Command "node x.mjs"
Everything the command starts is held in one Windows job object with a hard cap. Once a second the cap is set anew:
what the limit leaves after everyone else's use, and never more than -Own percent.
#>
param([Parameter(Mandatory)][string]$Command, [int]$Limit = 90, [int]$Own = 60, [string]$Log = "")
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Cap {
  [StructLayout(LayoutKind.Sequential)] struct Rate { public uint Flags; public uint Value; }
  [StructLayout(LayoutKind.Sequential)] struct Acct { public long User, Kernel, PU, PK; public uint Faults, Total, Active, Ended; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string n);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr j, int c, ref Rate r, int len);
  [DllImport("kernel32.dll")] static extern bool QueryInformationJobObject(IntPtr j, int c, ref Acct a, int len, IntPtr r);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
  static IntPtr job; static long i0, t0, m0;
  public static bool Join() { job = CreateJobObject(IntPtr.Zero, null); return Set(20) && AssignProcessToJobObject(job, GetCurrentProcess()); }
  public static bool Set(int percent) { var r = new Rate { Flags = 5, Value = (uint)(Math.Max(3, percent) * 100) }; return SetInformationJobObject(job, 15, ref r, 8); }
  /* percent used by the whole computer and by this job since the last call */
  public static double[] Read() {
    long i, k, u; GetSystemTimes(out i, out k, out u); var a = new Acct(); QueryInformationJobObject(job, 1, ref a, Marshal.SizeOf(typeof(Acct)), IntPtr.Zero);
    long t = k + u, m = a.User + a.Kernel; double dt = Math.Max(1, t - t0); var r = new[] { 100.0 * (dt - (i - i0)) / dt, 100.0 * (m - m0) / dt }; i0 = i; t0 = t; m0 = m; return r; }
}
'@
if (-not [Cap]::Join()) { throw "Windows refused the limit, so nothing was started." }
(Get-Process -Id $PID).PriorityClass = 'BelowNormal'
$p = Start-Process cmd -ArgumentList "/d /c $Command" -NoNewWindow -PassThru
$null = $p.Handle; $null = [Cap]::Read(); $peak = 0.0; $over = 0; $n = 0; $sum = 0.0
while (-not $p.HasExited) {
  Start-Sleep -Milliseconds 1000
  $r = [Cap]::Read(); $others = [math]::Max(0, $r[0] - $r[1])
  # five points of slack, because the others can speed up within the second
  $null = [Cap]::Set([int][math]::Min($Own, $Limit - 5 - $others))
  $n++; $sum += $r[0]; if ($r[0] -gt $peak) { $peak = $r[0] }; if ($r[0] -gt $Limit) { $over++ }
  if ($Log -and $n % 30 -eq 0) { "{0:HH:mm:ss} computer {1:n0}%, mine {2:n0}%" -f (Get-Date), $r[0], $r[1] | Add-Content $Log }
}
"[processor: average {0:n0}%, highest second {1:n0}%, seconds over {2}%: {3} of {4}]" -f ($sum / [math]::Max(1, $n)), $peak, $Limit, $over, $n
exit $p.ExitCode
