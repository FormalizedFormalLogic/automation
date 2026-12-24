// Receives the webhooks of the GitHub App and starts the workflow that does the work. It decides
// who may ask for what, and nothing else: no model and no code of a pull request runs here.

const API = "https://api.github.com";
const encoder = new TextEncoder();

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return new Response("ffl-automaton\n");
    const body = await request.arrayBuffer();
    if (!(await verify(env.WEBHOOK_SECRET, body, request.headers.get("X-Hub-Signature-256")))) {
      return new Response("bad signature\n", { status: 401 });
    }
    const event = request.headers.get("X-GitHub-Event");
    try {
      return new Response(`${await handle(event, JSON.parse(new TextDecoder().decode(body)), env)}\n`);
    } catch (error) {
      // A failed delivery is shown in the settings of the App and can be sent again from there.
      console.error(error);
      return new Response("failed\n", { status: 500 });
    }
  },
};

export async function handle(event, payload, env) {
  if (event !== "issue_comment" || payload.action !== "created") return "ignored: event";
  const { repository, issue, comment, installation } = payload;
  if (repository.owner.login !== env.OWNER || !env.REPOSITORIES.includes(repository.name)) {
    return "ignored: repository";
  }
  if (!issue.pull_request || issue.state !== "open") return "ignored: not an open pull request";
  if (comment.user.type === "Bot" || command(comment.body) !== "review") return "ignored: no command";

  const repo = `/repos/${env.OWNER}/${repository.name}`;
  const token = await installationToken(env, installation.id, repository.name, { pull_requests: "write" });
  const { permission } = await github(token, "GET", `${repo}/collaborators/${comment.user.login}/permission`);
  if (permission !== "admin" && permission !== "write") return "ignored: no write access";

  const dispatcher = await installationToken(env, installation.id, env.AUTOMATION, { contents: "write" });
  await github(dispatcher, "POST", `/repos/${env.OWNER}/${env.AUTOMATION}/dispatches`, {
    event_type: "review",
    client_payload: { repository: repository.name, pr: issue.number },
  });
  await github(token, "POST", `${repo}/issues/comments/${comment.id}/reactions`, { content: "eyes" });
  return "started: review";
}

// The command stands alone on its line, so that quoting or explaining it does nothing.
export function command(text) {
  const prose = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, "");
  return prose.match(/^[ \t]*@ffl-automaton[ \t]+(\w+)[ \t]*\r?$/m)?.[1] ?? null;
}

export async function verify(secret, body, header) {
  const hex = header?.match(/^sha256=([0-9a-f]{64})$/)?.[1];
  if (!secret || !hex) return false;
  const signature = Uint8Array.from(hex.match(/../g), (byte) => parseInt(byte, 16));
  const algorithm = { name: "HMAC", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), algorithm, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, signature, body);
}

async function github(token, method, path, data) {
  const response = await fetch(API + path, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "ffl-automaton",
    },
    body: data && JSON.stringify(data),
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.status === 204 ? null : response.json();
}

async function installationToken(env, installation, repository, permissions) {
  const jwt = await appToken(env.APP_ID, env.APP_PRIVATE_KEY, Math.floor(Date.now() / 1000));
  const path = `/app/installations/${installation}/access_tokens`;
  return (await github(jwt, "POST", path, { repositories: [repository], permissions })).token;
}

export async function appToken(id, pem, now) {
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("pkcs8", pkcs8(pem), algorithm, false, ["sign"]);
  const part = (value) => base64url(encoder.encode(JSON.stringify(value)));
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 540, iss: id })}`;
  const signature = await crypto.subtle.sign(algorithm.name, key, encoder.encode(unsigned));
  return `${unsigned}.${base64url(new Uint8Array(signature))}`;
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

// GitHub hands out the key in PKCS#1, which WebCrypto does not read: wrap it in PKCS#8.
function pkcs8(pem) {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  if (!pem.includes("BEGIN RSA PRIVATE KEY")) return der;
  const field = (tag, content) => {
    const { length } = content;
    const size = length < 128 ? [length] : length < 256 ? [0x81, length] : [0x82, length >> 8, length & 255];
    return Uint8Array.from([tag, ...size, ...content]);
  };
  const version = [0x02, 0x01, 0x00];
  const rsaEncryption = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  return field(0x30, [...version, ...rsaEncryption, ...field(0x04, der)]);
}
