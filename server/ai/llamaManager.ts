import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalLlamaStatusDTO, LocalModelFileDTO } from '../../shared/types';

function findBinaryOnPath(executableNames: string[]): string | null {
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const exe of executableNames) {
      const candidate = path.join(dir, exe);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

function findLlamaServerInDir(rootDir: string, binaryName: string, depth = 0): string | null {
  if (!fs.existsSync(rootDir) || depth > 2) return null;
  const direct = path.join(rootDir, binaryName);
  if (fs.existsSync(direct)) return direct;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return null;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = findLlamaServerInDir(path.join(rootDir, entry.name), binaryName, depth + 1);
    if (found) return found;
  }
  return null;
}

export function findLlamaServerBinary(): string | null {
  const envOverride = process.env.LLAMA_SERVER_PATH?.trim();
  if (envOverride && fs.existsSync(envOverride)) {
    return envOverride;
  }

  const isWin = process.platform === 'win32';
  const binaryName = isWin ? 'llama-server.exe' : 'llama-server';

  const onPath = findBinaryOnPath([binaryName]);
  if (onPath) return onPath;

  if (isWin) {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

    const wingetPkgs = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(wingetPkgs)) {
      try {
        const dirs = fs.readdirSync(wingetPkgs, { withFileTypes: true });
        for (const d of dirs) {
          if (d.isDirectory() && d.name.toLowerCase().includes('llama')) {
            const found = findLlamaServerInDir(path.join(wingetPkgs, d.name), binaryName, 0);
            if (found) return found;
          }
        }
      } catch {
        // Ignore directory read errors
      }
    }

    const wingetLinks = path.join(localAppData, 'Microsoft', 'WinGet', 'Links', binaryName);
    if (fs.existsSync(wingetLinks)) return wingetLinks;

    const scoopShim = path.join(os.homedir(), 'scoop', 'shims', binaryName);
    if (fs.existsSync(scoopShim)) return scoopShim;
  }

  return null;
}

function collectGgufModels(dir: string, baseDir: string, depth = 0): LocalModelFileDTO[] {
  if (!fs.existsSync(dir) || depth > 1) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: LocalModelFileDTO[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectGgufModels(full, baseDir, depth + 1));
    } else if (
      entry.isFile() &&
      entry.name.toLowerCase().endsWith('.gguf') &&
      !entry.name.toLowerCase().endsWith('.tmp.gguf')
    ) {
      const stat = fs.statSync(full);
      results.push({
        filename: entry.name,
        relativePath: path.relative(baseDir, full).replace(/\\/g, '/'),
        sizeBytes: stat.size,
      });
    }
  }

  return results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

export class LocalLlamaManager {
  private child: ChildProcess | null = null;
  private activeModel: string | null = null;
  private port = 8081;
  private lastError: string | null = null;
  private logs: string[] = [];

  constructor(
    private readonly modelsDir = path.resolve(process.cwd(), 'ai-models'),
    defaultPort = 8081
  ) {
    this.port = defaultPort;
  }

  private pushLog(chunk: string): void {
    const lines = chunk
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;
    this.logs.push(...lines);
    if (this.logs.length > 40) {
      this.logs = this.logs.slice(-40);
    }
  }

  public isRunning(): boolean {
    return this.child !== null && !this.child.killed && this.child.exitCode === null;
  }

  public listModels(): LocalModelFileDTO[] {
    return collectGgufModels(this.modelsDir, this.modelsDir);
  }

  public getStatus(): LocalLlamaStatusDTO {
    const binaryPath = findLlamaServerBinary();
    const models = this.listModels();
    const running = this.isRunning();
    return {
      binaryFound: Boolean(binaryPath),
      binaryPath,
      modelsDir: this.modelsDir,
      models,
      running,
      pid: running && this.child?.pid ? this.child.pid : null,
      port: this.port,
      endpointUrl: `http://127.0.0.1:${this.port}/v1`,
      activeModel: running ? this.activeModel : null,
      lastError: this.lastError,
      logs: [...this.logs],
    };
  }

