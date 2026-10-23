"""Manage independent monitor login accounts without starting the relay or a bot."""
from __future__ import annotations

import argparse
import getpass
import os
import sys
from pathlib import Path

SRC_ROOT = Path(__file__).resolve().parents[1]
if str(SRC_ROOT) not in sys.path:
    sys.path.insert(0, str(SRC_ROOT))

from monitor_auth_users import MonitorUsersError, hash_password, load_users, save_users, valid_username


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Create, reset, list or delete monitor login accounts.")
    parser.add_argument(
        "--file", type=Path,
        default=Path(os.environ.get("PB_MONITOR_USERS_FILE") or "~/.config/passivbot/monitor-users.json").expanduser(),
        help="Private password file; defaults to PB_MONITOR_USERS_FILE or ~/.config/passivbot/monitor-users.json.",
    )
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("set", help="Create an account or reset its password").add_argument("username")
    commands.add_parser("delete", help="Delete an account").add_argument("username")
    commands.add_parser("list", help="List usernames without displaying password hashes")
    args = parser.parse_args(argv)
    path = args.file.expanduser()
    try:
        if args.action == "list":
            for username in sorted(load_users(path)):
                print(username)
            return
        if not valid_username(args.username):
            raise MonitorUsersError("Use 1 to 64 letters, numbers or _.@- in usernames")
        encoded = None
        if args.action == "set":
            password = getpass.getpass("Password: ")
            if password != getpass.getpass("Confirm password: "):
                raise MonitorUsersError("Passwords do not match")
            encoded = hash_password(password)
        path.parent.mkdir(parents=True, exist_ok=True)
        # A second writer must retry rather than overwrite a concurrent account update.
        lock_path = path.with_name(path.name + ".lock")
        try:
            lock_fd = os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            raise MonitorUsersError("Another account update is in progress") from None
        try:
            os.close(lock_fd)
            users = load_users(path) if path.exists() else {}
            if args.action == "set":
                users[args.username] = encoded
            elif args.username not in users:
                raise MonitorUsersError("Account does not exist")
            else:
                del users[args.username]
            save_users(path, users)
        finally:
            lock_path.unlink()
        print("Account saved." if args.action == "set" else "Account deleted.")
    except (MonitorUsersError, OSError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
