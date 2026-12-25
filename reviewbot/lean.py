"""Lean in disposable containers.

A project is kept built at the tip of its main branch. A pull request is built in layers on top of
it, each a copy-on-write view of the one below:

  main  <-  the commit the pull request starts from  <-  its head  <-  one candidate change

The first two hold code that is already on main and may use the network, to fetch dependencies and
caches. Everything above holds code anybody may have written, which Lean runs while it compiles: it
gets no network, no credentials and no way to write outside its own layer.
"""

import json
import os
import re
import shutil
import subprocess
import uuid
from contextlib import contextmanager
from pathlib import Path

HERE = Path(__file__).resolve().parent
IMAGE = "ffl-reviewbot"
GITHUB = "https://github.com"
FORBIDDEN = re.compile(
    r"\b(sorry|admit|axiom|native_decide|unsafe|implemented_by|extern|macro(_rules)?|syntax|elab(_rules)?|run_\w+|initialize"
    r"|set_option|skipKernelTC|addDecl\w*|ofReduceBool)\b|#eval|#exit"
)


class LeanError(Exception):
    """Lean, or a check on what it built, rejected something. The text says why."""


def execute(command, *, timeout=None, stdin=None, cwd=None) -> str:
    done = subprocess.run(
        [str(c) for c in command], input=stdin, cwd=cwd, timeout=timeout, text=True, capture_output=True
    )
    if done.returncode:
        lines = (done.stdout + done.stderr).splitlines()
        noise = ("trace: ", "✔ ", "ℹ ")
        raise LeanError("\n".join(l for l in lines if not l.startswith(noise)).strip()[-6000:])
    return done.stdout


def cache_options(trusted: bool) -> list[str]:
    """Lake's artifact cache is shared by all projects, so only code from main may fill it.

    What it holds is copied into the build directory, so that nothing above depends on it.
    """
    on = str(trusted).lower()
    return ["-e", f"LAKE_ARTIFACT_CACHE={on}", "-e", "LAKE_RESTORE_ARTIFACTS=true", "-e", "LAKE_NO_CACHE=true"]


def build_image() -> None:
    execute(["docker", "build", "-q", "-t", IMAGE, HERE / "container"])


def remove_leftovers(state: Path) -> None:
    """Remove what an interrupted run left behind. Nothing else may be running."""
    if names := execute(["docker", "ps", "--all", "--quiet", "--filter", f"label={IMAGE}"]).split():
        execute(["docker", "rm", "--force", "--volumes", *names])
    for job in (state / "jobs").glob("*"):
        remove(job)


def remove(job: Path) -> None:
    # The kernel leaves directories in an overlay's scratch space that only root can remove.
    if (job / "layers").exists():
        command = ["docker", "run", "--rm", "--user", "0", "--network", "none", "-v", f"{job}:/job", IMAGE]
        execute([*command, "rm", "-rf", "/job/layers"])
    shutil.rmtree(job, ignore_errors=True)


class Container:
    """A running container that sees `lower` at /work and writes to `layer`."""

    def __init__(self, state: Path, lower: list[Path], layer: Path, *, trusted: bool, limits: dict):
        for name in ("files", "scratch", "socket"):
            (layer / name).mkdir(parents=True, exist_ok=True)
        self.name = f"{IMAGE}-{uuid.uuid4().hex[:12]}"
        self.socket = layer / "socket"
        below = ":".join(str(p) for p in lower)
        overlay = f"lowerdir={below},upperdir={layer / 'files'},workdir={layer / 'scratch'}"
        volume = "type=volume,dst=/work,volume-driver=local,volume-opt=type=overlay,volume-opt=device=overlay"
        command = ["docker", "run", "--detach", "--init", "--name", self.name, "--label", IMAGE]
        command += ["--user", f"{os.getuid()}:{os.getgid()}", "--cap-drop", "ALL"]
        command += ["--security-opt", "no-new-privileges", "--read-only", "--tmpfs", "/tmp:exec,mode=1777"]
        command += ["--pids-limit", "4096", "--memory", limits["memory"], "--cpus", str(limits["cpus"])]
        command += ["--mount", f'{volume},"volume-opt=o={overlay}"', "-v", f"{self.socket}:/socket"]
        command += ["-v", f"{state / 'elan'}:/elan" + ("" if trusted else ":ro"), "-e", "HOME=/tmp"]
        command += cache_options(trusted)
        command += ["--network", "bridge" if trusted else "none"]
        execute([*command, IMAGE, "sleep", "infinity"], timeout=120)

    def run(self, script: str, *arguments: str, timeout: int, stdin: str | None = None) -> str:
        # `timeout` inside as well: killing `docker exec` leaves the process behind.
        inner = ["timeout", "--kill-after=10", str(timeout), "bash", "-euo", "pipefail", "-c", script, "bash"]
        try:
            return execute(["docker", "exec", "-i", self.name, *inner, *arguments], timeout=timeout + 30, stdin=stdin)
        except subprocess.TimeoutExpired as error:
            raise LeanError(f"no result within {timeout} s") from error

    def close(self) -> None:
        subprocess.run(["docker", "rm", "--force", "--volumes", self.name], capture_output=True)


