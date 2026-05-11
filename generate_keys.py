"""
generate_keys.py — One-time journalist keypair generation.

Run this ONCE on a trusted, ideally air-gapped machine.
- public_key.txt  → safe to put on the server (used to encrypt submissions)
- keys.json       → keep offline / on encrypted USB. NEVER upload to server.

Usage:
    python3 generate_keys.py
"""

import json
import base64
from pathlib import Path

try:
    from nacl.public import PrivateKey
except ImportError:
    raise SystemExit("PyNaCl is required: pip install pynacl")


def generate_keypair() -> tuple[str, str]:
    """Return (private_key_b64, public_key_b64) as URL-safe Base64 strings."""
    private_key = PrivateKey.generate()
    public_key = private_key.public_key

    private_b64 = base64.urlsafe_b64encode(bytes(private_key)).decode()
    public_b64 = base64.urlsafe_b64encode(bytes(public_key)).decode()

    return private_b64, public_b64


def main() -> None:
    private_b64, public_b64 = generate_keypair()

    # Write both keys to keys.json — journalist keeps this file OFFLINE.
    keys_path = Path("keys.json")
    keys_path.write_text(
        json.dumps(
            {"private_key": private_b64, "public_key": public_b64},
            indent=2,
        )
    )
    keys_path.chmod(0o600)  # owner read/write only

    # Write public key alone — this is what the server and frontend embed.
    pub_path = Path("public_key.txt")
    pub_path.write_text(public_b64 + "\n")

    print("=" * 60)
    print("  WhistleSafe — Keypair Generated")
    print("=" * 60)
    print(f"\n  Public key  : {public_b64}")
    print(f"  Private key : {private_b64[:8]}...{private_b64[-8:]}  (truncated)")
    print()
    print("  Files written:")
    print(f"    keys.json       — KEEP OFFLINE. Never upload to server.")
    print(f"    public_key.txt  — Embed in server config / frontend env.")
    print()
    print("  !! THREAT MODEL REMINDER !!")
    print("  The private key MUST NOT touch the server at any point.")
    print("  Store keys.json on an encrypted USB or air-gapped machine.")
    print("  If the private key is ever exposed, all submissions are readable.")
    print("=" * 60)


if __name__ == "__main__":
    main()
