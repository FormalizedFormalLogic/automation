// Sandboxes for what the server starts: Lean on code anybody may have written, and the model. Each
// sees the programs of the image and what it is given, has its own processes and temporary files,
// and none of the environment of the server, where the credentials are.

export const PATH = "/opt/lean-tools/bin:/usr/local/bin:/usr/bin:/bin";

/** The beginning of a command that runs the rest of it in a sandbox. */
export function sandbox(mounts: string[], directory: string, options: { network: boolean }): string[] {
  return [
    ..."bwrap --unshare-all --die-with-parent --new-session".split(" "),
    ...(options.network ? ["--share-net"] : []),
    ...["/usr", "/etc", "/opt"].flatMap((path) => ["--ro-bind", path, path]),
    ..."--symlink usr/bin /bin --symlink usr/bin /sbin --symlink usr/lib /lib --symlink usr/lib64 /lib64".split(" "),
    ..."--proc /proc --dev /dev --tmpfs /tmp".split(" "),
    ...mounts,
    "--chdir",
    directory,
  ];
}

export class TimeoutError extends Error {
  /** What the command said until then. */
  output = "";
}

export interface Finished {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run a command to its end, with nothing in its environment but what is given. */
export async function run(
  command: string[],
  { env = {}, stdin = "", timeout }: { env?: Record<string, string>; stdin?: string; timeout: number },
): Promise<Finished> {
  const child = Bun.spawn(command, {
    env: { PATH, HOME: "/tmp", LANG: "C.UTF-8", ...env },
    stdin: Buffer.from(stdin),
    stdout: "pipe",
    stderr: "pipe",
  });
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    child.kill("SIGKILL");
  }, timeout * 1000);
  try {
    const [stdout, stderr, code] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
    if (late) throw Object.assign(new TimeoutError(`no result within ${timeout} s`), { output: stdout + stderr });
    return { code, stdout, stderr };
  } finally {
    clearTimeout(timer);
  }
}
