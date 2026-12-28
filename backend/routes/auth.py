import hashlib
import hmac
import secrets
from datetime import datetime, timedelta

import jwt
from flask import Blueprint, current_app, request, jsonify
from werkzeug.security import generate_password_hash, check_password_hash
from database.db import get_connection
from services.mailer import (
    MailerError,
    MailerNotConfigured,
    delivery_method,
    send_otp_email_via,
)
from utils.security import (
    decode_reset_token,
    generate_reset_token,
    generate_token,
)

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


# =========================================================
# PASSWORD RESET HELPERS
# =========================================================

MIN_PASSWORD_LENGTH = 8


def _normalise_email(value):
    return (value or "").strip().lower()


def _otp_digest(user_id, otp):
    """Hash the OTP so the database never stores a usable code."""

    key = str(current_app.config["JWT_SECRET"]).encode("utf-8")
    message = "{}:{}".format(user_id, otp).encode("utf-8")

    return hmac.new(key, message, hashlib.sha256).hexdigest()


def _remaining_seconds(created_at, cooldown):
    """Seconds left before another code may be requested (0 if none)."""

    if not created_at:
        return 0

    unlock = created_at + timedelta(seconds=cooldown)

    return max(0, int((unlock - datetime.utcnow()).total_seconds()))


# =========================================================
# REGISTER
# =========================================================

@auth_bp.route("/register", methods=["POST"])
def register():

    data = request.get_json()

    if not data:
        return jsonify({
            "success": False,
            "message": "No data received"
        }), 400

    name = data.get("name", "").strip()
    email = _normalise_email(data.get("email"))
    student_id = data.get("student_id", "").strip()
    course = data.get("course", "").strip()
    semester = data.get("semester")
    phone = data.get("phone", "").strip()
    password = data.get("password", "")

    # -----------------------------------------------------
    # VALIDATION
    # -----------------------------------------------------

    if not name or not email or not password:
        return jsonify({
            "success": False,
            "message": "Name, email and password are required"
        }), 400

    connection = None
    cursor = None

    try:

        connection = get_connection()
        cursor = connection.cursor(dictionary=True)

        # -------------------------------------------------
        # CHECK EMAIL
        # -------------------------------------------------

        cursor.execute(
            """
            SELECT id
            FROM users
            WHERE email = %s
            """,
            (email,)
        )

        existing_email = cursor.fetchone()

        if existing_email:
            return jsonify({
                "success": False,
                "message": "Email already registered"
            }), 409

        # -------------------------------------------------
        # CHECK STUDENT ID
        # -------------------------------------------------

        if student_id:

            cursor.execute(
                """
                SELECT id
                FROM users
                WHERE student_id = %s
                """,
                (student_id,)
            )

            existing_student = cursor.fetchone()

            if existing_student:
                return jsonify({
                    "success": False,
                    "message": "Student ID already registered"
                }), 409

        # -------------------------------------------------
        # HASH PASSWORD
        # -------------------------------------------------

        hashed_password = generate_password_hash(password)

        # -------------------------------------------------
        # INSERT USER
        # -------------------------------------------------

        cursor.execute(
            """
            INSERT INTO users
            (
                name,
                email,
                password,
                student_id,
                course,
                semester,
                phone
            )
            VALUES
            (
                %s,
                %s,
                %s,
                %s,
                %s,
                %s,
                %s
            )
            """,
            (
                name,
                email,
                hashed_password,
                student_id if student_id else None,
                course if course else None,
                semester if semester else None,
                phone if phone else None
            )
        )

        connection.commit()

        return jsonify({
            "success": True,
            "message": "Registration successful"
        }), 201

    except Exception as e:

        if connection:
            connection.rollback()

        print("REGISTER ERROR:", e)

        return jsonify({
            "success": False,
            "message": "Registration failed"
        }), 500

    finally:

        if cursor:
            cursor.close()

        if connection:
            connection.close()


# =========================================================
# LOGIN
# =========================================================