class Project:
    """A pull request, built, with fresh copies of it on demand."""

    def __init__(self, state: Path, repo: str, job: Path, limits: dict):
        self.state, self.repo, self.job, self.limits = state, repo, job, limits
        self.library = repo.split("/")[1]
        self.main = state / "projects" / self.library
        self.lower = [self.main]

    def git(self, *arguments: str) -> str:
        return execute(["git", "-C", self.main, *arguments], timeout=600).strip()

    def update_main(self) -> None:
        """Bring the warm copy to the tip of main. Nothing else may be using it."""
        url = f"{GITHUB}/{self.repo}"
        if not (self.main / ".git").exists():
            self.main.parent.mkdir(parents=True, exist_ok=True)
            execute(["git", "clone", "--quiet", url, self.main], timeout=600)
        self.git("fetch", "--quiet", "origin")
        self.git("checkout", "--quiet", "--force", "--detach", "origin/HEAD")
        (self.state / "elan").mkdir(exist_ok=True)
        done = self.main / ".git" / "reviewbot-built"
        if done.exists() and done.read_text() == self.git("rev-parse", "HEAD"):
            return
        # The warm copy itself is written here, so it is mounted plainly.
        command = ["docker", "run", "--rm", "--init", "--label", IMAGE, "--user", f"{os.getuid()}:{os.getgid()}"]
        command += ["--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", self.limits["memory"]]
        command += ["--cpus", str(self.limits["cpus"]), "-e", "HOME=/tmp", *cache_options(True)]
        command += ["-v", f"{self.state / 'elan'}:/elan", "-v", f"{self.main}:/work", IMAGE]
        execute([*command, "bash", "-euc", self.PREPARE, "bash", self.library], timeout=3600)
        done.write_text(self.git("rev-parse", "HEAD"))

    PREPARE = """
      just cache
      lake build "$1"
      just axiom-audit
    """

    def build(self, number: int, head: str) -> None:
        """Build the head of a pull request, or raise `LeanError`."""
        self.git("fetch", "--quiet", "origin", f"pull/{number}/head")
        base = self.git("merge-base", "origin/HEAD", head)
        if self.git("diff", "--name-only", base, head, "--", "lake-manifest.json", "lean-toolchain", "lakefile.toml"):
            raise LeanError("the pull request changes the dependencies")
        if base != self.git("rev-parse", "HEAD"):
            with self.layer("base", trusted=True, keep=True) as container:
                container.run(f'git checkout --quiet --force --detach "$2"\n{self.PREPARE}', self.library, base, timeout=3600)
        with self.layer("head", keep=True) as container:
            container.run('git checkout --quiet --force --detach "$1"', head, timeout=60)
            container.run('lake build "$1" --wfail && just axiom-audit', self.library, timeout=self.limits["build"])

    @contextmanager
    def layer(self, name: str, *, trusted=False, keep=False):
        """A container on top of what was kept so far; what it writes is discarded unless kept."""
        path = self.job / "layers" / name
        container = Container(self.state, self.lower, path, trusted=trusted, limits=self.limits)
        try:
            yield container
        finally:
            container.close()
        if keep:
            self.lower = [path / "files", *self.lower]

    def serve(self, container: Container) -> Path:
        """Offer the Lean tools of lean-lsp-mcp on a socket, and return the directory it is in."""
        container.run("nohup socat UNIX-LISTEN:/socket/lean,fork EXEC:lean-tools >/tmp/lean-tools.log 2>&1 &", timeout=20)
        # A model does without tools that do not start, and says nothing.
        container.run("ask-lean-tools", timeout=90)
        return container.socket

    def declarations(self, container: Container, files: list[str]) -> dict:
        modules = [f.removesuffix(".lean").replace("/", ".") for f in files]
        out = container.run('lake env lean --run /opt/Declarations.lean "$@"', *modules, timeout=self.limits["check"])
        found = [json.loads(line) for line in out.splitlines() if line.startswith("{")]
        return {d["name"]: d for d in found}

    def check(self, name: str, sources: dict[str, str], demonstration: str | None) -> dict:
        """Build the project with the given files replaced, and compile a demonstration against it.

        Raises `LeanError` if anything fails; otherwise says which declarations are not what they were.
        """
        if demonstration and (word := FORBIDDEN.search(demonstration)):
            raise LeanError(f"the demonstration uses `{word[0]}`")
        limit, changes = self.limits["check"], {}
        with self.layer(name) as container:
            if sources:
                before = self.declarations(container, list(sources))
                for path, text in sources.items():
                    container.run('cat > "$1"', path, timeout=30, stdin=text)
                container.run('lake build "$1" --wfail && just axiom-audit', self.library, timeout=limit)
                changes = compare(before, self.declarations(container, list(sources)))
                if any(d["kind"] == "axiom" for d in [*changes["added"], *(new for _, new in changes["changed"])]):
                    raise LeanError("the change adds or alters an axiom")
            if demonstration:
                text = demonstration if "import " in demonstration else f"import {self.library}\n\n{demonstration}"
                container.run("cat > /tmp/Demonstration.lean", timeout=30, stdin=text)
                container.run("lake env lean -DwarningAsError=true /tmp/Demonstration.lean", timeout=limit)
        return changes

    def clean(self) -> None:
        remove(self.job)


def compare(before: dict, after: dict) -> dict:
    """What changed in meaning: a new proof of the same theorem does not count."""
    same = ("kind", "type", "body")
    return {
        "removed": [before[n] for n in before if n not in after],
        "added": [after[n] for n in after if n not in before],
        "changed": [
            (before[n], after[n])
            for n in before
            if n in after and any(before[n][key] != after[n][key] for key in same)
        ],
    }
