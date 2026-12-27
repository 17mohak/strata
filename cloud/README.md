# Cloud splitting

Splits a song into drums, bass, other and vocals on a rented GPU, for devices that cannot do it in the browser.
It runs on [Modal](https://modal.com), which bills by the second.

**Status: never run on Modal.** The code was written and tested without a Modal account. The steps below come from
Modal's documentation and from the help text of its command line tool, version 1.7.1. Nobody has followed them yet.

## Set it up

Run every command in the folder that contains `cloud/`. They are the same in PowerShell and in a Unix shell.

**1. Make a Modal account** at modal.com. The free Starter plan includes $30 of compute a month
([pricing](https://modal.com/pricing), read 27 December 2026).

**2. Set Modal's own spending limit, before anything else.** Open
[Usage & Billing](https://modal.com/settings/usage) and set a **workspace budget** and a **spend limit**.
The budget caps a month's usage. The spend limit caps what you pay after credits; when it is reached, Modal stops
whatever would cost more. This is the second safety net: it also covers what this code does not count (see below).
How it works: [Budgets](https://modal.com/docs/guide/budgets).

**3. Install the tool and sign in.** The second command opens your browser.

```
python -m pip install modal==1.7.1
python -m modal setup
```

**4. Say who may use it and what it may cost.** Use your own address, without a path. Separate several with commas.

```
python -m modal secret create strata-cloud "STRATA_ORIGINS=https://your-site.example,http://localhost:3000" STRATA_MONTHLY_BUDGET_USD=5
```

Without a valid budget the service refuses every song.

**5. Open the ledger, once.** The first run also builds the GPU image, which downloads the model.

```
python -m modal run -m cloud.app
```

It prints `LEDGER OPEN`.

**6. Put it online.** The command prints the address of the function `web`. That is the address for the app.

```
python -m modal deploy -m cloud.app
```

**7. Check that it answers.** `Origin` must be an address from step 4. In PowerShell write `curl.exe`.

```
curl -H "Origin: https://your-site.example" https://ADDRESS-FROM-STEP-6/
```

`{"state":"ready","wait":0}` means ready. `unavailable` means the ledger is not open (step 5). `out-of-credit` means the
budget is missing, invalid or used up. `origin` means the address is not in the list.

## Check these with the first songs

Each is an assumption that only a real run can settle.

| Assumption | Where it is set | How to check |
| --- | --- | --- |
| The GPU container starts within 120 s | `STARTUP_SECONDS` | Split a short song. Start-up time is in Modal's dashboard |
| Ten minutes of song split within 600 s on a T4, in 8 GiB | `RUN_SECONDS`, `GPU`, `MEMORY_GIB` | Split a ten minute song |
| An upload fits in Modal's [150 s per request](https://modal.com/docs/guide/webhook-timeouts), which a browser on another site cannot extend | not adjustable | Upload over a slow line. 60 MB needs 3.2 Mbit/s, 10 MB needs 0.5 |
| Two writers cannot both add one entry to a `modal.Dict` | `ledger.py` | The client sends one "insert if absent" request. The documentation promises nothing about simultaneous ones |
| The estimate matches the bill | `config.py` | Compare Usage & Billing with the ledger after a few songs |

## What the spending guard does

The ledger counts GPU seconds for the calendar month, in UTC. A job reserves the most it could cost before it starts:
720 s, about $0.14 at the prices in `config.py`. When it ends, the reservation is replaced by the time it used, plus the
full 120 s for start-up, which cannot be measured from inside. A job that dies is charged in full. If the next
reservation does not fit in the budget, or the ledger is missing, damaged or out of reach, the answer is no.

Not counted: the web server, the clean-up timer that runs every ten minutes, storage, and building the image.
They cost far less per second than a GPU, but not nothing. The limit from step 2 covers them.

Prices change. Compare `config.py` with [Modal's pricing page](https://modal.com/pricing) before each deployment.

## What happens to a song

- At most 60 MB and 10 minutes. The file is decoded to find out what it is; its name does not count.
- The upload is deleted as soon as it is split. The stems are deleted when the client has them all.
- Whatever is left over is deleted an hour after the upload, by a timer that runs every ten minutes.
- Five uploads an hour per connection. Addresses are stored as a hash, not in the clear, and dropped after the hour.
- Modal may bill deleted files for [up to four more days](https://modal.com/docs/guide/volumes).

## Later

Change the budget or the sites: repeat step 4 with `--force` at the end, then step 6.

Watch it: `python -m modal app logs strata-cloud -f`

Switch it off: `python -m modal app stop strata-cloud`. Step 6 switches it on again.

If the ledger is damaged: look up what this month has cost in Usage & Billing, then start a new one from that amount.
This also forgets unfinished jobs.

```
python -m modal dict clear strata-cloud
python -m modal run -m cloud.app --spent-usd 3.50
```

## Tests

They need ffmpeg and no account; Modal is replaced by a stand-in. Run on Python 3.12 and 3.13.

```
python -m pip install fastapi==0.169.0 httpx
python -m unittest discover -s cloud/tests -t .
node --test "frontend/lib/cloud/**/*.test.ts"
```

`config.py` limits and prices, `ledger.py` the spending guard, `audio.py` the file check, `service.py` jobs and
clean-up, `web.py` HTTP, `app.py` the connection to Modal.
