# =========================================================
# SECURITY / AUTHENTICATION HELPERS (JWT)
# =========================================================

from datetime import datetime, timedelta, timezone
from functools import wraps

import jwt
from flask import current_app, request

from database.db import query_one
from utils.helpers import error


# =========================================================
# TOKEN CREATION
# =========================================================

def generate_token(user_id, email=None, role="student"):
    """Create a signed JWT for the given user."""

    now = datetime.now(timezone.utc)

    payload = {
        "sub": str(user_id),
        "email": email,
        "role": role,
        "iat": now,
        "exp": now + timedelta(
            hours=current_app.config.get("JWT_EXPIRY_HOURS", 24)
        )
    }

    return jwt.encode(
        payload,
        current_app.config["JWT_SECRET"],
        algorithm=current_app.config.get("JWT_ALGORITHM", "HS256")
    )


# =========================================================
# TOKEN DECODING
# =========================================================

def decode_token(token):
    """Decode and validate a JWT. Raises jwt exceptions on failure."""

    return jwt.decode(
        token,
        current_app.config["JWT_SECRET"],
        algorithms=[current_app.config.get("JWT_ALGORITHM", "HS256")]
    )


RESET_TOKEN_PURPOSE = "password_reset"
RESET_TOKEN_MINUTES = 15


def generate_reset_token(user_id, email=None):
    """Short-lived token proving an OTP was verified.

    It is deliberately NOT a login token: `purpose` is checked by
    /reset-password and token_required never sees it in a header.
    """

    now = datetime.now(timezone.utc)

    payload = {
        "sub": str(user_id),
        "email": email,
        "purpose": RESET_TOKEN_PURPOSE,
        "iat": now,
        "exp": now + timedelta(minutes=RESET_TOKEN_MINUTES)
    }

    return jwt.encode(
        payload,
        current_app.config["JWT_SECRET"],
        algorithm=current_app.config.get("JWT_ALGORITHM", "HS256")
    )


def decode_reset_token(token):
    """Decode a reset token and return its payload.

    Raises jwt exceptions, or ValueError if the purpose is wrong.
    """

    payload = decode_token(token)

    if payload.get("purpose") != RESET_TOKEN_PURPOSE:
        raise ValueError("Not a password reset token")

    return payload


def _extract_token():
    """Read the bearer token from the Authorization header."""

    header = request.headers.get("Authorization", "")

    if not header.startswith("Bearer "):
        return None

    return header.split(" ", 1)[1].strip()


def _live_role(user_id, fallback):
    """Return the role currently stored for user_id.

    The JWT carries the role it was issued with, but an administrator may
    change it while the token is still valid. Reading the row keeps
    authorisation in step with the admin console.

    Returns None when the account no longer exists. A transient database
    error falls back to the token's claim so the whole API does not go down
    with the database.
    """

    try:
        row = query_one("SELECT role FROM users WHERE id = %s", (user_id,))
    except Exception:  # noqa: BLE001 - auth must not crash on a DB blip
        return fallback

    if not row:
        return None

    return str(row.get("role") or "student").lower()


# =========================================================
# DECORATORS
# =========================================================

def token_required(view):
    """Require a valid JWT. Sets request.user_id and request.user_role."""

    @wraps(view)
    def wrapper(*args, **kwargs):

        token = _extract_token()

        if not token:
            return error("Authorization token is missing", 401)

        try:
            payload = decode_token(token)

        except jwt.ExpiredSignatureError:
            return error("Token has expired. Please log in again.", 401)

        except jwt.InvalidTokenError:
            return error("Invalid authentication token", 401)

        try:
            user_id = int(payload["sub"])
        except (KeyError, TypeError, ValueError):
            return error("Invalid authentication token", 401)

        role = _live_role(user_id, payload.get("role", "student"))

        if role is None:
            return error("User account no longer exists", 401)

        request.user_id = user_id
        request.user_role = role

        return view(*args, **kwargs)

    return wrapper


def optional_token(view):
    """Try to decode a token if present. If present & valid -> set
    request.user_id and request.user_role; otherwise -> set both to None.
    This is safe for guest access to public endpoints (e.g., chatbot).
    """

    @wraps(view)
    def wrapper(*args, **kwargs):
        token = _extract_token()
        if token:
            try:
                payload = decode_token(token)
                user_id = int(payload["sub"])
                role = _live_role(user_id, payload.get("role", "student"))

                if role is None:
                    raise ValueError("Unknown user")

                request.user_id = user_id
                request.user_role = role
                return view(*args, **kwargs)
            except (jwt.ExpiredSignatureError, jwt.InvalidTokenError, ValueError, KeyError):
                pass

        request.user_id = None
        request.user_role = None
        return view(*args, **kwargs)

    return wrapper


def admin_required(view):
    """Require a valid JWT belonging to an admin user."""

    @wraps(view)
    @token_required
    def wrapper(*args, **kwargs):

        if request.user_role != "admin":
            return error("Administrator access required", 403)

        return view(*args, **kwargs)

    return wrapper
