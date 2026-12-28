# =========================================================
# CAMPUSCONNECT — CREATE ADMIN
#
# Creates an admin account, or promotes an existing user to
# admin. The app has no built-in admin: registration always
# creates a `student`, so this script is the supported way to
# get your first admin login.
#
#   python create_admin.py
#   python create_admin.py -e you@example.com -n "Your Name"
#   python create_admin.py -e you@example.com -n "Your Name" -p "Secret123"
#   python create_admin.py --list
#   python create_admin.py -e you@example.com --update
#
# Connection settings come from .env via database/db.py, so the
# same script works against a local MySQL and a managed host
# (Aiven) alike.
# =========================================================

import argparse
import getpass
import os
import sys

import mysql.connector
from dotenv import load_dotenv
from werkzeug.security import check_password_hash, generate_password_hash

from database.db import get_connection

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, ".env"))

# Keep obvious typos out without inventing rules the app enforces.
MIN_PASSWORD_LENGTH = 8

ROLE_ADMIN = "admin"


# =========================================================
# HELPERS
# =========================================================

def read_password(allow_weak):
    """Ask for the password twice, without echoing it."""

    while True:

        try:
            password = getpass.getpass("Password: ")
            confirm = getpass.getpass("Confirm password: ")

        except (KeyboardInterrupt, EOFError):
            print("\nCancelled.")
            sys.exit(1)

        if password != confirm:
            print("Passwords do not match. Try again.\n")
            continue

        if len(password) < MIN_PASSWORD_LENGTH and not allow_weak:
            print(
                "Password must be at least {} characters "
                "(use --allow-weak to override).\n".format(MIN_PASSWORD_LENGTH)
            )
            continue

        return password


def normalise_email(email):
    return email.strip().lower()


def print_users(cursor):
    """Show every account so you can see who is already an admin."""

    cursor.execute(
        """
        SELECT id, name, email, role, created_at
        FROM users
        ORDER BY id
        """
    )

    users = cursor.fetchall()

    if not users:
        print("No users yet. Register in the app, or run this script.")
        return

    print("{:<5} {:<28} {:<34} {:<10}".format("ID", "NAME", "EMAIL", "ROLE"))
    print("-" * 80)

    for user_id, name, email, role, _created in users:
        print("{:<5} {:<28} {:<34} {:<10}".format(
            user_id,
            (name or "")[:27],
            (email or "")[:33],
            role or "",
        ))

    print("\n{} account(s).".format(len(users)))


def find_user(cursor, email):
    cursor.execute(
        """
        SELECT id, name, email, role, password
        FROM users
        WHERE email = %s
        """,
        (email,),
    )

    return cursor.fetchone()


def create_admin(cursor, name, email, password, update):
    """Insert the admin, or promote/reset an existing account."""

    existing = find_user(cursor, email)

    if existing:

        user_id, _old_name, _old_email, old_role, _old_hash = existing

        if not update:
            print("\nAn account with that email already exists:")
            print("  id={} name={} role={}".format(user_id, _old_name, old_role))
            print(
                "\nRe-run with --update to reset its password and "
                "make it an admin."
            )
            return False

        cursor.execute(
            """
            UPDATE users
            SET name = %s, password = %s, role = %s
            WHERE id = %s
            """,
            (
                name or _old_name,
                generate_password_hash(password),
                ROLE_ADMIN,
                user_id,
            ),
        )

        print("\nUpdated existing account id={} ({})".format(user_id, email))
        print("  role: {} -> {}".format(old_role, ROLE_ADMIN))
        print("  password: reset")

        return True

    cursor.execute(
        """
        INSERT INTO users (name, email, password, role)
        VALUES (%s, %s, %s, %s)
        """,
        (name, email, generate_password_hash(password), ROLE_ADMIN),
    )

    print("\nCreated admin account id={} ({})".format(cursor.lastrowid, email))

    return True


