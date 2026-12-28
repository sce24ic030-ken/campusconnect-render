"""Idempotent migration: create the password_reset_otps table used by the
"Forgot password" flow (email OTP).

  python migrate_password_reset.py

It uses the same DB_* settings as the app (database/db.py), so it works
against local MySQL and Aiven alike. Running it twice is a no-op.
"""

import os
import sys

from dotenv import load_dotenv

BASE = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE, ".env"))

from database.db import get_connection  # noqa: E402

TABLE = "password_reset_otps"

CREATE_SQL = """
CREATE TABLE IF NOT EXISTS password_reset_otps (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    otp_hash CHAR(64) NOT NULL,
    expires_at DATETIME NOT NULL,
    attempts INT NOT NULL DEFAULT 0,
    used TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_password_reset_user (user_id, used),
    CONSTRAINT fk_password_reset_user
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
"""


def main():
    db_name = os.getenv("DB_NAME", "campusconnect")

    conn = get_connection()
    cursor = conn.cursor()

    try:
        cursor.execute(
            "SELECT COUNT(*) FROM information_schema.TABLES "
            "WHERE TABLE_SCHEMA = %s AND TABLE_NAME = %s",
            (db_name, TABLE),
        )

        if cursor.fetchone()[0]:
            print("  have  {}.{}".format(db_name, TABLE))
        else:
            cursor.execute(CREATE_SQL)
            conn.commit()
            print("  added {}.{}".format(db_name, TABLE))

    finally:
        cursor.close()
        conn.close()

    print("migration complete")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001 - CLI reporting
        print("migration failed: {}".format(exc))
        sys.exit(1)
