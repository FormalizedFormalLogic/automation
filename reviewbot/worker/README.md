# Worker

Receives the webhooks of the `ffl-automaton` App at `automaton.formalizedformallogic.org`, checks who is asking, and starts the workflows of this repository. Whom it listens to is `REPOSITORIES` in [`wrangler.toml`](wrangler.toml).

## Setup

1. Deploy it from this directory with `npm ci` and `npm run deploy`, logged in to the Cloudflare account that holds the domain.
2. Set its secrets with `npx wrangler secret put <name>`: `WEBHOOK_SECRET`, a random string, and `APP_PRIVATE_KEY`, a private key of the App. GitHub hands the key out in a format the Workers runtime does not read, so convert it on the way: `openssl pkcs8 -topk8 -nocrypt -in key.pem | npx wrangler secret put APP_PRIVATE_KEY`.
3. In the settings of the App, activate the webhook with the URL `https://automaton.formalizedformallogic.org/`, the same secret and the content type `application/json`, and subscribe to "Issue comment".
4. Let this repository use the organization secret `CLAUDE_CODE_OAUTH_TOKEN`.

After changing anything here, run `npm run check` and `npm test`, and deploy again: merging does not deploy.
