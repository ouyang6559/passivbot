"""Offline password-file storage for monitor logins; never reads exchange credentials."""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import tempfile
from pathlib import Path

ITERATIONS = 600_000
MAX_USERS = 256
_USERNAME = re.compile(r"[A-Za-z0-9_.@-]{1,64}\Z")
_HASH = re.compile(r"pbkdf2_sha256\$600000\$[0-9a-f]{32}\$[0-9a-f]{64}\Z")
# Unknown users perform the same password derivation as known users.
DUMMY_HASH = f"pbkdf2_sha256${ITERATIONS}${'0' * 32}${'0' * 64}"


class MonitorUsersError(ValueError):
    """A password file is unavailable or malformed."""


def valid_username(username: str) -> bool:
    return isinstance(username, str) and _USERNAME.fullmatch(username) is not None


def hash_password(password: str) -> str:
    if not 8 <= len(password) <= 1024:
        raise MonitorUsersError("Password must contain 8 to 1024 characters")
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)
    return f"pbkdf2_sha256${ITERATIONS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, encoded: str) -> bool:
    if len(password) > 1024 or _HASH.fullmatch(encoded) is None:
        return False
    _, _, salt, expected = encoded.split("$")
    actual = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), ITERATIONS)
    return hmac.compare_digest(actual, bytes.fromhex(expected))


def _validate_users(users: object) -> dict[str, str]:
    if not isinstance(users, dict) or len(users) > MAX_USERS:
        raise MonitorUsersError("Password file must contain at most 256 users")
    for username, encoded in users.items():
        if not valid_username(username):
            raise MonitorUsersError("Invalid username in password file")
        if not isinstance(encoded, str) or _HASH.fullmatch(encoded) is None:
            raise MonitorUsersError("Invalid password hash in password file")
    return dict(users)


def load_users(path: Path) -> dict[str, str]:
    try:
        with path.open(encoding="utf-8") as handle:
            raw = handle.read(131_073)
        if len(raw) > 131_072:
            raise MonitorUsersError("Password file is too large")
        payload = json.loads(raw)
    except (OSError, UnicodeError, ValueError) as exc:
        raise MonitorUsersError("Monitor password file is unavailable or invalid") from exc
    if not isinstance(payload, dict) or payload.get("version") != 1:
        raise MonitorUsersError("Unsupported monitor password file version")
    return _validate_users(payload.get("users"))


def save_users(path: Path, users: dict[str, str]) -> None:
    """Replace the file atomically; readers never see a partially written account list."""
    payload = {"version": 1, "users": _validate_users(users)}
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".monitor-users-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=2, sort_keys=True)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