@auth_bp.route("/login", methods=["POST"])
def login():

    data = request.get_json()

    if not data:
        return jsonify({
            "success": False,
            "message": "No data received"
        }), 400

    email = _normalise_email(data.get("email"))
    password = data.get("password", "")

    if not email or not password:
        return jsonify({
            "success": False,
            "message": "Email and password are required"
        }), 400

    connection = None
    cursor = None

    try:

        connection = get_connection()
        cursor = connection.cursor(dictionary=True)

        cursor.execute(
            """
            SELECT
                id,
                name,
                email,
                password,
                student_id,
                course,
                semester,
                phone,
                role,
                profile_image
            FROM users
            WHERE email = %s OR student_id = %s
            """,
            (email, email)
        )

        user = cursor.fetchone()

        if not user:
            return jsonify({
                "success": False,
                "message": "Invalid email or password"
            }), 401

        if not check_password_hash(user["password"], password):
            return jsonify({
                "success": False,
                "message": "Invalid email or password"
            }), 401

        # Never send password to frontend
        user.pop("password", None)

        # Issue a JWT for this session
        token = generate_token(
            user["id"],
            email=user["email"],
            role=user.get("role", "student")
        )

        return jsonify({
            "success": True,
            "message": "Login successful",
            "token": token,
            "user": user
        }), 200

    except Exception as e:

        print("LOGIN ERROR:", e)

        return jsonify({
            "success": False,
            "message": "Login failed"
        }), 500

    finally:

        if cursor:
            cursor.close()

        if connection:
            connection.close()


# =========================================================
# FORGOT PASSWORD — STEP 1: REQUEST A CODE
# =========================================================

GENERIC_FORGOT_MESSAGE = (
    "If that email is registered, a 6-digit code has been sent to it."
)


