"""Send a test email to check the delivery used by "Forgot password".

  python send_test_mail.py you@gmail.com

It reads the same backend/.env as the app, so a successful run means
password-reset codes will be delivered too. Delivery is SMTP when
SMTP_HOST is set, otherwise the FormSubmit relay (FORMSUBMIT_TO).
"""

import argparse
import os
import sys

from dotenv import load_dotenv

BASE = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE, ".env"))

from app import create_app  # noqa: E402
from services.mailer import (  # noqa: E402
    MailerError,
    MailerNotConfigured,
    delivery_method,
    send_test_email,
)


def main():
    parser = argparse.ArgumentParser(
        description="Send a CampusConnect email delivery test."
    )
    parser.add_argument(
        "to",
        help="recipient address (the real inbox that should get the OTP)",
    )

    args = parser.parse_args()

    app = create_app()

    with app.app_context():

        method = delivery_method()

        if method is None:
            print("No email delivery configured in backend/.env.")
            print("FormSubmit (no SMTP account): set "
                  "FORMSUBMIT_TO=you@gmail.com")
            print("SMTP (Gmail/Brevo): set SMTP_HOST, SMTP_PORT, "
                  "SMTP_USER, SMTP_PASSWORD")
            return 1

        print("Delivery method: {}".format(method))

        try:
            used = send_test_email(args.to)

        except MailerNotConfigured as exc:
            print("Not configured: {}".format(exc))
            return 1

        except MailerError as exc:
            print("Delivery failed: {}".format(exc))
            if method == "smtp":
                print("Gmail: use a 16-character App Password, not the "
                      "normal account password, and port 587 with STARTTLS.")
            else:
                print("FormSubmit: the relay inbox must be activated first "
                      "(click the confirmation link it emails you).")
            return 1

        print("Sent via {} to {}.".format(used, args.to))
        print("Check the inbox and the spam folder.")

        return 0


if __name__ == "__main__":
    sys.exit(main())
