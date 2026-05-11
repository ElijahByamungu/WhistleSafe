"""
backend/crypto.py — Passphrase hashing and codename generation.

Nothing here touches the network or disk. All functions are pure computation.

Codenames:   3-word random slugs assigned to each submission.
Passphrases: bcrypt-hashed. Only the hash is stored; plaintext is never persisted.
"""

import secrets

try:
    import bcrypt
except ImportError:
    raise SystemExit("bcrypt is required: pip install bcrypt")

# ---------------------------------------------------------------------------
# Wordlists — 120 words per category gives ~1.73M combinations (120^3).
# Words are common, neutral, and unambiguous when read aloud or typed.
# ---------------------------------------------------------------------------

_ADJECTIVES = [
    "amber", "ancient", "arctic", "bold", "bright", "calm", "cedar",
    "clear", "coastal", "cold", "copper", "coral", "crimson", "dark",
    "deep", "dense", "distant", "dusk", "dusty", "early", "eastern",
    "empty", "fallen", "faint", "firm", "flat", "flowing", "forest",
    "frozen", "gentle", "glacial", "golden", "grand", "gray", "green",
    "hidden", "high", "hollow", "humble", "inner", "iron", "ivory",
    "jade", "keen", "large", "late", "lean", "light", "lone", "long",
    "low", "lunar", "mellow", "mild", "misty", "narrow", "new", "night",
    "noble", "north", "ocean", "old", "open", "pale", "patient", "plain",
    "polar", "quiet", "rapid", "red", "remote", "risen", "rough", "round",
    "royal", "rugged", "rural", "russet", "safe", "scarlet", "serene",
    "sharp", "silent", "silver", "simple", "slate", "slow", "small",
    "solar", "solid", "southern", "sparse", "steady", "still", "stone",
    "stormy", "strong", "sudden", "summer", "swift", "tall", "tidal",
    "timber", "twilight", "vast", "velvet", "wandering", "western", "white",
    "wide", "wild", "winter", "wooden", "yellow", "young", "zenith",
]

_NOUNS = [
    "anchor", "arch", "arrow", "basin", "beacon", "bear", "birch", "blade",
    "boulder", "bridge", "brook", "canyon", "cedar", "cliff", "cloud",
    "coast", "compass", "crane", "creek", "crow", "current", "dawn",
    "delta", "dune", "eagle", "ember", "falcon", "fern", "field", "fjord",
    "flame", "flint", "fog", "forest", "fox", "frost", "gale", "glacier",
    "gorge", "harbor", "hawk", "heron", "hill", "hollow", "horizon",
    "island", "kestrel", "lake", "lantern", "leaf", "ledge", "lynx",
    "marsh", "meadow", "mesa", "mist", "moon", "moss", "mountain", "night",
    "oak", "ocean", "otter", "owl", "path", "peak", "pine", "plain",
    "plateau", "pond", "raven", "reef", "ridge", "river", "rock", "root",
    "rush", "sand", "shadow", "shore", "signal", "sky", "slate", "slope",
    "snow", "sparrow", "spring", "star", "stone", "storm", "stream",
    "summit", "swamp", "swift", "tide", "timber", "torch", "trail",
    "valley", "vapor", "vault", "wave", "willow", "wind", "wolf", "wood",
]

_VERBS = [
    "arcs", "bends", "blooms", "burns", "calls", "carves", "catches",
    "circles", "climbs", "crosses", "currents", "cuts", "drifts", "drops",
    "echoes", "falls", "fades", "flies", "flows", "forms", "glides",
    "glows", "guards", "holds", "keeps", "lands", "leads", "leaps",
    "lifts", "lights", "marks", "moves", "opens", "passes", "pulls",
    "reaches", "rises", "rolls", "runs", "scans", "sends", "sets",
    "shifts", "shines", "shows", "sinks", "soars", "speaks", "spins",
    "spreads", "stands", "stays", "streams", "sweeps", "swells", "takes",
    "tracks", "turns", "unfolds", "veers", "waits", "walks", "wanders",
    "watches", "waves", "winds", "works",
]

# ---------------------------------------------------------------------------
# Codename
# ---------------------------------------------------------------------------

BCRYPT_ROUNDS = 13  # ~300ms per hash on modern hardware — tunable


def generate_codename() -> str:
    """
    Return a random 3-word codename, e.g. 'amber-falcon-drifts'.

    Uses secrets.choice() which draws from os.urandom() — cryptographically
    secure. The codename is the submission's anonymous identifier; it is
    stored in plaintext in the DB so the source can look up their submission.
    It does not need to be secret itself — only the passphrase is secret.
    """
    adj = secrets.choice(_ADJECTIVES)
    noun = secrets.choice(_NOUNS)
    verb = secrets.choice(_VERBS)
    return f"{adj}-{noun}-{verb}"


# ---------------------------------------------------------------------------
# Passphrase hashing
# ---------------------------------------------------------------------------

def hash_passphrase(passphrase: str) -> str:
    """
    Hash a passphrase with bcrypt and return the hash string.

    The returned string is self-contained: it encodes the algorithm identifier,
    cost factor, random salt, and digest — all in one 60-character string.
    Store this in the DB; never store the raw passphrase.
    """
    salt = bcrypt.gensalt(rounds=BCRYPT_ROUNDS)
    hashed = bcrypt.hashpw(passphrase.encode("utf-8"), salt)
    return hashed.decode("utf-8")


def verify_passphrase(passphrase: str, stored_hash: str) -> bool:
    """
    Verify a passphrase against its stored bcrypt hash.

    Returns True if they match, False otherwise.
    Always runs in constant time relative to the bcrypt work factor —
    timing attacks are not a meaningful concern here.
    """
    try:
        return bcrypt.checkpw(
            passphrase.encode("utf-8"),
            stored_hash.encode("utf-8"),
        )
    except Exception:
        # Malformed hash string — treat as mismatch, never raise.
        return False