@auth_bp.route("/forgot-password", methods=["POST"])
def forgot_password():

    data = request.get_json(silent=True) or {}

    email = _normalise_email(data.get("email"))

    if not email or "@" not in email:

        return jsonify({
            "success": False,
            "message": "Enter a valid email address"
        }), 400

    ttl = int(current_app.config.get("OTP_TTL_MINUTES", 10))
    cooldown = int(current_app.config.get("OTP_RESEND_SECONDS", 60))

    connection = None
    cursor = None

    try:

        connection = get_connection()
        cursor = connection.cursor(dictionary=True)

        cursor.execute(
            """
            SELECT id, name, email
            FROM users
            WHERE email = %s
            """,
            (email,)
        )

        user = cursor.fetchone()

        # Same response whether or not the account exists. This stops
        # the endpoint being used to discover registered emails.
        response = {
            "success": True,
            "message": GENERIC_FORGOT_MESSAGE,
            "expires_in": ttl * 60
        }

        if not user:

            # Do a little fake work so the timing is similar.
            hmac.new(b"x", b"y", hashlib.sha256).hexdigest()

            return jsonify(response), 200

        # ---- resend cooldown ----------------------------------
        cursor.execute(
            """
            SELECT created_at
            FROM password_reset_otps
            WHERE user_id = %s
            ORDER BY id DESC
            LIMIT 1
            """,
            (user["id"],)
        )

        last = cursor.fetchone()

        wait = _remaining_seconds(
            last["created_at"] if last else None,
            cooldown
        )

        if wait > 0:

            return jsonify({
                "success": False,
                "message": "Please wait {}s before requesting another code."
                           .format(wait),
                "retry_after": wait
            }), 429

        # ---- create the code ----------------------------------
        otp = "{:06d}".format(secrets.randbelow(1_000_000))

        now = datetime.utcnow()
        expires_at = now + timedelta(minutes=ttl)

        # Only the newest code can be used.
        cursor.execute(
            """
            UPDATE password_reset_otps
            SET used = 1
            WHERE user_id = %s AND used = 0
            """,
            (user["id"],)
        )

        # Housekeeping: drop codes from previous days.
        cursor.execute(
            """
            DELETE FROM password_reset_otps
            WHERE user_id = %s
              AND created_at < %s
            """,
            (user["id"], now - timedelta(days=1))
        )

        cursor.execute(
            """
            INSERT INTO password_reset_otps
            (user_id, otp_hash, expires_at, created_at)
            VALUES (%s, %s, %s, %s)
            """,
            (
                user["id"],
                _otp_digest(user["id"], otp),
                expires_at,
                now
            )
        )

        otp_id = cursor.lastrowid

        connection.commit()

        # ---- deliver it ---------------------------------------
        dev_mode = bool(current_app.config.get("OTP_DEV_MODE", False))
        method = delivery_method()

        if method is None:

            if not dev_mode:

                cursor.execute(
                    "DELETE FROM password_reset_otps WHERE id = %s",
                    (otp_id,)
                )
                connection.commit()

                return jsonify({
                    "success": False,
                    "message": (
                        "Email delivery is not configured on this server. "
                        "Ask the administrator to set SMTP_HOST or "
                        "FORMSUBMIT_TO."
                    )
                }), 503

            print("DEV OTP for {}: {}".format(email, otp))

            response["dev_otp"] = otp
            response["message"] = (
                "Demo mode: no email sent. Your code is {}."
                .format(otp)
            )

            return jsonify(response), 200

        try:

            send_otp_email_via(user["email"], user.get("name"), otp, ttl)

        except MailerNotConfigured:

            cursor.execute(
                "DELETE FROM password_reset_otps WHERE id = %s",
                (otp_id,)
            )
            connection.commit()

            return jsonify({
                "success": False,
                "message": (
                    "Email delivery is not configured on this server. "
                    "Ask the administrator to set SMTP_HOST or "
                    "FORMSUBMIT_TO."
                )
            }), 503

        except MailerError as exc:

            print("OTP EMAIL ERROR ({}): {}".format(method, exc))

            cursor.execute(
                "DELETE FROM password_reset_otps WHERE id = %s",
                (otp_id,)
            )
            connection.commit()

            return jsonify({
                "success": False,
                "message": (
                    "Could not send the email right now. "
                    "Please try again in a moment."
                )
            }), 502

        return jsonify(response), 200

    except Exception as e:

        if connection:
            connection.rollback()

        print("FORGOT PASSWORD ERROR:", e)

        return jsonify({
            "success": False,
            "message": "Could not start password reset"
        }), 500

    finally:

        if cursor:
            cursor.close()

        if connection:
            connection.close()


# =========================================================
# FORGOT PASSWORD — STEP 2: VERIFY THE CODE
# =========================================================

