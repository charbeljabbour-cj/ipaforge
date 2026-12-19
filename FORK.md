# IPAForge fork: Wi-Fi refresh on iOS 27 from Linux

This fork follows [IPAForge/ipaforge](https://github.com/IPAForge/ipaforge). It adds a few changes that make
**cable-free refresh work on iOS 27** from a Linux desktop. Everything else is upstream. The fork's changes live on
the `ios27-wifi` branch, and `main` stays a mirror of upstream.

## Why

On iOS 27 (tested on 27.2.1, iPhone 17 Pro):

- **Classic lockdown over Wi-Fi is closed.** The device answers `StartSession` on port 62078, then drops every
  service it starts there (misagent, installation_proxy, AFC) on the first request. Listing apps, installing
  profiles and installing apps all fail with `device.disconnected`.
- **The RemotePairing tunnel still works.** It is the only way in over Wi-Fi.
- **iOS 27 starts remote pairing from the device.** The device must pick a host that advertises
  `_remotepairing-pairable-host._tcp` and type the PIN the host shows. A pair-setup started by the host over USB
  gets no answer. IPAForge can't host that yet, so the pairing is made with another tool and imported.

## Changes

| Change | Where |
| --- | --- |
| mDNS queries are sent one interface at a time. Upstream sends to every interface at once, but the multicast interface is socket-wide, so with Tailscale/Docker/VPN up every query left through the last interface and the device was never found on Wi-Fi. | `apps/desktop/src/main/adapters/network/multicast-socket.ts` |
| A remote pairing made by another tool can be imported (see below). | `apps/desktop/src/main/import-remote-pairing.ts` |
| pair-verify accepts an imported pairing, which carries no device key, and skips the device-signature check for it only. | `packages/device/src/infrastructure/remote-pairing/pair-verify.ts` |
| When the device's `_remotepairing` advert isn't heard within the 3 s search, the tunnel tries the last known port, or 49152, instead of falling back to classic lockdown (which iOS 27 drops). | `packages/device/src/application/wifi-tunnel.ts` |
| Update checks look at this fork's releases. Version `…-cj.N`. | `apps/desktop/electron-builder.yml`, `apps/desktop/package.json` |
| Linux launcher and build/install script. | `scripts/fork/` |
| An app whose entitlements ask for HealthKit gets the HealthKit capability (`HK421J6T7P`) turned on for its App ID before its profile is downloaded (sending only that feature: re-sending the App ID's others gets 4100 on a free team), so the profile grants `com.apple.developer.healthkit`. Upstream only turns on App Groups, so the signer dropped HealthKit and the app could never ask for Health access. Free accounts may use HealthKit. | `packages/signer/src/domain/sideload/`, `packages/apple/src/application/developer/` |
| `noop-pull`: copies the NOOP app's database and raw archive off the phone over the Wi-Fi tunnel, read-only, using a remote pairing file and usbmuxd's pair record (run with `pnpm --filter @ipaforge/desktop noop-pull`). The device handle gains `openAppFiles` for an app's container or Documents. | `apps/desktop/scripts/noop-pull.ts`, `packages/device/src/application/handle.ts` |
| Control socket and `ipaforge-ctl`: the app serves its Engine RPC (what the window uses) on a Unix socket at `$XDG_RUNTIME_DIR/ipaforge/control.sock` (folder 0700, socket 0600; `IPAFORGE_CONTROL=0` turns it off). `pnpm --filter @ipaforge/desktop ctl status\|devices\|accounts\|apps\|plan\|install\|refresh\|logs\|call` drives the running app with its own accounts, certificates and devices. | `apps/desktop/src/main/control/`, `apps/desktop/src/probes/ctl/`, `apps/desktop/scripts/ipaforge-ctl.ts` |
| Sticky anisette: a session uses only the anisette server it was created on, never a failover (mixing machine identities mid-run gets Apple's 1100). When that server is down, the session counts as expired, so the run signs in again with the saved password on a server that works and keeps to it. Automatic tries macOS ADI servers before Windows ADI ones and skips the older kind (SideStore's list `kind` 0, mostly Android ADI, which Apple refuses to provision since late 2026). | `packages/apple/src/application/session-anisette.ts`, `packages/apple/src/application/anisette/automatic-order.ts`, `packages/apple/src/application/apple-accounts.ts` |

## Pair an iOS 27 device for Wi-Fi

1. Plug the device in once and let IPAForge open it, so the classic pair record exists in usbmuxd.
2. Run [idevice_pair](https://github.com/jkcoxson/idevice_pair) v1.2.0+ and click **Pair over Wi-Fi**. The device
   connects back to the computer over TCP, so let it through the firewall while pairing (for example
   `ufw allow from <device-ip> proto tcp`, removed afterwards).
3. On the device (unlocked, same Wi-Fi), go to **Settings → Developer → Paired Computers**, tap the computer under
   *Other Devices* and enter the code idevice_pair shows.
4. In idevice_pair, save the device's **remote pairing (RPPairing)** file.
5. Copy it to `~/.config/IPAForge/import/remote-pairing-<UDID>.plist` and restart IPAForge. The log says
   `imported a remote pairing`, and the file is deleted. Keep a private backup: it holds the pairing keys.

From then on, a device on Wi-Fi is opened through the tunnel (`tunnel opened` in the log). Leave the computer listed
under the device's Paired Computers; removing it ends the pairing.

## Linux host setup

- `scripts/fork/install-linux.sh` builds the AppImage, installs it to `~/Applications/IPAForge-src-x86_64.AppImage`
  with the launcher in `~/.local/bin/ipaforge-launch`, and restarts IPAForge if it was running. Point your
  `.desktop` entry's `Exec` at the launcher.
- usbmuxd must keep running with no device plugged in, because IPAForge reads the classic pair record from it while
  the device is on Wi-Fi. On Arch, copy `/usr/lib/udev/rules.d/39-usbmuxd.rules` to `/etc/udev/rules.d/` without
  the `ACTION=="remove" … usbmuxd -x` line, and `systemctl enable --now usbmuxd` (with an `[Install]` drop-in).
- mDNS answers come back to IPAForge's random UDP port: allow UDP from the LAN (for example
  `ufw allow from 192.168.1.0/24 to any port 1024:65535 proto udp`).

## Syncing with upstream

```sh
git fetch upstream
git switch main && git merge --ff-only upstream/main && git push origin main
git switch ios27-wifi && git rebase main
pnpm install && pnpm test && scripts/fork/install-linux.sh
git push --force-with-lease origin ios27-wifi
```
