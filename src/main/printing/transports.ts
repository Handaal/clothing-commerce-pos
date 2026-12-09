import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import type { PrinterConfig } from "../../shared/printing";

// Ported from Modar (shifted-cafe-v2). Dependency-free: serial and Windows raw printing go through short
// PowerShell snippets, so the POS needs no native module. Every value from the printer settings travels in
// the environment, never inside the script text.
const POWERSHELL_TIMEOUT_MS = 20_000;

function runPowerShell(script: string, env: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      // windowsHide keeps a console from flashing up and taking keyboard focus from the till.
      { env: { ...process.env, ...env }, windowsHide: true },
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("PRINTER_TIMEOUT"));
    }, POWERSHELL_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr || `PowerShell exited with ${code}`));
    });
  });
}

async function withJobFile(bytes: Uint8Array, send: (file: string) => Promise<unknown>) {
  const directory = await mkdtemp(path.join(tmpdir(), "commerce-pos-print-"));
  try {
    const file = path.join(directory, "receipt.bin");
    await writeFile(file, bytes);
    await send(file);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

function sendNetwork(address: string, bytes: Uint8Array): Promise<void> {
  const [host, port] = address.split(":");
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port: Number(port) || 9100 }, () => {
      socket.write(bytes, () => socket.end());
    });
    socket.setTimeout(6_000, () => {
      socket.destroy();
      reject(new Error("PRINTER_TIMEOUT"));
    });
    socket.on("close", (hadError) => {
      if (!hadError) resolve();
    });
    socket.on("error", reject);
  });
}

const SERIAL_SCRIPT = `
$ErrorActionPreference='Stop'
$port = New-Object System.IO.Ports.SerialPort($env:PRINTERPORT, [int]$env:PRINTERBAUD, [System.IO.Ports.Parity]::None, 8, [System.IO.Ports.StopBits]::One)
$port.WriteTimeout = 15000
$port.Open()
try {
  $bytes = [System.IO.File]::ReadAllBytes($env:JOBFILE)
  $port.Write($bytes, 0, $bytes.Length)
  Start-Sleep -Milliseconds 400
} finally { $port.Close() }`;

const WINDOWS_SCRIPT = `
$ErrorActionPreference='Stop'
$sig = @'
using System;
using System.Runtime.InteropServices;
public class RawPrinterHelper {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct DOCINFOW { [MarshalAs(UnmanagedType.LPWStr)] public string pDocName; [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile; [MarshalAs(UnmanagedType.LPWStr)] public string pDataType; }
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool OpenPrinter(string src, out IntPtr h, IntPtr pd);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] public static extern int StartDocPrinterW(IntPtr h, int level, ref DOCINFOW di);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] public static extern bool WritePrinter(IntPtr h, byte[] buf, int count, out int written);
  public static string SendBytes(string printer, byte[] bytes) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) return "OPEN_PRINTER " + Marshal.GetLastWin32Error();
    string error = null;
    DOCINFOW di = new DOCINFOW(); di.pDocName = "Receipt"; di.pDataType = "RAW";
    if (StartDocPrinterW(h, 1, ref di) == 0) error = "START_DOC " + Marshal.GetLastWin32Error();
    else {
      if (StartPagePrinter(h)) {
        int written;
        if (!WritePrinter(h, bytes, bytes.Length, out written) || written != bytes.Length) error = "WRITE " + Marshal.GetLastWin32Error();
        EndPagePrinter(h);
      } else error = "START_PAGE " + Marshal.GetLastWin32Error();
      EndDocPrinter(h);
    }
    ClosePrinter(h);
    return error;
  }
}
'@
Add-Type -TypeDefinition $sig -Language CSharp
$bytes = [System.IO.File]::ReadAllBytes($env:JOBFILE)
$problem = [RawPrinterHelper]::SendBytes($env:PRINTERNAME, $bytes)
if ($problem) { throw $problem }`;

export async function sendToPrinter(config: PrinterConfig, bytes: Uint8Array): Promise<void> {
  if (config.transport === "network") return sendNetwork(config.address, bytes);
  await withJobFile(bytes, (file) => {
    if (config.transport === "serial") {
      const [port = "", baud] = config.address.split(":");
      return runPowerShell(SERIAL_SCRIPT, {
        JOBFILE: file,
        PRINTERPORT: port.toUpperCase(),
        PRINTERBAUD: String(Number(baud) || 9600),
      });
    }
    return runPowerShell(WINDOWS_SCRIPT, { JOBFILE: file, PRINTERNAME: config.address });
  });
}

const UTF8 = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ";

async function listNames(script: string): Promise<string[]> {
  try {
    const output = await runPowerShell(UTF8 + script);
    return [
      ...new Set(
        output
          .split(/\r?\n/u)
          .map((line) => line.trim())
          .filter(Boolean),
      ),
    ];
  } catch {
    return [];
  }
}

export const listWindowsPrinters = () =>
  listNames("Get-Printer | Select-Object -ExpandProperty Name");
export const listSerialPorts = () => listNames("[System.IO.Ports.SerialPort]::GetPortNames()");
