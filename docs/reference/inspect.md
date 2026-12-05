---
title: factory inspect (FAC-104)
description: The read-only inspector server on 127.0.0.1. GET and HEAD only. It does not write the event log.
---

# factory inspect (FAC-104)

`factory inspect` serves a read-only page from this install on `127.0.0.1`. It prints the URL it bound and keeps serving. It does not check git, and it does not need a checkout or a repo config. See [The factory command](/reference/cli#factory-inspect).

The server is [Express](https://expressjs.com/) `^5.3.0`, locked at 5.3.0. There is no ORM. The event log is opened with `openEventLogReadOnly` and closed again before listen, and only when `factory.db` already exists.

## Bind

`inspector.host` and `inspector.port` come from the global config file, over the defaults `127.0.0.1` and `0`. A missing config file uses those defaults and creates nothing. A repo file's `inspector` keys are not read: loading them runs git, and this command skips git.

The config schema still accepts any non-empty host. At startup any host other than the string `127.0.0.1` is refused as `inspect_host_refused` (exit 2) before the socket is created. The message names that host. The process never binds another interface (ADR-010).

Port `0` asks the operating system for a free port. The printed URL is `http://127.0.0.1:<port>` with that port. A port that is already taken is `inspect_port_busy` (exit 2) and nothing is written. `--json` is the usual envelope; `data` is `{ "host": "127.0.0.1", "port": <bound> }`. The process still serves.

## Requests

Only `GET` and `HEAD` are answered. Any other method, including `OPTIONS`, is 405 with an empty body and `Allow: GET, HEAD`. The server does not send `X-Powered-By`.

| Path | Body |
| --- | --- |
| `GET /api/runs` | `{"schema_version":1,"runs":[]}` |
| `GET /api/runs/<id>` | `{"schema_version":1,"run":null}` |
| `GET /api/runs/<id>/events` | `{"schema_version":1,"events":[]}` |

Those three bodies stay empty until the read model fills them. This command does not call `listRuns`. `HEAD` uses the same status and an empty body.

Static files come from `inspector-ui/` next to `package.json`, when that directory exists. `/` serves `index.html`. There is no directory listing. Dotfiles are denied. A path that leaves the directory is 404 with the body `Not found`. A missing UI directory is not created; the JSON paths still answer and `/` is 404 `Not found`.

## Event log

A missing `factory.db` starts the server, creates no file, and the run list is empty. An older file is refused with `db_schema_older` (exit 4) and is not migrated. A newer file is refused with `db_schema_newer` (exit 4) and is not changed. The server never calls the event-log writers, `killRun`, or a ticket or git port.

SSE and websockets are later (ADR-010). The UI files this server sends are the static half of P-10. The page itself is a later story.
