#!/usr/bin/env python3
"""Review pull requests on this machine.

  runner.py                              take requests from the queue, one at a time, for ever
  runner.py OWNER/NAME N [--language ja] review one pull request and print it, posting nothing

It needs no access to GitHub beyond what is public: the worker posts what it hands over.
"""

import argparse
import fcntl
import hashlib
import hmac
import json
import os
import signal
import sys
import time
import traceback
import urllib.error
import urllib.request
from pathlib import Path

from lean import build_image, remove_leftovers
from review import Refused, log, review, settings

STATE = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local/state")) / "ffl-reviewbot"
OWNER = "FormalizedFormalLogic"
PAUSE = 10


def post_json(url: str, data: dict, headers: dict) -> dict:
    body = json.dumps(data).encode()
    headers = {"Content-Type": "application/json", "User-Agent": "ffl-automaton", **headers}
    with urllib.request.urlopen(urllib.request.Request(url, data=body, headers=headers), timeout=60) as response:
        return json.loads(response.read() or b"{}")


def queue(action: str, data: dict) -> dict:
    account, name = os.environ["CLOUDFLARE_ACCOUNT_ID"], os.environ["QUEUE_ID"]
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}/queues/{name}/messages/{action}"
    return post_json(url, data, {"Authorization": f"Bearer {os.environ['QUEUE_TOKEN']}"})


def sign(secret: str, body: bytes) -> str:
    return "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def hand_over(result: dict) -> None:
    body = json.dumps(result).encode()
    headers = {"X-Signature-256": sign(os.environ["RESULTS_SECRET"], body)}
    for attempt in range(4):
        try:
            post_json(f"{settings()['worker']}/results", result, headers)
            return
        except urllib.error.URLError as error:
            log(f"handing over failed: {error}")
            time.sleep(5 * 4**attempt)
    log("giving up on handing over the result")


def work(request: dict, attempts: int) -> None:
    repository, number, language = request["repository"], request["pr"], request["language"]
    target = {"repository": repository, "pr": number}
    try:
        if attempts > 2:
            raise Refused("it was interrupted twice")
        hand_over(target | {"review": review(STATE, f"{OWNER}/{repository}", number, language)})
    except Refused as error:
        hand_over(target | {"failure": str(error)})
    except Exception:
        # The details may show this machine, so they stay in its log.
        traceback.print_exc()
        hand_over(target | {"failure": "something went wrong"})


def serve() -> None:
    # One review may take its whole time limit and some more; until then nobody else gets the request.
    hidden = (settings()["limits"]["job"] * 2) * 1000
    log("waiting for requests")
    while True:
        try:
            taken = queue("pull", {"batch_size": 1, "visibility_timeout_ms": hidden})["result"]["messages"]
        except (urllib.error.URLError, TimeoutError, KeyError, ValueError) as error:
            log(f"the queue does not answer: {error}")
            time.sleep(60)
            continue
        for message in taken:
            work(json.loads(message["body"]), message["attempts"])
            try:
                queue("ack", {"acks": [{"lease_id": message["lease_id"]}], "retries": []})
            except (urllib.error.URLError, TimeoutError) as error:
                log(f"acknowledging failed: {error}")
        if not taken:
            time.sleep(PAUSE)


def main() -> None:
    # So that containers are removed when the service is stopped.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("repository", nargs="?")
    parser.add_argument("pr", nargs="?", type=int)
    parser.add_argument("--language", choices=("en", "ja"), default="en")
    args = parser.parse_args()
    STATE.mkdir(parents=True, exist_ok=True)
    # The built projects are shared between reviews and must not change under one.
    lock = open(STATE / "lock", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit("another review is running")
    build_image()
    remove_leftovers(STATE)
    if args.repository and args.pr:
        print(json.dumps(review(STATE, args.repository, args.pr, args.language), indent=2, ensure_ascii=False))
    else:
        serve()


if __name__ == "__main__":
    main()