def verify_login(cursor, email, password):
    """Confirm the stored hash matches what we just set."""

    user = find_user(cursor, email)

    if not user:
        print("Verification failed: user disappeared.")
        return False

    _id, _name, _email, role, password_hash = user

    if not check_password_hash(password_hash, password):
        print("Verification failed: password hash does not match.")
        return False

    if role != ROLE_ADMIN:
        print("Verification failed: role is '{}'.".format(role))
        return False

    return True


# =========================================================
# ARGUMENTS
# =========================================================

def parse_args():
    parser = argparse.ArgumentParser(
        description="Create or promote a CampusConnect admin account."
    )

    parser.add_argument(
        "-e", "--email",
        help="admin email (also used as the login id)",
    )
    parser.add_argument(
        "-n", "--name",
        help="display name (defaults to the part before the @)",
    )
    parser.add_argument(
        "-p", "--password",
        help="password (omit to be prompted; safer, keeps it out of history)",
    )
    parser.add_argument(
        "--update",
        action="store_true",
        help="if the email exists, reset its password and make it admin",
    )
    parser.add_argument(
        "--list",
        action="store_true",
        help="list existing accounts and exit",
    )
    parser.add_argument(
        "--allow-weak",
        action="store_true",
        help="skip the {} character minimum".format(MIN_PASSWORD_LENGTH),
    )

    return parser.parse_args()


# =========================================================
# MAIN
# =========================================================

def main():
    args = parse_args()

    db_name = os.getenv("DB_NAME", "campusconnect")
    db_host = os.getenv("DB_HOST", "localhost")

    print("========================================")
    print(" CampusConnect - create admin")
    print(" host : {}".format(db_host))
    print(" db   : {}".format(db_name))
    print("========================================\n")

    connection = get_connection()
    cursor = connection.cursor()

    try:

        if args.list:
            print_users(cursor)
            return 0

        # ---- collect the details -------------------------
        email = args.email

        if not email:
            email = input("Admin email: ").strip()

        email = normalise_email(email)

        if not email or "@" not in email:
            print("\nThat does not look like an email address.")
            return 1

        name = (args.name or "").strip() or email.split("@")[0]

        if args.password:
            password = args.password

            if len(password) < MIN_PASSWORD_LENGTH and not args.allow_weak:
                print(
                    "\nPassword must be at least {} characters "
                    "(use --allow-weak to override).".format(
                        MIN_PASSWORD_LENGTH
                    )
                )
                return 1
        else:
            password = read_password(args.allow_weak)

        # ---- write it ------------------------------------
        changed = create_admin(cursor, name, email, password, args.update)

        if not changed:
            connection.rollback()
            return 1

        connection.commit()

        # ---- prove it works ------------------------------
        if verify_login(cursor, email, password):
            print("  verified: login hash and role are correct")
        else:
            connection.rollback()
            return 1

        print("\n========================================")
        print(" Admin ready")
        print("========================================")
        print(" Login id : {}".format(email))
        print(" Role     : {}".format(ROLE_ADMIN))
        print("\nOpen http://127.0.0.1:5000 and sign in.")
        print("Log out and back in if you were already signed in -")
        print("the role is baked into the JWT.")

        return 0

    finally:
        cursor.close()
        connection.close()


if __name__ == "__main__":
    try:
        sys.exit(main())

    except mysql.connector.Error as exc:
        print("\nDatabase error: {}".format(exc))

        if getattr(exc, "errno", None) == 1045:
            print(
                "Access denied. Set DB_PASSWORD in .env "
                "(and DB_USER if it is not root)."
            )
        elif getattr(exc, "errno", None) == 1049:
            print("Database missing. Run: python setup_schema.py")

        sys.exit(1)

    except KeyboardInterrupt:
        print("\nCancelled.")
        sys.exit(1)

    except Exception as exc:  # noqa: BLE001 - top-level CLI reporting
        print("\nFailed: {}".format(exc))
        sys.exit(1)