@auth_bp.route("/verify-otp", methods=["POST"])
def verify_otp():

    data = request.get_json(silent=True) or {}

    email = _normalise_email(data.get("email"))
    otp = str(data.get("otp", "")).strip()

    if not email or "@" not in email or not otp:

        return jsonify({
            "success": False,
            "message": "Email and 6-digit code are required"
        }), 400

    max_attempts = int(current_app.config.get("OTP_MAX_ATTEMPTS", 5))

    connection = None
    cursor = None

    try:

        connection = get_connection()
        cursor = connection.cursor(dictionary=True)

        cursor.execute(
            "SELECT id, email FROM users WHERE email = %s",
            (email,)
        )

        user = cursor.fetchone()

        if not user:

            return jsonify({
                "success": False,
                "message": "Incorrect or expired code"
            }), 400

        cursor.execute(
            """
            SELECT id, otp_hash, expires_at, attempts
            FROM password_reset_otps
            WHERE user_id = %s AND used = 0
            ORDER BY id DESC
            LIMIT 1
            """,
            (user["id"],)
        )

        row = cursor.fetchone()

        if not row:

            return jsonify({
                "success": False,
                "message": "That code has expired. Request a new one."
            }), 400

        if row["expires_at"] < datetime.utcnow():

            cursor.execute(
                "UPDATE password_reset_otps SET used = 1 WHERE id = %s",
                (row["id"],)
            )
            connection.commit()

            return jsonify({
                "success": False,
                "message": "That code has expired. Request a new one."
            }), 400

        if row["attempts"] >= max_attempts:

            cursor.execute(
                "UPDATE password_reset_otps SET used = 1 WHERE id = %s",
                (row["id"],)
            )
            connection.commit()

            return jsonify({
                "success": False,
                "message": "Too many incorrect attempts. Request a new code."
            }), 429

        if not hmac.compare_digest(
            row["otp_hash"],
            _otp_digest(user["id"], otp)
        ):

            attempts = row["attempts"] + 1
            remaining = max(0, max_attempts - attempts)

            cursor.execute(
                """
                UPDATE password_reset_otps
                SET attempts = %s, used = %s
                WHERE id = %s
                """,
                (attempts, 1 if remaining == 0 else 0, row["id"])
            )
            connection.commit()

            if remaining == 0:

                return jsonify({
                    "success": False,
                    "message": (
                        "Too many incorrect attempts. Request a new code."
                    )
                }), 429

            return jsonify({
                "success": False,
                "message": "Incorrect code. {} attempt(s) left."
                           .format(remaining),
                "attempts_left": remaining
            }), 400

        # Correct code: burn it and hand out a short reset token.
        cursor.execute(
            "UPDATE password_reset_otps SET used = 1 WHERE id = %s",
            (row["id"],)
        )
        connection.commit()

        reset_token = generate_reset_token(user["id"], email=user["email"])

        return jsonify({
            "success": True,
            "message": "Code verified",
            "reset_token": reset_token,
            "reset_expires_in": 15 * 60
        }), 200

    except Exception as e:

        if connection:
            connection.rollback()

        print("VERIFY OTP ERROR:", e)

        return jsonify({
            "success": False,
            "message": "Could not verify the code"
        }), 500

    finally:

        if cursor:
            cursor.close()

        if connection:
            connection.close()


# =========================================================
# FORGOT PASSWORD — STEP 3: SET THE NEW PASSWORD
# =========================================================

@auth_bp.route("/reset-password", methods=["POST"])
def reset_password():

    data = request.get_json(silent=True) or {}

    reset_token = (data.get("reset_token") or "").strip()
    password = data.get("password") or ""

    if not reset_token:

        return jsonify({
            "success": False,
            "message": "Verify the code first"
        }), 400

    if len(password) < MIN_PASSWORD_LENGTH:

        return jsonify({
            "success": False,
            "message": "Password must be at least {} characters"
                       .format(MIN_PASSWORD_LENGTH)
        }), 400

    if len(password) > 256:

        return jsonify({
            "success": False,
            "message": "Password is too long"
        }), 400

    try:

        payload = decode_reset_token(reset_token)

        user_id = int(payload["sub"])

    except jwt.ExpiredSignatureError:

        return jsonify({
            "success": False,
            "message": "Your reset session expired. Start again."
        }), 400

    except (jwt.InvalidTokenError, ValueError, KeyError, TypeError):

        return jsonify({
            "success": False,
            "message": "Invalid reset link. Start again."
        }), 400

    connection = None
    cursor = None

    try:

        connection = get_connection()
        cursor = connection.cursor()

        cursor.execute(
            "UPDATE users SET password = %s WHERE id = %s",
            (generate_password_hash(password), user_id)
        )

        if cursor.rowcount == 0:

            connection.rollback()

            return jsonify({
                "success": False,
                "message": "Account not found"
            }), 404

        # No outstanding code may be reused after a successful reset.
        cursor.execute(
            """
            UPDATE password_reset_otps
            SET used = 1
            WHERE user_id = %s AND used = 0
            """,
            (user_id,)
        )

        connection.commit()

        return jsonify({
            "success": True,
            "message": "Password updated. You can sign in now."
        }), 200

    except Exception as e:

        if connection:
            connection.rollback()

        print("RESET PASSWORD ERROR:", e)

        return jsonify({
            "success": False,
            "message": "Could not update the password"
        }), 500

    finally:

        if cursor:
            cursor.close()

        if connection:
            connection.close()