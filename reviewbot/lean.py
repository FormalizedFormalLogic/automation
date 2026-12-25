"""Lean in disposable containers.

A project is kept built at the tip of its main branch. A pull request is built in layers on top of
it, each a copy-on-write view of the one below:

  main  <-  the commit the pull request starts from  <-  its head  <-  one candidate change

The first two hold code that is already on main and may use the network, to fetch dependencies and
caches. Everything above holds code anybody may have written, which Lean runs while it compiles: it
gets no network, no credentials and no way to write outside its own layer.
"""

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


class Layer:
    """A writable directory over read-only ones, as containers see it at /work."""

    def __init__(self, state: Path, lower: list[Path], path: Path, *, trusted: bool, limits: dict):
        for name in ("files", "scratch", "socket"):
            (path / name).mkdir(parents=True, exist_ok=True)
        self.files, self.socket = path / "files", path / "socket"
        below = ":".join(str(p) for p in lower)
        overlay = f"lowerdir={below},upperdir={self.files},workdir={path / 'scratch'}"
        volume = "type=volume,dst=/work,volume-driver=local,volume-opt=type=overlay,volume-opt=device=overlay"
        self.options = container_options(state, limits, trusted=trusted)
        self.options += ["--mount", f'{volume},"volume-opt=o={overlay}"']

    def run(self, script: str, *arguments: str, timeout: int, stdin: str = "") -> None:
        """Run a script in a container of its own, which ends with it."""
        run_container(self.options, script, *arguments, timeout=timeout, stdin=stdin)

    @contextmanager
    def tools(self):
        """Serve the Lean tools meanwhile, on a socket in the directory this gives."""
        name = f"{IMAGE}-{uuid.uuid4().hex[:12]}"
        options = [*self.options, "--name", name, "-v", f"{self.socket}:/socket"]
        try:
            execute(["docker", "run", "--detach", *options, IMAGE], timeout=120)
            # A model does without tools that do not start, and says nothing.
            execute(["docker", "exec", name, "ask-lean-tools"], timeout=90)
            yield self.socket
        finally:
            subprocess.run(["docker", "rm", "--force", "--volumes", name], capture_output=True)


def container_options(state: Path, limits: dict, *, trusted: bool) -> list[str]:
    options = ["--rm", "--init", "--label", IMAGE, "--user", f"{os.getuid()}:{os.getgid()}"]
    options += ["--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only"]
    options += ["--tmpfs", "/tmp:exec,mode=1777", "-e", "HOME=/tmp", "--pids-limit", "4096"]
    options += ["--memory", limits["memory"], "--cpus", str(limits["cpus"])]
    options += ["--network", "bridge" if trusted else "none"]
    options += ["-v", f"{state / 'elan'}:/elan" + ("" if trusted else ":ro")]
    # Lake's artifact cache is shared by all projects, so only code from main may fill it. What it
    # holds is copied into the build directory, so that nothing above depends on it.
    for name, on in (("LAKE_ARTIFACT_CACHE", trusted), ("LAKE_RESTORE_ARTIFACTS", True), ("LAKE_NO_CACHE", True)):
        options += ["-e", f"{name}={str(on).lower()}"]
    return options


def run_container(options: list[str], script: str, *arguments: str, timeout: int, stdin: str = "") -> None:
    name = f"{IMAGE}-{uuid.uuid4().hex[:12]}"
    command = ["docker", "run", "--interactive", "--name", name, *options, IMAGE]
    try:
        execute([*command, "bash", "-euo", "pipefail", "-c", script, "bash", *arguments], timeout=timeout, stdin=stdin)
    except subprocess.TimeoutExpired as error:
        subprocess.run(["docker", "rm", "--force", "--volumes", name], capture_output=True)
        raise LeanError(f"no result within {timeout} s") from error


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
        options = [*container_options(self.state, self.limits, trusted=True), "-v", f"{self.main}:/work"]
        run_container(options, self.PREPARE, self.library, timeout=3600)
        done.write_text(self.git("rev-parse", "HEAD"))

    PREPARE = """
      just cache
      lake build "$1"
    """

    def build(self, number: int, head: str) -> None:
        """Build the head of a pull request, or raise `LeanError`."""
        self.git("fetch", "--quiet", "origin", f"pull/{number}/head")
        base = self.git("merge-base", "origin/HEAD", head)
        if self.git("diff", "--name-only", base, head, "--", "lake-manifest.json", "lean-toolchain", "lakefile.toml"):
            raise LeanError("the pull request changes the dependencies")
        if base != self.git("rev-parse", "HEAD"):
            layer = self.layer("base", trusted=True)
            layer.run(f'git checkout --quiet --force --detach "$2"\n{self.PREPARE}', self.library, base, timeout=3600)
            self.lower = [layer.files, *self.lower]
        layer = self.layer("head")
        script = 'git checkout --quiet --force --detach "$2"\nlake build "$1" --wfail'
        layer.run(script, self.library, head, timeout=self.limits["build"])
        self.lower = [layer.files, *self.lower]

    def layer(self, name: str, *, trusted=False) -> Layer:
        """A fresh copy of what is built so far."""
        return Layer(self.state, self.lower, self.job / "layers" / name, trusted=trusted, limits=self.limits)

    def check(self, name: str, sources: dict[str, str], demonstration: str | None) -> None:
        """Build the project with the given files replaced, and compile a demonstration against it.

        Raises `LeanError` if anything fails.
        """
        if demonstration and (word := FORBIDDEN.search(demonstration)):
            raise LeanError(f"the demonstration uses `{word[0]}`")
        limit, layer = self.limits["check"], self.layer(name)
        if sources:
            for path, text in sources.items():
                (layer.files / path).parent.mkdir(parents=True, exist_ok=True)
                (layer.files / path).write_text(text)
            layer.run('lake build "$1" --wfail', self.library, timeout=limit)
        if demonstration:
            text = demonstration if "import " in demonstration else f"import {self.library}\n\n{demonstration}"
            layer.run("lake env lean -DwarningAsError=true --stdin", timeout=limit, stdin=text)

    def clean(self) -> None:
        remove(self.job)