  public async start(options?: {
    modelRelativePath?: string;
    port?: number;
    ctxSize?: number;
    threads?: number;
  }): Promise<LocalLlamaStatusDTO> {
    const binaryPath = findLlamaServerBinary();
    if (!binaryPath) {
      throw new Error(
        'llama-server binary not found. Install llama.cpp (e.g. `winget install ggml.llamacpp`) or set LLAMA_SERVER_PATH.'
      );
    }

    const models = this.listModels();
    if (models.length === 0) {
      throw new Error(`No .gguf models found inside ${this.modelsDir}.`);
    }

    const chosen =
      (options?.modelRelativePath
        ? models.find(
            (m) =>
              m.relativePath === options.modelRelativePath ||
              m.filename === options.modelRelativePath
          )
        : models[0]) ?? null;

    if (!chosen) {
      throw new Error(`Model "${options?.modelRelativePath}" not found in ${this.modelsDir}.`);
    }

    const nextPort = Math.min(65535, Math.max(1024, Math.round(options?.port || 8081)));
    const ctxSize = Math.min(32768, Math.max(512, Math.round(options?.ctxSize || 4096)));
    const cpuCount = Math.max(1, os.cpus().length || 4);
    const threads = Math.min(cpuCount, Math.max(1, Math.round(options?.threads || cpuCount)));

    if (this.isRunning() && this.activeModel === chosen.relativePath && this.port === nextPort) {
      return this.getStatus();
    }

    if (this.isRunning()) {
      await this.stop();
    }

    const resolvedBase = path.resolve(this.modelsDir);
    const modelFullPath = path.resolve(resolvedBase, chosen.relativePath);
    if (!modelFullPath.startsWith(resolvedBase + path.sep)) {
      throw new Error('Invalid model path.');
    }

    this.port = nextPort;
    this.activeModel = chosen.relativePath;
    this.lastError = null;
    this.logs = [];

    const args = [
      '-m',
      modelFullPath,
      '-a',
      chosen.filename,
      '--host',
      '127.0.0.1',
      '--port',
      String(nextPort),
      '--ctx-size',
      String(ctxSize),
      '--threads',
      String(threads),
      '--no-webui',
      '--reasoning',
      'off',
    ];

    const proc = spawn(binaryPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = proc;

    let earlyExitMessage: string | null = null;
    proc.stdout.on('data', (d: Buffer) => this.pushLog(d.toString('utf8')));
    proc.stderr.on('data', (d: Buffer) => this.pushLog(d.toString('utf8')));
    proc.on('error', (err) => {
      earlyExitMessage = err.message;
      this.lastError = err.message;
      this.pushLog(`Error: ${err.message}`);
    });
    proc.on('exit', (code, signal) => {
      if (this.child === proc) {
        this.child = null;
        this.activeModel = null;
      }
      if (code !== 0 && code !== null) {
        earlyExitMessage = `llama-server exited with code ${code}`;
        this.lastError = earlyExitMessage;
      } else if (signal) {
        this.pushLog(`llama-server stopped (${signal})`);
      }
    });

    const healthUrl = `http://127.0.0.1:${nextPort}/health`;
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      if (earlyExitMessage) {
        throw new Error(earlyExitMessage);
      }
      if (!this.isRunning()) {
        throw new Error(this.lastError || 'llama-server stopped unexpectedly during startup.');
      }
      try {
        const res = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) });
        if (res.ok) {
          return this.getStatus();
        }
      } catch {
        // Still booting/loading weights
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    await this.stop();
    throw new Error('Timed out waiting for llama-server to finish loading the model.');
  }

  public async stop(): Promise<LocalLlamaStatusDTO> {
    const proc = this.child;
    if (!proc) {
      this.activeModel = null;
      return this.getStatus();
    }

    this.child = null;
    this.activeModel = null;

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      proc.once('exit', done);
      try {
        proc.kill();
      } catch {
        done();
      }
      setTimeout(() => {
        try {
          if (proc.exitCode === null) proc.kill('SIGKILL');
        } catch {
          // Ignore
        }
        done();
      }, 2500);
    });

    return this.getStatus();
  }
}
