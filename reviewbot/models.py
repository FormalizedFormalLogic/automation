"""The models behind the review.

An adapter takes a prompt, the JSON schema of the answer, the settings of the model and a sandbox,
and returns the answer. Nothing outside this file depends on which model it is.
"""

import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
BRIDGE = ["/usr/bin/python3", "/opt/bridge.py"]
SECRETS = ("CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "CODEX_API_KEY")


class ModelError(Exception):
    pass


class Sandbox:
    """What the model sees: the workspace, read-only, and the socket of the Lean tools if there is one."""

    def __init__(self, workspace: Path, packages: Path | None, lean: Path | None, timeout: int):
        self.workspace, self.packages, self.lean, self.timeout = workspace, packages, lean, timeout

    def run(self, binary: str, arguments: list[str], prompt: str, *, secrets=(), files=(), writable=()) -> str:
        found = shutil.which(binary)
        if not found:
            raise ModelError(f"{binary} is not installed")
        program = Path(found).resolve()
        command = ["bwrap", "--unshare-all", "--share-net", "--die-with-parent", "--new-session"]
        command += ["--ro-bind", "/usr", "/usr", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp"]
        for link in ("bin", "sbin", "lib", "lib64"):
            command += ["--symlink", f"usr/{link}", f"/{link}"]
        for path in ("/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf", "/etc/passwd", "/etc/ssl", "/etc/ca-certificates"):
            if os.path.exists(path):
                command += ["--ro-bind", os.path.realpath(path), path]
        # The whole directory: a program may need what lies next to it.
        command += ["--ro-bind", str(program.parent), "/opt/model", "--dir", "/tmp/home"]
        command += ["--ro-bind", str(HERE / "bridge.py"), "/opt/bridge.py"]
        command += ["--ro-bind", str(self.workspace), "/review", "--chdir", "/review"]
        if self.packages:
            command += ["--ro-bind", str(self.packages), "/review/deps"]
        if self.lean:
            command += ["--ro-bind", str(self.lean), "/socket"]
        for source, target in files:
            command += ["--ro-bind", str(source), target]
        for source, target in writable:
            command += ["--bind", str(source), target]
        env = {"PATH": "/usr/bin", "HOME": "/tmp/home", "LANG": "C.UTF-8"}
        env |= {name: os.environ[name] for name in secrets if name in os.environ}
        try:
            done = subprocess.run(
                [*command, f"/opt/model/{program.name}", *arguments],
                input=prompt, env=env, text=True, capture_output=True, timeout=self.timeout,
            )
        except subprocess.TimeoutExpired as error:
            raise ModelError(f"no answer within {self.timeout} s") from error
        if done.returncode:
            raise ModelError(f"{binary} exited with {done.returncode}: {(done.stderr or done.stdout)[-2000:]}")
        return done.stdout


def ask_claude(prompt: str, schema: Path, model: dict, sandbox: Sandbox) -> dict:
    tools = ["Read", "Grep", "Glob"]
    arguments = ["-p", "--output-format", "json", "--json-schema", schema.read_text(), "--model", model["name"]]
    # `--restricted` confines the file tools to the workspace, away from /proc and the login.
    arguments += ["--restricted", "--strict-mcp-config", "--no-session-persistence", "--tools", ",".join(tools)]
    if sandbox.lean:
        servers = {"lean": {"command": BRIDGE[0], "args": BRIDGE[1:]}}
        arguments += ["--mcp-config", json.dumps({"mcpServers": servers})]
        tools.append("mcp__lean")
    arguments += ["--allowedTools", ",".join(tools)]
    secrets = ("CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY")
    files, own = [], Path.home() / ".claude/.credentials.json"
    if not any(name in os.environ for name in secrets) and own.exists():
        # For trying things out: lend the login of this machine, for reading.
        files.append((own, "/tmp/home/.claude/.credentials.json"))
    answer = json.loads(sandbox.run("claude", arguments, prompt, secrets=secrets, files=files))
    if answer.get("is_error") or not isinstance(answer.get("structured_output"), dict):
        raise ModelError(f"claude gave no answer: {str(answer.get('result'))[:500]}")
    return answer["structured_output"]


def ask_codex(prompt: str, schema: Path, model: dict, sandbox: Sandbox) -> dict:
    # Codex reads through a shell, so unlike Claude it can reach its own key inside the sandbox: give
    # it one with a low limit. The login of a person will not do, since it brings the tools of their
    # account along. The outer sandbox takes the place of its own.
    if not os.environ.get("CODEX_API_KEY"):
        raise ModelError("CODEX_API_KEY is not set")
    with tempfile.TemporaryDirectory() as out:
        arguments = ["exec", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check"]
        arguments += ["--sandbox", "danger-full-access", "-c", "shell_environment_policy.inherit=none"]
        arguments += ["-c", 'web_search="disabled"', "-c", "features.apps=false"]
        if sandbox.lean:
            arguments += ["-c", f"mcp_servers.lean.command={json.dumps(BRIDGE[0])}"]
            arguments += ["-c", f"mcp_servers.lean.args={json.dumps(BRIDGE[1:])}"]
        if name := model.get("name"):
            arguments += ["-m", name]
        arguments += ["--output-schema", "/tmp/schema.json", "-o", "/tmp/out/answer.json", "-"]
        secrets = ("CODEX_API_KEY",)
        files = [(schema, "/tmp/schema.json")]
        sandbox.run("codex", arguments, prompt, secrets=secrets, files=files, writable=[(out, "/tmp/out")])
        return json.loads((Path(out) / "answer.json").read_text())


ADAPTERS = {"claude": ask_claude, "codex": ask_codex}


def ask(model: dict, prompt: str, schema: str, sandbox: Sandbox) -> dict:
    try:
        answer = ADAPTERS[model["adapter"]](prompt, HERE / "schemas" / f"{schema}.json", model, sandbox)
    except (ValueError, OSError) as error:
        raise ModelError(f"{type(error).__name__}: {error}") from error
    text = json.dumps(answer)
    if any(os.environ[name] in text for name in SECRETS if os.environ.get(name)):
        raise ModelError("the answer contains a credential")
    return answer
