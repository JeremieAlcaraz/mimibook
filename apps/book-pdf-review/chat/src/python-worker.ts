import { spawn } from "node:child_process";

export interface WorkerCommand {
  executable: string;
  args: string[];
}

export interface WorkerRunOptions {
  command: WorkerCommand;
  cwd: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  terminateGraceMs?: number;
}

export interface WorkerRunResult {
  returncode: number;
  stdout: string;
  stderr: string;
  elapsedMs: number;
  aborted: boolean;
  timedOut: boolean;
}

function killProcessTree(pid: number | undefined, signal: NodeJS.Signals): void {
  if (!pid) return;
  const kill = (target: number) => {
    try {
      process.kill(target, signal);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ESRCH") return true;
      if (code === "EPERM") return false;
      throw error;
    }
  };
  if (process.platform === "win32" || !kill(-pid)) kill(pid);
}

export function defaultRebuildCommand(): WorkerCommand {
  return {
    executable: process.env.PYTHON ?? "python3",
    args: ["apps/book-pdf-review/scripts/rebuild_pdf.py"],
  };
}

export async function runWorkerProcess(options: WorkerRunOptions): Promise<WorkerRunResult> {
  const started = performance.now();
  if (options.signal?.aborted) {
    return { returncode: 130, stdout: "", stderr: "", elapsedMs: 0, aborted: true, timedOut: false };
  }

  return await new Promise<WorkerRunResult>((resolve, reject) => {
    const child = spawn(options.command.executable, options.command.args, {
      cwd: options.cwd,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let aborted = false;
    let timedOut = false;
    let timeoutTimer: NodeJS.Timeout | undefined;
    let forceKillTimer: NodeJS.Timeout | undefined;

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    const terminate = (reason: "abort" | "timeout") => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      aborted ||= reason === "abort";
      timedOut ||= reason === "timeout";
      killProcessTree(child.pid, "SIGTERM");
      if (!forceKillTimer) {
        forceKillTimer = setTimeout(
          () => killProcessTree(child.pid, "SIGKILL"),
          options.terminateGraceMs ?? 1_000,
        );
        forceKillTimer.unref();
      }
    };
    const onAbort = () => terminate("abort");
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.timeoutMs !== undefined) {
      timeoutTimer = setTimeout(() => terminate("timeout"), options.timeoutMs);
      timeoutTimer.unref();
    }

    child.once("error", reject);
    child.once("close", (code, signal) => {
      options.signal?.removeEventListener("abort", onAbort);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (forceKillTimer) clearTimeout(forceKillTimer);
      const fallbackCode = signal === "SIGKILL" || signal === "SIGTERM" ? 143 : 1;
      resolve({
        returncode: code ?? fallbackCode,
        stdout,
        stderr,
        elapsedMs: Math.round(performance.now() - started),
        aborted,
        timedOut,
      });
    });
  });
}
