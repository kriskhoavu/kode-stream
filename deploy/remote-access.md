# Remote access

Remote access lets your own devices reach a Kode Stream server on your machine through
[Tailscale `serve`](https://tailscale.com/kb/1242/tailscale-serve). It works only on a server nobody signs in to
(`KS_AUTH_MODE=none`) that binds a loopback address. Kode Stream opens no public port, never calls Funnel and never
writes your tailnet policy.

Behavior is in the [remote access reference](../wiki/platform/remote-access-reference.md).

## Prerequisites

| Requirement                         | Check                                      |
|-------------------------------------|--------------------------------------------|
| Tailscale client 1.104.4 or later   | `tailscale version`                        |
| The client is connected             | `tailscale status` shows this machine      |
| MagicDNS is on for the tailnet      | The admin console, DNS page                |
| HTTPS certificates are on           | The admin console, DNS page                |
| Funnel is off for this machine      | `tailscale funnel status` lists no handler |
| Port 443 of the machine has no user | `tailscale serve status` lists no handler  |

Turning HTTPS certificates on publishes the machine's name, with the tailnet's name, in the public certificate
transparency ledger. Anyone can read that ledger. If the machine's name says something you do not want public,
rename the machine before you turn certificates on.

## The tailnet policy

Kode Stream cannot read the tailnet policy, so its own gates assume the policy allows everything. Narrow the policy
yourself in the admin console:

1. Grant only your own login access to this machine, on `tcp:443` only.
2. Give this machine no `funnel` node attribute.
3. Turn device approval on.
4. Keep key expiry on for your devices.
5. Turn client auto-update on.
6. If you want a factor against the coordination server, turn Tailnet Lock on.

A grant for one login and one machine:

```json
{
  "hosts": {
    "kode-stream": "100.64.0.10"
  },
  "grants": [
    {
      "src": ["owner@example.com"],
      "dst": ["kode-stream"],
      "ip": ["tcp:443"]
    }
  ]
}
```

Replace the address with this machine's tailnet address and the login with your own. Remove a wider rule that still
reaches the machine, such as a grant from `*` to `*`.

## Turn remote access on

1. Set the allowed logins: `export KS_TAILSCALE_USERS=owner@example.com`. Separate more logins with commas.
2. Start the server: `kode-stream serve`.
3. Read the line `Remote access at https://<machine>.<tailnet>.ts.net for <logins>`.

The login list is the switch. A server with a login in the list opens remote access at each start, and a server with
an empty list has no remote access.

When a prerequisite is missing, the server starts without remote access and answers at the machine only. Its output
and Settings › Remote access say what to correct. Correct it, then restart the server.

The server does not start when the list is set on a server people sign in to, when `KS_BIND_ADDR` is not a loopback
address, or when a name in the list is not a whole login.

| Setting              | Meaning                                                                              |
|----------------------|--------------------------------------------------------------------------------------|
| `KS_TAILSCALE_USERS` | The Tailscale logins that may pair and use a session. A login turns remote access on |
| `KS_ALLOWED_HOSTS`   | More Host names the local listener takes, beside the loopback names                  |

## Pair a browser

1. On the machine, open Kode Stream at its local address.
2. Open Settings, then Remote access.
3. Select **Create pairing**.
4. Scan the QR code with the device, or open the link in the device's browser.

The link works once, for five minutes. A new pairing replaces the open one. The device must be on the tailnet and
signed in to Tailscale with an allowed login. A tagged device cannot pair.

## End sessions

- To end one session, open Settings, then Remote access, on the machine. Select **End** beside the browser.
- To end every session, select **End every session** on the same screen.
- To end the session of the browser you hold, open the profile menu and select **End remote session**.

A session also ends after 7 days without a request, or 30 days after its pairing.

## Unknown devices

The machine lists every device that tried to connect and was refused: its login is not allowed, or no browser on it is
paired. Open Settings, then Remote access, on the machine to read the list. Each entry shows the device, the login,
the address, the reason, when it was last seen and how many requests it sent.

A device with a paired browser is not listed, even when another browser on it is refused. A device leaves the list
when a browser on it pairs. After you end its sessions, its next request lists it again.

The app at the machine shows a notice when an unknown device tried, or a new browser paired, since you last opened
that screen. The server also prints one line and writes one audit event (`remote.device.unknown`) for a new address,
then at most one an hour for that address.

If you do not know a device:

1. Find its address in the Tailscale admin console.
2. Remove or expire the device there, and check who may join your tailnet.
3. If a browser you do not know is paired, end its session on the same screen.
4. Select **Clear the list**.

The list lives in memory and holds the newest 50 addresses. A restart empties it. The audit keeps the events.

## When a device cannot reach the server

The phone loads the address without end, and the server's log shows no request from it. The request stops before
`serve` forwards it, so Kode Stream records no attempt.

1. On the machine, open the remote address in a browser, or run `nc -vz <machine>.<tailnet>.ts.net 443`. If the
   machine cannot reach its own address, software on the machine drops the traffic.
2. Check for a full-tunnel VPN client or an endpoint network filter on the machine. Either can drop traffic to the
   Tailscale interface while `tailscale status` and `tailscale ping` still report a healthy connection.
3. Disconnect that VPN, or let the Tailscale interface through the filter, then load the address again.
4. On an iPhone, Safari asks once to show the IP address when iCloud Private Relay is on. Private Relay cannot reach
   a tailnet address. Select **Show IP Address**.

## When the remote listener closes

Every 30 seconds the server reads `tailscale serve status --json`. It closes the remote listener, and keeps it
closed, when Funnel is on, when the handler on port 443 is not the one it started, or when `serve` exits. Settings ›
Remote access shows the reason. Correct the cause, then restart the server.

## Clear a leftover `serve` handler

`serve` runs as a child of the server and ends with it. If `tailscale serve status` still lists a handler on port 443
after the server stops, the server did not start it, and the next start leaves remote access off.

1. Read what is there: `tailscale serve status`.
2. If the handler is not one you need, turn it off: `tailscale serve --https=443 off`.
3. Start the server again.

`tailscale serve reset` removes every `serve` handler of the machine. Use it only if you need none of them.

## What a paired browser can do

A paired browser is you. It holds the capabilities of the browser at the machine: it registers workspaces, changes
commands, paths and settings, opens a terminal, and runs chat, AI sessions and the harness. `KS_DISABLE` turns a
capability off for both.

The screens that manage remote access stay at the machine: the app in a remote browser cannot create a pairing,
cannot see or end another browser's session, and cannot see the unknown devices.

This guards the screens, not a paired browser. A terminal that a paired browser opens is a process on the machine,
and it reaches the local address like any other process. The audit also shows a paired browser the remote access
events.

Pair only devices you own and lock. If you lose a paired device, end its session at the machine at once.
